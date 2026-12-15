-- ============================================================================
-- 20261215_portefeuille_blg_sage_ecarts_valeur.sql
-- Portefeuille BLG ↔ SAGE (ventes) : comparaison des VALEURS en cours, pas
-- seulement des statuts.
-- ----------------------------------------------------------------------------
-- Constat (15/12/2026, ex. CDC176532) : la case « Commande en cours × CDC à
-- livrer » était « Cohérente » alors que BLG et SAGE n'ont pas la même valeur
-- à expédier / facturer :
--   - le « reste BLG » ne comptait que quantity_not_delivered des lignes
--     'part' ; or les lignes non livrables (DEEE, transport, REGULTARIF,
--     gestes commerciaux GCO…, interventions gratuites) ont toujours
--     quantity_not_delivered = 0 dans BLG, alors qu'elles restent en cours
--     sur la CDC SAGE jusqu'à la facture ;
--   - la DEEE (ligne ecoContribution BLG) n'existe pas sur les pièces SAGE.
-- Valeur comparée :
--   BLG  = reste à facturer = Σ (quantité − quantité facturée) × PU × (1 − remise)
--          sur les lignes 'part' et 'ecoContribution' (commentaires exclus) ;
--   SAGE = montant HT en cours = Σ lignes CDC à livrer + PL + BL non facturés
--          (déjà dans sage_montant_en_cours, hors articles REF / FEDEX).
-- Écart décomposé en : DEEE (ligne BLG sans équivalent SAGE), frais / régul
-- (articles TRANSPORT*, REGUL*, GCO*, INTERV*, FRAIS*, PORT* des deux côtés)
-- et articles (le reste : quantités, prix, lignes manquantes).
-- Tolérance : |écart| ≤ 1 € = cohérent (arrondis).
-- Nouveau verdict ECART_VALEUR : une commande au statut cohérent (OK) ou en
-- décalage normal dont la valeur diffère de plus de 1 €. Le verdict d'origine
-- est conservé dans verdict_statut.
-- ============================================================================

alter table public.portefeuille_blg_sage_cache
  add column if not exists blg_reste_facturer_ht numeric,
  add column if not exists blg_deee_ht numeric,
  add column if not exists blg_frais_ht numeric,
  add column if not exists sage_frais_ht numeric,
  add column if not exists ecart_valeur_ht numeric,
  add column if not exists ecart_deee_ht numeric,
  add column if not exists ecart_frais_ht numeric,
  add column if not exists ecart_articles_ht numeric,
  add column if not exists ecart_type text,
  add column if not exists verdict_statut text;

comment on column public.portefeuille_blg_sage_cache.ecart_type is
  'Ventes en cours SAGE (CDC à livrer / PL / BL) : OK (≤ 0,05 €), ARRONDI (≤ 1 €), DEEE, FRAIS, ARTICLES (cause principale de l''écart de valeur BLG − SAGE)';

-- ── Calcul des écarts de valeur ─────────────────────────────────────────────
create or replace function public.maj_portefeuille_blg_sage_ecarts_valeur()
returns integer
language plpgsql
security definer
set search_path to 'public', 'blg', 'sage'
set statement_timeout to '120s'
as $$
declare
  v_n integer;
