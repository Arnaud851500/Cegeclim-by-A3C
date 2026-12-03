-- ============================================================================
-- Portefeuille achats BLG ↔ SAGE — BLF du jour = décalage normal (03/12/2026, demande d'Arnaud)
-- ----------------------------------------------------------------------------
-- Une CDF dont la situation SAGE est « BLF non facturé » avec des BLF tous datés du jour
-- n'est pas encore remontée dans BLG (interface de la nuit). Si le montant BLG est identique
-- au montant SAGE (écart ≤ 2 € ou 0,1 %), la ligne passe en « Décalage normal » (bleu) au lieu
-- de « À corriger dans BLG » / « À analyser ». Les commandes archivées dans BLG ne sont pas concernées.
-- ============================================================================
do $mig$
declare v text; a text[]; b text[]; i int;
begin
  v := pg_get_functiondef('public.refresh_portefeuille_blg_sage_achats()'::regprocedure);
  a := array[
    'min(public.sage_date_text_to_date(b.al_dodatelivr)) filter (where b.al_doctype = ''12'') as d_liv',
    E'    case b.statut_code\n      when ''ARCHIVE'' then case when b.situation_code in'];
  b := array[
    'min(public.sage_date_text_to_date(b.al_dodatelivr)) filter (where b.al_doctype = ''12'') as d_liv, '
      || 'min(public.sage_date_text_to_date(b.al_dldatebl)) filter (where b.al_doctype = ''13'') as d_blf_min',
    E'    case when b.situation_code = ''BLF'' and not b.archivee\n'
      || E'              and b.d_blf_min >= (now() at time zone ''Europe/Paris'')::date\n'
      || E'              and abs(coalesce(b.amount, 0) - coalesce(b.mt, 0)) <= greatest(2, 0.001 * abs(coalesce(b.mt, 0)))\n'
      || E'         then ''DECALAGE'' else\n'
      || E'    case b.statut_code\n      when ''ARCHIVE'' then case when b.situation_code in'];
  for i in 1 .. array_length(a, 1) loop
    if position(a[i] in v) = 0 then raise exception 'refresh_portefeuille_blg_sage_achats : motif % introuvable', i; end if;
    if (length(v) - length(replace(v, a[i], ''))) / length(a[i]) <> 1 then raise exception 'motif % non unique', i; end if;
    v := replace(v, a[i], b[i]);
  end loop;
  -- fermeture du case ajouté
  if position(E'      else ''A_ANALYSER''\n    end,\n    round(coalesce(b.mt, 0)' in v) = 0 then raise exception 'fin du case introuvable'; end if;
  v := replace(v, E'      else ''A_ANALYSER''\n    end,\n    round(coalesce(b.mt, 0)', E'      else ''A_ANALYSER''\n    end end,\n    round(coalesce(b.mt, 0)');
  execute v;
end $mig$;

select public.refresh_portefeuille_blg_sage_achats();
