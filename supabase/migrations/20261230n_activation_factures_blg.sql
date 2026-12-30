do $mig$
declare v text; n text;
begin
  -- L'heure des données est tenue à jour même quand il n'y a aucune facture nouvelle.
  v := pg_get_functiondef('interne.refresh_factures_blg()'::regprocedure);
  n := replace(v, '  if v_min is null then drop table _fac;',
    E'  update public.domaines_source set donnees_du = (select max(s.finished_at) from blg.sync_log s where s.table_name = ''invoice_invoice_line'' and s.status = ''ok'')\n   where domaine = ''factures'';\n  if v_min is null then drop table _fac;');
  if n = v then raise exception 'refresh_factures_blg : bloc introuvable'; end if;
  execute n;
end $mig$;
-- Factures lues dans BLG à partir du 28/12/2026 ; celles venues de SAGE ne sont ni modifiées ni doublées.
-- Retour arrière : source = 'SAGE' puis delete from public.facture_lignes where source_import = 'blg'.
update public.domaines_source set source = 'BLG', modifie_le = now() where domaine = 'factures';
select cron.schedule('factures-blg-5min', '*/5 4-21 * * *', 'select interne.refresh_factures_blg();');
