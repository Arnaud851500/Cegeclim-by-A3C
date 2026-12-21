-- ============================================================================
-- 20261221b_nettoyage_ecrans.sql — nettoyage du compagnon (21/12/2026)
-- Écrans supprimés : Plan d'expédition FMS, Vision TCI bis / v1, diagnostics,
-- /objectifs (hors contrats), focus_mensuel v1, /Controle, Activité SAGE –
-- statuts BLG, Commandes clients SAGE – BLG, stocks-disponibilites v1,
-- Suivi Prospects, clients_cegeclim, Indicateur2.
-- Objets exclusifs à ces écrans : fonctions supprimées (code sauvegardé dans
-- supabase/archives/20261221_fonctions_ecrans_supprimes.sql), table des
-- objectifs commerciaux déplacée dans le schéma archive (80 lignes conservées).
-- Conservés volontairement : refresh_cdc_comparaison, son job horaire et
-- cdc_cache_meta, qui alimentent le cache mv_cdc_comparaison lu par
-- « Rapprochement SAGE-BLG ».
-- DROP sans CASCADE : la migration échoue si un objet est encore utilisé.
-- ============================================================================

create schema if not exists archive;
revoke all on schema archive from public, anon, authenticated;

alter table public.objectifs_commerciaux set schema archive;
revoke all on archive.objectifs_commerciaux from anon, authenticated;

drop function public.activite_sage_blg_docs(date, date);
drop function public.get_activite_sage_blg_liste(text, boolean, text, date, date, text);
drop function public.get_activite_sage_blg_matrice(date, date, text);
drop function public.cdc_blg_entete(text);
drop function public.cdc_sage_agg(text);
drop function public.cdc_sage_entete(text);
drop function public.get_cdc_comparaison_lignes(text);
drop function public.get_cdc_comparaison_liste(date);
drop function public.get_cdc_detail(text);
drop function public.get_objectifs_reel_annee(integer, text, text);
drop function public.get_plan_expedition_fms_detail(text);
drop function public.get_plan_expedition_fms_lignes(text);
