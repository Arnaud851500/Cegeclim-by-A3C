-- 22/12/2026 : panne de la base (redémarrages toutes les 7 min de 12:14 à 12:50).
-- La publication SAGE du lot 346 figeait la machine puis était rejouée après chaque redémarrage.
--
-- 1. Les CDC du compte DIVBET (devis de préconisation passés en commande pour être tracés
--    dans BLG) sont exclues des tables de l'app : flux, prises de commande, portefeuille,
--    couverture de stock. Les tables brutes sage.* restent complètes.
-- 2. Un job admin demandé avant le dernier démarrage de la base n'est plus rejoué.
-- 3. Le contrôle de cohérence et le cache de couverture stock sortent de la publication :
--    ils ont déjà leurs crons (data-coherence-alert-hourly, alerte-couverture-stock-cache-10min).
-- 4. Chaque étape de la synchro est tracée dans les logs Postgres (RAISE LOG), qui survivent
--    à un arrêt brutal. Recherche : « sync_sage etape » ou « publication_sage etape ».

-- Point unique de la règle d'exclusion
create or replace function public.est_cdc_hors_activite(p_type_doc text, p_numero_tiers text)
returns boolean
language sql
immutable
parallel safe
as $$
  select coalesce(p_type_doc, '') = '1' and coalesce(upper(btrim(p_numero_tiers)), '') = 'DIVBET'
$$;

comment on function public.est_cdc_hors_activite(text, text) is
  'CDC à ne pas reprendre dans l''activité (type SAGE 1). DIVBET = devis de préconisation passés en commande pour BLG (22/12/2026).';

do $mig$
declare
  d text;
begin
  ---------------------------------------------------------------- vues SAGE -> activité
  d := rtrim(pg_get_viewdef('sage.v_activite_lignes_from_sage'::regclass), E'; \n');
  if d ~* 'est_cdc_hors_activite' then raise exception 'vue lignes déjà modifiée'; end if;
  if right(d, 60) !~ 'e\.numero_piece = l\.vl_docnum\)\)\)$' then raise exception 'fin de la vue lignes inattendue'; end if;
  execute 'create or replace view sage.v_activite_lignes_from_sage as ' || d
       || ' where not public.est_cdc_hors_activite(l.vl_doctype::text, l.vl_ctnum::text)';

  d := rtrim(pg_get_viewdef('sage.v_activite_entete_from_sage_v2'::regclass), E'; \n');
  if d ~* 'est_cdc_hors_activite' then raise exception 'vue entêtes déjà modifiée'; end if;
  if right(d, 60) !~ 's\.li_no\)\)\)\)$' then raise exception 'fin de la vue entêtes inattendue'; end if;
  execute 'create or replace view sage.v_activite_entete_from_sage_v2 as ' || d
       || ' where not public.est_cdc_hors_activite(s.type_doc_code::text, s.numero_tiers::text)';
end
$mig$;

create or replace function pg_temp.rempl(p_src text, p_old text, p_new text, p_nb int)
returns text language plpgsql as $$
declare n int;
begin
  n := (length(p_src) - length(replace(p_src, p_old, ''))) / length(p_old);
  if n <> p_nb then
    raise exception 'Remplacement attendu % fois, trouvé % : %', p_nb, n, left(p_old, 120);
  end if;
  return replace(p_src, p_old, p_new);
end $$;

