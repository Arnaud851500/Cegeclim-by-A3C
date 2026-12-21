-- ============================================================================
-- 20261221_transport_tags_departs.sql — Organisation du transport :
--   1. tags transport saisis dans le compagnon quand BLG n'en donne pas
--      (GTA, GTB, GEZE) : ils remplacent les tags BLG pour le transport ;
--   2. point de départ des tournées par tag : GEZE au départ de FMS,
--      GTA au départ d'Angoulême, GTB au départ de Saint-Loubès (relais
--      approvisionnés depuis FMS en semi complet) ;
--   3. coût de l'approche en semi (FMS → relais), réparti au mètre de plancher,
--      pour comparer « intégrer le client au départ du relais » et
--      « l'affréter en direct depuis FMS » ;
--   4. départ mémorisé sur la tournée validée (PDF, Excel, portail).
-- ============================================================================

-- 1. Tags transport saisis à la main ---------------------------------------
create table if not exists public.transport_bl_tags_manuels (
  movement_id integer primary key,
  tag text not null,
  maj_par text default (auth.jwt() ->> 'email'),
  maj_le timestamptz default now()
);
alter table public.transport_bl_tags_manuels enable row level security;
drop policy if exists transport_bl_tags_manuels_all on public.transport_bl_tags_manuels;
create policy transport_bl_tags_manuels_all on public.transport_bl_tags_manuels
  for all to authenticated using (public.transport_peut_organiser()) with check (public.transport_peut_organiser());
revoke all on public.transport_bl_tags_manuels from anon;
grant select, insert, update, delete on public.transport_bl_tags_manuels to authenticated;

-- 2. Départ des tournées par tag ---------------------------------------------
create table if not exists public.transport_tag_departs (
  tag text primary key,
  libelle text not null,
  adresse text,                      -- vide : adresse du dépôt de départ des BL (FMS)
  relais boolean not null default false,  -- true : relais approvisionné depuis FMS en semi complet
  actif boolean not null default true,
  ordre integer default 0,
  updated_at timestamptz default now(),
  updated_by text
);
alter table public.transport_tag_departs enable row level security;
drop policy if exists transport_tag_departs_select on public.transport_tag_departs;
create policy transport_tag_departs_select on public.transport_tag_departs for select to authenticated using (true);
drop policy if exists transport_tag_departs_write on public.transport_tag_departs;
create policy transport_tag_departs_write on public.transport_tag_departs
  for all to authenticated using (public.transport_peut_organiser()) with check (public.transport_peut_organiser());
revoke all on public.transport_tag_departs from anon;
grant select, insert, update, delete on public.transport_tag_departs to authenticated;

insert into public.transport_tag_departs (tag, libelle, adresse, relais, ordre) values
  ('GEZE', 'FMS (départ direct)', null, false, 10),
  ('GTA',  'Angoulême — CEGECLIM', '67 Av. Maryse Bastié, 16340 L''Isle-d''Espagnac, France', true, 20),
  ('GTB',  'Saint-Loubès (adresse à préciser)', '33450 Saint-Loubès, France', true, 30)
on conflict (tag) do nothing;

-- 3. Coût de l'approche en semi complet --------------------------------------
insert into public.transport_parametres (cle, valeur, libelle, unite, ordre) values
  ('semi_cout_fixe',   150,  'Approche relais en semi complet : forfait par semi (FMS → Angoulême / Saint-Loubès)', '€', 190),
  ('semi_cout_km',     1.6,  'Approche relais en semi complet : prix au km (aller FMS → relais)', '€/km', 200),
  ('semi_longueur_m',  13.6, 'Semi : longueur utile du plancher (répartition du coût d''approche au mètre)', 'm', 210)
on conflict (cle) do nothing;

-- 4. Départ mémorisé sur la tournée ------------------------------------------
alter table public.transport_tournees add column if not exists depart_libelle text;
alter table public.transport_tournees add column if not exists depart_adresse text;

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
    poids_kg, volume_m3, palettes, nb_arrets, cout_estime, calcul_source, polyline, commentaire, created_by,
    depart_libelle, depart_adresse)
  values (
    v_code, v_type, coalesce(p ->> 'depot_code', 'DPFMS'), v_date, nullif(p ->> 'tag', ''),
    nullif(p ->> 'transporteur_id', '')::uuid, 'validee',
    nullif(p ->> 'km', '')::numeric, nullif(p ->> 'duree_route_min', '')::numeric, nullif(p ->> 'metrage', '')::numeric,
    nullif(p ->> 'poids_kg', '')::numeric, nullif(p ->> 'volume_m3', '')::numeric, nullif(p ->> 'palettes', '')::numeric,
    jsonb_array_length(p -> 'arrets'), nullif(p ->> 'cout_estime', '')::numeric, p ->> 'calcul_source',
    p ->> 'polyline', nullif(p ->> 'commentaire', ''), auth.jwt() ->> 'email',
    nullif(p ->> 'depart_libelle', ''), nullif(p ->> 'depart_adresse', ''))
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
