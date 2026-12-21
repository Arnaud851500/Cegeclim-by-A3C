-- 16/12/2026 — Stock & PUMP SAGE ↔ BLG : rectifications PAMP saisies dans BLG
--
-- Une « Rectification PAMP » BLG crée une ligne reset dans blg.article_part_movement_price_history
-- (prix saisi dans purchase_price) ; le PAMP n'est recalculé que la nuit (~21h35, heure de Paris).
-- Constat sur les rectifications de nov./déc. 2026 : le recalcul ne prend la valeur que si le
-- stock du dépôt est positif au moment de la saisie ; sinon le PAMP reste vide.
--
-- Nouveaux statuts (prioritaires) :
--   'Rectification en attente'    : saisie = CMUP SAGE, recalcul de nuit (ou synchro du stock) pas encore passé ;
--   (uniquement quand les quantités SAGE / BLG sont égales : un écart de quantité reste prioritaire)
--   'Rectification non appliquée' : recalcul passé, PAMP toujours vide / différent.
-- Nouvelles colonnes : pamp_rectifie, pamp_rectifie_le, rectification_statut.

create index if not exists article_part_movement_price_history_reset_idx
  on blg.article_part_movement_price_history (stock_fk, movement_date desc)
  where reset;

create or replace view public.v_controle_stock_valeur_sage_blg as
 WITH photo AS (
         SELECT max(stock_depot_snapshot_journalier.date_stock) AS date_stock
           FROM stock_depot_snapshot_journalier
          WHERE (stock_depot_snapshot_journalier.captured_at AT TIME ZONE 'Europe/Paris'::text)::time without time zone >= '23:00:00'::time without time zone
        ), h AS (
         SELECT upper(TRIM(BOTH FROM s.reference)) AS ref,
            upper(TRIM(BOTH FROM s.sto_dep)) AS dep,
            sum(s.sto_qte) AS qte,
            max(s.captured_at) AS captured_at
           FROM stock_depot_snapshot_journalier s
             JOIN photo p ON p.date_stock = s.date_stock
          GROUP BY (upper(TRIM(BOTH FROM s.reference))), (upper(TRIM(BOTH FROM s.sto_dep)))
        ), k AS (
         SELECT upper(TRIM(BOTH FROM v_controle_article_blg_cles.ar_ref)) AS ref,
            v_controle_article_blg_cles.part_id
           FROM v_controle_article_blg_cles
        ), b AS (
         SELECT k.ref,
            upper(TRIM(BOTH FROM w.title)) AS dep,
            w.code,
            w.id AS warehouse_id,
            s.id AS stock_id,
            s.quantity AS qte,
            s.average_weighted_purchase_price AS champ,
            s.synced_at
           FROM blg.article_part_stock s
             JOIN blg.article_warehouse w ON w.id = s.warehouse_fk
             JOIN k ON k.part_id = s.part_fk
        ), cd AS (
         SELECT upper(TRIM(BOTH FROM stock_depot.sto_art_num)) AS ref,
            upper(TRIM(BOTH FROM stock_depot.sto_dep)) AS dep,
            sum(stock_depot.sto_montant) / NULLIF(sum(stock_depot.sto_qte), 0::numeric) AS cmup
           FROM sage.stock_depot
          GROUP BY (upper(TRIM(BOTH FROM stock_depot.sto_art_num))), (upper(TRIM(BOTH FROM stock_depot.sto_dep)))
         HAVING sum(stock_depot.sto_qte) > 0::numeric
        ), ca AS (
         SELECT upper(TRIM(BOTH FROM stock_depot.sto_art_num)) AS ref,
            sum(stock_depot.sto_montant) / NULLIF(sum(stock_depot.sto_qte), 0::numeric) AS cmup
           FROM sage.stock_depot
          GROUP BY (upper(TRIM(BOTH FROM stock_depot.sto_art_num)))
         HAVING sum(stock_depot.sto_qte) > 0::numeric
        ), l AS (
         SELECT COALESCE(h.ref, b.ref) AS ref,
            COALESCE(h.dep, b.dep) AS dep,
            b.code,
            b.warehouse_id,
            b.stock_id,
            COALESCE(h.qte, 0::numeric) AS qte_sage,
            COALESCE(b.qte, 0::double precision) AS qte_blg,
            b.champ,
            COALESCE(cd.cmup, ca.cmup) AS cmup,
                CASE
                    WHEN cd.cmup IS NOT NULL THEN 'dépôt'::text
                    WHEN ca.cmup IS NOT NULL THEN 'article'::text
                    ELSE NULL::text
                END AS cmup_origine,
            h.captured_at,
            b.synced_at
           FROM h
             FULL JOIN b ON b.ref = h.ref AND b.dep = h.dep
             LEFT JOIN cd ON cd.ref = COALESCE(h.ref, b.ref) AND cd.dep = COALESCE(h.dep, b.dep)
             LEFT JOIN ca ON ca.ref = COALESCE(h.ref, b.ref)
          WHERE COALESCE(h.qte, 0::numeric) <> 0::numeric OR COALESCE(b.qte, 0::double precision) <> 0::double precision
        ), i AS (
         SELECT l.ref, l.dep, l.code, l.warehouse_id, l.stock_id, l.qte_sage, l.qte_blg, l.champ, l.cmup, l.cmup_origine, l.captured_at, l.synced_at,
                CASE
                    WHEN l.qte_blg <= 0::double precision OR l.champ IS NULL OR l.cmup IS NULL THEN NULL::text
                    WHEN abs(l.champ - l.cmup::double precision) <= GREATEST(0.01 * l.cmup, 0.02)::double precision THEN 'unitaire'::text
                    WHEN abs(l.champ / l.qte_blg - l.cmup::double precision) <= GREATEST(0.01 * l.cmup, 0.02)::double precision THEN 'valeur totale'::text
                    ELSE 'unitaire (supposé)'::text
                END AS interpretation
           FROM l
        ), rr AS (
         -- Dernière « Rectification PAMP » saisie dans BLG pour le stock (ligne reset).
         -- Le recalcul de nuit (~21h35) renseigne average_weighted_purchase_price et last_update :
         --   last_update = movement_date et PAMP vide  → en attente du recalcul ;
         --   recalcul passé et PAMP vide               → non appliquée (stock ≤ 0 au moment de la saisie).
         SELECT DISTINCT ON (r.stock_fk) r.stock_fk,
            r.purchase_price,
            r.average_weighted_purchase_price AS awpp,
            r.movement_date,
            r.last_update
           FROM blg.article_part_movement_price_history r
          WHERE r.reset
          ORDER BY r.stock_fk, r.movement_date DESC, r.id DESC
        ), af AS (
         SELECT DISTINCT ON (upper(TRIM(BOTH FROM f.ar_ref))) upper(TRIM(BOTH FROM f.ar_ref)) AS ref,
            NULLIF(btrim(f.af_reffourniss), ''::text) AS ref_fournisseur,
            NULLIF(btrim(f.ct_num), ''::text) AS ct_num
           FROM sage.article_fournisseur f
          ORDER BY (upper(TRIM(BOTH FROM f.ar_ref))), (f.af_principal = '1'::text) DESC, f.id
        )
 SELECT i.ref AS reference_article,
    a.designation,
    a.famille,
    a.fournisseur_principal,
    i.dep AS depot,
    i.code AS code_depot_blg,
    i.qte_sage AS qte_sage_photo,
    i.qte_blg,
    i.qte_blg - i.qte_sage::double precision AS ecart_qte,
    round(i.cmup, 4) AS cmup_sage,
    i.cmup_origine,
    round(i.qte_sage * i.cmup, 2) AS valeur_sage,
    round(i.champ::numeric, 4) AS champ_pump_blg_brut,
    i.interpretation AS interpretation_champ_blg,
    round(
        CASE
            WHEN i.interpretation = 'valeur totale'::text THEN i.champ / NULLIF(i.qte_blg, 0::double precision)
            ELSE i.champ
        END::numeric, 4) AS pump_blg,
    round(
        CASE
            WHEN i.interpretation = 'valeur totale'::text THEN i.champ
            ELSE i.champ * i.qte_blg
        END::numeric, 2) AS valeur_blg,
    round((100::double precision * (
        CASE
            WHEN i.interpretation = 'valeur totale'::text THEN i.champ / NULLIF(i.qte_blg, 0::double precision)
            ELSE i.champ
        END - i.cmup::double precision) / NULLIF(i.cmup, 0::numeric)::double precision)::numeric, 2) AS ecart_pump_pct,
    round((
        CASE
            WHEN i.interpretation = 'valeur totale'::text THEN i.champ
            ELSE i.champ * i.qte_blg
        END - (i.qte_sage * i.cmup)::double precision)::numeric, 2) AS ecart_valeur,
        CASE
            WHEN i.qte_blg = i.qte_sage::double precision AND rr.stock_fk IS NOT NULL
                 AND ((rr.awpp IS NULL AND rr.last_update <= rr.movement_date) OR (rr.awpp IS NOT NULL AND rr.last_update > i.synced_at))
                 AND i.cmup IS NOT NULL AND abs(rr.purchase_price - i.cmup::double precision) <= GREATEST(0.01 * i.cmup, 0.02)::double precision
                 AND (i.champ IS NULL OR abs(COALESCE(i.champ, 0) - i.cmup::double precision) > GREATEST(0.01 * i.cmup, 0.02)::double precision)
              THEN 'Rectification en attente'::text
            WHEN i.qte_blg = i.qte_sage::double precision AND rr.stock_fk IS NOT NULL AND rr.awpp IS NULL AND rr.last_update > rr.movement_date
                 AND (i.champ IS NULL OR i.cmup IS NULL OR abs(i.champ - i.cmup::double precision) > GREATEST(0.01 * i.cmup, 0.02)::double precision)
              THEN 'Rectification non appliquée'::text
            ELSE (CASE
            WHEN i.qte_blg <> i.qte_sage::double precision THEN 'Écart quantité'::text
            WHEN i.qte_blg <= 0::double precision THEN 'Pas de stock BLG'::text
            WHEN i.champ IS NULL THEN 'Sans valeur BLG'::text
            WHEN i.cmup IS NULL THEN 'Sans CMUP SAGE'::text
            WHEN i.interpretation = 'unitaire'::text THEN 'OK'::text
            WHEN i.interpretation = 'valeur totale'::text THEN 'Champ BLG = valeur totale'::text
            ELSE 'Écart PUMP'::text
        END)
        END AS statut,
    (i.captured_at AT TIME ZONE 'Europe/Paris'::text) AS photo_sage_le,
    (i.synced_at AT TIME ZONE 'Europe/Paris'::text) AS blg_synchro_le,
    p.id AS id_blg,
    COALESCE(NULLIF(btrim(p.internal_reference), ''::text), i.ref) AS ref_interne,
    COALESCE(NULLIF(btrim(p.reference), ''::text), af.ref_fournisseur) AS ref_fournisseur,
    COALESCE(NULLIF(btrim(sup.title), ''::text), af.ct_num, a.fournisseur_principal) AS fournisseur,
    COALESCE(i.warehouse_id, w2.id) AS blg_warehouse_id,
    rr.purchase_price AS pamp_rectifie,
    (rr.movement_date AT TIME ZONE 'Europe/Paris'::text) AS pamp_rectifie_le,
        CASE
            WHEN rr.stock_fk IS NULL THEN NULL::text
            WHEN rr.awpp IS NOT NULL AND rr.last_update > i.synced_at THEN 'en attente'::text
            WHEN rr.awpp IS NOT NULL THEN 'appliquée'::text
            WHEN rr.last_update <= rr.movement_date THEN 'en attente'::text
            ELSE 'non appliquée'::text
        END AS rectification_statut
   FROM i
     LEFT JOIN ref_articles a ON upper(TRIM(BOTH FROM a.reference_article)) = i.ref
     LEFT JOIN k ON k.ref = i.ref
     LEFT JOIN blg.article_part p ON p.id = k.part_id
     LEFT JOIN blg.article_supplier sup ON sup.id = p.supplier_fk
     LEFT JOIN af ON af.ref = i.ref
     LEFT JOIN rr ON rr.stock_fk = i.stock_id
     LEFT JOIN blg.article_warehouse w2 ON i.warehouse_id IS NULL AND upper(TRIM(BOTH FROM w2.title)) = i.dep;
