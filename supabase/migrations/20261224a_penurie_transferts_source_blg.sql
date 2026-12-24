-- ============================================================================
-- 20261224a_penurie_transferts_source_blg.sql
-- « Références en pénurie » et « Contrôle des transferts agence » : lecture du
-- stock SAGE ou BLG selon le domaine « stock » (pages bis /stock/penurie/bis et
-- /stock/controle-transferts/bis).
-- La vue interne.v_couverture_stock_global sert aussi au portefeuille de
-- livraison et aux alertes : aucun changement tant que le réglage reste sur SAGE.
-- Seule la source du stock change, les définitions en place sont conservées.
-- ============================================================================

set local lock_timeout = '10s';

do $$
declare
  v_fn regprocedure;
  v_def text;
  v_vue text := pg_get_viewdef('interne.v_couverture_stock_global'::regclass);
begin
  foreach v_fn in array array[
    'public.get_references_penurie(boolean)',
    'public.get_controle_transfert(text,jsonb,boolean,integer)',
    'public.get_controle_transfert_depots()'
  ]::regprocedure[] loop
    v_def := pg_get_functiondef(v_fn);
    if v_def ~ 'sage\.stock_depot\M' then
      execute regexp_replace(v_def, 'sage\.stock_depot\M', 'interne.stock_depot', 'g');
    end if;
  end loop;

  if v_vue ~ 'sage\.stock_depot\M' then
    execute 'create or replace view interne.v_couverture_stock_global as '
            || regexp_replace(v_vue, 'sage\.stock_depot\M', 'interne.stock_depot', 'g');
  end if;
end;
$$;
