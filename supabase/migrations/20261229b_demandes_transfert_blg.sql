-- 20261229b — Demandes de transfert BLG : tables reçues de la synchro (sync_business.js v4) et objet TRANSFERT du monitoring.
create table if not exists blg.movement_transfer_request (
  id integer primary key,
  source_warehouse_fk integer, destination_warehouse_fk integer, type text, transfer_equipment_type text, receivers text,
  status text, delivery_date_required date, comment text, response_comment text, delivery_date_expected date,
  movement_fk integer, created_at timestamptz, last_update timestamptz, creator_fk integer, last_editor_fk integer,
  reference text, delivery_status text, purchase_status text, partial boolean, amount_total double precision,
  relation_between_warehouses text, synced_at timestamptz not null default now());
create index if not exists movement_transfer_request_cree on blg.movement_transfer_request (created_at);

create table if not exists blg.movement_transfer_request_line (
  id integer primary key,
  internal_tag text, transfer_request_fk integer, sale_line_fk integer, purchase_quote_line_fk integer, article_fk integer,
  quantity double precision, equipment_fk integer, new_context_fk integer, new_owner_fk integer,
  purchase_price double precision, unitary_price double precision,
  unavailable_start_date timestamptz, unavailable_start_half_day text, unavailable_end_date timestamptz, unavailable_end_half_day text,
  external_id text, quantity_delivered double precision, quantity_validated double precision,
  synced_at timestamptz not null default now());
create index if not exists movement_transfer_request_line_demande on blg.movement_transfer_request_line (transfer_request_fk);

do $$ declare t text; begin
  foreach t in array array['movement_transfer_request', 'movement_transfer_request_line'] loop
    execute format('alter table blg.%I enable row level security', t);
    execute format('revoke all on blg.%I from anon', t);
    execute format('grant select, insert, update, delete, truncate on blg.%I to blg_sync', t);
    execute format('grant select on blg.%I to authenticated, service_role', t);
    execute format('drop policy if exists blg_sync_full_access on blg.%I', t);
    execute format('create policy blg_sync_full_access on blg.%I for all to blg_sync using (true) with check (true)', t);
  end loop;
end $$;

-- Objet TRANSFERT de la vue par objet. Agence = dépôt demandeur (destination), sauf retour vers FMS : dépôt de départ.
do $m$
declare v text; a text;
begin
  v := pg_get_functiondef('interne.demarrage_documents(text,timestamptz,timestamptz)'::regprocedure);
  a := 'elsif p_objet in (''BL'', ''RECEPTION'') then';
  if strpos(v, '''TRANSFERT''') = 0 then
    if strpos(v, a) = 0 then raise exception 'demarrage_documents : repère introuvable'; end if;
    v := replace(v, a, $b$elsif p_objet = 'TRANSFERT' then
    return query
      select r.id::bigint, r.reference, null::text,
             btrim(case when btrim(wd.title) = 'FMS' then ws.title else wd.title end)::text, r.creator_fk::integer,
             concat_ws(' → ', btrim(ws.title), btrim(wd.title))::text, r.created_at, r.amount_total::numeric, null::numeric, null::numeric,
             concat_ws(' · ',
               case r.status when 'cart' then 'Panier' when 'pending' then 'En attente' when 'inProgress' then 'Validée, en cours'
                 when 'closed' then 'Clôturée' when 'finished' then 'Terminée' when 'refused' then 'Refusée' when 'cancelled' then 'Annulée' else r.status end,
               case r.delivery_status when 'inProgress' then 'livraison en cours' when 'partiallyDelivered' then 'livrée en partie' when 'delivered' then 'livrée' when 'notDelivered' then 'non livrée' else r.delivery_status end,
               'modifiée par ' || nullif(btrim(concat_ws(' ', btrim(pe.first_name), btrim(pe.last_name))), ''))::text,
             array_remove(array['TOTAL',
               case r.status when 'cart' then 'PANIER' when 'pending' then 'EN_ATTENTE' when 'refused' then 'REFUSEE' when 'cancelled' then 'ANNULEE'
                 when 'inProgress' then 'VALIDEE' when 'closed' then 'VALIDEE' when 'finished' then 'VALIDEE' else 'AUTRE' end,
               case when r.status in ('inProgress', 'closed', 'finished') then
                 case r.delivery_status when 'delivered' then 'LIVREE' when 'inProgress' then 'EN_LIVRAISON' when 'partiallyDelivered' then 'EN_LIVRAISON' else 'A_EXPEDIER' end end,
               case when r.status in ('pending', 'inProgress', 'closed') and coalesce(r.delivery_status, '') <> 'delivered'
                 and r.delivery_date_required < (now() at time zone 'Europe/Paris')::date then 'EN_RETARD' end], null)
        from blg.movement_transfer_request r
        left join blg.article_warehouse ws on ws.id = r.source_warehouse_fk
        left join blg.article_warehouse wd on wd.id = r.destination_warehouse_fk
        left join blg.user_user ue on ue.id = r.last_editor_fk
        left join blg.partner_base_partner pe on pe.id = ue.contact_fk
       where r.created_at >= p_de and r.created_at < p_a;
  $b$ || a);
    execute v;
  end if;

  v := pg_get_functiondef('public.demarrage_objet(text,date,date)'::regprocedure);
  if strpos(v, '''TRANSFERT''') = 0 then
    if strpos(v, '''RECEPTION'', ''ACHAT'')') = 0 or strpos(v, '''journal_depuis''') = 0 then raise exception 'demarrage_objet : repère introuvable'; end if;
    v := replace(v, '''RECEPTION'', ''ACHAT'')', '''RECEPTION'', ''ACHAT'', ''TRANSFERT'')');
    v := replace(v, '''journal_depuis''', '''recu'', p_objet <> ''TRANSFERT'' or exists (select 1 from blg.sync_state y where y.mysql_table = ''movement_transferRequest''),
      ''journal_depuis''');
    execute v;
  end if;
end $m$;
