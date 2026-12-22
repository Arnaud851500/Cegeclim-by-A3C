-- ============================================================================
-- 22/12/2026 — Carte « Quand ça coince » : référent ET téléphone par agence
-- ----------------------------------------------------------------------------
-- Avant : un numéro par interlocuteur (demarrage_carte_telephones), le prénom
-- de l'interlocuteur étant écrit en dur dans lib/demarrageCarte.ts.
-- Maintenant : pour chaque agence, le nom du référent et son téléphone sont
-- saisis depuis l'écran (mêmes éditeurs : demarrage_carte_peut_modifier).
-- Pré-remplissage : prénoms actuels de la carte + numéros déjà saisis.
-- demarrage_carte_telephones est conservée (plus lue par l'écran).
-- ============================================================================

create table if not exists public.demarrage_carte_referents (
  agence      text primary key,
  referent    text not null default '',
  telephone   text not null default '',
  updated_by  text not null default public.current_user_email(),
  updated_at  timestamptz not null default now()
);

create or replace function public.demarrage_carte_ref_touch()
returns trigger
language plpgsql
as $$
begin
  new.referent := btrim(coalesce(new.referent, ''));
  new.telephone := btrim(coalesce(new.telephone, ''));
  new.updated_by := coalesce(public.current_user_email(), new.updated_by);
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists demarrage_carte_ref_touch on public.demarrage_carte_referents;
create trigger demarrage_carte_ref_touch
  before insert or update on public.demarrage_carte_referents
  for each row execute function public.demarrage_carte_ref_touch();

alter table public.demarrage_carte_referents enable row level security;

drop policy if exists demarrage_carte_ref_lecture on public.demarrage_carte_referents;
create policy demarrage_carte_ref_lecture on public.demarrage_carte_referents
  for select to authenticated using (true);

drop policy if exists demarrage_carte_ref_ecriture on public.demarrage_carte_referents;
create policy demarrage_carte_ref_ecriture on public.demarrage_carte_referents
  for all to authenticated
  using (public.demarrage_carte_peut_modifier())
  with check (public.demarrage_carte_peut_modifier());

grant select, insert, update, delete on public.demarrage_carte_referents to authenticated;

-- Pré-remplissage : interlocuteur actuel de chaque agence + son numéro.
insert into public.demarrage_carte_referents (agence, referent, telephone)
select v.agence, v.referent, coalesce(t.telephone, '')
from (values
  ('La Rochelle', 'Youcef'), ('Angoulême', 'Florence'), ('Périgueux', 'Arnaud'), ('Brive', 'Arnaud'),
  ('Mérignac', 'Geoffrey'), ('Artigues', 'Marie-Laure'), ('Arcachon', 'Melissa'), ('Marmande', 'Arnaud'),
  ('Dax', 'Laure'), ('Anglet', 'Laure'), ('Pau', 'Cédric')
) as v(agence, referent)
left join public.demarrage_carte_telephones t on t.interlocuteur = v.referent
on conflict (agence) do nothing;
