-- ============================================================================
-- 20261211b_budget_detail_agence.sql — détail par agence pour l'écran /budget
-- ----------------------------------------------------------------------------
-- get_budget_base renvoie en plus « familles_agence » : les mêmes grandeurs que
-- « familles » (facturé, marge, expédié, PL, CDC dues, carnet, carnet au 01/01,
-- historique, CA à période égale), déclinées par agence × famille.
--   - facturé / marge / historique : agence du collaborateur (indicateur factures) ;
--   - expédié / carnet : agence du document (portefeuille de livraison) ;
--   - carnet au 01/01 : agence des lignes de facture (requêteur) + portefeuille.
-- Agence vide = « NON AFFECTE ». La somme des agences redonne l'entreprise.
-- get_budget_clients renvoie aussi, par client, ses lignes agence × famille.
-- ============================================================================

create or replace function public.get_budget_base(p_annee integer default null)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to 'public', 'pg_temp'
 set statement_timeout to '90s'
as $function$
declare
  v_annee integer := coalesce(p_annee, extract(year from current_date)::integer);
  v_debut date := make_date(v_annee, 1, 1);
  v_fin   date := make_date(v_annee, 12, 31);
  v_familles jsonb;
  v_fam_agence jsonb;
  v_agences jsonb;
  v_der_facture date;
  v_mois_clos integer;
  v_rows jsonb;
begin
  if not public.budget_peut_acceder() then
    raise exception 'Accès réservé à la direction (construction du budget)' using errcode = '42501';
  end if;

  v_mois_clos := case when v_annee < extract(year from current_date)::integer then 12
                      else greatest(1, extract(month from current_date)::integer - 1) end;

  with fact as (
    select coalesce(nullif(btrim(agence_collaborateur), ''), 'NON AFFECTE') ag, famille_macro fm,
      sum(ca_ht) filter (where annee = v_annee) ca,
      sum(marge_valeur) filter (where annee = v_annee) marge,
      sum(ca_ht) filter (where annee = v_annee - 1 and mois <= v_mois_clos) n1_periode,
      sum(ca_ht) filter (where annee = v_annee and mois <= v_mois_clos) n_periode,
      sum(ca_ht) filter (where annee = v_annee - 3) h3,
      sum(ca_ht) filter (where annee = v_annee - 2) h2,
      sum(ca_ht) filter (where annee = v_annee - 1) h1
    from public.indicateur_factures_mensuel
    where annee between v_annee - 3 and v_annee and not coalesce(hors_statistique, false) and famille_macro is not null
    group by 1, 2
  ),
  porte as (
    select coalesce(nullif(btrim(agence), ''), 'NON AFFECTE') ag, famille_macro fm,
      sum(montant_ht) filter (where type_document in ('BL', 'BR'))                        bl,
      sum(montant_ht) filter (where type_document = 'PL')                                 pl,
      sum(montant_ht) filter (where type_document = 'CDC' and date_livraison <= v_fin)    cdc_fin,
      sum(montant_ht) filter (where type_document in ('CDC', 'PL'))                       carnet,
      sum(montant_ht) filter (where type_document in ('CDC', 'PL') and date_creation_document < v_debut) carnet_ancien
    from public.v_portefeuille_livraison_lignes
    where famille_macro is not null
    group by 1, 2
  ),
  issus as (
    select coalesce(nullif(btrim(v.agence), ''), 'NON AFFECTE') ag, rf.famille_macro fm,
      sum(v.montant_ht) filter (where v.date_cdc < v_debut and coalesce(v.date_bl, v_debut) >= v_debut) carnet_facture,
      sum(v.montant_ht - coalesce(v.marge, 0)) cout,
      sum(v.montant_ht - coalesce(v.marge, 0)) filter (where upper(coalesce(v.marque, '')) like '%HITACHI%') cout_hitachi
    from public.v_req_factures_lignes v
    join public.ref_familles rf on rf.famille = v.famille_article
    where v.date_facture between v_debut and v_fin
    group by 1, 2
  ),
  cles as (
    select ag, fm from fact
    union select ag, fm from porte
    union select ag, fm from issus
  )
  select coalesce(jsonb_agg(r), '[]'::jsonb) into v_rows
  from (
  select k.ag, k.fm,
    coalesce(fact.ca, 0) facture, coalesce(fact.marge, 0) marge,
    coalesce(porte.bl, 0) expedie, coalesce(porte.pl, 0) pl, coalesce(porte.cdc_fin, 0) cdc_fin,
    coalesce(porte.carnet, 0) carnet,
    coalesce(issus.carnet_facture, 0) + coalesce(porte.carnet_ancien, 0) carnet_debut,
    coalesce(issus.cout, 0) cout, coalesce(issus.cout_hitachi, 0) cout_hitachi,
    coalesce(fact.n1_periode, 0) n1_periode, coalesce(fact.n_periode, 0) n_periode,
    coalesce(fact.h3, 0) h3, coalesce(fact.h2, 0) h2, coalesce(fact.h1, 0) h1
  from cles k
  left join fact  on fact.ag = k.ag and fact.fm = k.fm
  left join porte on porte.ag = k.ag and porte.fm = k.fm
  left join issus on issus.ag = k.ag and issus.fm = k.fm
  ) r;

  select coalesce(jsonb_agg(jsonb_build_object(
      'famille', fm, 'facture', facture, 'marge', marge, 'expedie', expedie, 'pl', pl, 'cdc_fin', cdc_fin,
      'carnet', carnet, 'carnet_debut', carnet_debut,
      'part_hitachi', case when cout > 0 then round(cout_hitachi / cout, 4) else 0 end,
      'historique', jsonb_build_object((v_annee - 3)::text, h3, (v_annee - 2)::text, h2, (v_annee - 1)::text, h1),
      'n1_periode', n1_periode, 'n_periode', n_periode
    ) order by fm), '[]'::jsonb)
  into v_familles
  from (
    select fm, sum(facture) facture, sum(marge) marge, sum(expedie) expedie, sum(pl) pl, sum(cdc_fin) cdc_fin,
      sum(carnet) carnet, sum(carnet_debut) carnet_debut, sum(cout) cout, sum(cout_hitachi) cout_hitachi,
      sum(n1_periode) n1_periode, sum(n_periode) n_periode, sum(h3) h3, sum(h2) h2, sum(h1) h1
    from jsonb_to_recordset(v_rows) as b(ag text, fm text, facture numeric, marge numeric, expedie numeric, pl numeric,
      cdc_fin numeric, carnet numeric, carnet_debut numeric, cout numeric, cout_hitachi numeric,
      n1_periode numeric, n_periode numeric, h3 numeric, h2 numeric, h1 numeric)
    group by fm
  ) f;

  select coalesce(jsonb_agg(jsonb_build_object(
      'agence', ag, 'famille', fm, 'facture', facture, 'marge', marge, 'expedie', expedie, 'pl', pl,
      'cdc_fin', cdc_fin, 'carnet', carnet, 'carnet_debut', carnet_debut,
      'part_hitachi', case when cout > 0 then round(cout_hitachi / cout, 4) else 0 end,
      'historique', jsonb_build_object((v_annee - 3)::text, h3, (v_annee - 2)::text, h2, (v_annee - 1)::text, h1),
      'n1_periode', n1_periode, 'n_periode', n_periode
    ) order by ag, fm), '[]'::jsonb)
  into v_fam_agence
  from jsonb_to_recordset(v_rows) as b(ag text, fm text, facture numeric, marge numeric, expedie numeric, pl numeric,
      cdc_fin numeric, carnet numeric, carnet_debut numeric, cout numeric, cout_hitachi numeric,
      n1_periode numeric, n_periode numeric, h3 numeric, h2 numeric, h1 numeric);

  select coalesce(jsonb_agg(jsonb_build_object('agence', ag, 'famille', fm, 'ca', facture) order by ag, fm), '[]'::jsonb)
  into v_agences
  from jsonb_to_recordset(v_rows) as b(ag text, fm text, facture numeric, marge numeric, expedie numeric, pl numeric,
      cdc_fin numeric, carnet numeric, carnet_debut numeric, cout numeric, cout_hitachi numeric,
      n1_periode numeric, n_periode numeric, h3 numeric, h2 numeric, h1 numeric)
  where facture <> 0;

  select max(date_facture) into v_der_facture
  from public.v_req_factures_lignes where date_facture between v_debut and v_fin;

  return jsonb_build_object(
    'annee', v_annee,
    'photo', now(),
    'derniere_facture', v_der_facture,
    'mois_clos', v_mois_clos,
    'familles', v_familles,
    'familles_agence', v_fam_agence,
    'agences', v_agences
  );
