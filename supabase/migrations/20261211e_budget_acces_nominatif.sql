-- 11/12/2026 : accès nominatif à la construction du budget (/budget), sans ouvrir les
-- contrats d'objectifs (commissions, primes) qui partageaient le même droit.
-- budget_peut_acceder() = droit can_contrats_objectifs (direction) OU administrateur
-- (can_autorisation) OU présence dans budget_acces. Côté écran : droit calculé can_budget
-- (AccessContext, rpc budget_peut_acceder).

create table if not exists public.budget_acces (
  email text primary key check (email = lower(trim(email))),
  commentaire text,
  ajoute_par text default public.current_user_email(),
  ajoute_le timestamptz not null default now()
);

alter table public.budget_acces enable row level security;
drop policy if exists budget_acces_lecture on public.budget_acces;
create policy budget_acces_lecture on public.budget_acces for select to authenticated
  using (public.budget_peut_acceder());
revoke all on public.budget_acces from anon;

create or replace function public.budget_peut_acceder()
 returns boolean
 language sql
 stable security definer
 set search_path to 'public', 'pg_temp'
as $function$
  select exists (
    select 1 from public.user_page_access u
    where lower(u.email) = public.current_user_email()
      and (coalesce(u.can_contrats_objectifs, false) or coalesce(u.can_autorisation, false))
  ) or exists (
    select 1 from public.budget_acces b where b.email = public.current_user_email()
  );
$function$;

insert into public.budget_acces (email, commentaire, ajoute_par)
values ('j.ithurbide@cegeclim-energies.com', 'Julien I. (acheteur) — demande d''Arnaud du 11/12/2026', 'migration')
on conflict (email) do nothing;
