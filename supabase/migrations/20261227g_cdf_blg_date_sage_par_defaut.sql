-- ============================================================================
-- 20261227g — Commandes fournisseurs BLG : date de réception SAGE par défaut
-- ----------------------------------------------------------------------------
-- Décision d'Arnaud (27/12/2026) : date BLG si elle existe ; sinon date SAGE de la même ligne
-- (commande + article + quantité commandée), sinon première date SAGE de l'article sur la commande ;
-- sinon « date inconnue ». Suit SAGE tant que le domaine cdf est sur SAGE, figée à la bascule.
-- ============================================================================
create table if not exists interne.cdf_dates_sage (
  ligne_blg text primary key, date_livraison date not null, vu_le timestamptz not null default now());
alter table interne.cdf_dates_sage enable row level security;
revoke all on interne.cdf_dates_sage from anon, authenticated;
comment on table interne.cdf_dates_sage is
  'Date de réception SAGE retenue par défaut pour chaque ligne de commande fournisseur BLG sans date (décision du 27/12/2026). Suit SAGE tant que le domaine cdf est sur SAGE, figée ensuite.';

create or replace function interne.memoriser_dates_cdf() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if (select o.source from public.domaines_source o where o.domaine = 'cdf') is distinct from 'SAGE' then return; end if;
  with s as (
    select b.al_docnum as cdf, upper(btrim(b.al_art_num)) as ref, b.qtecommande as q, x.d,
           row_number() over (partition by b.al_docnum, upper(btrim(b.al_art_num)), b.qtecommande order by x.d, b.al_pk) as rg
      from sage.bdcf b
      cross join lateral (select case when b.al_dodatelivr not like '%1753%' then public.sage_date_text_to_date(b.al_dodatelivr) end as d) x
     where b.al_doctype = '12' and b.al_pk not like 'BLG-%' and x.d is not null
  ), l as (
    select n.al_pk, n.al_docnum as cdf, upper(btrim(n.al_art_num)) as ref, n.qtecommande as q,
           row_number() over (partition by n.al_docnum, upper(btrim(n.al_art_num)), n.qtecommande order by n.al_pk::bigint) as rg
      from interne.bdcf_blg n
  ), r as (
    -- même commande + article + quantité (rang), sinon première date connue de la commande pour l'article
    select l.al_pk, coalesce(s.d, m.date_livraison) as d
      from l left join s on s.cdf = l.cdf and s.ref = l.ref and s.q = l.q and s.rg = l.rg
      left join interne.cdf_sage_commandes m on m.cdf = l.cdf and m.ref = l.ref
  )
  insert into interne.cdf_dates_sage as t (ligne_blg, date_livraison)
  select r.al_pk, r.d from r where r.d is not null
  on conflict (ligne_blg) do update set date_livraison = excluded.date_livraison, vu_le = now()
   where t.date_livraison is distinct from excluded.date_livraison;
end $$;
revoke all on function interne.memoriser_dates_cdf() from public, anon, authenticated;

do $mig$
declare
  v text := pg_get_functiondef('interne.refresh_commandes_blg()'::regprocedure);
  a1 text := $a$to_char(coalesce(l.delivery_date_required, q.delivery_date_required), 'DD/MM/YYYY') as d_liv,$a$;
  a2 text := '  perform interne.memoriser_sage();';
begin
  if strpos(v, 'cdf_dates_sage') > 0 then return; end if;
  if strpos(v, a1) = 0 or strpos(v, a2) = 0 then raise exception 'refresh_commandes_blg : repère introuvable'; end if;
  v := replace(v, a1, $b$to_char(coalesce(l.delivery_date_required::date, q.delivery_date_required::date,
             (select m.date_livraison from interne.cdf_dates_sage m where m.ligne_blg = l.id::text)), 'DD/MM/YYYY') as d_liv,  -- date SAGE par défaut (27/12/2026)$b$);
  v := replace(v, a2, a2 || E'\n  perform interne.memoriser_dates_cdf();');
  execute v;
end $mig$;
