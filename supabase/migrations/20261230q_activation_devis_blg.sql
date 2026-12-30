-- Devis lus dans BLG à partir du 28/12/2026 ; ceux venus de SAGE ne sont ni modifiés ni doublés.
-- Retour arrière : source = 'SAGE' puis delete from public.devis_lignes where source_import = 'blg' et refresh_devis_entetes_cache_periode sur les mois touchés.
update public.domaines_source set source = 'BLG', modifie_le = now() where domaine = 'devis';
select cron.schedule('devis-blg-5min', '4-59/5 4-21 * * *', 'select interne.refresh_devis_blg();');
