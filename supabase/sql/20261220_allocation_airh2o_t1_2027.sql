-- ============================================================================
-- 20261220_allocation_airh2o_t1_2027.sql — Allocation AirH2O : 1er trimestre 2027
-- ----------------------------------------------------------------------------
-- Demande d'Arnaud (20/12/2026) : voir les CDC à livrer en janvier, février et
-- mars, les arrivages de janvier, février et mars, et allouer par agence la
-- part des nouvelles CDF (allocation « T1 2027 », distincte de l'allocation 2026).
--   - table stock_alloc_ro_periode (periode, référence, bloc, quantité) ;
--   - set_allocation_ro_periode(periode, référence, bloc, quantité) : mêmes
--     droits que set_allocation_ro (liste nominative stock_alloc_ro_acces) ;
--   - get_allocation_ro : + 't1', + cdc_t1_m1/m2/m3 dans 'valeurs',
--     + 'allocations_t1'. Le reste est inchangé.
-- ============================================================================

create table if not exists public.stock_alloc_ro_periode (
  periode text not null,
  reference_article text not null,
  bloc text not null,
  quantite numeric not null,
  updated_at timestamptz not null default now(),
  updated_by text,
  primary key (periode, reference_article, bloc)
);
alter table public.stock_alloc_ro_periode enable row level security;
drop policy if exists stock_alloc_ro_periode_select on public.stock_alloc_ro_periode;
create policy stock_alloc_ro_periode_select on public.stock_alloc_ro_periode for select to authenticated using (public.peut_acceder_allocation_ro());

create or replace function public.set_allocation_ro_periode(p_periode text, p_reference text, p_bloc text, p_quantite numeric)
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  if not public.peut_acceder_allocation_ro() then
    raise exception 'Accès réservé' using errcode = '42501';
  end if;
  if coalesce(p_quantite, 0) = 0 then
    delete from public.stock_alloc_ro_periode where periode = p_periode and reference_article = p_reference and bloc = p_bloc;
  else
    insert into public.stock_alloc_ro_periode (periode, reference_article, bloc, quantite, updated_at, updated_by)
    values (p_periode, p_reference, p_bloc, p_quantite, now(), auth.jwt() ->> 'email')
    on conflict (periode, reference_article, bloc) do update
      set quantite = excluded.quantite, updated_at = now(), updated_by = excluded.updated_by;
  end if;
end $function$;
revoke all on function public.set_allocation_ro_periode(text, text, text, numeric) from public, anon;
grant execute on function public.set_allocation_ro_periode(text, text, text, numeric) to authenticated;

CREATE OR REPLACE FUNCTION public.get_allocation_ro()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'sage'
 SET statement_timeout TO '60s'
AS $function$
declare
  v_fin    date := make_date(extract(year from (now() at time zone 'Europe/Paris'))::int, 12, 31);
  v_m1     date := date '2026-09-01';
  v_m      date := date '2026-10-01';
  v_debut  date := date '2026-10-26';
  -- 20/12/2026 (Arnaud) : allocation du 1er trimestre 2027 (nouvelles CDF janvier → mars)
  v_t1     text := '2027-T1';
  v_t1_deb date := date '2027-01-01';
  v_t1_fin date := date '2027-03-31';
  v_complet boolean := public.peut_acceder_allocation_ro();
  v_blocs  text[] := '{}';
  v_res    jsonb;
begin
  if not v_complet then
    v_blocs := public.allocation_ro_blocs_user();
    if coalesce(array_length(v_blocs, 1), 0) = 0 then
      raise exception 'Accès réservé' using errcode = '42501';
    end if;
  end if;

  with cibles as (
    select c->>'ref' as ref, c->>'designation' as designation, c->>'gamme' as gamme,
           (c->>'taille')::numeric as taille, c->>'alim' as alim, (c->>'prix')::numeric as prix,
           (c->>'dispo_fin_dec')::numeric as dispo_fin_dec_ecran
    from jsonb_array_elements(public.get_solutions_ro() -> 'cibles') c
    where (c->>'taille')::numeric >= 3.5
      and (v_complet or c->>'gamme' = '600')   -- 26/10/2026 : vue agence limitée à l'AirH2O 600 (800 dans les équivalences)
  ),
  st as (
    select s.sto_art_num as ref, sum(coalesce(s.sto_qte, 0)) as reel, sum(coalesce(s.sto_prepa, 0)) as prepa
    from sage.stock_depot s join cibles c on c.ref = s.sto_art_num
    group by 1
  ),
  arr_m as (
    select r.reference_article as ref, to_char(r.date_reception_retenue, 'YYYY-MM') as mois, sum(r.quantite_attendue) as q,
           string_agg(distinct r.numero_cdf, ', ') as cdf
    from v_couverture_stock_receptions r join cibles c on c.ref = r.reference_article
    group by 1, 2
  ),
  lignes as (
    select 'ACT' as src, a.type_document as t, a.numero_piece as piece, a.numero_piece_bc as bc,
           coalesce(a.date_bc, a.date_piece) as d_cdc, a.date_piece, a.date_livraison, a.date_bl,
           a.reference_article as ref, a.quantite as q, a.montant_ht as mt,
           a.numero_tiers_entete as tiers, a.intitule_tiers_entete as client, a.collaborateur,
           nullif(trim(a.reference), '') as chantier
    from activite_lignes a join cibles c on c.ref = a.reference_article
    where a.type_document in ('Bon de commande', 'Préparation de livraison', 'Bon de livraison')
    union all
    select 'FAC', f.type_document, f.numero_piece, f.numero_piece_bc, f.date_bc, f.date_facture, f.date_livraison, f.date_bl,
           f.reference_article, f.quantite, f.montant_ht, f.numero_tiers_entete, f.intitule_tiers_entete, f.collaborateur,
           nullif(trim(f.reference), '')
    from facture_lignes f join cibles c on c.ref = f.reference_article
    where f.date_bl >= v_m1
  ),
  lignes_ag as (
    select l.*, t.representant,
           coalesce(nullif(case when coalesce(c.agence, 'NON AFFECTE') = 'NON AFFECTE' then cp.agence end, ''), c.agence, 'NON AFFECTE') as agence,
           case
             when l.t = 'Bon de commande' and (l.date_livraison is null or l.date_livraison <= v_fin) then 'CDC'
             when l.t = 'Bon de commande' then 'CDC_ANNEE_SUIVANTE'
             when l.t = 'Préparation de livraison' and l.date_piece >= v_debut then 'POST_PL'
             when l.t = 'Préparation de livraison' then 'PL'
             when l.date_bl >= v_debut then 'POST_BL'
             when l.date_bl >= v_m then 'BL_M'
             when l.date_bl >= v_m1 then 'BL_M1'
           end as nature
    from lignes l
    left join ref_tiers t on t.numero = l.tiers
    left join ref_collaborateurs c on c.nom = t.representant
    left join lateral (
      select c2.agence from ref_collaborateurs c2
      where c2.nom_prenom = l.collaborateur or c2.nom = split_part(l.collaborateur, ' ', 1)
      limit 1
    ) cp on true
  ),
  lignes_bloc as (
    select * from (
      select la.*,
             case when la.representant = 'AAITHURBIDE' or la.agence = 'SAV/JMLADEUIX' then 'JITHURBIDE' else la.agence end as bloc
      from lignes_ag la
      where la.nature is not null
    ) x
    where v_complet or x.bloc = any(v_blocs)
  ),
  agg as (
    select ref, bloc,
           sum(q) filter (where nature = 'BL_M1') as bl_m1,
           sum(q) filter (where nature = 'BL_M') as bl_m,
           sum(q) filter (where nature = 'PL') as pl,
           sum(q) filter (where nature in ('POST_BL', 'POST_PL')) as post,
           sum(q) filter (where nature = 'CDC') as cdc,
           sum(q) filter (where nature = 'CDC_ANNEE_SUIVANTE') as cdc_suiv,
           sum(q) filter (where nature = 'CDC_ANNEE_SUIVANTE' and date_livraison >= v_t1_deb and date_livraison < (v_t1_deb + interval '1 month')::date) as cdc_t1_m1,
           sum(q) filter (where nature = 'CDC_ANNEE_SUIVANTE' and date_livraison >= (v_t1_deb + interval '1 month')::date and date_livraison < (v_t1_deb + interval '2 month')::date) as cdc_t1_m2,
           sum(q) filter (where nature = 'CDC_ANNEE_SUIVANTE' and date_livraison >= (v_t1_deb + interval '2 month')::date and date_livraison <= v_t1_fin) as cdc_t1_m3
    from lignes_bloc group by 1, 2
  ),
  couv as (
    select v.numero_document, v.reference_article,
           (array_agg(v.statut_couverture order by case v.statut_couverture when 'RUPTURE' then 0 when 'RECEPTION_TARDIVE' then 1 when 'A_COUVRIR_PAR_APPRO' then 2 when 'COUVERT_PAR_RECEPTION' then 3 else 4 end))[1] as statut,
           max(v.date_couverture_estimee) as date_couv,
           max(v.retard_estime_jours) as retard,
           string_agg(distinct coalesce(v.couverture_cdf, v.prochaine_reception_cdf), ', ') as cdf
    from v_portefeuille_couverture_stock v
    join cibles c on c.ref = v.reference_article
    group by 1, 2
  ),
  -- 02/11/2026 : file « à son tour » (toutes agences) pour juger les PL et les BL depuis le 26/10
  file_dem as (
    select x.*, sum(x.q) over (partition by x.ref order by x.k1, x.k2, x.piece, x.nature rows unbounded preceding) as fin_pos
    from (
      select la.ref, la.piece, la.nature, la.date_livraison, la.d_cdc,
             coalesce(la.date_livraison, la.d_cdc, la.date_piece) as k1, coalesce(la.d_cdc, la.date_piece) as k2, sum(la.q) as q
      from lignes_ag la
      where la.nature in ('CDC', 'CDC_ANNEE_SUIVANTE', 'PL', 'POST_PL', 'POST_BL') and coalesce(la.q, 0) > 0
      group by 1, 2, 3, 4, 5, 6, 7
    ) x
  ),
  file_sup as (
    select c.ref, 0 as ord, (now() at time zone 'Europe/Paris')::date as d,
           coalesce(st.reel, 0) + coalesce((select sum(fd.q) from file_dem fd where fd.ref = c.ref and fd.nature = 'POST_BL'), 0) as q,
           null::text as cdf
    from cibles c left join st on st.ref = c.ref
    union all
    select r.reference_article, 1, r.date_reception_retenue, r.quantite_attendue, r.numero_cdf
    from v_couverture_stock_receptions r join cibles c on c.ref = r.reference_article
  ),
  file_sup_c as (
    select s.*, sum(s.q) over (partition by s.ref order by s.ord, s.d, s.cdf rows unbounded preceding) as cumul from file_sup s
  ),
  file_res as (
    select fd.ref, fd.piece, fd.nature, fd.date_livraison, fd.d_cdc,
           case when f.ord is null then 'RUPTURE' when f.ord = 0 then 'COUVERT'
                when fd.date_livraison is null or f.d <= fd.date_livraison then 'COUVERT_PAR_RECEPTION'
                else 'RECEPTION_TARDIVE' end as statut,
           case when f.ord = 1 then f.cdf end as cdf,
           case when f.ord = 1 then f.d end as date_file,
           case when f.ord = 1 and fd.date_livraison is not null and f.d > fd.date_livraison then f.d - fd.date_livraison else 0 end as retard,
           db.nb as doublees, db.q as doublees_q, db.cdcs as doublees_cdc
    from file_dem fd
    left join lateral (
      select sc.ord, sc.d, sc.cdf from file_sup_c sc
      where sc.ref = fd.ref and sc.q > 0 and sc.cumul >= fd.fin_pos
      order by sc.ord, sc.d, sc.cdf limit 1
    ) f on true
    left join lateral (
      select count(*) as nb, sum(o.q) as q, string_agg(o.piece, ', ' order by o.k1, o.k2) as cdcs
      from file_dem o
      join couv cv2 on cv2.numero_document = o.piece and cv2.reference_article = o.ref
      where coalesce(f.ord, 1) <> 0
        and o.ref = fd.ref and o.nature = 'CDC' and cv2.statut <> 'COUVERT'
        and (o.k1, o.k2, o.piece) < (fd.k1, fd.k2, fd.piece)
    ) db on true
    where fd.nature in ('PL', 'POST_PL', 'POST_BL')
  ),
  -- 26/10/2026 : allocation pas encore commandée (Allocation − CDC Liv − BL/PL depuis le 26/10)
  -- et date à laquelle elle est disponible : les CDC 2026 ouvertes (toutes agences) sont servies d'abord,
  -- sur le Dispo puis les CDF par date de réception ; le reste de chaque agence vient ensuite (calcul par agence).
  agg_all as (
    select ref, case when representant = 'AAITHURBIDE' or agence = 'SAV/JMLADEUIX' then 'JITHURBIDE' else agence end as bloc,
           sum(q) filter (where nature = 'CDC') as cdc,
           sum(q) filter (where nature in ('POST_BL', 'POST_PL')) as post
    from lignes_ag where nature is not null group by 1, 2
  ),
  sup as (
    select c.ref, 0 as ord, (now() at time zone 'Europe/Paris')::date as d,
           greatest(coalesce(st.reel, 0) - coalesce(st.prepa, 0), 0) as q, null::text as cdf
    from cibles c left join st on st.ref = c.ref
    union all
    select r.reference_article, 1, r.date_reception_retenue, r.quantite_attendue, r.numero_cdf
    from v_couverture_stock_receptions r join cibles c on c.ref = r.reference_article
  ),
  sup_c as (
    select s.*, sum(s.q) over (partition by s.ref order by s.ord, s.d, s.cdf rows unbounded preceding) as cumul from sup s
  ),
  dem as (select ref, sum(q) as q_cdc from lignes_ag where nature = 'CDC' group by 1),
  rst as (
    select a.reference_article as ref, a.bloc, a.quantite as alloc, coalesce(ag.cdc, 0) as cdc, coalesce(ag.post, 0) as post,
           a.quantite - coalesce(ag.cdc, 0) - coalesce(ag.post, 0) as reste,
           coalesce(dm.q_cdc, 0) as q_cdc_tot,
           coalesce((select s.q from sup s where s.ref = a.reference_article and s.ord = 0), 0) as dispo
    from stock_alloc_ro a
    join cibles c on c.ref = a.reference_article
    left join agg_all ag on ag.ref = a.reference_article and ag.bloc = a.bloc
    left join dem dm on dm.ref = a.reference_article
    where a.quantite - coalesce(ag.cdc, 0) - coalesce(ag.post, 0) > 0
  ),
  -- Restes servis à la suite, toutes agences (ANGLET, SAV / JMLADEUIX, puis ordre alphabétique),
  -- pour ne pas compter deux fois le même stock libre ; filtre de visibilité appliqué après le calcul.
  rst_cum as (
    select r.*, r.q_cdc_tot + sum(r.reste) over (partition by r.ref order by case r.bloc when 'ANGLET' then 0 when 'JITHURBIDE' then 1 else 2 end, r.bloc
                                                 rows unbounded preceding) as fin_pos
    from rst r
  ),
  rst_d as (
    select r.*, greatest(0, least(r.reste, r.dispo - (r.fin_pos - r.reste))) as q_stock, f.d as date_dispo, f.cdf, f.ord,
           (select coalesce(jsonb_agg(jsonb_build_object('cdf', sc.cdf, 'date', sc.d,
                      'q', least(sc.cumul, r.fin_pos) - greatest(sc.cumul - sc.q, r.fin_pos - r.reste)) order by sc.ord, sc.d, sc.cdf), '[]'::jsonb)
              from sup_c sc
              where sc.ref = r.ref and sc.q > 0 and sc.cumul > r.fin_pos - r.reste and sc.cumul - sc.q < r.fin_pos) as sources
    from rst_cum r
    left join lateral (
      select sc.d, sc.cdf, sc.ord from sup_c sc
      where sc.ref = r.ref and sc.q > 0 and sc.cumul >= r.fin_pos
      order by sc.ord, sc.d, sc.cdf limit 1
    ) f on true
    where v_complet or r.bloc = any(v_blocs)
  ),
  blocs as (
    select b.bloc from (
      select distinct bloc from lignes_bloc
      union select 'JITHURBIDE' union select 'ANGLET'
      union select distinct a.bloc from stock_alloc_ro a
      union select distinct p.bloc from stock_alloc_ro_periode p where p.periode = v_t1
      union select unnest(v_blocs)
    ) b
    where v_complet or b.bloc = any(v_blocs)
  )
  select jsonb_build_object(
    'genere_le', now(),
    'import_sage_le', (select max(loaded_at) from sage.stock_depot),
    'fin_annee', v_fin,
    'mois_m1', v_m1, 'mois_m', v_m, 'debut_alloc', v_debut,
    't1', jsonb_build_object('periode', v_t1, 'debut', v_t1_deb, 'fin', v_t1_fin),
    'mode', case when v_complet then 'complet' else 'agence' end,
    'blocs_user', to_jsonb(v_blocs),
    'restes', (select coalesce(jsonb_agg(jsonb_build_object('ref', ref, 'bloc', bloc, 'alloc', alloc, 'cdc', cdc, 'post', post, 'reste', reste,
                 'q_stock', q_stock, 'q_cdf', reste - q_stock, 'date_dispo', date_dispo,
                 'cdf', case when ord = 1 then cdf end, 'insuffisant', date_dispo is null, 'sources', sources) order by ref, bloc), '[]'::jsonb) from rst_d),
    'refs', (select coalesce(jsonb_agg(jsonb_build_object(
               'ref', c.ref, 'designation', c.designation, 'gamme', c.gamme, 'taille', c.taille, 'alim', c.alim, 'prix', c.prix,
               'reel', case when v_complet then coalesce(st.reel, 0) end,
               'prepa', case when v_complet then coalesce(st.prepa, 0) end,
               'dispo', case when v_complet then coalesce(st.reel, 0) - coalesce(st.prepa, 0) end,
               'arrivage_annee', case when v_complet then coalesce((select sum(q) from arr_m where arr_m.ref = c.ref and arr_m.mois <= to_char(v_fin, 'YYYY-MM')), 0) end,
               'arrivages', case when v_complet then coalesce((select jsonb_agg(jsonb_build_object('mois', mois, 'q', q, 'cdf', cdf) order by mois) from arr_m where arr_m.ref = c.ref), '[]'::jsonb) else '[]'::jsonb end,
               'dispo_fin_dec_ecran', case when v_complet then c.dispo_fin_dec_ecran end
             ) order by c.taille, c.gamme, c.alim desc), '[]'::jsonb) from cibles c left join st on st.ref = c.ref),
    'blocs', (select coalesce(jsonb_agg(bloc order by case bloc when 'ANGLET' then 0 when 'JITHURBIDE' then 1 else 2 end, bloc), '[]'::jsonb) from blocs),
    'valeurs', (select coalesce(jsonb_agg(jsonb_build_object('ref', ref, 'bloc', bloc,
                 'bl_m1', coalesce(bl_m1, 0), 'bl_m', coalesce(bl_m, 0), 'pl', coalesce(pl, 0), 'post', coalesce(post, 0),
                 'cdc', coalesce(cdc, 0), 'cdc_suiv', coalesce(cdc_suiv, 0),
                 'cdc_t1_m1', coalesce(cdc_t1_m1, 0), 'cdc_t1_m2', coalesce(cdc_t1_m2, 0), 'cdc_t1_m3', coalesce(cdc_t1_m3, 0))), '[]'::jsonb) from agg),
    'allocations_t1', (select coalesce(jsonb_agg(jsonb_build_object('ref', p.reference_article, 'bloc', p.bloc, 'quantite', p.quantite,
                      'updated_at', p.updated_at, 'updated_by', p.updated_by)), '[]'::jsonb)
                    from stock_alloc_ro_periode p where p.periode = v_t1 and (v_complet or p.bloc = any(v_blocs))),
    'allocations', (select coalesce(jsonb_agg(jsonb_build_object('ref', a.reference_article, 'bloc', a.bloc, 'quantite', a.quantite,
                      'updated_at', a.updated_at, 'updated_by', a.updated_by)), '[]'::jsonb)
                    from stock_alloc_ro a where v_complet or a.bloc = any(v_blocs)),
    'lignes', (select coalesce(jsonb_agg(jsonb_build_object(
                 'ref', lb.ref, 'bloc', lb.bloc, 'nature', lb.nature, 'piece', lb.piece,
                 'cdc', case when lb.t = 'Bon de commande' then lb.piece else lb.bc end,
                 'date_cdc', case when lb.t = 'Bon de commande' then lb.date_piece else lb.d_cdc end,
                 'date_piece', lb.date_piece,
                 'date_livraison', lb.date_livraison, 'date_bl', lb.date_bl, 'q', lb.q, 'montant_ht', round(lb.mt::numeric, 0),
                 'tiers', lb.tiers, 'client', lb.client, 'chantier', lb.chantier, 'representant', lb.representant, 'agence', lb.agence
               ) || jsonb_build_object(
                 'couv_statut', cv.statut, 'couv_cdf', cv.cdf, 'couv_date', cv.date_couv, 'couv_retard', cv.retard,
                 'file_statut', fr.statut, 'file_cdf', fr.cdf, 'file_date', fr.date_file, 'file_retard', fr.retard,
                 'file_doublees', fr.doublees, 'file_doublees_q', fr.doublees_q, 'file_doublees_cdc', fr.doublees_cdc
               ) order by lb.ref, lb.nature, coalesce(lb.date_bl, lb.date_livraison)), '[]'::jsonb) from lignes_bloc lb
               left join couv cv on lb.nature in ('CDC', 'CDC_ANNEE_SUIVANTE') and cv.numero_document = lb.piece and cv.reference_article = lb.ref
               left join file_res fr on fr.ref = lb.ref and fr.piece = lb.piece and fr.nature = lb.nature
                 and fr.date_livraison is not distinct from lb.date_livraison and fr.d_cdc is not distinct from lb.d_cdc)
  ) into v_res;

  return v_res;
end $function$;
