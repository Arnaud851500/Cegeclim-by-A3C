-- ============================================================================
-- 20261229a — Monitoring du démarrage BLG : vue par objet, statuts de BL, mouchard FMS
-- ----------------------------------------------------------------------------
-- 1. Statuts de BL : transport_bl_statuts reçoit une clé (A_PREPARER, A_LIVRER,
--    EN_LIVRAISON, LIVRE). BLG n'a transmis que le statut 13 (Livré) à ce jour : un
--    nouveau code apparaît « à nommer » à l'écran et se nomme en un clic.
-- 2. interne.blg_journal_mouvements : statut d'un BL à sa première lecture, puis
--    chaque changement (BLG ne garde que le dernier). Synchro toutes les 5 minutes.
-- 3. Vue par objet : devis, commandes, BL, achats, réceptions, par agence et
--    collaborateur. Chaque document porte des « marques » (créé, validé, sans mail…).
-- 4. Mouchard : BL au départ de FMS dont le premier statut connu n'est pas « À préparer ».
-- Demandes de transfert : absentes de la synchro BLG (sync_state) au 29/12/2026.
-- ============================================================================
alter table public.transport_bl_statuts add column if not exists cle text
  check (cle in ('A_PREPARER', 'A_LIVRER', 'EN_LIVRAISON', 'LIVRE', 'BLOQUE', 'ANNULE'));
create unique index if not exists transport_bl_statuts_cle on public.transport_bl_statuts (cle);
update public.transport_bl_statuts set cle = 'LIVRE' where status_fk = 13 and cle is null;

create table if not exists interne.blg_journal_mouvements (
  id bigint generated always as identity primary key,
  movement_id bigint not null,
  ancien_statut integer,          -- null = première lecture
  nouveau_statut integer,
  user_id integer,
  le timestamptz not null,
  note_le timestamptz not null default now()
);
create index if not exists blg_journal_mouvements_mvt on interne.blg_journal_mouvements (movement_id, id);
alter table interne.blg_journal_mouvements enable row level security;
revoke all on interne.blg_journal_mouvements from anon, authenticated;
comment on table interne.blg_journal_mouvements is 'Statuts successifs des BL BLG (type 101) faits par un utilisateur. Alimenté par la synchro (déclencheur sur blg.movement_movement).';

create or replace function interne.blg_journal_mouvements_noter()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' and exists (select 1 from interne.blg_journal_mouvements j where j.movement_id = new.id) then return null; end if;
  insert into interne.blg_journal_mouvements (movement_id, ancien_statut, nouveau_statut, user_id, le)
  values (new.id, case when tg_op = 'UPDATE' then old.status_fk end, new.status_fk,
          coalesce(new.last_editor_fk, new.creator_fk), coalesce(new.last_update, new.created_at, now()));
  return null;
exception when others then
  return null;  -- ne jamais bloquer la synchro BLG
end $$;
revoke all on function interne.blg_journal_mouvements_noter() from public, anon, authenticated;
create or replace trigger blg_journal_mouvements_ajout after insert on blg.movement_movement
  for each row when (new.movement_type_fk = 101 and new.creator_fk not in (1, 2, 1277, 2114) and new.created_at > now() - interval '30 days')
  execute function interne.blg_journal_mouvements_noter();
create or replace trigger blg_journal_mouvements_statut after update on blg.movement_movement
  for each row when (new.movement_type_fk = 101 and old.status_fk is distinct from new.status_fk)
  execute function interne.blg_journal_mouvements_noter();

create or replace function interne.demarrage_agence_blg(p_libelle text)
returns text language sql stable security definer set search_path = '' as $$
  select case when p_libelle ~* 'CTECH' then 'CTechnique' when p_libelle ~* 'si[èe]ge' then 'Siège' else public.demarrage_agence(p_libelle) end
$$;
revoke all on function interne.demarrage_agence_blg(text) from public, anon, authenticated;

