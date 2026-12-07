-- ============================================================================
-- 20261207a_demarrage_blg_agences.sql — Démarrage BLG (07/12/2026)
-- ----------------------------------------------------------------------------
-- 1. Liste fixe des agences du démarrage, arrêtée par Arnaud le 07/12/2026 :
--    Anglet, Pau, Dax, Arcachon, Marmande, Mérignac, Artigues, Brive,
--    La Rochelle, Angoulême, Périgueux. Les dépôts / établissements BLG sont
--    rattachés à ces libellés par mot-clé ; FMS reste à part (plateforme) et
--    tout le reste tombe dans « Autres ». Même liste côté écran (lib/demarrageBlg.ts).
-- 2. Correction du calcul de marge des devis : les lignes sans prix d'achat
--    fiable (PR nul — ~60 % des lignes de devis BLG au 04/12/2026 — ou PR
--    > 3 × prix net) sont exclues de la marge et comptées à part. Portée par
--    demarrage_flux_jour_v2 (nouvelle signature de retour, sans DROP de
--    l'ancienne demarrage_flux_jour qui n'est plus appelée).
-- 3. demarrage_monitoring lit demarrage_flux_jour_v2 et la liste fixe.
-- ============================================================================

create or replace function public.demarrage_agences_liste()
returns text[]
language sql
immutable
as $function$
  select array['Anglet', 'Pau', 'Dax', 'Arcachon', 'Marmande', 'Mérignac', 'Artigues', 'Brive', 'La Rochelle', 'Angoulême', 'Périgueux'];
$function$;

create or replace function public.demarrage_agence(p_libelle text)
returns text
language sql
immutable
as $function$
  select case
    when n ~ '\mANGLET\M'    then 'Anglet'
    when n ~ '\mPAU\M'       then 'Pau'
    when n ~ '\mDAX\M'       then 'Dax'
    when n ~ 'ARCACHON'       then 'Arcachon'
    when n ~ 'MARMAN'         then 'Marmande'
    when n ~ 'MERIGNAC'       then 'Mérignac'
    when n ~ 'ARTIGUES'       then 'Artigues'
    when n ~ 'BRIVE'          then 'Brive'
    when n ~ 'ROCHELLE|LAROCH' then 'La Rochelle'
    when n ~ 'ANGOUL'         then 'Angoulême'
    when n ~ 'PERIGUEUX'      then 'Périgueux'
    when n ~ '\mFMS\M|DPFMS'  then 'FMS'
    else 'Autres'
  end
  from (select public.demarrage_norm(p_libelle) n) x;
$function$;

create or replace function public.demarrage_flux_jour_v2(p_jour date)
returns table (
  agence text,
  bl_nb bigint, bl_ht numeric,
  cdc_nb bigint, cdc_ht numeric,
  devis_nb bigint, devis_ht numeric, devis_ht_marge numeric, devis_marge numeric, devis_marge_neg bigint, devis_pr_aberrant bigint,
  trf_demandes bigint, trf_realises bigint,
  rec_nb bigint
)
language plpgsql
stable security definer
set search_path to 'public', 'blg', 'pg_temp'
as $function$
declare
  v_de timestamptz := p_jour::timestamp at time zone 'Europe/Paris';
  v_a  timestamptz := (p_jour + 1)::timestamp at time zone 'Europe/Paris';
