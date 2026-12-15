-- =============================================================================
-- 20261215b_bridge_ca_hors_stat.sql — Bridge CA hors stat (15/12/2026)
-- -----------------------------------------------------------------------------
-- Demande d'Arnaud pour Laetitia C. (RH & Finance) : écran /bridge-ca, passage du
-- CA facturé « hors stat exclu » au CA facturé hors stat inclus, sur une période
-- choisie, en séparant les BFA, les refacturations internes (interco) et les
-- éléments exceptionnels.
--  - bridge_ca_cle() : classement d'une ligne de facture (une seule règle, partagée
--    par la synthèse et le détail) ;
--      base        : article non hors statistique (CA hors stat exclu)
--      bfa_clt     : BFACLTS (BFA clients)
--      ex_hitachi  : tout ce qui est facturé à HITACHIJCI (Bosch Home Comfort) :
--                    prestations pub, BFA fournisseurs, frais généraux
--      bfa_frs     : BFAFRS hors Hitachi
--      ic_cowork / ic_fg / ic_immo : CTECHNIQUE et HAZIA (coworking, refacturation
--                    de frais généraux, reste dont cession d'immobilisation)
--      ex_pub      : autres prestations pub (PRESTPUB*)
--      ex_immo     : cession d'immobilisation à un tiers (IMMOSSTVA)
--      ex_div      : tout autre article hors stat
--  - bridge_ca_hors_stat(debut, fin) : une ligne par étape du bridge ;
--  - bridge_ca_hors_stat_lignes(debut, fin) : détail des lignes hors stat ;
--  - accès nominatif : ecrans_reserves, écran 'bridge_ca' (Laetitia C. et Arnaud),
--    rpc bridge_ca_autorise() lue par l'écran (droit calculé can_bridge_ca).
-- =============================================================================

insert into public.ecrans_reserves (ecran, email)
select 'bridge_ca', m from unnest(array[
  'l.carrere@cegeclim-energies.com',
  'a.valanchauskas@cegeclim-energies.com',
  'valanchauskas_arnaud@yahoo.fr'
]) m
on conflict do nothing;

create or replace function public.bridge_ca_autorise()
 returns boolean
 language sql
 stable security definer
 set search_path to 'public', 'pg_temp'
as $function$
  select exists (
    select 1 from public.ecrans_reserves
    where ecran = 'bridge_ca' and lower(btrim(email)) = public.current_user_email()
  );
$function$;

create or replace function public.bridge_ca_cle(p_hors_stat text, p_article text, p_client text)
 returns text
 language sql
 immutable
as $function$
  select case
    when coalesce(p_hors_stat, 'Non') <> 'Oui' then 'base'
    when p_article = 'BFACLTS' then 'bfa_clt'
    when p_client = 'HITACHIJCI' then 'ex_hitachi'
    when p_article = 'BFAFRS' then 'bfa_frs'
    when p_client in ('CTECHNIQUE', 'HAZIA') and p_article like 'COWORK%' then 'ic_cowork'
    when p_client in ('CTECHNIQUE', 'HAZIA') and p_article like 'REFAC%' then 'ic_fg'
    when p_client in ('CTECHNIQUE', 'HAZIA') then 'ic_immo'
    when p_article like 'PRESTPUB%' then 'ex_pub'
    when p_article = 'IMMOSSTVA' then 'ex_immo'
    else 'ex_div'
  end;
$function$;

create or replace function public.bridge_ca_hors_stat(p_debut date, p_fin date)
 returns table (ordre int, cle text, categorie text, libelle text, type text, ca numeric, marge numeric)
 language plpgsql
 stable security definer
 set search_path to 'public', 'pg_temp'
as $function$
begin
  if not public.bridge_ca_autorise() then
    raise exception 'Accès refusé au bridge CA hors stat';
  end if;
  return query
  with agg as (
    select public.bridge_ca_cle(f.hors_statistique, f.reference_article, f.code_client) as k,
           sum(f.montant_ht) as s_ca, sum(f.marge) as s_mg
    from public.v_av_factures f
    where f.date_ref between p_debut and p_fin
    group by 1
  )
  select d.o, d.k, d.c, d.l, d.t,
         round(coalesce(case when d.k = 'fin' then (select sum(s_ca) from agg) else a.s_ca end, 0)::numeric, 2),
         round(coalesce(case when d.k = 'fin' then (select sum(s_mg) from agg) else a.s_mg end, 0)::numeric, 2)
  from (values
    (0,  'base',       'Départ',       'CA hors stat exclu',              'total'),
    (1,  'bfa_clt',    'BFA',          'BFA clients',                     'ecart'),
    (2,  'bfa_frs',    'BFA',          'BFA fournisseurs (hors Hitachi)', 'ecart'),
    (3,  'ic_cowork',  'Interco',      'Coworking CTECHNIQUE / HAZIA',    'ecart'),
    (4,  'ic_fg',      'Interco',      'Refacturation frais généraux',    'ecart'),
    (5,  'ic_immo',    'Interco',      'Cession immo HAZIA et autres',    'ecart'),
    (6,  'ex_hitachi', 'Exceptionnel', 'Hitachi / Bosch (pub, BFA, FG)',  'ecart'),
    (7,  'ex_pub',     'Exceptionnel', 'Autres prestations pub',          'ecart'),
    (8,  'ex_immo',    'Exceptionnel', 'Cession immo tiers',              'ecart'),
    (9,  'ex_div',     'Exceptionnel', 'Divers',                          'ecart'),
    (10, 'fin',        'Arrivée',      'CA hors stat inclus',             'total')
  ) as d(o, k, c, l, t)
  left join agg a on a.k = d.k
  order by d.o;
end;
$function$;

create or replace function public.bridge_ca_hors_stat_lignes(p_debut date, p_fin date)
 returns table (cle text, date_facture date, numero_facture text, code_client text, nom_client text,
                reference_article text, designation text, ca numeric, marge numeric)
 language plpgsql
 stable security definer
 set search_path to 'public', 'pg_temp'
as $function$
begin
  if not public.bridge_ca_autorise() then
    raise exception 'Accès refusé au bridge CA hors stat';
  end if;
  return query
  select public.bridge_ca_cle(f.hors_statistique, f.reference_article, f.code_client),
         min(f.date_ref)::date, f.numero_facture::text, f.code_client::text, max(f.nom_client)::text,
         f.reference_article::text, max(f.designation)::text,
         round(sum(f.montant_ht)::numeric, 2), round(sum(f.marge)::numeric, 2)
  from public.v_av_factures f
  where f.date_ref between p_debut and p_fin
    and f.hors_statistique = 'Oui'
  group by 1, f.numero_facture, f.code_client, f.reference_article
  order by 2, 3;
end;
$function$;

revoke all on function public.bridge_ca_autorise() from public, anon;
revoke all on function public.bridge_ca_hors_stat(date, date) from public, anon;
revoke all on function public.bridge_ca_hors_stat_lignes(date, date) from public, anon;
grant execute on function public.bridge_ca_autorise() to authenticated;
grant execute on function public.bridge_ca_hors_stat(date, date) to authenticated;
grant execute on function public.bridge_ca_hors_stat_lignes(date, date) to authenticated;
