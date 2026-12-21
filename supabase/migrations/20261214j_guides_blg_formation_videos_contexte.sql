-- ============================================================================
-- 20261214j_guides_blg_formation_videos_contexte.sql — Guides BLG › Formation (14/12/2026)
-- ----------------------------------------------------------------------------
-- Contexte saisi par l'administration sur chaque vidéo : chapitres / points abordés.
-- Texte libre, une ligne par point ; une ligne qui commence par un horodatage
-- (« 12:30 » ou « 1:02:15 ») devient un chapitre cliquable dans le lecteur.
-- Droits : ceux de la table (lecture peut_lire_guides_blg, écriture peut_gerer_guides_blg).
-- ============================================================================

alter table public.guides_blg_formation_videos add column if not exists contexte text;
