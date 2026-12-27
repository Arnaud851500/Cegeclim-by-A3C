-- ============================================================================
-- 20261227c_demarrage_activite_utilisateurs.sql
-- Monitoring du démarrage BLG : activité par utilisateur (agence → utilisateur → détail)
-- ----------------------------------------------------------------------------
-- Source : BLG. Auteur = creator_fk (créations) ou last_editor_fk (modifications,
-- inventaire). Agence = établissement du compte BLG (user_user.company_fk).
-- BLG ne garde que le DERNIER modificateur d'un document : interne.blg_journal_documents
-- mémorise, à chaque synchro, qui a modifié ou changé le statut (à partir du 27/12/2026).
-- Comptes techniques (import SAGE, support BLG) : 1, 2, 1277, 2114.
-- ============================================================================
set local lock_timeout = '10s';

create table if not exists interne.blg_journal_documents (
  id bigint generated always as identity primary key,
  quote_id integer not null,
  ancien_statut integer,
  nouveau_statut integer,
  user_id integer not null,
  le timestamptz not null,
  note_le timestamptz not null default now()
);
create index if not exists blg_journal_documents_le on interne.blg_journal_documents (le);
alter table interne.blg_journal_documents enable row level security;
revoke all on interne.blg_journal_documents from anon, authenticated;
comment on table interne.blg_journal_documents is
  'Qui a modifié quel document de vente / achat BLG, et changement de statut éventuel. Alimenté par la synchro (déclencheur sur blg.sale_quote).';

create or replace function interne.blg_journal_documents_noter()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into interne.blg_journal_documents (quote_id, ancien_statut, nouveau_statut, user_id, le)
  values (new.id, old.status_fk, new.status_fk, new.last_editor_fk, coalesce(new.last_update, now()));
  return null;
exception when others then
  return null;  -- ne jamais bloquer la synchro BLG
end $$;
revoke all on function interne.blg_journal_documents_noter() from public, anon, authenticated;
drop trigger if exists blg_journal_documents on blg.sale_quote;
create trigger blg_journal_documents after update on blg.sale_quote
  for each row when ((old.status_fk is distinct from new.status_fk or old.last_update is distinct from new.last_update)
                     and new.last_editor_fk is not null and new.last_editor_fk not in (1, 2, 1277, 2114))
  execute function interne.blg_journal_documents_noter();

create index if not exists idx_sale_quote_editeur on blg.sale_quote (last_update) where last_editor_fk not in (1, 2, 1277, 2114);
create index if not exists idx_invoice_invoice_createur on blg.invoice_invoice (created_at) where creator_fk not in (1, 2, 1277, 2114);
create index if not exists idx_movement_line_correction on blg.movement_movement_line (created_at) where movement_type_fk in (401, 402, 403, 411, 413);

