-- ============================================================================
-- 20261204_analyse_ventes_flux_documents.sql — Analyse des ventes & devis :
-- source « Flux de documents », comparaison N-1, mois sans l'année
-- ----------------------------------------------------------------------------
-- Demande d'Arnaud (04/12/2026) : pouvoir lire le flux de documents, c'est-à-dire
-- la reconstitution des CDC — y compris quand il n'y a eu qu'un BL — pour suivre
-- par exemple les quantités expédiées de date à date contre l'année passée, que
-- les références aient déjà été expédiées ou qu'elles soient encore en CDC avec
-- une date de livraison dans la période choisie.
--
--   1. Source « flux » (vue v_av_flux), une ligne par ligne de document :
--        Expédié        = lignes de BL (facturés ou non, retours compris),
--                         lues à la date du BL ;
--        En préparation = lignes de préparation de livraison (PL),
--                         lues à la date de livraison prévue ;
--        À livrer       = lignes de CDC encore en portefeuille,
--                         lues à la date de livraison prévue.
--      La CDC reconstituée est la CDC d'origine ; un BL (ou une PL) sans CDC
--      forme à lui seul sa CDC (origine « BL sans CDC »).
--   2. Dimension « Mois (sans l'année) » (01 janv. … 12 déc.) sur toutes les
--      sources de ventes et le flux : elle permet le tableau année × mois.
--   3. Comparaison N-1 : un filtre de date peut porter « comparer_n1 » ; la
--      période choisie ET la même période un an plus tôt sont alors lues, et la
--      dimension « Période comparée » (N / N-1) les distingue — y compris quand
--      la période est à cheval sur deux années (ex. 15/10 → 14/02).
-- ============================================================================

-- ── 1. Vues ─────────────────────────────────────────────────────────────────
create or replace function public.av_mois_num(d date)
returns text
language sql immutable
as $$
  select case when d is null then null else
    to_char(d, 'MM') || ' ' ||
    (array['janv.','févr.','mars','avr.','mai','juin','juil.','août','sept.','oct.','nov.','déc.'])[extract(month from d)::int]
  end
$$;

-- Lignes brutes du flux de documents
create or replace view public.v_av_flux_base with (security_invoker = true) as
-- Expédié : BL facturés, à la date du BL
select 'Expédié'::text as statut_flux,
       f.date_bl as date_ref,
       f.date_bl as date_expedition,
       f.date_livraison as date_livraison_prevue,
       coalesce(nullif(btrim(f.numero_piece_bc), ''), nullif(btrim(f.numero_piece_bl), ''), f.numero_piece) as numero_cdc,
       case when nullif(btrim(f.numero_piece_bc), '') is null then 'BL sans CDC' else 'CDC' end as origine_cdc,
       case when nullif(btrim(f.numero_piece_bc), '') is null then f.date_bl else coalesce(f.date_bc, f.date_bl) end as date_cdc,
       coalesce(nullif(btrim(f.numero_piece_bl), ''), f.numero_piece) as numero_bl,
       f.numero_piece as numero_facture, f.date_facture,
       f.numero_piece_devis as numero_devis, f.date_devis,
       f.numero_tiers_entete as numero_tiers, f.intitule_tiers_entete as intitule_tiers, f.collaborateur as collab_piece,
       f.depot, f.reference_article, coalesce(nullif(btrim(f.designation_article), ''), f.designation) as designation,
       f.quantite, f.montant_ht, f.marge_valeur as marge
from public.facture_lignes f
where f.date_bl is not null and nullif(btrim(f.reference_article), '') is not null
union all
-- Expédié : BL et retours pas encore facturés
select 'Expédié', coalesce(a.date_bl, a.date_piece), coalesce(a.date_bl, a.date_piece), a.date_livraison,
       coalesce(nullif(btrim(a.numero_piece_bc), ''), a.numero_piece),
       case when nullif(btrim(a.numero_piece_bc), '') is null then 'BL sans CDC' else 'CDC' end,
       case when nullif(btrim(a.numero_piece_bc), '') is null then coalesce(a.date_bl, a.date_piece) else coalesce(a.date_bc, a.date_bl, a.date_piece) end,
       a.numero_piece, null::text, null::date,
       a.numero_piece_devis, a.date_devis,
       a.numero_tiers_entete, a.intitule_tiers_entete, a.collaborateur,
       a.depot, a.reference_article, coalesce(nullif(btrim(a.designation_article), ''), a.designation),
       coalesce(nullif(a.qte_livree, 0), a.quantite), a.montant_ht, a.marge_valeur
from public.activite_lignes a
where a.type_document in ('Bon de livraison', 'Bon de retour')
  and nullif(btrim(a.reference_article), '') is not null
union all
-- En préparation : PL, à la date de livraison prévue
select 'En préparation', coalesce(a.date_livraison, a.date_piece), null::date, a.date_livraison,
       coalesce(nullif(btrim(a.numero_piece_bc), ''), a.numero_piece),
       case when nullif(btrim(a.numero_piece_bc), '') is null then 'BL sans CDC' else 'CDC' end,
       coalesce(a.date_bc, a.date_piece),
       null::text, null::text, null::date,
       a.numero_piece_devis, a.date_devis,
       a.numero_tiers_entete, a.intitule_tiers_entete, a.collaborateur,
       a.depot, a.reference_article, coalesce(nullif(btrim(a.designation_article), ''), a.designation),
       a.quantite, a.montant_ht, a.marge_valeur
from public.activite_lignes a
where a.type_document = 'Préparation de livraison'
  and nullif(btrim(a.reference_article), '') is not null
union all
-- À livrer : CDC en portefeuille, à la date de livraison prévue
select 'À livrer', coalesce(a.date_livraison, a.date_piece), null::date, a.date_livraison,
       a.numero_piece, 'CDC', a.date_piece,
       null::text, null::text, null::date,
       a.numero_piece_devis, a.date_devis,
       a.numero_tiers_entete, a.intitule_tiers_entete, a.collaborateur,
       a.depot, a.reference_article, coalesce(nullif(btrim(a.designation_article), ''), a.designation),
       a.quantite, a.montant_ht, a.marge_valeur
from public.activite_lignes a
where a.type_document = 'Bon de commande'
  and nullif(btrim(a.reference_article), '') is not null;

-- Lignes enrichies (même règle que v_av_ventes : représentant effectif, règle B, agence, familles)
create or replace view public.v_av_flux with (security_invoker = true) as
select
  'FLUX'::text                                        as flux,
  b.statut_flux,
  case when b.statut_flux = 'Expédié' then 'Expédié' else 'Reste à livrer' end as etat_flux,
  case when b.statut_flux <> 'Expédié' and b.date_livraison_prevue < (now() at time zone 'Europe/Paris')::date
       then 'Oui' else 'Non' end                      as en_retard,
  b.origine_cdc,
  b.date_ref,
  to_char(b.date_ref, 'YYYY')                         as annee,
  to_char(b.date_ref, 'YYYY-MM')                      as mois,
  public.av_mois_num(b.date_ref)                      as mois_num,
  b.date_expedition, b.date_livraison_prevue, b.date_cdc, b.date_facture, b.date_devis,
  b.numero_cdc                                        as numero_document,
  b.numero_cdc, b.numero_bl, b.numero_facture, b.numero_devis,
  btrim(b.numero_tiers)                               as code_client,
  coalesce(rt.intitule, b.intitule_tiers)             as nom_client,
  rt.ville                                            as ville_client,
  rt.famille                                          as famille_client,
  k.rep_code                                          as code_representant,
  coalesce(rc.nom_prenom, k.rep_code)                 as representant,
  coalesce(nullif(btrim(rc.agence), ''),
           case when k.na then public.collab_piece_agence(b.collab_piece) end,
           nullif(btrim(rt.agence_rattachement), ''), 'NON AFFECTE') as agence,
  coalesce(nullif(btrim(b.depot), ''), 'NON RENSEIGNE') as depot,
  btrim(b.reference_article)                          as reference_article,
  coalesce(ra.designation, b.designation)             as designation,
  coalesce(nullif(btrim(ra.famille), ''), 'NON RENSEIGNE')          as famille,
  coalesce(nullif(btrim(rf.libelle_famille), ''), ra.famille)       as libelle_famille,
  coalesce(nullif(btrim(rf.famille_macro), ''), 'NON RENSEIGNE')    as famille_macro,
  coalesce(nullif(btrim(ra.marque), ''), 'NON RENSEIGNE')           as marque,
  case when coalesce(ra.hors_statistique, false) then 'Oui' else 'Non' end as hors_statistique,
  coalesce(b.quantite, 0)   as quantite,
  coalesce(b.montant_ht, 0) as montant_ht,
  coalesce(b.marge, 0)      as marge
from public.v_av_flux_base b
left join public.ref_tiers rt on rt.numero = btrim(b.numero_tiers)
cross join lateral (
  select public.tiers_non_affecte(rt.representant::text) as na,
         case when public.tiers_non_affecte(rt.representant::text)
              then coalesce(public.collab_piece_code(b.collab_piece), 'NON AFFECTE')
              else upper(btrim(rt.representant)) end as rep_code
) k
left join public.v_av_collaborateurs rc on rc.cle = upper(k.rep_code)
left join public.ref_articles ra on ra.reference_article = btrim(b.reference_article)
left join public.ref_familles rf on rf.famille = ra.famille;

grant select on public.v_av_flux_base, public.v_av_flux to authenticated;

-- Mois sans l'année sur les sources de ventes et de devis (colonne ajoutée en fin de vue)
do $$
declare v_def text;
begin
  if not exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'v_av_ventes' and column_name = 'mois_num') then
    v_def := rtrim(pg_get_viewdef('public.v_av_ventes'::regclass), E'; \n');
    v_def := regexp_replace(v_def, E'\n   FROM ', E',\n    public.av_mois_num(b.date_ref) AS mois_num\n   FROM ');
    execute 'create or replace view public.v_av_ventes with (security_invoker = true) as ' || v_def;
    execute 'create or replace view public.v_av_factures with (security_invoker = true) as select * from public.v_av_ventes where flux = ''FACTURE''';
    execute 'create or replace view public.v_av_bl with (security_invoker = true) as select * from public.v_av_ventes where flux = ''BL''';
    execute 'create or replace view public.v_av_cdc with (security_invoker = true) as select * from public.v_av_ventes where flux = ''CDC''';
  end if;
  if not exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'v_av_devis' and column_name = 'mois_num') then
    v_def := rtrim(pg_get_viewdef('public.v_av_devis'::regclass), E'; \n');
    v_def := regexp_replace(v_def, E'\n   FROM ', E',\n    public.av_mois_num(d.date_devis) AS mois_num\n   FROM ');
    execute 'create or replace view public.v_av_devis with (security_invoker = true) as ' || v_def;
  end if;
