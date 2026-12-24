-- ============================================================================
-- 20261224b_stock_agence_calcul_besoin_source_blg.sql
-- « Analyse stock agence » et « Calcul de besoin - Appro » : lecture du stock
-- SAGE ou BLG selon le domaine « stock » (pages bis /stock/analyse-agence/bis
-- et /stock/calcul-besoin/bis).
-- 1. Fonctions et vues rebranchées sur interne.stock_depot.
-- 2. Calcul de besoin : cache séparé pour la page bis (appro_articles_cache_bis,
--    ligne 2 de appro_articles_cache_meta), rafraîchi toutes les 30 minutes.
--    Le cache existant contient toujours la source du réglage général.
-- 3. Figeage des MIN / MAX : toujours calculé sur la source du réglage général,
--    même lancé depuis la page bis.
-- Aucun changement visible tant que le réglage reste sur SAGE.
-- ============================================================================

set local lock_timeout = '10s';

-- 1. ------------------------------------------------------------------------
do $$
declare
  v_fn regprocedure;
  v_vue regclass;
  v_def text;
begin
  foreach v_fn in array array[
    'public.get_stock_agence_analyse(text,date)',
    'public.get_stock_agence_article(text,text,date)',
    'public.get_stock_agence_minmax_export(text)'
  ]::regprocedure[] loop
    v_def := pg_get_functiondef(v_fn);
    if v_def ~ 'sage\.stock_depot\M' then
      execute regexp_replace(v_def, 'sage\.stock_depot\M', 'interne.stock_depot', 'g');
    end if;
  end loop;

  foreach v_vue in array array[
    'public.v_appro_article_sage', 'public.v_appro_article_besoin_depot'
  ]::regclass[] loop
    v_def := pg_get_viewdef(v_vue);
    if v_def ~ 'sage\.stock_depot\M' then
      -- alias conservé : la définition cite les colonnes par « stock_depot. »
      execute format('create or replace view %s as ', v_vue)
              || regexp_replace(v_def, 'sage\.stock_depot\M', 'interne.stock_depot', 'g');
    end if;
  end loop;
end;
$$;

-- 2. ------------------------------------------------------------------------
create table if not exists public.appro_articles_cache_bis (
  reference_article text primary key,
  ligne jsonb not null
);
comment on table public.appro_articles_cache_bis is
  'Cache du calcul de besoin pour la page bis (stock BLG). À supprimer avec la page bis.';
alter table public.appro_articles_cache_bis enable row level security;
revoke all on public.appro_articles_cache_bis from anon, authenticated;
grant select on public.appro_articles_cache_bis to authenticated;
drop policy if exists appro_articles_cache_bis_select on public.appro_articles_cache_bis;
create policy appro_articles_cache_bis_select on public.appro_articles_cache_bis
  for select to authenticated using (true);

-- La table d'horodatage n'acceptait que la ligne 1.
alter table public.appro_articles_cache_meta drop constraint if exists appro_articles_cache_meta_id_check;
alter table public.appro_articles_cache_meta add constraint appro_articles_cache_meta_id_check check (id in (1, 2));

