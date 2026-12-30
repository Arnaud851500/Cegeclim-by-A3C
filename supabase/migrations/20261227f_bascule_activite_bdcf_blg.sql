-- ============================================================================
-- 20261227f — Bascule préparée : tables d'activité et BDCF alimentées par BLG
-- ----------------------------------------------------------------------------
-- INACTIVE tant que public.domaines_source vaut 'SAGE' pour cdc_bl et cdf.
-- Bascule au signal d'Arnaud (cible : 30/12/2026 au plus tôt, 04/01/2027 au plus tard) :
--   select interne.basculer_commandes('BLG');     retour : select interne.basculer_commandes('SAGE');
-- Après bascule :
--   public.activite_lignes : CDC / PL / BL viennent de BLG ; les factures (« Facture avoir
--     (résiduel) ») restent celles de SAGE tant que le domaine « factures » n'est pas migré ;
--   public.activite_entete : complétée par BLG, l'historique et les champs SAGE absents de BLG restent ;
--   sage.bdcf : bons de commande (type 12) de BLG, clés « BLG-… » ; réceptions et factures de SAGE.
-- Un import SAGE qui arrive après la bascule est aussitôt recouvert par BLG.
-- ============================================================================

-- 1. Mémoire SAGE : ce que BLG ne porte pas ------------------------------------------------
create table if not exists interne.couts_sage_commandes (
  piece text not null, ref text not null, cout_unitaire numeric not null, vu_le timestamptz not null default now(),
  primary key (piece, ref));
create table if not exists interne.cdf_sage_commandes (
  cdf text not null, ref text not null, date_livraison date, reference text, vu_le timestamptz not null default now(),
  primary key (cdf, ref));
create table if not exists interne.bdcf_sage_sauvegarde (like sage.bdcf including defaults);
alter table interne.couts_sage_commandes enable row level security;
alter table interne.cdf_sage_commandes enable row level security;
alter table interne.bdcf_sage_sauvegarde enable row level security;
comment on table interne.couts_sage_commandes is 'Dernier coût unitaire SAGE par commande et article : marge des lignes BLG (BLG ne porte pas le coût).';
comment on table interne.cdf_sage_commandes is 'Dernière date de réception et référence SAGE par commande fournisseur et article (BLG ne les porte presque jamais).';

create or replace function interne.memoriser_sage() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if (select o.source from public.domaines_source o where o.domaine = 'cdc_bl') = 'SAGE' then
    -- Dans activite_lignes, prix_revient_unitaire porte le coût TOTAL de la ligne.
    insert into interne.couts_sage_commandes as d (piece, ref, cout_unitaire)
    select btrim(coalesce(nullif(btrim(s.numero_piece_bc), ''), s.numero_piece)), upper(btrim(s.reference_article)),
           round(sum(s.prix_revient_unitaire) / sum(s.quantite), 4)
      from public.activite_lignes s
     where s.source_import = 'sage_import' and s.type_document in ('Bon de commande', 'Préparation de livraison', 'Bon de livraison')
       and s.prix_revient_unitaire is not null and s.quantite > 0 and nullif(btrim(s.reference_article), '') is not null
       and s.numero_piece is not null
     group by 1, 2
    on conflict (piece, ref) do update set cout_unitaire = excluded.cout_unitaire, vu_le = now()
     where d.cout_unitaire is distinct from excluded.cout_unitaire;
  end if;
  if (select o.source from public.domaines_source o where o.domaine = 'cdf') = 'SAGE' then
    insert into interne.cdf_sage_commandes as d (cdf, ref, date_livraison, reference)
    select b.al_docnum, upper(btrim(b.al_art_num)),
           min(case when b.al_dodatelivr not like '%1753%' then public.sage_date_text_to_date(b.al_dodatelivr) end),
           max(nullif(btrim(b.al_doref), ''))
      from sage.bdcf b
     where b.al_doctype = '12' and b.al_pk not like 'BLG-%' and b.al_docnum is not null and nullif(btrim(b.al_art_num), '') is not null
     group by 1, 2
    on conflict (cdf, ref) do update set date_livraison = excluded.date_livraison, reference = excluded.reference, vu_le = now()
     where (d.date_livraison, d.reference) is distinct from (excluded.date_livraison, excluded.reference);
  end if;