end $$;

-- ── 2. Catalogue ────────────────────────────────────────────────────────────
insert into public.analyse_sources (code, libelle, description, icone, vue, date_libelle, famille, ordre) values
  ('flux', 'Flux de documents (CDC reconstituées)',
   'Ce qui a été expédié (BL, à la date du BL) et ce qui reste à livrer (CDC et préparations, à la date de livraison prévue). Un BL sans CDC compte comme sa propre CDC.',
   '🔄', 'v_av_flux', 'Date d''expédition ou de livraison prévue', 'ventes', 35)
on conflict (code) do update set libelle = excluded.libelle, description = excluded.description, icone = excluded.icone,
  vue = excluded.vue, date_libelle = excluded.date_libelle, famille = excluded.famille, ordre = excluded.ordre, actif = true;

delete from public.analyse_champs where source = 'flux';

-- Champs repris des BL (dimensions, filtres de documents, mesures)
insert into public.analyse_champs (source, code, libelle, groupe, role, type, expr, marge, description, ordre, valeurs_requete)
select 'flux', c.code,
       case c.code when 'numero_document' then 'N° de CDC (reconstituée)'
                   when 'date_ref' then 'Date d''expédition ou de livraison prévue'
                   when 'nb_documents' then 'Nombre de CDC'
                   when 'quantite' then 'Quantité (expédiée + à livrer)'
                   when 'montant_ht' then 'CA HT (expédié + à livrer)'
                   else c.libelle end,
       c.groupe, c.role, c.type, c.expr, c.marge,
       case c.code when 'nb_documents' then 'CDC reconstituées distinctes (un BL sans CDC compte pour une).' else c.description end,
       c.ordre, c.valeurs_requete
