-- Écran « Portefeuille SAGE – BLG » : depuis la bascule du 30/12/2026, activite_lignes et sage.bdcf (type 12) contiennent les données BLG ;
-- la colonne SAGE comparait donc BLG à lui-même. Elle lit désormais une copie figée du dernier import SAGE (28/12/2026 23 h).
create table interne.activite_lignes_sage_fige as
  select md5('sage:' || v.ligne_id_sage) as ligne_hash, v.type_document, v.numero_piece, v.numero_tiers_ligne as numero_tiers_entete, rt.intitule as intitule_tiers_entete,
         btrim(v.intitule_tiers_ligne) as collaborateur, v.numero_piece_bc, v.numero_piece_bl,
         public.parse_date_sage(v.date_bc) as date_bc, public.parse_date_sage(v.date_piece) as date_piece, public.parse_date_sage(v.date_livraison) as date_livraison,
         v.reference_article, v.designation, null::text as designation_article, v.quantite, v.qte_commandee, v.qte_livree, v.montant_ht, v.montant_ttc,
         v.depot, 'sage_import'::text as source_import,
         (select max(a.loaded_at) from sage.activite_non_facturee a) as imported_at
    from sage.v_activite_lignes_from_sage v left join public.ref_tiers rt on rt.numero = v.numero_tiers_ligne;
create index on interne.activite_lignes_sage_fige (numero_piece);
create index on interne.activite_lignes_sage_fige (numero_piece_bc);
create table interne.bdcf_sage_fige as
  select * from interne.bdcf_sage_sauvegarde
  union all select * from sage.bdcf b where b.al_doctype <> '12';
create index on interne.bdcf_sage_fige (al_docnum);
alter table interne.activite_lignes_sage_fige enable row level security;
alter table interne.bdcf_sage_fige enable row level security;
revoke all on interne.activite_lignes_sage_fige, interne.bdcf_sage_fige from public, anon, authenticated;

do $mig$
declare r record; v text; n text;
begin
  for r in select p.oid, p.proname, p.prosecdef from pg_proc p join pg_namespace s on s.oid = p.pronamespace
            where s.nspname in ('public', 'interne') and p.proname in ('refresh_portefeuille_blg_sage', 'refresh_portefeuille_blg_sage_achats', 'maj_portefeuille_blg_sage_dates_livraison',
              'maj_portefeuille_blg_sage_ecarts_valeur', 'maj_portefeuille_blg_sage_ecarts_valeur_achats', 'get_portefeuille_blg_sage_lignes_valeurs', 'get_portefeuille_blg_sage_matrice',
              'lignes_valeurs_achats', 'causes_ecart_valeur', 'get_deee_commande')
  loop
    if not r.prosecdef then raise exception '% : exécution sans droits élevés, à revoir', r.proname; end if;
    v := pg_get_functiondef(r.oid);
    n := replace(replace(v, 'from public.activite_lignes ', 'from interne.activite_lignes_sage_fige '), 'from sage.bdcf', 'from interne.bdcf_sage_fige');
    n := replace(n, 'from activite_lignes)', 'from interne.activite_lignes_sage_fige)');
    if r.proname = 'refresh_portefeuille_blg_sage' then
      n := replace(n, 'join q on q.reference = fl.numero_piece_bc', 'join q on q.reference = fl.numero_piece_bc and fl.source_import is distinct from ''blg''');
    end if;
    if n = v then raise exception '% : lecture SAGE introuvable', r.proname; end if;
    execute n;
  end loop;
end $mig$;
