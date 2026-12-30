-- Factures lues dans BLG (30/12/2026). Inactif tant que domaines_source « factures » = SAGE.
-- Règles : émetteurs CEGECLIM / FMS seulement (CTechnique et Hazia n'ont jamais été dans le compagnon), brouillons et
-- acomptes exclus, DEEE exclue (comme SAGE). Une facture venue de SAGE n'est jamais modifiée ni doublée.
create table if not exists interne.facture_lignes_blg (like public.facture_lignes including defaults);
alter table interne.facture_lignes_blg add primary key (id);
alter table interne.facture_lignes_blg enable row level security;

create or replace function interne.calculer_factures_blg(p_depuis date, p_avec_sage boolean default false, p_couts_sage boolean default true)
returns table (id uuid, numero_piece text, date_facture date, numero_tiers text, intitule text, collaborateur text,
               numero_piece_bc text, date_bc date, numero_piece_bl text, date_bl date, depot text, reference_article text,
               designation text, reference_client text, quantite numeric, qte_commandee numeric, montant_ht numeric, cout numeric)
language plpgsql security definer set search_path to '' set statement_timeout to '180s' as $function$
begin
  return query
  with fac as materialized (
    select i.id as fid, i.reference as piece, i.invoice_date as d_fac, i.ordered_by_fk, i.title, coalesce(rt.numero, '') as tiers,
           coalesce(rt.intitule, cl.company_name, i.title) as nom, em.company_name as emetteur
      from blg.invoice_invoice i
      join blg.partner_base_partner em on em.id = i.emitter_fk
      left join public.ref_tiers rt on rt.blg_id_tiers = i.ordered_by_fk::text
      left join blg.partner_base_partner cl on cl.id = i.ordered_by_fk
     where i.type in ('customerInvoiceDocument', 'customerRefundDocument')
       and i.invoice_date >= p_depuis and i.status_fk <> 36 and not coalesce(i.advance, false)
       and coalesce(i.internal_tag, '') <> 'archive' and i.reference is not null
       and em.company_name !~* 'ctechnique|hazia'
       and (p_avec_sage or not exists (select 1 from public.facture_lignes f
              where f.numero_piece = i.reference and f.source_import is distinct from 'blg'))
  ), cles as materialized (
    select distinct on (k.part_id) k.part_id, k.ar_ref from public.v_controle_article_blg_cles k order by k.part_id, k.prio, k.ar_ref
  ), dep as materialized (
    select w.id as wid, coalesce(d.dep, btrim(w.title)) as nom from blg.article_warehouse w
      left join (select distinct upper(btrim(s.sto_dep)) cle, btrim(s.sto_dep) dep from sage.stock_depot s) d on d.cle = upper(btrim(w.title))
  ), lig as materialized (
    select il.id as lid, f.*, il.line_fk, il.quote_fk, il.article_fk, il.label, il.quantity::numeric as q,
           round((il.quantity * il.unitary_price)::numeric, 2) as ht, il.salesperson_contact_fk,
           coalesce(k.ar_ref, nullif(btrim(p.internal_reference), ''), nullif(btrim(p.reference), ''), nullif(btrim(il.reference), ''), 'SANS-REFERENCE') as ref
      from fac f join blg.invoice_invoice_line il on il.invoice_fk = f.fid
      left join blg.article_part p on p.id = il.article_fk
      left join cles k on k.part_id = il.article_fk
     where il.article_fk is not null or abs(coalesce(il.quantity * il.unitary_price, 0)) >= 0.005
  ), bl as materialized (
    select distinct on (ml.line_fk) ml.line_fk, m.reference as num, (m.created_at at time zone 'Europe/Paris')::date as d, dp.nom as dep_bl
      from blg.movement_movement_line ml join blg.movement_movement m on m.id = ml.movement_fk
      left join dep dp on dp.wid = ml.source_warehouse_fk
     where ml.line_fk in (select lig.line_fk from lig where lig.line_fk is not null)
     order by ml.line_fk, m.created_at desc, m.id desc
  ), com as materialized (
    select sp.id as cid, coalesce(co.nom_prenom, nullif(btrim(concat_ws(' ', upper(sp.last_name), sp.first_name)), '')) as nom_com
      from blg.partner_base_partner sp
      left join lateral (select c.nom_prenom from public.ref_collaborateurs c
         where public.collab_key(split_part(sp.last_name, '-', 1)) <> ''
           and strpos(public.collab_key(c.nom_prenom), public.collab_key(split_part(sp.last_name, '-', 1))) > 0
           and strpos(public.collab_key(c.nom_prenom), public.collab_key(sp.first_name)) > 0
         order by coalesce(c.mise_en_sommeil, false), length(c.nom_prenom), c.nom_prenom limit 1) co on true
     where sp.id in (select lig.salesperson_contact_fk from lig union select q.salesperson_contact_fk from blg.sale_quote q where q.id in (select lig.quote_fk from lig))
  ), pump as materialized (
    select upper(btrim(s.sto_art_num)) as ref, sum(s.sto_montant) / sum(s.sto_qte) as pu
      from interne.stock_depot_blg s where s.sto_qte > 0 group by 1
  ), art as materialized (
    select distinct on (upper(btrim(a.art_num))) upper(btrim(a.art_num)) as ref, a.art_prixach as pu from sage.articles a order by 1
  )
  select md5('blg|FAC|' || l.lid)::uuid, l.piece, l.d_fac, nullif(l.tiers, ''), l.nom, coalesce(c1.nom_com, c2.nom_com),
         q.reference, q.order_date::date, bl.num, bl.d, coalesce(bl.dep_bl, dq.nom), l.ref, l.label,
         coalesce(nullif(btrim(q.customer_reference), ''), nullif(btrim(q.title), '')),
         case when l.ref = 'ZFRAISFACT' then 0 else l.q end, sl.quantity::numeric, l.ht,
         round(l.q * coalesce(case when p_couts_sage then cs.cout_unitaire end,
                              case when upper(l.ref) ~ '^(PIECESAV|DIVERS)' then sl.purchase_price::numeric end,
                              pump.pu, art.pu, sl.purchase_price::numeric, 0), 2)
    from lig l
    left join blg.sale_quote q on q.id = l.quote_fk
    left join blg.sale_quote_line sl on sl.id = l.line_fk
    left join dep dq on dq.wid = sl.issue_from_fk
    left join bl on bl.line_fk = l.line_fk
    left join com c1 on c1.cid = q.salesperson_contact_fk
    left join com c2 on c2.cid = l.salesperson_contact_fk
    left join interne.couts_sage_commandes cs on cs.piece = q.reference and cs.ref = upper(btrim(l.ref))
    left join pump on pump.ref = upper(btrim(l.ref))
    left join art on art.ref = upper(btrim(l.ref))
   where upper(l.ref) <> 'DEEE' and coalesce(l.label, '') !~* '^(deee|[ée]co-contribution)';
end $function$;

create or replace function interne.refresh_factures_blg() returns jsonb
language plpgsql security definer set search_path to '' set statement_timeout to '300s' as $function$
declare v_n integer; v_avant integer; v_modif integer; v_sup integer; v_min date; v_max date;
begin
  if (select o.source from public.domaines_source o where o.domaine = 'factures') is distinct from 'BLG' then
    return jsonb_build_object('statut', 'inactif');
  end if;
  if not pg_try_advisory_xact_lock(78412039981) then return jsonb_build_object('statut', 'synchro_en_cours'); end if;

  create temp table _fac on commit drop as
    select c.*, md5(c::text) as h from interne.calculer_factures_blg('2026-12-28') c;
  select count(*) into v_n from _fac;
  select count(*) into v_avant from public.facture_lignes f where f.source_import = 'blg';
  if v_avant > 50 and v_n < 0.7 * v_avant then raise exception 'Factures BLG : % lignes contre % - publication refusée', v_n, v_avant; end if;

  select min(d), max(d) into v_min, v_max from (
    select n.date_facture d from _fac n left join public.facture_lignes t on t.id = n.id where t.ligne_hash is distinct from n.h
    union all select n.date_bl from _fac n left join public.facture_lignes t on t.id = n.id where t.ligne_hash is distinct from n.h and n.date_bl >= '2026-12-01'
    union all select t.date_facture from public.facture_lignes t where t.source_import = 'blg' and not exists (select 1 from _fac n where n.id = t.id)) z;
  if v_min is null then drop table _fac; return jsonb_build_object('statut', 'ok', 'lignes', v_n, 'modifiees', 0); end if;

  perform public.ensure_ref_articles_exist(array(select distinct f.reference_article from _fac f));
  perform public.ensure_ref_tiers_exist(array(select distinct f.numero_tiers from _fac f where f.numero_tiers is not null));

  delete from public.facture_lignes t where t.source_import = 'blg' and not exists (select 1 from _fac n where n.id = t.id);
  get diagnostics v_sup = row_count;
  insert into public.facture_lignes as t (id, ligne_hash, type_document, numero_piece, numero_tiers_entete, intitule_tiers_entete, numero_tiers_ligne,
      intitule_tiers_ligne, numero_piece_bc, numero_piece_bl, date_facture, date_bc, date_bl, date_livraison, reference_article, designation, reference_client,
      quantite, qte_commandee, qte_livree, montant_ht, montant_ttc, prix_revient_unitaire, marge_valeur, collaborateur, depot, source_import, imported_at)
  select n.id, n.h, 'Facture', n.numero_piece, n.numero_tiers, n.intitule, n.numero_tiers, n.intitule, n.numero_piece_bc, n.numero_piece_bl, n.date_facture, n.date_bc,
         n.date_bl, n.date_bl, n.reference_article, n.designation, n.reference_client, n.quantite, n.qte_commandee, n.quantite, n.montant_ht,
         round(n.montant_ht * 1.2, 2), n.cout, n.montant_ht - n.cout, n.collaborateur, n.depot, 'blg', now()
    from _fac n
  on conflict (id) do update set (ligne_hash, numero_tiers_entete, intitule_tiers_entete, numero_tiers_ligne, intitule_tiers_ligne, numero_piece_bc, numero_piece_bl,
      date_facture, date_bc, date_bl, date_livraison, reference_article, designation, reference_client, quantite, qte_commandee, qte_livree, montant_ht, montant_ttc,
      prix_revient_unitaire, marge_valeur, collaborateur, depot)
    = (excluded.ligne_hash, excluded.numero_tiers_entete, excluded.intitule_tiers_entete, excluded.numero_tiers_ligne, excluded.intitule_tiers_ligne, excluded.numero_piece_bc,
      excluded.numero_piece_bl, excluded.date_facture, excluded.date_bc, excluded.date_bl, excluded.date_livraison, excluded.reference_article, excluded.designation,
      excluded.reference_client, excluded.quantite, excluded.qte_commandee, excluded.qte_livree, excluded.montant_ht, excluded.montant_ttc, excluded.prix_revient_unitaire,
      excluded.marge_valeur, excluded.collaborateur, excluded.depot)
   where t.ligne_hash is distinct from excluded.ligne_hash;
  get diagnostics v_modif = row_count;
  drop table _fac;

  -- Seuls les mois touchés sont recalculés (indicateur_factures_mensuel l'est par les déclencheurs de la table).
  v_min := date_trunc('month', v_min)::date; v_max := (date_trunc('month', v_max) + interval '1 month')::date;
  perform public.refresh_facture_entetes_cache_periode(v_min, v_max);
  perform public.rebuild_indicateur_activite_mensuel_periode(v_min, v_max);
  perform public.rebuild_indicateur_flux_articles_mensuel_periode(v_min, v_max);
  perform public.rebuild_indicateur_focus_journalier_periode(v_min, least(v_max - 1, current_date + 1));
  update public.domaines_source set donnees_du = (select max(s.finished_at) from blg.sync_log s where s.table_name = 'invoice_invoice_line' and s.status = 'ok')
   where domaine = 'factures';
  return jsonb_build_object('statut', 'ok', 'lignes', v_n, 'modifiees', v_modif, 'supprimees', v_sup, 'du', v_min, 'au', v_max);
end $function$;

drop table interne.facture_lignes_blg;
revoke all on function interne.calculer_factures_blg(date, boolean, boolean) from public, anon, authenticated;
revoke all on function interne.refresh_factures_blg() from public, anon, authenticated;
