-- ============================================================================
-- 20261224c_portefeuille_cdc_source_blg.sql
-- Portefeuille de commandes clients : lecture SAGE ou BLG selon le domaine
-- « cdc_bl » (page bis /portefeuille-livraison/bis).
--   interne.activite_lignes_blg  : commandes BLG ouvertes, au format de
--                                  public.activite_lignes. Une ligne de commande
--                                  donne « Bon de commande » (reste à livrer) et / ou
--                                  « Bon de livraison » (livré non facturé).
--   interne.activite_entete_blg  : mode d'expédition et dépôt de la commande.
--   interne.v_activite_lignes_source / v_activite_entete_source : source réglée.
-- Aucun changement pour les écrans actuels tant que le réglage reste sur SAGE.
-- Éco-contribution exclue, comme dans SAGE. Pas de PL ni de BR dans cette source.
-- Les réceptions fournisseurs restent lues dans SAGE : BLG n'a pas les dates.
-- ============================================================================

set local lock_timeout = '10s';

create table if not exists interne.activite_lignes_blg (
  like public.activite_lignes including defaults,
  primary key (id)
);
create index if not exists activite_lignes_blg_piece_idx on interne.activite_lignes_blg (numero_piece);
create index if not exists activite_lignes_blg_article_idx on interne.activite_lignes_blg (reference_article);
create index if not exists activite_lignes_blg_tiers_idx on interne.activite_lignes_blg (numero_tiers_entete);

create table if not exists interne.activite_entete_blg (
  numero_piece text primary key,
  expedition text,
  depot_stockage text
);

-- Même périmètre de lecture que public.activite_lignes.
alter table interne.activite_lignes_blg enable row level security;
alter table interne.activite_entete_blg enable row level security;
revoke all on interne.activite_lignes_blg, interne.activite_entete_blg from public, anon, authenticated;
grant select on interne.activite_lignes_blg to authenticated, service_role;
grant select on interne.activite_entete_blg to service_role;

do $$
declare
  v_regle text;
begin
  select qual into strict v_regle from pg_policies
   where schemaname = 'public' and tablename = 'activite_lignes' and policyname = 'activite_lignes_select_scoped';
  drop policy if exists activite_lignes_blg_select_scoped on interne.activite_lignes_blg;
  execute format('create policy activite_lignes_blg_select_scoped on interne.activite_lignes_blg for select to authenticated using (%s)', v_regle);
end $$;

create or replace function interne.refresh_activite_blg()
returns integer
language plpgsql
security definer
set search_path to ''
set statement_timeout to '120s'
as $function$
declare
  v_lignes integer;
