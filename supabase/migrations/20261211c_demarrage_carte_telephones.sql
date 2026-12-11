-- ============================================================================
-- 20261211c_demarrage_carte_telephones.sql — Numéros de la carte « Quand ça coince »
-- ----------------------------------------------------------------------------
-- Les numéros de l'annuaire « Qui appeler ? » (/demarrage-blg/carte) sont
-- saisis à l'écran par les éditeurs déclarés dans demarrage_carte_editeurs
-- (Arnaud V., Laure V., Marie-Laure B., Emilie M.). Un numéro par
-- interlocuteur support démarrage (prénom de la carte) : il s'affiche sur
-- toutes les agences que cet interlocuteur suit.
-- Lecture : tout utilisateur connecté. Écriture : éditeurs uniquement (RLS).
-- ============================================================================

create table if not exists public.demarrage_carte_editeurs (
  email text primary key,
  nom   text
);

insert into public.demarrage_carte_editeurs (email, nom) values
  ('a.valanchauskas@cegeclim-energies.com', 'Arnaud V.'),
  ('l.valdovinos@cegeclim-energies.com', 'Laure V.'),
  ('ml.bourbon@cegeclim-energies.com', 'Marie-Laure B.'),
  ('emilie.magron@emakm.com', 'Emilie M.')
on conflict (email) do nothing;

create or replace function public.demarrage_carte_peut_modifier()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.demarrage_carte_editeurs e
    where lower(e.email) = lower(public.current_user_email())
  )
$$;

grant execute on function public.demarrage_carte_peut_modifier() to authenticated;

create table if not exists public.demarrage_carte_telephones (
  interlocuteur text primary key,
  telephone     text not null default '',
  updated_by    text not null default public.current_user_email(),
  updated_at    timestamptz not null default now()
);

create or replace function public.demarrage_carte_tel_touch()
returns trigger
language plpgsql
as $$
begin
  new.telephone := btrim(coalesce(new.telephone, ''));
  new.updated_by := coalesce(public.current_user_email(), new.updated_by);
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists demarrage_carte_tel_touch on public.demarrage_carte_telephones;
create trigger demarrage_carte_tel_touch
  before insert or update on public.demarrage_carte_telephones
  for each row execute function public.demarrage_carte_tel_touch();

alter table public.demarrage_carte_editeurs enable row level security;
alter table public.demarrage_carte_telephones enable row level security;

drop policy if exists demarrage_carte_editeurs_lecture on public.demarrage_carte_editeurs;
create policy demarrage_carte_editeurs_lecture on public.demarrage_carte_editeurs
  for select to authenticated using (public.demarrage_carte_peut_modifier());

drop policy if exists demarrage_carte_tel_lecture on public.demarrage_carte_telephones;
create policy demarrage_carte_tel_lecture on public.demarrage_carte_telephones
  for select to authenticated using (true);

drop policy if exists demarrage_carte_tel_ecriture on public.demarrage_carte_telephones;
create policy demarrage_carte_tel_ecriture on public.demarrage_carte_telephones
  for all to authenticated
  using (public.demarrage_carte_peut_modifier())
  with check (public.demarrage_carte_peut_modifier());

grant select, insert, update, delete on public.demarrage_carte_telephones to authenticated;
grant select on public.demarrage_carte_editeurs to authenticated;
