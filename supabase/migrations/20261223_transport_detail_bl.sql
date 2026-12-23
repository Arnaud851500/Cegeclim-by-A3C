-- ============================================================================
-- 20261223_transport_detail_bl.sql — Organisation du transport :
--   1. get_transport_bl_liens  : identifiant de document BLG de chaque BL, pour
--      le lien direct vers BLG Prod depuis la liste ;
--   2. get_transport_bl_detail : lignes d'articles et CDC liées d'un BL, pour la
--      fenêtre flottante « Détail du BL ».
-- Lecture seule ; get_transport_bl n'est pas modifiée.
-- Même format de lien que v_appro_bl : ?app/logistics/order/edit/<document_id>#
-- ============================================================================

create or replace function public.get_transport_bl_liens(p_ids integer[])
returns jsonb
language plpgsql stable security definer
set search_path to 'public', 'blg'
set row_security to 'off'
as $fn$
begin
  if not public.transport_peut_organiser() then
    raise exception 'Accès réservé à l''organisation du transport';
  end if;
  return (
    select coalesce(jsonb_object_agg(m.id::text, m.document_id), '{}'::jsonb)
    from blg.movement_movement m
    where m.id = any (p_ids) and m.type = 'deliveryOrder' and m.document_id is not null
  );
end;
$fn$;
revoke all on function public.get_transport_bl_liens(integer[]) from public, anon;
grant execute on function public.get_transport_bl_liens(integer[]) to authenticated;

create or replace function public.get_transport_bl_detail(p_movement_id integer)
returns jsonb
language plpgsql stable security definer
set search_path to 'public', 'blg'
set row_security to 'off'
as $fn$
declare
  v_res jsonb;
begin
  if not public.transport_peut_organiser() then
    raise exception 'Accès réservé à l''organisation du transport';
  end if;

  with lig as (
    select l.id, l.quantity, l.status,
           ap.reference, ap.weight,
           coalesce(nullif(trim(ql.label), ''),
                    case when ap.label ~ '^\s*\{' then ap.label::jsonb ->> 'fr_FR' else ap.label end) designation,
           ql.num_order, ql.quantity qte_commandee, ql.article_fk is not distinct from l.article_fk meme_article,
           q.id quote_id, q.reference cdc, q.document_id cdc_document_id,
           w.title depot,
           -- Mêmes corrections de cotes que get_transport_bl (> 30 : cm, > 3 : dm)
           d.lo, d.la, d.ha
    from blg.movement_movement_line l
    left join blg.article_part ap on ap.id = l.article_fk
    left join blg.sale_quote_line ql on ql.id = l.line_fk
    left join blg.sale_quote q on q.id = ql.quote_fk
    left join blg.article_warehouse w on w.id = l.source_warehouse_fk
    cross join lateral (
      select case when ap.length > 30 then ap.length / 100 when ap.length > 3 then ap.length / 10 else ap.length end lo,
             case when ap.width > 30 then ap.width / 100 when ap.width > 3 then ap.width / 10 else ap.width end la,
             case when ap.height > 30 then ap.height / 100 when ap.height > 3 then ap.height / 10 else ap.height end ha
    ) d
    where l.movement_fk = p_movement_id
  )
  select jsonb_build_object(
    'document_id', m.document_id,
    'cdc', (
      select coalesce(jsonb_agg(jsonb_build_object('reference', x.cdc, 'document_id', x.cdc_document_id) order by x.cdc), '[]'::jsonb)
      from (select distinct cdc, cdc_document_id from lig where quote_id is not null) x
    ),
    'lignes', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', id, 'reference', reference, 'designation', designation, 'cdc', cdc, 'depot', depot,
        'quantite', quantity,
        -- Composant d'une nomenclature : la quantité commandée est celle du parent, non comparable
        'qte_commandee', case when meme_article then qte_commandee end,
        'poids_kg', round((quantity * coalesce(weight, 0))::numeric, 2),
        'volume_m3', round((quantity * coalesce(lo * la * ha, 0))::numeric, 4),
        'longueur_m', round(lo::numeric, 3), 'largeur_m', round(la::numeric, 3), 'hauteur_m', round(ha::numeric, 3)
      ) order by cdc nulls last, num_order nulls last, id), '[]'::jsonb)
      from lig
    )
  )
  into v_res
  from blg.movement_movement m
  where m.id = p_movement_id and m.type = 'deliveryOrder';

  if v_res is null then
    raise exception 'BL introuvable dans BLG';
  end if;
  return v_res;
end;
$fn$;
revoke all on function public.get_transport_bl_detail(integer) from public, anon;
grant execute on function public.get_transport_bl_detail(integer) to authenticated;