from public.analyse_champs c
where c.source = 'bl' and c.code not in ('date_cdc', 'mois_num', 'periode_comparee');

insert into public.analyse_champs (source, code, libelle, groupe, role, type, ordre, description, valeurs_requete) values
  ('flux', 'statut_flux', 'Statut dans le flux', 'Flux', 'dimension', 'liste', 175,
   'Expédié (BL) ; En préparation (PL) ; À livrer (CDC en portefeuille).',
   $L$select unnest(array['Expédié','En préparation','À livrer'])$L$),
  ('flux', 'etat_flux', 'Expédié / reste à livrer', 'Flux', 'dimension', 'liste', 176,
   'Expédié ; Reste à livrer (préparations + CDC en portefeuille).',
   $L$select unnest(array['Expédié','Reste à livrer'])$L$),
  ('flux', 'origine_cdc', 'Origine de la CDC', 'Flux', 'dimension', 'liste', 177,
   'CDC ; BL sans CDC (le BL forme sa propre CDC).',
   $L$select unnest(array['CDC','BL sans CDC'])$L$),
  ('flux', 'en_retard', 'En retard (date de livraison dépassée)', 'Flux', 'dimension', 'liste', 178,
   'Oui : reste à livrer dont la date de livraison prévue est passée.',
   $L$select unnest(array['Oui','Non'])$L$),
  ('flux', 'date_cdc', 'Date de la CDC', 'Document', 'filtre', 'date', 220, 'Date du BL pour un BL sans CDC.', null),
  ('flux', 'date_expedition', 'Date d''expédition (BL)', 'Document', 'filtre', 'date', 205, null, null),
  ('flux', 'date_livraison_prevue', 'Date de livraison prévue', 'Document', 'filtre', 'date', 206, null, null);