begin
  return query execute $q$
    with
    bl as (
      select public.demarrage_agence(coalesce(wl.title, wm.title, me.company_name)) agence,
             count(distinct mm.id) nb,
             sum(mml.quantity * sl.unitary_price * (1 - coalesce(sl.discount, 0))) ht
      from blg.movement_movement mm
      join blg.movement_movement_line mml on mml.movement_fk = mm.id
      left join blg.sale_quote_line sl on sl.id = mml.line_fk
      left join blg.article_warehouse wl on wl.id = mml.source_warehouse_fk
      left join blg.article_warehouse wm on wm.id = mm.source_warehouse_fk
      left join blg.partner_base_partner me on me.id = mm.emitter_fk
      where mm.type = 'deliveryOrder' and mm.movement_type_fk = 101
        and mm.created_at >= $1 and mm.created_at < $2
      group by 1
    ),
    cdc as (
      select public.demarrage_agence(em.company_name) agence, count(*) nb, sum(q.amount) ht
      from blg.sale_quote q
      left join blg.partner_base_partner em on em.id = q.emitter_fk
      where q.type = 'sale' and q.internal_transfer_type_fk is null
        and q.order_date >= $1 and q.order_date < $2
      group by 1
    ),
    dl as (
      select q.id, public.demarrage_agence(em.company_name) agence,
             l.quantity * l.unitary_price * (1 - coalesce(l.discount, 0)) ht,
             l.quantity * coalesce(l.purchase_price, 0) pr,
             (l.unitary_price * (1 - coalesce(l.discount, 0)) > 0
               and (coalesce(l.purchase_price, 0) <= 0
                    or l.purchase_price > 3 * l.unitary_price * (1 - coalesce(l.discount, 0)))) aberrant
      from blg.sale_quote q
      left join blg.partner_base_partner em on em.id = q.emitter_fk
      left join blg.sale_quote_line l on l.quote_fk = q.id and l.article_fk is not null
      where q.type = 'sale' and q.internal_transfer_type_fk is null
        and q.created_at >= $1 and q.created_at < $2
    ),
    dv as (
      select id, agence,
             sum(ht) ht,
             sum(ht) filter (where not coalesce(aberrant, false) and ht > 0) ht_marge,
             sum(ht - pr) filter (where not coalesce(aberrant, false) and ht > 0) marge,
             count(*) filter (where aberrant) aberrant
      from dl group by 1, 2
    ),
    devis as (
      select dv.agence, count(*) nb, sum(dv.ht) ht, sum(dv.ht_marge) ht_marge, sum(dv.marge) marge,
             count(*) filter (where coalesce(dv.ht_marge, 0) > 0 and coalesce(dv.marge, 0) <= 0) neg,
             sum(dv.aberrant) aberrant
      from dv group by 1
    ),
    trf_d as (
      select public.demarrage_agence(em.company_name) agence, count(*) nb
      from blg.sale_quote q
      left join blg.partner_base_partner em on em.id = q.emitter_fk
      where q.internal_transfer_type_fk is not null
        and q.created_at >= $1 and q.created_at < $2
      group by 1
    ),
    trf_r as (
      select public.demarrage_agence(coalesce(wd.title, wm.title, me.company_name)) agence, count(distinct mm.id) nb
      from blg.movement_movement mm
      left join blg.movement_movement_line mml on mml.movement_fk = mm.id
      left join blg.article_warehouse wd on wd.id = mml.destination_warehouse_fk
      left join blg.article_warehouse wm on wm.id = mm.destination_warehouse_fk
      left join blg.partner_base_partner me on me.id = mm.emitter_fk
      where mm.movement_type_fk in (301, 303, 305)
        and mm.created_at >= $1 and mm.created_at < $2
      group by 1
    ),
    rec as (
      select public.demarrage_agence(coalesce(wd.title, wm.title, me.company_name)) agence, count(distinct mm.id) nb
      from blg.movement_movement mm
      left join blg.movement_movement_line mml on mml.movement_fk = mm.id
      left join blg.article_warehouse wd on wd.id = mml.destination_warehouse_fk
      left join blg.article_warehouse wm on wm.id = mm.destination_warehouse_fk
      left join blg.partner_base_partner me on me.id = mm.emitter_fk
      where mm.movement_type_fk = 201
        and mm.created_at >= $1 and mm.created_at < $2
      group by 1
    ),
    ag as (
      select agence from bl union select agence from cdc union select agence from devis
      union select agence from trf_d union select agence from trf_r union select agence from rec
    )
    select ag.agence,
           coalesce(bl.nb, 0)::bigint, round(coalesce(bl.ht, 0)::numeric, 2),
           coalesce(cdc.nb, 0)::bigint, round(coalesce(cdc.ht, 0)::numeric, 2),
           coalesce(devis.nb, 0)::bigint, round(coalesce(devis.ht, 0)::numeric, 2), round(coalesce(devis.ht_marge, 0)::numeric, 2),
           round(coalesce(devis.marge, 0)::numeric, 2), coalesce(devis.neg, 0)::bigint, coalesce(devis.aberrant, 0)::bigint,
           coalesce(trf_d.nb, 0)::bigint, coalesce(trf_r.nb, 0)::bigint,
           coalesce(rec.nb, 0)::bigint
    from ag
    left join bl on bl.agence = ag.agence
    left join cdc on cdc.agence = ag.agence
    left join devis on devis.agence = ag.agence
    left join trf_d on trf_d.agence = ag.agence
    left join trf_r on trf_r.agence = ag.agence
    left join rec on rec.agence = ag.agence
  $q$ using v_de, v_a;
