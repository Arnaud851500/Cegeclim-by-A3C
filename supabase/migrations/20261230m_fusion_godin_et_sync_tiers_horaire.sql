set local statement_timeout = '300s';
do $mig$
declare v text; n text;
begin
  -- Un client inconnu avec une commande encore ouverte entre aussi, même si elle est ancienne.
  v := pg_get_functiondef('interne.sync_tiers_blg()'::regprocedure);
  n := replace(v, 'and q.created_at >= ''2026-07-01'' and', 'and (q.created_at >= ''2026-07-01'' or q.status_fk in (21, 43, 45, 48)) and');
  if n = v then raise exception 'sync_tiers_blg : filtre introuvable'; end if;
  execute n;

  -- Michaël Godin existait deux fois (« ANGODIN2 Mickael » et « ANGODIN2 Michaël ») : une seule fiche, code ANGODIN2, agence ANGOULEME.
  if exists (select 1 from public.ref_collaborateurs where nom = 'ANGODIN2 Michaël') then
    perform pg_advisory_xact_lock(78412039981);
    update public.activite_lignes set collaborateur = 'ANGODIN2 Mickael' where collaborateur = 'ANGODIN2 Michaël';
    delete from public.ref_collaborateurs where nom = 'ANGODIN2 Michaël';
    update public.ref_collaborateurs set prenom = 'Michaël' where nom = 'ANGODIN2';
    update public.devis_lignes set collaborateur = 'ANGODIN2 Michaël' where collaborateur = 'ANGODIN2 Mickael';
  end if;
end $mig$;
select cron.schedule('tiers-blg-hourly', '20 4-20 * * *', 'select interne.sync_tiers_blg();');
