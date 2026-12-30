-- ============================================================================
-- 20261230f — Bascule des écrans : stock, commandes clients et fournisseurs ensemble
-- ----------------------------------------------------------------------------
-- 1. Les calculs et vues encore branchés en direct sur sage.stock_depot lisent
--    interne.stock_depot (SAGE ou BLG selon public.domaines_source).
--    Sans effet tant que le domaine « stock » vaut SAGE.
--    Restent volontairement sur SAGE : le rapprochement SAGE/BLG, la valorisation
--    (CMUP SAGE), les images BLG elles-mêmes et le plan d'expédition (à supprimer).
-- 2. interne.basculer_ecrans : l'interrupteur unique des trois domaines.
--      aller  : select interne.basculer_ecrans('BLG');
--      retour : select interne.basculer_ecrans('SAGE');
-- ============================================================================
do $mig$
declare
  f text; v text; n int; o oid;
begin
  foreach f in array array[
    'capture_stock_depot_snapshot_journalier', 'rapport_stock_snapshot_capture', 'rapport_mensuel_stock', 'rapport_mensuel_agence',
    'get_allocation_ro', 'get_solutions_ro', 'get_stock_actualite', 'get_stock_reconstruction', 'rechercher_article_equivalence',
    'refresh_cdc_promesses_controle', 'get_budget_stock', 'get_budget_detail', 'stock_provision_calcul',
    'inv_charger_lignes', 'inv_options_perimetre', 'mystock_controle_calcul', 'mystock_controle_mouvements']
  loop
    select count(*), min(p.oid::bigint)::oid into n, o from pg_proc p
     where p.pronamespace = 'public'::regnamespace and p.proname = f and p.prosrc ~ '\mstock_depot\M';
    if n <> 1 then raise exception '% : % version(s) au lieu de 1', f, n; end if;
    v := pg_get_functiondef(o);
    if v ~ 'sage\.stock_depot\M' then
      execute regexp_replace(v, '\msage\.stock_depot\M', 'interne.stock_depot', 'g');
    elsif v !~ 'interne\.stock_depot\M' then
      raise exception '% : lecture du stock introuvable', f;
    end if;
  end loop;

  foreach f in array array['v_article_obsolete', 'v_sage_articles_complet'] loop
    v := pg_get_viewdef(('public.' || f)::regclass);
    if v ~ 'sage\.stock_depot\M' then
      execute format('create or replace view public.%I with (security_invoker = false) as %s', f,
                     regexp_replace(v, '\msage\.stock_depot\M', 'interne.stock_depot', 'g'));
    elsif v !~ 'interne\.stock_depot\M' then
      raise exception '% : lecture du stock introuvable', f;
    end if;
  end loop;
end $mig$;

-- Le rapport mensuel est exécuté par le serveur (service_role), hors « security definer ».
grant select on interne.stock_depot to service_role;

create or replace function interne.basculer_ecrans(p_source text) returns jsonb
language plpgsql security definer set search_path = '' set statement_timeout = '600s' as $$
declare v jsonb; v_stock integer;
begin
  if p_source is null or p_source not in ('BLG', 'SAGE') then raise exception 'Source attendue : BLG ou SAGE'; end if;
  if p_source = 'BLG' and exists (
    select 1 from public.domaines_source d
     where d.domaine in ('stock', 'cdc_bl', 'cdf') and (d.donnees_du is null or d.donnees_du < now() - interval '1 hour')) then
    raise exception 'Bascule refusée : données BLG de plus d''une heure';
  end if;
  v := interne.basculer_commandes(p_source);
  if p_source = 'BLG' then
    v_stock := interne.refresh_stock_depot_blg();
  end if;
  update public.domaines_source set source = p_source, modifie_le = now() where domaine = 'stock';
  return v || jsonb_build_object('stock', coalesce(v_stock::text, 'image en place'));
end $$;
revoke all on function interne.basculer_ecrans(text) from public, anon, authenticated;
comment on function interne.basculer_ecrans(text) is 'Bascule des écrans (stock, commandes clients, commandes fournisseurs) : BLG ou SAGE. Ensuite : select public.sync_sage_to_activite_tables().';