-- Une ligne par action d'un utilisateur sur la période [p_de, p_a[ --------------------
create or replace function interne.blg_activite(p_de timestamptz, p_a timestamptz)
returns table (user_id integer, type text, objet_id bigint, ref text, libelle text, montant numeric, lien text, le timestamptz)
language sql stable security definer set search_path = '' as $$
  with doc as (
    select q.id, q.type, q.reference, q.creator_fk, q.last_editor_fk, q.created_at, q.last_update, q.order_date, q.status_fk,
           q.internal_transfer_type_fk, q.amount::numeric as amount,
           coalesce(c.company_name, s.company_name) as tiers,
           case when q.document_id is not null then 'https://app.blgcloud.com/dakar-11/?app/'
                || case q.type when 'purchase' then 'purchase/order' else 'sale/quote' end || '/edit/' || q.document_id || '#' end as lien
      from blg.sale_quote q
      left join blg.partner_base_partner c on c.id = q.ordered_by_fk
      left join blg.partner_base_partner s on s.id = q.supplier_fk
     where (q.type in ('sale', 'purchase') and q.created_at >= p_de and q.created_at < p_a)
        or (q.type = 'sale' and q.order_date >= (p_de at time zone 'Europe/Paris')::date and q.order_date < (p_a at time zone 'Europe/Paris')::date)
        or (q.last_editor_fk not in (1, 2, 1277, 2114) and q.last_update >= p_de and q.last_update < p_a)
        or q.id in (select j.quote_id from interne.blg_journal_documents j where j.le >= p_de and j.le < p_a)
  ), mvt as (
    select m.id, m.creator_fk, m.movement_type_fk as t, m.reference, m.created_at,
           (select p.company_name from blg.partner_base_partner p where p.id = m.partner_fk) as tiers,
           (select sum(l.quantity * sl.unitary_price * (1 - coalesce(sl.discount, 0)))
              from blg.movement_movement_line l join blg.sale_quote_line sl on sl.id = l.line_fk where l.movement_fk = m.id)::numeric as ht
      from blg.movement_movement m
     where m.created_at >= p_de and m.created_at < p_a and m.creator_fk not in (1, 2, 1277, 2114)
  )
  select creator_fk, 'DEVIS', id::bigint, reference, tiers, amount, lien, created_at from doc
   where type = 'sale' and internal_transfer_type_fk is null and created_at >= p_de and created_at < p_a
     and creator_fk not in (1, 2, 1277, 2114)
  union all
  select creator_fk, 'COMMANDE', id, reference, tiers, amount, lien, order_date::timestamptz from doc
   where type = 'sale' and internal_transfer_type_fk is null and creator_fk not in (1, 2, 1277, 2114)
     and order_date >= (p_de at time zone 'Europe/Paris')::date and order_date < (p_a at time zone 'Europe/Paris')::date
  union all
  select creator_fk, 'CESSION', id, reference, tiers, amount, lien, created_at from doc
   where type = 'sale' and internal_transfer_type_fk is not null and created_at >= p_de and created_at < p_a
     and creator_fk not in (1, 2, 1277, 2114)
  union all
  select creator_fk, 'ACHAT', id, reference, tiers, amount, lien, created_at from doc
   where type = 'purchase' and created_at >= p_de and created_at < p_a and creator_fk not in (1, 2, 1277, 2114)
  union all
  select j.user_id, 'STATUT', j.id, d.reference,
         concat_ws(' · ', coalesce(sa.libelle, 'statut ' || j.ancien_statut) || ' → ' || coalesce(sn.libelle, 'statut ' || j.nouveau_statut), d.tiers),
         d.amount, d.lien, j.le
    from interne.blg_journal_documents j
    join doc d on d.id = j.quote_id
    left join lateral (select v.libelle from public.blg_statut_vente v where d.type = 'sale' and v.status_fk = j.ancien_statut
                       union all select a.libelle from public.blg_statut_achat a where d.type = 'purchase' and a.status_fk = j.ancien_statut limit 1) sa on true
    left join lateral (select v.libelle from public.blg_statut_vente v where d.type = 'sale' and v.status_fk = j.nouveau_statut
                       union all select a.libelle from public.blg_statut_achat a where d.type = 'purchase' and a.status_fk = j.nouveau_statut limit 1) sn on true
   where j.le >= p_de and j.le < p_a and j.ancien_statut is distinct from j.nouveau_statut
  union all
  select x.u, 'MODIF', d.id, d.reference, d.tiers, d.amount, d.lien, max(x.le)
    from (select id, last_editor_fk as u, last_update as le from doc
           where last_editor_fk not in (1, 2, 1277, 2114) and last_update >= p_de and last_update < p_a
          union all
          select j.quote_id, j.user_id, j.le from interne.blg_journal_documents j where j.le >= p_de and j.le < p_a) x
    join doc d on d.id = x.id
   where not (d.creator_fk = x.u and d.created_at >= p_de and d.created_at < p_a)  -- créé par lui sur la période : déjà compté
   group by x.u, d.id, d.reference, d.tiers, d.amount, d.lien
  union all
  select creator_fk, case when t in (101, 102) then 'BL' when t = 198 then 'RETOUR' when t in (201, 202) then 'RECEPTION'
                          when t between 301 and 306 then 'TRANSFERT' else 'AUTRE_MVT' end,
         id, reference, tiers, ht, null, created_at
    from mvt where t is distinct from 411 and t is distinct from 413
  union all
  select l.last_editor_fk, case l.movement_type_fk when 401 then 'INVENTAIRE' when 402 then 'INVENTAIRE' when 403 then 'PUMP' else 'RECTIF' end,
         l.id, a.reference, concat_ws(' · ', nullif(case when l.quantity <> 0 then 'quantité ' || l.quantity end, ''), btrim(w.title)),
         null, null, l.created_at
    from blg.movement_movement_line l
    left join blg.article_part a on a.id = l.article_fk
    left join blg.article_warehouse w on w.id = coalesce(l.destination_warehouse_fk, l.source_warehouse_fk)
   where l.movement_type_fk in (401, 402, 403, 411, 413) and l.created_at >= p_de and l.created_at < p_a
     and l.last_editor_fk not in (1, 2, 1277, 2114)
  union all
  select i.creator_fk, 'FACTURE', i.id, i.reference, null, null, null, i.created_at
    from blg.invoice_invoice i
   where i.created_at >= p_de and i.created_at < p_a and i.creator_fk not in (1, 2, 1277, 2114)
  union all
  select p.creator_fk, 'ENCAISSEMENT', p.id, p.reference,
         concat_ws(' · ', m.title::jsonb ->> 'fr_FR', c.company_name), p.amount::numeric, null, p.created_at
    from blg.invoice_payment p
    left join blg.account_payment_method m on m.id = p.payment_method_fk
    left join blg.partner_base_partner c on c.id = p.partner_fk
   where p.created_at >= p_de and p.created_at < p_a and p.creator_fk not in (1, 2, 1277, 2114)
  union all
  select a.creator_fk, 'ARTICLE', a.id, a.reference, null, null, null, a.created_at
    from blg.article_part a where a.created_at >= p_de and a.created_at < p_a and a.creator_fk not in (1, 2, 1277, 2114)
  union all
  select a.last_editor_fk, 'ARTICLE_MODIF', a.id, a.reference, null, null, null, a.last_update
    from blg.article_part a
   where a.last_update >= p_de and a.last_update < p_a and a.last_editor_fk not in (1, 2, 1277, 2114)
     and not (a.creator_fk = a.last_editor_fk and a.created_at >= p_de and a.created_at < p_a)
  union all
  select c.creator_fk, 'CRM', c.id, null, null, null, null, c.created_at
    from blg.crm_base_activity c where c.created_at >= p_de and c.created_at < p_a and c.creator_fk not in (1, 2, 1277, 2114)
