-- ============================================================================
-- 20261203_organisation_transport.sql
-- Écran « Organisation du transport » (Stocks & logistique, /logistique/transport)
-- + portail transporteur (/transporteur, code d'accès).
-- ----------------------------------------------------------------------------
-- Source : BLG (schéma blg), bons de livraison (movement_movement type
-- deliveryOrder) au départ d'un dépôt (FMS = entrepôt DPFMS par défaut).
--   - dépôt de départ : picking_fk = partenaire du dépôt (référence = code
--     entrepôt) OU une ligne de BL dont source_warehouse_fk = l'entrepôt ;
--   - poids  = Σ quantité × article_part.weight (kg) — identique à BLG ;
--   - volume = Σ quantité × longueur × largeur × hauteur (m³) — identique à BLG
--     (article_part.volume n'est pas renseigné) ;
--   - commande client = lignes de BL → sale_quote_line (line_fk) → sale_quote ;
--   - tags = tags du BL (blg.movement_movement_tag, table créée ici, à alimenter
--     par la synchro BLG : table MySQL movement_movementTag) + tags des CDC liées ;
--   - adresse différente = adresse forcée sur le BL, ou adresse de livraison qui
--     n'est pas l'adresse principale du client (custom_fields.mainDelivery≠'oui') ;
--   - agence = ref_tiers.agence_rattachement (n° client = référence BLG).
-- Les statuts BLG n'ont pas de table de libellés synchronisée : table
-- transport_bl_statuts (13 = Livré), à compléter (À préparer…).
-- ============================================================================

-- ---------------------------------------------------------------- BLG ----
create table if not exists blg.movement_movement_tag (
  movement_fk integer not null,
  tag_fk integer not null,
  synced_at timestamptz default now(),
  primary key (movement_fk, tag_fk)
);
grant select, insert, update, delete, truncate on blg.movement_movement_tag to blg_sync;
grant select on blg.movement_movement_tag to authenticated, service_role;

create index if not exists idx_movement_movement_created_at on blg.movement_movement (created_at);
create index if not exists idx_movement_movement_picking_fk on blg.movement_movement (picking_fk);
create index if not exists idx_movement_movement_line_src_wh on blg.movement_movement_line (source_warehouse_fk, movement_fk);

-- ---------------------------------------------------------- Droits -------
create or replace function public.transport_peut_organiser()
returns boolean
language sql stable security definer
set search_path to 'public', 'auth'
set row_security to 'off'
as $$
  select exists (
    select 1
    from public.user_page_access u
    left join public.access_profiles p on p.id = any (public.profils_de(u.access_profile_id, u.profils_complementaires))
    where lower(trim(u.email)) = lower(trim(auth.jwt() ->> 'email'))
      and (
        coalesce(u.can_superuser, false) or coalesce(p.can_superuser, false)
        or coalesce(u.can_autorisation, false) or coalesce(p.can_autorisation, false)
        or coalesce(u.can_appro, false) or coalesce(p.can_appro, false)
      )
  );
$$;
grant execute on function public.transport_peut_organiser() to authenticated;

-- -------------------------------------------------------- Paramètres -----
create table if not exists public.transport_parametres (
  cle text primary key,
  valeur numeric not null,
  libelle text not null,
  unite text,
  ordre integer default 0,
  updated_at timestamptz default now(),
  updated_by text
);

insert into public.transport_parametres (cle, valeur, libelle, unite, ordre) values
  ('km_max',                 500,  'Distance maximale d''une tournée (aller-retour dépôt)', 'km', 10),
  ('duree_route_max_min',    345,  'Temps de route maximal d''une tournée (5h45)', 'min', 20),
  ('temps_arret_min',        20,   'Temps de déchargement par client (affiché, hors limite de route)', 'min', 30),
  ('plancher_longueur_m',    7.2,  'Porteur hayon : longueur utile du plancher', 'm', 40),
  ('plancher_largeur_m',     2.45, 'Porteur hayon : largeur utile du plancher', 'm', 50),
  ('charge_utile_kg',        9000, 'Porteur hayon : charge utile', 'kg', 60),
  ('volume_utile_m3',        40,   'Porteur hayon : volume utile', 'm³', 70),
  ('palette_volume_m3',      1.2,  'Volume moyen chargé par palette 120×80 (estimation si pas de dimensionnement)', 'm³', 80),
  ('palette_kg_max',         600,  'Poids moyen max par palette (estimation si pas de dimensionnement)', 'kg', 90),
  ('vitesse_moyenne_kmh',    80,   'Vitesse moyenne (estimation hors Google Maps)', 'km/h', 100),
  ('coef_detour',            1.25,  'Coefficient route / vol d''oiseau (estimation hors Google Maps)', '×', 110),
  ('coef_temps_poids_lourd', 1.15, 'Majoration du temps Google (profil voiture) pour un porteur', '×', 115),
  ('cout_tournee_km',        1.15, 'Coût porteur au km (pénalité d''un client dans la tournée)', '€/km', 120),
  ('cout_tournee_fixe',      350,  'Coût fixe journée porteur (réparti au métrage)', '€', 130),
  ('affretement_fixe',       60,   'Affrètement : forfait par expédition', '€', 140),
  ('affretement_km',         0.9,  'Affrètement : prix au km (distance dépôt → client)', '€/km', 150),
  ('affretement_palette',    35,   'Affrètement : prix par palette', '€', 160),
  ('nb_porteurs_max',        1,    'Nombre de porteurs max par tag et date avant affrètement', 'nb', 170),
  ('jours_historique',       60,   'Période par défaut (création des BL) en jours', 'j', 180)
on conflict (cle) do nothing;

-- ------------------------------------------------------------ Statuts ----
create table if not exists public.transport_bl_statuts (
  status_fk integer primary key,
  libelle text not null,
  a_organiser boolean not null default true,
  couleur text
);
insert into public.transport_bl_statuts (status_fk, libelle, a_organiser, couleur)
values (13, 'Livré', false, '#7FB24A')
on conflict (status_fk) do nothing;

-- ------------------------------------------------------- Transporteurs ---
create table if not exists public.transport_transporteurs (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  nom text not null,
  blg_partner_id integer,
  email text,
  telephone text,
  contact text,
  actif boolean not null default true,
  code_acces_genere_le timestamptz,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

-- Empreinte du code d'accès : table sans aucune policy (lue uniquement par
-- les fonctions SECURITY DEFINER).
create table if not exists public.transport_transporteur_acces (
  transporteur_id uuid primary key references public.transport_transporteurs(id) on delete cascade,
  code_hash text not null unique,
  created_at timestamptz default now()
);

create table if not exists public.transport_portail_journal (
  id bigserial primary key,
  at timestamptz default now(),
  transporteur_id uuid,
  action text,
  detail jsonb
);

-- ------------------------------------------------------------ Tournées ---
create table if not exists public.transport_tournees (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  type text not null default 'tournee' check (type in ('tournee', 'affretement')),
  depot_code text not null default 'DPFMS',
  date_livraison date not null,
  tag text,
  transporteur_id uuid references public.transport_transporteurs(id),
  statut text not null default 'validee'
    check (statut in ('validee', 'envoyee', 'acceptee', 'refusee', 'rdv_complets', 'realisee', 'annulee')),
  km numeric,
  duree_route_min numeric,
  metrage numeric,
  poids_kg numeric,
  volume_m3 numeric,
  palettes numeric,
  nb_arrets integer,
  cout_estime numeric,
  calcul_source text,            -- google | estimation
  polyline text,
  commentaire text,
  commentaire_transporteur text,
  created_by text,
  created_at timestamptz default now(),
  envoyee_le timestamptz,
  reponse_transporteur_le timestamptz,
  annulee_le timestamptz,
  motif_annulation text,
  updated_at timestamptz default now()
);
create index if not exists idx_transport_tournees_date on public.transport_tournees (date_livraison);
create index if not exists idx_transport_tournees_transporteur on public.transport_tournees (transporteur_id, statut);

create table if not exists public.transport_tournee_arrets (
  id uuid primary key default gen_random_uuid(),
  tournee_id uuid not null references public.transport_tournees(id) on delete cascade,
  ordre integer not null,
  movement_id integer not null,
  bl_reference text,
  cdc_references text,
  numero_client text,
  client_nom text,
  adresse text,
  code_postal text,
  ville text,
  adresse_differente boolean,
  lat double precision,
  lng double precision,
  poids_kg numeric,
  volume_m3 numeric,
  metrage numeric,
  palettes numeric,
  nb_lignes integer,
  consigne_livraison text,
  dimensionnement text,
  contact_nom text,
  contact_tel text,
  date_demandee date,
  km_depuis_prec numeric,
  min_depuis_prec numeric,
  rdv_date date,
  rdv_heure_debut time,
  rdv_heure_fin time,
  rdv_commentaire text,
  rdv_saisi_par text,
  rdv_saisi_le timestamptz,
  created_at timestamptz default now()
);
create index if not exists idx_transport_arrets_tournee on public.transport_tournee_arrets (tournee_id, ordre);
create index if not exists idx_transport_arrets_movement on public.transport_tournee_arrets (movement_id);

-- ------------------------------------------------------- Géocodage -------
create table if not exists public.transport_geocodes (
  cle text primary key,
  adresse text,
  lat double precision,
  lng double precision,
  formatted text,
  statut text,
  updated_at timestamptz default now()
);

-- -------------------------------------------------------------- RLS ------
alter table public.transport_parametres enable row level security;
alter table public.transport_bl_statuts enable row level security;
alter table public.transport_transporteurs enable row level security;
alter table public.transport_transporteur_acces enable row level security;
alter table public.transport_portail_journal enable row level security;
alter table public.transport_tournees enable row level security;
alter table public.transport_tournee_arrets enable row level security;
alter table public.transport_geocodes enable row level security;

drop policy if exists transport_parametres_select on public.transport_parametres;
create policy transport_parametres_select on public.transport_parametres for select to authenticated using (true);
drop policy if exists transport_parametres_write on public.transport_parametres;
create policy transport_parametres_write on public.transport_parametres for all to authenticated
  using (public.transport_peut_organiser()) with check (public.transport_peut_organiser());

drop policy if exists transport_bl_statuts_select on public.transport_bl_statuts;
create policy transport_bl_statuts_select on public.transport_bl_statuts for select to authenticated using (true);
drop policy if exists transport_bl_statuts_write on public.transport_bl_statuts;
create policy transport_bl_statuts_write on public.transport_bl_statuts for all to authenticated
  using (public.transport_peut_organiser()) with check (public.transport_peut_organiser());

drop policy if exists transport_transporteurs_all on public.transport_transporteurs;
create policy transport_transporteurs_all on public.transport_transporteurs for all to authenticated
  using (public.transport_peut_organiser()) with check (public.transport_peut_organiser());

drop policy if exists transport_tournees_select on public.transport_tournees;
create policy transport_tournees_select on public.transport_tournees for select to authenticated
  using (public.transport_peut_organiser());
drop policy if exists transport_arrets_select on public.transport_tournee_arrets;
create policy transport_arrets_select on public.transport_tournee_arrets for select to authenticated
  using (public.transport_peut_organiser());

drop policy if exists transport_geocodes_select on public.transport_geocodes;
create policy transport_geocodes_select on public.transport_geocodes for select to authenticated using (true);

grant select on public.transport_parametres, public.transport_bl_statuts, public.transport_geocodes to authenticated;
grant insert, update, delete on public.transport_parametres, public.transport_bl_statuts to authenticated;
grant select, insert, update on public.transport_transporteurs to authenticated;
grant select on public.transport_tournees, public.transport_tournee_arrets to authenticated;
revoke all on public.transport_transporteur_acces, public.transport_portail_journal from anon, authenticated;

-- ------------------------------------------------- Liste des BL ----------
create or replace function public.get_transport_bl(
  p_depot text default 'DPFMS',
  p_date_from date default null,
  p_date_to date default null,
  p_inclure_livres boolean default false
)
returns jsonb
language plpgsql stable security definer
set search_path to 'public', 'blg', 'extensions'
set row_security to 'off'
set statement_timeout to '60s'
as $fn$
declare
  v_wh integer;
  v_partner integer;
  v_from timestamptz;
  v_to timestamptz;
  v_res jsonb;
begin
  if not public.transport_peut_organiser() then
    raise exception 'Accès réservé à l''organisation du transport';
  end if;

  select id into v_wh from blg.article_warehouse where upper(code) = upper(coalesce(p_depot, 'DPFMS')) limit 1;
  select id into v_partner from blg.partner_base_partner where upper(reference) = upper(coalesce(p_depot, 'DPFMS')) and type = 'company' limit 1;
  if v_wh is null and v_partner is null then
    raise exception 'Dépôt % inconnu dans BLG', p_depot;
  end if;

  v_from := coalesce(p_date_from, current_date - 60)::timestamp at time zone 'Europe/Paris';
  v_to := (coalesce(p_date_to, current_date) + 1)::timestamp at time zone 'Europe/Paris';

  execute $q$
    with bl as (
      select m.*
      from blg.movement_movement m
      where m.type = 'deliveryOrder'
        and m.created_at >= $1 and m.created_at < $2
        and (
          m.picking_fk = $3
          or exists (select 1 from blg.movement_movement_line l
                     where l.movement_fk = m.id and l.source_warehouse_fk = $4)
        )
    ),
    st as (
      select b.id, coalesce(s.libelle, 'Statut ' || b.status_fk) statut_libelle,
             coalesce(s.a_organiser, true) a_organiser, s.couleur
      from bl b left join public.transport_bl_statuts s on s.status_fk = b.status_fk
    ),
    filt as (
      select b.* from bl b join st on st.id = b.id
      where $5 or st.a_organiser
    ),
    lig as (
      select l.movement_fk,
             count(*) nb_lignes,
             sum(l.quantity * coalesce(ap.weight, 0)) poids,
             -- Dimensions BLG en mètres ; une cote > 3 m est une saisie en dm (ex. RAC-DJ50WHAE 9,24 × 6,5 × 4) → ÷ 10, > 30 en cm → ÷ 100
             sum(l.quantity
                 * (case when coalesce(ap.length, 0) > 30 then ap.length / 100 when coalesce(ap.length, 0) > 3 then ap.length / 10 else coalesce(ap.length, 0) end)
                 * (case when coalesce(ap.width, 0) > 30 then ap.width / 100 when coalesce(ap.width, 0) > 3 then ap.width / 10 else coalesce(ap.width, 0) end)
                 * (case when coalesce(ap.height, 0) > 30 then ap.height / 100 when coalesce(ap.height, 0) > 3 then ap.height / 10 else coalesce(ap.height, 0) end)) volume,
             string_agg(distinct ap.reference, ', ') filter (where greatest(ap.length, ap.width, ap.height) > 3) refs_dim_corrigees,
             sum(l.quantity) filter (where coalesce(ap.weight, 0) > 0.01) qte,
             min(ql.delivery_date_required) date_ligne_requise,
             min(ql.picking_date_required) date_ligne_enlevement,
             array_agg(distinct q.id) filter (where q.id is not null) quote_ids,
             string_agg(distinct q.reference, ', ') cdc_refs,
             min(q.delivery_date_required) date_cdc_requise,
             max(q.delivery_contact_fk) cdc_contact_fk,
             string_agg(distinct nullif(trim(q.internal_comment), ''), ' / ') cdc_commentaire,
             max(q.emitter_fk) cdc_emitter_fk
      from blg.movement_movement_line l
      join filt f on f.id = l.movement_fk
      left join blg.article_part ap on ap.id = l.article_fk
      left join blg.sale_quote_line ql on ql.id = l.line_fk
      left join blg.sale_quote q on q.id = ql.quote_fk
      group by l.movement_fk
    ),
    tags as (
      select x.movement_fk,
             array_agg(distinct x.tag order by x.tag) tags
      from (
        select mt.movement_fk, coalesce(case when t.title ~ '^\s*\{' then t.title::jsonb ->> 'fr_FR' end, t.title, t.name) tag
        from blg.movement_movement_tag mt
        join filt f on f.id = mt.movement_fk
        join blg.core_tag t on t.id = mt.tag_fk
        union
        select lg.movement_fk, coalesce(case when t.title ~ '^\s*\{' then t.title::jsonb ->> 'fr_FR' end, t.title, t.name)
        from lig lg
        join blg.sale_quote_tag st on st.quote_fk = any (lg.quote_ids)
        join blg.core_tag t on t.id = st.tag_fk
      ) x
      group by x.movement_fk
    ),
    org as (
      select distinct on (a.movement_id) a.movement_id, t.code, t.id tournee_id, t.statut, t.type,
             t.date_livraison, a.rdv_date, a.rdv_heure_debut, a.rdv_heure_fin
      from public.transport_tournee_arrets a
      join public.transport_tournees t on t.id = a.tournee_id and t.statut <> 'annulee'
      where a.movement_id in (select id from filt)
      order by a.movement_id, t.created_at desc
    )
    select coalesce(jsonb_agg(r order by r.date_cible nulls last, r.bl_reference), '[]'::jsonb)
    from (
      select
        f.id movement_id,
        f.reference bl_reference,
        f.status_fk,
        st.statut_libelle,
        st.a_organiser,
        st.couleur statut_couleur,
        f.created_at,
        f.delivery_date_expected date_livraison_prevue_bl,
        f.forced_date::date date_forcee,
        lg.date_ligne_requise,
        lg.date_cdc_requise,
        f.transport_date date_transport_planifiee,
        f.transport_half_day demi_journee,
        coalesce(f.picking_date, lg.date_ligne_enlevement)::date date_enlevement,
        coalesce(f.transport_date, f.delivery_date_expected, f.forced_date::date,
                 lg.date_ligne_requise::date, lg.date_cdc_requise::date) date_cible,
        coalesce(tr.company_name, nullif(trim(concat_ws(' ', tr.first_name, tr.last_name)), '')) transporteur_blg,
        cli.reference numero_client,
        coalesce(cli.company_name, nullif(trim(concat_ws(' ', cli.first_name, cli.last_name)), '')) client_nom,
        coalesce(liv.company_name, cli.company_name) livraison_nom,
        coalesce(nullif(trim(f.override_delivery_address), ''), liv.address ->> 'formatted', cli.address ->> 'formatted') adresse,
        coalesce(liv.address ->> 'route', cli.address ->> 'route') adresse_rue,
        coalesce(liv.address ->> 'zipCode', cli.address ->> 'zipCode') code_postal,
        coalesce(liv.address ->> 'locality', cli.address ->> 'locality') ville,
        coalesce(f.override_delivery_address_latitude,
                 nullif(liv.address -> 'position' ->> 'latitude', '')::double precision,
                 nullif(liv.address -> 'position' ->> 'lat', '')::double precision) lat,
        coalesce(f.override_delivery_address_longitude,
                 nullif(liv.address -> 'position' ->> 'longitude', '')::double precision,
                 nullif(liv.address -> 'position' ->> 'lng', '')::double precision) lng,
        (nullif(trim(f.override_delivery_address), '') is not null
          or (f.delivery_fk is not null and f.delivery_fk <> f.partner_fk
              and coalesce(case when liv.custom_fields ~ '^\s*\{' then liv.custom_fields::jsonb ->> 'mainDelivery' end, 'non') <> 'oui')) adresse_differente,
        round(coalesce(lg.poids, 0)::numeric, 2) poids_kg,
        round(coalesce(lg.volume, 0)::numeric, 4) volume_m3,
        coalesce(lg.nb_lignes, 0) nb_lignes,
        lg.refs_dim_corrigees,
        coalesce(lg.qte, 0) nb_colis,
        lg.cdc_refs,
        coalesce(tg.tags, '{}') tags,
        coalesce(rt.agence_rattachement, rc.agence) agence,
        rt.representant,
        nullif(trim(concat_ws(' ', ct.first_name, ct.last_name)), '') contact_nom,
        coalesce(
          (select string_agg(p ->> 'value', ' / ') from jsonb_array_elements(case when ct.phone ~ '^\s*\[' then ct.phone::jsonb else '[]'::jsonb end) p),
          (select string_agg(p ->> 'value', ' / ') from jsonb_array_elements(case when liv.phone ~ '^\s*\[' then liv.phone::jsonb else '[]'::jsonb end) p),
          (select string_agg(p ->> 'value', ' / ') from jsonb_array_elements(case when cli.phone ~ '^\s*\[' then cli.phone::jsonb else '[]'::jsonb end) p)
        ) contact_tel,
        coalesce(nullif(trim(f.internal_comment), ''), lg.cdc_commentaire) commentaire_interne,
        nullif(trim(f.comment), '') commentaire_public,
        em.company_name emetteur,
        o.code tournee_code,
        o.tournee_id,
        o.statut tournee_statut,
        o.type tournee_type,
        o.date_livraison tournee_date,
        o.rdv_date,
        o.rdv_heure_debut,
        o.rdv_heure_fin
      from filt f
      join st on st.id = f.id
      left join lig lg on lg.movement_fk = f.id
      left join tags tg on tg.movement_fk = f.id
      left join org o on o.movement_id = f.id
      left join blg.partner_base_partner cli on cli.id = f.partner_fk
      left join blg.partner_base_partner liv on liv.id = f.delivery_fk
      left join blg.partner_base_partner tr on tr.id = coalesce(f.transport_carrier_fk, f.carrier_fk)
      left join blg.partner_base_partner ct on ct.id = coalesce(f.delivery_contact_fk, lg.cdc_contact_fk)
      left join blg.partner_base_partner em on em.id = coalesce(lg.cdc_emitter_fk, f.emitter_fk)
      left join public.ref_tiers rt on upper(rt.numero) = upper(cli.reference)
      left join lateral (
        select c.agence from public.ref_collaborateurs c
        where upper(c.nom_prenom) = upper(rt.representant) or upper(concat_ws(' ', c.nom, c.prenom)) = upper(rt.representant)
        limit 1
      ) rc on true
    ) r
  $q$
  into v_res
  using v_from, v_to, v_partner, v_wh, coalesce(p_inclure_livres, false);

  return jsonb_build_object(
    'depot', p_depot,
    'warehouse_id', v_wh,
    'depot_libelle', (select coalesce(company_name, reference) from blg.partner_base_partner where id = v_partner),
    'depot_adresse', (select address ->> 'formatted' from blg.partner_base_partner where id = v_partner),
    'partner_id', v_partner,
    'date_from', coalesce(p_date_from, current_date - 60),
    'date_to', coalesce(p_date_to, current_date),
    'synchro_blg', (select max(updated_at) from blg.sync_state where mysql_table = 'movement_movement'),
    'tags_bl_synchronises', exists (select 1 from blg.movement_movement_tag limit 1),
    'rows', coalesce(v_res, '[]'::jsonb)
  );
end;
$fn$;
grant execute on function public.get_transport_bl(text, date, date, boolean) to authenticated;

-- Dépôts proposés dans le filtre
create or replace function public.get_transport_depots()
returns table (code text, titre text)
language sql stable security definer
set search_path to 'public', 'blg'
as $$
  select w.code, w.title from blg.article_warehouse w
  where coalesce(w.active, true) and w.code is not null
  order by (w.code = 'DPFMS') desc, w.title;
$$;
grant execute on function public.get_transport_depots() to authenticated;

-- ------------------------------------------------ Validation tournée -----
create or replace function public.transport_code_tournee(p_type text, p_date date, p_tag text)
returns text
language plpgsql volatile security definer
set search_path to 'public'
as $$
declare
  v_prefix text;
  v_tag text;
  v_n integer;
begin
  v_tag := upper(regexp_replace(coalesce(nullif(p_tag, ''), 'GEN'), '[^A-Za-z0-9]', '', 'g'));
  v_tag := left(coalesce(nullif(v_tag, ''), 'GEN'), 6);
  v_prefix := case when p_type = 'affretement' then 'AF' else 'T' end || to_char(p_date, 'YYMMDD') || '-' || v_tag || '-';
  select coalesce(max(nullif(regexp_replace(code, '^.*-', ''), '')::integer), 0) + 1 into v_n
  from public.transport_tournees where code like v_prefix || '%' and regexp_replace(code, '^.*-', '') ~ '^\d+$';
  return v_prefix || lpad(v_n::text, 2, '0');
end;
$$;

create or replace function public.transport_valider_tournee(p jsonb)
returns jsonb
language plpgsql volatile security definer
set search_path to 'public'
as $$
declare
  v_id uuid;
  v_code text;
  v_type text := coalesce(p ->> 'type', 'tournee');
  v_date date := (p ->> 'date_livraison')::date;
  v_deja text;
  a jsonb;
  i integer := 0;
begin
  if not public.transport_peut_organiser() then
    raise exception 'Accès réservé à l''organisation du transport';
  end if;
  if v_date is null then raise exception 'Date de livraison obligatoire'; end if;
  if jsonb_array_length(coalesce(p -> 'arrets', '[]'::jsonb)) = 0 then raise exception 'Aucun BL dans la tournée'; end if;

  select string_agg(distinct a2.bl_reference || ' (' || t.code || ')', ', ') into v_deja
  from public.transport_tournee_arrets a2
  join public.transport_tournees t on t.id = a2.tournee_id and t.statut <> 'annulee'
  where a2.movement_id in (select (x ->> 'movement_id')::integer from jsonb_array_elements(p -> 'arrets') x);
  if v_deja is not null then
    raise exception 'BL déjà organisés : %', v_deja;
  end if;

  v_code := public.transport_code_tournee(v_type, v_date, p ->> 'tag');

  insert into public.transport_tournees (
    code, type, depot_code, date_livraison, tag, transporteur_id, statut, km, duree_route_min, metrage,
    poids_kg, volume_m3, palettes, nb_arrets, cout_estime, calcul_source, polyline, commentaire, created_by)
  values (
    v_code, v_type, coalesce(p ->> 'depot_code', 'DPFMS'), v_date, nullif(p ->> 'tag', ''),
    nullif(p ->> 'transporteur_id', '')::uuid, 'validee',
    nullif(p ->> 'km', '')::numeric, nullif(p ->> 'duree_route_min', '')::numeric, nullif(p ->> 'metrage', '')::numeric,
    nullif(p ->> 'poids_kg', '')::numeric, nullif(p ->> 'volume_m3', '')::numeric, nullif(p ->> 'palettes', '')::numeric,
    jsonb_array_length(p -> 'arrets'), nullif(p ->> 'cout_estime', '')::numeric, p ->> 'calcul_source',
    p ->> 'polyline', nullif(p ->> 'commentaire', ''), auth.jwt() ->> 'email')
  returning id into v_id;

  for a in select * from jsonb_array_elements(p -> 'arrets') loop
    i := i + 1;
    insert into public.transport_tournee_arrets (
      tournee_id, ordre, movement_id, bl_reference, cdc_references, numero_client, client_nom, adresse, code_postal, ville,
      adresse_differente, lat, lng, poids_kg, volume_m3, metrage, palettes, nb_lignes, consigne_livraison, dimensionnement,
      contact_nom, contact_tel, date_demandee, km_depuis_prec, min_depuis_prec)
    values (
      v_id, coalesce((a ->> 'ordre')::integer, i), (a ->> 'movement_id')::integer, a ->> 'bl_reference', a ->> 'cdc_references',
      a ->> 'numero_client', a ->> 'client_nom', a ->> 'adresse', a ->> 'code_postal', a ->> 'ville',
      (a ->> 'adresse_differente')::boolean, nullif(a ->> 'lat', '')::double precision, nullif(a ->> 'lng', '')::double precision,
      nullif(a ->> 'poids_kg', '')::numeric, nullif(a ->> 'volume_m3', '')::numeric, nullif(a ->> 'metrage', '')::numeric,
      nullif(a ->> 'palettes', '')::numeric, nullif(a ->> 'nb_lignes', '')::integer, a ->> 'consigne_livraison', a ->> 'dimensionnement',
      a ->> 'contact_nom', a ->> 'contact_tel', nullif(a ->> 'date_demandee', '')::date,
      nullif(a ->> 'km_depuis_prec', '')::numeric, nullif(a ->> 'min_depuis_prec', '')::numeric);
  end loop;

  return jsonb_build_object('id', v_id, 'code', v_code);
end;
$$;
grant execute on function public.transport_valider_tournee(jsonb) to authenticated;

create or replace function public.transport_maj_tournee(p_id uuid, p jsonb)
returns void
language plpgsql volatile security definer
set search_path to 'public'
as $$
begin
  if not public.transport_peut_organiser() then
    raise exception 'Accès réservé à l''organisation du transport';
  end if;
  update public.transport_tournees t set
    statut = coalesce(p ->> 'statut', t.statut),
    transporteur_id = case when p ? 'transporteur_id' then nullif(p ->> 'transporteur_id', '')::uuid else t.transporteur_id end,
    commentaire = case when p ? 'commentaire' then nullif(p ->> 'commentaire', '') else t.commentaire end,
    envoyee_le = case when p ->> 'statut' = 'envoyee' then now() else t.envoyee_le end,
    annulee_le = case when p ->> 'statut' = 'annulee' then now() else t.annulee_le end,
    motif_annulation = case when p ->> 'statut' = 'annulee' then nullif(p ->> 'motif', '') else t.motif_annulation end,
    updated_at = now()
  where t.id = p_id;
end;
$$;
grant execute on function public.transport_maj_tournee(uuid, jsonb) to authenticated;

-- RDV saisi en interne (même règle que le portail)
create or replace function public.transport_saisir_rdv(p_arret_id uuid, p_date date, p_debut time, p_fin time, p_commentaire text)
returns void
language plpgsql volatile security definer
set search_path to 'public'
as $$
declare v_tournee uuid;
begin
  if not public.transport_peut_organiser() then
    raise exception 'Accès réservé à l''organisation du transport';
  end if;
  update public.transport_tournee_arrets set
    rdv_date = p_date, rdv_heure_debut = p_debut, rdv_heure_fin = p_fin, rdv_commentaire = nullif(p_commentaire, ''),
    rdv_saisi_par = auth.jwt() ->> 'email', rdv_saisi_le = now()
  where id = p_arret_id
  returning tournee_id into v_tournee;
  perform public.transport_statut_rdv(v_tournee);
end;
$$;

create or replace function public.transport_statut_rdv(p_tournee uuid)
returns void
language plpgsql volatile security definer
set search_path to 'public'
as $$
begin
  update public.transport_tournees t set
    statut = case
      when not exists (select 1 from public.transport_tournee_arrets a where a.tournee_id = t.id and a.rdv_date is null)
        then 'rdv_complets'
      when t.statut = 'rdv_complets' then 'acceptee'
      else t.statut end,
    updated_at = now()
  where t.id = p_tournee and t.statut in ('validee', 'envoyee', 'acceptee', 'rdv_complets');
end;
$$;
grant execute on function public.transport_saisir_rdv(uuid, date, time, time, text) to authenticated;

-- ------------------------------------------------- Codes transporteur ----
create or replace function public.transport_generer_code_acces(p_transporteur uuid)
returns text
language plpgsql volatile security definer
set search_path to 'public', 'extensions'
as $$
declare
  v_alpha text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_bytes bytea := extensions.gen_random_bytes(12);
  v_code text := '';
  i integer;
begin
  if not public.transport_peut_organiser() then
    raise exception 'Accès réservé à l''organisation du transport';
  end if;
  for i in 0..11 loop
    v_code := v_code || substr(v_alpha, (get_byte(v_bytes, i) % 32) + 1, 1);
    if i in (3, 7) then v_code := v_code || '-'; end if;
  end loop;
  insert into public.transport_transporteur_acces (transporteur_id, code_hash)
  values (p_transporteur, encode(extensions.digest(v_code, 'sha256'), 'hex'))
  on conflict (transporteur_id) do update set code_hash = excluded.code_hash, created_at = now();
  update public.transport_transporteurs set code_acces_genere_le = now(), updated_at = now() where id = p_transporteur;
  return v_code;
end;
$$;
grant execute on function public.transport_generer_code_acces(uuid) to authenticated;

-- --------------------------------------------------- Portail (anon) ------
create or replace function public.transport_portail_identifier(p_code text)
returns uuid
language sql stable security definer
set search_path to 'public', 'extensions'
as $$
  select a.transporteur_id
  from public.transport_transporteur_acces a
  join public.transport_transporteurs t on t.id = a.transporteur_id and t.actif
  where a.code_hash = encode(extensions.digest(upper(regexp_replace(coalesce(p_code, ''), '\s', '', 'g')), 'sha256'), 'hex');
$$;
revoke all on function public.transport_portail_identifier(text) from public, anon, authenticated;

create or replace function public.transport_portail_tournees(p_code text)
returns jsonb
language plpgsql volatile security definer
set search_path to 'public'
as $$
declare
  v_tr uuid := public.transport_portail_identifier(p_code);
begin
  if v_tr is null then
    perform pg_sleep(1);
    return jsonb_build_object('ok', false, 'erreur', 'Code d''accès inconnu ou désactivé.');
  end if;
  insert into public.transport_portail_journal (transporteur_id, action) values (v_tr, 'consultation');
  return jsonb_build_object(
    'ok', true,
    'transporteur', (select jsonb_build_object('nom', nom, 'code', code) from public.transport_transporteurs where id = v_tr),
    'tournees', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', t.id, 'code', t.code, 'type', t.type, 'date_livraison', t.date_livraison, 'statut', t.statut,
        'km', t.km, 'duree_route_min', t.duree_route_min, 'metrage', t.metrage, 'poids_kg', t.poids_kg,
        'volume_m3', t.volume_m3, 'palettes', t.palettes, 'nb_arrets', t.nb_arrets, 'commentaire', t.commentaire,
        'commentaire_transporteur', t.commentaire_transporteur,
        'arrets', (
          select jsonb_agg(jsonb_build_object(
            'id', a.id, 'ordre', a.ordre, 'bl_reference', a.bl_reference, 'client_nom', a.client_nom,
            'adresse', a.adresse, 'code_postal', a.code_postal, 'ville', a.ville, 'poids_kg', a.poids_kg,
            'volume_m3', a.volume_m3, 'palettes', a.palettes, 'metrage', a.metrage,
            'consigne_livraison', a.consigne_livraison, 'dimensionnement', a.dimensionnement,
            'contact_nom', a.contact_nom, 'contact_tel', a.contact_tel, 'date_demandee', a.date_demandee,
            'rdv_date', a.rdv_date, 'rdv_heure_debut', a.rdv_heure_debut, 'rdv_heure_fin', a.rdv_heure_fin,
            'rdv_commentaire', a.rdv_commentaire) order by a.ordre)
          from public.transport_tournee_arrets a where a.tournee_id = t.id)
      ) order by t.date_livraison, t.code)
      from public.transport_tournees t
      where t.transporteur_id = v_tr
        and t.statut in ('validee', 'envoyee', 'acceptee', 'rdv_complets')
        and t.date_livraison >= current_date - 7
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function public.transport_portail_saisir_rdv(
  p_code text, p_arret_id uuid, p_date date, p_debut time, p_fin time, p_commentaire text)
returns jsonb
language plpgsql volatile security definer
set search_path to 'public'
as $$
declare
  v_tr uuid := public.transport_portail_identifier(p_code);
  v_tournee uuid;
begin
  if v_tr is null then
    perform pg_sleep(1);
    return jsonb_build_object('ok', false, 'erreur', 'Code d''accès inconnu ou désactivé.');
  end if;
  update public.transport_tournee_arrets a set
    rdv_date = p_date, rdv_heure_debut = p_debut, rdv_heure_fin = p_fin,
    rdv_commentaire = nullif(left(p_commentaire, 500), ''),
    rdv_saisi_par = 'transporteur', rdv_saisi_le = now()
  from public.transport_tournees t
  where a.id = p_arret_id and t.id = a.tournee_id and t.transporteur_id = v_tr
    and t.statut in ('validee', 'envoyee', 'acceptee', 'rdv_complets')
  returning a.tournee_id into v_tournee;
  if v_tournee is null then
    return jsonb_build_object('ok', false, 'erreur', 'Arrêt introuvable pour ce transporteur.');
  end if;
  update public.transport_tournees set statut = 'acceptee', reponse_transporteur_le = coalesce(reponse_transporteur_le, now())
  where id = v_tournee and statut in ('validee', 'envoyee');
  perform public.transport_statut_rdv(v_tournee);
  insert into public.transport_portail_journal (transporteur_id, action, detail)
  values (v_tr, 'rdv', jsonb_build_object('arret', p_arret_id, 'date', p_date, 'debut', p_debut, 'fin', p_fin));
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.transport_portail_repondre(p_code text, p_tournee_id uuid, p_accepte boolean, p_commentaire text)
returns jsonb
language plpgsql volatile security definer
set search_path to 'public'
as $$
declare v_tr uuid := public.transport_portail_identifier(p_code);
begin
  if v_tr is null then
    perform pg_sleep(1);
    return jsonb_build_object('ok', false, 'erreur', 'Code d''accès inconnu ou désactivé.');
  end if;
  update public.transport_tournees set
    statut = case when p_accepte then (case when statut = 'rdv_complets' then statut else 'acceptee' end) else 'refusee' end,
    commentaire_transporteur = nullif(left(p_commentaire, 1000), ''),
    reponse_transporteur_le = now(), updated_at = now()
  where id = p_tournee_id and transporteur_id = v_tr and statut in ('validee', 'envoyee', 'acceptee', 'rdv_complets');
  if not found then
    return jsonb_build_object('ok', false, 'erreur', 'Tournée introuvable pour ce transporteur.');
  end if;
  insert into public.transport_portail_journal (transporteur_id, action, detail)
  values (v_tr, case when p_accepte then 'acceptation' else 'refus' end, jsonb_build_object('tournee', p_tournee_id));
  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.transport_portail_tournees(text) from public;
revoke all on function public.transport_portail_saisir_rdv(text, uuid, date, time, time, text) from public;
revoke all on function public.transport_portail_repondre(text, uuid, boolean, text) from public;
grant execute on function public.transport_portail_tournees(text) to anon, authenticated;
grant execute on function public.transport_portail_saisir_rdv(text, uuid, date, time, time, text) to anon, authenticated;
grant execute on function public.transport_portail_repondre(text, uuid, boolean, text) to anon, authenticated;
revoke all on function public.transport_statut_rdv(uuid) from public, anon, authenticated;
revoke all on function public.transport_code_tournee(text, date, text) from public, anon, authenticated;
