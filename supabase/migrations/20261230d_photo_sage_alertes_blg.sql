-- ============================================================================
-- 20261230d — Photo Sage et alertes sur les valeurs qui changent dans BLG
-- ----------------------------------------------------------------------------
-- 1. Photo : prix, remise et quantité de chaque ligne de commande ouverte (clients et
--    fournisseurs), prix de vente / d'achat / PUMP des articles, côté Sage ET côté BLG.
--    Les tables Sage d'origine sont recopiées telles quelles dans le schéma photo_sage.
-- 2. Surveillance (toutes les 2 min) : une alerte s'ouvre quand la valeur BLG n'est ni celle
--    de Sage ni celle de la photo. Écart avec la ligne Sage exacte : alerte même s'il
--    existait déjà à la photo. Revenue à la bonne valeur : l'alerte se ferme seule.
-- Lecture seule de BLG et de Sage.
-- ============================================================================
create table if not exists interne.photo_sage (
  id serial primary key, prise_le timestamptz not null default now(), prise_par text, libelle text,
  import_sage_le timestamptz, nb_ventes integer, nb_achats integer, nb_articles integer
);
create table if not exists interne.photo_sage_lignes (
  photo_id integer not null references interne.photo_sage(id) on delete cascade,
  ligne_id bigint not null, quote_id bigint not null, objet text not null check (objet in ('VENTE', 'ACHAT')),
  piece text, document_id text, tiers text, article text, designation text,
  blg_qte numeric, blg_livre numeric, blg_pu numeric, blg_remise numeric,
  sage_qte numeric, sage_pu numeric, sage_remise numeric, sage_net numeric,
  origine text not null check (origine in ('LIGNE', 'PIECE', 'AUCUNE')), -- ligne Sage exacte / même article sur BL ou facture / rien
  primary key (photo_id, ligne_id)
);
create table if not exists interne.photo_sage_entetes (
  photo_id integer not null references interne.photo_sage(id) on delete cascade, quote_id bigint not null,
  livraison text, facturation text, payeur text, client text, emetteur text,
  primary key (photo_id, quote_id)
);
create table if not exists interne.photo_sage_articles (
  photo_id integer not null references interne.photo_sage(id) on delete cascade, part_id bigint not null,
  article text, designation text, sage_pv numeric, blg_pv numeric, sage_pa numeric, blg_pa numeric, sage_pump numeric, blg_pump numeric,
  primary key (photo_id, part_id)
);
create table if not exists interne.alertes_photo (
  objet text not null, cle text not null, controle text not null, nature text not null,
  piece text, document_id text, tiers text, article text, designation text, qte numeric, facture numeric,
  valeur_sage numeric, valeur_photo numeric, valeur_blg numeric,
  remise_sage numeric, remise_photo numeric, remise_blg numeric, impact numeric,
  avant_photo boolean not null default false, entete_modifie text,
  modifie_le timestamptz, modifie_par text, premiere_vue timestamptz not null default now(), resolu_le timestamptz,
  empreinte text not null, suivi text check (suivi in ('en_cours', 'normal')), suivi_par text, suivi_le timestamptz,
  primary key (objet, cle, controle)
);
create table if not exists interne.alertes_photo_etat (id boolean primary key default true check (id), calcule_le timestamptz, duree_ms integer);
alter table interne.photo_sage enable row level security;
alter table interne.photo_sage_lignes enable row level security;
alter table interne.photo_sage_entetes enable row level security;
alter table interne.photo_sage_articles enable row level security;
alter table interne.alertes_photo enable row level security;
alter table interne.alertes_photo_etat enable row level security;
revoke all on interne.photo_sage, interne.photo_sage_lignes, interne.photo_sage_entetes, interne.photo_sage_articles,
  interne.alertes_photo, interne.alertes_photo_etat from public, anon, authenticated;

-- Copie brute des tables Sage du dernier import
create schema if not exists photo_sage;
revoke all on schema photo_sage from public, anon, authenticated;

create or replace view interne.v_entete_blg as
  select q.id as quote_id,
         concat_ws(' · ', nullif(btrim(p.company_name), ''), nullif(btrim(coalesce(q.override_delivery_address::text, p.address::text)), ''), q.delivery_fk::text) as livraison,
         q.billing_fk::text as facturation, q.payer_fk::text as payeur, q.ordered_by_fk::text as client, q.emitter_fk::text as emetteur
    from blg.sale_quote q left join blg.partner_base_partner p on p.id = q.delivery_fk;
