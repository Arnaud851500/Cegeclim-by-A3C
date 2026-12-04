-- ============================================================================
-- Inventaire — référence ajoutée par les achats : stock théorique à la photo (04/12/2026)
-- ----------------------------------------------------------------------------
-- Constat (Brive, CABLESOL6MR et RAF-50RXE ajoutées par les achats) : le stock théorique repris
-- était le stock SAGE du jour, déjà régularisé après la photo du 27/11 → écart nul, références
-- absentes de la liste des écarts. Une référence du périmètre absente de la liste avait 0 à la
-- photo : son stock théorique est désormais 0 (hors périmètre : stock SAGE du jour).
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

  -- Stock théorique = stock à la photo de l'inventaire, pas le stock SAGE du jour : une référence
  -- du périmètre absente de la liste avait 0 en stock à la photo (04/12/2026).
  if (cardinality(d.familles_macro) = 0 or l.famille_macro = any (d.familles_macro))
     and (cardinality(d.familles) = 0 or l.famille = any (d.familles))
     and (cardinality(d.fournisseurs) = 0 or l.fournisseur = any (d.fournisseurs)) then
    update public.inventaire_lignes set qte_theorique = 0 where id = l.id returning * into l;
  end if;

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

-- Les deux lignes de Brive (CABLESOL6MR, RAF-50RXE) ajoutées le 04/12 avant ce correctif sont à reprendre à part.
