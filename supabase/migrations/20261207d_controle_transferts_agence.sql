-- ============================================================================
-- 20261207d_controle_transferts_agence.sql
-- Écran « Contrôle des transferts agence » (/stock/controle-transferts, Stocks & logistique)
-- Aide à la décision sur les mouvements de transfert FMS → agence demandés par les agences
-- (PDF SAGE « Mouvement de transfert », capture d'écran ou saisie) : pour chaque référence,
-- quantité demandée, disponibilité FMS immédiate ou date de première dispo, commandes clients
-- à livrer depuis le dépôt de l'agence et depuis FMS (30 jours / total), stock agence et transit.
--
-- Sources : sage.stock_depot (stock par dépôt), activite_lignes « Bon de commande » avec dépôt
-- (CDC à livrer, ancienneté max = appro_parametres.cdc_a_livrer_anciennete_max_jours),
-- v_couverture_stock_receptions (CDF à recevoir, dépôt de réception FMS, retard / sans date = demain).
--
-- Dispo FMS : stock FMS − PL FMS (+ la quantité demandée si le transfert est déjà saisi dans
-- SAGE : elle a alors déjà quitté FMS pour le dépôt de transit — dans la limite du stock transit
-- de l'agence, « réservée par le transfert »), puis projection datée
-- (− CDC FMS à leur date de livraison, échues = aujourd'hui ; + CDF FMS à leur date de
-- réception). Quantité dispo à une date D = point bas du stock projeté à partir de D.
-- Dispo immédiate si la quantité dispo aujourd'hui couvre la demande ; sinon première date
-- de dispo = première date où elle la couvre.
-- (07/12, suite) CDC au départ de FMS au titre de l'agence (agence du représentant du client)
-- affichées côté agence ; sans dispo immédiate (référence en allocation), la quantité proposée
-- est limitée au besoin des commandes de l'agence non couvert par son stock : pas de réassort.
-- ============================================================================

create or replace function public.get_controle_transfert_depots()
 returns jsonb
 language sql
 stable security definer
 set search_path to 'public', 'sage'
as $function$
  select coalesce(jsonb_agg(jsonb_build_object('code', d.code, 'depot', d.depot,
                    'transit_code', t.code, 'transit_depot', t.depot) order by d.depot), '[]'::jsonb)
  from ref_depot_codes d
  left join ref_depot_codes t on t.depot = 'TRANSIT ' || d.depot
       or (t.depot like 'TRANSIT %' and replace(d.depot, ' CEGECLIM', '') = replace(replace(t.depot, 'TRANSIT ', ''), ' CEGECLIM', ''))
  where d.depot not like 'TRANSIT %' and d.depot <> 'FMS'
$function$;

create or replace function public.get_controle_transfert(
  p_depot_code text,
  p_lignes jsonb,
  p_reintegrer boolean default true,
  p_horizon_jours integer default 30)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to 'public', 'sage'
 set statement_timeout to '60s'
as $function$
declare
  v_depot text;
  v_transit_code text;
  v_transit text;
  v_today date := (now() at time zone 'Europe/Paris')::date;
  v_fin date;
  v_anc integer;
  v_res jsonb;
  v_agence_cle text;
begin
  select depot into v_depot from ref_depot_codes where code = p_depot_code;
  if v_depot is null then
    raise exception 'Dépôt agence inconnu : %', p_depot_code;
  end if;
  select code, depot into v_transit_code, v_transit
  from ref_depot_codes t
  where t.depot = 'TRANSIT ' || v_depot
     or (t.depot like 'TRANSIT %' and replace(v_depot, ' CEGECLIM', '') = replace(replace(t.depot, 'TRANSIT ', ''), ' CEGECLIM', ''))
  limit 1;
  -- Agence commerciale du dépôt (« ANGOULEME CEGECLIM » → ANGOULEME, « LA ROCHELLE » → LAROCHELLE).
  v_agence_cle := replace(replace(upper(v_depot), ' CEGECLIM', ''), ' ', '');
  -- Le dépôt de Dax est celui de l'agence commerciale MEES.
  if v_agence_cle = 'DAX' then v_agence_cle := 'MEES'; end if;
  v_fin := v_today + greatest(coalesce(p_horizon_jours, 30), 1);
  v_anc := coalesce((select valeur::numeric from appro_parametres where cle = 'cdc_a_livrer_anciennete_max_jours'), 180)::integer;

  with dem as (
    select upper(trim(x ->> 'ref')) as ref,
           sum(greatest(coalesce(nullif(replace(x ->> 'qte', ',', '.'), '')::numeric, 0), 0)) as qte,
           min(coalesce(nullif(x ->> 'ordre', '')::integer, 0)) as ordre,
           max(x ->> 'designation') as designation_lue
    from jsonb_array_elements(coalesce(p_lignes, '[]'::jsonb)) x
    where nullif(trim(x ->> 'ref'), '') is not null
    group by 1
  ),
  st as (
    select upper(trim(sd.sto_art_num)) as ref, sd.sto_dep_num,
           sum(coalesce(sd.sto_qte, 0)) as qte, sum(coalesce(sd.sto_prepa, 0)) as prepa,
           max(coalesce(sd.sto_qtemini, 0)) as mini, max(coalesce(sd.sto_qtemaxi, 0)) as maxi
    from sage.stock_depot sd
    join dem on dem.ref = upper(trim(sd.sto_art_num))
    where sd.sto_dep_num in ('3', p_depot_code, coalesce(v_transit_code, '-'))
    group by 1, 2
  ),
  cdc as (
    select upper(trim(al.reference_article)) as ref,
           case when upper(trim(al.depot)) = 'FMS' then 'FMS' else 'AGENCE' end as src,
           -- (07/12) CDC au départ de FMS au titre de l'agence : agence du représentant du client
           -- (repli : agence du collaborateur de la pièce), comme l'allocation AirH2O.
           (upper(trim(al.depot)) = 'FMS' and replace(upper(coalesce(nullif(case when coalesce(c.agence, 'NON AFFECTE') = 'NON AFFECTE' then cp.agence end, ''), c.agence, '')), ' ', '') = v_agence_cle) as fms_agence,
           al.numero_piece, al.numero_tiers_entete, al.intitule_tiers_entete,
           greatest(coalesce(al.date_livraison, v_today), v_today) as d,
           al.date_livraison,
           coalesce(al.quantite, 0) as q
    from activite_lignes al
    join dem on dem.ref = upper(trim(al.reference_article))
    left join ref_tiers t on t.numero = al.numero_tiers_entete
    left join ref_collaborateurs c on c.nom = t.representant
    left join lateral (
      select c2.agence from ref_collaborateurs c2
      where c2.nom_prenom = al.collaborateur or c2.nom = split_part(al.collaborateur, ' ', 1)
      limit 1
    ) cp on true
    where al.type_document = 'Bon de commande'
      and coalesce(al.quantite, 0) > 0
      and upper(trim(al.depot)) in ('FMS', upper(trim(v_depot)))
      and coalesce(al.date_piece, v_today) >= v_today - v_anc
  ),
  cdf as (
    select upper(trim(r.reference_article)) as ref, r.date_reception_retenue as d, r.quantite_attendue as q, r.numero_cdf
    from v_couverture_stock_receptions r
    join dem on dem.ref = upper(trim(r.reference_article))
    where upper(trim(r.depot_reception)) = 'FMS'
  ),
  base as (
    select dem.ref, dem.qte, dem.ordre, dem.designation_lue,
           coalesce(fms.qte, 0) as stock_fms, coalesce(fms.prepa, 0) as pl_fms,
           coalesce(ag.qte, 0) as stock_agence, coalesce(ag.prepa, 0) as pl_agence,
           coalesce(ag.mini, 0) as min_agence, coalesce(ag.maxi, 0) as max_agence,
           coalesce(tr.qte, 0) as stock_transit,
           -- (07/12) Quantité réservée par le transfert : déjà sortie de FMS vers le transit de
           -- l'agence (dans la limite du stock transit), potentiellement dispo pour le couvrir.
           case when p_reintegrer then least(dem.qte, greatest(coalesce(tr.qte, 0), 0)) else 0 end as qte_reservee,
           coalesce(fms.qte, 0) - coalesce(fms.prepa, 0)
             + case when p_reintegrer then least(dem.qte, greatest(coalesce(tr.qte, 0), 0)) else 0 end as depart_fms
    from dem
    left join st fms on fms.ref = dem.ref and fms.sto_dep_num = '3'
    left join st ag  on ag.ref = dem.ref and ag.sto_dep_num = p_depot_code
    left join st tr  on tr.ref = dem.ref and tr.sto_dep_num = v_transit_code
  ),
  ev as (
    -- flux journaliers FMS
    select ref, d, sum(q) as q from (
      select ref, d, -q as q from cdc where src = 'FMS'
      union all
      select ref, d, q from cdf
    ) e group by 1, 2
  ),
  niv as (
    -- niveau projeté après les flux de chaque date (aujourd'hui inclus)
    select b.ref, x.d,
           b.depart_fms + sum(coalesce(ev.q, 0)) over (partition by b.ref order by x.d) as niveau
    from base b
    cross join lateral (
      select v_today as d
      union select ev2.d from ev ev2 where ev2.ref = b.ref
    ) x
    left join ev on ev.ref = b.ref and ev.d = x.d
  ),
  cap as (
    -- quantité dispo à la date d = point bas du niveau à partir de d
    select ref, d, niveau,
           min(niveau) over (partition by ref order by d desc rows between unbounded preceding and current row) as capacite
    from niv
  ),
  agg as (
    select b.*,
           (select c.capacite from cap c where c.ref = b.ref and c.d = v_today) as dispo_aujourdhui,
           (select min(c.d) from cap c where c.ref = b.ref and c.capacite >= b.qte and b.qte > 0) as date_dispo,
           (select c.capacite from cap c where c.ref = b.ref order by c.d desc limit 1) as niveau_final,
           coalesce((select sum(q) from cdc where cdc.ref = b.ref and src = 'AGENCE' and d <= v_fin), 0) as cdc_agence_mois,
           coalesce((select sum(q) from cdc where cdc.ref = b.ref and src = 'AGENCE'), 0) as cdc_agence_total,
           coalesce((select count(distinct numero_piece) from cdc where cdc.ref = b.ref and src = 'AGENCE'), 0) as nb_cdc_agence,
           coalesce((select sum(q) from cdc where cdc.ref = b.ref and fms_agence and d <= v_fin), 0) as cdc_agence_fms_mois,
           coalesce((select sum(q) from cdc where cdc.ref = b.ref and fms_agence), 0) as cdc_agence_fms_total,
           coalesce((select count(distinct numero_piece) from cdc where cdc.ref = b.ref and fms_agence), 0) as nb_cdc_agence_fms,
           coalesce((select sum(q) from cdc where cdc.ref = b.ref and src = 'FMS' and d <= v_fin), 0) as cdc_fms_mois,
           coalesce((select sum(q) from cdc where cdc.ref = b.ref and src = 'FMS'), 0) as cdc_fms_total,
           coalesce((select sum(q) from cdf where cdf.ref = b.ref), 0) as cdf_fms_total,
           (select min(d) from cdf where cdf.ref = b.ref) as prochaine_reception,
           (select sum(q) from cdf where cdf.ref = b.ref and cdf.d = (select min(d) from cdf c2 where c2.ref = b.ref)) as prochaine_reception_qte,
           ra.designation, ra.famille, rf.famille_macro, coalesce(ra.mise_en_sommeil, false) as sommeil,
           coalesce(asm.arret_appro, false) as arret_appro, asm.ref_remplacante,
           (ra.reference_article is not null) as connue
    from base b
    left join ref_articles ra on upper(ra.reference_article) = b.ref
    left join ref_familles rf on rf.famille = ra.famille
    left join appro_article_stock_min asm on upper(asm.reference_article) = b.ref
  ),
  fin as (
    select a.*,
           greatest(a.stock_agence - a.pl_agence, 0) as stock_agence_dispo,
           greatest(a.cdc_agence_mois - greatest(a.stock_agence - a.pl_agence, 0), 0) as besoin_cdc_mois,
           least(greatest(coalesce(a.dispo_aujourdhui, 0), 0), a.qte) as qte_livrable_maintenant
    from agg a
  ),
  decision as (
    -- (07/12) Décision : dispo immédiate → toute la demande ; sinon (référence en allocation)
    -- seulement le besoin des commandes de l'agence, dans la limite de la dispo du jour ;
    -- le réassort n'est pas servi.
    select f.*,
           case
             when not f.connue then 0
             when coalesce(f.dispo_aujourdhui, 0) >= f.qte then f.qte
             else least(f.qte, f.besoin_cdc_mois, f.qte_livrable_maintenant)
           end as qte_proposee
    from fin f
  )
  select jsonb_build_object(
    'depot_code', p_depot_code,
    'depot', v_depot,
    'transit_code', v_transit_code,
    'transit_depot', v_transit,
    'reintegrer', p_reintegrer,
    'horizon_jours', v_fin - v_today,
    'date_calcul', now(),
    'stock_maj', (select max(loaded_at) from sage.stock_depot),
    'lignes', coalesce((select jsonb_agg(jsonb_build_object(
        'ref', f.ref, 'ordre', f.ordre, 'connue', f.connue,
        'designation', coalesce(f.designation, f.designation_lue), 'famille', f.famille, 'famille_macro', f.famille_macro,
        'sommeil', f.sommeil, 'arret_appro', f.arret_appro, 'ref_remplacante', f.ref_remplacante,
        'qte', f.qte,
        'stock_fms', f.stock_fms, 'pl_fms', f.pl_fms, 'qte_reservee', f.qte_reservee,
        'dispo_fms', f.dispo_aujourdhui,
        'dispo_immediate', coalesce(f.dispo_aujourdhui, 0) >= f.qte and f.qte > 0,
        'qte_livrable_maintenant', f.qte_livrable_maintenant,
        'qte_proposee', f.qte_proposee,
        'qte_non_servie', f.qte - f.qte_proposee,
        'cdc_agence_fms_mois', f.cdc_agence_fms_mois, 'cdc_agence_fms_total', f.cdc_agence_fms_total, 'nb_cdc_agence_fms', f.nb_cdc_agence_fms,
        'date_dispo', f.date_dispo,
        'prochaine_reception', f.prochaine_reception, 'prochaine_reception_qte', f.prochaine_reception_qte,
        'cdf_fms_total', f.cdf_fms_total,
        'cdc_fms_mois', f.cdc_fms_mois, 'cdc_fms_total', f.cdc_fms_total,
        'stock_agence', f.stock_agence, 'pl_agence', f.pl_agence, 'stock_agence_dispo', f.stock_agence_dispo,
        'min_agence', f.min_agence, 'max_agence', f.max_agence,
        'stock_transit', f.stock_transit,
        'cdc_agence_mois', f.cdc_agence_mois, 'cdc_agence_total', f.cdc_agence_total, 'nb_cdc_agence', f.nb_cdc_agence,
        'besoin_cdc_mois', f.besoin_cdc_mois,
        'verdict', case
            when not f.connue then 'INCONNUE'
            when coalesce(f.dispo_aujourdhui, 0) >= f.qte then 'VALIDER'
            when f.qte_proposee > 0 then 'PARTIEL'
            when f.besoin_cdc_mois > 0 then 'ARBITRER'
            else 'REPORTER' end,
        'motif', case
            when f.besoin_cdc_mois >= f.qte then 'CDC'
            when f.besoin_cdc_mois > 0 then 'MIXTE'
            when f.min_agence > 0 and f.stock_agence - f.pl_agence - f.cdc_agence_mois < f.min_agence then 'MIN'
            else 'REASSORT' end
      ) order by f.ordre, f.ref) from decision f), '[]'::jsonb),
    'cdc_agence', coalesce((select jsonb_agg(jsonb_build_object(
        'ref', c.ref, 'piece', c.numero_piece, 'tiers', c.numero_tiers_entete, 'client', c.intitule_tiers_entete,
        'date_livraison', c.date_livraison, 'qte', c.q, 'dans_horizon', c.d <= v_fin,
        'depart_fms', c.src = 'FMS'
      ) order by c.ref, c.src, c.d, c.numero_piece) from cdc c where c.src = 'AGENCE' or c.fms_agence), '[]'::jsonb)
  ) into v_res;

  return v_res;
end;
$function$;

revoke all on function public.get_controle_transfert_depots() from public, anon;
revoke all on function public.get_controle_transfert(text, jsonb, boolean, integer) from public, anon;
grant execute on function public.get_controle_transfert_depots() to authenticated, service_role;
grant execute on function public.get_controle_transfert(text, jsonb, boolean, integer) to authenticated, service_role;