revoke all on interne.v_entete_blg from public, anon, authenticated;

create or replace view interne.v_article_prix as
  select distinct on (b.part_id) b.part_id::bigint as part_id, s.reference as article, coalesce(b.designation, s.designation) as designation,
         s.prix_vente::numeric as sage_pv, b.prix_public::numeric as blg_pv,
         s.prix_net_fournisseur::numeric as sage_pa, b.prix_achat_net::numeric as blg_pa,
         sd.pump as sage_pump, bs.pump as blg_pump, bs.q as blg_qte
    from public.mv_sage_articles_complet s
    join public.mv_blg_articles_complet b on b.part_id = s.blg_part_id
    left join (select upper(btrim(sto_art_num)) as ref, sum(sto_montant)::numeric / nullif(sum(sto_qte), 0)::numeric as pump
                 from sage.stock_depot where sto_qte > 0 group by 1) sd on sd.ref = upper(btrim(s.reference))
    left join (select ps.part_fk, sum(ps.quantity)::numeric as q,
                      (sum(ps.quantity * ps.average_weighted_purchase_price) / nullif(sum(ps.quantity), 0))::numeric as pump
                 from blg.article_part_stock ps join blg.article_warehouse w on w.id = ps.warehouse_fk
                where ps.quantity > 0 and coalesce(w.title, '') !~* 'ctechnique' group by 1) bs on bs.part_fk = b.part_id
   where not coalesce(s.en_sommeil, false)
   order by b.part_id, s.reference;
revoke all on interne.v_article_prix from public, anon, authenticated;

