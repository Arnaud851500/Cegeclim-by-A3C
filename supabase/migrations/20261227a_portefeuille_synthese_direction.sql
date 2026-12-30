-- 27/12/2026 — Portefeuille BLG ↔ SAGE : contrôle de VALEUR du volet Achats + synthèse direction.
--  1. colonne sage_valeur_ht : reste à recevoir SAGE (bons de commande fournisseurs, sans les BLF) ;
--  2. maj_portefeuille_blg_sage_ecarts_valeur_achats() : reste à recevoir BLG ↔ SAGE par CDF, appelée en fin
--     de refresh_portefeuille_blg_sage_achats(). Reste BLG = quantité non reçue × prix d'achat ; pour les lignes
--     non livrables (frais, régul, prestations, « non livré » toujours à 0 dans BLG) = quantité non facturée.
--     Tolérance : 1 € ou 0,01 % du montant (arrondis de prix unitaire sur les grosses commandes) ;
--  3. matrice : le bloc « valeurs » compare au reste à recevoir SAGE pour les achats ;
--  4. get_synthese_direction_portefeuilles() et get_synthese_direction_stock() : bandeau de l'écran.

alter table public.portefeuille_blg_sage_cache add column if not exists sage_valeur_ht numeric;

create or replace function public.maj_portefeuille_blg_sage_ecarts_valeur_achats()
returns integer
language plpgsql
security definer
set search_path to 'public', 'blg', 'sage'
set statement_timeout to '120s'
as $function$
declare
  v_n integer;
begin
  with c as materialized (
    select reference, blg_id from public.portefeuille_blg_sage_cache
    where domaine = 'ACHAT' and situation_code = 'A_RECEVOIR'
  ),
  sg as (
    select b.al_docnum as reference, round(sum(coalesce(b.cahtnet, 0)), 2) as mt
    from sage.bdcf b
    where b.al_doctype = '12'
    group by 1
  ),
  bl as (
    select l.quote_fk,
           round(sum((case when coalesce(l.not_deliverable, false)
                           then greatest(coalesce(l.quantity, 0) - coalesce(l.quantity_invoiced, 0), 0)
                           else coalesce(l.quantity_not_delivered, 0) end)
                     * coalesce(l.purchase_price, 0))::numeric, 2) as mt
    from blg.sale_quote_line l
    where l.type = 'part' and l.quote_fk in (select blg_id from c where blg_id is not null)
    group by 1
  ),
  t as (
    select c.reference, c.blg_id,
           coalesce(sg.mt, 0) as s,
           coalesce(bl.mt, 0) as b,
           coalesce(bl.mt, 0) - coalesce(sg.mt, 0) as e
    from c
    left join sg on sg.reference = c.reference
    left join bl on bl.quote_fk = c.blg_id
  )
  update public.portefeuille_blg_sage_cache p
     set sage_valeur_ht       = t.s,
         blg_reste_facturer_ht = case when t.blg_id is null then null else t.b end,
         ecart_valeur_ht      = case when t.blg_id is null then null else t.e end,
         ecart_deee_ht        = case when t.blg_id is null then null else 0 end,
         ecart_frais_ht       = case when t.blg_id is null then null else 0 end,
         ecart_articles_ht    = case when t.blg_id is null then null else t.e end,
         ecart_type = case
           when t.blg_id is null then null
           when abs(t.e) <= 0.05 then 'OK'
           when abs(t.e) <= greatest(1, 0.0001 * abs(t.s)) then 'ARRONDI'
           else 'ARTICLES'
         end,
         verdict_statut = coalesce(p.verdict_statut, p.verdict),
         verdict = case
           when t.blg_id is not null
                and coalesce(p.verdict_statut, p.verdict) in ('OK', 'DECALAGE')
                and abs(t.e) > greatest(1, 0.0001 * abs(t.s)) then 'ECART_VALEUR'
           else coalesce(p.verdict_statut, p.verdict)
         end
    from t
   where p.domaine = 'ACHAT' and p.reference = t.reference;

  get diagnostics v_n = row_count;
  return v_n;
end;
$function$;

-- Branchement dans les fonctions existantes (reste du corps inchangé).
do $do$
declare
  v_def text;
  v_new text;
