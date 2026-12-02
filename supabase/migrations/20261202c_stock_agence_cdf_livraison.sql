-- ============================================================================
-- Analyse stock dépôt — prochaine livraison des CDF en cours (02/12/2026, demande d'Arnaud)
-- ----------------------------------------------------------------------------
-- cdf_prochaine_livr = date de livraison la plus proche des commandes fournisseur ouvertes du
-- dépôt : CDF SAGE (sage.bdcf, type 12, dépôt de livraison = dépôt analysé) et CDF BLG
-- (lignes avec reste à livrer). L'écran affiche « couvert par CDF … p. (livr. JJ/MM) » quand
-- une commande en cours évite la proposition d'appro (réf. en MIN / MAX) ou de sourcing.
-- ============================================================================
do $mig$
declare v text; a text[]; b text[]; i int;
begin
  v := pg_get_functiondef('public.get_stock_agence_analyse(text,date)'::regprocedure);
  a := array[
    'sum(l.quantity_to_deliver::numeric) filter (where l.quantity_to_deliver > 0) encours_cdf',
    '  cdc as (',
    'coalesce(rec.encours_cdf, 0) encours_cdf,',
    '  left join art a on a.ref = u.ref',
    'h.encours_cdf,',
    '''blg_id'', blg_id, ''dispo_terme_21j'''];
  b := array[
    'sum(l.quantity_to_deliver::numeric) filter (where l.quantity_to_deliver > 0) encours_cdf, '
      || 'min(l.delivery_date_required::date) filter (where l.quantity_to_deliver > 0) blg_cdf_livr',
    E'  cdfs as (\n'
      || E'    select upper(trim(al_art_num)) ref, min(nullif(to_date(left(al_dodatelivr, 10), ''DD/MM/YYYY''), date ''1753-01-01'')) d_livr\n'
      || E'    from sage.bdcf where al_doctype = ''12'' and trim(al_deno) = trim(d.libelle) group by 1),\n'
      || '  cdc as (',
    'coalesce(rec.encours_cdf, 0) encours_cdf, least(cdfs.d_livr, rec.blg_cdf_livr) cdf_prochaine_livr,',
    E'  left join cdfs on cdfs.ref = u.ref\n  left join art a on a.ref = u.ref',
    'h.encours_cdf, h.cdf_prochaine_livr,',
    '''blg_id'', blg_id, ''cdf_prochaine_livr'', cdf_prochaine_livr, ''dispo_terme_21j'''];
  for i in 1 .. array_length(a, 1) loop
    if position(a[i] in v) = 0 then raise exception 'get_stock_agence_analyse : motif % introuvable', i; end if;
    if (length(v) - length(replace(v, a[i], ''))) / length(a[i]) <> 1 then raise exception 'motif % non unique', i; end if;
    v := replace(v, a[i], b[i]);
  end loop;
  execute v;
end $mig$;
