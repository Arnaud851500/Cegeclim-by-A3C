-- Date de livraison FERME / ESTIMÉE (02/01/2027, demande d'Arnaud)
-- Ligne   : ferme = date de la ligne, sinon date de l'en-tête ; estimée = date initiale de la ligne si pas de ferme.
-- En-tête : ferme = date de l'en-tête, sinon plus proche date ferme des lignes livrables ;
--           estimée = plus proche date initiale des lignes restant à livrer, si aucune ferme.
-- date_livraison = ferme, sinon estimée : reste LA date de calcul de tous les écrans.
set local lock_timeout = '20s';
set local search_path = public;

create or replace function pg_temp.rep(t text, a text, b text) returns text language plpgsql as $f$
begin
  if (length(t) - length(replace(t, a, ''))) / length(a) <> 1 then raise exception 'Motif attendu une fois : %', a; end if;
  return replace(t, a, b);
end $f$;

alter table interne.activite_lignes_blg add column if not exists date_livraison_ferme date, add column if not exists date_livraison_estimee date;
alter table public.activite_lignes     add column if not exists date_livraison_ferme date, add column if not exists date_livraison_estimee date;
alter table interne.activite_entete_blg add column if not exists date_livraison_ferme date, add column if not exists date_livraison_estimee date;
alter table public.activite_entete     add column if not exists date_livraison_ferme date, add column if not exists date_livraison_estimee date;
comment on column public.activite_lignes.date_livraison_ferme is 'Date saisie dans BLG sur la ligne, sinon sur l''en-tête';
comment on column public.activite_lignes.date_livraison_estimee is 'Date de livraison initiale de la ligne BLG, quand il n''y a pas de date ferme';
comment on column public.activite_entete.date_livraison_ferme is 'Date de l''en-tête BLG, sinon plus proche date ferme des lignes livrables';
comment on column public.activite_entete.date_livraison_estimee is 'Plus proche date initiale des lignes restant à livrer, quand il n''y a pas de date ferme';

do $m$
declare d text;
begin
  -- 1. Vues internes
  d := pg_get_viewdef('interne.activite_lignes'::regclass);
  d := pg_temp.rep(d, E'    activite_lignes.designation_article\n', E'    activite_lignes.designation_article,\n    activite_lignes.date_livraison_ferme,\n    activite_lignes.date_livraison_estimee\n');
  d := pg_temp.rep(d, E'    activite_lignes_blg.designation_article\n', E'    activite_lignes_blg.designation_article,\n    activite_lignes_blg.date_livraison_ferme,\n    activite_lignes_blg.date_livraison_estimee\n');
  execute 'create or replace view interne.activite_lignes as ' || d;
  d := pg_get_viewdef('interne.activite_entete'::regclass);
  d := pg_temp.rep(d, E'    activite_entete.updated_at\n', E'    activite_entete.updated_at,\n    activite_entete.date_livraison_ferme,\n    activite_entete.date_livraison_estimee\n');
  d := pg_temp.rep(d, E'    activite_entete_blg.updated_at\n', E'    activite_entete_blg.updated_at,\n    activite_entete_blg.date_livraison_ferme,\n    activite_entete_blg.date_livraison_estimee\n');
  execute 'create or replace view interne.activite_entete as ' || d;

  -- 2. Portefeuille de livraison
  d := pg_get_viewdef('public.v_portefeuille_livraison_lignes'::regclass);
  d := pg_temp.rep(d, ' al.date_livraison,', ' al.date_livraison, al.date_livraison_ferme, al.date_livraison_estimee,');
  d := pg_temp.rep(d, ' b.date_livraison,', ' b.date_livraison, b.date_livraison_ferme, b.date_livraison_estimee,');
  d := pg_temp.rep(d, ' ar.date_livraison,', ' ar.date_livraison, ar.date_livraison_ferme, ar.date_livraison_estimee,');
  d := pg_temp.rep(d, ' AS agence_enlevement', ' AS agence_enlevement,
    tr.date_livraison_ferme,
    tr.date_livraison_estimee,
    case when tr.date_livraison_ferme is not null then ''FERME'' when tr.date_livraison_estimee is not null then ''ESTIMEE'' end as date_livraison_nature,
    ae.date_livraison as date_livraison_entete,
    ae.date_livraison_ferme as date_livraison_entete_ferme,
    ae.date_livraison_estimee as date_livraison_entete_estimee,
    case when ae.date_livraison_ferme is not null then ''FERME'' when ae.date_livraison_estimee is not null then ''ESTIMEE'' end as date_livraison_entete_nature');
  execute 'create or replace view public.v_portefeuille_livraison_lignes as ' || d;

  -- 3. Besoins clients par article (écran Stocks, Quand puis-je livrer)
  d := pg_get_viewdef('public.v_couverture_stock_besoins'::regclass);
  d := pg_temp.rep(d, E'    g.en_periode_figee\n', E'    g.en_periode_figee,\n    ( select case when n.date_livraison_ferme is not null then ''FERME''::text when n.date_livraison_estimee is not null then ''ESTIMEE''::text end from interne.activite_lignes_blg n where n.id = g.id) as date_livraison_nature\n');
  execute 'create or replace view public.v_couverture_stock_besoins as ' || d;
  d := pg_get_functiondef('public.get_couverture_stock_besoins(text[])'::regprocedure);
  d := pg_temp.rep(d, '  NOT COALESCE(dl.arret_appro, false) AND c.d < (CURRENT_DATE + COALESCE(dl.delai_appro_jours, 0))',
    '  NOT COALESCE(dl.arret_appro, false) AND c.d < (CURRENT_DATE + COALESCE(dl.delai_appro_jours, 0)),
  (SELECT CASE WHEN n.date_livraison_ferme IS NOT NULL THEN ''FERME''::text WHEN n.date_livraison_estimee IS NOT NULL THEN ''ESTIMEE''::text END FROM interne.activite_lignes_blg n WHERE n.id = c.id)');
  execute d;

  -- 4. Image des commandes BLG
  d := pg_get_functiondef('interne.refresh_commandes_blg()'::regprocedure);
  d := pg_temp.rep(d, 'coalesce(l.delivery_date_required::date, q.d_liv) as d_liv,',
    'coalesce(l.delivery_date_required::date, q.d_liv, l.delivery_date_initial::date) as d_liv,
           -- Date ferme / estimée (02/01/2027)
           coalesce(l.delivery_date_required::date, q.d_liv) as d_ferme,
           case when coalesce(l.delivery_date_required::date, q.d_liv) is null then l.delivery_date_initial::date end as d_est,
           q.d_liv as d_ent, l.delivery_date_required::date as d_ferme_l, coalesce(l.not_deliverable, false) as nd,');
  d := pg_temp.rep(d, 'order_date as d_piece, d_liv, null::date as d_bl', 'order_date as d_piece, d_liv, d_ferme, d_est, d_ent, d_ferme_l, nd, null::date as d_bl');
  d := pg_temp.rep(d, 'order_date, d_liv, null, dep, q_pl', 'order_date, d_liv, d_ferme, d_est, d_ent, d_ferme_l, nd, null, dep, q_pl');
  d := pg_temp.rep(d, 'bl.d_bl, bl.d_bl, bl.d_bl,', 'bl.d_bl, bl.d_bl, null::date, null::date, null::date, null::date, bl.nd, bl.d_bl,');
  d := pg_temp.rep(d, 'quantite, qte_commandee, date_livraison, remise,', 'quantite, qte_commandee, date_livraison, date_livraison_ferme, date_livraison_estimee, remise,');
  d := pg_temp.rep(d, 'q_cde, d_liv, remise * 100', 'q_cde, d_liv, d_ferme, d_est, remise * 100');
  d := pg_temp.rep(d, 'qte_commandee = excluded.qte_commandee, date_livraison = excluded.date_livraison,',
    'qte_commandee = excluded.qte_commandee, date_livraison = excluded.date_livraison,
    date_livraison_ferme = excluded.date_livraison_ferme, date_livraison_estimee = excluded.date_livraison_estimee,');
  d := pg_temp.rep(d, 'min(a.d_liv) as d_liv,',
    'min(a.d_liv) as d_liv,
           coalesce(min(a.d_ent), min(a.d_ferme_l) filter (where not a.nd), case when bool_and(a.nd) then min(a.d_ferme_l) end) as d_ferme,
           coalesce(min(a.d_est) filter (where not a.nd), min(a.d_est)) as d_est,');
  d := pg_temp.rep(d, 'from (select piece, type_document, ref_client, d_piece, tiers, intitule, d_liv, dep,',
    'from (select piece, type_document, ref_client, d_piece, tiers, intitule, d_liv, d_est, d_ent, d_ferme_l, nd, dep,');
  d := pg_temp.rep(d, '  delete from interne.activite_entete_blg t where',
    '  update _ent set d_est = null where d_ferme is not null;
  update _ent set d_liv = coalesce(d_ferme, d_est, d_liv) where type_document <> ''Bon de livraison'';
  delete from interne.activite_entete_blg t where');
  d := pg_temp.rep(d, 'intitule_tiers, date_livraison, depot_stockage,', 'intitule_tiers, date_livraison, date_livraison_ferme, date_livraison_estimee, depot_stockage,');
  d := pg_temp.rep(d, 'select piece, type_document, ref_client, d_piece, tiers, intitule, d_liv, dep, lieu, expedition, collab, ht, ''blg''',
    'select piece, type_document, ref_client, d_piece, tiers, intitule, d_liv, d_ferme, d_est, dep, lieu, expedition, collab, ht, ''blg''');
  d := pg_temp.rep(d, 'intitule_tiers = excluded.intitule_tiers, date_livraison = excluded.date_livraison,',
    'intitule_tiers = excluded.intitule_tiers, date_livraison = excluded.date_livraison,
    date_livraison_ferme = excluded.date_livraison_ferme, date_livraison_estimee = excluded.date_livraison_estimee,');
  d := pg_temp.rep(d, 't.intitule_tiers, t.date_livraison, t.depot_stockage,', 't.intitule_tiers, t.date_livraison, t.date_livraison_ferme, t.date_livraison_estimee, t.depot_stockage,');
  d := pg_temp.rep(d, 'excluded.date_livraison, excluded.depot_stockage,', 'excluded.date_livraison, excluded.date_livraison_ferme, excluded.date_livraison_estimee, excluded.depot_stockage,');
  execute d;

  -- 5. Publication vers les tables publiques (les lignes suivent les colonnes de l'image)
  d := pg_get_functiondef('interne.publier_activite_blg()'::regprocedure);
  d := pg_temp.rep(d, 'date_livraison, depot_stockage, lieu_livraison, expedition, collaborateur, montant_ht, source_import, imported_at, updated_at)',
    'date_livraison, date_livraison_ferme, date_livraison_estimee, depot_stockage, lieu_livraison, expedition, collaborateur, montant_ht, source_import, imported_at, updated_at)');
  d := pg_temp.rep(d, 'e.date_livraison, e.depot_stockage,', 'e.date_livraison, e.date_livraison_ferme, e.date_livraison_estimee, e.depot_stockage,');
  d := pg_temp.rep(d, 'date_livraison = coalesce(excluded.date_livraison, t.date_livraison),',
    'date_livraison = coalesce(excluded.date_livraison, t.date_livraison),
    date_livraison_ferme = excluded.date_livraison_ferme, date_livraison_estimee = excluded.date_livraison_estimee,');
  d := pg_temp.rep(d, 't.type_document, t.date_livraison, t.depot_stockage,', 't.type_document, t.date_livraison, t.date_livraison_ferme, t.date_livraison_estimee, t.depot_stockage,');
  d := pg_temp.rep(d, 'excluded.type_document, coalesce(excluded.date_livraison, t.date_livraison),',
    'excluded.type_document, coalesce(excluded.date_livraison, t.date_livraison), excluded.date_livraison_ferme, excluded.date_livraison_estimee,');
  execute d;
end $m$;

-- 6. Date du document chargé dans « Quand puis-je livrer ? »
create or replace function public.get_quand_livrer_date_document(p_numero text)
returns jsonb language plpgsql stable security definer set search_path to 'public' as $f$
declare
  v_num text := upper(trim(coalesce(p_numero, '')));
  v_tiers text; v_collab text; v_id bigint; v_ent date; v_ferme date; v_est date; v_sage date;
begin
  if v_num = '' then return null; end if;
  select e.numero_tiers, e.collaborateur into v_tiers, v_collab
    from devis_entetes_cache e where e.numero_piece = v_num order by e.date_devis desc nulls last limit 1;
  if found and ql_peut_voir_tiers(v_tiers, v_collab) then
    select q.id, q.delivery_date_required::date into v_id, v_ent from blg.sale_quote q where q.reference = v_num and q.type = 'sale' limit 1;
    if v_id is not null then
      select min(l.delivery_date_required)::date, min(l.delivery_date_initial)::date into v_ferme, v_est
        from blg.sale_quote_line l
       where l.quote_fk = v_id and l.type = 'part' and coalesce(l.internal_tag, '') <> 'archive' and not coalesce(l.not_deliverable, false);
      v_ferme := coalesce(v_ent, v_ferme);
      if coalesce(v_ferme, v_est) is not null then
        return jsonb_build_object('date', coalesce(v_ferme, v_est), 'nature', case when v_ferme is not null then 'FERME' else 'ESTIMEE' end);
      end if;
    end if;
  end if;
  v_sage := public.get_quand_livrer_devis_date_livraison(v_num);
  return case when v_sage is null then null else jsonb_build_object('date', v_sage, 'nature', null) end;
end $f$;
revoke all on function public.get_quand_livrer_date_document(text) from public, anon;
grant execute on function public.get_quand_livrer_date_document(text) to authenticated, service_role;
