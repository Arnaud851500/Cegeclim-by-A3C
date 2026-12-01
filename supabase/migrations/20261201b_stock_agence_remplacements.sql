-- ============================================================================
-- Analyse stock dépôt — références remplacées et blocage appro (01/12/2026, demande d'Arnaud)
-- ----------------------------------------------------------------------------
--  * Référence remplaçante : article de substitution SAGE (article_bis.ar_substitut), à défaut
--    remplacement actif « GLOBAL » de la projection stock (stock_article_substitutions) ;
--    chaînes A → B → C résolues jusqu'à la dernière référence (10 niveaux, boucles ignorées).
--  * Les ventes de la référence remplacée sont comptées sur la remplaçante pour la décision
--    « stocker » et les MIN / MAX (écran et fichier MIN / MAX) ; la référence remplacée
--    n'est plus réapprovisionnée (hors appro, comme une référence en blocage appro).
--  * Fiche article : ventes de la remplaçante y compris celles des références remplacées
--    (colonne ref_origine sur chaque sortie).
--  * Fichier MIN / MAX BLG : colonnes Blocage appro, Référence remplaçante, Références remplacées.
-- Les MIN / MAX déjà figés ne bougent pas : refiger le dépôt pour appliquer les remplacements.
-- ============================================================================

create or replace function public.stock_agence_remplacements()
returns table(ref_source text, ref_cible text, origine text)
language sql stable security definer set search_path = public, sage as $$
  with recursive base as (
    select distinct on (src) src, cible, origine from (
      select upper(trim(ar_ref)) src, upper(trim(ar_substitut)) cible, 'SAGE' origine, 1 prio
      from sage.article_bis where nullif(trim(ar_substitut), '') is not null
      union all
      select upper(trim(reference_source)), upper(trim(reference_cible)), 'Projection stock', 2
      from stock_article_substitutions where actif and coalesce(depot, 'GLOBAL') = 'GLOBAL'
    ) x where src <> cible order by src, prio),
  chaine as (
    select src, cible, origine, 1 niv, array[src, cible] vus from base
    union all
    select c.src, b.cible, c.origine, c.niv + 1, c.vus || b.cible
    from chaine c join base b on b.src = c.cible
    where c.niv < 10 and not (b.cible = any(c.vus)))
  select distinct on (src) src, cible, origine from chaine order by src, niv desc;
$$;

create or replace function public.stock_agence_sorties_rempl(p_libelle text, p_depuis date, p_delai_imm integer default 10)
returns table(ref text, d date, bl text, tiers text, q numeric, m numeric, mg numeric, bc text, d_bc date, imm boolean, ref_origine text)
language sql stable set search_path = public as $$
  select coalesce(r.ref_cible, s.ref), s.d, s.bl, s.tiers, s.q, s.m, s.mg, s.bc, s.d_bc, s.imm, s.ref
  from public.stock_agence_sorties(p_libelle, p_depuis, p_delai_imm) s
  left join public.stock_agence_remplacements() r on r.ref_source = s.ref;
$$;

-- get_stock_agence_analyse : ventes remplacées, colonnes ref_remplacante / refs_remplacees / q12_remplacees
do $mig$
declare v text; a text[]; b text[]; i int;
begin
  v := pg_get_functiondef('public.get_stock_agence_analyse(text,date)'::regprocedure);
  a := array[
    'select * from stock_agence_sorties(d.libelle, v_deb, p_di::int);',
    E'         k.part_id blg_id\n  from u',
    '  left join stock_agence_article_choix ch on ch.depot_num = d.depot_num and upper(trim(ch.reference_article)) = u.ref;',
    '(sommeil or blocage or exclu or coalesce(vie_produit, '''') ilike ''fin%vie%'') hors_appro',
    'h.commentaire, h.maj_par, h.maj_le, h.blg_id,',
    '      ''blg_id'', blg_id,'];
  b := array[
    'select * from stock_agence_sorties_rempl(d.libelle, v_deb, p_di::int);',
    E'         k.part_id blg_id, rp.ref_cible ref_remplacante, rq.refs_remplacees, coalesce(qr.q_rempl, 0) q12_remplacees\n  from u',
    E'  left join stock_agence_article_choix ch on ch.depot_num = d.depot_num and upper(trim(ch.reference_article)) = u.ref\n'
      || E'  left join stock_agence_remplacements() rp on rp.ref_source = u.ref\n'
      || E'  left join (select r2.ref_cible, string_agg(r2.ref_source, '', '' order by r2.ref_source) refs_remplacees\n'
      || E'             from stock_agence_remplacements() r2 group by 1) rq on rq.ref_cible = u.ref\n'
      || E'  left join (select s2.ref, sum(s2.q) q_rempl from _sa_s s2\n'
      || E'             where s2.ref_origine <> s2.ref and s2.d >= v_m0 and s2.d < v_m1 group by 1) qr on qr.ref = u.ref;',
    '(sommeil or blocage or exclu or coalesce(vie_produit, '''') ilike ''fin%vie%'' or ref_remplacante is not null) hors_appro',
    'h.commentaire, h.maj_par, h.maj_le, h.blg_id, h.ref_remplacante, h.refs_remplacees, h.q12_remplacees,',
    '      ''blg_id'', blg_id, ''ref_remplacante'', ref_remplacante, ''refs_remplacees'', refs_remplacees, ''q12_remplacees'', q12_remplacees,'];
  for i in 1 .. array_length(a, 1) loop
    if position(a[i] in v) = 0 then raise exception 'get_stock_agence_analyse : motif % introuvable', i; end if;
    v := replace(v, a[i], b[i]);
  end loop;
  execute v;
end $mig$;

-- get_stock_agence_article : ventes des références remplacées incluses, avec leur référence d'origine
do $mig$
declare v text;
begin
  v := pg_get_functiondef('public.get_stock_agence_article(text,text,date)'::regprocedure);
  if position('stock_agence_sorties(d.libelle, v_deb, v_di) x where x.ref = v_ref' in v) = 0
     or position('select s.d, s.bl, s.tiers numero_tiers,' in v) = 0 then
    raise exception 'get_stock_agence_article : motif introuvable'; end if;
  v := replace(v, 'stock_agence_sorties(d.libelle, v_deb, v_di) x where x.ref = v_ref',
                  'stock_agence_sorties_rempl(d.libelle, v_deb, v_di) x where x.ref = v_ref');
  v := replace(v, 'select s.d, s.bl, s.tiers numero_tiers,',
                  'select s.d, s.bl, nullif(s.ref_origine, s.ref) ref_origine, s.tiers numero_tiers,');
  v := replace(v, '''delai_vente_immediate_jours'', v_di,',
                  '''delai_vente_immediate_jours'', v_di, ''refs_remplacees'', (select string_agg(r.ref_source, '', '' order by r.ref_source) from stock_agence_remplacements() r where r.ref_cible = v_ref), ''ref_remplacante'', (select r.ref_cible from stock_agence_remplacements() r where r.ref_source = v_ref),');
  execute v;
end $mig$;

-- get_stock_agence_minmax_export : blocage appro, référence remplaçante, références remplacées
do $mig$
declare v text;
begin
  v := pg_get_functiondef('public.get_stock_agence_minmax_export(text)'::regprocedure);
  if position('left join (select distinct on (upper(trim(ar_ref))) upper(trim(ar_ref)) ref, ar_design from sage.article_bis order by upper(trim(ar_ref))) a on a.ref = u.ref)' in v) = 0
     or position('''decision'', decision, ''manuel'', manuel,' in v) = 0
     or position('coalesce(fz.decision, ''NE_PAS_STOCKER'') decision,' in v) = 0 then
    raise exception 'get_stock_agence_minmax_export : motif introuvable'; end if;
  v := replace(v,
    'left join (select distinct on (upper(trim(ar_ref))) upper(trim(ar_ref)) ref, ar_design from sage.article_bis order by upper(trim(ar_ref))) a on a.ref = u.ref)',
    E'left join (select distinct on (upper(trim(ar_ref))) upper(trim(ar_ref)) ref, ar_design,\n'
    || E'                       coalesce(ar_interdirecommande::text, ''0'') = ''1'' blocage_appro\n'
    || E'                from sage.article_bis order by upper(trim(ar_ref))) a on a.ref = u.ref\n'
    || E'    left join stock_agence_remplacements() rp on rp.ref_source = u.ref\n'
    || E'    left join (select r2.ref_cible, string_agg(r2.ref_source, '', '' order by r2.ref_source) refs_remplacees\n'
    || E'               from stock_agence_remplacements() r2 group by 1) rq on rq.ref_cible = u.ref)');
  v := replace(v, 'coalesce(fz.decision, ''NE_PAS_STOCKER'') decision,',
    'coalesce(fz.decision, ''NE_PAS_STOCKER'') decision, coalesce(a.blocage_appro, false) blocage_appro, rp.ref_cible ref_remplacante, rq.refs_remplacees,');
  v := replace(v, '''decision'', decision, ''manuel'', manuel,',
    '''decision'', decision, ''manuel'', manuel, ''blocage_appro'', blocage_appro, ''ref_remplacante'', ref_remplacante, ''refs_remplacees'', refs_remplacees,');
  execute v;
end $mig$;

grant execute on function public.stock_agence_remplacements() to authenticated;
grant execute on function public.stock_agence_sorties_rempl(text, date, integer) to authenticated;
