-- ============================================================================
-- 20261207b_demarrage_creer_ticket_rpc.sql — Démarrage BLG (07/12/2026)
-- ----------------------------------------------------------------------------
-- Création d'un ticket démarrage par RPC plutôt que par insert REST direct.
-- Le 07/12/2026, l'insert POST /rest/v1/demarrage_tickets lancé depuis l'écran
-- échouait côté navigateur (« TypeError: Failed to fetch ») sans jamais
-- atteindre Supabase (aucune trace dans les logs), alors que les appels RPC
-- de la même page passaient. La RPC fait l'insert avec les mêmes contrôles
-- (auteur = utilisateur connecté, numérotation et routage par les triggers
-- existants) et renvoie le ticket créé.
-- ============================================================================

create or replace function public.demarrage_creer_ticket(
  p_agence text,
  p_process_code text,
  p_type_probleme text,
  p_bloquant boolean,
  p_description text,
  p_document_ref text default null,
  p_auteur_nom text default null
)
returns public.demarrage_tickets
language plpgsql
security invoker
set search_path to 'public', 'pg_temp'
as $function$
declare
  v_ticket public.demarrage_tickets;
begin
  if public.current_user_email() is null then
    raise exception 'Utilisateur non connecté';
  end if;
  insert into public.demarrage_tickets (agence, process_code, type_probleme, bloquant, description, document_ref, auteur_nom)
  values (p_agence, p_process_code, coalesce(p_type_probleme, 'NE_SAIS_PAS_FAIRE'), coalesce(p_bloquant, false),
          coalesce(nullif(btrim(p_description), ''), '(voir pièce jointe)'), nullif(btrim(p_document_ref), ''), p_auteur_nom)
  returning * into v_ticket;
  return v_ticket;
end
$function$;

revoke all on function public.demarrage_creer_ticket(text, text, text, boolean, text, text, text) from public, anon;
grant execute on function public.demarrage_creer_ticket(text, text, text, boolean, text, text, text) to authenticated;
