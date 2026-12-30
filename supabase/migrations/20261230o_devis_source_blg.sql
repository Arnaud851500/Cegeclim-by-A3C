-- Devis lus dans BLG (30/12/2026). Inactif tant que domaines_source « devis » = SAGE.
-- Règle d'Arnaud : tout document de vente BLG alimente les devis, même passé en commande le jour même. La date de commande est gardée
-- sur le devis (numero_piece_bc, date_bc) : « transformé dans la journée » = date_bc = date_devis, à exclure ou non dans les rapports.
-- Le devis est figé à son dernier état avant commande ; s'il est commandé le jour de sa création, il suit le document jusqu'au soir.

-- Lien commande → devis d'origine (historique SAGE).
create table if not exists interne.liens_devis_sage (bc text not null, ref text not null, devis text not null, date_devis date, qte numeric, primary key (bc, ref));
alter table interne.liens_devis_sage enable row level security;
revoke all on interne.liens_devis_sage from public, anon, authenticated;
insert into interne.liens_devis_sage (bc, ref, devis, date_devis, qte)
select distinct on (z.bc, z.ref) z.bc, z.ref, z.de, z.dd, z.q from (
  select upper(coalesce(nullif(btrim(l.dl_piecebc), ''), btrim(l.vl_docnum))) as bc, upper(btrim(coalesce(l.vl_art_num, ''))) as ref, upper(btrim(l.dl_piecede)) as de,
         public.parse_date_sage(l.dl_datede) as dd, sage.to_numeric_safe(l.dl_qtede) as q
    from sage.lien_devis_lignes l where nullif(btrim(l.dl_piecede), '') is not null) z
 where z.bc like 'CDC%' order by z.bc, z.ref, z.dd desc nulls last, z.de
on conflict do nothing;
insert into interne.liens_devis_sage (bc, ref, devis, date_devis)
select bc, '*', min(devis), min(date_devis) from interne.liens_devis_sage where ref <> '*' group by bc having count(distinct devis) = 1
on conflict do nothing;

