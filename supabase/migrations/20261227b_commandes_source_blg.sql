-- ============================================================================
-- 20261227b_commandes_source_blg.sql
-- Pages bis entièrement sur BLG : commandes clients, BL et commandes fournisseurs
-- ----------------------------------------------------------------------------
-- 1. Tables BLG au format des tables SAGE, rafraîchies toutes les 5 minutes :
--      interne.activite_lignes_blg  (format public.activite_lignes)
--      interne.activite_entete_blg  (format public.activite_entete)
--      interne.bdcf_blg             (format sage.bdcf, type 12)
-- 2. Vues d'aiguillage interne.activite_lignes / activite_entete / bdcf :
--    SAGE ou BLG selon interne.source_domaine('cdc_bl' / 'cdf').
-- 3. Vues et fonctions des écrans rebranchées sur ces vues.
-- 4. Stock BLG : réservé, préparé, commandé, mini / maxi pris dans BLG.
-- Règles :
--   CDC  = ligne BLG non livrée d'une commande ni terminée ni archivée ;
--   PL   = quantité en préparation ; BL = livré non facturé (n° du BL BLG) ;
--   CDF  = ligne d'achat non réceptionnée, commande ni terminée ni archivée ;
--   DIVBET exclu ; dépôt = celui de la ligne, sinon l'établissement émetteur.
-- Date de réception absente dans BLG : INCONNUE (null), jamais « demain ».
-- 5. Contrôle des dates de livraison interdites recalculé sur BLG
--    (interne.cdc_promesses_controle_blg), lu par v_cdc_promesses_interdites.
-- Appliquée en base en trois migrations : commandes_source_blg_1_tables,
-- _2_aiguillage, _3_services_dates_interdites.
-- Aucun changement pour les écrans actuels tant que le réglage reste sur SAGE.
-- ============================================================================

set local lock_timeout = '10s';

-- 1. Tables ------------------------------------------------------------------
create table if not exists interne.activite_lignes_blg (like public.activite_lignes, primary key (id));
create index if not exists activite_lignes_blg_ref on interne.activite_lignes_blg (reference_article);
create index if not exists activite_lignes_blg_piece on interne.activite_lignes_blg (numero_piece);
create table if not exists interne.activite_entete_blg (like public.activite_entete, primary key (numero_piece));
create table if not exists interne.bdcf_blg (like sage.bdcf, primary key (al_pk));
create index if not exists bdcf_blg_ref on interne.bdcf_blg (al_art_num);

alter table interne.activite_lignes_blg enable row level security;
alter table interne.activite_entete_blg enable row level security;
alter table interne.bdcf_blg enable row level security;
revoke all on interne.activite_lignes_blg, interne.activite_entete_blg, interne.bdcf_blg from anon, authenticated;
grant select on interne.activite_lignes_blg to authenticated;  -- filtré par la règle ci-dessous

-- Même visibilité que public.activite_lignes ; un client créé dans BLG et pas
-- encore dans les tiers est visible par le représentant de la commande.
drop policy if exists activite_lignes_blg_select on interne.activite_lignes_blg;
create policy activite_lignes_blg_select on interne.activite_lignes_blg for select to authenticated using (
  exists (select 1 from public.user_page_access upa
           where upa.email = public.current_user_email()
             and (coalesce(upa.can_autorisation, false) or coalesce(upa.can_change_scope, false)))
  or not exists (select 1 from public.my_allowed_collaborateurs_set())
  or numero_tiers_entete in (select public.my_allowed_tiers_set())
  or ((numero_tiers_entete is null or numero_tiers_entete in (select public.my_non_affecte_tiers_set()))
      and public.collab_key(collaborateur) in (select public.my_allowed_collaborateurs_keys()))
);

-- 2. Rafraîchissement ---------------------------------------------------------
create or replace function interne.refresh_commandes_blg()
returns jsonb
language plpgsql
security definer
set search_path = ''
set statement_timeout = '180s'
as $$
declare
  v_l integer; v_e integer; v_f integer;
