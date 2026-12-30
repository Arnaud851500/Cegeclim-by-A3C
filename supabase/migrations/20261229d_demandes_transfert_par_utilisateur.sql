-- 20261229d — Demandes de transfert : dans l'activité par utilisateur (type DEM_TRANSFERT, paniers compris) et dans la tuile
-- « Transferts demandés / réalisés » (avant : cessions internes comptées à tort ; maintenant : demandes hors paniers et annulées).
do $m$
declare v text; a text; i int; j int;
begin
  v := pg_get_functiondef('interne.blg_activite(timestamptz,timestamptz)'::regprocedure);
  a := '  union all
  select i.creator_fk, ''FACTURE''';
  if strpos(v, 'DEM_TRANSFERT') = 0 then
    if strpos(v, a) = 0 then raise exception 'blg_activite : repère introuvable'; end if;
    v := replace(v, a, '  union all
  select t.user_id, ''DEM_TRANSFERT'', t.id, t.ref, concat_ws('' · '', t.tiers, t.etat), t.ht, null, t.le
    from interne.demarrage_documents(''TRANSFERT'', p_de, p_a) t
' || a);
    execute v;
  end if;

  v := pg_get_functiondef('public.demarrage_flux_jour_v2(date)'::regprocedure);
  if strpos(v, 'movement_transfer_request') = 0 then
    i := strpos(v, '    trf_d as ('); j := strpos(v, '    trf_r as (');
    if i = 0 or j <= i then raise exception 'demarrage_flux_jour_v2 : repère introuvable'; end if;
    v := left(v, i - 1) || $b$    trf_d as (
      select public.demarrage_agence(case when btrim(wd.title) = 'FMS' then ws.title else wd.title end) agence, count(*) nb
      from blg.movement_transfer_request r
      left join blg.article_warehouse ws on ws.id = r.source_warehouse_fk
      left join blg.article_warehouse wd on wd.id = r.destination_warehouse_fk
      where r.status not in ('cart', 'cancelled')
        and r.created_at >= $1 and r.created_at < $2
      group by 1
    ),
$b$ || substr(v, j);
    execute v;
  end if;
end $m$;