-- ---------------------------------------------------------------------------
create or replace function interne.refresh_alertes_photo(p_nouvelle_photo boolean default false)
returns jsonb language plpgsql security definer set search_path = '' set statement_timeout = '180s'
as $$
declare t0 timestamptz := clock_timestamp(); v_photo integer; v_n integer;
begin
  if not pg_try_advisory_xact_lock(hashtext('refresh_alertes_photo')) then return jsonb_build_object('statut', 'deja_en_cours'); end if;
  select max(id) into v_photo from interne.photo_sage;
  if v_photo is null then return jsonb_build_object('statut', 'sans_photo'); end if;

  drop table if exists pg_temp._ap;
  create temp table _ap on commit drop as
  with c as (
    select p.*, l.id as cur, q.id as qid, q.archive_reason_fk, q.internal_tag as qtag, l.internal_tag as ltag,
           coalesce(l.quantity, 0)::numeric as q, coalesce(l.quantity_invoiced, 0)::numeric as fac,
           coalesce(l.unitary_price, 0)::numeric as pu, coalesce(l.discount, 0)::numeric as rem,
           coalesce(l.unitary_price, 0)::numeric * (1 - coalesce(l.discount, 0)::numeric) as net,
           p.blg_pu * (1 - p.blg_remise) as pnet,
           coalesce(l.last_update, q.last_update) as maj, coalesce(l.last_editor_fk, q.last_editor_fk) as par
      from interne.photo_sage_lignes p
      left join blg.sale_quote q on q.id = p.quote_id
      left join blg.sale_quote_line l on l.id = p.ligne_id
     where p.photo_id = v_photo
  ), d as (
    select c.*, (c.cur is null or coalesce(c.ltag, '') = 'archive') as absente,
           coalesce(c.sage_net, c.pnet) as ref,
           coalesce(c.sage_remise, c.blg_remise) as ref_rem,
           abs(c.net - c.pnet) > 0.02 + abs(c.pnet) * 0.001 as bouge,
           c.sage_net is not null and abs(c.net - c.sage_net) > 0.02 + abs(c.sage_net) * 0.001 as hors_sage
      from c where coalesce(c.qtag, '') <> 'archive' and c.archive_reason_fk is null
  ), prix as (
    select d.*, 'PRIX'::text as controle,
           case when d.rem < 0.0005 and (d.ref_rem > 0.0005 or (d.origine = 'PIECE' and d.pu > d.ref * 1.01)) then 'REMISE_PERDUE'
                when abs(d.rem - d.ref_rem) > 0.0005 then 'REMISE' else 'PRIX' end as nature,
           (d.net - d.ref) * d.q as impact
      from d
     where not d.absente and d.q <> 0
       and ((d.origine = 'LIGNE' and d.hors_sage)
         or (d.origine = 'PIECE' and d.hors_sage and (d.bouge or (d.rem < 0.0005 and d.net > d.sage_net * 1.01 + 0.02)))
         or (d.origine = 'AUCUNE' and d.bouge))
  ), qte as (
    -- ramener la quantité au livré ou à celle de Sage est une correction, pas une alerte
    select d.*, 'QUANTITE'::text, 'QUANTITE'::text, (d.q - d.blg_qte) * d.net
      from d
     where not d.absente and abs(d.q - d.blg_qte) > 0.001 and d.q is distinct from d.sage_qte
       and not (d.blg_livre > 0 and abs(d.q - d.blg_livre) < 0.001)
  ), sup as (
    select d.*, 'LIGNE'::text, 'SUPPRIMEE'::text, -d.blg_qte * d.ref from d where d.absente
  ), t as (select * from prix union all select * from qte union all select * from sup)
  select t.objet, t.ligne_id::text as cle, t.controle, t.nature, t.piece, t.document_id, t.tiers, t.article, t.designation,
         case when t.absente then t.blg_qte else t.q end as qte, t.fac as facture,
         round(case t.controle when 'QUANTITE' then t.sage_qte else t.sage_net end, 4) as valeur_sage,
         round(case t.controle when 'QUANTITE' then t.blg_qte else t.pnet end, 4) as valeur_photo,
         case when t.absente then null else round(case t.controle when 'QUANTITE' then t.q else t.net end, 4) end as valeur_blg,
         round(t.sage_remise, 4) as remise_sage, round(t.blg_remise, 4) as remise_photo, case when t.absente then null else round(t.rem, 4) end as remise_blg,
         round(t.impact, 2) as impact, (t.controle = 'PRIX' and not t.bouge) as avant_photo,
         (select nullif(concat_ws(', ', case when e.livraison is distinct from h.livraison then 'adresse de livraison' end,
                   case when e.client is distinct from h.client then 'client' end, case when e.facturation is distinct from h.facturation then 'client facturé' end,
                   case when e.payeur is distinct from h.payeur then 'payeur' end, case when e.emetteur is distinct from h.emetteur then 'agence' end), '')
            from interne.photo_sage_entetes h join interne.v_entete_blg e on e.quote_id = h.quote_id
           where h.photo_id = v_photo and h.quote_id = t.quote_id) as entete_modifie,
         t.maj as modifie_le,
         coalesce(nullif(btrim(concat_ws(' ', btrim(cp.first_name), btrim(cp.last_name))), ''), u.username) as modifie_par
    from t left join blg.user_user u on u.id = t.par left join blg.partner_base_partner cp on cp.id = u.contact_fk;

  -- Articles : seulement ce qui a changé depuis la photo en s'éloignant de Sage
  insert into _ap
  select 'ARTICLE', a.part_id::text, x.controle, x.controle, null, a.part_id::text, null, a.article, a.designation, v.blg_qte, null,
         round(x.sage, 4), round(x.photo, 4), round(x.cur, 4), null, null, null,
         case when x.controle = 'PUMP' then round((coalesce(x.cur, 0) - coalesce(x.photo, 0)) * v.blg_qte, 2) end, false, null, ap.last_update, null
    from interne.photo_sage_articles a
    join interne.v_article_prix v on v.part_id = a.part_id
    left join blg.article_part ap on ap.id = a.part_id
    cross join lateral (values ('PRIX_VENTE', a.sage_pv, a.blg_pv, v.blg_pv, 0.001), ('PRIX_ACHAT', a.sage_pa, a.blg_pa, v.blg_pa, 0.001),
                               ('PUMP', a.sage_pump, a.blg_pump, v.blg_pump, 0.1)) x(controle, sage, photo, cur, tol)
   where a.photo_id = v_photo and x.photo is not null
     and abs(coalesce(x.cur, 0) - x.photo) > 0.02 + abs(x.photo) * x.tol
     and (x.sage is null or abs(coalesce(x.cur, 0) - x.sage) > 0.02 + abs(x.sage) * x.tol)
     and (x.controle <> 'PUMP' or (v.blg_qte > 0 and (x.sage is null or abs(coalesce(x.cur, 0) - x.sage) > abs(x.photo - x.sage))));

  insert into interne.alertes_photo as z (objet, cle, controle, nature, piece, document_id, tiers, article, designation, qte, facture, valeur_sage, valeur_photo,
         valeur_blg, remise_sage, remise_photo, remise_blg, impact, avant_photo, entete_modifie, modifie_le, modifie_par, empreinte)
  select n.*, concat_ws('|', n.nature, n.valeur_blg, n.remise_blg) from _ap n
  on conflict (objet, cle, controle) do update set
    nature = excluded.nature, piece = excluded.piece, document_id = excluded.document_id, tiers = excluded.tiers, article = excluded.article,
    designation = excluded.designation, qte = excluded.qte, facture = excluded.facture, valeur_sage = excluded.valeur_sage, valeur_photo = excluded.valeur_photo,
    valeur_blg = excluded.valeur_blg, remise_sage = excluded.remise_sage, remise_photo = excluded.remise_photo, remise_blg = excluded.remise_blg,
    impact = excluded.impact, avant_photo = excluded.avant_photo, entete_modifie = excluded.entete_modifie,
    modifie_le = excluded.modifie_le, modifie_par = excluded.modifie_par, empreinte = excluded.empreinte, resolu_le = null,
    premiere_vue = case when z.resolu_le is not null then now() else z.premiere_vue end,
    suivi = case when z.empreinte = excluded.empreinte and z.resolu_le is null then z.suivi end,
    suivi_par = case when z.empreinte = excluded.empreinte and z.resolu_le is null then z.suivi_par end,
    suivi_le = case when z.empreinte = excluded.empreinte and z.resolu_le is null then z.suivi_le end
  where z.resolu_le is not null or (z.empreinte, z.impact, z.facture, z.qte, z.valeur_photo, z.valeur_sage, z.entete_modifie, z.modifie_le)
        is distinct from (excluded.empreinte, excluded.impact, excluded.facture, excluded.qte, excluded.valeur_photo, excluded.valeur_sage, excluded.entete_modifie, excluded.modifie_le);

  if p_nouvelle_photo then
    delete from interne.alertes_photo z where not exists (select 1 from _ap n where n.objet = z.objet and n.cle = z.cle and n.controle = z.controle);
  else
    update interne.alertes_photo z set resolu_le = now()
     where z.resolu_le is null and not exists (select 1 from _ap n where n.objet = z.objet and n.cle = z.cle and n.controle = z.controle);
  end if;

  select count(*) into v_n from interne.alertes_photo where resolu_le is null;
  insert into interne.alertes_photo_etat values (true, now(), extract(milliseconds from clock_timestamp() - t0)::integer + 60000 * extract(minute from clock_timestamp() - t0)::integer)
    on conflict (id) do update set calcule_le = excluded.calcule_le, duree_ms = excluded.duree_ms;
  return jsonb_build_object('statut', 'ok', 'ouvertes', v_n);
