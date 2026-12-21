-- ============================================================================
-- 20261221b_guides_blg_quiz_resultats.sql — Guides BLG › Quiz : résultats enregistrés
-- (21/12/2026, demandé par Arnaud)
-- ----------------------------------------------------------------------------
-- Chaque quiz terminé dans le compagnon (/guides-blg/documents?espace=quiz) est
-- enregistré : qui, quel quiz, score, durée, réponse donnée à chaque question.
-- Le quiz HTML (fichier OneDrive) n'est pas modifié : le compagnon ajoute à la
-- volée un petit script qui transmet le résultat à la page (postMessage) quand
-- l'utilisateur arrive sur « Votre score ».
--  - guides_blg_quiz_resultats : une ligne par quiz terminé ; l'identité (id, e-mail,
--    nom affiché) est posée par un trigger à partir de la session, pas par la page ;
--  - guides_blg_quiz_lecteurs  : personnes qui voient les résultats de tout le monde
--    (Arnaud V., Marie-Laure B., Laure V.) ; les autres ne voient que les leurs.
-- ============================================================================

create table if not exists public.guides_blg_quiz_lecteurs (
  email text primary key,
  nom   text
);

insert into public.guides_blg_quiz_lecteurs (email, nom) values
  ('a.valanchauskas@cegeclim-energies.com', 'Arnaud V.'),
  ('ml.bourbon@cegeclim-energies.com', 'Marie-Laure B.'),
  ('l.valdovinos@cegeclim-energies.com', 'Laure V.')
on conflict (email) do nothing;

alter table public.guides_blg_quiz_lecteurs enable row level security;
revoke all on public.guides_blg_quiz_lecteurs from anon, authenticated;

create or replace function public.peut_voir_resultats_quiz()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.guides_blg_quiz_lecteurs l
    where lower(l.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  )
$$;

grant execute on function public.peut_voir_resultats_quiz() to authenticated;

create table if not exists public.guides_blg_quiz_resultats (
  id           bigint generated always as identity primary key,
  created_at   timestamptz not null default now(),
  user_id      uuid,
  user_email   text not null,
  user_nom     text,
  quiz_chemin  text not null,                -- chemin du fichier dans l'espace « quiz »
  quiz_hash    text,                         -- version du fichier (SHA-256) au moment du passage
  score        integer not null check (score >= 0),
  total        integer not null check (total > 0),
  pourcentage  numeric(5, 1) generated always as (round(score * 100.0 / total, 1)) stored,
  duree_s      integer,
  reponses     jsonb not null default '[]'::jsonb  -- [{question, theme, choisie, bonne, correcte}]
);

create index if not exists guides_blg_quiz_resultats_user_idx on public.guides_blg_quiz_resultats (lower(user_email), created_at desc);
create index if not exists guides_blg_quiz_resultats_quiz_idx on public.guides_blg_quiz_resultats (quiz_chemin, created_at desc);

-- Identité posée par le serveur
create or replace function public.guides_blg_quiz_resultats_identite()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
begin
  if v_email = '' then
    raise exception 'Session requise pour enregistrer un résultat de quiz';
  end if;
  new.user_id := auth.uid();
  new.user_email := v_email;
  select coalesce(nullif(upa.display_name, ''), v_email) into new.user_nom
  from public.user_page_access upa
  where lower(upa.email) = v_email
  limit 1;
  if new.user_nom is null then new.user_nom := v_email; end if;
  new.created_at := now();
  return new;
end
$$;

drop trigger if exists guides_blg_quiz_resultats_identite on public.guides_blg_quiz_resultats;
create trigger guides_blg_quiz_resultats_identite
  before insert on public.guides_blg_quiz_resultats
  for each row execute function public.guides_blg_quiz_resultats_identite();

alter table public.guides_blg_quiz_resultats enable row level security;

drop policy if exists guides_blg_quiz_resultats_insert on public.guides_blg_quiz_resultats;
create policy guides_blg_quiz_resultats_insert on public.guides_blg_quiz_resultats
  for insert to authenticated
  with check (public.peut_lire_guides_blg());

drop policy if exists guides_blg_quiz_resultats_select on public.guides_blg_quiz_resultats;
create policy guides_blg_quiz_resultats_select on public.guides_blg_quiz_resultats
  for select to authenticated
  using (
    lower(user_email) = lower(coalesce(auth.jwt() ->> 'email', ''))
    or public.peut_voir_resultats_quiz()
  );

drop policy if exists guides_blg_quiz_resultats_delete on public.guides_blg_quiz_resultats;
create policy guides_blg_quiz_resultats_delete on public.guides_blg_quiz_resultats
  for delete to authenticated
  using (public.peut_voir_resultats_quiz());

grant select, insert, delete on public.guides_blg_quiz_resultats to authenticated;
