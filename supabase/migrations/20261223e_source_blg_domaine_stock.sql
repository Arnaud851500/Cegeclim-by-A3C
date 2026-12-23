-- ============================================================================
-- 20261223e_source_blg_domaine_stock.sql
-- Bascule du Compagnon de SAGE vers BLG : source par domaine, domaine « stock »
-- ----------------------------------------------------------------------------
-- 1. public.domaines_source : une ligne par domaine, source SAGE ou BLG.
--    C'est ce réglage qui bascule les écrans pour tous et qui pilote le logo BLG.
-- 2. interne.source_domaine(domaine) : source à lire pour la requête en cours.
--    Une page « bis » ajoute « source-bis=<domaine> » à l'en-tête x-client-info
--    (déjà envoyé par supabase-js) : elle seule lit BLG, les autres écrans
--    gardent la source du réglage.
-- 3. interne.stock_depot_blg : stock BLG au format de sage.stock_depot,
--    rafraîchi toutes les 5 minutes.
--      - quantité : BLG ;
--      - réservé, préparé, commandé, mini / maxi, emplacement : encore SAGE
--        (domaines CDC / BL / CDF, basculés ensuite) ;
--      - montant : quantité BLG x CMUP SAGE (PUMP BLG pas encore rectifiés).
--    Le dépôt CTMAINTENANCE, absent de SAGE, est exclu.
-- 4. interne.stock_depot : vue à lire à la place de sage.stock_depot.
-- Écrans rebranchés un par un ensuite (20261223f : écran « Stocks »).
-- NE PAS passer le domaine stock à BLG tant que les autres lecteurs de
-- sage.stock_depot ne sont pas rebranchés. L'inventaire de fin d'année et les
-- écrans de comparaison SAGE / BLG restent volontairement sur sage.stock_depot.
-- ============================================================================

create table if not exists public.domaines_source (
  domaine      text primary key,
  libelle      text not null,
  source       text not null default 'SAGE' check (source in ('SAGE', 'BLG')),
  donnees_du   timestamptz,
  modifie_le   timestamptz not null default now()
);
comment on table public.domaines_source is
  'Source (SAGE ou BLG) des données de chaque domaine ; pilote les écrans et le logo BLG.';

alter table public.domaines_source enable row level security;
revoke all on public.domaines_source from anon, authenticated;
grant select on public.domaines_source to authenticated;
drop policy if exists domaines_source_lecture on public.domaines_source;
create policy domaines_source_lecture on public.domaines_source
  for select to authenticated using (true);

insert into public.domaines_source (domaine, libelle) values
  ('stock',        'Stock'),
  ('cdc_bl',       'Commandes clients et livraisons'),
  ('cdf',          'Commandes fournisseurs'),
  ('referentiels', 'Clients, fournisseurs et articles'),
  ('factures',     'Factures'),
  ('devis',        'Devis')
on conflict (domaine) do nothing;

create or replace function interne.source_domaine(p_domaine text)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_client text;
begin
  v_client := nullif(current_setting('request.headers', true), '')::json ->> 'x-client-info';
  if p_domaine = any (string_to_array(substring(v_client from 'source-bis=([a-z_,]+)'), ',')) then
    return 'BLG';
  end if;
  return coalesce((select d.source from public.domaines_source d where d.domaine = p_domaine), 'SAGE');
end;
$$;
grant execute on function interne.source_domaine(text) to public;

-- Source réellement lue par la requête en cours, pour le logo BLG des écrans.
create or replace function public.get_sources_domaines()
returns table (domaine text, libelle text, source text, donnees_du timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select d.domaine, d.libelle, interne.source_domaine(d.domaine), d.donnees_du
    from public.domaines_source d
   order by d.domaine;
$$;
revoke all on function public.get_sources_domaines() from public, anon;
grant execute on function public.get_sources_domaines() to authenticated;

create table if not exists interne.stock_depot_blg (
  like sage.stock_depot,
  primary key (sto_art_num, sto_dep)
);
alter table interne.stock_depot_blg enable row level security;
revoke all on interne.stock_depot_blg from anon, authenticated;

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
         round(coalesce(b.qte, 0) * coalesce(case when s.sto_qte > 0 then s.sto_montant / s.sto_qte end, c.pu, 0), 2) as sto_montant,
         coalesce(b.qte, 0) as sto_qte,
         coalesce(s.sto_prepa, 0) as sto_prepa,
         coalesce(b.qte, 0) - coalesce(s.sto_prepa, 0) as sto_dispo,
         s.sto_qtemini, s.sto_qtemaxi, s.sto_emplacement_pr_num, s.sto_emplacement_pr_lib,
         now() as loaded_at
    from sage.stock_depot s
    full join b on b.ref = s.sto_art_num and b.dep = s.sto_dep
    left join cmup c on c.sto_art_num = coalesce(s.sto_art_num, b.ref);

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

create or replace view interne.stock_depot as
select id, sto_dep_num, sto_dep, sto_depprinc, sto_art_uk, sto_art_num, sto_agno1, sto_agno2, sto_enumere1,
       sto_enumere2, sto_res, sto_cde, sto_aterme, sto_montant, sto_qte, sto_prepa, sto_dispo, sto_qtemini,
       sto_qtemaxi, sto_emplacement_pr_num, sto_emplacement_pr_lib, loaded_at
  from sage.stock_depot
 where (select interne.source_domaine('stock')) = 'SAGE'
union all
select id, sto_dep_num, sto_dep, sto_depprinc, sto_art_uk, sto_art_num, sto_agno1, sto_agno2, sto_enumere1,
       sto_enumere2, sto_res, sto_cde, sto_aterme, sto_montant, sto_qte, sto_prepa, sto_dispo, sto_qtemini,
       sto_qtemaxi, sto_emplacement_pr_num, sto_emplacement_pr_lib,
       (select d.donnees_du from public.domaines_source d where d.domaine = 'stock')
  from interne.stock_depot_blg
 where (select interne.source_domaine('stock')) = 'BLG';
revoke all on interne.stock_depot from anon, authenticated;

select interne.refresh_stock_depot_blg();

select cron.schedule('stock-depot-blg-5min', '3-59/5 4-21 * * *', 'select interne.refresh_stock_depot_blg();');
