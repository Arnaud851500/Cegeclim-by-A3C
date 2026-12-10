-- ============================================================================
-- 20261210_budget_construction.sql — écran « Construction du budget » (/budget)
-- ----------------------------------------------------------------------------
-- Base de construction du budget N+1 à partir de l'atterrissage N, par famille
-- macro :
--   - facturé N (indicateur_factures_mensuel, hors statistique exclu) et marge ;
--   - expédié non facturé : BL ouverts nets des BR (v_portefeuille_livraison_lignes) ;
--   - reste à sortir d'ici le 31/12 : PL ouverts et CDC à date de livraison ≤ 31/12
--     (les taux de sortie sont saisis dans l'écran) ;
--   - carnet de commandes du jour (CDC + PL) ;
--   - carnet au 01/01/N reconstitué : lignes facturées en N issues de CDC créées
--     avant N (et livrées en N), plus les CDC / PL encore ouvertes créées avant N.
--     Les commandes annulées depuis ne sont pas vues (carnet un peu sous-estimé) ;
--   - part Hitachi du coût des ventes N (marque article) ;
--   - CA facturé N par agence du collaborateur × famille (levier agences).
-- Hypothèses : table budget_hypotheses (un scénario nommé par année de budget),
-- partagées entre les personnes qui ont accès à l'écran.
-- Accès : droit can_contrats_objectifs (direction) ou administrateur (can_autorisation).
-- ============================================================================

create or replace function public.budget_peut_acceder()
 returns boolean
 language sql
 stable security definer
 set search_path to 'public', 'pg_temp'
as $function$
  select exists (
    select 1 from public.user_page_access u
    where lower(u.email) = public.current_user_email()
      and (coalesce(u.can_contrats_objectifs, false) or coalesce(u.can_autorisation, false))
  );
$function$;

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
begin
  if not public.budget_peut_acceder() then
    raise exception 'Accès réservé à la direction (construction du budget)' using errcode = '42501';
  end if;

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
      'part_hitachi',  case when coalesce(issus.cout, 0) > 0 then round(coalesce(issus.cout_hitachi, 0) / issus.cout, 4) else 0 end
    ) order by f.fm), '[]'::jsonb)
  into v_familles
  from fams f
  left join fact using (fm)
  left join porte using (fm)
  left join issus using (fm);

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
    'familles', v_familles,
    'agences', v_agences
  );
end
$function$;

revoke all on function public.get_budget_base(integer) from public, anon;
grant execute on function public.get_budget_base(integer) to authenticated;
grant execute on function public.budget_peut_acceder() to authenticated;

create table if not exists public.budget_hypotheses (
  id          bigserial primary key,
  annee       integer not null,           -- année du budget (ex. 2027)
  nom         text not null default 'Principal',
  data        jsonb not null default '{}'::jsonb,
  updated_by  text,
  updated_at  timestamptz not null default now(),
  unique (annee, nom)
);

alter table public.budget_hypotheses enable row level security;

drop policy if exists budget_hypotheses_acces on public.budget_hypotheses;
create policy budget_hypotheses_acces on public.budget_hypotheses
  for all to authenticated
  using (public.budget_peut_acceder())
  with check (public.budget_peut_acceder());

grant select, insert, update, delete on public.budget_hypotheses to authenticated;
grant usage, select on sequence public.budget_hypotheses_id_seq to authenticated;