begin
  if not pg_try_advisory_xact_lock(hashtext('refresh_activite_blg')) then
    return null;
  end if;

  create temp table _cdc on commit drop as
  select q.id, q.reference, q.status_fk, q.order_date, q.delivery_date_required, q.customer_reference,
         coalesce(rt.numero, tb.ancien_numero_sage) as tiers,
         coalesce(p.company_name, rt.intitule) as intitule,
         nullif(btrim(concat_ws(' ', sp.last_name, sp.first_name)), '') as commercial,
         em.company_name as emetteur,
         case when q.custom_fields like '{%' then q.custom_fields::jsonb ->> 'choixDEnlevement4833m' end as enlevement
    from blg.sale_quote q
    left join public.ref_tiers rt on rt.blg_id_tiers = q.ordered_by_fk::text
    left join blg.ref_tiers_blg tb on tb.partner_id = q.ordered_by_fk
    left join blg.partner_base_partner p on p.id = q.ordered_by_fk
    left join blg.partner_base_partner sp on sp.id = q.salesperson_contact_fk
    left join blg.partner_base_partner em on em.id = q.emitter_fk
   where q.type = 'sale'
     and q.status_fk in (43, 45, 48)          -- en cours, à facturer, validée
     and coalesce(q.internal_tag, '') <> 'archive'
     and q.archive_reason_fk is null
     and coalesce(q.document_sub_type, '') <> 'service';
  create unique index on _cdc (id);
  analyze _cdc;

  create temp table _lignes on commit drop as
  with sage as (
    select numero_piece, min(collaborateur) as collaborateur
      from public.activite_lignes where type_document = 'Bon de commande' group by 1
  ), l as (
    select l.id, l.reference, l.label, l.not_deliverable, l.unitary_price, l.discount,
           l.delivery_date_required, l.delivery_date_actual, l.issue_from_fk,
           coalesce(l.quantity, 0)::numeric as qte,
           coalesce(l.quantity_invoiced, 0)::numeric as facture,
           coalesce(l.quantity_delivered, 0)::numeric as livre,
           coalesce(l.quantity_not_delivered, 0)::numeric as a_livrer,
           c.reference as cdc, c.status_fk, c.order_date, c.delivery_date_required as date_entete,
           c.customer_reference, c.tiers, c.intitule, coalesce(s.collaborateur, c.commercial) as collaborateur
      from _cdc c
      join blg.sale_quote_line l on l.quote_fk = c.id and l.type = 'part'
      left join sage s on s.numero_piece = c.reference
  )
  select l.*, v.type_document, v.reste, w.title as depot,
         md5('blg|' || l.id || '|' || v.type_document) as cle
    from l
    cross join lateral (values
      ('Bon de commande',
       case when l.not_deliverable then case when l.status_fk <> 45 then l.qte - l.facture else 0 end
            else l.a_livrer end),
      ('Bon de livraison',
       case when l.not_deliverable then case when l.status_fk = 45 then l.qte - l.facture else 0 end
            else l.livre - l.facture end)
    ) v (type_document, reste)
    left join blg.article_warehouse w on w.id = l.issue_from_fk
   where v.reste > 0;

  select count(*) into v_lignes from _lignes;
  -- Synchro BLG incomplète : on garde l'image précédente.
  if v_lignes < 0.7 * (select count(*) from interne.activite_lignes_blg) then
    raise exception 'Portefeuille BLG : % lignes, baisse de plus de 30 %% - image précédente conservée', v_lignes;
  end if;

  create temp table _al (like public.activite_lignes) on commit drop;
  insert into _al (id, ligne_hash, type_document, numero_piece, numero_piece_bc,
                   numero_tiers_entete, intitule_tiers_entete, numero_tiers_ligne, intitule_tiers_ligne,
                   date_piece, date_bc, date_bl, date_livraison,
                   reference_article, reference, designation, designation_article,
                   quantite, qte_commandee, qte_livree, pu_ht, remise, pu_net, montant_ht,
                   collaborateur, depot, source_import)
  select cle::uuid, cle, type_document, cdc,
         case when type_document = 'Bon de livraison' then cdc end,
         tiers, intitule, tiers, intitule,
         case when type_document = 'Bon de livraison' then coalesce(delivery_date_actual::date, order_date) else order_date end,
         order_date,
         case when type_document = 'Bon de livraison' then delivery_date_actual::date end,
         coalesce(delivery_date_required, date_entete),
         btrim(reference), customer_reference, label, nullif(btrim(label), ''),
         reste, qte, livre, unitary_price::numeric, discount::numeric,
         (unitary_price * (1 - coalesce(discount, 0)))::numeric,
         round((reste * coalesce(unitary_price, 0) * (1 - coalesce(discount, 0)))::numeric, 4),
         collaborateur, depot, 'blg'
    from _lignes;

  delete from interne.activite_lignes_blg t where not exists (select 1 from _al n where n.id = t.id);
  -- Lignes modifiées : remplacées en entier.
  delete from interne.activite_lignes_blg t using _al n
   where n.id = t.id
     and to_jsonb(n) - 'imported_at' - 'updated_at' is distinct from to_jsonb(t) - 'imported_at' - 'updated_at';
  update _al set imported_at = now(), updated_at = now();
  insert into interne.activite_lignes_blg select * from _al on conflict (id) do nothing;

  -- Mode d'expédition : champ BLG « Choix d'enlèvement », sinon celui de SAGE
  -- pour les commandes d'avant la bascule. Dépôt : SAGE, sinon celui des lignes
  -- BLG, sinon l'agence émettrice (FMS pour une expédition).
  create temp table _ent on commit drop as
  select c.reference as numero_piece,
         case c.enlevement
           when 'comptoir' then 'COMPTOIR AGENCE'
           when 'livraisonDirecteFrs' then 'LIVRAISON DIRECTE'
           when 'expedition' then
             case when upper(btrim(coalesce(e.expedition, ''))) in ('', 'COMPTOIR AGENCE') then 'EXPEDITION' else e.expedition end
           else e.expedition
         end as expedition,
         coalesce(nullif(btrim(e.depot_stockage), ''), d.depot,
                  case when c.enlevement = 'expedition' or c.emetteur = 'FMS' then 'FMS'
                       when c.emetteur ~ '\(.+\)' then
                         upper(translate(substring(c.emetteur from '\((.+)\)'), 'éèêô', 'eeeo')) || ' CEGECLIM'
                       else c.emetteur end) as depot_stockage
    from _cdc c
    left join public.activite_entete e on e.numero_piece = c.reference
    left join (select cdc, mode() within group (order by depot) as depot
                 from _lignes where depot is not null group by 1) d on d.cdc = c.reference;

  delete from interne.activite_entete_blg t where not exists (select 1 from _ent n where n.numero_piece = t.numero_piece);
  insert into interne.activite_entete_blg as t
  select * from _ent
  on conflict (numero_piece) do update
     set expedition = excluded.expedition, depot_stockage = excluded.depot_stockage
   where (t.expedition, t.depot_stockage) is distinct from (excluded.expedition, excluded.depot_stockage);

  update public.domaines_source
     set donnees_du = (select max(synced_at) from blg.sale_quote)
   where domaine = 'cdc_bl';

  drop table _cdc, _lignes, _al, _ent;
  return v_lignes;
