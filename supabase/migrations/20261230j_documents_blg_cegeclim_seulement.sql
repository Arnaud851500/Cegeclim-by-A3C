-- BLG est partagé avec CTechnique et Hazia : le compagnon n'additionne que les documents émis par CEGECLIM ou FMS (30/12/2026).
-- Une nouvelle agence est reconnue par son code BLG CGCxxxxx.
create or replace view interne.v_etablissements_cegeclim as
select p.id, p.reference, p.company_name from blg.partner_base_partner p
 where p.type = 'company' and (p.reference ~ '^CGC[0-9]+$' or p.reference in ('DPFMS', 'SOC-27'));
revoke all on interne.v_etablissements_cegeclim from public, anon, authenticated;

do $mig$
declare v text; n text;
begin
  v := pg_get_functiondef('interne.refresh_commandes_blg()'::regprocedure);
  n := replace(v, 'and coalesce(q.document_sub_type, '''') <> ''service''',
                  'and coalesce(q.document_sub_type, '''') <> ''service'' and q.emitter_fk in (select e.id from interne.v_etablissements_cegeclim e)');
  if n = v then raise exception 'ventes : filtre introuvable'; end if;
  v := n;
  n := replace(v, 'where q.type = ''purchase'' and q.status_fk in (14, 20, 50, 51)',
                  'where q.type = ''purchase'' and q.status_fk in (14, 20, 50, 51) and q.emitter_fk in (select e.id from interne.v_etablissements_cegeclim e)');
  if n = v then raise exception 'achats : filtre introuvable'; end if;
  execute n;
  v := pg_get_functiondef('interne.calculer_factures_blg(date, boolean, boolean)'::regprocedure);
  n := replace(v, 'and em.company_name !~* ''ctechnique|hazia''', 'and i.emitter_fk in (select e.id from interne.v_etablissements_cegeclim e)');
  if n = v then raise exception 'factures : filtre introuvable'; end if;
  execute n;
end $mig$;