begin
  if not pg_try_advisory_xact_lock(hashtext('refresh_commandes_blg')) then
    return jsonb_build_object('statut', 'deja_en_cours');
  end if;

  create temp table _cles on commit drop as
    select distinct on (part_id) part_id, ar_ref
      from public.v_controle_article_blg_cles order by part_id, prio, ar_ref;
  create unique index on _cles (part_id);

  -- Dépôt BLG → libellé SAGE ; dépôt de chaque établissement.
  create temp table _wh on commit drop as
    select w.id, coalesce(d.dep, btrim(w.title)) as dep,
           w.owner_fk, w.type, w.active, d.dep is not null as connu
      from blg.article_warehouse w
      left join (select distinct upper(btrim(sto_dep)) cle, btrim(sto_dep) dep from sage.stock_depot) d
             on d.cle = upper(btrim(w.title));
  create temp table _etab on commit drop as
    select distinct on (x.partner) x.partner, x.dep from (
      select owner_fk as partner, dep, connu, type = 'centralWarehouse' as central, active, id from _wh where owner_fk is not null
      union all
      select p.id, w.dep, w.connu, w.type = 'centralWarehouse', w.active, w.id
        from blg.partner_base_partner p join _wh w on upper(btrim(w.dep)) = upper(btrim(p.company_name))
    ) x order by x.partner, x.connu desc, x.central desc, x.active desc, x.id;

  -- ---- Ventes ----
  create temp table _q on commit drop as
    select q.id, q.reference, q.order_date::date as order_date, q.delivery_date_required::date as d_liv, q.amount,
           rt.numero as tiers, coalesce(rt.intitule, cl.company_name) as intitule,
           coalesce(nullif(btrim(q.customer_reference), ''), nullif(btrim(q.title), '')) as ref_client,
           coalesce(et.dep, btrim(em.company_name)) as dep,
           nullif(btrim(q.delivery_condition), '') as expedition,
           coalesce(nullif(btrim(q.override_delivery_address), ''), nullif(btrim(q.delivery_place), '')) as lieu,
           coalesce(co.nom_prenom, nullif(btrim(concat_ws(' ', upper(sp.last_name), sp.first_name)), '')) as collab
      from blg.sale_quote q
      left join public.ref_tiers rt on rt.blg_id_tiers = q.ordered_by_fk::text
      left join blg.partner_base_partner cl on cl.id = q.ordered_by_fk
      left join blg.partner_base_partner em on em.id = q.emitter_fk
      left join _etab et on et.partner = q.emitter_fk
      left join blg.partner_base_partner sp on sp.id = q.salesperson_contact_fk
      left join lateral (
        select c.nom_prenom from public.ref_collaborateurs c
         where public.collab_key(split_part(sp.last_name, '-', 1)) <> ''
           and strpos(public.collab_key(c.nom_prenom), public.collab_key(split_part(sp.last_name, '-', 1))) > 0
           and strpos(public.collab_key(c.nom_prenom), public.collab_key(sp.first_name)) > 0
         order by coalesce(c.mise_en_sommeil, false), length(c.nom_prenom), c.nom_prenom limit 1) co on true
     where q.type = 'sale'
       and coalesce(q.document_sub_type, '') <> 'service'
       and q.status_fk in (21, 43, 45, 48)
       and coalesce(q.internal_tag, '') <> 'archive' and q.archive_reason_fk is null
       and coalesce(rt.numero, '') <> 'DIVBET';
  create unique index on _q (id);
  analyze _q;

  create temp table _l on commit drop as
    select l.id, q.reference, q.order_date, q.tiers, q.intitule, q.ref_client, q.collab, q.expedition, q.lieu,
           coalesce(w.dep, q.dep) as dep,
           coalesce(k.ar_ref, nullif(btrim(p.internal_reference), ''), btrim(p.reference)) as ref,
           l.label, k.ar_ref is null as sans_cle,
           coalesce(l.delivery_date_required::date, q.d_liv) as d_liv,
           coalesce(l.unitary_price, 0)::numeric as pu, coalesce(l.discount, 0)::numeric as remise,
           coalesce(l.quantity, 0)::numeric as q_cde,
           -- Lignes de service (non livrables dans BLG) : elles font partie de la commande.
           case when coalesce(l.not_deliverable, false) then greatest(coalesce(l.quantity, 0) - coalesce(l.quantity_delivered, 0), 0)::numeric
                else coalesce(l.quantity_not_delivered, 0)::numeric end - coalesce(l.quantity_in_delivery, 0)::numeric as q_bc,
           coalesce(l.quantity_in_delivery, 0)::numeric as q_pl,
           coalesce(l.quantity_delivered, 0)::numeric - coalesce(l.quantity_invoiced, 0)::numeric as q_bl
      from _q q
      join blg.sale_quote_line l on l.quote_fk = q.id and l.type = 'part'
      left join blg.article_part p on p.id = l.article_fk
      left join _cles k on k.part_id = l.article_fk
      left join _wh w on w.id = l.issue_from_fk
     where (l.quantity_not_delivered > 0 or (l.not_deliverable and l.quantity > coalesce(l.quantity_delivered, 0)) or l.quantity_in_delivery > 0 or l.quantity_delivered > l.quantity_invoiced);

  create temp table _act on commit drop as
  with bl as (
    -- Livré non facturé, imputé aux BL les plus récents de la ligne.
    select z.*, least(z.mq, greatest(z.q_bl - z.avant, 0)) as qte from (
      select l.*, ml.id as mvl_id, ml.quantity::numeric as mq, m.reference as bl,
             (m.created_at at time zone 'Europe/Paris')::date as d_bl, w.dep as dep_bl,
             coalesce(sum(ml.quantity::numeric) over (partition by l.id order by m.created_at desc, ml.id desc
                                                      rows between unbounded preceding and 1 preceding), 0) as avant
        from _l l
        join blg.movement_movement_line ml on ml.line_fk = l.id
        join blg.movement_movement m on m.id = ml.movement_fk
        left join _wh w on w.id = ml.source_warehouse_fk
       where l.q_bl > 0) z
  ), x as (
    select md5('blg|BC|' || id)::uuid as id, 'Bon de commande' as type_document, reference as piece, null::text as bc,
           order_date as d_piece, d_liv, null::date as d_bl, dep, q_bc as qte, l.tiers, l.intitule, l.collab, l.ref,
           l.ref_client, l.label, l.sans_cle, l.pu, l.remise, l.q_cde, l.order_date, l.expedition, l.lieu
      from _l l where q_bc > 0
    union all
    select md5('blg|PL|' || id)::uuid, 'Préparation de livraison', reference, reference,
           order_date, d_liv, null, dep, q_pl, l.tiers, l.intitule, l.collab, l.ref,
           l.ref_client, l.label, l.sans_cle, l.pu, l.remise, l.q_cde, l.order_date, l.expedition, l.lieu
      from _l l where q_pl > 0
    union all
    select md5('blg|BL|' || mvl_id)::uuid, 'Bon de livraison', bl, reference,
           bl.d_bl, bl.d_bl, bl.d_bl, coalesce(dep_bl, dep), bl.qte, bl.tiers, bl.intitule, bl.collab, bl.ref,
           bl.ref_client, bl.label, bl.sans_cle, bl.pu, bl.remise, bl.q_cde, bl.order_date, bl.expedition, bl.lieu
      from bl where bl.qte > 0
  )
  select x.*, round(x.qte * x.pu * (1 - x.remise), 2) as ht,
         md5(x::text) as h
    from x where nullif(x.ref, '') is not null;

  select count(*) into v_l from _act;
  if v_l < 0.7 * (select count(*) from interne.activite_lignes_blg) then
    raise exception 'Commandes BLG : % lignes, baisse de plus de 30 %% - image précédente conservée', v_l;
  end if;

  delete from interne.activite_lignes_blg t where not exists (select 1 from _act n where n.id = t.id);
  insert into interne.activite_lignes_blg as t (
    id, ligne_hash, type_document, numero_piece, numero_tiers_entete, intitule_tiers_entete, numero_tiers_ligne,
    intitule_tiers_ligne, numero_piece_bc, date_piece, date_bc, date_bl, reference_article, designation, designation_article,
    reference, pu_ht, quantite, qte_commandee, date_livraison, remise, montant_ht, collaborateur, depot,
    source_import, imported_at, updated_at)
  select id, h, type_document, piece, tiers, intitule, tiers, intitule, bc, d_piece, order_date, d_bl, ref, label,
         case when sans_cle then label end, ref_client, pu, qte, q_cde, d_liv, remise * 100, ht, collab, dep, 'blg', now(), now()
    from _act
  on conflict (id) do update set
    ligne_hash = excluded.ligne_hash, type_document = excluded.type_document, numero_piece = excluded.numero_piece,
    numero_tiers_entete = excluded.numero_tiers_entete, intitule_tiers_entete = excluded.intitule_tiers_entete,
    numero_tiers_ligne = excluded.numero_tiers_ligne, intitule_tiers_ligne = excluded.intitule_tiers_ligne,
    numero_piece_bc = excluded.numero_piece_bc, date_piece = excluded.date_piece, date_bc = excluded.date_bc,
    date_bl = excluded.date_bl, reference_article = excluded.reference_article, designation = excluded.designation,
    designation_article = excluded.designation_article, reference = excluded.reference, pu_ht = excluded.pu_ht,
    quantite = excluded.quantite, qte_commandee = excluded.qte_commandee, date_livraison = excluded.date_livraison,
    remise = excluded.remise, montant_ht = excluded.montant_ht, collaborateur = excluded.collaborateur,
    depot = excluded.depot, updated_at = excluded.updated_at
  where t.ligne_hash is distinct from excluded.ligne_hash;

  -- En-têtes : le mode d'expédition reste vide tant qu'il n'est pas saisi dans BLG.
  create temp table _ent on commit drop as
    select a.piece, min(a.type_document) as type_document, min(a.ref_client) as ref_client, min(a.d_piece) as d_piece,
           min(a.tiers) as tiers, min(a.intitule) as intitule, min(a.d_liv) as d_liv,
           (array_agg(a.dep order by a.nb desc, a.dep))[1] as dep, min(a.lieu) as lieu, min(a.expedition) as expedition,
           min(a.collab) as collab, sum(a.ht) as ht
      from (select piece, type_document, ref_client, d_piece, tiers, intitule, d_liv, dep, lieu, expedition, collab, ht,
                   count(*) over (partition by piece, dep) as nb from _act) a
     group by a.piece;
  delete from interne.activite_entete_blg t where not exists (select 1 from _ent n where n.piece = t.numero_piece);
  insert into interne.activite_entete_blg as t (
    numero_piece, type_document, reference, date_piece, numero_tiers, intitule_tiers, date_livraison, depot_stockage,
    lieu_livraison, expedition, collaborateur, montant_ht, source_import, imported_at, updated_at)
  select piece, type_document, ref_client, d_piece, tiers, intitule, d_liv, dep, lieu, expedition, collab, ht, 'blg', now(), now()
    from _ent
  on conflict (numero_piece) do update set
    type_document = excluded.type_document, reference = excluded.reference, date_piece = excluded.date_piece,
    numero_tiers = excluded.numero_tiers, intitule_tiers = excluded.intitule_tiers, date_livraison = excluded.date_livraison,
    depot_stockage = excluded.depot_stockage, lieu_livraison = excluded.lieu_livraison, expedition = excluded.expedition,
    collaborateur = excluded.collaborateur, montant_ht = excluded.montant_ht, updated_at = excluded.updated_at
  where (t.type_document, t.reference, t.date_piece, t.numero_tiers, t.intitule_tiers, t.date_livraison, t.depot_stockage,
         t.lieu_livraison, t.expedition, t.collaborateur, t.montant_ht)
        is distinct from
        (excluded.type_document, excluded.reference, excluded.date_piece, excluded.numero_tiers, excluded.intitule_tiers,
         excluded.date_livraison, excluded.depot_stockage, excluded.lieu_livraison, excluded.expedition,
         excluded.collaborateur, excluded.montant_ht);
  select count(*) into v_e from _ent;

  -- ---- Achats : reste à réceptionner ----
  create temp table _cdf on commit drop as
    select l.id::text as pk, q.reference,
           upper(regexp_replace(f.code_fournisseur, '^[fF]', '')) as frs,
           coalesce(e.dep, btrim(d.company_name)) as dep,
           coalesce(k.ar_ref, nullif(btrim(p.internal_reference), ''), btrim(p.reference)) as ref, l.label,
           to_char(q.order_date, 'DD/MM/YYYY') as d_cde,
           to_char(coalesce(l.delivery_date_required, q.delivery_date_required), 'DD/MM/YYYY') as d_liv,
           l.quantity_not_delivered::numeric as qte, l.quantity::numeric as q_cde,
           round((l.quantity_not_delivered * coalesce(l.purchase_price, 0))::numeric, 2) as ht
      from blg.sale_quote q
      join blg.sale_quote_line l on l.quote_fk = q.id and l.type = 'part' and l.quantity_not_delivered > 0
      left join blg.article_part p on p.id = l.article_fk
      left join _cles k on k.part_id = l.article_fk
      left join (select distinct on (supplier_id) supplier_id, code_fournisseur from public.v_appro_fournisseurs
                  order by supplier_id, code_fournisseur) f on f.supplier_id = q.supplier_fk
      left join blg.partner_base_partner d on d.id = q.delivery_fk
      left join _etab e on e.partner = q.delivery_fk
     where q.type = 'purchase' and q.status_fk in (14, 20, 50, 51)
       and coalesce(q.internal_tag, '') <> 'archive' and q.archive_reason_fk is null
       and not coalesce(l.not_deliverable, false);
  select count(*) into v_f from _cdf;
  if v_f < 0.7 * (select count(*) from interne.bdcf_blg) then
    raise exception 'Commandes fournisseurs BLG : % lignes, baisse de plus de 30 %% - image précédente conservée', v_f;
  end if;
  delete from interne.bdcf_blg t where not exists (select 1 from _cdf n where n.pk = t.al_pk);
  insert into interne.bdcf_blg as t (al_pk, al_docnum, al_doctype, al_ctnum, al_deno, al_art_num, al_dldesign, al_dldatebc,
                                     al_dodatelivr, qtevendues, qtecommande, cahtnet, loaded_at)
  select pk, reference, '12', frs, dep, ref, label, d_cde, d_liv, qte, q_cde, ht, now() from _cdf
  on conflict (al_pk) do update set
    al_docnum = excluded.al_docnum, al_ctnum = excluded.al_ctnum, al_deno = excluded.al_deno, al_art_num = excluded.al_art_num,
    al_dldesign = excluded.al_dldesign, al_dldatebc = excluded.al_dldatebc, al_dodatelivr = excluded.al_dodatelivr,
    qtevendues = excluded.qtevendues, qtecommande = excluded.qtecommande, cahtnet = excluded.cahtnet, loaded_at = excluded.loaded_at
  where (t.al_docnum, t.al_ctnum, t.al_deno, t.al_art_num, t.al_dldesign, t.al_dldatebc, t.al_dodatelivr, t.qtevendues, t.qtecommande, t.cahtnet)
        is distinct from
        (excluded.al_docnum, excluded.al_ctnum, excluded.al_deno, excluded.al_art_num, excluded.al_dldesign, excluded.al_dldatebc,
         excluded.al_dodatelivr, excluded.qtevendues, excluded.qtecommande, excluded.cahtnet);

  update public.domaines_source
     set donnees_du = (select max(s.finished_at) from blg.sync_log s where s.table_name = 'sale_quote_line' and s.status = 'ok')
   where domaine in ('cdc_bl', 'cdf');

  drop table _cles, _wh, _etab, _q, _l, _act, _ent, _cdf;
  return jsonb_build_object('statut', 'ok', 'lignes_ventes', v_l, 'entetes', v_e, 'lignes_achats', v_f);
