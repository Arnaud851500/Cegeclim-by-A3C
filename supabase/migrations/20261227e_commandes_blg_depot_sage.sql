-- ============================================================================
-- 20261227e — Commandes BLG : dépôt SAGE par défaut (décision d'Arnaud, 27/12/2026)
-- ----------------------------------------------------------------------------
-- Dépôt d'une ligne de commande BLG = dépôt de la ligne dans BLG ; à défaut dépôt SAGE
-- (même commande + même article, sinon dépôt majoritaire de la commande) ; à défaut dépôt
-- de l'établissement émetteur. Un dépôt renseigné dans BLG n'est jamais remplacé.
-- Les dépôts SAGE sont mémorisés et ne changent plus : quand l'activité non facturée viendra
-- de BLG (fin décembre 2026), elle ne pourra pas les écraser.
-- ============================================================================
create table if not exists interne.depot_sage_commandes (
  piece text not null,
  ref   text not null default '',
  depot text not null,
  vu_le timestamptz not null default now(),
  primary key (piece, ref)
);
alter table interne.depot_sage_commandes enable row level security;
comment on table interne.depot_sage_commandes is
  'Dernier dépôt connu dans SAGE par commande et article (ref vide = dépôt majoritaire de la commande). Sert de dépôt par défaut aux lignes de commande BLG sans dépôt ; conservé après l''arrêt de SAGE. 27/12/2026.';

do $mig$
declare
  v text := pg_get_functiondef('interne.refresh_commandes_blg()'::regprocedure);
  a1 text := '  -- ---- Ventes ----';
  a2 text := 'coalesce(w.dep, q.dep) as dep,';
  a3 text := '      left join _wh w on w.id = l.issue_from_fk';
begin
  if strpos(v, 'depot_sage_commandes') > 0 then return; end if;
  if strpos(v, a1) = 0 or strpos(v, a2) = 0 or strpos(v, a3) = 0 then raise exception 'refresh_commandes_blg : repère introuvable'; end if;
  v := replace(v, a1, $r$  -- Dépôt SAGE par défaut (27/12/2026) : par commande + article, sinon dépôt majoritaire de la commande.
  insert into interne.depot_sage_commandes as d (piece, ref, depot)
  select distinct on (x.piece, x.ref) x.piece, x.ref, x.depot
    from (
      select btrim(coalesce(nullif(btrim(s.numero_piece_bc), ''), s.numero_piece)) as piece,
             case when g.g = 1 then upper(btrim(coalesce(s.reference_article, ''))) else '' end as ref,
             btrim(s.depot) as depot, count(*) as nb
        from public.activite_lignes s cross join (values (1), (2)) g(g)
       where nullif(btrim(s.depot), '') is not null
         and s.source_import = 'sage_import'
         and exists (select 1 from public.domaines_source o where o.domaine = 'cdc_bl' and o.source = 'SAGE')
         and (g.g = 2 or nullif(btrim(s.reference_article), '') is not null)
       group by 1, 2, 3) x
   where x.piece is not null
   order by x.piece, x.ref, x.nb desc, x.depot
  on conflict (piece, ref) do nothing;

$r$ || a1);
  v := replace(v, a2, 'coalesce(w.dep, dl.depot, dp.depot, q.dep) as dep,');
  v := replace(v, a3, a3 || $r$
      left join interne.depot_sage_commandes dl on dl.piece = q.reference and dl.ref = upper(btrim(coalesce(k.ar_ref, nullif(btrim(p.internal_reference), ''), p.reference)))
      left join interne.depot_sage_commandes dp on dp.piece = q.reference and dp.ref = ''$r$);
  execute v;
end $mig$;