end $$;

-- 2. Compléments des images BLG : coût, marge, TTC, référence des CDF ----------------------
create or replace function interne.completer_commandes_blg() returns void
language plpgsql security definer set search_path = '' as $$
begin
  with pump as (
    select upper(btrim(s.sto_art_num)) as ref, sum(s.sto_montant) / sum(s.sto_qte) as pu
      from interne.stock_depot_blg s where s.sto_qte > 0 group by 1
  ), art as (
    select distinct on (upper(btrim(a.art_num))) upper(btrim(a.art_num)) as ref, a.art_prixach as pu from sage.articles a order by 1
  ), n as (
    select l.id, round(l.quantite * coalesce(c.cout_unitaire, pump.pu, art.pu), 2) as cout, round(l.montant_ht * 1.2, 2) as ttc, l.montant_ht
      from interne.activite_lignes_blg l
      left join interne.couts_sage_commandes c on c.piece = coalesce(l.numero_piece_bc, l.numero_piece) and c.ref = upper(btrim(l.reference_article))
      left join pump on pump.ref = upper(btrim(l.reference_article))
      left join art on art.ref = upper(btrim(l.reference_article))
  )
  update interne.activite_lignes_blg t
     set prix_revient_unitaire = n.cout, marge_valeur = n.montant_ht - n.cout, montant_ttc = n.ttc
    from n where n.id = t.id
     and (t.prix_revient_unitaire, t.marge_valeur, t.montant_ttc) is distinct from (n.cout, n.montant_ht - n.cout, n.ttc);

  update interne.bdcf_blg t set al_doref = m.reference
    from interne.cdf_sage_commandes m
   where m.cdf = t.al_docnum and m.ref = upper(btrim(t.al_art_num)) and t.al_doref is null and m.reference is not null;
end $$;

