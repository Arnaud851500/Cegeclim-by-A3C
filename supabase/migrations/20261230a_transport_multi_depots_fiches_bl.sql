-- ============================================================================
-- 20261230a_transport_multi_depots_fiches_bl.sql — Organisation du transport :
--   1. get_transport_bl_depots : BL de plusieurs dépôts (aucun = tous), chaque BL
--      porte son dépôt d'enlèvement. Le transporteur est le champ « Transporteur »
--      du BL (carrier_fk) : transport_carrier_fk est un identifiant du planning
--      BLG, pas un tiers (il faisait afficher « blg Import »).
--      get_transport_bl reste en place le temps du déploiement de l'écran.
--   2. Arrêts d'enlèvement dans une tournée (chargement dans une agence) ;
--   3. fiches BL (une page par BL dans le PDF), écran et portail transporteur ;
--   4. « Livré » n'est plus un statut à organiser : la case « inclure les statuts
--      déjà livrés » reprend son sens.
-- ============================================================================

-- 1. BL multi-dépôts ----------------------------------------------------------
create or replace function public.get_transport_bl_depots(
  p_depots text[] default null, p_date_from date default null, p_date_to date default null, p_inclure_livres boolean default false)
returns jsonb
language plpgsql stable security definer
set search_path to 'public', 'blg', 'extensions'
set row_security to 'off'
set statement_timeout to '60s'
as $function$
declare
  v_from timestamptz := coalesce(p_date_from, current_date - 60)::timestamp at time zone 'Europe/Paris';
  v_to timestamptz := (coalesce(p_date_to, current_date) + 1)::timestamp at time zone 'Europe/Paris';
  v_res jsonb;
  v_depots jsonb;
