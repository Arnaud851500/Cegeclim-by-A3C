-- ============================================================================
-- 20261208e_cles_article_blg_priorite_ref_interne.sql
-- Appariement article SAGE → BLG : la référence interne BLG (internal_reference)
-- passe AVANT le champ « reference » de BLG.
--
-- Cas constaté (08/12/2026) : SAGE 1004552 et K2BASIC-ETRIERFIN sont deux articles.
-- Dans BLG, l'article K2BASIC-ETRIERFIN porte « 1004552 » dans son champ reference
-- (référence fabricant K2), et un autre article BLG a 1004552 comme référence interne.
-- L'ancienne priorité rattachait SAGE 1004552 à l'article K2BASIC-ETRIERFIN
-- (compté deux fois) et laissait de côté le stock du vrai article 1004552.
-- Seules 2 références changent d'appariement : 1004552 et 1005145.
-- ============================================================================

create or replace view public.v_controle_article_blg_cles as
with sage as (
  select a.ar_ref,
         upper(trim(a.ar_ref)) as cle,
         upper(trim(coalesce(f.ct_num, ''))) as fourn
  from sage.article_bis a
  left join lateral (
    select f_1.ct_num from sage.article_fournisseur f_1
    where f_1.ar_ref = a.ar_ref
    order by (f_1.af_principal = '1') desc, f_1.ct_num
    limit 1
  ) f on true
),
cand as (
  select s.ar_ref, s.cle, p.id as part_id, 'reference'::text as via, 1 as prio
  from sage s join blg.article_part p on upper(trim(p.reference)) = s.cle
  union all
  select s.ar_ref, s.cle, p.id, 'internal_reference'::text, 2
  from sage s join blg.article_part p on upper(trim(p.internal_reference)) = s.cle
  union all
  select s.ar_ref, s.cle, r.part_fk, 'reference_active_interne'::text, 3
  from sage s join blg.article_part_reference r on upper(trim(r.reference)) = s.cle and r.internal is true
  union all
  select s.ar_ref, s.cle, r.part_fk,
         case when upper(regexp_replace(sup.name, '^f', '')) = s.fourn then 'reference_fournisseur_principal' else 'reference_autre_fournisseur' end,
         case when upper(regexp_replace(sup.name, '^f', '')) = s.fourn then 4 else 5 end
  from sage s
  join blg.article_part_reference r on upper(trim(r.reference)) = s.cle and r.internal is not true
  left join blg.article_supplier sup on sup.id = r.supplier_fk
),
-- Choix de l'article BLG : référence interne d'abord, puis l'ordre historique.
choix as (
  select distinct on (cle) cle, part_id
  from cand
  order by cle, (via = 'internal_reference') desc, prio, part_id
)
-- Libellé / prio : inchangés quand l'article choisi l'est aussi par le champ reference.
select distinct on (c.cle) c.ar_ref, c.cle, c.part_id, c.via as appariement_via, c.prio
from cand c
join choix x on x.cle = c.cle and x.part_id = c.part_id
order by c.cle, c.prio;
