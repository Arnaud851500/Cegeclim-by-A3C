-- Export Excel des écarts d'inventaire : onglet « Écarts à passer BLG » (17/12/2026, demandé par Arnaud).
-- Dans BLG, les écarts se passent par un bon logistique par dépôt (en-tête), code mouvement
-- « régul positive » / « régul négative ». Cette fonction fournit, pour les références et dépôts
-- SAGE de l'export, la référence interne de l'article BLG (appariement v_appro_article_blg_cles)
-- et le dépôt BLG (stock_agence_depots.blg_warehouse_id).

create or replace function public.inv_correspondances_blg(p_refs text[], p_depots text[])
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
begin
  perform public.inv_exiger_pilotage();
  return jsonb_build_object(
    'articles', coalesce((
      select jsonb_object_agg(r.cle, jsonb_build_object(
               'blg_reference_interne', ap.internal_reference,
               'blg_reference', ap.reference,
               'blg_libelle', ap.label))
      from (select distinct upper(trim(x)) cle from unnest(p_refs) x where x is not null) r
      join public.v_appro_article_blg_cles k on k.cle = r.cle
      join blg.article_part ap on ap.id = k.part_id), '{}'::jsonb),
    'depots', coalesce((
      select jsonb_object_agg(sad.depot_num, jsonb_build_object('code', w.code, 'libelle', w.title))
      from public.stock_agence_depots sad
      join blg.article_warehouse w on w.id = sad.blg_warehouse_id
      where sad.depot_num = any (p_depots)), '{}'::jsonb)
  );
end $function$;

revoke all on function public.inv_correspondances_blg(text[], text[]) from public, anon;
grant execute on function public.inv_correspondances_blg(text[], text[]) to authenticated;
