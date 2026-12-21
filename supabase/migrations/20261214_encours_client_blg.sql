-- Encours client reconstitué dans BLG Prod, comparé à SAGE.
--
-- Transpose les colonnes du fichier de solvabilité SAGE :
--   AM  factures non acquittées         -> factures_dues (reste dû, avoirs en négatif)
--   AN  BL/BR livrés non facturés       -> livre_non_facture (qté livrée - qté facturée)
--   AO  BC/PL non encore livrés         -> cdc_reste_a_livrer (qté - max(livrée, facturée))
-- Tous les montants sont TTC, comme dans SAGE.
--
-- Règles :
--  * Commandes retenues : type 'sale', statuts 48 (validée), 43 (en cours), 45 (à facturer).
--  * DEEE : SAGE l'inclut dans le prix de chaque ligne ; BLG porte une ligne globale
--    'ecoContribution' (parfois absente). On ignore cette ligne et on ajoute la DEEE
--    article par article (account_eco_contribution x 1,2), ce qui la répartit
--    correctement en cas de livraison partielle.
--  * Lignes non livrables (mise en service, transport, taxes) : qté livrée à 0,
--    elles restent donc dans le reste à livrer jusqu'à leur facturation (comme SAGE).
--  * Commandes « fantômes » : ouvertes dans BLG mais soldées dans SAGE, repérées par la
--    mise à jour de masse du 28/10/2026. Exclues du calcul, comptées à part
--    (commandes_suspectes_*) pour être soldées dans BLG.
--  * Factures : le statut de règlement BLG n'est pas fiable sur l'historique (règlements
--    SAGE non remontés). On donne le total BLG brut et le total limité aux factures
--    émises depuis la bascule (01/11/2026), qui colle à SAGE pour ~2/3 des clients.
--  * Côté SAGE (pièces non facturées de la nuit) : BL - BR et BC + PL, avec la part
--    des BL sans commande (invisible dans BLG).

CREATE OR REPLACE VIEW blg.encours_client_blg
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
               FILTER (WHERE i.invoice_date >= DATE '2026-11-01') AS factures_dues_depuis_bascule,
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
           round(COALESCE(f.factures_dues_depuis_bascule, 0)::numeric, 2) AS factures_dues_depuis_bascule,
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
       b.factures_dues_depuis_bascule + b.livre_non_facture + b.cdc_reste_a_livrer AS encours_blg,
       b.factures_dues + b.livre_non_facture + b.cdc_reste_a_livrer AS encours_blg_toutes_factures,
       CASE WHEN b.limite_encours > 0
            THEN round(((b.factures_dues_depuis_bascule + b.livre_non_facture + b.cdc_reste_a_livrer)
                        / b.limite_encours::numeric * 100), 1) END AS taux_utilisation_pct,
       b.livre_non_facture - (b.sage_livre_non_facture - b.sage_bl_br_sans_cdc) AS ecart_livre_non_facture,
       b.cdc_reste_a_livrer - b.sage_cdc_non_livre AS ecart_cdc
FROM base b
WHERE b.factures_dues <> 0 OR b.livre_non_facture <> 0 OR b.cdc_reste_a_livrer <> 0
   OR b.commandes_suspectes_nb > 0 OR b.sage_livre_non_facture <> 0 OR b.sage_cdc_non_livre <> 0
   OR COALESCE(b.limite_encours, 0) > 0;

COMMENT ON VIEW blg.encours_client_blg IS
  'Encours client TTC reconstitué dans BLG (factures dues, livré non facturé, reste à livrer) et comparé aux pièces SAGE non facturées. Voir migration 20261214_encours_client_blg.sql pour les règles.';

REVOKE ALL ON blg.encours_client_blg FROM anon, authenticated;
