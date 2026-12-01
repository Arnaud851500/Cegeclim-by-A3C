-- ============================================================================
-- Références obsolètes « remplacée par » (01/12/2026, demande d'Arnaud)
-- ----------------------------------------------------------------------------
-- 1. Table article_obsolete_remplacement : références obsolètes et remplaçantes, alimentée
--    par le fichier « Hitachi_references_remplacees_blocage_appro » (tarif Hitachi au 15/07/2026,
--    migration 20261201d_articles_obsoletes_hitachi_donnees.sql). Une ligne par couple
--    obsolète / remplaçante ; « principale » = remplaçante retenue pour les ventes et l'affichage.
-- 2. Vues v_article_remplacee (légère, pour les écrans) et v_article_obsolete : une ligne par référence obsolète, toutes sources confondues
--    (fichier Hitachi > remplaçante saisie dans le compagnon > article de substitution SAGE >
--    remplacement de la projection stock), avec stock dispo société, CDF ouvertes, blocages.
-- 3. stock_agence_remplacements() : repose sur la vue ; « épuisée » = plus de stock dispo société.
--    Seules les obsolètes épuisées ne sont plus stockées (MIN / MAX à 0) et voient leurs ventes
--    reportées sur la remplaçante ; tant qu'il reste du stock, elles s'écoulent normalement.
-- 4. appro_obsoletes_maj() (lancée à la demande ; pas de planification automatique) :
--    - obsolète sans CDF ouverte (SAGE ni BLG) et sans blocage appro (SAGE, fichier blocage,
--      compagnon) → arrêt appro compagnon + référence remplaçante (appro_article_stock_min) ;
--    - obsolète épuisée → MIN / MAX figés des dépôts remis à 0 (fichier MIN / MAX : « Mettre à 0 »).
-- ============================================================================

create table if not exists public.article_obsolete_remplacement (
  reference_obsolete text not null,
  reference_remplacante text not null,
  rang int not null default 1,
  principale boolean not null default true,
  fournisseur text not null default 'HITACHI',
  etat_remplacante_fichier text,
  alerte_remplacante text,
  origine_fichier text,
  priorite_fichier text,
  source_fichier text not null default 'Hitachi_references_remplacees_blocage_appro (tarif Hitachi 15/07/2026)',
  importe_le timestamptz not null default now(),
  importe_par text default coalesce(auth.jwt() ->> 'email', current_user),
  primary key (reference_obsolete, reference_remplacante)
);
create index if not exists article_obsolete_remplacement_cible on public.article_obsolete_remplacement (reference_remplacante);

alter table public.article_obsolete_remplacement enable row level security;
drop policy if exists article_obsolete_remplacement_lecture on public.article_obsolete_remplacement;
create policy article_obsolete_remplacement_lecture on public.article_obsolete_remplacement for select to authenticated using (true);
grant select on public.article_obsolete_remplacement to authenticated;

-- Vue légère (sans stock ni CDF) chargée en entier par les écrans : une ligne par référence remplacée
create or replace view public.v_article_remplacee with (security_invoker = false) as
with src as (
  select upper(trim(reference_obsolete)) ref, upper(trim(reference_remplacante)) cible, principale, rang,
         'Hitachi' source, 1 prio
  from public.article_obsolete_remplacement
  union all
  select upper(trim(reference_article)), upper(trim(ref_remplacante)), true, 1, 'Compagnon', 2
  from public.appro_article_stock_min where nullif(trim(ref_remplacante), '') is not null
  union all
  select upper(trim(ar_ref)), upper(trim(ar_substitut)), true, 1, 'SAGE', 3
  from sage.article_bis where nullif(trim(ar_substitut), '') is not null
  union all
  select upper(trim(reference_source)), upper(trim(reference_cible)), true, 1, 'Projection stock', 4
  from public.stock_article_substitutions where actif and coalesce(depot, 'GLOBAL') = 'GLOBAL'),
meilleure as (select ref, min(prio) prio from src where ref <> cible group by ref)
select s.ref reference_article, s.source,
       (array_agg(s.cible order by s.principale desc, s.rang, s.cible))[1] reference_remplacante,
       string_agg(s.cible, ' ; ' order by s.principale desc, s.rang, s.cible) remplacantes
from src s join meilleure m on m.ref = s.ref and m.prio = s.prio
where s.ref <> s.cible group by s.ref, s.source;

grant select on public.v_article_remplacee to authenticated;

-- Vue complète : stock dispo société, CDF ouvertes (SAGE et BLG), blocages
create or replace view public.v_article_obsolete with (security_invoker = false) as
with r as (select reference_article ref, source, reference_remplacante principale, remplacantes from public.v_article_remplacee),
st as (
  select upper(trim(sd.sto_art_num)) ref, sum(sd.sto_dispo) dispo, sum(sd.sto_qte) reel, sum(sd.sto_cde) cde
  from sage.stock_depot sd where upper(trim(sd.sto_art_num)) in (select ref from r) group by 1),
cdf_blg as (
  select upper(trim(ap.reference)) ref, sum(l.quantity_to_deliver::numeric) ral
  from blg.sale_quote sq
  join blg.sale_quote_line l on l.quote_fk = sq.id
  join blg.article_part ap on ap.id = l.article_fk
  where sq.type = 'purchase' and sq.status_fk in (14, 20, 50, 51)          -- CDF BLG ouvertes (cf. portefeuille achats)
    and coalesce(sq.internal_tag, '') <> 'archive' and sq.archive_reason_fk is null
    and l.quantity_to_deliver > 0 and upper(trim(ap.reference)) in (select ref from r)
  group by 1),
art as (
  select distinct on (upper(trim(ar_ref))) upper(trim(ar_ref)) ref, coalesce(ar_interdirecommande::text, '0') = '1' interdire
  from sage.article_bis where upper(trim(ar_ref)) in (select ref from r) order by upper(trim(ar_ref)))
select r.ref reference_article, r.principale reference_remplacante, r.remplacantes, r.source,
       coalesce(st.dispo, 0) stock_dispo_societe, coalesce(st.reel, 0) stock_reel_societe,
       coalesce(st.cde, 0) cdf_ouvertes_sage, coalesce(cb.ral, 0) cdf_ouvertes_blg,
       (coalesce(st.cde, 0) > 0 or coalesce(cb.ral, 0) > 0) cdf_ouvertes,
       (coalesce(a.interdire, false) or coalesce(b.interdire_commande, false)) blocage_appro_sage,
       coalesce(sm.arret_appro, false) arret_appro_compagnon,
       coalesce(st.dispo, 0) <= 0 epuisee
from r
left join st on st.ref = r.ref
left join cdf_blg cb on cb.ref = r.ref
left join art a on a.ref = r.ref
left join public.appro_article_blocage b on upper(trim(b.reference_article)) = r.ref
left join public.appro_article_stock_min sm on upper(trim(sm.reference_article)) = r.ref;

grant select on public.v_article_obsolete to authenticated;

-- Remplacements pour l'analyse stock dépôt (chaîne résolue jusqu'à la dernière remplaçante)
drop function if exists public.stock_agence_remplacements();
create function public.stock_agence_remplacements()
returns table(ref_source text, ref_cible text, origine text, epuisee boolean)
language sql stable security definer set search_path = public, sage as $$
  with recursive base as (
    select reference_article src, reference_remplacante cible, source origine, epuisee from public.v_article_obsolete),
  chaine as (
    select src, cible, origine, epuisee, 1 niv, array[src, cible] vus from base
    union all
    select c.src, b.cible, c.origine, c.epuisee, c.niv + 1, c.vus || b.cible
    from chaine c join base b on b.src = c.cible
    where c.niv < 10 and not (b.cible = any(c.vus)))
  select distinct on (src) src, cible, origine, epuisee from chaine order by src, niv desc;
