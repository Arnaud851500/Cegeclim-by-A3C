-- ============================================================================
-- 20261210_stock_groupe_disponibilite_perf.sql
-- Écran « Vision dispo par groupe d'article » (/stock/groupes) : statement timeout.
-- get_stock_groupe_disponibilite interrogeait v_portefeuille_couverture_stock
-- (≈ 2 s par évaluation, calcul global du portefeuille) dans une sous-requête
-- corrélée par référence + deux autres fois : > 30 s pour un groupe de 12 réf.
-- Correctif : la vue (et les réceptions) sont lues UNE fois, filtrées sur les
-- références du groupe (= any(array(...)) : le semi-join « in (select…) »
-- donnait un plan 6× plus lent), dans des CTE matérialisées. Résultat identique.
-- ============================================================================

create or replace function public.get_stock_groupe_disponibilite(p_references text[], p_periodes date[])
returns jsonb
language sql
stable security definer
set search_path to 'public'
as $function$
with refs as (select distinct upper(trim(r)) r from unnest(p_references) r where trim(r) <> ''),
periodes as (select distinct p from unnest(p_periodes) p),
pcs as materialized (
  select * from v_portefeuille_couverture_stock where reference_article = any(array(select r from refs))
),
rcp as materialized (
  select * from v_couverture_stock_receptions where reference_article = any(array(select r from refs))
),
s0 as materialized (
  select r.r ref, coalesce((select max(stock_disponible) from pcs v where v.reference_article = r.r),
                          (select stock_disponible from v_stock_articles_latest l where l.reference_article = r.r), 0) s,
         (select designation from v_stock_articles_latest l where l.reference_article = r.r) designation
  from refs r
),
ev as (
  select reference_article ref, date_reception_retenue d, 0 o, quantite_attendue q from rcp
  union all
  select reference_article, greatest(date_livraison, current_date), 1, -quantite from pcs
),
run as materialized (
  select e.ref, e.d, e.o, e.q, s0.s + sum(e.q) over (partition by e.ref order by e.d, e.o rows unbounded preceding) apres
  from ev e join s0 on s0.ref = e.ref
),
atp as materialized (
  select s0.ref, p.p,
    greatest(0, least(
      coalesce((select min(apres) from run where run.ref = s0.ref and run.d >= p.p), 1e12),
      coalesce((select apres from run where run.ref = s0.ref and run.d < p.p order by d desc, o desc limit 1), s0.s))) atp
  from s0 cross join periodes p
),
premiere as (
  select s0.ref,
    case when least(s0.s, coalesce((select min(apres) from run where run.ref = s0.ref), s0.s)) >= 1 then current_date
         else (select min(r1.d) from run r1 where r1.ref = s0.ref and r1.apres >= 1 and not exists (select 1 from run r2 where r2.ref = s0.ref and (r2.d > r1.d or (r2.d = r1.d and r2.o > r1.o)) and r2.apres < 1)) end premiere_date
  from s0
),
cdc as materialized (
  select v.reference_article ref, v.id, v.numero_document, v.nom_tiers, v.numero_tiers, coalesce(v.agence, 'NON AFFECTE') agence, v.date_livraison, v.quantite, v.montant_ht,
         v.statut_couverture, coalesce(v.date_couverture_estimee, greatest(v.date_livraison, current_date)) date_complete, v.date_creation_document
  from pcs v
),
rec as materialized (select reference_article ref, date_reception_retenue d, quantite_attendue q, hypothese_reception, numero_cdf, nom_fournisseur from rcp)
select jsonb_build_object(
  'periodes', (select jsonb_agg(jsonb_build_object('p', p.p,
      'atp', (select sum(atp) from atp where atp.p = p.p),
      'cdc_livrables', (select coalesce(sum(quantite),0) from cdc where date_complete <= p.p),
      'nb_cdc_livrables', (select count(*) from cdc where date_complete <= p.p),
      'receptions', (select coalesce(sum(q),0) from rec where d <= p.p)) order by p.p) from periodes p),
  'references', (select jsonb_agg(jsonb_build_object('ref', s0.ref, 'designation', s0.designation, 'stock_dispo', s0.s,
      'premiere_date', (select premiere_date from premiere where premiere.ref = s0.ref),
      'periodes', (select jsonb_agg(jsonb_build_object('p', a.p, 'atp', a.atp,
          'cdc_livrables', (select coalesce(sum(quantite),0) from cdc where cdc.ref = s0.ref and date_complete <= a.p),
          'receptions', (select coalesce(sum(q),0) from rec where rec.ref = s0.ref and d <= a.p)) order by a.p) from atp a where a.ref = s0.ref)) order by s0.ref) from s0),
  'agences', (select jsonb_agg(jsonb_build_object('agence', ag.agence,
      'periodes', (select jsonb_agg(jsonb_build_object('p', p.p, 'q', (select coalesce(sum(quantite),0) from cdc where cdc.agence = ag.agence and date_complete <= p.p), 'nb', (select count(*) from cdc where cdc.agence = ag.agence and date_complete <= p.p)) order by p.p) from periodes p),
      'total', (select sum(quantite) from cdc where cdc.agence = ag.agence)) order by (select sum(quantite) from cdc where cdc.agence = ag.agence) desc)
      from (select distinct agence from cdc) ag),
  'receptions', (select jsonb_agg(jsonb_build_object('d', d, 'q', q, 'n', n, 'refs', refs) order by d) from (
      select d, sum(q) q, count(*) n, jsonb_object_agg(ref, q) refs from (select ref, d, sum(q) q from rec group by 1,2) t group by d) t2),
  'cdc', (select jsonb_agg(jsonb_build_object('ref', ref, 'id', id, 'numero_document', numero_document, 'nom_tiers', nom_tiers, 'numero_tiers', numero_tiers, 'agence', agence,
      'date_creation', date_creation_document, 'date_livraison', date_livraison, 'date_complete', date_complete, 'quantite', quantite, 'montant_ht', montant_ht, 'statut', statut_couverture) order by date_complete, ref, numero_document) from cdc)
);
$function$;