-- 3. Publication dans les tables lues par les écrans --------------------------------------
create or replace function interne.publier_activite_blg() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_cols text; v_n integer; v_modif integer := 0;
begin
  if (select o.source from public.domaines_source o where o.domaine = 'cdc_bl') is distinct from 'BLG' then
    return jsonb_build_object('statut', 'inactif');
  end if;
  if not pg_try_advisory_xact_lock(78412039981) then
    return jsonb_build_object('statut', 'synchro_en_cours');
  end if;
  select count(*) into v_n from interne.activite_lignes_blg;
  if v_n < 1000 then raise exception 'Activité BLG : seulement % lignes, publication refusée', v_n; end if;

  create temp table _pub on commit drop as
    select l.id, md5(concat_ws('|', l.ligne_hash, l.depot, l.prix_revient_unitaire, l.montant_ttc)) as h from interne.activite_lignes_blg l;
  create unique index on _pub (id);
  analyze _pub;

  -- Le déclencheur de la table recalcule un indicateur à chaque instruction : on n'écrit que s'il y a un écart.
  if exists (select 1 from _pub n left join public.activite_lignes t on t.id = n.id where t.ligne_hash is distinct from n.h)
     or exists (select 1 from public.activite_lignes t
                 where t.type_document in ('Bon de commande', 'Préparation de livraison', 'Bon de livraison', 'Bon de retour')
                   and not exists (select 1 from _pub n where n.id = t.id)) then
    perform public.ensure_ref_articles_exist(array(select distinct reference_article from interne.activite_lignes_blg where reference_article is not null));
    perform public.ensure_ref_tiers_exist(array(select distinct numero_tiers_entete from interne.activite_lignes_blg where numero_tiers_entete is not null));
    perform public.ensure_ref_collaborateurs_exist(array(select distinct x.collaborateur from interne.activite_lignes_blg x
      where x.collaborateur is not null and not exists (select 1 from public.ref_collaborateurs r where r.nom_prenom = x.collaborateur)));

    delete from public.activite_lignes t
     where t.type_document in ('Bon de commande', 'Préparation de livraison', 'Bon de livraison', 'Bon de retour')
       and not exists (select 1 from _pub n where n.id = t.id);
    select string_agg(quote_ident(c.column_name), ', ' order by c.ordinal_position) into v_cols
      from information_schema.columns c
     where c.table_schema = 'interne' and c.table_name = 'activite_lignes_blg' and c.column_name not in ('id', 'ligne_hash');
    execute format('insert into public.activite_lignes as t (id, ligne_hash, %1$s)
                    select l.id, n.h, %2$s from interne.activite_lignes_blg l join _pub n on n.id = l.id
                    on conflict (id) do update set (ligne_hash, %1$s) = (excluded.ligne_hash, %3$s)
                     where t.ligne_hash is distinct from excluded.ligne_hash',
                   v_cols,
                   (select string_agg('l.' || x, ', ' order by o) from unnest(string_to_array(v_cols, ', ')) with ordinality u(x, o)),
                   (select string_agg('excluded.' || x, ', ' order by o) from unnest(string_to_array(v_cols, ', ')) with ordinality u(x, o)));
    get diagnostics v_modif = row_count;
  end if;
  drop table _pub;

  -- En-têtes : codes SAGE (1 = CDC, 2 = PL, 3 = BL) ; un champ absent de BLG garde sa valeur SAGE.
  insert into public.activite_entete as t (numero_piece, type_document, reference, date_piece, numero_tiers, intitule_tiers,
    date_livraison, depot_stockage, lieu_livraison, expedition, collaborateur, montant_ht, source_import, imported_at, updated_at)
  select e.numero_piece, case e.type_document when 'Bon de commande' then '1' when 'Préparation de livraison' then '2' else '3' end,
         e.reference, e.date_piece, e.numero_tiers, e.intitule_tiers, e.date_livraison, e.depot_stockage, e.lieu_livraison, e.expedition,
         e.collaborateur, e.montant_ht, 'blg', now(), now()
    from interne.activite_entete_blg e
  on conflict (numero_piece) do update set
    type_document = excluded.type_document, reference = coalesce(excluded.reference, t.reference), date_piece = coalesce(excluded.date_piece, t.date_piece),
    numero_tiers = coalesce(excluded.numero_tiers, t.numero_tiers), intitule_tiers = coalesce(excluded.intitule_tiers, t.intitule_tiers),
    date_livraison = coalesce(excluded.date_livraison, t.date_livraison), depot_stockage = coalesce(excluded.depot_stockage, t.depot_stockage),
    lieu_livraison = coalesce(excluded.lieu_livraison, t.lieu_livraison), expedition = coalesce(excluded.expedition, t.expedition),
    collaborateur = coalesce(excluded.collaborateur, t.collaborateur), montant_ht = excluded.montant_ht, source_import = 'blg', updated_at = now()
  where (t.source_import, t.type_document, t.date_livraison, t.depot_stockage, t.expedition, t.montant_ht, t.collaborateur)
        is distinct from ('blg', excluded.type_document, coalesce(excluded.date_livraison, t.date_livraison), coalesce(excluded.depot_stockage, t.depot_stockage),
                          coalesce(excluded.expedition, t.expedition), excluded.montant_ht, coalesce(excluded.collaborateur, t.collaborateur));
  return jsonb_build_object('statut', 'ok', 'lignes', v_n, 'modifiees', v_modif);
end $$;

