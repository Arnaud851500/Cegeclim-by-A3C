-- 20261228a — Commandes BLG : une ligne archivée dans BLG ne compte plus (ventes et achats).
-- Constaté sur la CDC166045 : la ligne en double archivée restait comptée dans les pages bis.
do $mig$
declare
  v text := pg_get_functiondef('interne.refresh_commandes_blg()'::regprocedure);
  a1 text := $a$join blg.sale_quote_line l on l.quote_fk = q.id and l.type = 'part'$a$;
  n int;
begin
  if strpos(v, 'lignes archivées') > 0 then return; end if;
  n := (length(v) - length(replace(v, a1, ''))) / length(a1);
  if n <> 2 then raise exception 'refresh_commandes_blg : % repère(s) au lieu de 2', n; end if;
  v := replace(v, a1, a1 || $b$ and coalesce(l.internal_tag, '') <> 'archive' /* hors lignes archivées */$b$);
  execute v;
end $mig$;