$$;
grant execute on function public.stock_agence_remplacements() to authenticated;

-- Ventes reportées sur la remplaçante seulement quand l'obsolète est épuisée
create or replace function public.stock_agence_sorties_rempl(p_libelle text, p_depuis date, p_delai_imm integer default 10)
returns table(ref text, d date, bl text, tiers text, q numeric, m numeric, mg numeric, bc text, d_bc date, imm boolean, ref_origine text)
language sql stable set search_path = public as $$
  select coalesce(r.ref_cible, s.ref), s.d, s.bl, s.tiers, s.q, s.m, s.mg, s.bc, s.d_bc, s.imm, s.ref
  from public.stock_agence_sorties(p_libelle, p_depuis, p_delai_imm) s
  left join public.stock_agence_remplacements() r on r.ref_source = s.ref and r.epuisee;
$$;

-- get_stock_agence_analyse : hors appro et « ventes de » seulement pour les obsolètes épuisées
do $mig$
declare v text; a text[]; b text[]; i int;
begin
  v := pg_get_functiondef('public.get_stock_agence_analyse(text,date)'::regprocedure);
  a := array[
    'rp.ref_cible ref_remplacante, rq.refs_remplacees,',
    'from stock_agence_remplacements() r2 group by 1) rq on rq.ref_cible = u.ref',
    'ilike ''fin%vie%'' or ref_remplacante is not null) hors_appro'];
  b := array[
    'rp.ref_cible ref_remplacante, coalesce(rp.epuisee, false) remplacee_epuisee, rq.refs_remplacees,',
    'from stock_agence_remplacements() r2 where r2.epuisee group by 1) rq on rq.ref_cible = u.ref',
    'ilike ''fin%vie%'' or remplacee_epuisee) hors_appro'];
  for i in 1 .. array_length(a, 1) loop
    if position(a[i] in v) = 0 then raise exception 'get_stock_agence_analyse : motif % introuvable', i; end if;
    v := replace(v, a[i], b[i]);
  end loop;
  execute v;

  v := pg_get_functiondef('public.get_stock_agence_article(text,text,date)'::regprocedure);
  if position('from stock_agence_remplacements() r where r.ref_cible = v_ref)' in v) = 0 then
    raise exception 'get_stock_agence_article : motif introuvable'; end if;
  v := replace(v, 'from stock_agence_remplacements() r where r.ref_cible = v_ref)',
                  'from stock_agence_remplacements() r where r.ref_cible = v_ref and r.epuisee)');
  execute v;

  v := pg_get_functiondef('public.get_stock_agence_minmax_export(text)'::regprocedure);
  if position('from stock_agence_remplacements() r2 group by 1) rq on rq.ref_cible = u.ref' in v) = 0 then
    raise exception 'get_stock_agence_minmax_export : motif introuvable'; end if;
  v := replace(v, 'from stock_agence_remplacements() r2 group by 1) rq on rq.ref_cible = u.ref',
                  'from stock_agence_remplacements() r2 where r2.epuisee group by 1) rq on rq.ref_cible = u.ref');
  execute v;
