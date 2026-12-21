-- Encours client BLG : les factures comptées dans l'encours ne sont plus celles émises depuis
-- la bascule (01/11/2026) mais celles des 3 derniers mois glissants (date de facture >=
-- aujourd'hui - 3 mois). Colonne factures_dues_depuis_bascule renommée factures_dues_3_mois
-- (d'où DROP / CREATE de la vue). Les autres règles sont inchangées
-- (voir 20261214_encours_client_blg.sql).

DROP VIEW IF EXISTS blg.encours_client_blg;

CREATE VIEW blg.encours_client_blg
WITH (security_invoker = true) AS
WITH eco AS (
    SELECT part_fk, sum(amount) AS deee_ht
    FROM blg.account_eco_contribution
    GROUP BY part_fk
),
cmd AS (
    SELECT q.id,
           COALESCE(q.payer_fk, q.billing_fk) AS partner_id,
           q.amount_with_tax,
           (q.last_update::date = DATE '2026-10-28' AND q.created_at < DATE '2026-10-28') AS suspecte
    FROM blg.sale_quote q
    WHERE q.type = 'sale' AND q.status_fk IN (43, 45, 48)
),
lignes AS (
    SELECT c.partner_id,
           l.quantity AS q,
           COALESCE(l.quantity_delivered, 0) AS qd,
           COALESCE(l.quantity_invoiced, 0) AS qi,
           l.total_price_inc_tax / l.quantity + COALESCE(e.deee_ht, 0) * 1.2 AS pu_ttc
    FROM cmd c
    JOIN blg.sale_quote_line l ON l.quote_fk = c.id
    LEFT JOIN eco e ON e.part_fk = l.article_fk
    WHERE NOT c.suspecte
      AND l.quantity <> 0
      AND l.type NOT IN ('comment', 'ecoContribution')
),
cmd_agg AS (
    SELECT partner_id,
           sum(GREATEST(qd - qi, 0) * pu_ttc) AS livre_non_facture,
           sum(GREATEST(q - GREATEST(qd, qi), 0) * pu_ttc) AS cdc_reste_a_livrer
    FROM lignes
    GROUP BY partner_id
),
suspectes AS (
    SELECT partner_id, count(*) AS nb, sum(amount_with_tax) AS montant
    FROM cmd WHERE suspecte
    GROUP BY partner_id
),
fac AS (
    SELECT COALESCE(i.payer_fk, i.invoicee_fk) AS partner_id,
           sum(CASE WHEN i.type = 'customerRefundDocument' THEN -abs(i.amount_due) ELSE i.amount_due END) AS factures_dues,
           sum(CASE WHEN i.type = 'customerRefundDocument' THEN -abs(i.amount_due) ELSE i.amount_due END)
               FILTER (WHERE i.invoice_date >= current_date - interval '3 months') AS factures_dues_3_mois,
           count(*) AS nb_factures_dues,
           min(i.invoice_date) AS plus_ancienne_facture_due
    FROM blg.invoice_invoice i
    WHERE i.status_fk IN (59, 36)
      AND i.type IN ('customerInvoiceDocument', 'customerRefundDocument')
    GROUP BY 1
),
bl_avec_cdc AS (
    SELECT DISTINCT vl_docnum
    FROM sage.activite_non_facturee
    WHERE vl_doctype = '3' AND COALESCE(vl_dlpiecebc, '') <> ''
),
sg AS (
    SELECT e.numero_tiers,
           sum(CASE WHEN e.type_doc_code::int = 3 THEN e.montant_ttc
                    WHEN e.type_doc_code::int = 4 THEN -e.montant_ttc ELSE 0 END) AS livre_non_facture,
           sum(CASE WHEN e.type_doc_code::int = 3 AND b.vl_docnum IS NULL THEN e.montant_ttc
                    WHEN e.type_doc_code::int = 4 THEN -e.montant_ttc ELSE 0 END) AS bl_br_sans_cdc,
           sum(CASE WHEN e.type_doc_code::int IN (1, 2) THEN e.montant_ttc ELSE 0 END) AS cdc_non_livre
    FROM sage.entete_activite_non_fac e
    LEFT JOIN bl_avec_cdc b ON b.vl_docnum = e.numero_piece
    WHERE e.domaine::text = '0'
    GROUP BY e.numero_tiers
),
base AS (
    SELECT t.partner_id, t.numero_tiers, t.intitule_tiers, t.limite_encours, t.montant_assurance_credit,
           rt.encours_autorise AS sage_limite_encours, rt.mise_en_sommeil AS sage_mise_en_sommeil,
           round(COALESCE(f.factures_dues, 0)::numeric, 2) AS factures_dues,
           round(COALESCE(f.factures_dues_3_mois, 0)::numeric, 2) AS factures_dues_3_mois,
           COALESCE(f.nb_factures_dues, 0)::integer AS nb_factures_dues,
           f.plus_ancienne_facture_due,
           round(COALESCE(c.livre_non_facture, 0)::numeric, 2) AS livre_non_facture,
           round(COALESCE(c.cdc_reste_a_livrer, 0)::numeric, 2) AS cdc_reste_a_livrer,
           COALESCE(s.nb, 0)::integer AS commandes_suspectes_nb,
           round(COALESCE(s.montant, 0)::numeric, 2) AS commandes_suspectes_montant,
           round(COALESCE(sg.livre_non_facture, 0)::numeric, 2) AS sage_livre_non_facture,
           round(COALESCE(sg.bl_br_sans_cdc, 0)::numeric, 2) AS sage_bl_br_sans_cdc,
           round(COALESCE(sg.cdc_non_livre, 0)::numeric, 2) AS sage_cdc_non_livre
    FROM blg.ref_tiers_blg t
    LEFT JOIN public.ref_tiers rt ON rt.numero = t.numero_tiers
    LEFT JOIN fac f ON f.partner_id = t.partner_id
    LEFT JOIN cmd_agg c ON c.partner_id = t.partner_id
    LEFT JOIN suspectes s ON s.partner_id = t.partner_id
    LEFT JOIN sg ON sg.numero_tiers = t.numero_tiers
    WHERE NOT COALESCE(t.est_adresse_livraison, false)
      AND NOT COALESCE(t.est_entite_interne_cegeclim, false)
)
SELECT b.*,
       b.factures_dues_3_mois + b.livre_non_facture + b.cdc_reste_a_livrer AS encours_blg,
       b.factures_dues + b.livre_non_facture + b.cdc_reste_a_livrer AS encours_blg_toutes_factures,
       CASE WHEN b.limite_encours > 0
            THEN round(((b.factures_dues_3_mois + b.livre_non_facture + b.cdc_reste_a_livrer)
                        / b.limite_encours::numeric * 100), 1) END AS taux_utilisation_pct,
       b.livre_non_facture - (b.sage_livre_non_facture - b.sage_bl_br_sans_cdc) AS ecart_livre_non_facture,
       b.cdc_reste_a_livrer - b.sage_cdc_non_livre AS ecart_cdc
FROM base b
WHERE b.factures_dues <> 0 OR b.livre_non_facture <> 0 OR b.cdc_reste_a_livrer <> 0
   OR b.commandes_suspectes_nb > 0 OR b.sage_livre_non_facture <> 0 OR b.sage_cdc_non_livre <> 0
   OR COALESCE(b.limite_encours, 0) > 0;

COMMENT ON VIEW blg.encours_client_blg IS
  'Encours client TTC reconstitué dans BLG (factures dues, livré non facturé, reste à livrer) et comparé aux pièces SAGE non facturées. Factures comptées dans l''encours : émises depuis 3 mois glissants. Voir migrations 20261214_encours_client_blg.sql et 20261214c_encours_client_blg_3_mois.sql.';

REVOKE ALL ON blg.encours_client_blg FROM anon, authenticated;

-- Détail client : indicateur 'recente' (facture des 3 derniers mois) à la place de 'depuis_bascule'.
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
               'recente', i.invoice_date >= current_date - interval '3 months'
             ) order by i.invoice_date desc)
      from blg.invoice_invoice i
      where coalesce(i.payer_fk, i.invoicee_fk) = p_partner_id
        and i.status_fk in (59, 36)
        and i.type in ('customerInvoiceDocument', 'customerRefundDocument')
    ), '[]'::jsonb)
  );
end;
$function$;

