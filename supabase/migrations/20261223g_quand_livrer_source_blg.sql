-- ============================================================================
-- 20261223g_quand_livrer_source_blg.sql
-- « Quand puis-je livrer ? » : lecture du stock SAGE ou BLG selon le domaine
-- « stock » (page bis : /quand-livrer/bis). Les dates de disponibilité passent
-- déjà par les vues rebranchées en 20261223f ; reste le prix de revient.
-- 1. interne.refresh_stock_depot_blg : article en stock dans BLG sans CMUP SAGE
--    -> dernier prix d'achat SAGE ; sans prix connu, montant vide et non plus 0.
-- 2. ql_article_infos lit interne.stock_depot.
-- Aucun changement visible tant que le réglage reste sur SAGE.
-- ============================================================================

create or replace function interne.refresh_stock_depot_blg()
returns integer
language plpgsql
security definer
set search_path = ''
set statement_timeout = '120s'
as $$
declare
  v_lignes integer;
begin
  if not pg_try_advisory_xact_lock(hashtext('refresh_stock_depot_blg')) then
    return null;
  end if;

  create temp table _stock_blg on commit drop as
  with dep as (
    select distinct on (cle) cle, sto_dep, sto_dep_num
      from (
        select upper(btrim(s.sto_dep)) cle, s.sto_dep, s.sto_dep_num, 1 as prio from sage.stock_depot s
        union all
        select upper(btrim(j.sto_dep)), j.sto_dep, j.sto_dep_num, 2
          from public.stock_depot_snapshot_journalier j
         where j.date_stock > current_date - 60
      ) x
     order by cle, prio
  ), b as (
    select coalesce(k.ar_ref, nullif(btrim(p.internal_reference), ''), btrim(p.reference)) as ref,
           coalesce(d.sto_dep, btrim(w.title)) as dep,
           coalesce(d.sto_dep_num, w.code) as dep_num,
           sum(s.quantity)::numeric as qte
      from blg.article_part_stock s
      join blg.article_warehouse w on w.id = s.warehouse_fk
      join blg.article_part p on p.id = s.part_fk
      left join (select distinct on (part_id) part_id, ar_ref
                   from public.v_controle_article_blg_cles order by part_id, prio, ar_ref) k on k.part_id = p.id
      left join dep d on d.cle = upper(btrim(w.title))
     where s.quantity <> 0
       and w.code <> 'DPCTM33700'
     group by 1, 2, 3
  ), cmup as (
    select sto_art_num, sum(sto_montant) / nullif(sum(sto_qte), 0) as pu
      from sage.stock_depot group by 1 having sum(sto_qte) > 0
  ), achat as (
    select art_num, max(nullif(art_derprixach, 0)) as pu from sage.articles group by 1
  )
  select coalesce(s.id, 0) as id,
         coalesce(s.sto_dep_num, b.dep_num) as sto_dep_num,
         coalesce(s.sto_dep, b.dep) as sto_dep,
         s.sto_depprinc, s.sto_art_uk,
         coalesce(s.sto_art_num, b.ref) as sto_art_num,
         s.sto_agno1, s.sto_agno2, s.sto_enumere1, s.sto_enumere2,
         coalesce(s.sto_res, 0) as sto_res,
         coalesce(s.sto_cde, 0) as sto_cde,
         coalesce(b.qte, 0) + coalesce(s.sto_cde, 0) - coalesce(s.sto_res, 0) - coalesce(s.sto_prepa, 0) as sto_aterme,
         case when coalesce(b.qte, 0) = 0 then 0
              else round(b.qte * coalesce(case when s.sto_qte > 0 then s.sto_montant / s.sto_qte end, c.pu, h.pu), 2)
         end as sto_montant,
         coalesce(b.qte, 0) as sto_qte,
         coalesce(s.sto_prepa, 0) as sto_prepa,
         coalesce(b.qte, 0) - coalesce(s.sto_prepa, 0) as sto_dispo,
         s.sto_qtemini, s.sto_qtemaxi, s.sto_emplacement_pr_num, s.sto_emplacement_pr_lib,
         now() as loaded_at
    from sage.stock_depot s
    full join b on b.ref = s.sto_art_num and b.dep = s.sto_dep
    left join cmup c on c.sto_art_num = coalesce(s.sto_art_num, b.ref)
    left join achat h on h.art_num = coalesce(s.sto_art_num, b.ref);

  select count(*) into v_lignes from _stock_blg where sto_qte <> 0;
  -- Synchro BLG incomplète : on garde l'image précédente.
  if v_lignes < 0.7 * (select count(*) from interne.stock_depot_blg where sto_qte <> 0) then
    raise exception 'Stock BLG : % lignes en stock, baisse de plus de 30 %% - image précédente conservée', v_lignes;
  end if;

  delete from interne.stock_depot_blg t
   where not exists (select 1 from _stock_blg n
                      where n.sto_art_num = t.sto_art_num and n.sto_dep = t.sto_dep);

  insert into interne.stock_depot_blg as t
  select * from _stock_blg
  on conflict (sto_art_num, sto_dep) do update
     set id = excluded.id, sto_dep_num = excluded.sto_dep_num, sto_depprinc = excluded.sto_depprinc,
         sto_res = excluded.sto_res, sto_cde = excluded.sto_cde, sto_aterme = excluded.sto_aterme,
         sto_montant = excluded.sto_montant, sto_qte = excluded.sto_qte, sto_prepa = excluded.sto_prepa,
         sto_dispo = excluded.sto_dispo, sto_qtemini = excluded.sto_qtemini, sto_qtemaxi = excluded.sto_qtemaxi,
         sto_emplacement_pr_num = excluded.sto_emplacement_pr_num,
         sto_emplacement_pr_lib = excluded.sto_emplacement_pr_lib
   where (t.sto_dep_num, t.sto_depprinc, t.sto_res, t.sto_cde, t.sto_montant, t.sto_qte, t.sto_prepa,
          t.sto_qtemini, t.sto_qtemaxi, t.sto_emplacement_pr_lib)
         is distinct from
         (excluded.sto_dep_num, excluded.sto_depprinc, excluded.sto_res, excluded.sto_cde, excluded.sto_montant,
          excluded.sto_qte, excluded.sto_prepa, excluded.sto_qtemini, excluded.sto_qtemaxi,
          excluded.sto_emplacement_pr_lib);

  update public.domaines_source
     set donnees_du = (select max(synced_at) from blg.article_part_stock)
   where domaine = 'stock';

  drop table _stock_blg;
  return v_lignes;
end;
$$;
revoke all on function interne.refresh_stock_depot_blg() from public, anon, authenticated;

select interne.refresh_stock_depot_blg();

do $$
declare
  v_def text := pg_get_functiondef('public.ql_article_infos(text[])'::regprocedure);
begin
  if v_def ~ 'sage\.stock_depot\M' then
    execute regexp_replace(v_def, 'sage\.stock_depot\M', 'interne.stock_depot', 'g');
  end if;
end;
$$;
