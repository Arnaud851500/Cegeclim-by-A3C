-- ÉVOLUTION (2026-12-14) : fiche « Solvabilité » d'un client, SAGE et BLG côte à côte.
--
-- Reprend la présentation de l'onglet Solvabilité de la fiche client SAGE :
--   encours autorisé, solde comptable, portefeuille BL & FA, risque réel, dépassement,
--   portefeuille BC & PL, date de dernière facture / dernier règlement.
--
-- Sources SAGE :
--   - encours autorisé, assurance, type de contrôle, code risque, sommeil : sage.tiers_complet
--     (chargé chaque nuit), code risque en libellé via public.ref_tiers ;
--   - solde comptable : public.ref_tiers.solde_comptable (export clients SAGE importé via
--     l'écran Import > Tiers ; la date de mise à jour du tiers est renvoyée) ;
--   - portefeuilles BL & FA (BL + FA non comptabilisées − BR) et BC & PL : recalculés à partir
--     des pièces non facturées sage.entete_activite_non_fac (chargées chaque jour) ;
--   - date de dernière facture : public.facture_entetes_cache.
-- Sources BLG (vision 3 mois, identique à blg.encours_client_blg) :
--   - factures non acquittées émises depuis 3 mois (+ total toutes dates en information) ;
--   - livré non facturé des commandes validées / en cours / à facturer ;
--   - reste à livrer des CDC (hors encours contrôlé, en regard du portefeuille BC & PL SAGE) ;
--   - dernière facture et dernier règlement (blg.invoice_payment).
-- Les montants BLG sont recalculés pour le seul client (mêmes règles que la vue, sans la
-- parcourir en entier). Les pièces détaillées BLG restent servies par get_encours_client_blg_detail.

CREATE OR REPLACE FUNCTION public.get_solvabilite_client_sage_blg(p_partner_id integer)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_numero text;
  v_sage jsonb;
  v_blg jsonb;
begin
  if not exists (
    select 1 from public.user_page_access u
    where lower(u.email) = lower(public.current_user_email())
      and (coalesce(u.can_projetblg, false) or coalesce(u.can_autorisation, false))
  ) then
    raise exception 'Accès refusé : droit Projet BLG requis' using errcode = '42501';
  end if;

  select t.numero_tiers into v_numero from blg.ref_tiers_blg t where t.partner_id = p_partner_id;

  -- ---------------------------------------------------------------- SAGE
  with docs as (
    select e.type_doc_code::int as type_doc,
           e.numero_piece,
           to_date(left(e.date_piece, 10), 'DD/MM/YYYY') as date_piece,
           e.reference,
           case when e.type_doc_code::int = 4 then -e.montant_ttc else e.montant_ttc end as montant_ttc,
           e.loaded_at
    from sage.entete_activite_non_fac e
    where e.domaine::text = '0' and e.numero_tiers = v_numero
  ),
  bl_cdc as (
    select a.vl_docnum, min(nullif(a.vl_dlpiecebc, '')) as cdc
    from sage.activite_non_facturee a
    where a.vl_doctype = '3' and a.vl_docnum in (select numero_piece from docs where type_doc = 3)
    group by a.vl_docnum
  ),
  agg as (
    select coalesce(sum(montant_ttc) filter (where type_doc in (3, 4, 5, 6, 7)), 0) as bl_fa,
           coalesce(sum(montant_ttc) filter (where type_doc in (1, 2)), 0) as bc_pl,
           max(loaded_at) as maj
    from docs
  )
  select jsonb_build_object(
           'numero', v_numero,
           'intitule', coalesce(tc.ct_intitule, rt.intitule),
           'encours_autorise', coalesce(tc.ct_encours, rt.encours_autorise, 0),
           'assurance_credit', coalesce(tc.ct_assurance, rt.assurance_credit, 0),
           'type_controle', case coalesce(tc.ct_controlenc::text, '')
                              when '0' then 'Contrôle automatique'
                              when '1' then 'Selon code risque'
                              when '2' then 'Compte bloqué'
                              else null end,
           'code_risque', coalesce(rt.code_risque, case when tc.n_risque is not null then 'Risque n° ' || tc.n_risque end),
           'sommeil', coalesce(tc.ct_sommeil::text = '1', rt.mise_en_sommeil, false),
           'solde_comptable', round(coalesce(rt.solde_comptable, 0)::numeric, 2),
           'solde_au', rt.updated_at,
           'portefeuille_bl_fa', round(a.bl_fa::numeric, 2),
           'portefeuille_bc_pl', round(a.bc_pl::numeric, 2),
           'portefeuille_bl_fa_export', round(coalesce(rt.portefeuille_bl_fa, 0)::numeric, 2),
           'portefeuille_bc_pl_export', round(coalesce(rt.portefeuille_bc_pl, 0)::numeric, 2),
           'pieces_maj', a.maj,
           'tiers_maj', tc.loaded_at,
           'derniere_facture', (select max(f.date_facture) from public.facture_entetes_cache f where f.numero_tiers = v_numero),
           'pieces', coalesce((
             select jsonb_agg(jsonb_build_object(
                      'type', d.type_doc,
                      'piece', d.numero_piece,
                      'date', d.date_piece,
                      'reference', d.reference,
                      'montant_ttc', round(d.montant_ttc::numeric, 2),
                      'cdc', b.cdc
                    ) order by d.type_doc, d.date_piece desc, d.numero_piece)
             from docs d left join bl_cdc b on b.vl_docnum = d.numero_piece
           ), '[]'::jsonb)
         )
    into v_sage
  from agg a
  left join sage.tiers_complet tc on tc.ct_num = v_numero
  left join public.ref_tiers rt on rt.numero = v_numero;

  -- ---------------------------------------------------------------- BLG
  with cmd as (
    select q.id, q.amount_with_tax,
           (q.last_update::date = date '2026-10-28' and q.created_at < date '2026-10-28') as suspecte
    from blg.sale_quote q
    where q.type = 'sale' and q.status_fk in (43, 45, 48)
      and coalesce(q.payer_fk, q.billing_fk) = p_partner_id
  ),
  lignes as (
    select coalesce(l.quantity_delivered, 0) as qd,
           coalesce(l.quantity_invoiced, 0) as qi,
           l.quantity as q,
           l.total_price_inc_tax / l.quantity
             + coalesce((select sum(e.amount) from blg.account_eco_contribution e where e.part_fk = l.article_fk), 0) * 1.2 as pu_ttc
    from cmd c
    join blg.sale_quote_line l on l.quote_fk = c.id
    where not c.suspecte and l.quantity <> 0 and l.type not in ('comment', 'ecoContribution')
  ),
  c_agg as (
    select coalesce(sum(greatest(qd - qi, 0) * pu_ttc), 0) as livre_non_facture,
           coalesce(sum(greatest(q - greatest(qd, qi), 0) * pu_ttc), 0) as cdc_reste_a_livrer
    from lignes
  ),
  s_agg as (
    select count(*) as nb, coalesce(sum(amount_with_tax), 0) as montant from cmd where suspecte
  ),
  f_agg as (
    select coalesce(sum(case when i.type = 'customerRefundDocument' then -abs(i.amount_due) else i.amount_due end)
                      filter (where i.status_fk in (59, 36)), 0) as factures_dues,
           coalesce(sum(case when i.type = 'customerRefundDocument' then -abs(i.amount_due) else i.amount_due end)
                      filter (where i.status_fk in (59, 36) and i.invoice_date >= current_date - interval '3 months'), 0) as factures_dues_3_mois,
           count(*) filter (where i.status_fk in (59, 36)) as nb_factures_dues,
           max(i.invoice_date) filter (where i.type = 'customerInvoiceDocument') as derniere_facture
    from blg.invoice_invoice i
    where coalesce(i.payer_fk, i.invoicee_fk) = p_partner_id
      and i.type in ('customerInvoiceDocument', 'customerRefundDocument')
  )
  select jsonb_build_object(
           'intitule', t.intitule_tiers,
           'encours_autorise', coalesce(t.limite_encours, 0),
           'assurance_credit', coalesce(t.montant_assurance_credit, 0),
           'factures_dues_3_mois', round(f.factures_dues_3_mois::numeric, 2),
           'factures_dues', round(f.factures_dues::numeric, 2),
           'nb_factures_dues', f.nb_factures_dues,
           'livre_non_facture', round(c.livre_non_facture::numeric, 2),
           'cdc_reste_a_livrer', round(c.cdc_reste_a_livrer::numeric, 2),
           'commandes_suspectes_nb', s.nb,
           'commandes_suspectes_montant', round(s.montant::numeric, 2),
           'derniere_facture', f.derniere_facture,
           'dernier_reglement', (
             select max(p.payment_date) from blg.invoice_payment p where p.partner_fk = p_partner_id),
           'synchro', (select max(q.synced_at) from blg.sale_quote q)
         )
    into v_blg
  from blg.ref_tiers_blg t
  cross join c_agg c
  cross join s_agg s
  cross join f_agg f
  where t.partner_id = p_partner_id;

  return jsonb_build_object('genere_at', now(), 'sage', v_sage, 'blg', v_blg);
end;
$function$;

REVOKE ALL ON FUNCTION public.get_solvabilite_client_sage_blg(integer) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.get_solvabilite_client_sage_blg(integer) TO authenticated;