end;
$$;
revoke all on function interne.refresh_commandes_blg() from public, anon, authenticated;

-- 3. Vues d'aiguillage ---------------------------------------------------------
create or replace view interne.activite_lignes as
  select * from public.activite_lignes where (select interne.source_domaine('cdc_bl')) = 'SAGE'
  union all
  select * from interne.activite_lignes_blg where (select interne.source_domaine('cdc_bl')) = 'BLG';
create or replace view interne.activite_entete as
  select * from public.activite_entete where (select interne.source_domaine('cdc_bl')) = 'SAGE'
  union all
  select * from interne.activite_entete_blg where (select interne.source_domaine('cdc_bl')) = 'BLG';
create or replace view interne.bdcf as
  select * from sage.bdcf where (select interne.source_domaine('cdf')) = 'SAGE'
  union all
  select * from interne.bdcf_blg where (select interne.source_domaine('cdf')) = 'BLG';
revoke all on interne.activite_lignes, interne.activite_entete, interne.bdcf from anon, authenticated;

create or replace view interne.v_activite_lignes_visibles with (security_invoker = on) as
  select al.id from public.activite_lignes al where (select interne.source_domaine('cdc_bl')) = 'SAGE'
  union all
  select b.id from interne.activite_lignes_blg b where (select interne.source_domaine('cdc_bl')) = 'BLG';

