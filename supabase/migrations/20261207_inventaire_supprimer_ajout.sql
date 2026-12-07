-- ============================================================================
-- Inventaire — supprimer une référence ajoutée par erreur (07/12/2026, demande d'Arnaud)
-- ----------------------------------------------------------------------------
-- Écran de pilotage, « Corrections finales » : une ligne « hors liste » jamais comptée par
-- l'agence (aucune saisie C1 / C2 / C3) peut être supprimée tant que le dépôt n'est pas validé.
-- La référence peut ensuite être rajoutée (stock théorique 0 à la photo, cf. 20261204).
-- ============================================================================
create or replace function public.inv_pilotage_supprimer_ajout(p_ligne_id bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
declare l public.inventaire_lignes%rowtype; d public.inventaire_depots%rowtype;
begin
  perform public.inv_exiger_pilotage();
  select * into l from public.inventaire_lignes where id = p_ligne_id for update;
  if not found then raise exception 'Ligne d''inventaire introuvable'; end if;
  select * into d from public.inventaire_depots where id = l.inv_depot_id;
  if d.statut = 'valide' then raise exception 'Inventaire du dépôt déjà validé : annulez la validation pour supprimer la référence'; end if;
  if not l.hors_liste then raise exception 'Seule une référence ajoutée hors liste peut être supprimée'; end if;
  if l.q1 is not null or l.q2 is not null or l.q3 is not null
     or exists (select 1 from public.inventaire_saisies s where s.ligne_id = l.id) then
    raise exception 'La référence % a déjà été comptée par l''agence : corrigez sa quantité au lieu de la supprimer', l.reference; end if;
  delete from public.inventaire_lignes where id = l.id;
  return jsonb_build_object('id', l.id, 'reference', l.reference, 'supprimee', true);
end $$;
revoke all on function public.inv_pilotage_supprimer_ajout(bigint) from public, anon;
grant execute on function public.inv_pilotage_supprimer_ajout(bigint) to authenticated;
