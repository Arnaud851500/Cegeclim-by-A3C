-- ============================================================================
-- 20261211d_budget_stock_couverture.sql — Stock et couverture dans la construction du budget
-- ----------------------------------------------------------------------------
-- Le stock au 01/01 de l'année de base n'est pas historisé dans la base : il
-- est fourni soit par import (référence [/ dépôt] / quantité [/ valeur] : la
-- valeur du fichier, ex. colonne « Valeur brute globale » de l'inventaire
-- chiffré au 31/12, sinon quantité × PUMP actuel de la référence), soit par saisie manuelle en k€ par famille (la
-- saisie prime sur l'import pour sa famille).
--   budget_stock_ouverture         : quantités importées (annee, reference, depot)
--   budget_stock_ouverture_famille : saisie manuelle par famille (k€)
--   set_budget_stock_ouverture     : remplace l'import d'une année
--   get_budget_stock(p_annee)      : par famille, stock 01/01 (import valorisé,
--     saisie), stock actuel SAGE (valeur), coût des ventes N-1 et des 12
--     derniers mois clos (CA − marge, hors statistique exclu) pour les couvertures.
-- PUMP actuel d'une référence = valeur / quantité du stock SAGE tous dépôts
-- (quantité > 0), sinon prix d'achat de la fiche article.
-- Accès : budget_peut_acceder() (direction / administrateurs).
-- ============================================================================

create table if not exists public.budget_stock_ouverture (
  annee      int not null,
  reference  text not null,
  depot      text not null default '',
  quantite   numeric not null,
  valeur     numeric,
  importe_par text default public.current_user_email(),
  importe_le timestamptz not null default now(),
  primary key (annee, reference, depot)
);

create table if not exists public.budget_stock_ouverture_famille (
  annee      int not null,
  famille    text not null,
  valeur_k   numeric not null,
  saisi_par  text default public.current_user_email(),
  saisi_le   timestamptz not null default now(),
  primary key (annee, famille)
);

alter table public.budget_stock_ouverture enable row level security;
alter table public.budget_stock_ouverture_famille enable row level security;

drop policy if exists budget_stock_ouverture_acces on public.budget_stock_ouverture;
create policy budget_stock_ouverture_acces on public.budget_stock_ouverture
  for all to authenticated using (public.budget_peut_acceder()) with check (public.budget_peut_acceder());

drop policy if exists budget_stock_ouverture_famille_acces on public.budget_stock_ouverture_famille;
create policy budget_stock_ouverture_famille_acces on public.budget_stock_ouverture_famille
  for all to authenticated using (public.budget_peut_acceder()) with check (public.budget_peut_acceder());

grant select, insert, update, delete on public.budget_stock_ouverture, public.budget_stock_ouverture_famille to authenticated;

alter table public.budget_stock_ouverture add column if not exists valeur numeric;

-- Remplace l'import de l'année : p_lignes = [{reference, depot, quantite, valeur}] (doublons additionnés).
create or replace function public.set_budget_stock_ouverture(p_annee int, p_lignes jsonb)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare v_n int;
begin
  if not public.budget_peut_acceder() then
    raise exception 'Accès réservé à la construction du budget';
  end if;
  delete from public.budget_stock_ouverture where annee = p_annee;
  insert into public.budget_stock_ouverture (annee, reference, depot, quantite, valeur)
  select p_annee, btrim(l.reference), coalesce(btrim(l.depot), ''), coalesce(sum(l.quantite), 0), sum(l.valeur)
  from jsonb_to_recordset(coalesce(p_lignes, '[]'::jsonb)) as l(reference text, depot text, quantite numeric, valeur numeric)
  where nullif(btrim(l.reference), '') is not null and (l.quantite is not null or l.valeur is not null)
  group by 2, 3;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

grant execute on function public.set_budget_stock_ouverture(int, jsonb) to authenticated;

create or replace function public.get_budget_stock(p_annee int)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_mois_clos int;
  v_fin int;
  v_res jsonb;
begin
  if not public.budget_peut_acceder() then
    raise exception 'Accès réservé à la construction du budget';
  end if;

  -- Dernier mois complet facturé de l'année de base (12 derniers mois clos).
  -- Même règle que get_budget_base.
  v_mois_clos := case when p_annee < extract(year from current_date)::integer then 12
                      else greatest(1, extract(month from current_date)::integer - 1) end;
  v_fin := p_annee * 12 + v_mois_clos;

  with art as (
    select a.art_num as reference, coalesce(rf.famille_macro, 'DIV') as famille, a.art_prixach as prix_fiche
    from sage.articles a
    left join public.ref_familles rf on rf.famille = a.art_facodefamille
  ),
  pump as (
    select sto_art_num as reference,
           sum(sto_montant) as valeur,
           sum(sto_qte) as qte,
           case when sum(sto_qte) filter (where sto_qte > 0) > 0
                then sum(sto_montant) filter (where sto_qte > 0) / sum(sto_qte) filter (where sto_qte > 0) end as pump
    from sage.stock_depot
    group by 1
  ),
  actuel as (
    select coalesce(art.famille, 'DIV') as famille, sum(pump.valeur) as valeur
    from pump left join art using (reference)
    group by 1
  ),
  ouv as (
    select coalesce(art.famille, 'Inconnue') as famille,
           sum(coalesce(o.valeur, o.quantite * coalesce(pump.pump, art.prix_fiche, 0))) as valeur,
           count(distinct o.reference) as refs,
           count(distinct o.reference) filter (where art.reference is null) as refs_inconnues,
           count(distinct o.reference) filter (where o.valeur is null and coalesce(pump.pump, art.prix_fiche, 0) = 0) as refs_sans_prix
    from public.budget_stock_ouverture o
    left join art on art.reference = o.reference
    left join pump on pump.reference = o.reference
    where o.annee = p_annee
    group by 1
  ),
  saisie as (
    select famille, valeur_k * 1000 as valeur from public.budget_stock_ouverture_famille where annee = p_annee
  ),
  cogs as (
    select famille_macro as famille,
           sum(ca_ht - marge_valeur) filter (where annee = p_annee - 1) as cogs_n1,
           sum(ca_ht - marge_valeur) filter (where annee * 12 + mois > v_fin - 12 and annee * 12 + mois <= v_fin) as cogs_12m
    from public.indicateur_factures_mensuel
    where not coalesce(hors_statistique, false)
    group by 1
  ),
  fams as (
    select famille from actuel union select famille from ouv union select famille from saisie union select famille from cogs
  )
  select jsonb_build_object(
    'mois_clos', v_mois_clos,
    'photo_stock', (select max(loaded_at) from sage.stock_depot),
    'import', (select jsonb_build_object('lignes', count(*), 'refs', count(distinct reference), 'le', max(importe_le), 'par', max(importe_par),
                                         'valorise_fichier', count(*) filter (where valeur is not null))
               from public.budget_stock_ouverture where annee = p_annee),
    'familles', coalesce(jsonb_agg(jsonb_build_object(
      'famille', f.famille,
      'stock_actuel', coalesce(a.valeur, 0),
      'ouverture_import', o.valeur,
      'ouverture_saisie', s.valeur,
      'refs', coalesce(o.refs, 0),
      'refs_inconnues', coalesce(o.refs_inconnues, 0),
      'refs_sans_prix', coalesce(o.refs_sans_prix, 0),
      'cogs_n1', coalesce(c.cogs_n1, 0),
      'cogs_12m', coalesce(c.cogs_12m, 0)
    ) order by f.famille), '[]'::jsonb)
  ) into v_res
  from fams f
  left join actuel a using (famille)
  left join ouv o using (famille)
  left join saisie s using (famille)
  left join cogs c using (famille);

  return v_res;
end;
$$;

grant execute on function public.get_budget_stock(int) to authenticated;
