-- ============================================================================
-- 20261204c_demarrage_blg_tickets.sql — Démarrage BLG du 04/01/2027 (04/12/2026)
-- ----------------------------------------------------------------------------
-- Pavé « Démarrage BLG » (bloc Projet BLG). Première brique : le ticket
-- démarrage, version allégée du ticketing hotline.
--
--   - Tout utilisateur connecté peut signaler un problème (écran /demarrage-blg)
--     et voit ses propres tickets.
--   - Le « support démarrage » (droit can_projetblg, administrateurs, ou
--     intervenant déclaré dans demarrage_intervenants) voit tous les tickets,
--     les prend en charge, les transfère et les résout.
--   - Le process choisi route le ticket vers son responsable par défaut
--     (demarrage_process.responsable_email), modifiable ensuite.
--   - Statuts : OUVERT → PRIS_EN_CHARGE → RESOLU (résolu = clos).
--   - Numérotation DEMJJMMAA-NN, horodatage de chaque étape
--     (demarrage_ticket_etapes) pour les délais de prise en charge / résolution.
--   - Pièces jointes (photo, capture, PDF, mail) : bucket privé demarrage-pieces.
--
-- Tables : demarrage_intervenants, demarrage_process, demarrage_tickets,
--          demarrage_ticket_etapes, demarrage_ticket_pieces.
-- RPC    : demarrage_est_support(), demarrage_stats(p_jours).
-- ============================================================================

-- 1. Intervenants du démarrage (équipe projet, BLG, key users) ----------------
-- Sert au routage des tickets et, plus tard, à la fiche « Qui appeler ? ».
create table if not exists public.demarrage_intervenants (
  id           uuid primary key default gen_random_uuid(),
  email        text,
  nom          text not null,
  telephone    text,
  organisation text not null default 'PROJET' check (organisation in ('PROJET', 'BLG', 'KEY_USER')),
  domaines     text[] not null default '{}',
  agences      text[] not null default '{}',
  presence     text,
  actif        boolean not null default true,
  created_at   timestamptz not null default now()
);
create unique index if not exists demarrage_intervenants_email_uk
  on public.demarrage_intervenants (lower(email)) where email is not null;

-- 2. Droit « support démarrage » ----------------------------------------------
create or replace function public.demarrage_est_support()
returns boolean
language sql
stable security definer
set search_path to 'public', 'pg_temp'
as $function$
  select exists (
      select 1 from public.user_page_access u
      where lower(u.email) = lower(public.current_user_email())
        and (coalesce(u.can_projetblg, false) or coalesce(u.can_autorisation, false))
    )
    or exists (
      select 1 from public.demarrage_intervenants i
      where i.actif and lower(i.email) = lower(public.current_user_email())
    );
$function$;

-- 3. Process (catégories) et routage par défaut --------------------------------
create table if not exists public.demarrage_process (
  code              text primary key,
  libelle           text not null,
  description       text,
  ordre             int not null default 0,
  responsable_email text,
  actif             boolean not null default true
);

insert into public.demarrage_process (code, libelle, description, ordre) values
  ('VENTE_DEVIS',  'Vente & devis',               'Création de devis, tarifs, remises, marge',                 10),
  ('COMMANDE_ADV', 'Commande client & ADV',       'CDC, dates de livraison, encours, déblocage',               20),
  ('PREPA_BL',     'Préparation & BL',            'Préparation, bon de livraison, expédition',                 30),
  ('TRANSFERT',    'Transfert agence ↔ FMS',      'Demandes et réalisations de transfert entre dépôts',        40),
  ('RECEPTION',    'Réception fournisseur',       'Réception des commandes fournisseurs',                      50),
  ('ACHATS',       'Achats & appro',              'Commandes fournisseurs, réappro',                           60),
  ('FACTURATION',  'Facturation & compta',        'Factures, avoirs, règlements',                              70),
  ('STOCK',        'Stock & inventaire',          'Stock, mouvements, inventaire',                             80),
  ('CLIENTS',      'Fiches clients & articles',   'Données de base : clients, contacts, articles',             90),
  ('DROITS',       'Droits & accès',              'Connexion, profil, autorisation manquante',                100),
  ('AUTRE',        'Autre',                       'Tout le reste',                                            110)
on conflict (code) do nothing;

