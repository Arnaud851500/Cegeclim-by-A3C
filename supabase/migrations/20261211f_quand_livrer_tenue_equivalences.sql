-- 11/12/2026 : « Quand puis-je livrer » — durée de tenue de la promesse et équivalences.
--
-- 1) ql_tenue_promesse(p_lignes) : pour chaque (référence, quantité), combien de jours la date
--    promise aujourd'hui reste tenable si la commande arrive plus tard, compte tenu des prises
--    de commande des autres clients (rythme = conso prévisionnelle 3 mois mu_fut3, sinon
--    moyenne 12 mois mu12, de v_appro_article_conso_profil, ramenée au jour).
--    Même projection que get_quand_livrer_dispo : stock dispo − CDC à leur date + CDF à leur
--    date, ATP(d) = min du solde sur [d, d + délai appro]. Promesse p = premier jour (≤ 60)
--    où ATP ≥ quantité. Si la commande arrive au jour t, les autres clients ont pris r·t :
--    la promesse tient tant qu'il existe un jour k ∈ [t, max(p, t)] avec ATP(k) − r·t > qte − 1
--    (une unité entière doit être consommée au-delà de la marge pour casser la promesse).
--    tenue_jours = premier t (≤ 60) où ce n'est plus le cas ; null = tient au-delà de 60 j
--    (ou pas de consommation, ou promesse au-delà de 60 j).
-- 2) get_quand_livrer_projection(p_lignes) : tenue par référence + équivalences de
--    stock_equivalences (ref_cible → ref_backup par rang), chacune avec sa dispo
--    (get_quand_livrer_dispo pour la quantité de la ligne) et sa propre tenue.

create or replace function public.ql_tenue_promesse(p_lignes jsonb)
 returns table(reference_article text, qte numeric, promesse_j integer, tenue_jours integer, marge numeric, conso_mois numeric)
 language sql
 stable security definer
 set search_path to 'public'
as $function$
with auj as (select (now() at time zone 'Europe/Paris')::date d),
lg as (
  select distinct upper(trim(x->>'ref')) ref, coalesce(nullif(x->>'qte','')::numeric, 1) qte
  from jsonb_array_elements(coalesce(p_lignes, '[]'::jsonb)) x
  where coalesce(trim(x->>'ref'), '') <> ''
),
refs as (select distinct ref from lg),
dl as materialized (
  select r.ref,
    coalesce(nullif(p.mu_fut3, 0), p.mu12, 0)::numeric / 30.4 r,
    coalesce(m.delai_appro_ref_jours, c.delai_median_jours, da.delai_appro_jours,
             (select valeur from appro_parametres where cle = 'delai_appro_defaut_jours')::integer, 30)::integer h
  from refs r
  left join v_appro_article_conso_profil p on p.reference_article = r.ref
  left join appro_article_stock_min m on m.reference_article = r.ref
  left join appro_delai_constate c on c.reference_article = r.ref
  left join v_appro_delai_article da on da.reference_article = r.ref
),
besoins as materialized (
  select b.reference_article, b.date_livraison, b.quantite, b.stock_disponible
  from public.get_couverture_stock_besoins(array(select ref from refs)) b
),
s0 as materialized (
  select r.ref, coalesce((select max(b.stock_disponible) from besoins b where b.reference_article = r.ref),
    (select v.stock_disponible from v_stock_articles_latest v where v.reference_article = r.ref), 0)::numeric s
  from refs r
),
ev as (
  select c.reference_article ref, greatest(c.date_reception_retenue::date, a.d) - a.d k, c.quantite_attendue::numeric q
  from v_couverture_stock_receptions c join refs r on r.ref = c.reference_article cross join auj a
  where c.quantite_attendue > 0
  union all
  select b.reference_article, greatest(coalesce(b.date_livraison::date, a.d), a.d) - a.d, -b.quantite::numeric
  from besoins b cross join auj a
),
evk as (select ref, k, sum(q) q from ev group by 1, 2),
solde as materialized (
  select dl.ref, g k, s0.s + sum(coalesce(e.q, 0)) over (partition by dl.ref order by g) sd
  from dl join s0 on s0.ref = dl.ref
  cross join lateral generate_series(0, 60 + dl.h) g
  left join evk e on e.ref = dl.ref and e.k = g
),
atp as materialized (
  select s.ref, s.k, dl.r,
    floor((select min(s2.sd) from solde s2 where s2.ref = s.ref and s2.k between s.k and s.k + dl.h)) a
  from solde s join dl on dl.ref = s.ref
  where s.k <= 60
),
pr as (
  select lg.ref, lg.qte, (select min(a.k) from atp a where a.ref = lg.ref and a.a >= lg.qte)::integer p
  from lg
),
ten as (
  select pr.ref, pr.qte, pr.p,
    (select a.a from atp a where a.ref = pr.ref and a.k = pr.p) a_p,
    (select dl.r from dl where dl.ref = pr.ref) r,
    (select min(t)::integer from generate_series(0, 60) t
      where (select max(a.a) from atp a where a.ref = pr.ref and a.k between t and greatest(pr.p, t))
            - (select dl.r from dl where dl.ref = pr.ref) * t <= pr.qte - 1) brk
  from pr
)
select ten.ref, ten.qte, ten.p,
  case when ten.p is null or coalesce(ten.r, 0) <= 0 then null else ten.brk end,
  case when ten.p is null then null else ten.a_p - ten.qte end,
  round(coalesce(ten.r, 0) * 30.4, 1)
