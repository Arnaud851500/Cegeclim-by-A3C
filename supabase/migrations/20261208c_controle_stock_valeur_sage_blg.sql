-- ============================================================================
-- 20261208c_controle_stock_valeur_sage_blg.sql
-- Contrôle quantités et PUMP par dépôt : SAGE (photo du soir) ↔ BLG.
-- ----------------------------------------------------------------------------
-- SAGE   : quantités de la dernière photo du soir (stock_depot_snapshot_journalier,
--          capture de 23h20 heure de Paris) — l'état repris dans BLG.
--          La photo ne garde pas les montants : CMUP = valeur / quantité du stock
--          SAGE actuel du dépôt (sage.stock_depot), à défaut CMUP de l'article tous
--          dépôts. Valeur SAGE = quantité de la photo × CMUP.
-- BLG    : blg.article_part_stock (quantité, average_weighted_purchase_price) ;
--          article rapproché par v_controle_article_blg_cles, dépôt par libellé.
--          Le champ « PUMP » BLG contient selon les lignes le PUMP unitaire ou la
--          valeur totale du stock du dépôt : la vue indique l'interprétation retenue.
-- Statut : ordre de priorité — écart qté, pas de stock BLG, sans valeur BLG,
--          sans CMUP SAGE, PUMP OK (unitaire), champ = valeur totale, écart PUMP.
--          Tolérance PUMP : 1 % (min. 0,02 €).
-- Lecture : Supabase (Table editor → export CSV) ; pas d'accès anon / authenticated.
-- ============================================================================

create or replace view public.v_controle_stock_valeur_sage_blg
with (security_invoker = true) as
with photo as (
  select max(date_stock) as date_stock
  from public.stock_depot_snapshot_journalier
  where (captured_at at time zone 'Europe/Paris')::time >= time '23:00'
),
h as (
  select upper(trim(s.reference)) ref, upper(trim(s.sto_dep)) dep, sum(s.sto_qte) qte, max(s.captured_at) captured_at
  from public.stock_depot_snapshot_journalier s join photo p on p.date_stock = s.date_stock
  group by 1, 2
),
k as (select upper(trim(ar_ref)) ref, part_id from public.v_controle_article_blg_cles),
b as (
  select k.ref, upper(trim(w.title)) dep, w.code, s.quantity qte, s.average_weighted_purchase_price champ, s.synced_at
  from blg.article_part_stock s
  join blg.article_warehouse w on w.id = s.warehouse_fk
  join k on k.part_id = s.part_fk
),
cd as (
  select upper(trim(sto_art_num)) ref, upper(trim(sto_dep)) dep, sum(sto_montant) / nullif(sum(sto_qte), 0) cmup
  from sage.stock_depot group by 1, 2 having sum(sto_qte) > 0
),
ca as (
  select upper(trim(sto_art_num)) ref, sum(sto_montant) / nullif(sum(sto_qte), 0) cmup
  from sage.stock_depot group by 1 having sum(sto_qte) > 0
),
l as (
  select coalesce(h.ref, b.ref) ref, coalesce(h.dep, b.dep) dep, b.code,
         coalesce(h.qte, 0) qte_sage, coalesce(b.qte, 0) qte_blg, b.champ,
         coalesce(cd.cmup, ca.cmup) cmup, case when cd.cmup is not null then 'dépôt' when ca.cmup is not null then 'article' end cmup_origine,
         h.captured_at, b.synced_at
  from h
  full join b on b.ref = h.ref and b.dep = h.dep
  left join cd on cd.ref = coalesce(h.ref, b.ref) and cd.dep = coalesce(h.dep, b.dep)
  left join ca on ca.ref = coalesce(h.ref, b.ref)
  where coalesce(h.qte, 0) <> 0 or coalesce(b.qte, 0) <> 0
),
i as (
  select l.*,
    case when l.qte_blg <= 0 or l.champ is null or l.cmup is null then null
         when abs(l.champ - l.cmup) <= greatest(0.01 * l.cmup, 0.02) then 'unitaire'
         when abs(l.champ / l.qte_blg - l.cmup) <= greatest(0.01 * l.cmup, 0.02) then 'valeur totale'
         else 'unitaire (supposé)' end as interpretation
  from l
)
select
  i.ref                                   as reference_article,
  a.designation,
  a.famille,
  a.fournisseur_principal,
  i.dep                                   as depot,
  i.code                                  as code_depot_blg,
  i.qte_sage                              as qte_sage_photo,
  i.qte_blg,
  i.qte_blg - i.qte_sage                  as ecart_qte,
  round(i.cmup::numeric, 4)               as cmup_sage,
  i.cmup_origine,
  round((i.qte_sage * i.cmup)::numeric, 2) as valeur_sage,
  round(i.champ::numeric, 4)              as champ_pump_blg_brut,
  i.interpretation                        as interpretation_champ_blg,
  round((case when i.interpretation = 'valeur totale' then i.champ / nullif(i.qte_blg, 0) else i.champ end)::numeric, 4) as pump_blg,
  round((case when i.interpretation = 'valeur totale' then i.champ else i.champ * i.qte_blg end)::numeric, 2)          as valeur_blg,
  round((100 * ((case when i.interpretation = 'valeur totale' then i.champ / nullif(i.qte_blg, 0) else i.champ end) - i.cmup) / nullif(i.cmup, 0))::numeric, 2) as ecart_pump_pct,
  round(((case when i.interpretation = 'valeur totale' then i.champ else i.champ * i.qte_blg end) - i.qte_sage * i.cmup)::numeric, 2) as ecart_valeur,
  case
    when i.qte_blg <> i.qte_sage then 'Écart quantité'
    when i.qte_blg <= 0           then 'Pas de stock BLG'
    when i.champ is null          then 'Sans valeur BLG'
    when i.cmup is null           then 'Sans CMUP SAGE'
    when i.interpretation = 'unitaire'      then 'OK'
    when i.interpretation = 'valeur totale' then 'Champ BLG = valeur totale'
    else 'Écart PUMP'
  end as statut,
  (i.captured_at at time zone 'Europe/Paris') as photo_sage_le,
  (i.synced_at at time zone 'Europe/Paris')   as blg_synchro_le
from i
left join public.ref_articles a on upper(trim(a.reference_article)) = i.ref;

revoke all on public.v_controle_stock_valeur_sage_blg from anon, authenticated;
comment on view public.v_controle_stock_valeur_sage_blg is
  'Contrôle quantités / PUMP par dépôt : photo SAGE du soir (23h20) ↔ BLG. Voir 20261208c_controle_stock_valeur_sage_blg.sql.';