-- 4. Tickets ------------------------------------------------------------------
create table if not exists public.demarrage_tickets (
  id                 uuid primary key default gen_random_uuid(),
  numero             text unique,
  created_at         timestamptz not null default now(),
  created_by         text not null default public.current_user_email(),
  auteur_nom         text,
  agence             text not null,
  process_code       text not null references public.demarrage_process(code),
  type_probleme      text not null default 'NE_SAIS_PAS_FAIRE'
                     check (type_probleme in ('NE_SAIS_PAS_FAIRE', 'AUTORISATION', 'ANOMALIE', 'DONNEE', 'ERGONOMIE')),
  bloquant           boolean not null default false,
  description        text not null default '',
  document_ref       text,
  statut             text not null default 'OUVERT' check (statut in ('OUVERT', 'PRIS_EN_CHARGE', 'RESOLU')),
  assigne_email      text,
  pris_en_charge_le  timestamptz,
  pris_en_charge_par text,
  resolu_le          timestamptz,
  resolu_par         text,
  resolution         text,
  updated_at         timestamptz not null default now()
);
create index if not exists demarrage_tickets_created_idx on public.demarrage_tickets (created_at desc);
create index if not exists demarrage_tickets_statut_idx on public.demarrage_tickets (statut);

create table if not exists public.demarrage_ticket_etapes (
  id         uuid primary key default gen_random_uuid(),
  ticket_id  uuid not null references public.demarrage_tickets(id) on delete cascade,
  type       text not null check (type in ('OUVERTURE', 'PRISE_EN_CHARGE', 'TRANSFERT', 'COMMENTAIRE', 'PIECE_JOINTE', 'RESOLUTION', 'REOUVERTURE', 'MODIFICATION')),
  libelle    text not null,
  auteur     text not null default public.current_user_email(),
  at         timestamptz not null default now()
);
create index if not exists demarrage_ticket_etapes_ticket_idx on public.demarrage_ticket_etapes (ticket_id, at);

create table if not exists public.demarrage_ticket_pieces (
  id         uuid primary key default gen_random_uuid(),
  ticket_id  uuid not null references public.demarrage_tickets(id) on delete cascade,
  chemin     text not null,
  nom        text not null,
  type_mime  text,
  taille     bigint,
  ajoute_par text not null default public.current_user_email(),
  ajoute_le  timestamptz not null default now()
);
create index if not exists demarrage_ticket_pieces_ticket_idx on public.demarrage_ticket_pieces (ticket_id);

-- 5. Numérotation DEMJJMMAA-NN + routage + traçage -----------------------------
create or replace function public.demarrage_ticket_avant_insert()
returns trigger
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $function$
declare
  v_prefixe text := 'DEM' || to_char(coalesce(new.created_at, now()) at time zone 'Europe/Paris', 'DDMMYY') || '-';
  v_n int;
begin
  perform pg_advisory_xact_lock(hashtext('demarrage_numero_' || v_prefixe));
  select coalesce(max(nullif(regexp_replace(substr(numero, length(v_prefixe) + 1), '\D', '', 'g'), '')::int), 0) + 1
    into v_n
  from public.demarrage_tickets where numero like v_prefixe || '%';
  new.numero := v_prefixe || lpad(v_n::text, 2, '0');
  new.created_by := coalesce(nullif(new.created_by, ''), public.current_user_email());
  if new.assigne_email is null then
    select responsable_email into new.assigne_email from public.demarrage_process where code = new.process_code;
  end if;
  new.statut := 'OUVERT';
  return new;
end
$function$;

drop trigger if exists trg_demarrage_ticket_avant_insert on public.demarrage_tickets;
create trigger trg_demarrage_ticket_avant_insert
before insert on public.demarrage_tickets
for each row execute function public.demarrage_ticket_avant_insert();

create or replace function public.demarrage_ticket_apres_insert()
returns trigger
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $function$
begin
  insert into public.demarrage_ticket_etapes (ticket_id, type, libelle, auteur)
  values (new.id, 'OUVERTURE',
          'Ticket ' || new.numero || ' ouvert' || case when new.bloquant then ' — BLOQUANT' else '' end,
          new.created_by);
  return new;
end
$function$;

drop trigger if exists trg_demarrage_ticket_apres_insert on public.demarrage_tickets;
create trigger trg_demarrage_ticket_apres_insert
after insert on public.demarrage_tickets
for each row execute function public.demarrage_ticket_apres_insert();

-- Horodatage des changements de statut et d'affectation.
create or replace function public.demarrage_ticket_avant_update()
returns trigger
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $function$
declare
  v_moi text := public.current_user_email();
