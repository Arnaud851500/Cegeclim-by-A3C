-- ============================================================================
-- 20261208_appro_demande_mode_fournisseur_article.sql
-- Calcul de besoin : mode de demande (demande déduite du stock sur le délai L)
-- surchargeable par fournisseur et par référence.
--   1 = réservé SAGE daté ≤ réception, 2 = conso (μ × L / 30), 3 = max des deux.
-- Priorité : article > fournisseur > appro_parametres.projection_demande_mode (global).
-- NULL = hérite du niveau supérieur.
-- ============================================================================

alter table public.appro_fournisseur_strategie add column if not exists demande_mode smallint;
alter table public.appro_fournisseur_strategie drop constraint if exists appro_fournisseur_strategie_demande_mode_check;
alter table public.appro_fournisseur_strategie
  add constraint appro_fournisseur_strategie_demande_mode_check check (demande_mode is null or demande_mode in (1, 2, 3));
comment on column public.appro_fournisseur_strategie.demande_mode is
  'Demande déduite du stock sur le délai L : 1 réservé, 2 conso, 3 max des deux. NULL = paramètre global projection_demande_mode.';

alter table public.appro_article_stock_min add column if not exists demande_mode smallint;
alter table public.appro_article_stock_min drop constraint if exists appro_article_stock_min_demande_mode_check;
alter table public.appro_article_stock_min
  add constraint appro_article_stock_min_demande_mode_check check (demande_mode is null or demande_mode in (1, 2, 3));
comment on column public.appro_article_stock_min.demande_mode is
  'Surcharge article du mode de demande : 1 réservé, 2 conso, 3 max des deux. NULL = fournisseur, puis paramètre global.';

-- Profil de conso : expose la surcharge article (colonne ajoutée en fin de vue).
create or replace view public.v_appro_article_conso_profil
with (security_invoker = true) as
with bornes as (
  select date_trunc('month', current_date)::date as fin
),
serie as (
  select c.reference_article, c.mois, coalesce(e.qte_retenue, c.qte) as qte
  from public.appro_article_conso_mensuelle c
  left join public.appro_article_conso_ecretage e
         on e.reference_article = c.reference_article and e.mois = c.mois
),
stats as (
  select s.reference_article,
         sum(s.qte)       filter (where s.mois >= (b.fin - interval '12 months')::date and s.mois < b.fin) as tot12,
         sum(s.qte * s.qte) filter (where s.mois >= (b.fin - interval '12 months')::date and s.mois < b.fin) as sq12,
         sum(s.qte)       filter (where s.mois >= (b.fin - interval '3 months')::date  and s.mois < b.fin) as tot3,
         sum(s.qte)       filter (where s.mois >= (b.fin - interval '11 months')::date and s.mois < (b.fin - interval '8 months')::date) as totfut3
  from serie s cross join bornes b
  group by s.reference_article
),
ecretes as (
  select reference_article, count(*) as nb from public.appro_article_conso_ecretage group by 1
)
select sm.reference_article,
       round(coalesce(st.tot12, 0) / 12.0, 2)                                                         as mu12,
       round(sqrt(greatest(coalesce(st.sq12, 0) / 12.0 - power(coalesce(st.tot12, 0) / 12.0, 2), 0)), 2) as sigma12,
       round(coalesce(st.tot3, 0) / 3.0, 2)                                                           as mu3,
       round(coalesce(st.totfut3, 0) / 3.0, 2)                                                        as mu_fut3,
       (b.fin - interval '11 months')::date                                                          as fut3_debut,
       coalesce(ec.nb, 0)::int                                                                        as nb_mois_ecretes,
       sm.conso_source,
       sm.conso_coef,
       sm.strategie_appro,
       sm.demande_mode
from public.appro_article_stock_min sm
cross join bornes b
left join stats st   on st.reference_article = sm.reference_article
left join ecretes ec on ec.reference_article = sm.reference_article;

grant select on public.v_appro_article_conso_profil to authenticated;