-- Vrai si l'appel vient d'une page bis qui lit une autre source que le réglage général.
create or replace function interne.lecture_bis(p_domaine text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select interne.source_domaine(p_domaine)
         is distinct from coalesce((select d.source from public.domaines_source d where d.domaine = p_domaine), 'SAGE');
$$;
revoke all on function interne.lecture_bis(text) from public, anon, authenticated;

create or replace function public.refresh_appro_articles_cache()
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_t0 timestamptz := clock_timestamp();
  v_nb integer;
  v_bis boolean := interne.lecture_bis('stock');
  v_table text := case when v_bis then 'appro_articles_cache_bis' else 'appro_articles_cache' end;
begin
  -- un seul rafraîchissement à la fois ; les appels concurrents rendent la main tout de suite
  if not pg_try_advisory_xact_lock(hashtext('refresh_' || v_table)) then
    return jsonb_build_object('statut', 'deja_en_cours');
  end if;
  create temp table appro_cache_tmp on commit drop as
  select v.reference_article, to_jsonb(v) as ligne from public.v_appro_controle_article_sage_blg v
  where v.reference_article is not null;
  execute format('delete from public.%I c where not exists (select 1 from appro_cache_tmp t where t.reference_article = c.reference_article)', v_table);
  execute format('insert into public.%1$I as c (reference_article, ligne)
    select distinct on (reference_article) reference_article, ligne from appro_cache_tmp order by reference_article
    on conflict (reference_article) do update set ligne = excluded.ligne
    where c.ligne is distinct from excluded.ligne', v_table);
  select count(*) into v_nb from appro_cache_tmp;
  insert into public.appro_articles_cache_meta (id, refreshed_at, duree_s, nb)
  values (case when v_bis then 2 else 1 end, now(), round(extract(epoch from clock_timestamp() - v_t0)::numeric, 1), v_nb)
  on conflict (id) do update set refreshed_at = excluded.refreshed_at, duree_s = excluded.duree_s, nb = excluded.nb;
  return jsonb_build_object('statut', 'ok', 'nb', v_nb, 'duree_s', round(extract(epoch from clock_timestamp() - v_t0)::numeric, 1));
end;
$function$;

create or replace function public.appro_articles_cache_maj_refs(p_refs text[])
returns integer
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_nb integer;
  v_entetes text := current_setting('request.headers', true);
begin
  if p_refs is null or cardinality(p_refs) = 0 then return 0; end if;
  if interne.lecture_bis('stock') then
    insert into public.appro_articles_cache_bis (reference_article, ligne)
    select v.reference_article, to_jsonb(v) from public.v_appro_controle_article_sage_blg v
    where v.reference_article = any(p_refs)
    on conflict (reference_article) do update set ligne = excluded.ligne;
    -- la saisie vaut aussi pour l'écran actuel : son cache est mis à jour avec sa propre source
    perform set_config('request.headers', '', true);
  end if;
  insert into public.appro_articles_cache (reference_article, ligne)
  select v.reference_article, to_jsonb(v) from public.v_appro_controle_article_sage_blg v
  where v.reference_article = any(p_refs)
  on conflict (reference_article) do update set ligne = excluded.ligne;
  get diagnostics v_nb = row_count;
  perform set_config('request.headers', coalesce(v_entetes, ''), true);
  return v_nb;
end;
$function$;

create or replace function interne.refresh_appro_articles_cache_bis()
returns jsonb
language plpgsql
security definer
set search_path = ''
set statement_timeout = '300s'
as $$
begin
  if (select d.source from public.domaines_source d where d.domaine = 'stock') = 'BLG' then
    return jsonb_build_object('statut', 'inutile');  -- bascule faite : le cache principal est déjà sur BLG
  end if;
  perform set_config('request.headers', '{"x-client-info":"cron source-bis=stock"}', true);
  return public.refresh_appro_articles_cache();
end;
$$;
revoke all on function interne.refresh_appro_articles_cache_bis() from public, anon, authenticated;

-- 3. ------------------------------------------------------------------------
do $$
declare
  v_def text := pg_get_functiondef('public.stock_agence_figer_minmax(text,text)'::regprocedure);
  v_appel text := '  v := public.get_stock_agence_analyse(';
begin
  if position('request.headers' in v_def) = 0 then
    if position(v_appel in v_def) = 0 then
      raise exception 'stock_agence_figer_minmax : appel à get_stock_agence_analyse introuvable';
    end if;
    execute replace(v_def, v_appel,
      '  -- (24/12/2026) MIN / MAX figés sur la source du réglage général, même depuis la page bis' || chr(10)
      || '  perform set_config(''request.headers'', '''', true);' || chr(10) || v_appel);
  end if;
end;
$$;

select cron.schedule('appro-articles-cache-bis-refresh', '15,45 5-20 * * 1-5',
                     'select interne.refresh_appro_articles_cache_bis();');
