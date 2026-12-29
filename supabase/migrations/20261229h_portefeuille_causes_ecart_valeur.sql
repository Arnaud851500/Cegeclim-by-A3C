-- Portefeuille BLG / SAGE (ventes) : cause exacte de chaque écart de valeur
-- (quantité, prix, remise, article manquant ou en trop dans BLG, frais) et
-- recalcul des valeurs toutes les 5 minutes au lieu d'une fois par heure.

alter table public.portefeuille_blg_sage_cache
  add column if not exists causes_valeur jsonb,
  add column if not exists valeurs_le timestamptz;

-- Une ligne par commande × article × cause. QUANTITE : (qté BLG − qté SAGE) au prix net SAGE ;
-- REMISE / PRIX : le reste de l'écart, selon que le taux de remise diffère ou non.
create or replace function interne.causes_ecart_valeur(p_refs text[])
returns table (cdc text, article text, cause text, montant numeric)
language sql stable security definer
set search_path to 'public', 'blg', 'sage'
as $$
  with al as (
    select case when a.type_document = 'Bon de commande' then a.numero_piece else trim(a.numero_piece_bc) end as cdc,
           a.numero_piece, upper(trim(coalesce(a.reference_article, ''))) as art, a.quantite, a.montant_ht
    from public.activite_lignes a
    where a.type_document in ('Bon de commande', 'Préparation de livraison', 'Bon de livraison')
      and upper(trim(coalesce(a.reference_article, ''))) not in ('REF', 'FEDEX')
      and ((a.type_document = 'Bon de commande' and a.numero_piece = any (p_refs))
        or (a.type_document <> 'Bon de commande' and trim(a.numero_piece_bc) = any (p_refs)))
  ),
  s as (
    select al.cdc, al.art, sum(coalesce(al.quantite, 0)) as q, sum(coalesce(al.montant_ht, 0)) as mt
    from al group by 1, 2
  ),
  -- remise SAGE pondérée par le montant brut
  sr as (
    select p.cdc, upper(trim(coalesce(r.vl_art_num, ''))) as art,
           sum(r.vl_cahtbrut * coalesce(r.vl_pourcentremise, 0) / 100) / nullif(sum(r.vl_cahtbrut), 0) as rem
    from (select distinct al.cdc, al.numero_piece from al) p
    join sage.activite_non_facturee r on r.vl_docnum = p.numero_piece
    group by 1, 2
  ),
  bl as (
    select q.reference as cdc, upper(trim(coalesce(l.reference, ''))) as art,
           greatest(coalesce(l.quantity, 0) - coalesce(l.quantity_invoiced, 0), 0)::numeric as q,
           coalesce(l.unitary_price, 0)::numeric as pu, coalesce(l.discount, 0)::numeric as rem
    from blg.sale_quote q
    join blg.sale_quote_line l on l.quote_fk = q.id and l.type = 'part' and coalesce(l.internal_tag, '') <> 'archive'
    where q.type = 'sale' and q.reference = any (p_refs)
  ),
  b as (
    select bl.cdc, bl.art, sum(bl.q) as q, sum(bl.q * bl.pu * (1 - bl.rem)) as mt,
           sum(bl.q * bl.pu * bl.rem) / nullif(sum(bl.q * bl.pu), 0) as rem
    from bl group by 1, 2
  ),
  x as (
    select coalesce(s.cdc, b.cdc) as cdc, coalesce(s.art, b.art) as art,
           coalesce(s.q, 0) as sq, coalesce(s.mt, 0) as smt, coalesce(b.q, 0) as bq, coalesce(b.mt, 0) as bmt,
           coalesce(b.rem, 0) as brem, sr.rem as srem
    from s full join b on b.cdc = s.cdc and b.art = s.art
    left join sr on sr.cdc = coalesce(s.cdc, b.cdc) and sr.art = coalesce(s.art, b.art)
  ),
  e as (
    select x.*, x.bmt - x.smt as ec,
           case when x.sq <> 0 then (x.bq - x.sq) * x.smt / x.sq else 0 end as ec_q
    from x
    where x.art <> 'TAXETRANS' and abs(x.bmt - x.smt) > 0.05
  )
  select e.cdc, e.art, v.cause, round(v.mt, 2)
  from e
  cross join lateral (
    select 'FRAIS' as cause, e.ec as mt where e.art ~ '^(TRANSPORT|REGUL|GCO|INTERV|FRAIS|PORT)'
    union all
    select 'MANQUANT', e.ec where e.art !~ '^(TRANSPORT|REGUL|GCO|INTERV|FRAIS|PORT)' and e.bq = 0 and e.sq <> 0
    union all
    select 'EN_TROP', e.ec where e.art !~ '^(TRANSPORT|REGUL|GCO|INTERV|FRAIS|PORT)' and e.sq = 0
    union all
    select 'QUANTITE', e.ec_q
      where e.art !~ '^(TRANSPORT|REGUL|GCO|INTERV|FRAIS|PORT)' and e.sq <> 0 and e.bq <> 0 and abs(e.ec_q) > 0.05
    union all
    select case when e.srem is not null and abs(e.brem - e.srem) > 0.0005 then 'REMISE' else 'PRIX' end, e.ec - e.ec_q
      where e.art !~ '^(TRANSPORT|REGUL|GCO|INTERV|FRAIS|PORT)' and e.sq <> 0 and e.bq <> 0 and abs(e.ec - e.ec_q) > 0.05
  ) v
