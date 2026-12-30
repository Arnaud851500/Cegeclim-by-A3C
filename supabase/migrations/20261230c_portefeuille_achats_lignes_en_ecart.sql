-- Portefeuille BLG / SAGE (achats) : lignes en écart de chaque CDF, avec la cause (quantité, prix,
-- article manquant ou en trop dans BLG) et le détail des lignes SAGE / BLG, archivées comprises.
-- Règle (Arnaud, 30/12/2026) : un article non géré en stock (suivi de stock SAGE « Aucun » : DIVERS, PIECESAV,
-- mises en service…) n'est jamais réceptionné dans BLG. Son reste à recevoir = quantité non facturée.

alter table public.portefeuille_blg_sage_cache
  add column if not exists lignes_ecart jsonb;

-- Lignes de commande BLG dont quantity_not_delivered applique la règle « non géré en stock »
create or replace view interne.v_achat_lignes as
select l.id, l.quote_fk, l.type, l.internal_tag, l.reference, l.label, l.article_fk, l.last_update,
       l.delivery_date_required, l.not_deliverable, l.quantity, l.quantity_delivered, l.quantity_invoiced, l.purchase_price,
       -- sous-requête non corrélée (hachée une fois) : une jointure ferait passer le recalcul de 7 s à 87 s
       coalesce(upper(trim(l.reference)) in (
         select upper(trim(a.art_num)) from sage.articles a where a.art_suivistock = 'Aucun' and a.art_num is not null), false) as hors_stock,
       case when l.quantity_not_delivered > 0 and l.quantity_invoiced > 0
                 and upper(trim(l.reference)) in (
                   select upper(trim(a.art_num)) from sage.articles a where a.art_suivistock = 'Aucun' and a.art_num is not null)
            then least(l.quantity_not_delivered, greatest(coalesce(l.quantity, 0) - l.quantity_invoiced, 0))
            else l.quantity_not_delivered end as quantity_not_delivered
from blg.sale_quote_line l;
revoke all on interne.v_achat_lignes from public, anon, authenticated;

-- Écart de valeur, reste BLG et reliquats des CDF terminées : même règle partout
do $do$
declare
  f regprocedure;
  d text;
begin
  foreach f in array array['public.maj_portefeuille_blg_sage_ecarts_valeur_achats()'::regprocedure,
                           'public.refresh_portefeuille_blg_sage_achats()'::regprocedure] loop
    d := pg_get_functiondef(f);
    if strpos(d, 'interne.v_achat_lignes l') = 0 then
      if strpos(d, 'blg.sale_quote_line l') = 0 then raise exception 'lignes BLG introuvables dans %', f; end if;
      execute replace(d, 'blg.sale_quote_line l', 'interne.v_achat_lignes l');
    end if;
  end loop;
end $do$;

-- Une ligne par CDF × article. Même périmètre que maj_portefeuille_blg_sage_ecarts_valeur_achats :
-- SAGE = bdcf type 12 ; BLG = reste à recevoir (ou à facturer si non livrable) × prix d'achat, hors archivées.
create or replace function interne.lignes_valeurs_achats(p_refs text[])
returns table (
  cdf text, reference_article text, designation text,
  sage_nb integer, sage_qte numeric, sage_montant numeric,
  blg_nb integer, blg_qte numeric, blg_qte_recue numeric, blg_qte_facturee numeric, blg_qte_reste numeric, blg_montant numeric,
  blg_non_livrable boolean, blg_hors_stock boolean, ecart numeric, ecart_quantite numeric, ecart_prix numeric, cause text,
  detail_sage jsonb, detail_blg jsonb)