---------------------------------------------------------------- flux de modification des CDC
do $mig$
declare d text;
begin
  d := pg_get_functiondef('public.cdc_flux_capturer(bigint)'::regprocedure);
  d := pg_temp.rempl(d,
    'where vl_doctype = ''1'' and coalesce(trim(vl_art_num),'''') <> ''''',
    'where vl_doctype = ''1'' and coalesce(trim(vl_art_num),'''') <> ''''
       and not public.est_cdc_hors_activite(vl_doctype::text, vl_ctnum::text)', 2);
  d := pg_temp.rempl(d,
    'where a.type_doc_code = ''1''',
    'where a.type_doc_code = ''1''
     and not public.est_cdc_hors_activite(n.type_doc_code::text, n.numero_tiers::text)', 1);
  execute d;
end $mig$;

---------------------------------------------------------------- synchro : traces, sans étape 5
do $mig$
declare d text;
begin
  d := pg_get_functiondef('public.sync_sage_to_activite_tables()'::regprocedure);

  d := pg_temp.rempl(d,
'    BEGIN
        PERFORM public.refresh_data_coherence_alert_status();
    EXCEPTION WHEN OTHERS THEN
        NULL;
    END;',
'    -- 22/12/2026 : sortie de la synchro, assurée par le cron data-coherence-alert-hourly.
    RAISE LOG ''sync_sage etape : fin (% s)'', round(extract(epoch from clock_timestamp() - v_started));', 1);

  d := pg_temp.rempl(d,
'        SELECT nb_lignes_inserees INTO v_activite FROM public.refresh_activite_lignes_from_sage();',
'        RAISE LOG ''sync_sage etape : activite_lignes'';
        SELECT nb_lignes_inserees INTO v_activite FROM public.refresh_activite_lignes_from_sage();
        RAISE LOG ''sync_sage etape : entetes, devis, factures, CDF (% s)'', round(extract(epoch from clock_timestamp() - v_started));', 1);

  d := pg_temp.rempl(d,
'        v_month_cursor := v_agg_window_start;',
'        RAISE LOG ''sync_sage etape : indicateur activite 30 mois (% s)'', round(extract(epoch from clock_timestamp() - v_started));
        v_month_cursor := v_agg_window_start;', 1);

  d := pg_temp.rempl(d,
'        v_month_cursor := (date_trunc(''month'', CURRENT_DATE) - interval ''6 months'')::date;',
'        RAISE LOG ''sync_sage etape : devis / factures / flux articles 8 mois (% s)'', round(extract(epoch from clock_timestamp() - v_started));
        v_month_cursor := (date_trunc(''month'', CURRENT_DATE) - interval ''6 months'')::date;', 1);

  d := pg_temp.rempl(d,
'        PERFORM public.rebuild_indicateur_focus_journalier_periode(v_jour_debut, v_jour_fin);',
'        RAISE LOG ''sync_sage etape : focus du jour (% s)'', round(extract(epoch from clock_timestamp() - v_started));
        PERFORM public.rebuild_indicateur_focus_journalier_periode(v_jour_debut, v_jour_fin);', 1);
  execute d;
end $mig$;

---------------------------------------------------------------- publication : sans étape 5
do $mig$
declare d text;
begin
  d := pg_get_functiondef('sage.publier_lot_en_attente(boolean)'::regprocedure);

  d := pg_temp.rempl(d,
'    begin
      perform public.refresh_alerte_couverture_stock_cache();
    exception when others then
      v_controle := v_controle || jsonb_build_object(''_cache_alerte_couverture'', ''erreur : '' || sqlerrm);
    end;',
'    -- 22/12/2026 : cache de couverture stock sorti de la publication,
    -- assuré par le cron alerte-couverture-stock-cache-10min.
    raise log ''publication_sage etape : lot % pret a valider (% s)'', v_lot.id, round(extract(epoch from clock_timestamp() - v_debut));', 1);

  d := pg_temp.rempl(d,
'    v_sync := public.sync_sage_to_activite_tables();',
'    raise log ''publication_sage etape : lot % copie, debut synchro (% s)'', v_lot.id, round(extract(epoch from clock_timestamp() - v_debut));
    v_sync := public.sync_sage_to_activite_tables();', 1);
  execute d;
end $mig$;

---------------------------------------------------------------- worker : protection anti-boucle
do $mig$
declare d text;
begin
  d := pg_get_functiondef('public.process_admin_background_jobs()'::regprocedure);
  d := pg_temp.rempl(d,
'  -- 28/11/2026 : une publication SAGE en attente',
'  -- 22/12/2026 : job demandé avant le dernier démarrage de la base. S''il est encore en
  -- attente, c''est très probablement lui qui l''a fait tomber (le passage à « running »
  -- est annulé par l''arrêt brutal) : on ne le rejoue jamais.
  if v_job.requested_at < pg_postmaster_start_time() then
    raise log ''admin_background_jobs : job % (%) abandonne, base redemarree depuis la demande'', v_job.id, v_job.job_name;
    update public.admin_background_jobs
       set status = ''error'', completed_at = now(),
           error_message = ''Abandonné : la base a redémarré depuis la demande. Non rejoué, pour éviter une boucle de redémarrages.''
     where id = v_job.id;
    if v_job.job_name = ''publication_sage'' then
      update sage.import_lots
         set statut = ''abandonne'',
             message = coalesce(message || '' '', '''') || ''Abandonné : la base a redémarré pendant la publication.''
       where statut = ''soumis'';
    end if;
    return;
  end if;

  -- 28/11/2026 : une publication SAGE en attente', 1);
  execute d;
end $mig$;

---------------------------------------------------------------- Vision ONE PAGE (courbe du portefeuille CDC)
-- Vue matérialisée lisant sage.activite_non_facturee en direct : même exclusion.
do $mig$
declare d text;
begin
  d := rtrim(pg_get_viewdef('public.vision_bis_portefeuille_cdc_mvt'::regclass), E'; \n');
  d := pg_temp.rempl(d,
    'WHERE (a.vl_doctype = ''1''::text)',
    'WHERE ((a.vl_doctype = ''1''::text) AND (NOT public.est_cdc_hors_activite(a.vl_doctype::text, a.vl_ctnum::text)))', 1);
  drop materialized view public.vision_bis_portefeuille_cdc_mvt;
  execute 'create materialized view public.vision_bis_portefeuille_cdc_mvt as ' || d;
  create index vision_bis_pf_mvt_idx on public.vision_bis_portefeuille_cdc_mvt using btree (agence, collaborateur);
  revoke all on public.vision_bis_portefeuille_cdc_mvt from public, anon, authenticated;
  grant all on public.vision_bis_portefeuille_cdc_mvt to service_role;
end $mig$;
