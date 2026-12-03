-- ============================================================================
-- Inventaire — ajout d'une référence par les achats (03/12/2026, demande d'Arnaud)
-- ----------------------------------------------------------------------------
-- Depuis « Corrections finales » (écran de pilotage), sur une liste non validée :
--  * la référence doit exister dans SAGE et ne pas déjà être dans la liste ;
--  * elle est ajoutée « hors liste » (stock théorique = stock SAGE actuel du dépôt) ;
--  * avec une quantité finale + motif → correction finale immédiate (inv_corriger) ;
--  * sans quantité, pendant un 2e / 3e comptage → la ligne entre dans le comptage en cours de
--    l'agence ; en analyse, la quantité finale est obligatoire.
-- ============================================================================
create or replace function public.inv_pilotage_ajouter_reference(p_inv_depot_id uuid, p_reference text,
  p_qte numeric default null, p_commentaire text default null)
returns jsonb language plpgsql security definer set search_path = public, sage as $$
declare d public.inventaire_depots%rowtype; v_ref text; l public.inventaire_lignes%rowtype;
begin
  perform public.inv_exiger_pilotage();
  select * into d from public.inventaire_depots where id = p_inv_depot_id for update;
  if not found then raise exception 'Inventaire de dépôt introuvable'; end if;
  if d.statut = 'valide' then raise exception 'Inventaire du dépôt déjà validé : annulez la validation pour ajouter une référence'; end if;
  if d.statut = 'preparation' then raise exception 'Le comptage de ce dépôt n''a pas commencé'; end if;
  select r.reference_article into v_ref from public.ref_articles r where upper(trim(r.reference_article)) = upper(trim(p_reference)) limit 1;
  if v_ref is null then raise exception 'Référence % inconnue dans SAGE', upper(trim(coalesce(p_reference, ''))); end if;
  if exists (select 1 from public.inventaire_lignes where inv_depot_id = d.id and reference = v_ref and not transit) then
    raise exception 'La référence % est déjà dans la liste', v_ref; end if;
  if p_qte is null and d.statut = 'analyse' then
    raise exception 'Saisissez la quantité finale de la référence ajoutée (comptage terminé)'; end if;
  if p_qte is not null and nullif(trim(coalesce(p_commentaire, '')), '') is null then
    raise exception 'Indiquez le motif de l''ajout'; end if;
  if p_qte is not null and p_qte < 0 then raise exception 'La quantité finale ne peut pas être négative'; end if;

  perform public.inv_charger_lignes(d.id, v_ref);
  select * into l from public.inventaire_lignes where inv_depot_id = d.id and reference = v_ref and not transit;

  if p_qte is not null then
    -- comptage en cours : la ligne n'est pas recomptée (nb_comptages = 1 < comptage courant ou analyse)
    if d.statut = 'comptage' and d.comptage_courant = 1 then
      raise exception 'Pendant le 1er comptage, l''agence compte la référence : ajoutez-la sans quantité'; end if;
    return public.inv_corriger(l.id, p_qte, 'Ajout achats : ' || trim(p_commentaire));
  end if;

  if d.statut = 'comptage' and d.comptage_courant > 1 then
    update public.inventaire_lignes set nb_comptages = d.comptage_courant where id = l.id returning * into l;
  end if;
  return public.inv_ligne_json(l, true);
end $$;
revoke all on function public.inv_pilotage_ajouter_reference(uuid, text, numeric, text) from public, anon;
grant execute on function public.inv_pilotage_ajouter_reference(uuid, text, numeric, text) to authenticated;
