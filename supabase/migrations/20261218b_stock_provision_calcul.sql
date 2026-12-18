-- Calcul de la provision stock (règles propres, rotation entreprise, motifs spécifiques de l'inventaire précédent)
drop function if exists public.stock_provision_calcul();
create or replace function public.stock_provision_calcul(p_date date default current_date)
returns table(ref text, dep text, q numeric, v numeric, cat text, taux numeric, couv numeric, c12_ent numeric, c12_dep numeric,
  prem date, der date, obs boolean, fam text, prov_regle numeric, prov_spec numeric, motif text, prov numeric)
language sql stable security definer set search_path = public, sage as $f$
with
sd as (select trim(sto_art_num)::text ref, trim(sto_dep)::text dep, sum(sto_qte)::numeric q, sum(sto_montant)::numeric v
  from sage.stock_depot where sto_qte>0 group by 1,2),
s as (select ref, sum(q) q, sum(v) v from sd group by 1),
fl as (select reference_article::text ref, trim(depot)::text dep, date_facture d, quantite::numeric q, (montant_ht - coalesce(marge_valeur,0))::numeric c
  from facture_lignes where type_document='Facture' and date_facture <= p_date and reference_article in (select ref from s)),
ve as (select ref, sum(c) filter (where d > p_date - 365) c12,
  max(d) filter (where q>0) der, min(d) filter (where q>0) prem from fl group by 1),
vd as (select ref, dep, sum(c) c12 from fl where d > p_date - 365 group by 1,2),
inv as (select distinct reference::text ref from budget_stock_ouverture where annee = extract(year from p_date)::int),
ob as (select s.ref, bool_or(o.reference_article is not null) obs_cpg, bool_or(coalesce(a.arret_appro,false)) aa,
  bool_or(coalesce(a.mise_en_sommeil::text,'') in ('true','1','t')) som,
  bool_or(a.vie_produit ilike '%fin%vie%' or a.vie_produit ilike '%findevie%') fdv
  from s left join v_article_obsolete o on o.reference_article=s.ref left join v_appro_article_sage a on a.reference_article=s.ref group by 1),
fam as (select a.art_num::text ref, coalesce(rf.famille_macro,'DIV')::text fam from sage.articles a left join ref_familles rf on rf.famille=a.art_facodefamille),
r as (select s.ref, s.q, s.v, coalesce(ve.c12,0) c12, ve.der, ve.prem, (inv.ref is not null) in_inv,
  coalesce(ob.obs_cpg or ob.aa or ob.som or ob.fdv, false) obs,
  -- ventes annualisées : article vendu depuis moins d'un an -> extrapolation depuis la 1re vente
  case when ve.prem > p_date - 365 then coalesce(ve.c12,0) * 365.0 / greatest(30, p_date - ve.prem) else coalesce(ve.c12,0) end c_ann
  from s left join ve on ve.ref=s.ref left join inv on inv.ref=s.ref left join ob on ob.ref=s.ref),
r2 as (select r.*, case when r.c_ann>0 then r.v/(r.c_ann/12) end couv from r),
rr as (select r2.*,
  case
    when (r2.prem is not null and r2.prem > p_date - 182) or (r2.prem is null and not r2.in_inv) then 'NOUVEAU'
    when r2.c12<=0 and r2.obs then 'OBSOLETE_SANS_VENTE'
    when r2.c12<=0 and (r2.der is null or r2.der < p_date - 730) then 'MORT_24M'
    when r2.c12<=0 then 'SANS_VENTE_12M'
    when r2.obs and r2.couv>6 then 'OBSOLETE_SURSTOCK'
    when r2.couv>24 then 'SURSTOCK_24M'
    when r2.couv>12 then 'SURSTOCK_12M'
    else 'SAIN' end cat
  from r2),
rate as (select rr.*,
  (case cat
    when 'NOUVEAU' then 0
    when 'OBSOLETE_SANS_VENTE' then 1
    when 'MORT_24M' then 1
    when 'SANS_VENTE_12M' then 0.5
    when 'OBSOLETE_SURSTOCK' then 0.75*(couv-6)/couv
    when 'SURSTOCK_24M' then (0.25*12 + 0.5*(couv-24))/couv
    when 'SURSTOCK_12M' then 0.25*(couv-12)/couv
    else 0 end)::numeric taux
  from rr),
lyd as (select depot::text depot, reference::text reference, qte_stock, valeur_brute, qte_decotee, valeur_decote,
  case when commentaire ~* 'showroom|sav|déclass|dépareill|formation|appairer|mock' then 'SPECIFIQUE'
       when commentaire ~* 'prix|revaloris|dérog|CEE|réglementation|périssable|pastille|incompatible' then 'PRIX_REGLEMENTAIRE'
       else null end motif
  from stock_provision_inventaire
  where date_inventaire = (select max(date_inventaire) from stock_provision_inventaire where date_inventaire < p_date)),
lg as (select depot, reference, sum(least(qte_decotee,qte_stock)) qd, sum(valeur_brute) b, sum(qte_stock) qs, sum(valeur_decote) dec, max(motif) motif
  from lyd where motif is not null group by 1,2),
lines as (select sd.ref, sd.dep, sd.q, sd.v, rate.cat, rate.taux, rate.couv, rate.c12 c12_ent, coalesce(vd.c12,0) c12_dep,
  rate.prem, rate.der, rate.obs, coalesce(fam.fam,'DIV') fam,
  sd.v * rate.taux prov_regle,
  case when lg.reference is not null and lg.qd>0 and lg.qs>0 then
    least(sd.q, lg.qd) * greatest(0, sd.v/sd.q - (lg.b/lg.qs - lg.dec/lg.qd)) end prov_spec,
  lg.motif
  from sd join rate on rate.ref=sd.ref
  left join vd on vd.ref=sd.ref and vd.dep=sd.dep
  left join fam on fam.ref=sd.ref
  left join lg on lg.reference=sd.ref and lg.depot = regexp_replace(sd.dep,' CEGECLIM$',''))
select ref, dep, q, v, cat, taux, couv, c12_ent, c12_dep, prem, der, obs, fam, prov_regle, prov_spec, motif,
  greatest(coalesce(prov_regle,0), coalesce(prov_spec,0)) prov from lines
$f$;
revoke all on function public.stock_provision_calcul(date) from public, anon, authenticated;