end $$;

-- ---------------------------------------------------------------------------
create or replace function interne.prendre_photo_sage(p_libelle text, p_par text)
returns jsonb language plpgsql security definer set search_path = '' set statement_timeout = '180s'
as $$
declare v_id integer; v_import timestamptz; v_t text;
begin
  perform pg_advisory_xact_lock(hashtext('refresh_alertes_photo'));
  select max(publie_at) into v_import from sage.import_lots where statut = 'publie';

  -- copie brute, refaite seulement si Sage a été réimporté depuis
  if v_import is distinct from (select import_sage_le from interne.photo_sage order by id desc limit 1) then
    foreach v_t in array array['activite_non_facturee', 'entete_activite_non_fac', 'bdcf', 'bdcf_commentaires', 'cdf_statut', 'stock_depot',
                               'articles', 'article_bis', 'article_fournisseur', 'nomenclature', 'tiers_complet', 'adresse_livraison'] loop
      execute format('drop table if exists photo_sage.%I', v_t);
      execute format('create table photo_sage.%I as select * from sage.%I', v_t, v_t);
      execute format('alter table photo_sage.%I enable row level security', v_t);
    end loop;
  end if;

  insert into interne.photo_sage (prise_par, libelle, import_sage_le) values (p_par, nullif(btrim(p_libelle), ''), v_import) returning id into v_id;

  -- Commandes clients ouvertes
  insert into interne.photo_sage_lignes
  with l as (
    select l.id, q.id as qid, q.reference as piece, q.document_id, coalesce(rt.intitule, c.company_name) as tiers,
           coalesce(nullif(btrim(l.reference), ''), l.label) as article, upper(btrim(coalesce(l.reference, ''))) as art, l.label, l.external_id,
           coalesce(l.quantity, 0)::numeric as q, coalesce(l.quantity_delivered, 0)::numeric as liv,
           coalesce(l.unitary_price, 0)::numeric as pu, coalesce(l.discount, 0)::numeric as rem
      from blg.sale_quote q
      join blg.sale_quote_line l on l.quote_fk = q.id and l.type = 'part' and coalesce(l.internal_tag, '') <> 'archive'
      left join lateral (select t.intitule, t.numero from public.ref_tiers t where t.blg_id_tiers = q.ordered_by_fk::text order by t.numero limit 1) rt on true
      left join blg.partner_base_partner c on c.id = q.ordered_by_fk
     where q.type = 'sale' and coalesce(q.document_sub_type, '') <> 'service' and q.status_fk in (21, 43, 45, 48)
       and coalesce(q.internal_tag, '') <> 'archive' and q.archive_reason_fk is null and coalesce(rt.numero, '') <> 'DIVBET'
  ), e as (
    select 'sql-' || vl_docnum || '-' || vl_dlno as k, qtevendues as q, vl_cahtbrut / nullif(qtevendues, 0) as pu,
           coalesce(vl_pourcentremise, 0) / 100 as rem, cahtnet / nullif(qtevendues, 0) as net
      from sage.activite_non_facturee where vl_docnum like 'CDC%' and coalesce(qtevendues, 0) <> 0
  ), p as ( -- même article sur les BL et factures de la commande, si un seul prix
    select cdc, art, min(net) as net from (
      select vl_dlpiecebc as cdc, upper(btrim(vl_art_num)) as art, cahtnet / nullif(qtevendues, 0) as net
        from sage.activite_non_facturee where vl_dlpiecebc like 'CDC%'
      union all
      select f.numero_piece_bc, upper(btrim(f.reference_article)), f.montant_ht / nullif(f.quantite, 0)
        from public.facture_lignes f where f.numero_piece_bc in (select distinct piece from l)) z
     where net is not null group by 1, 2 having max(net) - min(net) <= 0.02 + abs(min(net)) * 0.001
  )
  select v_id, l.id, l.qid, 'VENTE', l.piece, l.document_id, l.tiers, l.article, l.label, l.q, l.liv, l.pu, l.rem,
         e.q, e.pu, e.rem, coalesce(e.net, p.net), case when e.k is not null then 'LIGNE' when p.cdc is not null then 'PIECE' else 'AUCUNE' end
    from l left join e on e.k = l.external_id left join p on p.cdc = l.piece and p.art = l.art;

  -- Commandes fournisseurs ouvertes
  insert into interne.photo_sage_lignes
  select v_id, l.id, q.id, 'ACHAT', q.reference, q.document_id, coalesce(c.company_name, s.name), coalesce(nullif(btrim(l.reference), ''), l.label), l.label,
         coalesce(l.quantity, 0), coalesce(l.quantity_delivered, 0), coalesce(l.unitary_price, 0), coalesce(l.discount, 0),
         b.qtevendues, b.al_cahtbrut / nullif(b.qtevendues, 0), coalesce(b.al_pourcentremise, 0) / 100, b.cahtnet / nullif(b.qtevendues, 0),
         case when b.al_docnum is not null then 'LIGNE' else 'AUCUNE' end
    from blg.sale_quote q
    join blg.sale_quote_line l on l.quote_fk = q.id and l.type = 'part' and coalesce(l.internal_tag, '') <> 'archive'
    left join sage.bdcf b on b.al_doctype = '12' and coalesce(b.qtevendues, 0) <> 0 and l.external_id = 'sql-' || b.al_docnum || '-' || b.al_dlno
    left join blg.article_supplier s on s.id = q.supplier_fk
    left join blg.partner_base_partner c on c.id = coalesce(q.supplier_company_fk, s.company_fk)
   where q.type = 'purchase' and q.reference like 'CDF%' and q.status_fk in (14, 20, 50, 51)
     and coalesce(q.internal_tag, '') <> 'archive' and q.archive_reason_fk is null;

  insert into interne.photo_sage_entetes
  select v_id, e.* from interne.v_entete_blg e where e.quote_id in (select quote_id from interne.photo_sage_lignes where photo_id = v_id);

  insert into interne.photo_sage_articles
  select v_id, a.part_id, a.article, a.designation, a.sage_pv, a.blg_pv, a.sage_pa, a.blg_pa, a.sage_pump, a.blg_pump from interne.v_article_prix a;

  update interne.photo_sage set
    nb_ventes = (select count(distinct quote_id) from interne.photo_sage_lignes where photo_id = v_id and objet = 'VENTE'),
    nb_achats = (select count(distinct quote_id) from interne.photo_sage_lignes where photo_id = v_id and objet = 'ACHAT'),
    nb_articles = (select count(*) from interne.photo_sage_articles where photo_id = v_id) where id = v_id;
  analyze interne.photo_sage_lignes;
  perform interne.refresh_alertes_photo(true);
  return (select to_jsonb(p) from interne.photo_sage p where id = v_id);
