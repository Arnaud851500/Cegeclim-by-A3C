-- ============================================================================
-- 20261228b — Onglet « Corrections à faire » de l’écran Portefeuille BLG ↔ SAGE
-- ----------------------------------------------------------------------------
-- Reprend dans le compagnon le classeur Corrections_BLG_avant_bascule.xlsx :
--   VENTES      lignes de commande client livrées en partie et mal reprises
--   TERMINEES   commandes fournisseurs « Terminées » dans BLG, ouvertes dans SAGE
--   DEPOTS      commandes dont le dépôt BLG n'est pas celui de SAGE
--   A_VERIFIER  autres articles avec plus de quantité dans BLG que dans SAGE
--   ACHATS      lignes de commande fournisseur reçues en partie et mal reprises
--   RECEPTIONS  réceptions BLG sans lien avec une commande
-- Recalcul toutes les 15 minutes et sur demande. Une anomalie qui disparaît est
-- gardée avec sa date de correction. Lecture seule de BLG et de SAGE.
-- Le calcul s'arrête de lui-même quand les commandes passent en source BLG
-- (public.domaines_source) : la comparaison avec SAGE n'a alors plus de sens.
-- ============================================================================
create table if not exists interne.corrections_blg (
  theme text not null, cle text not null,
  piece text, document_id text, tiers text, article text, designation text, ligne_id bigint,
  qte_blg numeric, qte_sage numeric, en_trop numeric, detail jsonb not null default '{}',
  premiere_vue timestamptz not null default now(), corrige_le timestamptz,
  suivi text check (suivi in ('en_cours', 'non_concerne')), suivi_par text, suivi_le timestamptz,
  primary key (theme, cle)
);
create table if not exists interne.corrections_blg_etat (
  id boolean primary key default true check (id), calcule_le timestamptz, duree_ms integer, arrete boolean not null default false
);
alter table interne.corrections_blg enable row level security;
alter table interne.corrections_blg_etat enable row level security;
revoke all on interne.corrections_blg, interne.corrections_blg_etat from anon, authenticated;