language sql stable security definer
set search_path to 'public', 'blg', 'sage'
as $$
  with s0 as (
    select b.al_docnum as cdf, upper(trim(coalesce(b.al_art_num, ''))) as art, b.al_art_num, b.al_dldesign,
           coalesce(b.qtevendues, 0) as q, coalesce(b.cahtnet, 0) as mt,
           public.sage_date_text_to_date(b.al_dodatelivr) as d
    from sage.bdcf b
    where b.al_doctype = '12' and b.al_docnum = any (p_refs)
  ),
  s as (
    select s0.cdf, s0.art, min(s0.al_art_num) as ref, min(s0.al_dldesign) as lib, count(*)::int as nb, sum(s0.q) as q, sum(s0.mt) as mt,
           jsonb_agg(jsonb_build_object('qte', s0.q, 'pu', round(s0.mt / nullif(s0.q, 0), 4), 'montant', round(s0.mt, 2), 'date', s0.d)
                     order by s0.d, s0.q) as det
    from s0 group by 1, 2
  ),
  b0 as (
    select q.reference as cdf, l.reference as ref, l.label, l.internal_tag = 'archive' as archivee, l.last_update,
           coalesce(l.not_deliverable, false) as nd, l.hors_stock as hs, l.delivery_date_required as d,
           coalesce(l.quantity, 0)::numeric as qc, coalesce(l.quantity_delivered, 0)::numeric as qr, coalesce(l.quantity_invoiced, 0)::numeric as qf,
           (case when coalesce(l.not_deliverable, false)
                 then greatest(coalesce(l.quantity, 0) - coalesce(l.quantity_invoiced, 0), 0)
                 else coalesce(l.quantity_not_delivered, 0) end)::numeric as q,
           coalesce(l.purchase_price, 0)::numeric as pu,
           -- certaines références SAGE ne sont portées que par la référence (interne) de l'article BLG
           coalesce(
             (select x.art from s x where x.cdf = q.reference and x.art = upper(trim(coalesce(l.reference, '')))),
             (select x.art from s x where x.cdf = q.reference and x.art <> '' and x.art = upper(trim(p.internal_reference))),
             (select x.art from s x where x.cdf = q.reference and x.art <> '' and x.art = upper(trim(p.reference))),
             upper(trim(coalesce(l.reference, '')))) as art
    from blg.sale_quote q
    join interne.v_achat_lignes l on l.quote_fk = q.id and l.type = 'part'
    left join blg.article_part p on p.id = l.article_fk
    where q.type = 'purchase' and q.reference = any (p_refs)
  ),
  b as (
    select b0.cdf, b0.art, min(b0.ref) as ref, min(b0.label) as lib,
           (count(*) filter (where b0.archivee is not true))::int as nb,
           coalesce(sum(b0.qc) filter (where b0.archivee is not true), 0) as qc,
           coalesce(sum(b0.qr) filter (where b0.archivee is not true), 0) as qr,
           coalesce(sum(b0.qf) filter (where b0.archivee is not true), 0) as qf,
           coalesce(sum(b0.q) filter (where b0.archivee is not true), 0) as q,
           coalesce(sum(b0.q * b0.pu) filter (where b0.archivee is not true), 0) as mt,
           coalesce(bool_and(b0.nd) filter (where b0.archivee is not true), false) as nd,
           bool_or(b0.hs) as hs,
           jsonb_agg(jsonb_build_object('qte_commandee', b0.qc, 'qte_recue', b0.qr, 'qte_facturee', b0.qf, 'qte', b0.q, 'pu', round(b0.pu, 4),
                                        'montant', round(b0.q * b0.pu, 2), 'date', b0.d, 'archivee', b0.archivee is true,
                                        'modifiee_le', b0.last_update)
                     order by b0.archivee is true, b0.d, b0.q desc) as det
    from b0 group by 1, 2
  ),
  x as (
    select coalesce(s.cdf, b.cdf) as cdf, coalesce(s.ref, b.ref) as ref, coalesce(s.lib, b.lib) as lib,
           s.nb as snb, coalesce(s.q, 0) as sq, coalesce(s.mt, 0) as smt,
           b.nb as bnb, coalesce(b.qc, 0) as bqc, coalesce(b.qr, 0) as bqr, coalesce(b.qf, 0) as bqf, coalesce(b.q, 0) as bq, coalesce(b.mt, 0) as bmt,
           coalesce(b.nd, false) as nd, coalesce(b.hs, false) as hs, s.det as sdet, b.det as bdet
    from s full join b on b.cdf = s.cdf and b.art = s.art
  ),
  e as (
    select x.*, x.bmt - x.smt as ec,
           case when x.sq <> 0 then (x.bq - x.sq) * x.smt / x.sq else x.bmt - x.smt end as ec_q
    from x
  )
  select e.cdf, e.ref, e.lib,
         coalesce(e.snb, 0), e.sq, round(e.smt, 2),
         coalesce(e.bnb, 0), e.bqc, e.bqr, e.bqf, e.bq, round(e.bmt, 2),
         e.nd, e.hs, round(e.ec, 2), round(e.ec_q, 2), round(e.ec - e.ec_q, 2),
         case when abs(e.ec) <= 0.05 then null
              when e.bq = 0 and e.sq <> 0 then 'MANQUANT'
              when e.sq = 0 then 'EN_TROP'
              when abs(e.ec_q) > 0.05 then 'QUANTITE'
              else 'PRIX' end,
         e.sdet, e.bdet
  from e
