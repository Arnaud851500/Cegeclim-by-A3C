-- 11/12/2026 : équivalences pour toutes les familles (écran « Équivalences articles »,
-- /stock/equivalences) et premières équivalences R/R multisplit.
--
-- La table stock_equivalences (créée pour la pénurie R/O AirH2O, groupe RO_AIRH2O) sert
-- désormais à toutes les familles : groupe GENERAL pour les saisies de l'écran générique.
-- « Quand puis-je livrer » lit toutes les équivalences, tous groupes confondus.
--
-- Modification réservée aux droits Appro et Administrateur (profils compris) ; lecture
-- pour tout utilisateur connecté.

create or replace function public.equivalences_peut_modifier()
 returns boolean
 language sql
 stable security definer
 set search_path to 'public', 'pg_temp'
as $function$
  select exists (
    select 1
    from public.user_page_access u
    left join public.access_profiles p on p.id = any (public.profils_de(u.access_profile_id, u.profils_complementaires))
    where u.email = public.current_user_email()
      and (coalesce(u.can_appro, false) or coalesce(p.can_appro, false)
           or coalesce(u.can_autorisation, false) or coalesce(p.can_autorisation, false))
  );
$function$;
revoke all on function public.equivalences_peut_modifier() from public, anon;
grant execute on function public.equivalences_peut_modifier() to authenticated;

drop policy if exists stock_equivalences_all_authenticated on public.stock_equivalences;
drop policy if exists stock_equivalences_lecture on public.stock_equivalences;
drop policy if exists stock_equivalences_ecriture on public.stock_equivalences;
create policy stock_equivalences_lecture on public.stock_equivalences for select to authenticated using (true);
create policy stock_equivalences_ecriture on public.stock_equivalences for all to authenticated
  using (public.equivalences_peut_modifier()) with check (public.equivalences_peut_modifier());

-- Données de l'écran : toutes les équivalences, avec désignation, famille, sommeil et dispo
-- (pour 1 unité, même calcul que « Quand puis-je livrer ») de chaque référence.
create or replace function public.get_equivalences_articles()
 returns jsonb
 language sql
 stable security definer
 set search_path to 'public'
as $function$
with eq as (
  select e.id, e.groupe, upper(trim(e.ref_cible)) cible, upper(trim(e.ref_backup)) backup, e.rang, e.origine,
         e.commentaire, coalesce(e.updated_by_email, e.created_by_email) par, e.updated_at
  from stock_equivalences e
),
refs as (select cible ref from eq union select backup from eq),
inf as materialized (select * from ql_article_infos(array(select ref from refs))),
dis as materialized (
  select * from get_quand_livrer_dispo((select coalesce(jsonb_agg(jsonb_build_object('ref', ref, 'qte', 1)), '[]'::jsonb) from refs))
)
select jsonb_build_object(
  'peut_modifier', public.equivalences_peut_modifier(),
  'liens', coalesce((select jsonb_agg(jsonb_build_object(
      'id', eq.id, 'groupe', eq.groupe, 'cible', eq.cible, 'backup', eq.backup, 'rang', eq.rang,
      'origine', eq.origine, 'commentaire', eq.commentaire, 'par', eq.par, 'le', eq.updated_at)
      order by eq.cible, eq.rang, eq.backup) from eq), '[]'::jsonb),
  'articles', coalesce((select jsonb_object_agg(r.ref, jsonb_build_object(
      'designation', i.designation, 'famille', i.famille, 'sommeil', coalesce(i.sommeil, false),
      'stock_dispo', d.stock_dispo, 'qte_immediate', d.qte_immediate, 'statut', d.statut,
      'date_dispo_complete', d.date_dispo_complete))
      from refs r left join inf i on i.reference_article = r.ref left join dis d on d.reference_article = r.ref), '{}'::jsonb)
);
$function$;
revoke all on function public.get_equivalences_articles() from public, anon;
grant execute on function public.get_equivalences_articles() to authenticated;

-- « Quand puis-je livrer » : une même paire saisie dans deux groupes n'apparaît qu'une fois.
create or replace function public.get_quand_livrer_projection(p_lignes jsonb)
 returns jsonb
 language sql
 stable security definer
 set search_path to 'public'
as $function$
with lg as (
  select upper(trim(x->>'ref')) ref, sum(coalesce(nullif(x->>'qte','')::numeric, 1)) qte
  from jsonb_array_elements(coalesce(p_lignes, '[]'::jsonb)) x
  where coalesce(trim(x->>'ref'), '') <> '' group by 1
),
eq as (
  select distinct on (lg.ref, upper(trim(e.ref_backup)))
         lg.ref cible, upper(trim(e.ref_backup)) backup, e.rang, e.origine, e.commentaire, lg.qte
  from stock_equivalences e join lg on lg.ref = upper(trim(e.ref_cible))
  where upper(trim(e.ref_backup)) <> lg.ref
  order by lg.ref, upper(trim(e.ref_backup)), e.rang
),
eqq as (select backup ref, max(qte) qte from eq group by 1),
ten as materialized (
  select * from public.ql_tenue_promesse(
    (select coalesce(jsonb_agg(jsonb_build_object('ref', z.ref, 'qte', z.qte)), '[]'::jsonb)
       from (select ref, qte from lg union select ref, qte from eqq) z))
),
dis as materialized (
  select * from public.get_quand_livrer_dispo(
    (select coalesce(jsonb_agg(jsonb_build_object('ref', ref, 'qte', qte)), '[]'::jsonb) from eqq))
),
inf as materialized (
  select * from public.ql_article_infos(array(select ref from eqq))
)
select coalesce(jsonb_agg(jsonb_build_object(
  'ref', lg.ref,
  'qte', lg.qte,
  'promesse_j', t.promesse_j,
  'tenue_jours', t.tenue_jours,
  'marge', t.marge,
  'conso_mois', t.conso_mois,
  'equivalences', coalesce((
    select jsonb_agg(jsonb_build_object(
      'ref', eq.backup, 'rang', eq.rang, 'origine', eq.origine, 'commentaire', eq.commentaire,
      'designation', i.designation, 'sommeil', coalesce(i.sommeil, false),
      'qte_evaluee', eqq.qte,
      'statut', d.statut, 'stock_dispo', d.stock_dispo, 'qte_immediate', d.qte_immediate,
      'date_dispo_complete', d.date_dispo_complete,
      'tenue_jours', te.tenue_jours, 'conso_mois', te.conso_mois
    ) order by eq.rang, eq.backup)
    from eq
    join eqq on eqq.ref = eq.backup
    left join dis d on d.reference_article = eq.backup
    left join inf i on i.reference_article = eq.backup
    left join ten te on te.reference_article = eq.backup and te.qte = eqq.qte
    where eq.cible = lg.ref), '[]'::jsonb)
)), '[]'::jsonb)
from lg
left join ten t on t.reference_article = lg.ref and t.qte = lg.qte;
$function$;

-- Premières équivalences R/R multisplit (demande d'Arnaud du 11/12/2026).
insert into public.stock_equivalences (groupe, ref_cible, ref_backup, rang, origine, commentaire, created_by_email)
values
  ('GENERAL', 'RAM-G85N5HCE', 'RAM-Y85N5HAE', 1, 'manuel', 'Triple C (multizone + ECS) : prix et installation différents, à valider avec le client', 'migration'),
  ('GENERAL', 'RAM-G70N4HCE', 'RAM-Y70N4HAE', 1, 'manuel', 'Triple C (multizone + ECS) : prix et installation différents, à valider avec le client', 'migration')
on conflict (groupe, ref_cible, ref_backup) do nothing;