begin
  v_def := pg_get_functiondef('public.refresh_portefeuille_blg_sage_achats()'::regprocedure);
  if position('maj_portefeuille_blg_sage_ecarts_valeur_achats' in v_def) = 0 then
    v_new := replace(v_def,
      'return jsonb_build_object(''rows'', v_n + v_m, ''refreshed_at'', now());',
      'perform public.maj_portefeuille_blg_sage_ecarts_valeur_achats();' || chr(10) ||
      '  return jsonb_build_object(''rows'', v_n + v_m, ''refreshed_at'', now());');
    if v_new = v_def then raise exception 'refresh_portefeuille_blg_sage_achats : point d''insertion introuvable'; end if;
    execute v_new;
  end if;

  v_def := pg_get_functiondef('public.get_portefeuille_blg_sage_matrice(text,text,text)'::regprocedure);
  if position('sage_valeur_ht' in v_def) = 0 then
    v_new := replace(v_def,
      'sum(sage_montant_en_cours) filter (where ecart_type is not null)',
      'sum(coalesce(sage_valeur_ht, sage_montant_en_cours)) filter (where ecart_type is not null)');
    if v_new = v_def then raise exception 'get_portefeuille_blg_sage_matrice : expression introuvable'; end if;
    execute v_new;
  end if;
end;
$do$;

-- Synthèse direction : portefeuilles clients et fournisseurs (toutes agences), lue dans le cache de l'écran.
create or replace function public.get_synthese_direction_portefeuilles()
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public', 'pg_temp'
as $function$
begin
  if not exists (
    select 1 from public.user_page_access u
    where lower(u.email) = lower(public.current_user_email())
      and (coalesce(u.can_projetblg, false) or coalesce(u.can_autorisation, false))
  ) then
    raise exception 'Accès refusé : droit Projet BLG requis' using errcode = '42501';
  end if;

  return (
    with c as (
      select p.domaine,
             coalesce(p.sage_valeur_ht, p.sage_montant_en_cours, 0) as sage,
             coalesce(p.blg_reste_facturer_ht, 0) - coalesce(p.ecart_deee_ht, 0) as blg,
             coalesce(p.ecart_deee_ht, 0) as deee,
             coalesce(p.blg_reste_ht, 0) as reste,
             -- Dans le portefeuille SAGE
             (p.statut_code <> 'SANS_CDC'
              and ((p.domaine = 'VENTE' and p.situation_code in ('A_LIVRER', 'PL', 'BL'))
                or (p.domaine = 'ACHAT' and p.situation_code = 'A_RECEVOIR'))) as dans_sage,
             p.blg_id is not null as dans_blg,
             (p.statut_code = 'SANS_CDC') as sans_cdc,
             (upper(trim(coalesce(p.numero_tiers, ''))) = 'DIVBET') as divbet,
             p.reliquat_termine,
             -- Encore ouverte dans BLG alors que plus rien n'est en cours dans SAGE
             (not p.archivee and p.blg_id is not null
              and ((p.domaine = 'VENTE' and p.statut_code in ('S21', 'S43', 'S45', 'S48') and p.situation_code in ('FACTUREE', 'SOLDEE', 'ABSENTE') and p.verdict = 'A_CORRIGER')
                or (p.domaine = 'ACHAT' and p.statut_code in ('S20', 'S50', 'S51') and p.situation_code <> 'A_RECEVOIR'))
              and abs(coalesce(p.blg_reste_ht, 0)) > 1) as blg_seul,
             (coalesce(p.verdict_statut, p.verdict) = 'A_CORRIGER') as statut_ko,
             -- « À facturer » dans BLG (donc tout livré) alors que SAGE a encore des lignes à livrer
             (p.domaine = 'VENTE' and p.statut_code = 'S45' and p.situation_code = 'A_LIVRER') as a_facturer_ko,
             -- Écart de valeur hors DEEE (absente des pièces SAGE, donc normale)
             (p.verdict = 'ECART_VALEUR' and abs(coalesce(p.ecart_valeur_ht, 0) - coalesce(p.ecart_deee_ht, 0)) > 1) as ecart_ko
      from public.portefeuille_blg_sage_cache p
    ),
    a as (
      select d.domaine,
             count(*) filter (where dans_sage) as sage_nb,
             coalesce(sum(sage) filter (where dans_sage), 0) as sage_ht,
             count(*) filter (where (dans_sage and dans_blg) or (blg_seul and not divbet)) as blg_nb,
             coalesce(sum(blg) filter (where dans_sage and dans_blg), 0)
               + coalesce(sum(reste) filter (where blg_seul and not divbet), 0) as blg_ht,
             count(*) filter (where dans_sage and dans_blg and ecart_ko) as ecart_nb,
             coalesce(sum(blg - sage) filter (where dans_sage and dans_blg), 0) as ecart_ht,
             count(*) filter (where blg_seul and not divbet) as blg_seul_nb,
             coalesce(sum(reste) filter (where blg_seul and not divbet), 0) as blg_seul_ht,
             count(*) filter (where dans_sage and not dans_blg) as absent_nb,
             coalesce(sum(sage) filter (where dans_sage and not dans_blg), 0) as absent_ht,
             count(*) filter (where dans_sage and dans_blg and statut_ko) as statut_nb,
             coalesce(sum(sage) filter (where dans_sage and dans_blg and statut_ko), 0) as statut_ht,
             count(*) filter (where a_facturer_ko) as a_facturer_nb,
             coalesce(sum(sage) filter (where a_facturer_ko), 0) as a_facturer_ht,
             count(*) filter (where blg_seul and divbet) as divbet_nb,
             coalesce(sum(reste) filter (where blg_seul and divbet), 0) as divbet_ht,
             count(*) filter (where sans_cdc) as sans_cdc_nb,
             coalesce(sum(sage) filter (where sans_cdc), 0) as sans_cdc_ht,
             count(*) filter (where reliquat_termine) as reliquat_nb,
             coalesce(sum(reste) filter (where reliquat_termine), 0) as reliquat_ht,
             coalesce(sum(deee) filter (where dans_sage and dans_blg), 0) as deee_ht,
             count(*) filter (where (dans_sage and dans_blg and (ecart_ko or statut_ko or a_facturer_ko)) or (dans_sage and not dans_blg) or (blg_seul and not divbet)) as a_corriger_nb
      from c d
      group by d.domaine
    )
    select jsonb_build_object(
      'refreshed_at', (select max(refreshed_at) from public.portefeuille_blg_sage_cache),
      'vente', (select to_jsonb(a) - 'domaine' from a where domaine = 'VENTE'),
      'achat', (select to_jsonb(a) - 'domaine' from a where domaine = 'ACHAT')
    )
  );