-- Un document = une ligne, avec ses marques ---------------------------------------------
create or replace function interne.demarrage_documents(p_objet text, p_de timestamptz, p_a timestamptz)
returns table (id bigint, ref text, lien text, societe text, user_id integer, tiers text, le timestamptz,
               ht numeric, marge numeric, marge_base numeric, etat text, marques text[])
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_objet in ('DEVIS', 'COMMANDE') then
    return query
      select q.id::bigint, q.reference::text, 'https://app.blgcloud.com/dakar-11/?app/sale/quote/edit/' || q.document_id || '#',
             e.company_name::text, q.creator_fk::integer, c.company_name::text,
             case when p_objet = 'DEVIS' then q.created_at else q.order_date::timestamptz end,
             coalesce(q.amount, 0)::numeric,
             case when coalesce(q.purchase, 0) <> 0 then q.gross_margin::numeric end,
             case when coalesce(q.purchase, 0) <> 0 then q.amount::numeric end,
             coalesce(sv.libelle, 'Statut ' || q.status_fk)::text,
             array_remove(array[
               'TOTAL',
               case when q.order_date is null and q.status_fk = 40 then 'VALIDE' end,
               case when q.order_date is not null then 'TRANSFORME' end,
               case when q.order_date is null and q.status_fk is distinct from 40 then 'EN_ATTENTE' end,
               case when not x.mail then 'SANS_MAIL' end,
               case when coalesce(q.purchase, 0) = 0 and coalesce(q.amount, 0) > 0 then 'SANS_PA' end,
               case when coalesce(q.purchase, 0) <> 0 and coalesce(q.gross_margin, 0) <= 0 then 'MARGE_NEG' end,
               case q.status_fk when 48 then 'A_LIVRER' when 43 then 'EN_COURS' when 45 then 'A_FACTURER' when 42 then 'TERMINEE' end], null)
        from blg.sale_quote q
        left join blg.partner_base_partner e on e.id = q.emitter_fk
        left join blg.partner_base_partner c on c.id = q.ordered_by_fk
        left join public.blg_statut_vente sv on sv.status_fk = q.status_fk
        cross join lateral (select exists (select 1 from blg.crm_activity_link_quote k join blg.crm_base_activity a on a.id = k.activity_fk
                                            where k.quote_fk = q.id and a.type = 'message') as mail) x
       where q.type = 'sale' and q.internal_transfer_type_fk is null and q.creator_fk not in (1, 2, 1277, 2114)
         and coalesce(q.internal_tag, '') <> 'archive'
         and case when p_objet = 'DEVIS' then q.created_at >= p_de and q.created_at < p_a
                  else q.order_date >= (p_de at time zone 'Europe/Paris')::date and q.order_date < (p_a at time zone 'Europe/Paris')::date end;
  elsif p_objet = 'ACHAT' then
    return query
      select q.id::bigint, q.reference::text, 'https://app.blgcloud.com/dakar-11/?app/purchase/order/edit/' || q.document_id || '#',
             e.company_name::text, q.creator_fk::integer, s.company_name::text, q.created_at,
             coalesce(q.amount, 0)::numeric, null::numeric, null::numeric, coalesce(sa.libelle, 'Statut ' || q.status_fk)::text,
             array_remove(array['TOTAL', case q.status_fk when 20 then 'EN_COURS' when 50 then 'PARTIEL' when 14 then 'RECU' when 51 then 'FACTURE_PARTIEL' when 30 then 'TERMINEE' else 'AUTRE' end], null)
        from blg.sale_quote q
        left join blg.partner_base_partner e on e.id = q.emitter_fk
        left join blg.partner_base_partner s on s.id = q.supplier_fk
        left join public.blg_statut_achat sa on sa.status_fk = q.status_fk
       where q.type = 'purchase' and q.creator_fk not in (1, 2, 1277, 2114) and coalesce(q.internal_tag, '') <> 'archive'
         and q.created_at >= p_de and q.created_at < p_a;
  elsif p_objet in ('BL', 'RECEPTION') then
    return query
      select m.id::bigint, m.reference::text, null::text,
             -- émetteur FMS : on retient l'agence de l'utilisateur qui a créé le BL
             (case when p_objet = 'BL' and e.company_name ~* 'FMS' then coalesce(uc.company_name, e.company_name) else e.company_name end)::text, m.creator_fk::integer, t.company_name::text, m.created_at,
             case when p_objet = 'BL' then l.ht end, null::numeric, null::numeric,
             concat_ws(' · ', coalesce(st.libelle, 'Statut ' || m.status_fk),
               case when p_objet = 'BL' then coalesce(l.depot, 'dépôt inconnu') end,
               case when p_objet = 'BL' and l.fms and pr.statut is distinct from m.status_fk then 'créé en ' || coalesce(sp.libelle, 'statut ' || pr.statut) end),
             array_remove(array['TOTAL',
               case when p_objet = 'BL' then coalesce(st.cle, 'STATUT_INCONNU') end,
               case when p_objet = 'BL' and l.fms then 'FMS' end,
               case when p_objet = 'BL' and l.fms and sp.cle is not null and sp.cle <> 'A_PREPARER' then 'MOUCHARD' end,
               case when p_objet = 'RECEPTION' and l.sans_lien then 'SANS_LIEN' end], null)
        from blg.movement_movement m
        left join blg.partner_base_partner e on e.id = m.emitter_fk
        left join blg.partner_base_partner t on t.id = m.partner_fk
        left join blg.user_user uu on uu.id = m.creator_fk
        left join blg.partner_base_partner uc on uc.id = uu.company_fk
        left join public.transport_bl_statuts st on st.status_fk = m.status_fk
        left join lateral (
          select sum(ml.quantity * sl.unitary_price * (1 - coalesce(sl.discount, 0)))::numeric as ht,
                 string_agg(distinct btrim(w.title), ', ') as depot,
                 coalesce(bool_or(btrim(w.title) = 'FMS'), false) as fms,
                 bool_or(ml.line_fk is null) as sans_lien
            from blg.movement_movement_line ml
            left join blg.sale_quote_line sl on sl.id = ml.line_fk
            left join blg.article_warehouse w on w.id = coalesce(ml.source_warehouse_fk, m.source_warehouse_fk)
           where ml.movement_fk = m.id) l on true
        left join lateral (select coalesce((select j.nouveau_statut from interne.blg_journal_mouvements j where j.movement_id = m.id and j.ancien_statut is null order by j.id limit 1),
                                           (select j.ancien_statut from interne.blg_journal_mouvements j where j.movement_id = m.id order by j.id limit 1),
                                           m.status_fk) as statut) pr on true
        left join public.transport_bl_statuts sp on sp.status_fk = pr.statut
       where m.movement_type_fk = case when p_objet = 'BL' then 101 else 201 end
         and m.creator_fk not in (1, 2, 1277, 2114) and coalesce(m.internal_tag, '') <> 'archive'
         and m.created_at >= p_de and m.created_at < p_a;
  end if;
