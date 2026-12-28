-- ============================================================================
-- 20261228e — Portefeuille BLG ↔ SAGE : « à facturer » dans BLG et prestation à venir dans SAGE
-- ----------------------------------------------------------------------------
-- Cas CDC194076 (28/12/2026) : tout le matériel est livré et facturé, il reste la mise en
-- service. BLG dit « Commande à facturer » (une prestation ne se livre pas), SAGE garde la
-- ligne en commande : c'est normal. « À analyser » ne reste que si SAGE a encore de la
-- marchandise suivie en stock à livrer.
-- ============================================================================
do $mig$
declare v text; r text[]; paires text[][];
begin
  v := pg_get_functiondef('public.refresh_portefeuille_blg_sage()'::regprocedure);
  paires := array[
    ['bool_or(al.type_document = ''Bon de commande'')          as has_bc,',
     'bool_or(al.type_document = ''Bon de commande'')          as has_bc,
           -- reste-t-il de la marchandise à livrer, ou seulement des prestations / lignes sans stock ?
           bool_or(al.type_document = ''Bon de commande'' and upper(trim(coalesce(al.reference_article, ''''))) not in (
             select upper(trim(ab.ar_ref)) from sage.article_bis ab where ab.ar_suivistock::text = ''0'' and ab.ar_ref is not null)) as has_stock,'],
    ['sa.has_bc, sa.has_pl, sa.has_bl,', 'sa.has_bc, sa.has_stock, sa.has_pl, sa.has_bl,'],
    ['when ''A_LIVRER'' then ''A_ANALYSER'' when ''PL''', 'when ''A_LIVRER'' then case when coalesce(b.has_stock, true) then ''A_ANALYSER'' else ''OK'' end when ''PL''']];
  foreach r slice 1 in array paires loop
    if (length(v) - length(replace(v, r[1], ''))) / length(r[1]) <> 1 then raise exception 'refresh : repère absent ou multiple %', r[1]; end if;
    v := replace(v, r[1], r[2]);
  end loop;
  execute v;

  v := pg_get_functiondef('public.get_synthese_direction_portefeuilles()'::regprocedure);
  if strpos(v, 'p.situation_code = ''A_LIVRER'') as a_facturer_ko') = 0 then raise exception 'synthèse : repère introuvable'; end if;
  execute replace(v, 'p.situation_code = ''A_LIVRER'') as a_facturer_ko', 'p.situation_code = ''A_LIVRER'' and coalesce(p.verdict_statut, p.verdict) = ''A_ANALYSER'') as a_facturer_ko');
end $mig$;
