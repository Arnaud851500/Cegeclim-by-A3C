-- Financement CEE (30/11/2026, demandé par Arnaud)
-- 1. Rapprochement SAGE de tous les dossiers en cours : cee_sync_sage_tous()
--    (bouton du tableau de bord ; lancé une première fois le 30/11/2026).
-- 2. Écarts à valider par dossier pour la liste du tableau de bord :
--    cee_ecarts_ouverts().
--
-- cee_sync_sage et cee_get_coherence acceptent désormais aussi les appels
-- sans session utilisateur (SQL direct, traitements de fond) via
-- cee_appel_autorise() ; un utilisateur doit toujours avoir l'accès Financement.

do $$
declare v_def text; v_oid oid;
begin
  v_def := pg_get_functiondef('public.cee_sync_sage(uuid,text)'::regprocedure);
  v_def := replace(v_def, 'if not public.peut_acceder_financement() then', 'if not public.cee_appel_autorise() then');
  v_def := replace(v_def, 'perform public.cee_maj_champs(p_dossier, v_val,', 'perform public.cee_maj_champs_interne(p_dossier, v_val,');
  execute v_def;

  v_def := pg_get_functiondef('public.cee_get_coherence(uuid)'::regprocedure);
  v_def := replace(v_def, 'if not public.peut_acceder_financement() then', 'if not public.cee_appel_autorise() then');
  execute v_def;

  -- Lecture des parcours SAGE du pro (appelée par cee_sync_sage)
  select p.oid into v_oid from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'get_cee_client_parcours';
  v_def := pg_get_functiondef(v_oid);
  v_def := replace(v_def, 'if not public.peut_acceder_financement() then', 'if not public.cee_appel_autorise() then');
  execute v_def;
end $$;

create or replace function public.cee_sync_sage_tous()
returns jsonb
language plpgsql
set search_path to 'public'
set statement_timeout to '600s'
as $function$
declare
  d record; r jsonb; v_ok int := 0; v_choix int := 0; v_sans int := 0; v_err int := 0; v_total int := 0; v_sans_tiers int := 0;
  v_details jsonb := '[]';
begin
  if not public.cee_appel_autorise() then raise exception 'Accès non autorisé'; end if;
  for d in select id, reference, beneficiaire_nom, numero_tiers from public.cee_dossiers where not cloture order by reference loop
    v_total := v_total + 1;
    if coalesce(d.numero_tiers, '') = '' then
      v_sans_tiers := v_sans_tiers + 1;
      v_details := v_details || jsonb_build_object('reference', d.reference, 'beneficiaire', d.beneficiaire_nom, 'resultat', 'sans_pro', 'message', 'N° pro CEGECLIM absent');
      continue;
    end if;
    begin
      r := public.cee_sync_sage(d.id);
      if coalesce((r ->> 'ok')::boolean, false) then
        v_ok := v_ok + 1;
      elsif jsonb_array_length(coalesce(r -> 'candidats', '[]')) > 1 then
        v_choix := v_choix + 1;
        v_details := v_details || jsonb_build_object('reference', d.reference, 'beneficiaire', d.beneficiaire_nom, 'resultat', 'a_choisir', 'message', r ->> 'message');
      else
        v_sans := v_sans + 1;
        v_details := v_details || jsonb_build_object('reference', d.reference, 'beneficiaire', d.beneficiaire_nom, 'resultat', 'non_trouve', 'message', r ->> 'message');
      end if;
    exception when others then
      v_err := v_err + 1;
      v_details := v_details || jsonb_build_object('reference', d.reference, 'beneficiaire', d.beneficiaire_nom, 'resultat', 'erreur', 'message', sqlerrm);
    end;
  end loop;
  return jsonb_build_object('total', v_total, 'rapproches', v_ok, 'a_choisir', v_choix, 'non_trouves', v_sans,
                            'sans_pro', v_sans_tiers, 'erreurs', v_err, 'details', v_details);
end $function$;

grant execute on function public.cee_sync_sage_tous() to authenticated;

-- Écarts non acceptés par dossier (dossiers non clôturés)
create or replace function public.cee_ecarts_ouverts()
returns table (dossier_id uuid, nb_ecarts int, libelles text[])
language plpgsql
stable
set search_path to 'public'
as $function$
declare d record; v jsonb;
begin
  if not public.cee_appel_autorise() then raise exception 'Accès non autorisé'; end if;
  for d in select id from public.cee_dossiers where not cloture loop
    v := public.cee_get_coherence(d.id);
    dossier_id := d.id;
    select count(*)::int, coalesce(array_agg(e ->> 'libelle'), '{}')
      into nb_ecarts, libelles
      from jsonb_array_elements(coalesce(v -> 'ecarts', '[]')) e
     where not coalesce((e ->> 'accepte')::boolean, false);
    return next;
  end loop;
end $function$;

grant execute on function public.cee_ecarts_ouverts() to authenticated;