do $mig$
declare v text; n text;
begin
  v := pg_get_functiondef('interne.completer_commandes_blg()'::regprocedure);
  n := replace(v, '  update interne.bdcf_blg t set al_doref',
$x$  -- Devis d'origine : le document lui-même pour une vente née dans BLG, sinon le lien repris de SAGE.
  with n as (
    select l.id, case when coalesce(l.numero_piece_bc, l.numero_piece) like 'VTE%' then coalesce(l.numero_piece_bc, l.numero_piece) else coalesce(d.devis, d2.devis) end as devis,
           case when coalesce(l.numero_piece_bc, l.numero_piece) like 'VTE%' then coalesce((q.created_at at time zone 'Europe/Paris')::date, l.date_bc) else coalesce(d.date_devis, d2.date_devis) end as dd,
           d.qte
      from interne.activite_lignes_blg l
      left join blg.sale_quote q on q.reference = coalesce(l.numero_piece_bc, l.numero_piece) and q.type = 'sale' and q.reference like 'VTE%'
      left join interne.liens_devis_sage d on d.bc = coalesce(l.numero_piece_bc, l.numero_piece) and d.ref = upper(btrim(l.reference_article))
      left join interne.liens_devis_sage d2 on d2.bc = coalesce(l.numero_piece_bc, l.numero_piece) and d2.ref = '*')
  update interne.activite_lignes_blg t set numero_piece_devis = n.devis, date_devis = n.dd, qte_devis = n.qte
    from n where n.id = t.id and (t.numero_piece_devis, t.date_devis, t.qte_devis) is distinct from (n.devis, n.dd, n.qte);

  update interne.bdcf_blg t set al_doref$x$);
  if n = v then raise exception 'completer_commandes_blg : bloc introuvable'; end if;
  execute n;
  v := pg_get_functiondef('interne.publier_activite_blg()'::regprocedure);
  n := replace(v, 'md5(concat_ws(''|'', l.ligne_hash, l.depot, l.prix_revient_unitaire, l.montant_ttc))', 'md5(concat_ws(''|'', l.ligne_hash, l.depot, l.prix_revient_unitaire, l.montant_ttc, l.numero_piece_devis, l.date_devis))');
  if n = v then raise exception 'publier_activite_blg : empreinte introuvable'; end if;
  execute n;
  -- Factures : même lien.
  v := pg_get_functiondef('interne.refresh_factures_blg()'::regprocedure);
  n := replace(v, '  drop table _fac;

  -- Seuls', '  update public.facture_lignes f set numero_piece_devis = z.devis, date_devis = z.dd
    from (select n.id, case when n.numero_piece_bc like ''VTE%'' then n.numero_piece_bc else coalesce(d.devis, d2.devis) end as devis,
                 case when n.numero_piece_bc like ''VTE%'' then (select (q.created_at at time zone ''Europe/Paris'')::date from blg.sale_quote q where q.reference = n.numero_piece_bc and q.type = ''sale'' limit 1)
                      else coalesce(d.date_devis, d2.date_devis) end as dd
            from _fac n left join interne.liens_devis_sage d on d.bc = n.numero_piece_bc and d.ref = upper(btrim(n.reference_article))
            left join interne.liens_devis_sage d2 on d2.bc = n.numero_piece_bc and d2.ref = ''*'') z
   where z.id = f.id and z.devis is not null and (f.numero_piece_devis, f.date_devis) is distinct from (z.devis, z.dd);
  drop table _fac;

  -- Seuls');
  if n = v then raise exception 'refresh_factures_blg : bloc introuvable'; end if;
  execute n;
end $mig$;

create or replace function interne.refresh_devis_blg() returns jsonb
language plpgsql security definer set search_path to '' set statement_timeout to '300s' as $function$
declare v_n integer; v_avant integer; v_modif integer; v_sup integer; v_jours date[]; d date; m date;
begin
  if (select o.source from public.domaines_source o where o.domaine = 'devis') is distinct from 'BLG' then return jsonb_build_object('statut', 'inactif'); end if;
  if not pg_try_advisory_xact_lock(hashtext('refresh_devis_blg')) then return jsonb_build_object('statut', 'deja_en_cours'); end if;

  create temp table _doc on commit drop as
    select q.id, q.reference, (q.created_at at time zone 'Europe/Paris')::date as cree, case when q.status_fk in (56, 57, 40) then null else q.order_date::date end as commande,
           rt.numero as tiers, coalesce(rt.intitule, cl.company_name, q.title) as nom,
           coalesce(nullif(btrim(q.customer_reference), ''), nullif(btrim(q.title), '')) as ref_client,
           coalesce(co.nom_prenom, nullif(btrim(concat_ws(' ', upper(sp.last_name), sp.first_name)), ''), rt.representant) as collab
      from blg.sale_quote q
      left join interne.v_tiers_partenaire rt on rt.partner_id = q.ordered_by_fk
      left join blg.partner_base_partner cl on cl.id = q.ordered_by_fk
      left join blg.partner_base_partner sp on sp.id = q.salesperson_contact_fk
      left join lateral (select c.nom_prenom from public.ref_collaborateurs c
         where public.collab_key(split_part(sp.last_name, '-', 1)) <> ''
           and strpos(public.collab_key(c.nom_prenom), public.collab_key(split_part(sp.last_name, '-', 1))) > 0
           and strpos(public.collab_key(c.nom_prenom), public.collab_key(sp.first_name)) > 0
         order by coalesce(c.mise_en_sommeil, false), length(c.nom_prenom), c.nom_prenom limit 1) co on true
     where q.type = 'sale' and coalesce(q.document_sub_type, '') <> 'service' and q.reference like 'VTE%'
       and q.created_at >= timestamptz '2026-12-28 00:00 Europe/Paris'
       and q.emitter_fk in (select e.id from interne.v_etablissements_cegeclim e)
       and coalesce(q.internal_tag, '') <> 'archive' and q.archive_reason_fk is null;
  create unique index on _doc (id);

  -- Figé : commandé un autre jour que sa création et déjà connu comme devis.
  create temp table _lig on commit drop as
  with cles as materialized (select distinct on (k.part_id) k.part_id, k.ar_ref from public.v_controle_article_blg_cles k order by k.part_id, k.prio, k.ar_ref),
  pump as materialized (select upper(btrim(s.sto_art_num)) as ref, sum(s.sto_montant) / sum(s.sto_qte) as pu from interne.stock_depot_blg s where s.sto_qte > 0 group by 1),
  art as materialized (select distinct on (upper(btrim(a.art_num))) upper(btrim(a.art_num)) as ref, a.art_prixach as pu from sage.articles a order by 1),
  dep as materialized (select w.id as wid, coalesce(x.dep, btrim(w.title)) as nom from blg.article_warehouse w
      left join (select distinct upper(btrim(s.sto_dep)) cle, btrim(s.sto_dep) dep from sage.stock_depot s) x on x.cle = upper(btrim(w.title))),
  l0 as (
    select md5('blg|DEV|' || l.id)::uuid as id, q.reference as piece, q.cree, q.commande, q.tiers, q.nom, q.ref_client, q.collab, w.nom as depot,
           coalesce(k.ar_ref, nullif(btrim(p.internal_reference), ''), nullif(btrim(p.reference), ''), 'SANS-REFERENCE') as ref, l.label,
           coalesce(l.quantity, 0)::numeric as qte, coalesce(l.unitary_price, 0)::numeric as pu, coalesce(l.discount, 0)::numeric as remise, l.purchase_price::numeric as achat
      from _doc q join blg.sale_quote_line l on l.quote_fk = q.id and coalesce(l.internal_tag, '') <> 'archive'
      left join blg.article_part p on p.id = l.article_fk left join cles k on k.part_id = l.article_fk left join dep w on w.wid = l.issue_from_fk
     where l.type = 'part'
       and not (q.commande > q.cree and exists (select 1 from public.devis_lignes v where v.numero_piece = q.reference and v.source_import = 'blg')))
  select l0.*, round(l0.qte * l0.pu * (1 - l0.remise), 2) as ht,
         round(l0.qte * coalesce(case when upper(l0.ref) ~ '^(PIECESAV|DIVERS)' then l0.achat end, pump.pu, art.pu, l0.achat, 0), 2) as cout, null::text as h
    from l0 left join pump on pump.ref = upper(btrim(l0.ref)) left join art on art.ref = upper(btrim(l0.ref))
   where upper(l0.ref) <> 'DEEE' and coalesce(l0.label, '') !~* '^(deee|[ée]co-contribution)';
  update _lig x set h = md5(concat_ws('|', x.piece, x.cree, x.commande, x.tiers, x.nom, x.ref_client, x.collab, x.depot, x.ref, x.label, x.qte, x.pu, x.remise, x.ht, x.cout));
  create unique index on _lig (id);

  select count(*) into v_n from _lig;
  select count(*) into v_avant from public.devis_lignes v where v.source_import = 'blg';

  -- À retirer : lignes d'un devis encore vivant qui n'existent plus, ou devis archivé dans BLG.
  create temp table _sup on commit drop as
    select v.id, v.date_devis from public.devis_lignes v
     where v.source_import = 'blg' and not exists (select 1 from _lig x where x.id = v.id)
       and not exists (select 1 from _doc q where q.reference = v.numero_piece and q.commande > q.cree);
  if v_avant > 200 and (select count(*) from _sup) > 0.3 * v_avant then raise exception 'Devis BLG : % lignes à retirer sur % - refusé', (select count(*) from _sup), v_avant; end if;

  select array_agg(distinct z.j) into v_jours from (
    select x.cree as j from _lig x left join public.devis_lignes v on v.id = x.id where v.ligne_hash_metier is distinct from x.h
    union select s.date_devis from _sup s) z;
  -- Devis figés commandés depuis : seule la commande est notée.
  update public.devis_lignes v set numero_piece_bc = q.reference, date_bc = q.commande, updated_at = now()
    from _doc q where v.source_import = 'blg' and v.numero_piece = q.reference and q.commande > q.cree and v.date_bc is distinct from q.commande;

  update public.domaines_source set donnees_du = (select max(s.finished_at) from blg.sync_log s where s.table_name = 'sale_quote_line' and s.status = 'ok') where domaine = 'devis';
  if v_jours is null then drop table _doc, _lig, _sup; return jsonb_build_object('statut', 'ok', 'lignes', v_n, 'modifiees', 0); end if;

  perform public.ensure_ref_articles_exist(array(select distinct x.ref from _lig x));
  delete from public.devis_lignes v using _sup s where s.id = v.id;
  get diagnostics v_sup = row_count;
  insert into public.devis_lignes as t (id, ligne_hash, ligne_hash_metier, type_document, numero_piece, numero_piece_devis, numero_tiers_entete, intitule_tiers_entete, numero_tiers_ligne,
      intitule_tiers_ligne, numero_piece_bc, date_bc, date_devis, reference_article, designation, reference, quantite, qte_commandee, pu_ht, remise, pu_net, montant_ht, montant_ttc,
      prix_revient_unitaire, marge_valeur, collaborateur, depot, source_import, imported_at)
  select x.id, 'blg:' || x.id, x.h, 'Devis', x.piece, x.piece, x.tiers, x.nom, x.tiers, x.nom, case when x.commande is not null then x.piece end, x.commande, x.cree, x.ref, x.label, x.ref_client,
         x.qte, x.qte, x.pu, x.remise * 100, round(x.pu * (1 - x.remise), 4), x.ht, round(x.ht * 1.2, 2), x.cout, x.ht - x.cout, x.collab, x.depot, 'blg', now()
    from _lig x
  on conflict (id) do update set (ligne_hash_metier, numero_piece, numero_tiers_entete, intitule_tiers_entete, numero_tiers_ligne, intitule_tiers_ligne, numero_piece_bc, date_bc, date_devis,
      reference_article, designation, reference, quantite, qte_commandee, pu_ht, remise, pu_net, montant_ht, montant_ttc, prix_revient_unitaire, marge_valeur, collaborateur, depot, updated_at)
    = (excluded.ligne_hash_metier, excluded.numero_piece, excluded.numero_tiers_entete, excluded.intitule_tiers_entete, excluded.numero_tiers_ligne, excluded.intitule_tiers_ligne,
      excluded.numero_piece_bc, excluded.date_bc, excluded.date_devis, excluded.reference_article, excluded.designation, excluded.reference, excluded.quantite, excluded.qte_commandee, excluded.pu_ht,
      excluded.remise, excluded.pu_net, excluded.montant_ht, excluded.montant_ttc, excluded.prix_revient_unitaire, excluded.marge_valeur, excluded.collaborateur, excluded.depot, now())
   where t.ligne_hash_metier is distinct from excluded.ligne_hash_metier;
  get diagnostics v_modif = row_count;
  drop table _doc, _lig, _sup;

  -- En-têtes des mois touchés et indicateur des seuls jours touchés ; les cumuls par article suivent au recalcul du matin et de l'après-midi.
  for m in select distinct date_trunc('month', j)::date from unnest(v_jours) j loop
    perform public.refresh_devis_entetes_cache_periode(m, (m + interval '1 month')::date);
  end loop;
  foreach d in array v_jours loop perform public.rebuild_indicateur_focus_journalier_periode(d, d); end loop;
  return jsonb_build_object('statut', 'ok', 'lignes', v_n, 'modifiees', v_modif, 'supprimees', v_sup, 'jours', to_jsonb(v_jours));
end $function$;
revoke all on function interne.refresh_devis_blg() from public, anon, authenticated;