from ten;
$function$;

create or replace function public.get_quand_livrer_projection(p_lignes jsonb)
 returns jsonb
 language sql
 stable security definer
 set search_path to 'public'
as $function$
with lg as (
  select upper(trim(x->>'ref')) ref, sum(coalesce(nullif(x->>'qte','')::numeric, 1)) qte
  from jsonb_array_elements(coalesce(p_lignes, '[]'::jsonb)) x
  where coalesce(trim(x->>'ref'), '') <> '' group by 1
),
eq as (
  select lg.ref cible, upper(trim(e.ref_backup)) backup, e.rang, e.origine, e.commentaire, lg.qte
  from stock_equivalences e join lg on lg.ref = upper(trim(e.ref_cible))
  where upper(trim(e.ref_backup)) <> lg.ref
),
-- une équivalence servant plusieurs cibles est évaluée pour la plus grande quantité
eqq as (select backup ref, max(qte) qte from eq group by 1),
ten as materialized (
  select * from public.ql_tenue_promesse(
    (select coalesce(jsonb_agg(jsonb_build_object('ref', z.ref, 'qte', z.qte)), '[]'::jsonb)
       from (select ref, qte from lg union select ref, qte from eqq) z))
),
dis as materialized (
  select * from public.get_quand_livrer_dispo(
    (select coalesce(jsonb_agg(jsonb_build_object('ref', ref, 'qte', qte)), '[]'::jsonb) from eqq))
),
inf as materialized (
  select * from public.ql_article_infos(array(select ref from eqq))
)
select coalesce(jsonb_agg(jsonb_build_object(
  'ref', lg.ref,
  'qte', lg.qte,
  'promesse_j', t.promesse_j,
  'tenue_jours', t.tenue_jours,
  'marge', t.marge,
  'conso_mois', t.conso_mois,
  'equivalences', coalesce((
    select jsonb_agg(jsonb_build_object(
      'ref', eq.backup, 'rang', eq.rang, 'origine', eq.origine, 'commentaire', eq.commentaire,
      'designation', i.designation, 'sommeil', coalesce(i.sommeil, false),
      'qte_evaluee', eqq.qte,
      'statut', d.statut, 'stock_dispo', d.stock_dispo, 'qte_immediate', d.qte_immediate,
      'date_dispo_complete', d.date_dispo_complete,
      'tenue_jours', te.tenue_jours, 'conso_mois', te.conso_mois
    ) order by eq.rang, eq.backup)
    from eq
    join eqq on eqq.ref = eq.backup
    left join dis d on d.reference_article = eq.backup
    left join inf i on i.reference_article = eq.backup
    left join ten te on te.reference_article = eq.backup and te.qte = eqq.qte
    where eq.cible = lg.ref), '[]'::jsonb)
)), '[]'::jsonb)
from lg
left join ten t on t.reference_article = lg.ref and t.qte = lg.qte;
$function$;

revoke all on function public.ql_tenue_promesse(jsonb) from public, anon;
grant execute on function public.ql_tenue_promesse(jsonb) to authenticated;
revoke all on function public.get_quand_livrer_projection(jsonb) from public, anon;
grant execute on function public.get_quand_livrer_projection(jsonb) to authenticated;
