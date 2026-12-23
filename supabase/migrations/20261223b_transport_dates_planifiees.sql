-- ============================================================================
-- 20261223b_transport_dates_planifiees.sql — Organisation du transport :
-- date de livraison planifiée saisie dans le compagnon sur une sélection de BL.
-- Elle prime sur la « Date livraison prévue » de BLG
-- (movement_movement.delivery_date_expected), vide sur les BL repris de SAGE.
-- Elle n'est PAS écrite dans BLG : la synchro BLG → Supabase est à sens unique.
-- ============================================================================
create table if not exists public.transport_bl_dates_planifiees (
  movement_id integer primary key,
  date_planifiee date not null,
  maj_par text default (auth.jwt() ->> 'email'),
  maj_le timestamptz default now()
);
alter table public.transport_bl_dates_planifiees enable row level security;
drop policy if exists transport_bl_dates_planifiees_all on public.transport_bl_dates_planifiees;
create policy transport_bl_dates_planifiees_all on public.transport_bl_dates_planifiees
  for all to authenticated using (public.transport_peut_organiser()) with check (public.transport_peut_organiser());
revoke all on public.transport_bl_dates_planifiees from anon;
grant select, insert, update, delete on public.transport_bl_dates_planifiees to authenticated;
