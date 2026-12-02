-- ============================================================================
-- Analyse stock dépôt — CDC à livrer sous 21 jours (02/12/2026, demande d'Arnaud)
-- ----------------------------------------------------------------------------
-- Nouveau champ cdc_21j (quantité en commande client à livrer au plus tard dans 21 jours,
-- retards compris) pour la synthèse « références sans MIN / MAX à approvisionner : stock à
-- terme négatif, dont … avec une sortie de stock dans les 21 jours ».
-- ============================================================================
do $mig$
declare v text; a text[]; b text[]; i int;
begin
  v := pg_get_functiondef('public.get_stock_agence_analyse(text,date)'::regprocedure);
  a := array[
    'sum(quantite) filter (where date_livraison <= current_date + 7) cdc_7j,',
    'coalesce(cdc.cdc_7j, 0) cdc_7j,',
    'h.cdc_7j, h.cdc_total,',
    '''cdc_7j'', cdc_7j,'];
  b := array[
    'sum(quantite) filter (where date_livraison <= current_date + 7) cdc_7j, sum(quantite) filter (where date_livraison <= current_date + 21) cdc_21j,',
    'coalesce(cdc.cdc_7j, 0) cdc_7j, coalesce(cdc.cdc_21j, 0) cdc_21j,',
    'h.cdc_7j, h.cdc_21j, h.cdc_total,',
    '''cdc_7j'', cdc_7j, ''cdc_21j'', cdc_21j,'];
  for i in 1 .. array_length(a, 1) loop
    if position(a[i] in v) = 0 then raise exception 'get_stock_agence_analyse : motif % introuvable', i; end if;
    v := replace(v, a[i], b[i]);
  end loop;
  execute v;
end $mig$;
