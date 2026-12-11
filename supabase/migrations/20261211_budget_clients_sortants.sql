-- ============================================================================
-- 20261211_budget_clients_sortants.sql — levier « Clients sortants » de /budget
-- ----------------------------------------------------------------------------
-- Certains clients font du CA à marge très faible et ne seront plus servis
-- l'année suivante (ex. LE COMPTOIR CVC, C0129). L'écran retire leur CA de la
-- base (étape négative du pont) et calcule les achats N+1 avec le taux de marge
-- de la famille HORS ces clients, pour ne pas reporter leur faible marge.
-- get_budget_clients renvoie, par client, le CA et la marge facturés N par
-- famille macro : soit pour une liste de codes (p_codes), soit pour une
-- recherche sur le code ou le nom (p_recherche, 15 premiers par CA).
-- ============================================================================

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
    select numero_tiers code, max(intitule_tiers) nom, famille_macro fm, sum(ca_ht) ca, sum(marge_valeur) marge
    from public.indicateur_factures_mensuel
    where annee = p_annee and not coalesce(hors_statistique, false) and famille_macro is not null
      and (
        (p_codes is not null and numero_tiers = any (p_codes))
        or (v_q is not null and (numero_tiers ilike '%' || v_q || '%' or intitule_tiers ilike '%' || v_q || '%'))
      )
    group by 1, 3
  ),
  cli as (
    select code, max(nom) nom, sum(ca) ca, sum(marge) marge,
      jsonb_object_agg(fm, jsonb_build_object('ca', ca, 'marge', marge)) familles
    from base group by 1
    order by sum(ca) desc
    limit case when p_codes is not null then 1000 else 15 end
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'code', code, 'nom', nom, 'ca', ca, 'marge', marge, 'familles', familles
    ) order by ca desc), '[]'::jsonb)
  into v_res
  from cli;

  return v_res;
end
$function$;

revoke all on function public.get_budget_clients(integer, text[], text) from public, anon;
grant execute on function public.get_budget_clients(integer, text[], text) to authenticated;
