-- 20261229f — Contrôle Stock & PUMP : un article BLG relié à deux références SAGE (AZQAIREGM36VD200 et AZPV6CPM200ION
-- → article BLG 4669) était compté deux fois côté BLG. Son stock est rattaché à une seule référence SAGE : celle de la
-- référence interne BLG d'abord.
do $m$
declare v text := pg_get_viewdef('public.v_controle_stock_valeur_sage_blg'::regclass, true); a text := 'JOIN k k_1 ON k_1.part_id = s.part_fk';
begin
  if strpos(v, 'DISTINCT ON (c1.part_id)') > 0 then return; end if;
  if (length(v) - length(replace(v, a, ''))) / length(a) <> 1 then raise exception 'repère introuvable'; end if;
  v := replace(v, a, 'JOIN (SELECT DISTINCT ON (c1.part_id) upper(TRIM(BOTH FROM c1.ar_ref)) AS ref, c1.part_id
                   FROM v_controle_article_blg_cles c1
                  ORDER BY c1.part_id, (c1.appariement_via = ''internal_reference'') DESC, c1.prio, c1.cle) k_1 ON k_1.part_id = s.part_fk');
  execute 'create or replace view public.v_controle_stock_valeur_sage_blg as ' || v;
end $m$;