$$;
revoke all on function interne.lignes_valeurs_achats(text[]) from public, anon, authenticated;

-- Toutes les lignes d'une CDF (bouton « Toutes les lignes »)
create or replace function public.get_portefeuille_blg_sage_lignes_achats(p_reference text)
returns jsonb
language sql stable security definer
set search_path to 'public'
as $$
  select coalesce(jsonb_agg(to_jsonb(l) order by abs(l.ecart) desc, l.reference_article), '[]'::jsonb)
  from interne.lignes_valeurs_achats(array[upper(trim(p_reference))]) l
$$;
revoke all on function public.get_portefeuille_blg_sage_lignes_achats(text) from public, anon;
grant execute on function public.get_portefeuille_blg_sage_lignes_achats(text) to authenticated, service_role;

create or replace function interne.maj_lignes_ecart_achats()
returns integer
language plpgsql security definer
set search_path to 'public'
as $$
declare
  v_refs text[];
  v_n integer;
begin
  select coalesce(array_agg(reference), '{}') into v_refs
  from portefeuille_blg_sage_cache
  where domaine = 'ACHAT' and ecart_type = 'ARTICLES';

  update portefeuille_blg_sage_cache
     set lignes_ecart = null, causes_valeur = null
   where domaine = 'ACHAT' and lignes_ecart is not null and not (reference = any (v_refs));

  with l as materialized (
    -- arrondis de quelques centimes écartés, sauf s'ils sont seuls à expliquer l'écart de la CDF
    select * from (
      select v.*, max(abs(v.ecart)) over (partition by v.cdf) as ecart_max from interne.lignes_valeurs_achats(v_refs) v
    ) y
    where abs(y.ecart) > case when y.ecart_max > 0.5 then 0.5 else 0.05 end
  ),
  c as (
    select k.cdf, k.cause, sum(k.mt) as mt, jsonb_agg(distinct k.art) as arts
    from (
      select l.cdf, l.reference_article as art, v.cause, v.mt
      from l
      cross join lateral (values
        (case when l.cause in ('MANQUANT', 'EN_TROP') then l.cause end, l.ecart),
        (case when l.cause in ('QUANTITE', 'PRIX') then 'QUANTITE' end, l.ecart_quantite),
        (case when l.cause in ('QUANTITE', 'PRIX') then 'PRIX' end, l.ecart_prix)
      ) v(cause, mt)
      where v.cause is not null and abs(v.mt) > 0.05
    ) k
    group by 1, 2
  )
  update portefeuille_blg_sage_cache p
     set lignes_ecart = (select jsonb_agg(to_jsonb(l) - 'ecart_max' order by abs(l.ecart) desc) from l where l.cdf = p.reference),
         causes_valeur = (select jsonb_agg(jsonb_build_object('cause', c.cause, 'montant', c.mt, 'articles', c.arts) order by abs(c.mt) desc)
                          from c where c.cdf = p.reference)
   where p.domaine = 'ACHAT' and p.reference = any (v_refs);
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;
revoke all on function interne.maj_lignes_ecart_achats() from public, anon, authenticated;

-- Calcul complet des achats : lignes en écart dans la foulée des écarts de valeur
do $do$
declare d text := pg_get_functiondef('public.refresh_portefeuille_blg_sage_achats()'::regprocedure);
begin
  if d !~ 'maj_lignes_ecart_achats' then
    if strpos(d, 'perform public.maj_portefeuille_blg_sage_ecarts_valeur_achats();') = 0 then raise exception 'point d''insertion introuvable'; end if;
    execute replace(d, 'perform public.maj_portefeuille_blg_sage_ecarts_valeur_achats();',
      E'perform public.maj_portefeuille_blg_sage_ecarts_valeur_achats();\n  perform interne.maj_lignes_ecart_achats();');
  end if;
end $do$;

select public.refresh_portefeuille_blg_sage_achats();
