-- Reconstitution Stock : seules les réceptions des établissements CEGECLIM et FMS comptent (règle d'Arnaud ; CTechnique Maintenance exclue).
do $mig$
declare v text; n text;
begin
  v := pg_get_functiondef('public.get_stock_reconstruction'::regproc);
  n := replace(v, 'from v_appro_cdf_lignes where upper(trim(article_reference)) = v_ref and quantite_livree > 0',
    'from v_appro_cdf_lignes where upper(trim(article_reference)) = v_ref and quantite_livree > 0
    and exists (select 1 from blg.sale_quote e where e.id = cdf_id and e.emitter_fk in (select c.id from interne.v_etablissements_cegeclim c))');
  if n = v then raise exception 'get_stock_reconstruction : bloc introuvable'; end if;
  execute n;
end $mig$;
