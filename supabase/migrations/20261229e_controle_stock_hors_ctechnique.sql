-- 20261229e — Contrôle Stock & PUMP SAGE ↔ BLG : les dépôts CTechnique (CTMAINTENANCE, … CTECHNIQUE) n'appartiennent pas
-- à l'entité CEGECLIM et n'existent pas dans SAGE : exclus de la comparaison (règle d'Arnaud, 29/12/2026).
do $m$
declare v text := pg_get_viewdef('public.v_controle_stock_valeur_sage_blg'::regclass, true); a text := 'JOIN k k_1 ON k_1.part_id = s.part_fk';
begin
  if strpos(v, 'CTMAINT') > 0 then return; end if;
  if (length(v) - length(replace(v, a, ''))) / length(a) <> 1 then raise exception 'repère introuvable'; end if;
  v := replace(v, a, a || ' WHERE w.title !~* ''CTECH|CTMAINT''');
  execute 'create or replace view public.v_controle_stock_valeur_sage_blg as ' || v;
end $m$;