-- 4. Vues et fonctions rebranchées ----------------------------------------------
create function pg_temp.remplace(p_def text, p_avant text, p_apres text, p_objet text) returns text
language plpgsql as $$
begin
  if position(p_avant in p_def) = 0 then
    raise exception '% : texte attendu introuvable : %', p_objet, p_avant;
  end if;
  return replace(p_def, p_avant, p_apres);
end $$;
create function pg_temp.aiguille(p_def text) returns text language sql as $$
  select regexp_replace(regexp_replace(p_def,
    '\m(from|join)(\s+\(*)(public\.)?(activite_lignes|activite_entete)\M', '\1\2interne.\4', 'gi'),
    '\msage\.bdcf\M', 'interne.bdcf', 'g')
$$;

do $$
declare
  v text; o text;
begin
  foreach o in array array['interne.v_cdc_lignes_global', 'public.v_couverture_stock_receptions', 'interne.v_couverture_stock_global',
      'public.v_appro_cdf_encours_sage', 'public.v_appro_article_besoin_depot', 'public.v_appro_article_echeances',
      'public.v_portefeuille_livraison_lignes', 'public.v_controle_frais_port_bl_base', 'public.v_appro_cdc_a_livrer'] loop
    v := pg_temp.aiguille(pg_get_viewdef(o::regclass));

    if o = 'interne.v_cdc_lignes_global' then
      -- Client créé dans BLG, pas encore dans les tiers : nom et représentant de la commande BLG.
      v := pg_temp.remplace(v, 'COALESCE(rt.intitule, ''''::text) AS nom_tiers',
             'COALESCE(rt.intitule, CASE WHEN al.source_import = ''blg''::text THEN al.intitule_tiers_entete END, ''''::text) AS nom_tiers', o);
      v := pg_temp.remplace(v, 'COALESCE(rt.representant, ''Sans représentant''::text) AS representant',
             'COALESCE(rt.representant, CASE WHEN al.source_import = ''blg''::text THEN collab_piece_code(al.collaborateur) END, ''Sans représentant''::text) AS representant', o);
      v := pg_temp.remplace(v, 'COALESCE(rc.agence, ''Sans agence''::text) AS agence',
             'COALESCE(rc.agence, CASE WHEN al.source_import = ''blg''::text AND rt.numero IS NULL THEN collab_piece_agence(al.collaborateur) END, ''Sans agence''::text) AS agence', o);
    elsif o = 'public.v_portefeuille_livraison_lignes' then
      v := pg_temp.remplace(v, 'al.montant_ht,
            al.collaborateur,', 'al.montant_ht,
            al.collaborateur,
            CASE WHEN al.source_import = ''blg''::text THEN al.intitule_tiers_entete END AS intitule_blg,', o);
      v := pg_temp.remplace(v, '            b.collaborateur,', '            b.collaborateur,
            b.intitule_blg,', o);
      v := pg_temp.remplace(v, '            ar.collaborateur,', '            ar.collaborateur,
            ar.intitule_blg,', o);
      v := pg_temp.remplace(v, 'COALESCE(tr.rt_intitule, ''''::text) AS nom_tiers', 'COALESCE(tr.rt_intitule, tr.intitule_blg, ''''::text) AS nom_tiers', o);
      v := pg_temp.remplace(v, 'COALESCE(tr.rt_representant, ''Sans représentant''::text)',
             'COALESCE(tr.rt_representant, CASE WHEN tr.intitule_blg IS NOT NULL THEN collab_piece_code(tr.collaborateur) END, ''Sans représentant''::text)', o);
      v := pg_temp.remplace(v, 'COALESCE(tr.rc_agence, ''Sans agence''::text)',
             'COALESCE(tr.rc_agence, CASE WHEN tr.intitule_blg IS NOT NULL AND tr.rt_numero IS NULL THEN collab_piece_agence(tr.collaborateur) END, ''Sans agence''::text)', o);
    elsif o = 'public.v_couverture_stock_receptions' then
      -- BLG sans date de réception : date inconnue (null).
      v := pg_temp.remplace(v, 'WHEN ((sage_date_text_to_date(b.al_dodatelivr) IS NULL) OR',
           'WHEN ((sage_date_text_to_date(b.al_dodatelivr) IS NULL) AND (( SELECT interne.source_domaine(''cdf''::text)) = ''BLG''::text)) THEN NULL::date
            WHEN ((sage_date_text_to_date(b.al_dodatelivr) IS NULL) OR', o);
    elsif o = 'interne.v_couverture_stock_global' then
      -- Commande fournisseur sans date : son numéro reste affiché même si la date de couverture est inconnue.
      v := pg_temp.remplace(v, '(cr.date_reception_retenue = c.date_couverture_estimee)',
           '((cr.date_reception_retenue = c.date_couverture_estimee) OR ((cr.date_reception_retenue IS NULL) AND (c.date_couverture_estimee IS NULL) AND (c.statut_base = ''RECEPTION_TARDIVE''::text)))', o);
    elsif o = 'public.v_appro_cdc_a_livrer' then
      -- Lecture BLG : commandes ouvertes seulement, sans archivées, devis ni DIVBET.
      v := pg_temp.remplace(v, 'WHERE ((q.type = ''sale''::text)',
           'WHERE (((( SELECT interne.source_domaine(''cdc_bl''::text)) = ''SAGE''::text) OR ((q.status_fk = ANY (ARRAY[21, 43, 45, 48])) AND (COALESCE(q.internal_tag, ''''::text) <> ''archive''::text) AND (q.archive_reason_fk IS NULL) AND (NOT EXISTS ( SELECT 1 FROM ref_tiers t WHERE t.numero = ''DIVBET''::text AND t.blg_id_tiers = (q.ordered_by_fk)::text)))) AND (q.type = ''sale''::text)', o);
    end if;
    execute format('create or replace view %s as ', o) || v;
  end loop;

  foreach o in array array['public.get_controle_transfert(text,jsonb,boolean,integer)', 'public.get_stock_agence_analyse(text,date)',
      'public.get_stock_agence_article(text,text,date)', 'public.get_stock_dispo_nouvelle_commande_batch(text[])',
      'public.get_stock_dispo_nouvelle_commande_v2(text[])', 'public.get_dispo_lignes_quantites(jsonb)',
      'public.get_quand_livrer_dispo(jsonb)', 'public.ql_tenue_promesse(jsonb)', 'public.get_references_penurie(boolean)',
      'public.get_penurie_projection_mensuelle(integer)'] loop
    v := pg_temp.aiguille(pg_get_functiondef(o::regprocedure));
    -- Une réception sans date (BLG) ne doit jamais compter comme arrivée aujourd'hui.
    if o ~ 'get_stock_dispo|get_dispo_lignes|get_quand_livrer_dispo|ql_tenue' then
      if v !~ 'where c\.quantite_attendue\s*>\s*0' then raise exception '% : filtre réception introuvable', o; end if;
      v := regexp_replace(v, '(where c\.quantite_attendue\s*>\s*0)', '\1 and c.date_reception_retenue is not null', 'g');
    elsif o ~ 'penurie_projection' then
      v := pg_temp.remplace(v, 'where coalesce(r.date_reception_retenue, p.auj) < p.mfin', 'where r.date_reception_retenue < p.mfin', o);
    elsif o ~ 'controle_transfert' then
      v := pg_temp.remplace(v, 'select ref, d, q from cdf', 'select ref, d, q from cdf where d is not null', o);
    elsif o ~ 'references_penurie' then
      v := pg_temp.remplace(v, 'greatest(r.date_reception_retenue, p.auj) as d',
             'case when r.date_reception_retenue is not null then greatest(r.date_reception_retenue, p.auj) end as d', o);
      v := pg_temp.remplace(v, 'from rec r join univ u on u.ref = r.ref', 'from rec r join univ u on u.ref = r.ref where r.d is not null', o);
      v := pg_temp.remplace(v, 'g.besoin_tot, g.rec_tot, g.solde_fin,',
             'g.besoin_tot, g.rec_tot + coalesce(rs.q, 0) as rec_tot, g.solde_fin + coalesce(rs.q, 0) as solde_fin,', o);
      v := pg_temp.remplace(v, 'left join cdf_n fn on fn.ref = pr.ref', 'left join cdf_n fn on fn.ref = pr.ref
  left join rec rs on rs.ref = pr.ref and rs.d is null  -- commandé sans date de réception', o);
    end if;
    execute v;
  end loop;
end $$;

-- 5. Stock BLG : réservé, préparé, commandé, mini / maxi pris dans BLG -------------
do $$
declare
  v text := pg_get_functiondef('interne.refresh_stock_depot_blg()'::regprocedure);
  o text := 'refresh_stock_depot_blg';
begin
  v := pg_temp.remplace(v, 'sum(s.quantity)::numeric as qte
', 'sum(s.quantity)::numeric as qte, max(s.quantity_min)::numeric as mini, max(s.quantity_max)::numeric as maxi
', o);
  v := pg_temp.remplace(v, 'where s.quantity <> 0
', 'where (s.quantity <> 0 or s.quantity_min > 0 or s.quantity_max > 0)
', o);
  v := pg_temp.remplace(v, '  ), b as (
    select coalesce(k.ar_ref', '  ), bq as (
    select coalesce(k.ar_ref', o);
  v := pg_temp.remplace(v, '  ), cmup as (', '  ), cde as (
    -- Réservé, préparé et commandé : commandes BLG (interne.refresh_commandes_blg).
    select a.reference_article as ref, a.depot as dep,
           sum(a.quantite) filter (where a.type_document = ''Bon de commande'') as res,
           sum(a.quantite) filter (where a.type_document = ''Préparation de livraison'') as prepa, 0::numeric as cde
      from interne.activite_lignes_blg a where a.type_document in (''Bon de commande'', ''Préparation de livraison'') and a.depot is not null
     group by 1, 2
    union all
    select f.al_art_num, f.al_deno, 0, 0, sum(f.qtevendues) from interne.bdcf_blg f where f.al_deno is not null group by 1, 2
  ), b as (
    select x.ref, x.dep, max(x.dep_num) as dep_num, sum(x.qte) as qte, max(x.mini) as mini, max(x.maxi) as maxi,
           sum(x.res) as res, sum(x.prepa) as prepa, sum(x.cde) as cde
      from (select ref, dep, dep_num, qte, mini, maxi, 0::numeric as res, 0::numeric as prepa, 0::numeric as cde from bq
            union all
            select c.ref, coalesce(d.sto_dep, c.dep), coalesce(d.sto_dep_num, w.code), 0, null, null, coalesce(c.res, 0), coalesce(c.prepa, 0), c.cde
              from cde c
              left join dep d on d.cle = upper(btrim(c.dep))
              left join (select upper(btrim(title)) as cle, min(code) as code from blg.article_warehouse group by 1) w on w.cle = upper(btrim(c.dep))
             -- un article commandé mais jamais stocké (DIVERS…) ne devient pas une référence de stock
             where c.ref in (select sto_art_num from sage.stock_depot) or c.ref in (select ref from bq)) x
     where nullif(x.ref, '''') is not null
     group by 1, 2
  ), cmup as (', o);
  v := replace(v, 'coalesce(s.sto_res, 0)', 'coalesce(b.res, 0)');
  v := replace(v, 'coalesce(s.sto_cde, 0)', 'coalesce(b.cde, 0)');
  v := replace(v, 'coalesce(s.sto_prepa, 0)', 'coalesce(b.prepa, 0)');
  v := pg_temp.remplace(v, 's.sto_qtemini, s.sto_qtemaxi, s.sto_emplacement_pr_num', 'b.mini as sto_qtemini, b.maxi as sto_qtemaxi, s.sto_emplacement_pr_num', o);
  execute v;
end $$;

-- 6. Calcul de besoin bis : cache calculé avec toutes les sources BLG ---------------
do $$
begin
  execute pg_temp.remplace(pg_get_functiondef('interne.refresh_appro_articles_cache_bis()'::regprocedure),
    'cron source-bis=stock"', 'cron source-bis=stock,cdc_bl,cdf"', 'refresh_appro_articles_cache_bis');
end $$;

-- 7. Contrôle des dates de livraison interdites sur BLG ------------------------------
create table if not exists interne.cdc_promesses_controle_blg (like public.cdc_promesses_controle including defaults,
  primary key (numero_document, reference_article));
alter table interne.cdc_promesses_controle_blg enable row level security;
revoke all on interne.cdc_promesses_controle_blg from anon, authenticated;
grant select on interne.cdc_promesses_controle_blg to authenticated;
do $$
declare
  r record; v text; o text; i integer; j integer;
begin
  for r in select polname, pg_get_expr(polqual, polrelid) q from pg_policy
            where polrelid = 'public.cdc_promesses_controle'::regclass and polcmd in ('r', '*') loop
    execute format('drop policy if exists %I on interne.cdc_promesses_controle_blg', r.polname);
    execute format('create policy %I on interne.cdc_promesses_controle_blg for select to authenticated using (%s)', r.polname, r.q);
  end loop;

  o := 'refresh_cdc_promesses_controle';
  v := pg_get_functiondef('public.refresh_cdc_promesses_controle(integer)'::regprocedure);
  v := pg_temp.remplace(v, 'FUNCTION public.refresh_cdc_promesses_controle', 'FUNCTION interne.refresh_cdc_promesses_controle_blg', o);
  v := pg_temp.remplace(v, 'hashtext(''refresh_cdc_promesses_controle'')', 'hashtext(''refresh_cdc_promesses_controle_blg'')', o);
  v := pg_temp.remplace(v, 'public.cdc_promesses_controle', 'interne.cdc_promesses_controle_blg', o);
  v := pg_temp.remplace(v, 'public.activite_lignes', 'interne.activite_lignes', o);
  v := pg_temp.remplace(v, 'sage.stock_depot', 'interne.stock_depot', o);
  v := pg_temp.remplace(v, 'where v.quantite_attendue > 0', 'where v.quantite_attendue > 0 and v.date_reception_retenue is not null', o);
  v := pg_temp.remplace(v, '  -- Fenêtre : 7 jours', '  perform set_config(''request.headers'', ''{"x-client-info":"cron source-bis=stock,cdc_bl,cdf"}'', true);

  -- Fenêtre : 7 jours', o);
  -- Les actions saisies restent vérifiées par le calcul actuel : aucune écriture ici.
  i := position('  -- ── Vérification des actions ──' in v);
  j := position('  select count(distinct numero_document) into v_nb_interdites' in v);
  if i = 0 or j < i then raise exception 'bloc des actions introuvable'; end if;
  v := left(v, i - 1) || substr(v, j);
  execute v;

  o := 'v_cdc_promesses_interdites';
  v := pg_get_viewdef('public.v_cdc_promesses_interdites'::regclass);
  v := pg_temp.remplace(v, 'FROM (cdc_promesses_controle c', 'FROM (( SELECT * FROM public.cdc_promesses_controle WHERE (( SELECT interne.source_domaine(''cdc_bl''::text)) = ''SAGE''::text)
        UNION ALL SELECT * FROM interne.cdc_promesses_controle_blg WHERE (( SELECT interne.source_domaine(''cdc_bl''::text)) = ''BLG''::text)) c', o);
  execute 'create or replace view public.v_cdc_promesses_interdites with (security_invoker = true) as ' || v;

  o := 'get_cdc_promesses_alerte';
  v := pg_get_functiondef('public.get_cdc_promesses_alerte()'::regprocedure);
  v := pg_temp.remplace(v, '(select max(calcule_le) from public.cdc_promesses_controle)',
    'case when interne.source_domaine(''cdc_bl'') = ''BLG'' then (select max(calcule_le) from interne.cdc_promesses_controle_blg)
                      else (select max(calcule_le) from public.cdc_promesses_controle) end', o);
  execute v;

  o := 'get_cdc_promesses_candidats';
  v := pg_get_functiondef('public.get_cdc_promesses_candidats(text)'::regprocedure);
  v := pg_temp.remplace(v, 'from public.cdc_promesses_controle c', 'from (select * from public.cdc_promesses_controle where (select interne.source_domaine(''cdc_bl'')) = ''SAGE''
          union all select * from interne.cdc_promesses_controle_blg where (select interne.source_domaine(''cdc_bl'')) = ''BLG'') c', o);
  v := pg_temp.remplace(v, 'from public.activite_lignes a', 'from (select * from public.activite_lignes where (select interne.source_domaine(''cdc_bl'')) = ''SAGE''
          union all select * from interne.activite_lignes_blg where (select interne.source_domaine(''cdc_bl'')) = ''BLG'') a', o);
  execute v;
end $$;
revoke all on function interne.refresh_cdc_promesses_controle_blg(integer) from public, anon, authenticated;

drop function pg_temp.remplace(text, text, text, text);
drop function pg_temp.aiguille(text);

select interne.refresh_commandes_blg();
select interne.refresh_stock_depot_blg();
select cron.schedule('commandes-blg-5min', '2-59/5 4-21 * * *', 'select interne.refresh_commandes_blg();');

select cron.schedule('cdc-promesses-blg-hourly', '50 5-20 * * 1-5', 'select interne.refresh_cdc_promesses_controle_blg(7);');
