-- ============================================================================
-- 20261221a_guides_blg_espaces_documents.sql — Guides BLG : blocs « Anti-sèches »
-- et « Quiz » synchronisés depuis OneDrive (21/12/2026)
-- ----------------------------------------------------------------------------
-- La partie BLG du pavé « Guide utilisateur Compagnon & BLG » est réorganisée en
-- 4 blocs : 1 Anti-sèches · 2 Modop · 3 Formation · 4 Quiz.
-- Anti-sèches et Quiz reprennent le principe du bloc Formation (dossier OneDrive
-- synchronisé sur le Mac d'Arnaud, scripts/guides-blg-sync.ts), mais acceptent tous
-- les documents (PDF, images, Word, Excel, PowerPoint, HTML…), pas seulement les PDF.
--  - guides_blg_espaces          : un enregistrement par bloc (antiseches, quiz) —
--                                  titre, icône, visibilité, dernière synchro ;
--  - guides_blg_espaces_fichiers : un enregistrement par fichier (chemin relatif à la
--                                  racine du dossier OneDrive, arborescence reprise) ;
--  - fichiers stockés dans le bucket privé « guides-blg » sous
--    espaces/<espace>/<sha256>.<ext> (les policies du bucket couvrent déjà ce préfixe).
-- Droits : mêmes fonctions que les chapitres (peut_lire_guides_blg / peut_gerer_guides_blg).
-- ============================================================================

create table if not exists public.guides_blg_espaces (
  espace       text primary key check (espace ~ '^[a-z0-9-]+$'),
  titre        text not null,
  sous_titre   text,
  icone        text not null default '📁',
  ordre        integer not null default 100,
  actif        boolean not null default true,
  dossier_nom  text,                       -- nom du dossier OneDrive cherché par la synchro
  verifie_at   timestamptz,
  message      text,
  nb_fichiers  integer not null default 0,
  nb_dossiers  integer not null default 0
);

insert into public.guides_blg_espaces (espace, titre, sous_titre, icone, ordre, dossier_nom) values
  ('antiseches', 'Anti-sèches', 'Les fiches mémo BLG à garder sous la main', '📌', 10, 'Anti-sèches'),
  ('quiz',       'Quiz',        'Testez vos connaissances BLG',              '❓', 40, 'Quiz')
on conflict (espace) do nothing;

alter table public.guides_blg_espaces enable row level security;

drop policy if exists guides_blg_espaces_select on public.guides_blg_espaces;
create policy guides_blg_espaces_select on public.guides_blg_espaces
  for select to authenticated
  using (public.peut_lire_guides_blg());

drop policy if exists guides_blg_espaces_write on public.guides_blg_espaces;
create policy guides_blg_espaces_write on public.guides_blg_espaces
  for all to authenticated
  using (public.peut_gerer_guides_blg())
  with check (public.peut_gerer_guides_blg());

grant select, insert, update, delete on public.guides_blg_espaces to authenticated;

create table if not exists public.guides_blg_espaces_fichiers (
  espace       text not null references public.guides_blg_espaces (espace) on delete cascade,
  chemin       text not null,                   -- chemin relatif complet, fichier compris
  dossier      text not null default '',        -- dossier parent ('' = racine)
  nom          text not null,                   -- nom du fichier (avec extension)
  extension    text not null default '',        -- en minuscules, sans le point
  mime         text not null default 'application/octet-stream',
  taille       bigint,
  hash         text not null,                   -- SHA-256 du contenu
  storage_path text not null,                   -- espaces/<espace>/<hash>.<ext>
  modifie_le   timestamptz,
  updated_at   timestamptz not null default now(),
  primary key (espace, chemin)
);

create index if not exists guides_blg_espaces_fichiers_dossier_idx on public.guides_blg_espaces_fichiers (espace, dossier);

alter table public.guides_blg_espaces_fichiers enable row level security;

drop policy if exists guides_blg_espaces_fichiers_select on public.guides_blg_espaces_fichiers;
create policy guides_blg_espaces_fichiers_select on public.guides_blg_espaces_fichiers
  for select to authenticated
  using (public.peut_lire_guides_blg());

drop policy if exists guides_blg_espaces_fichiers_write on public.guides_blg_espaces_fichiers;
create policy guides_blg_espaces_fichiers_write on public.guides_blg_espaces_fichiers
  for all to authenticated
  using (public.peut_gerer_guides_blg())
  with check (public.peut_gerer_guides_blg());

grant select, insert, update, delete on public.guides_blg_espaces_fichiers to authenticated;