insert into public.analyse_champs (source, code, libelle, groupe, role, type, expr, marge, ordre, description) values
  ('flux', 'qte_expediee', 'Quantité expédiée', 'Mesures', 'mesure', 'nombre',
   'sum(case when statut_flux = ''Expédié'' then quantite else 0 end)', false, 301, 'Lignes de BL (retours déduits).'),
  ('flux', 'qte_a_livrer', 'Quantité à livrer', 'Mesures', 'mesure', 'nombre',
   'sum(case when statut_flux <> ''Expédié'' then quantite else 0 end)', false, 302, 'CDC en portefeuille et préparations, à leur date de livraison prévue.'),
  ('flux', 'ca_expedie', 'CA HT expédié', 'Mesures', 'mesure', 'montant',
   'sum(case when statut_flux = ''Expédié'' then montant_ht else 0 end)', false, 311, null),
  ('flux', 'ca_a_livrer', 'CA HT à livrer', 'Mesures', 'mesure', 'montant',
   'sum(case when statut_flux <> ''Expédié'' then montant_ht else 0 end)', false, 312, null);

-- Mois sans l'année et période comparée (toutes les sources)
delete from public.analyse_champs where code in ('mois_num', 'periode_comparee');
insert into public.analyse_champs (source, code, libelle, groupe, role, type, ordre, description)
select s.code, 'mois_num', 'Mois (sans l''année)', 'Période', 'dimension', 'texte', 21,
       '01 janv. … 12 déc. : à croiser avec l''année pour comparer les mêmes mois d''une année sur l''autre.'
from public.analyse_sources s;
insert into public.analyse_champs (source, code, libelle, groupe, role, type, ordre, description)
select s.code, 'periode_comparee', 'Période comparée (N / N-1)', 'Période', 'dimension', 'texte', 5,
       'N = la période choisie ; N-1 = la même période un an plus tôt (case « Comparer à N-1 »).'
from public.analyse_sources s;