end $mig$;

-- Mise à jour à la demande : arrêt appro compagnon + MIN / MAX figés des obsolètes épuisées
create or replace function public.appro_obsoletes_maj()
returns jsonb language plpgsql security definer set search_path = public, sage as $$
declare v_bloc int; v_rempl int; v_minmax int; v_qui text := coalesce(auth.jwt() ->> 'email', 'Compagnon (automatique)');
begin
  -- 1. Obsolète sans CDF ouverte et sans blocage appro → arrêt appro compagnon + remplaçante
  insert into appro_article_stock_min (reference_article, arret_appro, ref_remplacante, commentaire)
  select o.reference_article, true, o.reference_remplacante,
         'Référence obsolète (' || o.source || ') remplacée par ' || o.reference_remplacante || ' — arrêt appro automatique le ' || to_char(now() at time zone 'Europe/Paris', 'DD/MM/YYYY')
  from v_article_obsolete o
  where not o.cdf_ouvertes and not o.blocage_appro_sage and not o.arret_appro_compagnon
  on conflict (reference_article) do update
    set arret_appro = true,
        ref_remplacante = coalesce(nullif(trim(appro_article_stock_min.ref_remplacante), ''), excluded.ref_remplacante),
        commentaire = concat_ws(' · ', nullif(appro_article_stock_min.commentaire, ''), excluded.commentaire);
  get diagnostics v_bloc = row_count;

  -- 2. Remplaçante manquante sur une obsolète déjà en arrêt appro compagnon
  update appro_article_stock_min sm set ref_remplacante = o.reference_remplacante
  from v_article_obsolete o
  where upper(trim(sm.reference_article)) = o.reference_article and sm.arret_appro
    and nullif(trim(sm.ref_remplacante), '') is null and o.source <> 'Compagnon';
  get diagnostics v_rempl = row_count;

  -- 3. Obsolète sans stock dispo société → plus de MIN / MAX dans les dépôts (valeurs figées)
  with maj as (
    update stock_agence_minmax_fige f set decision = 'NE_PAS_STOCKER', smin = 0, smax = 0, manuel = false, fige_le = now(), fige_par = v_qui
    from v_article_obsolete o
    where f.reference_article = o.reference_article and o.epuisee
      and (f.smin <> 0 or f.smax <> 0 or f.decision <> 'NE_PAS_STOCKER')
    returning f.depot_num),
  dep as (select depot_num, count(*) n from maj group by 1),
  ent as (
    update stock_agence_minmax_fige_entete e set maj_le = now(), maj_par = v_qui
    from dep where dep.depot_num = e.depot_num returning 1)
  select coalesce(sum(n), 0) into v_minmax from dep;
  -- nb_stocker recalculé une fois la mise à jour visible (même transaction, maj_le = now())
  update stock_agence_minmax_fige_entete e
     set nb_stocker = (select count(*) from stock_agence_minmax_fige z where z.depot_num = e.depot_num and z.decision = 'STOCKER')
   where e.maj_le = now();

  return jsonb_build_object('arret_appro_pose', v_bloc, 'remplacante_completee', v_rempl, 'minmax_remis_a_zero', v_minmax,
                            'obsoletes', (select count(*) from v_article_obsolete),
                            'obsoletes_epuisees', (select count(*) from v_article_obsolete where epuisee));
end $$;
revoke all on function public.appro_obsoletes_maj() from public, anon;
grant execute on function public.appro_obsoletes_maj() to authenticated;
