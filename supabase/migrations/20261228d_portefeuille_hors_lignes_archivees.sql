-- ============================================================================
-- 20261228d — Portefeuille BLG ↔ SAGE : les lignes archivées dans BLG ne comptent plus
-- ----------------------------------------------------------------------------
-- Cas CDC190256 (28/12/2026) : le REGULTARIF repris de SAGE a été archivé dans BLG et
-- remplacé par un geste commercial GCO du même montant. L'écran additionnait les deux
-- et affichait un faux écart de −399,87 €. Environ 280 commandes étaient dans ce cas.
-- ============================================================================
do $mig$
declare f text; v text; w text;
begin
  foreach f in array array['public.maj_portefeuille_blg_sage_dates_livraison()', 'public.maj_portefeuille_blg_sage_ecarts_valeur()',
    'public.get_portefeuille_blg_sage_lignes_valeurs(text)', 'public.maj_portefeuille_blg_sage_ecarts_valeur_achats()',
    'public.refresh_portefeuille_blg_sage()', 'public.refresh_portefeuille_blg_sage_achats()'] loop
    v := pg_get_functiondef(f::regprocedure);
    if strpos(v, 'l.internal_tag') > 0 then raise exception '% : déjà modifiée', f; end if;
    w := replace(v, 'l.type = ''part''', 'l.type = ''part'' and coalesce(l.internal_tag, '''') <> ''archive''');
    w := replace(w, 'l.type in (''part'', ''ecoContribution'')', 'l.type in (''part'', ''ecoContribution'') and coalesce(l.internal_tag, '''') <> ''archive''');
    if w = v then raise exception '% : repère introuvable', f; end if;
    execute w;
  end loop;
end $mig$;
