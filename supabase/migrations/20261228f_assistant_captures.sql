-- ============================================================================
-- 20261228f — Comp’ : captures d'écran jointes aux questions
-- ----------------------------------------------------------------------------
-- Espace de stockage privé. Aucune règle d'accès n'est ouverte aux utilisateurs :
-- seule la route serveur /api/assistant y écrit et y lit, après contrôle du compte
-- et de la conversation. Le chemin est noté dans assistant_messages.outils.
-- ============================================================================
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('assistant-captures', 'assistant-captures', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;
