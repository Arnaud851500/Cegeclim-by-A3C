-- ============================================================================
-- 20261204d_demarrage_blg_monitoring.sql — Démarrage BLG : monitoring quotidien
-- (04/12/2026)
-- ----------------------------------------------------------------------------
-- Deuxième brique du pavé « Démarrage BLG » (bloc Projet BLG) : l'écran
-- /demarrage-blg/monitoring qui sert au point quotidien avec la direction.
--
--   1. Flux BLG par agence pour un jour J, comparés à la veille ouvrée et au
--      même jour de la semaine N-1 (J - 364) :
--        BL (sortie de stock client)   nombre, CA HT livré
--        CDC (order_date)              nombre, montant HT
--        Devis (création)              nombre, montant HT, marge HT, devis à marge ≤ 0,
--                                      lignes à prix d'achat aberrant (PR > 3 × prix net :
--                                      PAMP faux dans BLG, exclues du calcul de marge)
--        Transferts                    demandes (sale_quote avec type de transfert
--                                      interne) et transferts réalisés (mouvements
--                                      301 / 303 / 305)
--        Réceptions fournisseurs       mouvements 201 « Entrée en stock »
--      Montant d'une ligne = prix unitaire × (1 − remise) × quantité (remise
--      et TVA BLG stockées en fraction : 0,62 = 62 %). Marge = (prix net − prix
--      d'achat) × quantité.
--      Rattachement à l'agence : dépôt de la ligne de mouvement (BL, réceptions,
--      transferts réalisés) ; établissement émetteur de l'en-tête (devis, CDC,
--      demandes de transfert) — règle d'Arnaud du 17/11/2026.
--   2. Météo de l'équipe projet : une note 1 (orage) → 4 (soleil) et un
--      commentaire par agence et par jour, plus la synthèse du jour
--      (agence = '__ENTREPRISE__').
--
-- Accès : support démarrage (demarrage_est_support()).
-- Les données BLG arrivent par la synchro VPS (sync_business.js, 03:30) : la
-- fraîcheur est renvoyée dans « synchro » pour l'afficher à l'écran.
-- ============================================================================

-- Index pour la lecture des CDC par date de commande.
create index if not exists idx_sale_quote_type_order_date on blg.sale_quote (type, order_date);
create index if not exists idx_sale_quote_transfert_created on blg.sale_quote (created_at) where internal_transfer_type_fk is not null;
create index if not exists idx_movement_movement_type_fk_created on blg.movement_movement (movement_type_fk, created_at);

-- 1. Libellé BLG (dépôt, établissement) → agence de la table agences ----------
create or replace function public.demarrage_norm(p text)
returns text
language sql
immutable
as $function$
  select upper(translate(coalesce(p, ''), 'àâäéèêëîïôöùûüçÀÂÄÉÈÊËÎÏÔÖÙÛÜÇ', 'aaaeeeeiioouuucAAAEEEEIIOOUUUC'));
$function$;

create or replace function public.demarrage_agence(p_libelle text)
returns text
language sql
stable
set search_path to 'public', 'pg_temp'
as $function$
  select coalesce(
    (select a.agence
       from public.agences a
      where coalesce(a.agence, '') <> ''
        and public.demarrage_norm(p_libelle) like '%' || public.demarrage_norm(a.agence) || '%'
      order by length(a.agence) desc
      limit 1),
    case when public.demarrage_norm(p_libelle) like '%SIEGE%' then 'Siège / services' end,
    nullif(btrim(p_libelle), ''),
    'Non rattaché'
  );
$function$;

-- 2. Météo et synthèse du jour --------------------------------------------------
create table if not exists public.demarrage_meteo (
  jour        date not null,
  agence      text not null,
  note        smallint check (note between 1 and 4),
  commentaire text not null default '',
  auteur      text not null default public.current_user_email(),
  updated_at  timestamptz not null default now(),
  primary key (jour, agence)
);

alter table public.demarrage_meteo enable row level security;
drop policy if exists demarrage_meteo_tout on public.demarrage_meteo;
create policy demarrage_meteo_tout on public.demarrage_meteo
  for all to authenticated
  using (public.demarrage_est_support()) with check (public.demarrage_est_support());

create or replace function public.demarrage_meteo_touch()
returns trigger
language plpgsql
as $function$
begin
  new.updated_at := now();
  new.auteur := coalesce(public.current_user_email(), new.auteur);
  return new;
end
$function$;

drop trigger if exists trg_demarrage_meteo_touch on public.demarrage_meteo;
create trigger trg_demarrage_meteo_touch
before insert or update on public.demarrage_meteo
for each row execute function public.demarrage_meteo_touch();

-- 3. Indicateurs d'un jour par agence -------------------------------------------
-- PL/pgSQL + EXECUTE : plan calculé sur les dates réelles (leçon du 17/09/2026
-- sur get_vision_tci_bl_journalier, plan générique figé sur les fonctions SQL).
drop function if exists public.demarrage_flux_jour(date);
create or replace function public.demarrage_flux_jour(p_jour date)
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
               and coalesce(l.purchase_price, 0) > 3 * l.unitary_price * (1 - coalesce(l.discount, 0))) aberrant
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

revoke all on function public.demarrage_flux_jour(date) from public, anon, authenticated;

-- 4. Tableau du jour : J, veille ouvrée, N-1, tickets, météo -------------------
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

  -- Par défaut : dernier jour ouvré présent dans BLG (la synchro tourne la nuit).
  v_jour := coalesce(p_jour, (
    select (max(created_at) at time zone 'Europe/Paris')::date
    from blg.movement_movement
    where type = 'deliveryOrder' and movement_type_fk = 101
      and created_at < now() + interval '1 day'
  ), current_date);
  v_veille := v_jour - case extract(isodow from v_jour)::int when 1 then 3 when 7 then 2 else 1 end;
  v_n1 := v_jour - 364;

  with j as (select * from public.demarrage_flux_jour(v_jour)),
       v as (select * from public.demarrage_flux_jour(v_veille)),
       n as (select * from public.demarrage_flux_jour(v_n1)),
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
         select a.agence from public.agences a where lower(coalesce(a.statut, '')) <> 'fermé'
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