-- Analyses prêtes à l'emploi
delete from public.analyse_modeles where created_by = 'compagnon' and source = 'flux';
insert into public.analyse_modeles (nom, description, source, definition, partage, ordre, created_by) values
  ('Flux : quantités N vs N-1 par mois', 'Expédié + à livrer (date de livraison prévue), période choisie contre la même période un an plus tôt, en tableau mois par mois.',
   'flux', $J${"dimensions":["periode_comparee","mois_num"],"mesures":["quantite","qte_expediee","qte_a_livrer"],"filtres":[{"champ":"date_ref","operateur":"periode","valeur":"annee_en_cours","valeur2":"","valeurs":[],"comparer_n1":true},{"champ":"hors_statistique","operateur":"est","valeur":"Non","valeur2":"","valeurs":[]}],"tri":[],"top":null,"sous_totaux":false,"part_ca":false,"affichage":{"mode":"croise","colonne":"mois_num","mesure":"quantite"}}$J$::jsonb,
   true, 45, 'compagnon'),
  ('Flux : quantités par famille macro, N vs N-1', 'Graphe en barres : quantités (expédié + à livrer) par famille macro, période N contre N-1.',
   'flux', $J${"dimensions":["famille_macro","periode_comparee"],"mesures":["quantite","qte_expediee","qte_a_livrer"],"filtres":[{"champ":"date_ref","operateur":"periode","valeur":"annee_en_cours","valeur2":"","valeurs":[],"comparer_n1":true},{"champ":"hors_statistique","operateur":"est","valeur":"Non","valeur2":"","valeurs":[]}],"tri":[],"top":null,"sous_totaux":false,"part_ca":false,"affichage":{"mode":"graphe","colonne":"famille_macro","mesure":"quantite","graphe":"barres"}}$J$::jsonb,
   true, 46, 'compagnon');

