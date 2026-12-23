-- ============================================================================
-- 20261223d_droit_organisation_transport.sql — droit dédié « Organisation du transport »
-- ----------------------------------------------------------------------------
-- L'écran /logistique/transport n'apparaissait qu'aux super-utilisateurs.
-- Il a maintenant son propre droit de profil, can_transport :
--   - accordé aux profils super-utilisateur : personne ne perd l'accès ;
--   - profil « Organisation du transport », qui ne porte que ce droit, à donner
--     en profil complémentaire (écran Autorisations).
-- transport_peut_organiser() : définition en base au 23/12/2026, + can_transport.
-- L'affectation du profil aux personnes se fait hors migration.
-- ============================================================================

alter table public.access_profiles add column if not exists can_transport boolean not null default false;

update public.access_profiles set can_transport = true where can_superuser;

insert into public.access_profiles (code, name, description, is_active, default_landing_page, can_transport)
select 'organisation-transport', 'Organisation du transport',
       'Profil complémentaire : ouvre uniquement l''écran « Organisation du transport ».', true, '/accueil', true
where not exists (select 1 from public.access_profiles where code = 'organisation-transport');

create or replace function public.transport_peut_organiser()
 returns boolean
 language sql
 stable security definer
 set search_path to 'public', 'auth'
 set row_security to 'off'
as $function$
  select exists (
    select 1
    from public.user_page_access u
    left join public.access_profiles p on p.id = any (public.profils_de(u.access_profile_id, u.profils_complementaires))
    where lower(trim(u.email)) = lower(trim(auth.jwt() ->> 'email'))
      and (
        coalesce(u.can_superuser, false) or coalesce(p.can_superuser, false)
        or coalesce(u.can_autorisation, false) or coalesce(p.can_autorisation, false)
        or coalesce(u.can_appro, false) or coalesce(p.can_appro, false)
        or (coalesce(p.can_transport, false) and coalesce(p.is_active, true))
      )
  );
$function$;
