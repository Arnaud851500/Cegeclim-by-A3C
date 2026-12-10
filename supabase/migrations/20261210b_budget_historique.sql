-- ============================================================================
-- 20261210b_budget_historique.sql — historique par famille pour l'écran /budget
-- ----------------------------------------------------------------------------
-- get_budget_base renvoie en plus, par famille :
--   - historique : CA facturé des 3 années précédentes (N-3 à N-1) ;
--   - n_periode / n1_periode : CA facturé N et N-1 de janvier au dernier mois
--     complet de N (mois_clos), pour une évolution à période égale.
-- Sert à caler les hypothèses d'évolution à ISO périmètre.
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
  v_agences jsonb;
  v_der_facture date;
  v_mois_clos integer;
begin
  if not public.budget_peut_acceder() then
    raise exception 'Accès réservé à la direction (construction du budget)' using errcode = '42501';
  end if;

  -- dernier mois complet de l'année de base (comparaison à période égale)
  v_mois_clos := case when v_annee < extract(year from current_date)::integer then 12
                      else greatest(1, extract(month from current_date)::integer - 1) end;

  with fact as (
    select famille_macro fm, sum(ca_ht) ca, sum(marge_valeur) marge
    from public.indicateur_factures_mensuel
    where annee = v_annee and not coalesce(hors_statistique, false) and famille_macro is not null
    group by 1
  ),
  porte as (
    select famille_macro fm,
      sum(montant_ht) filter (where type_document in ('BL', 'BR'))                        bl,
      sum(montant_ht) filter (where type_document = 'PL')                                 pl,
      sum(montant_ht) filter (where type_document = 'CDC' and date_livraison <= v_fin)    cdc_fin,
      sum(montant_ht) filter (where type_document in ('CDC', 'PL'))                       carnet,
      sum(montant_ht) filter (where type_document in ('CDC', 'PL') and date_creation_document < v_debut) carnet_ancien
    from public.v_portefeuille_livraison_lignes
    where famille_macro is not null
    group by 1
  ),
  lignes as (
    select rf.famille_macro fm, v.montant_ht, coalesce(v.marge, 0) marge, v.marque, v.date_cdc, v.date_bl
    from public.v_req_factures_lignes v
    join public.ref_familles rf on rf.famille = v.famille_article
    where v.date_facture between v_debut and v_fin
  ),
  issus as (
    select fm,
      sum(montant_ht) filter (where date_cdc < v_debut and coalesce(date_bl, v_debut) >= v_debut) carnet_facture,
      sum(montant_ht - marge) cout,
      sum(montant_ht - marge) filter (where upper(coalesce(marque, '')) like '%HITACHI%') cout_hitachi
    from lignes group by 1
  ),
  histo as (
    select famille_macro fm,
      sum(ca) filter (where annee = v_annee - 1 and mois <= v_mois_clos) n1_periode,
      sum(ca) filter (where annee = v_annee and mois <= v_mois_clos)     n_periode
    from (
      select famille_macro, annee, mois, sum(ca_ht) ca
      from public.indicateur_factures_mensuel
      where annee between v_annee - 3 and v_annee and not coalesce(hors_statistique, false) and famille_macro is not null
      group by 1, 2, 3
    ) m
    group by 1
  ),
  histo_an as (
    select famille_macro fm, jsonb_object_agg(annee::text, ca) annees
    from (
      select famille_macro, annee, sum(ca_ht) ca
      from public.indicateur_factures_mensuel
      where annee between v_annee - 3 and v_annee - 1 and not coalesce(hors_statistique, false) and famille_macro is not null
      group by 1, 2
    ) a
    group by 1
  ),
  fams as (select fm from fact union select fm from porte)
  select coalesce(jsonb_agg(jsonb_build_object(
      'famille',       f.fm,
      'facture',       coalesce(fact.ca, 0),
      'marge',         coalesce(fact.marge, 0),
      'expedie',       coalesce(porte.bl, 0),
      'pl',            coalesce(porte.pl, 0),
      'cdc_fin',       coalesce(porte.cdc_fin, 0),
      'carnet',        coalesce(porte.carnet, 0),
      'carnet_debut',  coalesce(issus.carnet_facture, 0) + coalesce(porte.carnet_ancien, 0),
      'part_hitachi',  case when coalesce(issus.cout, 0) > 0 then round(coalesce(issus.cout_hitachi, 0) / issus.cout, 4) else 0 end,
      'historique',    coalesce(histo_an.annees, '{}'::jsonb),
      'n1_periode',    coalesce(histo.n1_periode, 0),
      'n_periode',     coalesce(histo.n_periode, 0)
    ) order by f.fm), '[]'::jsonb)
  into v_familles
  from fams f
  left join fact using (fm)
  left join porte using (fm)
  left join issus using (fm)
  left join histo using (fm)
  left join histo_an using (fm);

  select coalesce(jsonb_agg(jsonb_build_object('agence', agence, 'famille', fm, 'ca', ca) order by agence, fm), '[]'::jsonb)
  into v_agences
  from (
    select coalesce(nullif(btrim(agence_collaborateur), ''), 'NON AFFECTE') agence, famille_macro fm, sum(ca_ht) ca
    from public.indicateur_factures_mensuel
    where annee = v_annee and not coalesce(hors_statistique, false) and famille_macro is not null
    group by 1, 2
  ) a;

  select max(date_facture) into v_der_facture
  from public.v_req_factures_lignes where date_facture between v_debut and v_fin;

  return jsonb_build_object(
    'annee', v_annee,
    'photo', now(),
    'derniere_facture', v_der_facture,
    'mois_clos', v_mois_clos,
    'familles', v_familles,
    'agences', v_agences
  );
end
$function$;