end $$;
revoke all on function interne.demarrage_documents(text, timestamptz, timestamptz) from public, anon, authenticated;

-- Synthèse agence → collaborateur ---------------------------------------------------------
create or replace function public.demarrage_objet(p_objet text, p_de date, p_a date)
returns jsonb language plpgsql stable security definer set search_path = '' set statement_timeout = '60s' as $$
declare v_de timestamptz; v_a timestamptz;
begin
  if not public.demarrage_est_support() then raise exception 'Accès réservé au support démarrage BLG'; end if;
  if p_a < p_de or p_a - p_de > 92 then raise exception 'Période limitée à 3 mois'; end if;
  if p_objet not in ('DEVIS', 'COMMANDE', 'BL', 'RECEPTION', 'ACHAT') then raise exception 'Objet inconnu'; end if;
  v_de := p_de::timestamp at time zone 'Europe/Paris';
  v_a := (p_a + 1)::timestamp at time zone 'Europe/Paris';
  return (
    with d as materialized (
      select interne.demarrage_agence_blg(x.societe) as agence, x.* from interne.demarrage_documents(p_objet, v_de, v_a) x
    ), m as (
      select d.agence, d.user_id, k.marque, count(*) as nb, round(sum(d.ht), 2) as ht, round(sum(d.marge), 2) as marge, round(sum(d.marge_base), 2) as base
        from d cross join lateral unnest(d.marques) as k(marque) group by 1, 2, 3
    ), u as (
      select m.agence, m.user_id, jsonb_object_agg(m.marque, jsonb_build_object('nb', m.nb, 'ht', m.ht, 'marge', m.marge, 'base', m.base)) as m from m group by 1, 2
    )
    select jsonb_build_object('objet', p_objet, 'de', p_de, 'a', p_a,
      'lignes', coalesce(jsonb_agg(jsonb_build_object('agence', u.agence, 'user_id', u.user_id,
        'nom', coalesce(nullif(btrim(concat_ws(' ', btrim(p.first_name), btrim(p.last_name))), ''), us.username, 'Utilisateur ' || u.user_id), 'm', u.m)), '[]'::jsonb),
      'journal_depuis', (select min(j.note_le) from interne.blg_journal_mouvements j),
      'statuts_inconnus', case when p_objet = 'BL' then (
        select coalesce(jsonb_agg(jsonb_build_object('status_fk', z.status_fk, 'nb', z.nb)), '[]'::jsonb)
          from (select mm.status_fk, count(*) as nb from blg.movement_movement mm
                 where mm.movement_type_fk = 101 and mm.status_fk is distinct from 13 and mm.status_fk is not null
                   and not exists (select 1 from public.transport_bl_statuts s where s.status_fk = mm.status_fk and s.cle is not null)
                 group by 1) z) end)
      from u
      left join blg.user_user us on us.id = u.user_id
      left join blg.partner_base_partner p on p.id = us.contact_fk
  );