begin
  new.updated_at := now();
  new.numero := old.numero;
  new.created_at := old.created_at;
  new.created_by := old.created_by;

  if new.statut is distinct from old.statut then
    if new.statut = 'PRIS_EN_CHARGE' then
      new.pris_en_charge_le := coalesce(old.pris_en_charge_le, now());
      new.pris_en_charge_par := coalesce(old.pris_en_charge_par, v_moi);
      new.assigne_email := coalesce(new.assigne_email, v_moi);
      if old.statut = 'RESOLU' then
        new.resolu_le := null; new.resolu_par := null;
        insert into public.demarrage_ticket_etapes (ticket_id, type, libelle) values (new.id, 'REOUVERTURE', 'Ticket rouvert');
      else
        insert into public.demarrage_ticket_etapes (ticket_id, type, libelle) values (new.id, 'PRISE_EN_CHARGE', 'Pris en charge');
      end if;
    elsif new.statut = 'RESOLU' then
      new.resolu_le := now();
      new.resolu_par := v_moi;
      new.pris_en_charge_le := coalesce(old.pris_en_charge_le, now());
      new.pris_en_charge_par := coalesce(old.pris_en_charge_par, v_moi);
      insert into public.demarrage_ticket_etapes (ticket_id, type, libelle)
      values (new.id, 'RESOLUTION', 'Résolu' || coalesce(' : ' || nullif(btrim(new.resolution), ''), ''));
    elsif new.statut = 'OUVERT' then
      new.resolu_le := null; new.resolu_par := null;
      insert into public.demarrage_ticket_etapes (ticket_id, type, libelle) values (new.id, 'REOUVERTURE', 'Ticket rouvert');
    end if;
  end if;

  if new.assigne_email is distinct from old.assigne_email and new.assigne_email is not null then
    insert into public.demarrage_ticket_etapes (ticket_id, type, libelle)
    values (new.id, 'TRANSFERT', 'Transféré à ' || new.assigne_email);
  end if;

  if new.process_code is distinct from old.process_code or new.bloquant is distinct from old.bloquant
     or new.type_probleme is distinct from old.type_probleme then
    insert into public.demarrage_ticket_etapes (ticket_id, type, libelle)
    values (new.id, 'MODIFICATION',
            'Requalifié : ' || new.process_code || ' / ' || new.type_probleme || case when new.bloquant then ' / bloquant' else ' / non bloquant' end);
  end if;
  return new;
end
$function$;

drop trigger if exists trg_demarrage_ticket_avant_update on public.demarrage_tickets;
create trigger trg_demarrage_ticket_avant_update
before update on public.demarrage_tickets
for each row execute function public.demarrage_ticket_avant_update();

-- 6. RLS ----------------------------------------------------------------------
alter table public.demarrage_intervenants  enable row level security;
alter table public.demarrage_process       enable row level security;
alter table public.demarrage_tickets       enable row level security;
alter table public.demarrage_ticket_etapes enable row level security;
alter table public.demarrage_ticket_pieces enable row level security;

drop policy if exists demarrage_intervenants_lecture on public.demarrage_intervenants;
create policy demarrage_intervenants_lecture on public.demarrage_intervenants
  for select to authenticated using (true);
drop policy if exists demarrage_intervenants_ecriture on public.demarrage_intervenants;
create policy demarrage_intervenants_ecriture on public.demarrage_intervenants
  for all to authenticated using (public.demarrage_est_support()) with check (public.demarrage_est_support());

drop policy if exists demarrage_process_lecture on public.demarrage_process;
create policy demarrage_process_lecture on public.demarrage_process
  for select to authenticated using (true);
drop policy if exists demarrage_process_ecriture on public.demarrage_process;
create policy demarrage_process_ecriture on public.demarrage_process
  for all to authenticated using (public.demarrage_est_support()) with check (public.demarrage_est_support());

drop policy if exists demarrage_tickets_lecture on public.demarrage_tickets;
create policy demarrage_tickets_lecture on public.demarrage_tickets
  for select to authenticated
  using (lower(created_by) = lower(public.current_user_email()) or public.demarrage_est_support());
drop policy if exists demarrage_tickets_creation on public.demarrage_tickets;
create policy demarrage_tickets_creation on public.demarrage_tickets
  for insert to authenticated with check (true);
drop policy if exists demarrage_tickets_maj on public.demarrage_tickets;
create policy demarrage_tickets_maj on public.demarrage_tickets
  for update to authenticated
  using (public.demarrage_est_support()) with check (public.demarrage_est_support());

drop policy if exists demarrage_etapes_lecture on public.demarrage_ticket_etapes;
create policy demarrage_etapes_lecture on public.demarrage_ticket_etapes
  for select to authenticated
  using (exists (select 1 from public.demarrage_tickets t where t.id = ticket_id));
drop policy if exists demarrage_etapes_ajout on public.demarrage_ticket_etapes;
create policy demarrage_etapes_ajout on public.demarrage_ticket_etapes
  for insert to authenticated
  with check (type in ('COMMENTAIRE', 'PIECE_JOINTE') and exists (select 1 from public.demarrage_tickets t where t.id = ticket_id));

drop policy if exists demarrage_pieces_lecture on public.demarrage_ticket_pieces;
create policy demarrage_pieces_lecture on public.demarrage_ticket_pieces
  for select to authenticated
  using (exists (select 1 from public.demarrage_tickets t where t.id = ticket_id));