begin
  if not public.transport_peut_organiser() then
    raise exception 'Accès réservé à l''organisation du transport';
  end if;

  with dep as (
    -- Un dépôt = la société propriétaire ; plusieurs dépôts BLG d'une même société sont réunis.
    select distinct on (w.owner_fk) w.owner_fk partner_id, w.code, w.type, coalesce(w.active, true) actif, coalesce(p.company_name, w.title) libelle, p.address
    from blg.article_warehouse w
    join blg.partner_base_partner p on p.id = w.owner_fk
    where w.code is not null
    order by w.owner_fk, (w.type = 'centralWarehouse') desc, coalesce(w.active, true) desc, w.id
  ),
  bl0 as (
    select m.*, coalesce(
      (select d.partner_id from dep d where d.partner_id = m.picking_fk),
      (select w.owner_fk from blg.article_warehouse w where w.id = m.source_warehouse_fk),
      (select min(w.owner_fk) from blg.movement_movement_line l join blg.article_warehouse w on w.id = l.source_warehouse_fk where l.movement_fk = m.id)
    ) depot_partner
    from blg.movement_movement m
    left join public.transport_bl_statuts s on s.status_fk = m.status_fk
    where m.type = 'deliveryOrder' and m.movement_type_fk = 101 -- sorties de stock : ni réceptions, ni corrections
      and m.created_at >= v_from and m.created_at < v_to
      and (coalesce(p_inclure_livres, false) or coalesce(s.a_organiser, true))
  ),
  filt as (
    select b.*, d.code depot_code, d.libelle depot_libelle
    from bl0 b left join dep d on d.partner_id = b.depot_partner
    where coalesce(cardinality(p_depots), 0) = 0 or d.code = any (p_depots)
  ),
  lig as (
    select l.movement_fk,
           count(*) nb_lignes,
           sum(l.quantity * coalesce(ap.weight, 0)) poids,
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
    select x.movement_fk, array_agg(distinct x.tag order by x.tag) tags
    from (
      select mt.movement_fk, coalesce(case when t.title ~ '^\s*\{' then t.title::jsonb ->> 'fr_FR' end, t.title, t.name) tag
      from blg.movement_movement_tag mt join filt f on f.id = mt.movement_fk join blg.core_tag t on t.id = mt.tag_fk
      union
      select lg.movement_fk, coalesce(case when t.title ~ '^\s*\{' then t.title::jsonb ->> 'fr_FR' end, t.title, t.name)
      from lig lg join blg.sale_quote_tag st on st.quote_fk = any (lg.quote_ids) join blg.core_tag t on t.id = st.tag_fk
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
  select
    (select jsonb_agg(jsonb_build_object(
        'id', d.partner_id, 'code', d.code, 'libelle', d.libelle, 'adresse', d.address ->> 'formatted',
        'code_postal', d.address ->> 'zipCode', 'ville', d.address ->> 'locality',
        'actif', d.actif and d.type = 'centralWarehouse')
        order by (d.code = 'DPFMS') desc, d.libelle) from dep d),
    (select coalesce(jsonb_agg(r order by r.date_cible nulls last, r.bl_reference), '[]'::jsonb)
     from (
      select
        f.id movement_id, f.reference bl_reference, f.status_fk, coalesce(s.libelle, 'Statut ' || f.status_fk) statut_libelle,
        coalesce(s.a_organiser, true) a_organiser, s.couleur statut_couleur,
        f.depot_code, f.depot_libelle,
        f.created_at, f.delivery_date_expected date_livraison_prevue_bl, f.forced_date::date date_forcee,
        lg.date_ligne_requise, lg.date_cdc_requise, f.transport_date date_transport_planifiee, f.transport_half_day demi_journee,
        coalesce(f.picking_date, lg.date_ligne_enlevement)::date date_enlevement,
        coalesce(f.transport_date, f.delivery_date_expected, f.forced_date::date, lg.date_ligne_requise::date, lg.date_cdc_requise::date) date_cible,
        coalesce(tr.company_name, nullif(trim(concat_ws(' ', tr.first_name, tr.last_name)), '')) transporteur_blg,
        cli.reference numero_client,
        coalesce(cli.company_name, nullif(trim(concat_ws(' ', cli.first_name, cli.last_name)), '')) client_nom,
        coalesce(liv.company_name, cli.company_name) livraison_nom,
        coalesce(nullif(trim(f.override_delivery_address), ''), liv.address ->> 'formatted', cli.address ->> 'formatted') adresse,
        coalesce(liv.address ->> 'route', cli.address ->> 'route') adresse_rue,
        coalesce(liv.address ->> 'zipCode', cli.address ->> 'zipCode') code_postal,
        coalesce(liv.address ->> 'locality', cli.address ->> 'locality') ville,
        coalesce(f.override_delivery_address_latitude, nullif(liv.address -> 'position' ->> 'latitude', '')::double precision, nullif(liv.address -> 'position' ->> 'lat', '')::double precision) lat,
        coalesce(f.override_delivery_address_longitude, nullif(liv.address -> 'position' ->> 'longitude', '')::double precision, nullif(liv.address -> 'position' ->> 'lng', '')::double precision) lng,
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
        o.code tournee_code, o.tournee_id, o.statut tournee_statut, o.type tournee_type, o.date_livraison tournee_date,
        o.rdv_date, o.rdv_heure_debut, o.rdv_heure_fin
      from filt f
      left join public.transport_bl_statuts s on s.status_fk = f.status_fk
      left join lig lg on lg.movement_fk = f.id
      left join tags tg on tg.movement_fk = f.id
      left join org o on o.movement_id = f.id
      left join blg.partner_base_partner cli on cli.id = f.partner_fk
      left join blg.partner_base_partner liv on liv.id = f.delivery_fk
      left join blg.partner_base_partner tr on tr.id = f.carrier_fk
      left join blg.partner_base_partner ct on ct.id = coalesce(f.delivery_contact_fk, lg.cdc_contact_fk)
      left join blg.partner_base_partner em on em.id = coalesce(lg.cdc_emitter_fk, f.emitter_fk)
      left join public.ref_tiers rt on upper(rt.numero) = upper(cli.reference)
      left join lateral (
        select c.agence from public.ref_collaborateurs c
        where upper(c.nom_prenom) = upper(rt.representant) or upper(concat_ws(' ', c.nom, c.prenom)) = upper(rt.representant)
        limit 1
      ) rc on true
    ) r)
  into v_depots, v_res;

  return jsonb_build_object(
    'depots', coalesce(v_depots, '[]'::jsonb),
    'synchro_blg', (select max(updated_at) from blg.sync_state where mysql_table = 'movement_movement'),
    'tags_bl_synchronises', exists (select 1 from blg.movement_movement_tag limit 1),
    'rows', v_res
  );
end;
$function$;
revoke all on function public.get_transport_bl_depots(text[], date, date, boolean) from public, anon;
grant execute on function public.get_transport_bl_depots(text[], date, date, boolean) to authenticated;

-- 2. Arrêts d'enlèvement --------------------------------------------------------
alter table public.transport_tournee_arrets alter column movement_id drop not null;
alter table public.transport_tournee_arrets add column if not exists type_arret text not null default 'livraison';
alter table public.transport_tournee_arrets add column if not exists enlevement_libelle text;
alter table public.transport_tournee_arrets add column if not exists enlevement_adresse text;
alter table public.transport_tournee_arrets drop constraint if exists transport_arret_type_check;
alter table public.transport_tournee_arrets add constraint transport_arret_type_check
  check (type_arret in ('livraison', 'enlevement') and (type_arret = 'enlevement' or movement_id is not null));
comment on column public.transport_tournee_arrets.type_arret is 'livraison = un BL ; enlevement = chargement dans une agence, sans BL propre.';
comment on column public.transport_tournee_arrets.enlevement_libelle is 'Lieu de chargement du BL quand ce n''est pas le départ de la tournée.';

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
  v_nb integer;
  a jsonb;
  i integer := 0;
begin
  if not public.transport_peut_organiser() then
    raise exception 'Accès réservé à l''organisation du transport';
  end if;
  if v_date is null then raise exception 'Date de livraison obligatoire'; end if;
  select count(*) into v_nb from jsonb_array_elements(coalesce(p -> 'arrets', '[]'::jsonb)) x
  where coalesce(x ->> 'type_arret', 'livraison') = 'livraison';
  if v_nb = 0 then raise exception 'Aucun BL dans la tournée'; end if;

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
    v_nb, nullif(p ->> 'cout_estime', '')::numeric, p ->> 'calcul_source',
    p ->> 'polyline', nullif(p ->> 'commentaire', ''), auth.jwt() ->> 'email',
    nullif(p ->> 'depart_libelle', ''), nullif(p ->> 'depart_adresse', ''))
  returning id into v_id;

  for a in select * from jsonb_array_elements(p -> 'arrets') loop
    i := i + 1;
    insert into public.transport_tournee_arrets (
      tournee_id, ordre, type_arret, movement_id, bl_reference, cdc_references, numero_client, client_nom, adresse, code_postal, ville,
      adresse_differente, lat, lng, poids_kg, volume_m3, metrage, palettes, nb_lignes, consigne_livraison, dimensionnement,
      contact_nom, contact_tel, date_demandee, km_depuis_prec, min_depuis_prec, enlevement_libelle, enlevement_adresse)
    values (
      v_id, coalesce((a ->> 'ordre')::integer, i), coalesce(a ->> 'type_arret', 'livraison'), (a ->> 'movement_id')::integer, a ->> 'bl_reference', a ->> 'cdc_references',
      a ->> 'numero_client', a ->> 'client_nom', a ->> 'adresse', a ->> 'code_postal', a ->> 'ville',
      (a ->> 'adresse_differente')::boolean, nullif(a ->> 'lat', '')::double precision, nullif(a ->> 'lng', '')::double precision,
      nullif(a ->> 'poids_kg', '')::numeric, nullif(a ->> 'volume_m3', '')::numeric, nullif(a ->> 'metrage', '')::numeric,
      nullif(a ->> 'palettes', '')::numeric, nullif(a ->> 'nb_lignes', '')::integer, a ->> 'consigne_livraison', a ->> 'dimensionnement',
      a ->> 'contact_nom', a ->> 'contact_tel', nullif(a ->> 'date_demandee', '')::date,
      nullif(a ->> 'km_depuis_prec', '')::numeric, nullif(a ->> 'min_depuis_prec', '')::numeric,
      nullif(a ->> 'enlevement_libelle', ''), nullif(a ->> 'enlevement_adresse', ''));
  end loop;

  return jsonb_build_object('id', v_id, 'code', v_code);
end;
$$;

-- RDV complets : seules les livraisons comptent, un enlèvement n'a pas de RDV client.
create or replace function public.transport_statut_rdv(p_tournee uuid)
returns void
language plpgsql security definer
set search_path to 'public'
as $$
begin
  update public.transport_tournees t set
    statut = case
      when not exists (select 1 from public.transport_tournee_arrets a where a.tournee_id = t.id and a.type_arret = 'livraison' and a.rdv_date is null) then 'rdv_complets'
      when t.statut = 'rdv_complets' then 'acceptee'
      else t.statut end,
    updated_at = now()
  where t.id = p_tournee and t.statut in ('validee', 'envoyee', 'acceptee', 'rdv_complets');
end;
$$;

-- 3. Fiches BL (PDF) --------------------------------------------------------------
-- { "<movement_id>": { cree_le, date_enlevement, client, agence, commentaire, lignes: [...] } }
create or replace function interne.transport_bl_fiches(p_ids integer[])
returns jsonb
language sql stable security definer
set search_path to 'public', 'blg'
set row_security to 'off'
as $$
  select coalesce(jsonb_object_agg(m.id::text, jsonb_build_object(
    'cree_le', m.created_at,
    'date_enlevement', coalesce(m.picking_date at time zone 'Europe/Paris', lg.date_ligne_enlevement)::date,
    'client_nom', coalesce(cli.company_name, nullif(trim(concat_ws(' ', cli.first_name, cli.last_name)), '')),
    'agence', coalesce(rt.agence_rattachement, rc.agence),
    'commentaire_public', nullif(trim(m.comment), ''),
    'lignes', coalesce(lg.lignes, '[]'::jsonb)
  )), '{}'::jsonb)
  from blg.movement_movement m
  left join blg.partner_base_partner cli on cli.id = m.partner_fk
  left join public.ref_tiers rt on upper(rt.numero) = upper(cli.reference)
  left join lateral (
    select c.agence from public.ref_collaborateurs c
    where upper(c.nom_prenom) = upper(rt.representant) or upper(concat_ws(' ', c.nom, c.prenom)) = upper(rt.representant)
    limit 1
  ) rc on true
  left join lateral (
    select min(ql.picking_date_required) date_ligne_enlevement,
      jsonb_agg(jsonb_build_object(
        'reference', ap.reference,
        'designation', coalesce(nullif(trim(ql.label), ''), case when ap.label ~ '^\s*\{' then ap.label::jsonb ->> 'fr_FR' else ap.label end),
        'cdc', q.reference, 'depot', w.title, 'quantite', l.quantity,
        'qte_commandee', case when ql.article_fk is not distinct from l.article_fk then ql.quantity end,
        'poids_kg', round((l.quantity * coalesce(ap.weight, 0))::numeric, 2),
        'volume_m3', round((l.quantity * coalesce(d.lo * d.la * d.ha, 0))::numeric, 4),
        'longueur_m', round(d.lo::numeric, 3), 'largeur_m', round(d.la::numeric, 3), 'hauteur_m', round(d.ha::numeric, 3)
      ) order by q.reference nulls last, ql.num_order nulls last, l.id) lignes
    from blg.movement_movement_line l
    left join blg.article_part ap on ap.id = l.article_fk
    left join blg.sale_quote_line ql on ql.id = l.line_fk
    left join blg.sale_quote q on q.id = ql.quote_fk
    left join blg.article_warehouse w on w.id = l.source_warehouse_fk
    -- Mêmes corrections de cotes que la liste (> 30 : cm, > 3 : dm)
    cross join lateral (
      select case when ap.length > 30 then ap.length / 100 when ap.length > 3 then ap.length / 10 else ap.length end lo,
             case when ap.width > 30 then ap.width / 100 when ap.width > 3 then ap.width / 10 else ap.width end la,
             case when ap.height > 30 then ap.height / 100 when ap.height > 3 then ap.height / 10 else ap.height end ha
    ) d
    where l.movement_fk = m.id
  ) lg on true
  where m.id = any (p_ids) and m.type = 'deliveryOrder';
$$;
revoke all on function interne.transport_bl_fiches(integer[]) from public, anon, authenticated;

create or replace function public.get_transport_fiches(p_ids integer[])
returns jsonb
language plpgsql stable security definer
set search_path to 'public'
as $$
begin
  if not public.transport_peut_organiser() then
    raise exception 'Accès réservé à l''organisation du transport';
  end if;
  return interne.transport_bl_fiches(p_ids);
end;
$$;
revoke all on function public.get_transport_fiches(integer[]) from public, anon;
grant execute on function public.get_transport_fiches(integer[]) to authenticated;

-- Portail : uniquement les BL d'une tournée visible du transporteur identifié par son code.
create or replace function public.transport_portail_fiches(p_code text, p_tournee_id uuid)
returns jsonb
language plpgsql security definer
set search_path to 'public'
as $$
declare
  v_tr uuid := public.transport_portail_identifier(p_code);
  v_ids integer[];
begin
  if v_tr is null then
    perform pg_sleep(1);
    return jsonb_build_object('ok', false, 'erreur', 'Code d''accès inconnu ou désactivé.');
  end if;
  select array_agg(a.movement_id) into v_ids
  from public.transport_tournees t
  join public.transport_tournee_arrets a on a.tournee_id = t.id and a.movement_id is not null
  where t.id = p_tournee_id and t.transporteur_id = v_tr
    and t.statut in ('validee', 'envoyee', 'acceptee', 'rdv_complets')
    and (t.date_livraison >= current_date - 7 or t.created_at >= now() - interval '14 days');
  if v_ids is null then
    return jsonb_build_object('ok', false, 'erreur', 'Tournée introuvable pour ce transporteur.');
  end if;
  return jsonb_build_object('ok', true, 'fiches', interne.transport_bl_fiches(v_ids));
end;
$$;
revoke all on function public.transport_portail_fiches(text, uuid) from public;
grant execute on function public.transport_portail_fiches(text, uuid) to anon, authenticated;

create or replace function public.transport_portail_tournees(p_code text)
returns jsonb
language plpgsql security definer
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
        'depart_libelle', t.depart_libelle, 'depart_adresse', t.depart_adresse,
        'arrets', (
          select jsonb_agg(jsonb_build_object(
            'id', a.id, 'ordre', a.ordre, 'type_arret', a.type_arret, 'movement_id', a.movement_id,
            'bl_reference', a.bl_reference, 'cdc_references', a.cdc_references, 'numero_client', a.numero_client, 'client_nom', a.client_nom,
            'adresse', a.adresse, 'code_postal', a.code_postal, 'ville', a.ville, 'adresse_differente', a.adresse_differente, 'poids_kg', a.poids_kg,
            'volume_m3', a.volume_m3, 'palettes', a.palettes, 'metrage', a.metrage,
            'consigne_livraison', a.consigne_livraison, 'dimensionnement', a.dimensionnement,
            'enlevement_libelle', a.enlevement_libelle, 'enlevement_adresse', a.enlevement_adresse,
            'contact_nom', a.contact_nom, 'contact_tel', a.contact_tel, 'date_demandee', a.date_demandee,
            'rdv_date', a.rdv_date, 'rdv_heure_debut', a.rdv_heure_debut, 'rdv_heure_fin', a.rdv_heure_fin,
            'rdv_commentaire', a.rdv_commentaire) order by a.ordre)
          from public.transport_tournee_arrets a where a.tournee_id = t.id)
      ) order by t.date_livraison, t.code)
      from public.transport_tournees t
      where t.transporteur_id = v_tr
        and t.statut in ('validee', 'envoyee', 'acceptee', 'rdv_complets')
        and (t.date_livraison >= current_date - 7 or t.created_at >= now() - interval '14 days')
    ), '[]'::jsonb)
  );
end;
$$;

-- 4. Statut « Livré » ---------------------------------------------------------------
update public.transport_bl_statuts set a_organiser = false where cle = 'LIVRE';
