-- ============================================================================
-- 20261201a_piliers_commentaires_pieces.sql — Réunion Piliers (01/12/2026)
-- Commentaires avec captures d'écran / fichiers sur un sujet ou une action.
-- DÉJÀ APPLIQUÉE EN PRODUCTION le 01/12/2026 (migration piliers_suivis_commentaires_pieces).
-- ============================================================================
alter table public.piliers_suivis drop constraint if exists piliers_suivis_type_check;
alter table public.piliers_suivis add constraint piliers_suivis_type_check
  check (type = any (array['update','question','decision','statut','note','commentaire']));
alter table public.piliers_suivis add column if not exists pieces jsonb not null default '[]'::jsonb;
comment on column public.piliers_suivis.pieces is 'Pièces jointes : [{path, nom, type, taille}] dans le bucket piliers-pieces';

insert into storage.buckets (id, name, public, file_size_limit)
values ('piliers-pieces', 'piliers-pieces', false, 26214400)
on conflict (id) do update set file_size_limit = excluded.file_size_limit;

drop policy if exists piliers_pieces_lecture on storage.objects;
drop policy if exists piliers_pieces_ajout on storage.objects;
drop policy if exists piliers_pieces_suppression on storage.objects;
create policy piliers_pieces_lecture on storage.objects for select to authenticated
  using (bucket_id = 'piliers-pieces' and public.piliers_est_membre());
create policy piliers_pieces_ajout on storage.objects for insert to authenticated
  with check (bucket_id = 'piliers-pieces' and public.piliers_est_membre());
create policy piliers_pieces_suppression on storage.objects for delete to authenticated
  using (bucket_id = 'piliers-pieces' and public.piliers_est_membre());