drop policy if exists demarrage_pieces_ajout on public.demarrage_ticket_pieces;
create policy demarrage_pieces_ajout on public.demarrage_ticket_pieces
  for insert to authenticated
  with check (exists (select 1 from public.demarrage_tickets t where t.id = ticket_id));
drop policy if exists demarrage_pieces_suppression on public.demarrage_ticket_pieces;
create policy demarrage_pieces_suppression on public.demarrage_ticket_pieces
  for delete to authenticated
  using (lower(ajoute_par) = lower(public.current_user_email()) or public.demarrage_est_support());

-- 7. Pièces jointes : bucket privé --------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit)
values ('demarrage-pieces', 'demarrage-pieces', false, 26214400)
on conflict (id) do update set file_size_limit = excluded.file_size_limit;

drop policy if exists demarrage_pieces_obj_lecture on storage.objects;
drop policy if exists demarrage_pieces_obj_ajout on storage.objects;
drop policy if exists demarrage_pieces_obj_suppression on storage.objects;
-- Le chemin commence par l'id du ticket : lecture permise si le ticket est visible.
create policy demarrage_pieces_obj_lecture on storage.objects for select to authenticated
  using (bucket_id = 'demarrage-pieces' and exists (
    select 1 from public.demarrage_tickets t where t.id::text = split_part(name, '/', 1)));
create policy demarrage_pieces_obj_ajout on storage.objects for insert to authenticated
  with check (bucket_id = 'demarrage-pieces' and exists (
    select 1 from public.demarrage_tickets t where t.id::text = split_part(name, '/', 1)));
create policy demarrage_pieces_obj_suppression on storage.objects for delete to authenticated
  using (bucket_id = 'demarrage-pieces' and (owner_id = auth.uid()::text or public.demarrage_est_support()));

-- 8. Thermomètre (base du futur tableau de bord) -------------------------------
create or replace function public.demarrage_stats(p_jours int default 30)
returns jsonb
language sql
stable security invoker
set search_path to 'public', 'pg_temp'
as $function$
  with t as (select * from public.demarrage_tickets),
  jours as (
    select d::date as jour
    from generate_series((now() at time zone 'Europe/Paris')::date - (greatest(p_jours, 1) - 1),
                         (now() at time zone 'Europe/Paris')::date, interval '1 day') d
  )
  select jsonb_build_object(
    'ouverts_jour',   (select count(*) from t where (created_at at time zone 'Europe/Paris')::date = (now() at time zone 'Europe/Paris')::date),
    'non_resolus',    (select count(*) from t where statut <> 'RESOLU'),
    'bloquants',      (select count(*) from t where statut <> 'RESOLU' and bloquant),
    'non_pris',       (select count(*) from t where statut = 'OUVERT'),
    'resolus_jour',   (select count(*) from t where (resolu_le at time zone 'Europe/Paris')::date = (now() at time zone 'Europe/Paris')::date),
    'delai_prise_h',  (select round(avg(extract(epoch from pris_en_charge_le - created_at)) / 3600.0, 1) from t where pris_en_charge_le is not null),
    'delai_resol_h',  (select round(avg(extract(epoch from resolu_le - created_at)) / 3600.0, 1) from t where resolu_le is not null),
    'par_jour', (select coalesce(jsonb_agg(jsonb_build_object(
        'jour', j.jour,
        'ouverts', (select count(*) from t where (t.created_at at time zone 'Europe/Paris')::date = j.jour),
        'resolus', (select count(*) from t where (t.resolu_le at time zone 'Europe/Paris')::date = j.jour)
      ) order by j.jour), '[]'::jsonb) from jours j),
    'par_process', (select coalesce(jsonb_agg(x order by x->>'process'), '[]'::jsonb) from (
        select jsonb_build_object('process', process_code, 'total', count(*),
                                  'non_resolus', count(*) filter (where statut <> 'RESOLU'),
                                  'bloquants', count(*) filter (where statut <> 'RESOLU' and bloquant)) x
        from t group by process_code) s),
    'par_type', (select coalesce(jsonb_agg(x), '[]'::jsonb) from (
        select jsonb_build_object('type', type_probleme, 'total', count(*),
                                  'non_resolus', count(*) filter (where statut <> 'RESOLU')) x
        from t group by type_probleme) s),
    'par_agence', (select coalesce(jsonb_agg(x order by x->>'agence'), '[]'::jsonb) from (
        select jsonb_build_object('agence', agence, 'total', count(*),
                                  'non_resolus', count(*) filter (where statut <> 'RESOLU'),
                                  'bloquants', count(*) filter (where statut <> 'RESOLU' and bloquant),
                                  'ne_sais_pas_faire', count(*) filter (where type_probleme = 'NE_SAIS_PAS_FAIRE')) x
        from t group by agence) s)
  );
$function$;

grant execute on function public.demarrage_stats(int) to authenticated;
grant execute on function public.demarrage_est_support() to authenticated;