end;
$function$;

-- Synthèse direction : stock (photo SAGE du soir ↔ BLG). Appelée à part : la vue est plus lente que le cache.
create or replace function public.get_synthese_direction_stock()
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public', 'pg_temp'
as $function$
begin
  if not exists (
    select 1 from public.user_page_access u
    where lower(u.email) = lower(public.current_user_email())
      and (coalesce(u.can_projetblg, false) or coalesce(u.can_autorisation, false))
  ) then
    raise exception 'Accès refusé : droit Projet BLG requis' using errcode = '42501';
  end if;

  return (
    select jsonb_build_object(
      'photo_sage_le', max(photo_sage_le),
      'blg_synchro_le', max(blg_synchro_le),
      'lignes', count(*),
      'sage_qte', coalesce(sum(qte_sage_photo), 0),
      'blg_qte', coalesce(sum(qte_blg), 0),
      'sage_ht', coalesce(sum(valeur_sage), 0),
      'blg_ht', coalesce(sum(valeur_blg), 0),
      'qte_nb', count(*) filter (where ecart_qte <> 0),
      'sans_pump_nb', count(*) filter (where ecart_qte = 0 and champ_pump_blg_brut is null),
      'sans_pump_ht', coalesce(sum(valeur_sage) filter (where ecart_qte = 0 and champ_pump_blg_brut is null), 0),
      'valeur_totale_nb', count(*) filter (where ecart_qte = 0 and interpretation_champ_blg = 'valeur totale'),
      'valeur_totale_ht', coalesce(sum(valeur_sage) filter (where ecart_qte = 0 and interpretation_champ_blg = 'valeur totale'), 0),
      'pump_nb', count(*) filter (where ecart_qte = 0 and interpretation_champ_blg = 'unitaire (supposé)')
    )
    from public.v_controle_stock_valeur_sage_blg
  );
end;
$function$;

revoke all on function public.maj_portefeuille_blg_sage_ecarts_valeur_achats() from public, anon, authenticated;
revoke all on function public.get_synthese_direction_portefeuilles() from public, anon;
revoke all on function public.get_synthese_direction_stock() from public, anon;
grant execute on function public.get_synthese_direction_portefeuilles() to authenticated, service_role;
grant execute on function public.get_synthese_direction_stock() to authenticated, service_role;