end;
$function$;
revoke all on function interne.refresh_activite_blg() from public, anon, authenticated;

select interne.refresh_activite_blg();
analyze interne.activite_lignes_blg;
analyze interne.activite_entete_blg;

create or replace view interne.v_activite_lignes_source as
select * from public.activite_lignes where (select interne.source_domaine('cdc_bl')) = 'SAGE'
union all
select * from interne.activite_lignes_blg where (select interne.source_domaine('cdc_bl')) = 'BLG';

create or replace view interne.v_activite_entete_source as
select numero_piece, expedition, depot_stockage
  from public.activite_entete where (select interne.source_domaine('cdc_bl')) = 'SAGE'
union all
select numero_piece, expedition, depot_stockage
  from interne.activite_entete_blg where (select interne.source_domaine('cdc_bl')) = 'BLG';
revoke all on interne.v_activite_lignes_source, interne.v_activite_entete_source from public, anon, authenticated;

-- Lignes visibles par l'utilisateur (règles de lecture des deux tables).
create or replace view interne.v_activite_lignes_visibles with (security_invoker = on) as
select al.id from public.activite_lignes al where (select interne.source_domaine('cdc_bl')) = 'SAGE'
union all
select b.id from interne.activite_lignes_blg b where (select interne.source_domaine('cdc_bl')) = 'BLG';

-- Vues du portefeuille : seule la source change, les définitions sont conservées.
do $$
declare
  v_vue regclass;
  v_def text;
begin
  foreach v_vue in array array[
    'public.v_portefeuille_livraison_lignes',
    'interne.v_cdc_lignes_global',
    'interne.v_couverture_stock_global'
  ]::regclass[] loop
    v_def := pg_get_viewdef(v_vue);
    if v_def ~ '\mv_activite_lignes_source\M' then continue; end if;
    v_def := regexp_replace(v_def, '(FROM|JOIN) (\(*)(public\.)?activite_lignes ', '\1 \2interne.v_activite_lignes_source ', 'g');
    v_def := regexp_replace(v_def, 'JOIN (public\.)?activite_entete ', 'JOIN interne.v_activite_entete_source ', 'g');
    if v_def !~ '\mv_activite_lignes_source\M' then
      raise exception '% : source des commandes non trouvée', v_vue;
    end if;
    execute format('create or replace view %s as %s', v_vue, v_def);
  end loop;
end $$;

select cron.schedule('activite-blg-5min', '4-59/5 4-21 * * *', 'select interne.refresh_activite_blg();');