end
$function$;

revoke all on function public.demarrage_flux_jour_v2(date) from public, anon, authenticated;

create or replace function public.demarrage_monitoring(p_jour date default null)
returns jsonb
language plpgsql
stable security definer
set search_path to 'public', 'pg_temp'
as $function$
declare
  v_jour   date;
  v_veille date;
  v_n1     date;
  v_res    jsonb;
begin
  if not public.demarrage_est_support() then
    raise exception 'Accès réservé au support démarrage BLG';
  end if;

  -- Par défaut : dernier jour ouvré (lundi-vendredi) présent dans BLG ; la synchro tourne la nuit.
  v_jour := coalesce(p_jour, (
    select (max(created_at) at time zone 'Europe/Paris')::date
    from blg.movement_movement
    where type = 'deliveryOrder' and movement_type_fk = 101
      and created_at < now() + interval '1 day'
      and created_at > now() - interval '30 days'
      and extract(isodow from created_at at time zone 'Europe/Paris') < 6
  ), current_date);
  v_veille := v_jour - case extract(isodow from v_jour)::int when 1 then 3 when 7 then 2 else 1 end;
  v_n1 := v_jour - 364;

  with j as (select * from public.demarrage_flux_jour_v2(v_jour)),
       v as (select * from public.demarrage_flux_jour_v2(v_veille)),
       n as (select * from public.demarrage_flux_jour_v2(v_n1)),
       t as (
         select agence,
                count(*) filter (where (created_at at time zone 'Europe/Paris')::date = v_jour) ouverts_jour,
                count(*) filter (where statut <> 'RESOLU') non_resolus,
                count(*) filter (where statut <> 'RESOLU' and bloquant) bloquants,
                count(*) filter (where statut <> 'RESOLU' and type_probleme = 'NE_SAIS_PAS_FAIRE') formation
         from public.demarrage_tickets group by agence
       ),
       m as (select * from public.demarrage_meteo where jour = v_jour),
       ag as (
         select unnest(public.demarrage_agences_liste()) as agence
         union select agence from j union select agence from n union select agence from t
       ),
       lignes as (
         select ag.agence,
                jsonb_build_object(
                  'agence', ag.agence,
                  'j', to_jsonb(j) - 'agence',
                  'veille', to_jsonb(v) - 'agence',
                  'n1', to_jsonb(n) - 'agence',
                  'tickets', jsonb_build_object('ouverts_jour', coalesce(t.ouverts_jour, 0), 'non_resolus', coalesce(t.non_resolus, 0),
                                                'bloquants', coalesce(t.bloquants, 0), 'formation', coalesce(t.formation, 0)),
                  'meteo', case when m.agence is null then null
                                else jsonb_build_object('note', m.note, 'commentaire', m.commentaire, 'auteur', m.auteur, 'updated_at', m.updated_at) end
                ) l
         from ag
         left join j on j.agence = ag.agence
         left join v on v.agence = ag.agence
         left join n on n.agence = ag.agence
         left join t on t.agence = ag.agence
         left join m on m.agence = ag.agence
       )
  select jsonb_build_object(
    'jour', v_jour,
    'veille', v_veille,
    'n1', v_n1,
    'synchro', (select max(updated_at) from blg.sync_state where mysql_table in ('movement_movement', 'sale_quote')),
    'synthese', (select jsonb_build_object('note', note, 'commentaire', commentaire, 'auteur', auteur, 'updated_at', updated_at)
                   from public.demarrage_meteo where jour = v_jour and agence = '__ENTREPRISE__'),
    'agences', coalesce((select jsonb_agg(l order by agence) from lignes), '[]'::jsonb)
  ) into v_res;

  return v_res;
end
$function$;

grant execute on function public.demarrage_monitoring(date) to authenticated;