end
$function$;

create or replace function public.get_budget_clients(
  p_annee integer,
  p_codes text[] default null,
  p_recherche text default null
)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to 'public', 'pg_temp'
as $function$
declare
  v_res jsonb;
  v_q text := nullif(btrim(coalesce(p_recherche, '')), '');
begin
  if not public.budget_peut_acceder() then
    raise exception 'Accès réservé à la direction (construction du budget)' using errcode = '42501';
  end if;

  with base as (
    select numero_tiers code, max(intitule_tiers) nom,
      coalesce(nullif(btrim(agence_collaborateur), ''), 'NON AFFECTE') ag, famille_macro fm,
      sum(ca_ht) ca, sum(marge_valeur) marge
    from public.indicateur_factures_mensuel
    where annee = p_annee and not coalesce(hors_statistique, false) and famille_macro is not null
      and (
        (p_codes is not null and numero_tiers = any (p_codes))
        or (v_q is not null and (numero_tiers ilike '%' || v_q || '%' or intitule_tiers ilike '%' || v_q || '%'))
      )
    group by 1, 3, 4
  ),
  cli as (
    select code, max(nom) nom, sum(ca) ca, sum(marge) marge,
      jsonb_agg(jsonb_build_object('agence', ag, 'famille', fm, 'ca', ca, 'marge', marge)) lignes
    from base group by 1
    order by sum(ca) desc
    limit case when p_codes is not null then 1000 else 15 end
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'code', code, 'nom', nom, 'ca', ca, 'marge', marge, 'lignes', lignes
    ) order by ca desc), '[]'::jsonb)
  into v_res
  from cli;

  return v_res;
end
$function$;
