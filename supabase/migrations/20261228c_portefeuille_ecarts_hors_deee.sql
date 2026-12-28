-- ============================================================================
-- 20261228c — Portefeuille BLG ↔ SAGE : écarts de valeur hors DEEE et surtaxe transport
-- ----------------------------------------------------------------------------
-- BLG porte sur la commande la DEEE (ecoContribution) et la « Participation surtaxe
-- transport » (TAXETRANS, 9 €) ; SAGE ne les a pas sur ses pièces non facturées. Ce
-- n'étaient pas de vrais écarts : ils ne comptent plus. La DEEE reste connue pour
-- information (blg_deee_ht). Demande d'Arnaud, 28/12/2026.
-- ============================================================================
do $mig$
declare v text; r text[]; paires text[][];
begin
  v := pg_get_functiondef('public.maj_portefeuille_blg_sage_ecarts_valeur()'::regprocedure);
  paires := array[
    ['sum(v.mt) as b_total,', 'sum(v.mt) filter (where v.cat not in (''DEEE'', ''TAXE'')) as b_total,'],
    ['when l.type = ''ecoContribution'' then ''DEEE''', 'when l.type = ''ecoContribution'' then ''DEEE''
               when upper(trim(coalesce(l.reference, ''''))) = ''TAXETRANS'' then ''TAXE'''],
    ['r.b_deee as e_deee,', '0::numeric as e_deee,'],
    ['round(r.ecart - r.b_deee - (r.b_frais - r.s_frais), 2) as e_art', 'round(r.ecart - (r.b_frais - r.s_frais), 2) as e_art']];
  foreach r slice 1 in array paires loop
    if strpos(v, r[1]) = 0 then raise exception 'maj ecarts : repère introuvable %', r[1]; end if;
    v := replace(v, r[1], r[2]);
  end loop;
  execute v;

  v := pg_get_functiondef('public.get_synthese_direction_portefeuilles()'::regprocedure);
  if strpos(v, 'coalesce(p.ecart_deee_ht, 0) as deee') = 0 then raise exception 'synthèse : repère introuvable'; end if;
  execute replace(v, 'coalesce(p.ecart_deee_ht, 0) as deee', 'coalesce(p.blg_deee_ht, 0) as deee');

  v := pg_get_functiondef('public.get_portefeuille_blg_sage_lignes_valeurs(text)'::regprocedure);
  paires := array[
    ['when coalesce(bl.deee, false) then ''DEEE''', 'when coalesce(bl.deee, false) then ''DEEE''
             when coalesce(sl.cle, bl.cle) = ''TAXETRANS'' then ''TAXE'''],
    ['round(coalesce(bl.mt, 0) - coalesce(sl.mt, 0), 2) as ecart', 'case when coalesce(bl.deee, false) or bl.cle = ''TAXETRANS'' then 0 else round(coalesce(bl.mt, 0) - coalesce(sl.mt, 0), 2) end as ecart']];
  foreach r slice 1 in array paires loop
    if strpos(v, r[1]) = 0 then raise exception 'lignes valeurs : repère introuvable %', r[1]; end if;
    v := replace(v, r[1], r[2]);
  end loop;
  execute v;
end $mig$;
select public.maj_portefeuille_blg_sage_ecarts_valeur();