begin
  with c as materialized (
    select c.reference, c.blg_id, c.sage_montant_en_cours
    from public.portefeuille_blg_sage_cache c
    where c.domaine = 'VENTE'
      and c.blg_id is not null
      and c.situation_code in ('A_LIVRER', 'PL', 'BL')
  ),
  bl as (
    select c.reference,
           sum(v.mt) as b_total,
           sum(v.mt) filter (where v.cat = 'DEEE') as b_deee,
           sum(v.mt) filter (where v.cat = 'FRAIS') as b_frais
    from c
    join blg.sale_quote_line l on l.quote_fk = c.blg_id and l.type in ('part', 'ecoContribution')
    cross join lateral (
      select (greatest(coalesce(l.quantity, 0) - coalesce(l.quantity_invoiced, 0), 0)
              * coalesce(l.unitary_price, 0) * (1 - coalesce(l.discount, 0)))::numeric as mt,
             case
               when l.type = 'ecoContribution' then 'DEEE'
               when upper(coalesce(l.reference, '')) ~ '^(TRANSPORT|REGUL|GCO|INTERV|FRAIS|PORT)' then 'FRAIS'
               else 'ARTICLE'
             end as cat
    ) v
    group by c.reference
  ),
  sf as (
    select x.cdc, sum(coalesce(x.montant_ht, 0)) as s_frais
    from (
      select case when al.type_document = 'Bon de commande' then al.numero_piece else nullif(trim(al.numero_piece_bc), '') end as cdc,
             al.montant_ht
      from public.activite_lignes al
      where al.type_document in ('Bon de commande', 'Préparation de livraison', 'Bon de livraison')
        and upper(coalesce(al.reference_article, '')) ~ '^(TRANSPORT|REGUL|GCO|INTERV|FRAIS|PORT)'
    ) x
    join c on c.reference = x.cdc
    group by x.cdc
  ),
  r as (
    select c.reference,
           round(coalesce(bl.b_total, 0), 2) as b_total,
           round(coalesce(bl.b_deee, 0), 2) as b_deee,
           round(coalesce(bl.b_frais, 0), 2) as b_frais,
           round(coalesce(sf.s_frais, 0), 2) as s_frais,
           round(coalesce(bl.b_total, 0) - coalesce(c.sage_montant_en_cours, 0), 2) as ecart
    from c
    left join bl on bl.reference = c.reference
    left join sf on sf.cdc = c.reference
  ),
  t as (
    select r.*,
           r.b_deee as e_deee,
           round(r.b_frais - r.s_frais, 2) as e_frais,
           round(r.ecart - r.b_deee - (r.b_frais - r.s_frais), 2) as e_art
    from r
  )
  update public.portefeuille_blg_sage_cache p
     set blg_reste_facturer_ht = t.b_total,
         blg_deee_ht = t.b_deee,
         blg_frais_ht = t.b_frais,
         sage_frais_ht = t.s_frais,
         ecart_valeur_ht = t.ecart,
         ecart_deee_ht = t.e_deee,
         ecart_frais_ht = t.e_frais,
         ecart_articles_ht = t.e_art,
         ecart_type = case
           when abs(t.ecart) <= 0.05 then 'OK'
           when abs(t.ecart) <= 1 then 'ARRONDI'
           when abs(t.e_art) > 1 then 'ARTICLES'
           when abs(t.e_frais) > 1 then 'FRAIS'
           when abs(t.e_deee) > 1 then 'DEEE'
           else 'ARRONDI'
         end,
         verdict_statut = coalesce(p.verdict_statut, p.verdict),
         verdict = case
           when coalesce(p.verdict_statut, p.verdict) in ('OK', 'DECALAGE') and abs(t.ecart) > 1 then 'ECART_VALEUR'
           else coalesce(p.verdict_statut, p.verdict)
         end
    from t
   where p.domaine = 'VENTE' and p.reference = t.reference;

  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

revoke all on function public.maj_portefeuille_blg_sage_ecarts_valeur() from public, anon;
grant execute on function public.maj_portefeuille_blg_sage_ecarts_valeur() to authenticated, service_role;

-- ── Branchement dans le recalcul (après les dates souhaitées) ───────────────
do $do$
declare
  v_def text := pg_get_functiondef('public.refresh_portefeuille_blg_sage()'::regprocedure);
  v_old text := 'perform public.maj_portefeuille_blg_sage_dates_livraison();';
begin
  if position('maj_portefeuille_blg_sage_ecarts_valeur' in v_def) > 0 then
    return;
  end if;
  if position(v_old in v_def) = 0 then
    raise exception 'refresh_portefeuille_blg_sage : appel maj_portefeuille_blg_sage_dates_livraison introuvable';
  end if;
  execute replace(v_def, v_old, v_old || E'\n  perform public.maj_portefeuille_blg_sage_ecarts_valeur();');
end
$do$;