create or replace function interne.refresh_corrections_blg()
returns jsonb language plpgsql security definer set search_path = '' set statement_timeout = '180s'
as $$
declare t0 timestamptz := clock_timestamp(); v_n integer; v_anc integer;
begin
  if not pg_try_advisory_xact_lock(hashtext('refresh_corrections_blg')) then
    return jsonb_build_object('statut', 'deja_en_cours');
  end if;
  if exists (select 1 from public.domaines_source where domaine in ('cdc_bl', 'cdf') and source <> 'SAGE') then
    insert into interne.corrections_blg_etat (id, arrete) values (true, true) on conflict (id) do update set arrete = true;
    return jsonb_build_object('statut', 'arrete');
  end if;

  create temp table _k on commit drop as
    select distinct on (part_id) part_id, upper(btrim(ar_ref)) as ref
      from public.v_controle_article_blg_cles order by part_id, prio, ar_ref;
  create unique index on _k (part_id);

  -- ---- Commandes clients : lignes BLG avec un reste à livrer ----
  create temp table _v on commit drop as
    select q.reference as p, q.document_id as doc, coalesce(rt.intitule, c.company_name) as tiers, l.id,
           coalesce(k.ref, upper(btrim(coalesce(nullif(btrim(a.internal_reference), ''), a.reference)))) as ref, l.label,
           coalesce(l.quantity, 0)::numeric as q, coalesce(l.quantity_delivered, 0)::numeric as liv,
           coalesce(l.quantity_invoiced, 0)::numeric as fac, l.quantity_not_delivered::numeric as reste,
           coalesce(l.unitary_price, 0)::numeric as pu, coalesce(l.discount, 0)::numeric as rem, w.title as depot
      from blg.sale_quote q
      join blg.sale_quote_line l on l.quote_fk = q.id and l.type = 'part'
      join blg.article_part a on a.id = l.article_fk
      left join _k k on k.part_id = l.article_fk
      left join public.ref_tiers rt on rt.blg_id_tiers = q.ordered_by_fk::text
      left join blg.partner_base_partner c on c.id = q.ordered_by_fk
      left join blg.article_warehouse w on w.id = l.issue_from_fk
     where q.type = 'sale' and coalesce(q.document_sub_type, '') <> 'service'
       and q.status_fk in (21, 43, 45, 48)
       and coalesce(q.internal_tag, '') <> 'archive' and q.archive_reason_fk is null
       and coalesce(l.internal_tag, '') <> 'archive' and not coalesce(l.not_deliverable, false)
       and l.quantity_not_delivered > 0 and coalesce(rt.numero, '') <> 'DIVBET';
  create temp table _sv on commit drop as
    select case when type_document = 'Bon de commande' then numero_piece else coalesce(numero_piece_bc, numero_piece) end as p,
           upper(btrim(reference_article)) as ref, sum(quantite)::numeric as q,
           mode() within group (order by depot) as depot
      from public.activite_lignes where type_document in ('Bon de commande', 'Préparation de livraison') group by 1, 2;
  create temp table _gv on commit drop as
    select v.p, v.ref, min(v.doc) as doc, min(v.tiers) as tiers, min(v.label) as label, sum(v.reste) as reste,
           coalesce(max(s.q), 0) as sage, count(*) filter (where v.liv > 0) as np
      from _v v left join _sv s on s.p = v.p and s.ref = v.ref group by 1, 2;

  -- ---- Commandes fournisseurs ----
  create temp table _a on commit drop as
    select q.reference as p, q.document_id as doc, l.id,
           coalesce(k.ref, upper(btrim(coalesce(nullif(btrim(a.internal_reference), ''), a.reference)))) as ref, l.label,
           coalesce(l.quantity, 0)::numeric as q, coalesce(l.quantity_delivered, 0)::numeric as liv,
           coalesce(l.quantity_invoiced, 0)::numeric as fac, coalesce(l.quantity_not_delivered, 0)::numeric as reste, q.status_fk as st
      from blg.sale_quote q
      join blg.sale_quote_line l on l.quote_fk = q.id and l.type = 'part'
      join blg.article_part a on a.id = l.article_fk
      left join _k k on k.part_id = l.article_fk
     where q.type = 'purchase' and coalesce(q.internal_tag, '') <> 'archive'
       and coalesce(l.internal_tag, '') <> 'archive' and not coalesce(l.not_deliverable, false)
       and (q.status_fk in (14, 20, 50, 51)
            or (q.status_fk = 30 and q.reference in (select al_docnum from sage.bdcf where al_doctype = '12')));
  create temp table _sa on commit drop as
    select b.al_docnum as p, upper(btrim(b.al_art_num)) as ref, sum(b.qtevendues)::numeric as q
      from sage.bdcf b where b.al_doctype = '12' group by 1, 2;
  create temp table _ga on commit drop as
    select a.p, a.ref, sum(a.reste) as reste, coalesce(max(s.q), 0) as sage,
           coalesce(sum(a.reste) filter (where a.liv > 0), 0) as rp
      from _a a left join _sa s on s.p = a.p and s.ref = a.ref
     where a.st <> 30 and a.reste > 0 group by 1, 2;
  create temp table _frs on commit drop as
    select upper(btrim(ct_num)) as code, max(ct_intitule) as nom from sage.tiers_complet group by 1;

  create temp table _n on commit drop as
    -- 1. Livraisons partielles mal reprises
    select 'VENTES'::text as theme, v.id::text as cle, v.p as piece, v.doc as document_id, v.tiers, v.ref as article,
           v.label as designation, v.id::bigint as ligne_id, g.reste as qte_blg, g.sage as qte_sage,
           case when g.reste > g.sage + 0.001 then v.reste else 0 end as en_trop,
           jsonb_build_object('quantite', v.q, 'livre', v.liv, 'facture', v.fac, 'remise', round(v.rem, 4),
             'remise_correcte', case when v.liv > 0 then round(greatest(1 - v.q * (1 - v.rem) / v.liv, 0), 4) end, 'pu', v.pu,
             'valeur_seule', g.reste <= g.sage + 0.001) as detail
      from _v v join _gv g on g.p = v.p and g.ref = v.ref
     where v.liv > 0 and (g.reste > g.sage + 0.001
        -- quantité juste, mais remise artificielle : le reste à livrer est presque gratuit
        or (g.reste = g.sage and v.rem >= 0.8 and v.q * (1 - v.rem) / v.liv between 0.4 and 1.005))
    union all
    -- 5. Autres écarts de quantité
    select 'A_VERIFIER', g.p || '|' || g.ref, g.p, g.doc, g.tiers, g.ref, g.label, null, g.reste, g.sage, g.reste - g.sage, '{}'
      from _gv g where g.np = 0 and g.reste > g.sage + 0.001
    union all
    -- 4. Dépôts différents
    select 'DEPOTS', v.p || '|' || v.depot || '|' || s.depot, v.p, min(v.doc), min(v.tiers), null, null, null, null, null, null,
           jsonb_build_object('depot_blg', btrim(v.depot), 'depot_sage', btrim(s.depot), 'lignes', count(*))
      from _v v join _sv s on s.p = v.p and s.ref = v.ref
     where nullif(btrim(v.depot), '') is not null and nullif(btrim(s.depot), '') is not null
       and public.rappro_norm_depot(v.depot) is distinct from public.rappro_norm_depot(s.depot)
     group by v.p, v.depot, s.depot
    union all
    -- 3. Commandes fournisseurs terminées à tort
    select 'TERMINEES', b.al_docnum || '|' || b.al_dlno, b.al_docnum, d.doc, coalesce(f.nom, b.al_ctnum), b.al_art_num, ltrim(b.al_dldesign, '*'), null,
           (select sum(a.reste) from _a a where a.p = b.al_docnum and a.ref = upper(btrim(b.al_art_num))), b.qtevendues, null,
           jsonb_build_object('ht', b.cahtnet, 'reference', b.al_doref, 'date', public.sage_date_text_to_date(b.al_dodatelivr))
      from sage.bdcf b
      join (select q.reference as p, min(q.document_id) as doc from blg.sale_quote q
             where q.type = 'purchase' and q.status_fk = 30 and coalesce(q.internal_tag, '') <> 'archive' group by 1) d on d.p = b.al_docnum
      left join _frs f on f.code = upper(btrim(b.al_ctnum))
     where b.al_doctype = '12'
    union all
    -- 6. Réceptions partielles mal reprises
    select 'ACHATS', a.id::text, a.p, a.doc, coalesce(f.nom, fr.code), a.ref, a.label, a.id, g.reste, g.sage, a.reste,
           jsonb_build_object('quantite', a.q, 'recu', a.liv, 'facture', a.fac, 'apres', g.reste - g.rp)
      from _a a join _ga g on g.p = a.p and g.ref = a.ref
      left join lateral (select max(upper(btrim(b.al_ctnum))) as code from sage.bdcf b where b.al_docnum = a.p or b.al_dlpiecebc = a.p) fr on true
      left join _frs f on f.code = fr.code
     where a.st <> 30 and a.liv > 0 and a.reste > 0 and g.reste > g.sage + 0.001
    union all
    -- 7. Réceptions sans lien avec une commande
    select 'RECEPTIONS', ml.id::text, m.reference, null, pp.company_name, coalesce(k.ref, a.reference), ltrim(li.des, '*'), null, ml.quantity::numeric, null, null,
           jsonb_build_object('date', (m.created_at at time zone 'Europe/Paris')::date, 'depot', w.title, 'reference', b.doref,
             'commande', coalesce(b.bc, b.cdf),
             'nature', case when li.bc is not null then 'Lien à refaire'
                            when upper(coalesce(k.ref, a.reference)) = 'TRANSPORT' or upper(coalesce(k.ref, a.reference)) like 'REGUL%' then 'Transport ou régularisation'
                            when coalesce(b.bc, b.cdf) is not null then 'Article absent de la commande'
                            else 'Réception sans commande' end)
      from (select al_docnum, max(substring(al_doref from 'CDF\d{6}')) as cdf, max(nullif(al_dlpiecebc, '')) as bc, max(al_doref) as doref
              from sage.bdcf where al_doctype = '13' group by 1) b
      join blg.movement_movement m on m.reference = b.al_docnum and m.movement_type_fk = 201
      join blg.movement_movement_line ml on ml.movement_fk = m.id and ml.line_fk is null
      join blg.article_part a on a.id = ml.article_fk
      left join _k k on k.part_id = ml.article_fk
      left join blg.article_warehouse w on w.id = ml.destination_warehouse_fk
      left join blg.partner_base_partner pp on pp.id = m.partner_fk
      left join lateral (select max(nullif(s.al_dlpiecebc, '')) as bc, max(s.al_dldesign) as des from sage.bdcf s
                          where s.al_docnum = m.reference and upper(btrim(s.al_art_num)) = coalesce(k.ref, upper(btrim(a.reference)))) li on true;

  select count(*) into v_n from _v;
  if v_n < 1000 or (select count(*) from _sv) < 1000 or (select count(*) from _sa) < 100 then
    raise exception 'Corrections BLG : données SAGE ou BLG incomplètes, calcul précédent conservé';
  end if;

  update interne.corrections_blg c set corrige_le = now()
   where c.corrige_le is null and not exists (select 1 from _n n where n.theme = c.theme and n.cle = c.cle);
  insert into interne.corrections_blg as c (theme, cle, piece, document_id, tiers, article, designation, ligne_id, qte_blg, qte_sage, en_trop, detail)
  select distinct on (theme, cle) theme, cle, piece, document_id, tiers, article, designation, ligne_id, qte_blg, qte_sage, en_trop, detail from _n
  on conflict (theme, cle) do update set
    piece = excluded.piece, document_id = excluded.document_id, tiers = excluded.tiers, article = excluded.article,
    designation = excluded.designation, ligne_id = excluded.ligne_id, qte_blg = excluded.qte_blg, qte_sage = excluded.qte_sage,
    en_trop = excluded.en_trop, detail = excluded.detail, corrige_le = null;
  select count(*) into v_anc from interne.corrections_blg where corrige_le is null;
  insert into interne.corrections_blg_etat (id, calcule_le, duree_ms, arrete)
  values (true, now(), (extract(epoch from clock_timestamp() - t0) * 1000)::int, false)
  on conflict (id) do update set calcule_le = excluded.calcule_le, duree_ms = excluded.duree_ms, arrete = false;
  return jsonb_build_object('statut', 'ok', 'ouvertes', v_anc, 'ms', (extract(epoch from clock_timestamp() - t0) * 1000)::int);