end $$;

create or replace function public.demarrage_objet_detail(p_objet text, p_de date, p_a date, p_marque text, p_agence text default null, p_user integer default null)
returns table (ref text, lien text, agence text, auteur text, tiers text, etat text, ht numeric, marge numeric, marge_base numeric, le timestamptz, sans_mail boolean)
language plpgsql stable security definer set search_path = '' set statement_timeout = '60s' as $$
begin
  if not public.demarrage_est_support() then raise exception 'Accès réservé au support démarrage BLG'; end if;
  if p_a < p_de or p_a - p_de > 92 then raise exception 'Période limitée à 3 mois'; end if;
  return query
    select x.ref, x.lien, x.agence, coalesce(nullif(btrim(concat_ws(' ', btrim(p.first_name), btrim(p.last_name))), ''), us.username)::text,
           x.tiers, x.etat, round(x.ht, 2), round(x.marge, 2), round(x.marge_base, 2), x.le, 'SANS_MAIL' = any (x.marques)
      from (select interne.demarrage_agence_blg(d.societe) as agence, d.*
              from interne.demarrage_documents(p_objet, p_de::timestamp at time zone 'Europe/Paris', (p_a + 1)::timestamp at time zone 'Europe/Paris') d
             where p_marque = any (d.marques)) x
      left join blg.user_user us on us.id = x.user_id
      left join blg.partner_base_partner p on p.id = us.contact_fk
     where (p_agence is null or x.agence = p_agence) and (p_user is null or x.user_id = p_user)
     order by x.le desc limit 500;
end $$;

-- Nommer un statut de BL reçu de BLG ------------------------------------------------------
create or replace function public.demarrage_nommer_statut_bl(p_status integer, p_cle text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_libelle text;
begin
  if not public.demarrage_est_support() then raise exception 'Accès réservé au support démarrage BLG'; end if;
  if p_status = 13 then raise exception 'Le statut 13 est « Livré »'; end if;
  v_libelle := case p_cle when 'A_PREPARER' then 'À préparer' when 'A_LIVRER' then 'À livrer' when 'EN_LIVRAISON' then 'En livraison'
                          when 'BLOQUE' then 'Bloqué' when 'ANNULE' then 'Annulé' end;
  if v_libelle is null then raise exception 'Statut inconnu'; end if;
  if exists (select 1 from public.transport_bl_statuts s where s.cle = p_cle and s.status_fk <> p_status) then
    raise exception 'Un autre code porte déjà le statut « % »', v_libelle;
  end if;
  insert into public.transport_bl_statuts (status_fk, libelle, a_organiser, cle) values (p_status, v_libelle, p_cle = 'A_PREPARER', p_cle)
  on conflict (status_fk) do update set libelle = excluded.libelle, cle = excluded.cle;
end $$;

revoke all on function public.demarrage_objet(text, date, date), public.demarrage_objet_detail(text, date, date, text, text, integer),
  public.demarrage_nommer_statut_bl(integer, text) from public, anon;
grant execute on function public.demarrage_objet(text, date, date), public.demarrage_objet_detail(text, date, date, text, text, integer),
  public.demarrage_nommer_statut_bl(integer, text) to authenticated;