-- ── Matrice : sommes des écarts et répartition par cause ────────────────────
create or replace function public.get_portefeuille_blg_sage_matrice(p_agence text default null::text, p_domaine text default 'VENTE'::text, p_reliquats text default 'inclus'::text)
returns jsonb
language sql
stable security definer
set search_path to 'public'
as $function$
  with c as (
    select * from portefeuille_blg_sage_cache
    where domaine = p_domaine
      and (coalesce(p_reliquats, 'inclus') = 'inclus'
           or (p_reliquats = 'masques' and not reliquat_termine)
           or (p_reliquats = 'seuls' and reliquat_termine))
  )
  select jsonb_build_object(
    'domaine', p_domaine,
    'refreshed_at', (select max(refreshed_at) from portefeuille_blg_sage_cache where domaine = p_domaine),
    'blg_synchro', (select max(synced_at) from blg.sale_quote),
    'sage_import', case when p_domaine = 'ACHAT' then (select max(loaded_at) from sage.bdcf) else (select max(imported_at) from activite_lignes) end,
    'agences', coalesce((select jsonb_agg(distinct agence order by agence) from c where agence is not null), '[]'::jsonb),
    'statuts_a_qualifier', case when p_domaine = 'ACHAT'
        then coalesce((select jsonb_agg('S' || status_fk) from blg_statut_achat where a_qualifier), '[]'::jsonb)
        else coalesce((select jsonb_agg('S' || status_fk) from blg_statut_vente where a_qualifier), '[]'::jsonb) end,
    'reliquats', (select jsonb_build_object('nb', count(*), 'reste', round(coalesce(sum(blg_reste_ht), 0), 2))
                  from portefeuille_blg_sage_cache
                  where domaine = p_domaine and reliquat_termine and (p_agence is null or agence = p_agence)),
    'valeurs', (select jsonb_build_object(
                  'nb_compares', count(*) filter (where ecart_type is not null),
                  'nb_egaux', count(*) filter (where ecart_type in ('OK', 'ARRONDI')),
                  'nb_ecarts', count(*) filter (where ecart_type in ('DEEE', 'FRAIS', 'ARTICLES')),
                  'blg_reste_facturer', round(coalesce(sum(blg_reste_facturer_ht), 0), 2),
                  'sage_en_cours', round(coalesce(sum(sage_montant_en_cours) filter (where ecart_type is not null), 0), 2),
                  'ecart', round(coalesce(sum(ecart_valeur_ht), 0), 2),
                  'ecart_deee', round(coalesce(sum(ecart_deee_ht), 0), 2),
                  'ecart_frais', round(coalesce(sum(ecart_frais_ht), 0), 2),
                  'ecart_articles', round(coalesce(sum(ecart_articles_ht), 0), 2),
                  'nb_deee', count(*) filter (where abs(coalesce(ecart_deee_ht, 0)) > 1 and ecart_type in ('DEEE', 'FRAIS', 'ARTICLES')),
                  'nb_frais', count(*) filter (where abs(coalesce(ecart_frais_ht, 0)) > 1 and ecart_type in ('DEEE', 'FRAIS', 'ARTICLES')),
                  'nb_articles', count(*) filter (where abs(coalesce(ecart_articles_ht, 0)) > 1 and ecart_type in ('DEEE', 'FRAIS', 'ARTICLES')))
                from c where (p_agence is null or agence = p_agence)),
    'rows', coalesce((select jsonb_agg(to_jsonb(x) order by x.statut_ordre, x.situation_ordre) from (
       select statut_code, statut_libelle, statut_ordre, situation_code, situation_libelle, situation_ordre, verdict,
              count(*) as nb,
              count(*) filter (where facture_recente) as nb_recent,
              round(sum(blg_montant_ht), 2) as blg_montant_ht,
              round(sum(blg_reste_ht), 2) as blg_reste_ht,
              round(sum(sage_montant_en_cours), 2) as sage_montant_en_cours,
              round(sum(sage_montant_facture), 2) as sage_montant_facture,
              round(coalesce(sum(blg_reste_facturer_ht), 0), 2) as blg_reste_facturer_ht,
              round(coalesce(sum(ecart_valeur_ht), 0), 2) as ecart_valeur_ht
       from c
       where (p_agence is null or agence = p_agence)
       group by 1,2,3,4,5,6,7) x), '[]'::jsonb)
  )