end $$;

-- ---------------------------------------------------------------------------
create or replace function public.prendre_photo_sage(p_libelle text default null)
returns jsonb language plpgsql security definer set search_path = '' set statement_timeout = '180s' as $$
begin perform interne.verifier_projet_blg(); return interne.prendre_photo_sage(p_libelle, public.current_user_email()); end $$;

create or replace function public.get_alertes_photo_sage()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform interne.verifier_projet_blg();
  return jsonb_build_object(
    'photo', (select to_jsonb(p) from interne.photo_sage p order by id desc limit 1),
    'calcule_le', (select calcule_le from interne.alertes_photo_etat),
    'synchro_blg', (select max(synced_at) from blg.sale_quote),
    'lignes', coalesce((select jsonb_agg(to_jsonb(a) - 'empreinte') from interne.alertes_photo a where a.resolu_le is null or a.resolu_le > now() - interval '30 days'), '[]'::jsonb));
end $$;

create or replace function public.recalculer_alertes_photo()
returns jsonb language plpgsql security definer set search_path = '' set statement_timeout = '180s' as $$
begin perform interne.verifier_projet_blg(); return interne.refresh_alertes_photo(); end $$;

create or replace function public.suivre_alertes_photo(p_objet text, p_controle text, p_cles text[], p_suivi text)
returns integer language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  perform interne.verifier_projet_blg();
  update interne.alertes_photo set suivi = nullif(p_suivi, ''), suivi_par = public.current_user_email(), suivi_le = now()
   where objet = p_objet and controle = p_controle and cle = any (p_cles) and resolu_le is null;
  get diagnostics n = row_count; return n;
