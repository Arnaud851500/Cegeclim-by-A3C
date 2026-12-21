-- ÉVOLUTION (2026-12-14) : rapprochement exact « pièces BLG non acquittées ↔ solde comptable SAGE ».
--
-- Pour chaque client SAGE, on cherche quelles pièces BLG non acquittées (factures et avoirs)
-- composent exactement, au centime, le solde comptable SAGE (public.ref_tiers.solde_comptable,
-- export clients). Les autres pièces sont réglées dans SAGE et sont à acquitter dans BLG.
--
-- Méthode (pièces triées de la plus récente à la plus ancienne) :
--   - coupure : on garde toutes les pièces jusqu'à une date donnée (coupure entre deux dates) ;
--   - si leur total = solde SAGE : solution « coupure seule » ;
--   - sinon, si le total est inférieur au solde, on cherche parmi les 16 pièces suivantes une
--     combinaison de 1 à 5 pièces restées dues qui comble exactement l'écart (recherche par
--     moitiés : 2 × 256 combinaisons, jointure sur la somme).
--   - une seule solution « coupure seule » (ou, à défaut, une seule solution avec pièces en
--     plus) → méthode 'exact' ; plusieurs → 'ambigu' ; aucune → 'estime' (on garde alors
--     l'estimation « règlement des plus anciennes d'abord »).
-- Exemple : S0021, solde 85 497,97 € = pièces depuis le 29/09/2026 + 5 pièces du 28/04 au 31/08.
--
-- Résultat stocké dans blg.rapprochement_solde_sage, recalculé par
-- public.calculer_rapprochement_solde_sage() (bouton de l'écran, quelques secondes).

CREATE TABLE IF NOT EXISTS blg.rapprochement_solde_sage (
  numero_tiers   text PRIMARY KEY,
  solde          numeric,
  methode        text NOT NULL,          -- exact | ambigu | estime
  nb_solutions   integer NOT NULL DEFAULT 0,
  date_coupure   date,                   -- plus ancienne date gardée entièrement
  nb_pieces      integer NOT NULL DEFAULT 0,
  dans_solde_ids integer[] NOT NULL DEFAULT '{}',  -- pièces BLG composant le solde (si exact)
  calcule_at     timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE blg.rapprochement_solde_sage IS
  'Rapprochement exact des pièces BLG non acquittées avec le solde comptable SAGE, par client. Voir migration 20261214h_rapprochement_solde_sage.sql.';

REVOKE ALL ON blg.rapprochement_solde_sage FROM anon, authenticated;

-- Combinaisons de 1 à p_max pièces de p_w dont la somme vaut p_cible (centimes) : une ligne
-- par solution, avec les positions (1-based) des pièces retenues (100 solutions au plus).
DROP FUNCTION IF EXISTS blg.combinaisons_somme(bigint[], bigint, integer);
CREATE OR REPLACE FUNCTION blg.combinaisons_somme(p_w bigint[], p_cible bigint, p_max integer DEFAULT 5)
RETURNS TABLE (positions integer[])
LANGUAGE sql
IMMUTABLE
AS $function$
  with m as (select coalesce(array_length(p_w, 1), 0) as n),
  h as (select n, n / 2 as ha, n - n / 2 as hb from m),
  a as (
    select mask,
           coalesce(sum(p_w[i]) filter (where mask & (1 << (i - 1)) <> 0), 0) as s,
           count(*) filter (where mask & (1 << (i - 1)) <> 0) as k
    from h
    cross join generate_series(0, (1 << h.ha) - 1) mask
    left join lateral generate_series(1, h.ha) i on true
    group by mask
  ),
  b as (
    select mask,
           coalesce(sum(p_w[h.ha + i]) filter (where mask & (1 << (i - 1)) <> 0), 0) as s,
           count(*) filter (where mask & (1 << (i - 1)) <> 0) as k
    from h
    cross join generate_series(0, (1 << h.hb) - 1) mask
    left join lateral generate_series(1, h.hb) i on true
    group by mask
  ),
  sol as (
    select a.mask as ma, b.mask as mb
    from a join b on a.s + b.s = p_cible
    where a.k + b.k between 1 and p_max
    order by a.mask, b.mask
    limit 100
  )
  select (select array_agg(p order by p) from (
            select i as p from generate_series(1, h.ha) i where sol.ma & (1 << (i - 1)) <> 0
            union all
            select h.ha + i from generate_series(1, h.hb) i where sol.mb & (1 << (i - 1)) <> 0
          ) x)
  from sol, h;
$function$;

-- Rapprochement d'un client : pièces (ids, dates, montants en centimes) triées de la plus
-- récente à la plus ancienne, solde SAGE en centimes.
-- Les solutions identiques (même ensemble trouvé depuis deux coupures) ou équivalentes (pièces
-- de même montant interchangeables, paire facture / avoir qui s'annule) sont regroupées par leur
-- liste de montants ; on retient
-- alors la variante qui garde les pièces les plus récentes dans le solde.
CREATE OR REPLACE FUNCTION blg.rapprocher_solde(p_ids integer[], p_dates date[], p_cents bigint[], p_solde bigint,
                                               OUT methode text, OUT nb_solutions integer,
                                               OUT date_coupure date, OUT dans_solde_ids integer[])
LANGUAGE plpgsql
IMMUTABLE
AS $function$
declare
  n integer := coalesce(array_length(p_ids, 1), 0);
  k integer;
  p bigint := 0;
  gap bigint;
  fin integer;
  pos integer[];
  sel integer[];             -- positions (1-based dans p_ids) de la solution
  cle text;
  cles text[] := '{}';
  rang bigint;
  meilleur_rang bigint;
  meilleure integer[];
  meilleure_k integer;
  nb_coupure integer := 0;
  sol_coupure integer;
begin
  for k in 0 .. n loop
    if k > 0 then
      p := p + p_cents[k];
    end if;
    continue when k > 0 and k < n and p_dates[k] = p_dates[k + 1];
    gap := p_solde - p;
    if gap = 0 then
      nb_coupure := nb_coupure + 1;
      sol_coupure := k;
    elsif gap > 0 and k < n and nb_coupure = 0 then
      fin := least(k + 16, n);
      for pos in select c.positions from blg.combinaisons_somme(p_cents[k + 1 : fin], gap, 5) c loop
        sel := array(select generate_series(1, k)) || array(select k + x from unnest(pos) x);
        -- clé : montants triés, paires facture / avoir de même montant retirées (elles
        -- s'annulent et peuvent s'ajouter à n'importe quelle solution)
        cle := array_to_string(array(
                 with v as (
                   select p_cents[x] as m, row_number() over (partition by p_cents[x]) as rn
                   from unnest(sel) x)
                 select v.m from v
                 where not exists (select 1 from v v2 where v2.m = -v.m and v2.rn = v.rn)
                 order by 1), ',');
        -- rang : plus la somme des positions est petite, plus les pièces gardées sont récentes
        rang := (select sum(x) from unnest(sel) x);
        if not cle = any(cles) then
          cles := cles || cle;
        end if;
        if meilleur_rang is null or rang < meilleur_rang then
          meilleur_rang := rang;
          meilleure := sel;
          meilleure_k := k;
        end if;
      end loop;
    end if;
  end loop;

  if nb_coupure >= 1 then
    -- coupure exacte : plusieurs coupures = pièces intermédiaires qui s'annulent (facture +
    -- avoir) ; on garde la coupure la plus ancienne (le plus de pièces dans le solde)
    methode := 'exact';
    nb_solutions := nb_coupure;
    date_coupure := case when sol_coupure > 0 then p_dates[sol_coupure] end;
    dans_solde_ids := coalesce(p_ids[1 : sol_coupure], '{}');
  elsif coalesce(array_length(cles, 1), 0) = 1 then
    methode := 'exact';
    nb_solutions := 1;
    date_coupure := case when meilleure_k > 0 then p_dates[meilleure_k] end;
    dans_solde_ids := array(select p_ids[x] from unnest(meilleure) x);
  elsif coalesce(array_length(cles, 1), 0) > 1 then
    methode := 'ambigu';
    nb_solutions := array_length(cles, 1);
    dans_solde_ids := '{}';
  else
    methode := 'estime';
    nb_solutions := 0;
    dans_solde_ids := '{}';
  end if;
end;
$function$;

-- Recalcul de tous les clients (droit Projet BLG).
CREATE OR REPLACE FUNCTION public.calculer_rapprochement_solde_sage()
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  c record;
  r record;
begin
  if not exists (
    select 1 from public.user_page_access u
    where lower(u.email) = lower(public.current_user_email())
      and (coalesce(u.can_projetblg, false) or coalesce(u.can_autorisation, false))
  ) then
    raise exception 'Accès refusé : droit Projet BLG requis' using errcode = '42501';
  end if;

  delete from blg.rapprochement_solde_sage;

  for c in
    with f as (
      select i.id, t.numero_tiers, i.invoice_date, i.reference,
             round(((case when i.type = 'customerRefundDocument' then -abs(i.amount_due) else i.amount_due end)::numeric) * 100)::bigint as cents
      from blg.invoice_invoice i
      join blg.ref_tiers_blg t on t.partner_id = coalesce(i.payer_fk, i.invoicee_fk)
      where i.status_fk in (59, 36)
        and i.type in ('customerInvoiceDocument', 'customerRefundDocument')
        and i.amount_due <> 0
        and t.numero_tiers is not null
    )
    select f.numero_tiers, rt.solde_comptable,
           array_agg(f.id order by f.invoice_date desc, f.reference desc) as ids,
           array_agg(f.invoice_date order by f.invoice_date desc, f.reference desc) as dates,
           array_agg(f.cents order by f.invoice_date desc, f.reference desc) as cents
    from f
    join public.ref_tiers rt on rt.numero = f.numero_tiers
    where rt.solde_comptable is not null
    group by f.numero_tiers, rt.solde_comptable
  loop
    select * into r from blg.rapprocher_solde(c.ids, c.dates, c.cents, round(c.solde_comptable * 100)::bigint);
    insert into blg.rapprochement_solde_sage
      (numero_tiers, solde, methode, nb_solutions, date_coupure, nb_pieces, dans_solde_ids, calcule_at)
    values (c.numero_tiers, c.solde_comptable, r.methode, r.nb_solutions, r.date_coupure,
            coalesce(array_length(c.ids, 1), 0), r.dans_solde_ids, now());
  end loop;

  return (
    select jsonb_build_object(
             'calcule_at', now(),
             'clients', count(*),
             'exact', count(*) filter (where methode = 'exact'),
             'ambigu', count(*) filter (where methode = 'ambigu'),
             'estime', count(*) filter (where methode = 'estime'))
    from blg.rapprochement_solde_sage
  );
end;
$function$;

REVOKE ALL ON FUNCTION public.calculer_rapprochement_solde_sage() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.calculer_rapprochement_solde_sage() TO authenticated;
REVOKE ALL ON FUNCTION blg.rapprocher_solde(integer[], date[], bigint[], bigint) FROM public, anon, authenticated;
REVOKE ALL ON FUNCTION blg.combinaisons_somme(bigint[], bigint, integer) FROM public, anon, authenticated;