$function$;

-- ── Détail des valeurs par article d'une CDC : en cours SAGE ↔ reste à facturer BLG ──
create or replace function public.get_portefeuille_blg_sage_lignes_valeurs(p_reference text)
returns jsonb
language plpgsql
stable security definer
set search_path to 'public', 'blg', 'sage'
as $function$
declare
  v_ref text := upper(trim(p_reference));
  v jsonb;
begin
  with sl as (
    select upper(trim(coalesce(al.reference_article, ''))) as cle,
           min(al.reference_article) as reference_article,
           min(coalesce(al.designation_article, al.designation)) as designation,
           sum(coalesce(al.quantite, 0)) as qte,
           sum(coalesce(al.montant_ht, 0)) as mt,
           string_agg(distinct al.numero_piece, ', ') as pieces
    from public.activite_lignes al
    where al.type_document in ('Bon de commande', 'Préparation de livraison', 'Bon de livraison')
      and upper(trim(coalesce(al.reference_article, ''))) not in ('REF', 'FEDEX')
      and ((al.type_document = 'Bon de commande' and upper(al.numero_piece) = v_ref)
           or (al.type_document <> 'Bon de commande' and upper(trim(al.numero_piece_bc)) = v_ref))
    group by 1
  ),
  bl as (
    select case when l.type = 'ecoContribution' then 'DEEE' else upper(trim(coalesce(l.reference, ''))) end as cle,
           min(case when l.type = 'ecoContribution' then 'DEEE' else l.reference end) as reference_article,
           min(l.label) as designation,
           bool_or(l.type = 'ecoContribution') as deee,
           sum(coalesce(l.quantity, 0)) as qte,
           sum(coalesce(l.quantity_invoiced, 0)) as qte_facturee,
           sum(greatest(coalesce(l.quantity, 0) - coalesce(l.quantity_invoiced, 0), 0)) as qte_reste,
           sum(greatest(coalesce(l.quantity, 0) - coalesce(l.quantity_invoiced, 0), 0)
               * coalesce(l.unitary_price, 0) * (1 - coalesce(l.discount, 0)))::numeric as mt
    from blg.sale_quote q
    join blg.sale_quote_line l on l.quote_fk = q.id and l.type in ('part', 'ecoContribution')
    where q.type = 'sale' and upper(q.reference) = v_ref
    group by 1
  ),
  x as (
    select coalesce(sl.reference_article, bl.reference_article) as reference_article,
           coalesce(bl.designation, sl.designation) as designation,
           case
             when coalesce(bl.deee, false) then 'DEEE'
             when coalesce(sl.cle, bl.cle) ~ '^(TRANSPORT|REGUL|GCO|INTERV|FRAIS|PORT)' then 'FRAIS'
             else 'ARTICLE'
           end as categorie,
           sl.qte as sage_qte_en_cours,
           round(sl.mt, 2) as sage_montant_en_cours,
           sl.pieces as sage_pieces,
           bl.qte as blg_qte,
           bl.qte_facturee as blg_qte_facturee,
           bl.qte_reste as blg_qte_reste,
           round(bl.mt, 2) as blg_reste_facturer,
           round(coalesce(bl.mt, 0) - coalesce(sl.mt, 0), 2) as ecart
    from sl
    full outer join bl on bl.cle = sl.cle
    where coalesce(sl.qte, 0) <> 0 or coalesce(sl.mt, 0) <> 0 or coalesce(bl.qte_reste, 0) <> 0 or coalesce(bl.mt, 0) <> 0
  )
  select jsonb_build_object(
    'reference', v_ref,
    'lignes', coalesce(jsonb_agg(to_jsonb(x) order by (abs(x.ecart) > 0.05) desc, abs(x.ecart) desc, x.reference_article), '[]'::jsonb)
  ) into v
  from x;
  return v;
end;
$function$;

revoke all on function public.get_portefeuille_blg_sage_lignes_valeurs(text) from public, anon;
grant execute on function public.get_portefeuille_blg_sage_lignes_valeurs(text) to authenticated, service_role;

-- Premier calcul.
select public.maj_portefeuille_blg_sage_ecarts_valeur();
