-- ============================================================================
-- 20261223f_ecran_stocks_source_blg.sql
-- Écran « Stocks » : lecture du stock par interne.stock_depot (SAGE ou BLG selon
-- le réglage du domaine « stock », ou BLG pour la page bis). Aucun changement
-- visible tant que le réglage reste sur SAGE.
-- Objets : v_stock_articles_latest, v_stock_par_depot_article,
--          get_couverture_stock_besoins.
-- Prérequis : 20261223e_source_blg_domaine_stock.sql.
-- ============================================================================

-- Écran « Stocks » : on ne change que la table lue, définitions en place conservées.
do $$
declare
  v_def text;
  v_nom text;
begin
  foreach v_nom in array array['v_stock_articles_latest', 'v_stock_par_depot_article'] loop
    v_def := pg_get_viewdef(format('public.%I', v_nom)::regclass);
    if v_def !~ 'sage\.stock_depot\M' then
      raise notice '% déjà rebranchée', v_nom;
      continue;
    end if;
    execute format('create or replace view public.%I as %s', v_nom,
                   regexp_replace(v_def, 'sage\.stock_depot\M', 'interne.stock_depot', 'g'));
  end loop;

  v_def := pg_get_functiondef('public.get_couverture_stock_besoins(text[])'::regprocedure);
  if v_def ~ 'sage\.stock_depot\M' then
    execute regexp_replace(v_def, 'sage\.stock_depot\M', 'interne.stock_depot', 'g');
  end if;
end;
$$;
