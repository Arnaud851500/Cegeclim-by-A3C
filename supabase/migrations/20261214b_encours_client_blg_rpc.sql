-- Écran « Encours clients BLG » (/controle-sage-blg/encours-clients) — 14/12/2026
--   get_encours_client_blg()                 : toutes les lignes de blg.encours_client_blg
--   get_encours_client_blg_detail(partner)   : commandes ouvertes et factures dues d'un client
-- Réservé au droit Projet BLG (can_projetblg) ou aux administrateurs (can_autorisation),
-- comme get_controle_stock_valeur_sage_blg.

CREATE OR REPLACE FUNCTION public.get_encours_client_blg()
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  if not exists (
    select 1 from public.user_page_access u
    where lower(u.email) = lower(public.current_user_email())
      and (coalesce(u.can_projetblg, false) or coalesce(u.can_autorisation, false))
  ) then
    raise exception 'Accès refusé : droit Projet BLG requis' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'genere_at', now(),
    'sage_import', (select max(loaded_at) from sage.entete_activite_non_fac),
    'blg_synchro', (select max(synced_at) from blg.sale_quote),
    'lignes', coalesce((
      select jsonb_agg(to_jsonb(v) order by v.encours_blg desc)
      from blg.encours_client_blg v
    ), '[]'::jsonb)
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_encours_client_blg_detail(p_partner_id integer)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  if not exists (
    select 1 from public.user_page_access u
    where lower(u.email) = lower(public.current_user_email())
      and (coalesce(u.can_projetblg, false) or coalesce(u.can_autorisation, false))
  ) then
    raise exception 'Accès refusé : droit Projet BLG requis' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'commandes', coalesce((
      with eco as (
        select part_fk, sum(amount) as deee_ht from blg.account_eco_contribution group by part_fk
      ),
      cmd as (
        select q.id, q.reference, q.status_fk, q.created_at, q.amount_with_tax,
               (q.last_update::date = date '2026-10-28' and q.created_at < date '2026-10-28') as suspecte
        from blg.sale_quote q
        where q.type = 'sale' and q.status_fk in (43, 45, 48)
          and coalesce(q.payer_fk, q.billing_fk) = p_partner_id
      ),
      agg as (
        select c.id,
               sum(greatest(coalesce(l.quantity_delivered, 0) - coalesce(l.quantity_invoiced, 0), 0)
                   * (l.total_price_inc_tax / l.quantity + coalesce(e.deee_ht, 0) * 1.2)) as livre_non_facture,
               sum(greatest(l.quantity - greatest(coalesce(l.quantity_delivered, 0), coalesce(l.quantity_invoiced, 0)), 0)
                   * (l.total_price_inc_tax / l.quantity + coalesce(e.deee_ht, 0) * 1.2)) as reste_a_livrer
        from cmd c
        join blg.sale_quote_line l on l.quote_fk = c.id
        left join eco e on e.part_fk = l.article_fk
        where l.quantity <> 0 and l.type not in ('comment', 'ecoContribution')
        group by c.id
      ),
      sage_ouv as (
        select distinct case when vl_doctype = '1' then vl_docnum else vl_dlpiecebc end as cdc
        from sage.activite_non_facturee
        where vl_doctype in ('1', '2', '3')
      )
      select jsonb_agg(jsonb_build_object(
               'reference', c.reference,
               'statut', coalesce(s.libelle, c.status_fk::text),
               'date', c.created_at::date,
               'montant_ttc', round(c.amount_with_tax::numeric, 2),
               'livre_non_facture', round(coalesce(a.livre_non_facture, 0)::numeric, 2),
               'reste_a_livrer', round(coalesce(a.reste_a_livrer, 0)::numeric, 2),
               'suspecte', c.suspecte,
               'ouverte_sage', exists (select 1 from sage_ouv o where o.cdc = c.reference)
             ) order by c.suspecte, c.created_at desc)
      from cmd c
      left join agg a on a.id = c.id
      left join public.blg_statut_vente s on s.status_fk = c.status_fk
    ), '[]'::jsonb),
    'factures', coalesce((
      select jsonb_agg(jsonb_build_object(
               'reference', i.reference,
               'date', i.invoice_date,
               'echeance', i.due_date,
               'avoir', i.type = 'customerRefundDocument',
               'montant_ttc', round(i.amount_total::numeric, 2),
               'reste_du', round((case when i.type = 'customerRefundDocument' then -abs(i.amount_due) else i.amount_due end)::numeric, 2),
               'depuis_bascule', i.invoice_date >= date '2026-11-01'
             ) order by i.invoice_date desc)
      from blg.invoice_invoice i
      where coalesce(i.payer_fk, i.invoicee_fk) = p_partner_id
        and i.status_fk in (59, 36)
        and i.type in ('customerInvoiceDocument', 'customerRefundDocument')
    ), '[]'::jsonb)
  );
end;
$function$;

REVOKE ALL ON FUNCTION public.get_encours_client_blg() FROM public, anon;
REVOKE ALL ON FUNCTION public.get_encours_client_blg_detail(integer) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.get_encours_client_blg() TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_encours_client_blg_detail(integer) TO authenticated;