end $$;
revoke all on function interne.refresh_corrections_blg() from public, anon, authenticated;

-- ---- Accès depuis l'écran (droit Projet BLG) ----
create or replace function interne.verifier_projet_blg() returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.user_page_access u where u.email = public.current_user_email() and u.can_projetblg) then
    raise exception 'Accès réservé au projet BLG' using errcode = '42501';
  end if;
end $$;
revoke all on function interne.verifier_projet_blg() from public, anon, authenticated;

create or replace function public.get_corrections_blg()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform interne.verifier_projet_blg();
  return jsonb_build_object(
    'etat', (select to_jsonb(e) from interne.corrections_blg_etat e),
    'synchro_blg', (select max(synced_at) from blg.sale_quote),
    'lignes', coalesce((select jsonb_agg(to_jsonb(c) order by c.theme, c.piece, c.article, c.cle) from interne.corrections_blg c), '[]'::jsonb));
end $$;

create or replace function public.recalculer_corrections_blg()
returns jsonb language plpgsql security definer set search_path = '' set statement_timeout = '180s' as $$
begin
  perform interne.verifier_projet_blg();
  return interne.refresh_corrections_blg();
end $$;

create or replace function public.suivre_correction_blg(p_theme text, p_cles text[], p_suivi text)
returns integer language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  perform interne.verifier_projet_blg();
  update interne.corrections_blg set suivi = nullif(p_suivi, ''), suivi_par = public.current_user_email(), suivi_le = now()
   where theme = p_theme and cle = any (p_cles);
  get diagnostics n = row_count;
  return n;
end $$;

revoke all on function public.get_corrections_blg(), public.recalculer_corrections_blg(), public.suivre_correction_blg(text, text[], text) from public, anon;
grant execute on function public.get_corrections_blg(), public.recalculer_corrections_blg(), public.suivre_correction_blg(text, text[], text) to authenticated;

select cron.schedule('corrections-blg-15min', '9-59/15 4-21 * * *', 'select interne.refresh_corrections_blg();');