end $$;

-- Pastille « Mes alertes » : commandes seulement (les articles se lisent dans l'écran)
create or replace function public.compter_alertes_photo()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform interne.verifier_projet_blg();
  return (select jsonb_build_object('commandes', count(distinct piece), 'remises', count(distinct piece) filter (where nature = 'REMISE_PERDUE'),
                                    'impact', coalesce(sum(impact) filter (where controle = 'PRIX'), 0))
            from interne.alertes_photo where resolu_le is null and suivi is distinct from 'normal' and objet <> 'ARTICLE');
end $$;

revoke all on function interne.refresh_alertes_photo(boolean), interne.prendre_photo_sage(text, text) from public, anon, authenticated;
revoke all on function public.prendre_photo_sage(text), public.get_alertes_photo_sage(), public.recalculer_alertes_photo(),
  public.suivre_alertes_photo(text, text, text[], text), public.compter_alertes_photo() from public, anon;
grant execute on function public.prendre_photo_sage(text), public.get_alertes_photo_sage(), public.recalculer_alertes_photo(),
  public.suivre_alertes_photo(text, text, text[], text), public.compter_alertes_photo() to authenticated;

-- Première photo, puis contrôle toutes les 2 minutes
select interne.prendre_photo_sage('Situation Sage avant bascule', 'a.valanchauskas@cegeclim-energies.com');
select cron.schedule('alertes-photo-sage-2min', '1-59/2 4-21 * * *', 'select interne.refresh_alertes_photo()');