$$;
revoke all on function interne.blg_activite(timestamptz, timestamptz) from public, anon, authenticated;

-- Synthèse par utilisateur ------------------------------------------------------------
create or replace function public.demarrage_activite_utilisateurs(p_de date, p_a date)
returns jsonb language plpgsql stable security definer set search_path = '' set statement_timeout = '60s' as $$
declare
  v_de timestamptz; v_a timestamptz; v_res jsonb;
begin
  if not public.demarrage_est_support() then
    raise exception 'Accès réservé au support démarrage BLG';
  end if;
  if p_a < p_de or p_a - p_de > 92 then raise exception 'Période limitée à 3 mois'; end if;
  v_de := p_de::timestamp at time zone 'Europe/Paris';
  v_a := (p_a + 1)::timestamp at time zone 'Europe/Paris';

  with ev as materialized (
    select e.user_id, e.type, count(*) as nb, round(sum(e.montant), 2) as ht from interne.blg_activite(v_de, v_a) e group by 1, 2
  ), m as (
    select ev.user_id, jsonb_object_agg(ev.type, jsonb_build_object('nb', ev.nb, 'ht', ev.ht)) as m from ev group by 1
  ), u as (
    select u.id, u.username, c.company_name as societe, nullif(btrim(concat_ws(' ', btrim(p.first_name), btrim(p.last_name))), '') as nom,
           u.last_access_date, u.active,
           case when c.company_name ~* 'CTECH' then 'CTechnique'
                when c.company_name ~* 'si[èe]ge' then 'Siège'
                else public.demarrage_agence(c.company_name) end as agence
      from blg.user_user u
      left join blg.partner_base_partner c on c.id = u.company_fk
      left join blg.partner_base_partner p on p.id = u.contact_fk
     where u.id not in (1, 2, 1277, 2114)
       and ((u.active and u.username not like 'extranet%') or u.id in (select m.user_id from m))
  )
  select jsonb_build_object(
    'de', p_de, 'a', p_a,
    'journal_depuis', (select min(t.note_le) from interne.blg_journal_documents t),
    'utilisateurs', coalesce((select jsonb_agg(jsonb_build_object(
        'id', u.id, 'nom', coalesce(u.nom, u.username), 'compte', u.username, 'agence', u.agence, 'societe', u.societe,
        'dernier_acces', u.last_access_date, 'connecte', coalesce(u.last_access_date >= v_de, false), 'm', coalesce(m.m, '{}'::jsonb)
      ) order by u.agence, coalesce(u.nom, u.username)) from u left join m on m.user_id = u.id), '[]'::jsonb),
    'import', jsonb_build_object(
      'commandes', (select count(*) from blg.sale_quote q where q.type = 'sale' and q.order_date >= p_de and q.order_date <= p_a and q.creator_fk = 2),
      'bl', (select count(*) from blg.movement_movement mm where mm.movement_type_fk = 101 and mm.created_at >= v_de and mm.created_at < v_a and mm.creator_fk = 2)),
    -- BLG ne transmet pas encore l'auteur des fiches clients : total seulement.
    'clients_crees', (select count(*) from blg.partner_base_partner p
                       where p.type = 'company' and p.created_at >= v_de and p.created_at < v_a and coalesce(p.reference, '') not like '%-liv')
  ) into v_res;
  return v_res;
end $$;
revoke all on function public.demarrage_activite_utilisateurs(date, date) from public, anon;
grant execute on function public.demarrage_activite_utilisateurs(date, date) to authenticated;

-- Détail d'une métrique d'un utilisateur ------------------------------------------------
create or replace function public.demarrage_activite_detail(p_de date, p_a date, p_user integer, p_type text)
returns table (ref text, libelle text, montant numeric, lien text, le timestamptz)
language plpgsql stable security definer set search_path = '' set statement_timeout = '60s' as $$
begin
  if not public.demarrage_est_support() then
    raise exception 'Accès réservé au support démarrage BLG';
  end if;
  if p_a < p_de or p_a - p_de > 92 then raise exception 'Période limitée à 3 mois'; end if;
  return query
    select e.ref, e.libelle, round(e.montant, 2), e.lien, e.le
      from interne.blg_activite(p_de::timestamp at time zone 'Europe/Paris', (p_a + 1)::timestamp at time zone 'Europe/Paris') e
     where e.user_id = p_user and e.type = p_type
     order by e.le desc limit 500;
end $$;
revoke all on function public.demarrage_activite_detail(date, date, integer, text) from public, anon;
grant execute on function public.demarrage_activite_detail(date, date, integer, text) to authenticated;