-- ── 3. Exécution : comparaison N-1 et période comparée ─────────────────────
create or replace function public.analyse_executer(p_source text, p_dimensions text[], p_mesures text[], p_filtres jsonb DEFAULT '[]'::jsonb, p_tri jsonb DEFAULT '[]'::jsonb, p_top integer DEFAULT NULL::integer, p_sous_totaux boolean DEFAULT true, p_forcer boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
 SET work_mem TO '64MB'
AS $function$
declare
  v_src      public.analyse_sources%rowtype;
  v_marge    boolean := public.analyse_voir_marge();
  v_per      record;
  v_dims     jsonb;
  v_mes      jsonb;
  v_dim_cols text;
  v_mes_cols text;
  v_nb_dims  int;
  v_where    text := 'true';
  v_group    text := '';
  v_order    text := '';
  v_sql      text;
  v_plan     json;
  v_cout     numeric;
  v_alerte   jsonb := null;
  v_lignes   jsonb;
  v_st       jsonb := '[]'::jsonb;
  v_total    jsonb;
  v_nb       int;
  v_limite   int;
  v_debut    timestamptz := clock_timestamp();
  v_rollup   boolean;
  v_all_mask int;
  f          jsonb;
  t          jsonb;
  v_type     text;
  v_role     text;
  v_flag     boolean;
  v_cond     text;
  v_cond_n1  text;
  v_cond_n   text := 'true';   -- conditions des filtres de date comparés, période N seule
  v_from     text;
  v_sens     text;
  c_cout_lourd    constant numeric := 1500000;
  c_cout_bloquant constant numeric := 25000000;
  c_limite_max    constant int := 20000;
begin
  if not public.analyse_autorise() then
    raise exception 'Écran « Analyse des ventes & devis » non ouvert pour ce compte.';
  end if;

  select * into v_src from public.analyse_sources where code = p_source and actif;
  if not found then raise exception 'Source inconnue : %', p_source; end if;

  if v_src.famille = 'devis' and not exists (
       select 1 from public.analyse_devis_transfo_etat where refreshed_at > now() - interval '6 hours') then
    perform public.refresh_analyse_devis_transfo();
  end if;

  select jsonb_agg(jsonb_build_object('code', c.code, 'libelle', c.libelle, 'type', c.type) order by x.ord),
         string_agg(format('%I', c.code), ', ' order by x.ord),
         count(*)
    into v_dims, v_dim_cols, v_nb_dims
  from unnest(coalesce(p_dimensions, '{}')) with ordinality x(code, ord)
  join public.analyse_champs c on c.source = p_source and c.code = x.code and c.role = 'dimension'
  where v_marge or not c.marge;
  v_nb_dims := coalesce(v_nb_dims, 0);
  if v_nb_dims <> coalesce(cardinality(p_dimensions), 0) then
    raise exception 'Regroupement inconnu ou non autorisé.';
  end if;

  select jsonb_agg(jsonb_build_object('code', c.code, 'libelle', c.libelle, 'type', c.type) order by x.ord),
         string_agg(c.expr || ' as ' || format('%I', c.code), ', ' order by x.ord)
    into v_mes, v_mes_cols
  from unnest(coalesce(p_mesures, '{}')) with ordinality x(code, ord)
  join public.analyse_champs c on c.source = p_source and c.code = x.code and c.role = 'mesure';
  if exists (select 1 from unnest(coalesce(p_mesures, '{}')) x(code)
             left join public.analyse_champs c on c.source = p_source and c.code = x.code and c.role = 'mesure'
             where c.code is null or (c.marge and not v_marge)) then
    raise exception 'Mesure inconnue ou non autorisée (la marge dépend d''un droit dédié).';
  end if;
  if v_mes_cols is null and v_nb_dims = 0 then
    raise exception 'Choisissez au moins un regroupement ou une mesure.';
  end if;

  for f in select * from jsonb_array_elements(coalesce(p_filtres, '[]'::jsonb)) loop
    select type, role, marge into v_type, v_role, v_flag
    from public.analyse_champs where source = p_source and code = f ->> 'champ';
    if v_type is null or v_role = 'mesure' or (v_flag and not v_marge) then
      raise exception 'Filtre sur un champ inconnu : %', f ->> 'champ';
    end if;
    v_cond := public.requeteur_condition(v_type, f ->> 'champ', f);
    if v_cond is not null then
      -- Comparaison N-1 : la même condition appliquée à la date décalée d'un an
      if v_type = 'date' and coalesce((f ->> 'comparer_n1')::boolean, false) then
        v_cond_n1 := replace(v_cond, format('%I', f ->> 'champ'), format('((%I + interval ''1 year'')::date)', f ->> 'champ'));
        v_cond_n  := v_cond_n || ' and ' || v_cond;
        v_cond    := format('((%s) or (%s))', v_cond, v_cond_n1);
      end if;
      v_where := v_where || ' and ' || v_cond;
    end if;
  end loop;

  select * into v_per from public.suivi_perimetre();
  if not coalesce(v_per.illimite, false) then
    v_where := v_where || format(' and upper(btrim(code_representant)) = any (%L::text[])', coalesce(v_per.codes, '{}'));
  end if;

  -- Source : la vue, enrichie de la période comparée (N / N-1)
  v_from := format('(select v.*, case when %s then ''N'' else ''N-1'' end as periode_comparee from public.%I v) s', v_cond_n, v_src.vue);

  for t in select * from jsonb_array_elements(coalesce(p_tri, '[]'::jsonb)) loop
    if (t ->> 'champ') = any (coalesce(p_dimensions, '{}')) or (t ->> 'champ') = any (coalesce(p_mesures, '{}')) then
      v_sens := case when lower(t ->> 'sens') = 'desc' then 'desc nulls last' else 'asc nulls last' end;
      v_order := v_order || case when v_order = '' then '' else ', ' end || format('%I %s', t ->> 'champ', v_sens);
    end if;
  end loop;
  if v_order = '' then
    v_order := coalesce(v_dim_cols, '1');
  end if;

  v_limite := least(greatest(coalesce(p_top, c_limite_max), 1), c_limite_max);
  v_rollup := v_nb_dims >= 2 and p_top is null and coalesce(p_sous_totaux, true);
  v_all_mask := (1 << v_nb_dims) - 1;

  if v_nb_dims = 0 then
    v_sql := format('select %s, 0 as _g from %s where %s', v_mes_cols, v_from, v_where);
  else
    v_group := case when v_rollup then format('rollup (%s)', v_dim_cols)
                    else format('grouping sets ((%s), ())', v_dim_cols) end;
    v_sql := format('select %s%s, grouping(%s) as _g from %s where %s group by %s',
                    v_dim_cols, case when v_mes_cols is null then '' else ', ' || v_mes_cols end,
                    v_dim_cols, v_from, v_where, v_group);
  end if;

  execute 'explain (format json) ' || v_sql into v_plan;
  v_cout := (v_plan -> 0 -> 'Plan' ->> 'Total Cost')::numeric;
  if v_cout > c_cout_bloquant then
    v_alerte := jsonb_build_object('niveau', 'bloquant',
      'message', 'Analyse beaucoup trop lourde. Réduisez la période ou ajoutez un filtre (client, agence, famille…).');
  elsif v_cout > c_cout_lourd then
    v_alerte := jsonb_build_object('niveau', 'lourd',
      'message', 'Analyse lourde : elle peut prendre jusqu''à 30 secondes. Une période plus courte ou un filtre (client, agence, famille…) la rendra plus rapide.');
  end if;
  if v_alerte is not null and ((v_alerte ->> 'niveau') = 'bloquant' or not p_forcer) then
    return jsonb_build_object('dimensions', coalesce(v_dims, '[]'::jsonb), 'mesures', coalesce(v_mes, '[]'::jsonb),
      'lignes', '[]'::jsonb, 'sous_totaux', '[]'::jsonb, 'total', null, 'nb', 0, 'tronque', false,
      'executee', false, 'alerte', v_alerte, 'estimation', jsonb_build_object('cout', round(v_cout)),
      'duree_ms', round(extract(epoch from clock_timestamp() - v_debut) * 1000));
  end if;

  execute 'drop table if exists _analyse_res';
  execute format('create temp table _analyse_res on commit drop as %s', v_sql);

  if v_nb_dims = 0 then
    execute format('select jsonb_build_array(%s) from _analyse_res limit 1',
                   (select string_agg(format('%I', x), ', ') from unnest(p_mesures) x))
      into v_total;
    v_lignes := '[]'::jsonb; v_nb := 0;
  else
    execute format('select coalesce(jsonb_agg(jsonb_build_array(%s) order by rn), ''[]''::jsonb) from (select *, row_number() over (order by %s) rn from _analyse_res where _g = 0 order by %s limit %s) q',
                   v_dim_cols || case when v_mes_cols is null then '' else ', ' || (select string_agg(format('%I', x), ', ') from unnest(p_mesures) x) end,
                   v_order, v_order, v_limite + 1)
      into v_lignes;
    v_nb := jsonb_array_length(v_lignes);
    if v_nb > v_limite then v_lignes := v_lignes - v_limite; end if;

    if v_mes_cols is not null then
      execute format('select jsonb_build_array(%s) from _analyse_res where _g = %s limit 1',
                     (select string_agg(format('%I', x), ', ') from unnest(p_mesures) x), v_all_mask)
        into v_total;
    end if;

    if v_rollup then
      execute format('select coalesce(jsonb_agg(jsonb_build_array(%s, _g)), ''[]''::jsonb) from (select * from _analyse_res where _g <> 0 and _g <> %s limit %s) q',
                     v_dim_cols || case when v_mes_cols is null then '' else ', ' || (select string_agg(format('%I', x), ', ') from unnest(p_mesures) x) end,
                     v_all_mask, c_limite_max)
        into v_st;
    end if;
  end if;

  return jsonb_build_object(
    'dimensions', coalesce(v_dims, '[]'::jsonb),
    'mesures', coalesce(v_mes, '[]'::jsonb),
    'lignes', v_lignes,
    'sous_totaux', coalesce(v_st, '[]'::jsonb),
    'total', v_total,
    'nb', least(v_nb, v_limite),
    'tronque', v_nb > v_limite and p_top is null,
    'limite', v_limite,
    'executee', true,
    'alerte', v_alerte,
    'perimetre_limite', not coalesce(v_per.illimite, false),
    'estimation', jsonb_build_object('cout', round(v_cout)),
    'duree_ms', round(extract(epoch from clock_timestamp() - v_debut) * 1000));
end;
$function$;
grant execute on function public.analyse_executer(text, text[], text[], jsonb, jsonb, int, boolean, boolean) to authenticated;
