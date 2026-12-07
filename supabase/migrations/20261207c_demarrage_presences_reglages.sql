-- ============================================================================
-- 20261207c_demarrage_presences_reglages.sql — Démarrage BLG (07/12/2026)
-- ----------------------------------------------------------------------------
-- Récap une page du dispositif de démarrage (/demarrage-blg/recap) :
--   - demarrage_presences : qui est où, jour par jour, sur la première
--     semaine (intervenant × agence × jour) ;
--   - demarrage_reglages  : réglages libres du dispositif (heure et lieu du
--     point quotidien, participants, dates de la semaine…), clé → valeur.
-- Lecture : tout utilisateur connecté. Écriture : support démarrage.
-- ============================================================================

create table if not exists public.demarrage_presences (
  jour           date not null,
  agence         text not null,
  intervenant_id uuid not null references public.demarrage_intervenants(id) on delete cascade,
  created_at     timestamptz not null default now(),
  primary key (jour, agence, intervenant_id)
);

create table if not exists public.demarrage_reglages (
  cle        text primary key,
  valeur     text not null default '',
  updated_at timestamptz not null default now(),
  auteur     text default public.current_user_email()
);

insert into public.demarrage_reglages (cle, valeur) values
  ('semaine_debut', '2027-01-04'),
  ('point_heure', ''),
  ('point_lieu', ''),
  ('point_participants', 'Direction, équipe projet, BLG, un key user par domaine')
on conflict (cle) do nothing;

alter table public.demarrage_presences enable row level security;
alter table public.demarrage_reglages enable row level security;

drop policy if exists demarrage_presences_lecture on public.demarrage_presences;
create policy demarrage_presences_lecture on public.demarrage_presences
  for select to authenticated using (true);
drop policy if exists demarrage_presences_ecriture on public.demarrage_presences;
create policy demarrage_presences_ecriture on public.demarrage_presences
  for all to authenticated using (public.demarrage_est_support()) with check (public.demarrage_est_support());

drop policy if exists demarrage_reglages_lecture on public.demarrage_reglages;
create policy demarrage_reglages_lecture on public.demarrage_reglages
  for select to authenticated using (true);
drop policy if exists demarrage_reglages_ecriture on public.demarrage_reglages;
create policy demarrage_reglages_ecriture on public.demarrage_reglages
  for all to authenticated using (public.demarrage_est_support()) with check (public.demarrage_est_support());