create or replace function interne.publier_bdcf_blg() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_n integer;
begin
  if (select o.source from public.domaines_source o where o.domaine = 'cdf') is distinct from 'BLG' then
    return jsonb_build_object('statut', 'inactif');
  end if;
  select count(*) into v_n from interne.bdcf_blg;
  if v_n < 100 then raise exception 'Commandes fournisseurs BLG : seulement % lignes, publication refusée', v_n; end if;
  delete from sage.bdcf t where t.al_doctype = '12'
     and not exists (select 1 from interne.bdcf_blg n where 'BLG-' || n.al_pk = t.al_pk);
  insert into sage.bdcf as t (al_pk, al_docnum, al_doctype, al_ctnum, al_deno, al_doref, al_art_num, al_dldesign, al_dldatebc, al_dodatelivr,
                              qtevendues, qtecommande, qtelivre, al_cahtbrut, cahtnet, cattcnet, loaded_at)
  select 'BLG-' || n.al_pk, n.al_docnum, n.al_doctype, n.al_ctnum, n.al_deno, n.al_doref, n.al_art_num, n.al_dldesign, n.al_dldatebc, n.al_dodatelivr,
         n.qtevendues, n.qtecommande, n.qtecommande - n.qtevendues, n.cahtnet, n.cahtnet, round(n.cahtnet * 1.2, 2), n.loaded_at
    from interne.bdcf_blg n
  on conflict (al_pk) do update set
    al_docnum = excluded.al_docnum, al_ctnum = excluded.al_ctnum, al_deno = excluded.al_deno, al_doref = excluded.al_doref,
    al_art_num = excluded.al_art_num, al_dldesign = excluded.al_dldesign, al_dldatebc = excluded.al_dldatebc, al_dodatelivr = excluded.al_dodatelivr,
    qtevendues = excluded.qtevendues, qtecommande = excluded.qtecommande, qtelivre = excluded.qtelivre, al_cahtbrut = excluded.al_cahtbrut,
    cahtnet = excluded.cahtnet, cattcnet = excluded.cattcnet, loaded_at = excluded.loaded_at
  where (t.al_docnum, t.al_ctnum, t.al_deno, t.al_doref, t.al_art_num, t.al_dldatebc, t.al_dodatelivr, t.qtevendues, t.qtecommande, t.cahtnet)
        is distinct from (excluded.al_docnum, excluded.al_ctnum, excluded.al_deno, excluded.al_doref, excluded.al_art_num, excluded.al_dldatebc,
                          excluded.al_dodatelivr, excluded.qtevendues, excluded.qtecommande, excluded.cahtnet);
  return jsonb_build_object('statut', 'ok', 'lignes', v_n);
end $$;

-- 4. L'interrupteur (aller et retour) -------------------------------------------------------
create or replace function interne.basculer_commandes(p_source text) returns jsonb
language plpgsql security definer set search_path = '' set statement_timeout = '600s' as $$
declare v jsonb;
begin
  if p_source not in ('BLG', 'SAGE') then raise exception 'Source attendue : BLG ou SAGE'; end if;
  perform interne.memoriser_sage();
  if p_source = 'BLG' then
    if (select o.source from public.domaines_source o where o.domaine = 'cdf') = 'SAGE' then
      delete from interne.bdcf_sage_sauvegarde where true;
      insert into interne.bdcf_sage_sauvegarde select * from sage.bdcf b where b.al_doctype = '12' and b.al_pk not like 'BLG-%';
    end if;
    perform interne.refresh_commandes_blg();
    update public.domaines_source set source = 'BLG', modifie_le = now() where domaine in ('cdc_bl', 'cdf');
    v := jsonb_build_object('activite', interne.publier_activite_blg(), 'bdcf', interne.publier_bdcf_blg());
    if v #>> '{activite,statut}' <> 'ok' then raise exception 'Bascule annulée : %', v; end if;
  else
    update public.domaines_source set source = 'SAGE', modifie_le = now() where domaine in ('cdc_bl', 'cdf');
    delete from sage.bdcf where al_doctype = '12' and al_pk like 'BLG-%';
    insert into sage.bdcf select * from interne.bdcf_sage_sauvegarde on conflict (al_pk) do nothing;
    v := jsonb_build_object('activite', (select r.nb_lignes_inserees from public.refresh_activite_lignes_from_sage() r),
                            'entetes', (select r.nb_lignes_upsertees from public.sync_activite_entete_from_sage() r));
  end if;
  return v || jsonb_build_object('source', p_source, 'a_faire', 'select public.sync_sage_to_activite_tables() pour recalculer les indicateurs');
