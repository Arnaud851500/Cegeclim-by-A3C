-- ============================================================================
-- 20261227d — Construction du budget : détail par famille Sage et famille / sous-famille BLG
-- ----------------------------------------------------------------------------
-- Lecture seule. Mêmes règles et mêmes totaux que get_budget_base / get_budget_stock
-- (par famille macro × agence), descendus à l'article puis regroupés par :
--   famille macro × famille Sage × famille BLG × sous-famille BLG × agence.
-- Le facturé vient de facture_lignes (source de indicateur_factures_mensuel) ; l'agence
-- et le « hors statistique » suivent indicateur_factures_mensuel et ref_articles.
-- Aucune fonction existante n'est modifiée.
-- ============================================================================
create or replace function public.get_budget_detail(p_annee integer, p_clients text[] default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
set statement_timeout = '90s'
as $fn$
declare
  v_debut date := make_date(p_annee, 1, 1);
  v_fin   date := make_date(p_annee, 12, 31);
  v_mois_clos integer := case when p_annee < extract(year from current_date)::integer then 12
                              else greatest(1, extract(month from current_date)::integer - 1) end;
  v_dernier integer := p_annee * 12 + case when p_annee < extract(year from current_date)::integer then 12
                              else greatest(1, extract(month from current_date)::integer - 1) end;
  v_res jsonb;
begin
  if not public.budget_peut_acceder() then
    raise exception 'Accès réservé à la direction (construction du budget)' using errcode = '42501';
  end if;

  with blg_ref as materialized (
    select distinct on (upper(btrim(k.ar_ref))) upper(btrim(k.ar_ref)) ref,
      coalesce(nullif(btrim(f.title::jsonb ->> 'fr_FR'), ''), 'Sans famille BLG') bf,
      coalesce(nullif(btrim(s.title::jsonb ->> 'fr_FR'), ''), 'Sans sous-famille BLG') bs
    from public.v_controle_article_blg_cles k
    join blg.article_part p on p.id = k.part_id
    left join blg.article_subfamily s on s.id = p.subfamily_fk
    left join blg.article_family f on f.id = s.family_fk
    order by upper(btrim(k.ar_ref)), k.prio
  ),
  art as materialized (
    select distinct on (upper(btrim(ra.reference_article))) upper(btrim(ra.reference_article)) ref,
      coalesce(nullif(btrim(ra.famille), ''), 'NON RENSEIGNE') fam,
      coalesce(ra.hors_statistique, false) hs
    from public.ref_articles ra
    where nullif(btrim(ra.reference_article), '') is not null
    order by 1
  ),
  rf as materialized (
    select distinct on (upper(btrim(famille))) upper(btrim(famille)) cle, coalesce(nullif(btrim(famille_macro), ''), 'NON RENSEIGNE') fm
    from public.ref_familles where nullif(btrim(famille), '') is not null order by 1
  ),
  ag_tiers as materialized (
    select numero_tiers, collaborateur_facture, annee, mois, max(coalesce(nullif(btrim(agence_collaborateur), ''), 'NON AFFECTE')) ag
    from public.indicateur_factures_mensuel where annee between p_annee - 3 and p_annee group by 1, 2, 3, 4
  ),
  fl as materialized (
    select upper(btrim(l.reference_article)) ref, btrim(l.numero_tiers_entete) tiers, coalesce(nullif(btrim(l.collaborateur), ''), 'NON AFFECTE') collab,
      extract(year from l.date_facture)::int a, extract(month from l.date_facture)::int m,
      sum(coalesce(l.montant_ht, 0)) ca, sum(coalesce(l.marge_valeur, 0)) marge
    from public.facture_lignes l
    where l.date_facture >= make_date(p_annee - 3, 1, 1) and l.date_facture < make_date(p_annee + 1, 1, 1)
    group by 1, 2, 3, 4, 5
  ),
  fact as (
    select fl.ref, coalesce(art.fam, 'NON RENSEIGNE') fam, coalesce(rf.fm, 'NON RENSEIGNE') fm,
      coalesce(t.ag, 'NON AFFECTE') ag, fl.tiers, fl.a, fl.m, fl.ca, fl.marge
    from fl
    left join art on art.ref = fl.ref
    left join rf on rf.cle = upper(art.fam)
    left join ag_tiers t on t.numero_tiers = fl.tiers and t.collaborateur_facture = fl.collab and t.annee = fl.a and t.mois = fl.m
    where not coalesce(art.hs, false)
  ),
  mesures as (
    select ag, fm, fam, ref,
      sum(ca) filter (where a = p_annee) facture, sum(marge) filter (where a = p_annee) marge,
      0::numeric expedie, 0::numeric pl, 0::numeric cdc_fin, 0::numeric carnet, 0::numeric carnet_debut,
      0::numeric cout, 0::numeric cout_hitachi,
      sum(ca) filter (where a = p_annee and m <= v_mois_clos) n_periode,
      sum(ca) filter (where a = p_annee - 1 and m <= v_mois_clos) n1_periode,
      sum(ca) filter (where a = p_annee - 3) h3, sum(ca) filter (where a = p_annee - 2) h2, sum(ca) filter (where a = p_annee - 1) h1,
      0::numeric stock, 0::numeric ouverture,
      sum(ca - marge) filter (where a = p_annee - 1) cogs_n1,
      sum(ca - marge) filter (where a * 12 + m > v_dernier - 12 and a * 12 + m <= v_dernier) cogs_12m
    from fact group by 1, 2, 3, 4
    union all
    select coalesce(nullif(btrim(v.agence), ''), 'NON AFFECTE'), v.famille_macro, coalesce(nullif(btrim(v.famille), ''), 'NON RENSEIGNE'), upper(btrim(v.reference_article)),
      0, 0,
      sum(v.montant_ht) filter (where v.type_document in ('BL', 'BR')),
      sum(v.montant_ht) filter (where v.type_document = 'PL'),
      sum(v.montant_ht) filter (where v.type_document = 'CDC' and v.date_livraison <= v_fin),
      sum(v.montant_ht) filter (where v.type_document in ('CDC', 'PL')),
      sum(v.montant_ht) filter (where v.type_document in ('CDC', 'PL') and v.date_creation_document < v_debut),
      0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0
    from public.v_portefeuille_livraison_lignes v
    where v.famille_macro is not null
    group by 1, 2, 3, 4
    union all
    select coalesce(nullif(btrim(v.agence), ''), 'NON AFFECTE'), r.famille_macro, r.famille, upper(btrim(v.reference_article)),
      0, 0, 0, 0, 0, 0,
      sum(v.montant_ht) filter (where v.date_cdc < v_debut and coalesce(v.date_bl, v_debut) >= v_debut),
      sum(v.montant_ht - coalesce(v.marge, 0)),
      sum(v.montant_ht - coalesce(v.marge, 0)) filter (where upper(coalesce(v.marque, '')) like '%HITACHI%'),
      0, 0, 0, 0, 0, 0, 0, 0, 0
    from public.v_req_factures_lignes v
    join public.ref_familles r on r.famille = v.famille_article
    where v.date_facture between v_debut and v_fin
    group by 1, 2, 3, 4
    union all
    -- Stock : pas d'agence (« # » = entreprise).
    select '#', coalesce(r.famille_macro, 'DIV'), coalesce(nullif(btrim(a.art_facodefamille), ''), 'NON RENSEIGNE'), upper(btrim(s.sto_art_num)),
      0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
      sum(s.sto_montant), 0, 0, 0
    from sage.stock_depot s
    left join sage.articles a on a.art_num = s.sto_art_num
    left join public.ref_familles r on r.famille = a.art_facodefamille
    group by 1, 2, 3, 4
    union all
    select '#', case when a.art_num is null then 'Inconnue' else coalesce(r.famille_macro, 'DIV') end,
      coalesce(nullif(btrim(a.art_facodefamille), ''), 'NON RENSEIGNE'), upper(btrim(o.reference)),
      0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
      sum(coalesce(o.valeur, o.quantite * coalesce(p.pump, a.art_prixach, 0))), 0, 0
    from public.budget_stock_ouverture o
    left join sage.articles a on a.art_num = o.reference
    left join public.ref_familles r on r.famille = a.art_facodefamille
    left join (
      select sto_art_num, case when sum(sto_qte) filter (where sto_qte > 0) > 0
          then sum(sto_montant) filter (where sto_qte > 0) / sum(sto_qte) filter (where sto_qte > 0) end pump
      from sage.stock_depot group by 1
    ) p on p.sto_art_num = o.reference
    where o.annee = p_annee
    group by 1, 2, 3, 4
  ),
  lignes as (
    select x.ag, x.fm, x.fam, coalesce(b.bf, 'Sans famille BLG') bf, coalesce(b.bs, 'Sans sous-famille BLG') bs,
      jsonb_build_array(
        round(coalesce(sum(facture), 0), 2), round(coalesce(sum(marge), 0), 2), round(coalesce(sum(expedie), 0), 2), round(coalesce(sum(pl), 0), 2),
        round(coalesce(sum(cdc_fin), 0), 2), round(coalesce(sum(carnet), 0), 2), round(coalesce(sum(carnet_debut), 0), 2),
        round(coalesce(sum(cout), 0), 2), round(coalesce(sum(cout_hitachi), 0), 2),
        round(coalesce(sum(n_periode), 0), 2), round(coalesce(sum(n1_periode), 0), 2),
        round(coalesce(sum(h3), 0), 2), round(coalesce(sum(h2), 0), 2), round(coalesce(sum(h1), 0), 2),
        round(coalesce(sum(stock), 0), 2), round(coalesce(sum(ouverture), 0), 2),
        round(coalesce(sum(cogs_n1), 0), 2), round(coalesce(sum(cogs_12m), 0), 2)) v
    from mesures x left join blg_ref b on b.ref = x.ref
    group by 1, 2, 3, 4, 5
  ),
  sortants as (
    select f.tiers code, f.ag, f.fm, f.fam, coalesce(b.bf, 'Sans famille BLG') bf, coalesce(b.bs, 'Sans sous-famille BLG') bs,
      round(sum(f.ca), 2) ca, round(sum(f.marge), 2) marge
    from fact f left join blg_ref b on b.ref = f.ref
    where f.a = p_annee and p_clients is not null and f.tiers = any (p_clients)
    group by 1, 2, 3, 4, 5, 6
  )
  select jsonb_build_object(
    'annee', p_annee,
    'colonnes', jsonb_build_array('facture','marge','expedie','pl','cdc_fin','carnet','carnet_debut','cout','cout_hitachi','n_periode','n1_periode','h3','h2','h1','stock','ouverture','cogs_n1','cogs_12m'),
    'lignes', (select coalesce(jsonb_agg(jsonb_build_array(ag, fm, fam, bf, bs, v)), '[]'::jsonb) from lignes),
    'clients', (select coalesce(jsonb_agg(jsonb_build_array(code, ag, fm, fam, bf, bs, ca, marge)), '[]'::jsonb) from sortants),
    'libelles', (select coalesce(jsonb_object_agg(btrim(famille), libelle_famille) filter (where nullif(btrim(libelle_famille), '') is not null), '{}'::jsonb) from public.ref_familles where famille is not null)
  ) into v_res;
  return v_res;
end
$fn$;

comment on function public.get_budget_detail(integer, text[]) is
  'Construction du budget : détail par famille Sage et famille / sous-famille BLG (lecture seule, mêmes totaux que get_budget_base et get_budget_stock). 27/12/2026.';

revoke all on function public.get_budget_detail(integer, text[]) from public, anon;
grant execute on function public.get_budget_detail(integer, text[]) to authenticated, service_role;
