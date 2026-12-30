-- Lignes de commande fournisseur BLG saisies en texte libre (sans article) : conservées avec une
-- référence lisible, au lieu de bloquer la synchro (reference_article est obligatoire).
do $mig$
declare v text; n text;
begin
  v := pg_get_functiondef('public.sync_commandes_fournisseurs_lignes_from_sage()'::regprocedure);
  if v like '%SANS-REFERENCE%' then return; end if;
  n := replace(v, E'public.parse_date_sage(date_livraison),\n        reference_article,',
                  E'public.parse_date_sage(date_livraison),\n        coalesce(reference_article, ''SANS-REFERENCE''),');
  if n = v then raise exception 'Texte à remplacer introuvable'; end if;
  execute n;
end $mig$;