$$;
revoke all on function interne.causes_ecart_valeur(text[]) from public, anon, authenticated;

create or replace function interne.maj_causes_ecart_valeur()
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
  where domaine = 'VENTE' and abs(coalesce(ecart_valeur_ht, 0)) > 1;

  update portefeuille_blg_sage_cache
     set causes_valeur = null
   where domaine = 'VENTE' and causes_valeur is not null and not (reference = any (v_refs));

  update portefeuille_blg_sage_cache p
     set causes_valeur = k.j
    from (
      select c.cdc, jsonb_agg(jsonb_build_object('cause', c.cause, 'montant', c.mt, 'articles', c.arts) order by abs(c.mt) desc) as j
      from (
        select cdc, cause, sum(montant) as mt, jsonb_agg(distinct article) as arts
        from interne.causes_ecart_valeur(v_refs) group by 1, 2 having abs(sum(montant)) > 0.05
      ) c
      group by c.cdc
    ) k
   where p.domaine = 'VENTE' and p.reference = k.cdc;
  get diagnostics v_n = row_count;

  update portefeuille_blg_sage_cache set valeurs_le = now() where domaine = 'VENTE' and ecart_type is not null;
  return v_n;
end;
$$;
revoke all on function interne.maj_causes_ecart_valeur() from public, anon, authenticated;

-- Recalcul léger (valeurs et causes seulement), toutes les 5 minutes. Même verrou que le recalcul complet.
create or replace function interne.rafraichir_valeurs_portefeuille()
returns jsonb
language plpgsql security definer
set search_path to 'public', 'blg', 'sage'
set statement_timeout to '120s'
as $$
declare
  v_n integer;
  v_c integer;
begin
  if not pg_try_advisory_xact_lock(hashtext('refresh_portefeuille_blg_sage')) then
    return jsonb_build_object('skipped', true);
  end if;
  update portefeuille_blg_sage_cache c
     set blg_montant_ht = round(q.amount::numeric, 2), blg_last_update = q.last_update
    from blg.sale_quote q
   where c.domaine = 'VENTE' and q.id = c.blg_id and q.last_update is distinct from c.blg_last_update;
  v_n := public.maj_portefeuille_blg_sage_ecarts_valeur();
  v_c := interne.maj_causes_ecart_valeur();
  return jsonb_build_object('comparees', v_n, 'en_ecart', v_c);
end;
$$;
revoke all on function interne.rafraichir_valeurs_portefeuille() from public, anon, authenticated;

-- Recalcul complet : causes calculées dans la foulée des écarts
do $do$
declare d text := pg_get_functiondef('public.refresh_portefeuille_blg_sage()'::regprocedure);
begin
  if d !~ 'maj_causes_ecart_valeur' then
    if strpos(d, 'perform public.maj_portefeuille_blg_sage_ecarts_valeur();') = 0 then raise exception 'point d''insertion introuvable'; end if;
    execute replace(d, 'perform public.maj_portefeuille_blg_sage_ecarts_valeur();',
      E'perform public.maj_portefeuille_blg_sage_ecarts_valeur();\n  perform interne.maj_causes_ecart_valeur();');
  end if;
end $do$;

-- Détail d'une commande : ajoute les causes par article
do $do$
declare d text := pg_get_functiondef('public.get_portefeuille_blg_sage_lignes_valeurs(text)'::regprocedure);
begin
  if d !~ 'causes_ecart_valeur' then
    if strpos(d, '''reference'', v_ref,') = 0 then raise exception 'point d''insertion introuvable'; end if;
    execute replace(d, '''reference'', v_ref,',
      E'''reference'', v_ref,\n    ''causes'', (select coalesce(jsonb_agg(to_jsonb(k)), ''[]''::jsonb) from interne.causes_ecart_valeur(array[v_ref]) k),');
  end if;
end $do$;

select cron.schedule('portefeuille-valeurs-5min', '4-59/5 4-21 * * *', 'select interne.rafraichir_valeurs_portefeuille()');
-- Statuts : deux fois par heure, week-end de bascule compris
select cron.schedule('portefeuille-blg-sage-hourly', '12,42 4-21 * * *', 'select public.refresh_portefeuille_blg_sage()');