end $$;

revoke all on function interne.memoriser_sage() from public, anon, authenticated;
revoke all on function interne.completer_commandes_blg() from public, anon, authenticated;
revoke all on function interne.publier_activite_blg() from public, anon, authenticated;
revoke all on function interne.publier_bdcf_blg() from public, anon, authenticated;
revoke all on function interne.basculer_commandes(text) from public, anon, authenticated;

-- 5. Branchements (sans effet tant que la source est SAGE) ------------------------------------
do $mig$
declare
  v text;
begin
  -- Image BLG : mémoire SAGE, mode d'expédition SAGE par défaut, compléments, publication.
  v := pg_get_functiondef('interne.refresh_commandes_blg()'::regprocedure);
  if strpos(v, 'publier_activite_blg') = 0 then
    if strpos(v, $a$nullif(btrim(q.delivery_condition), '') as expedition,$a$) = 0 or strpos(v, '  update public.domaines_source') = 0
       or strpos(v, '  drop table _cles') = 0 then raise exception 'refresh_commandes_blg : repère introuvable'; end if;
    v := replace(v, $a$nullif(btrim(q.delivery_condition), '') as expedition,$a$,
      $b$coalesce(nullif(btrim(q.delivery_condition), ''), (select nullif(btrim(ae.expedition), '') from public.activite_entete ae where ae.numero_piece = q.reference)) as expedition,$b$);
    v := replace(v, '  update public.domaines_source', E'  perform interne.memoriser_sage();\n  perform interne.completer_commandes_blg();\n  perform interne.publier_activite_blg();\n  perform interne.publier_bdcf_blg();\n\n  update public.domaines_source');
    execute v;
  end if;

  v := pg_get_functiondef('public.refresh_activite_lignes_from_sage()'::regprocedure);
  if strpos(v, 'publier_activite_blg') = 0 then
    if strpos(v, '    RETURN QUERY SELECT COUNT(*) FROM public.activite_lignes;') = 0 then raise exception 'refresh_activite_lignes_from_sage : repère introuvable'; end if;
    execute replace(v, '    RETURN QUERY SELECT COUNT(*) FROM public.activite_lignes;',
      E'    PERFORM interne.publier_activite_blg();  -- sans effet tant que la source est SAGE\n\n    RETURN QUERY SELECT COUNT(*) FROM public.activite_lignes;');
  end if;

  v := pg_get_functiondef('public.sync_activite_entete_from_sage()'::regprocedure);
  if strpos(v, 'publier_activite_blg') = 0 then
    if strpos(v, '    RETURN QUERY SELECT COUNT(*) FROM public.activite_entete;') = 0 then raise exception 'sync_activite_entete_from_sage : repère introuvable'; end if;
    execute replace(v, '    RETURN QUERY SELECT COUNT(*) FROM public.activite_entete;',
      E'    PERFORM interne.publier_activite_blg();  -- sans effet tant que la source est SAGE\n\n    RETURN QUERY SELECT COUNT(*) FROM public.activite_entete;');
  end if;

  v := pg_get_functiondef('sage.publier_lot_en_attente(boolean)'::regprocedure);
  if strpos(v, 'publier_bdcf_blg') = 0 then
    if strpos(v, '    v_sync := public.sync_sage_to_activite_tables();') = 0 then raise exception 'publier_lot_en_attente : repère introuvable'; end if;
    execute replace(v, '    v_sync := public.sync_sage_to_activite_tables();',
      E'    perform interne.publier_bdcf_blg();  -- sans effet tant que la source est SAGE\n    v_sync := public.sync_sage_to_activite_tables();');
  end if;
end $mig$;
