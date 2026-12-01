-- ============================================================================
-- Inventaire — corrections finales des achats (01/12/2026, demande d'Arnaud)
-- ----------------------------------------------------------------------------
-- Avant la validation finale d'un dépôt, les achats (écran de pilotage) peuvent saisir
-- une quantité finale sur n'importe quelle référence de la liste, recomptée ou non,
-- quand une correction leur est remontée après les comptages.
--
--  * inventaire_lignes.qcorr : quantité finale saisie par les achats ; elle remplace le
--    dernier comptage dans inv_qte_finale(), donc dans l'écart, le suivi, le PDF des écarts
--    et l'export Excel SAGE.
--  * Motif obligatoire ; qui / quand ; quantité retenue avant la correction (qcorr_avant).
--  * La correction vaut décision : écart restant → « validé » (motif repris en commentaire
--    de décision) ; plus d'écart → pas de décision. Les achats peuvent ensuite refuser.
--  * Possible tant que le dépôt n'est pas validé et que la ligne n'est pas en recomptage.
--  * p_qte null = retirer la correction (la ligne revient à son dernier comptage, à décider).
-- ============================================================================

alter table public.inventaire_lignes
  add column if not exists qcorr numeric,
  add column if not exists qcorr_avant numeric,
  add column if not exists com_corr text,
  add column if not exists corr_le timestamptz,
  add column if not exists corr_par text;

create or replace function public.inv_qte_finale(l public.inventaire_lignes)
returns numeric language sql immutable as $$
  select coalesce(l.qcorr, case l.nb_comptages when 3 then l.q3 when 2 then l.q2 else l.q1 end);
$$;

create or replace function public.inv_ligne_json(l public.inventaire_lignes, p_pilote boolean)
returns jsonb language sql stable as $$
  select jsonb_build_object(
    'id', l.id, 'reference', l.reference, 'ref_fournisseur', l.ref_fournisseur, 'designation', l.designation,
    'famille', l.famille, 'famille_macro', l.famille_macro, 'fournisseur', l.fournisseur,
    'fournisseur_nom', l.fournisseur_nom, 'qte_theorique', l.qte_theorique, 'pump', l.pump,
    'pump_source', l.pump_source, 'hors_liste', l.hors_liste, 'nb_comptages', l.nb_comptages,
    'transit', l.transit, 'depot_stock', l.depot_stock, 'depot_stock_libelle', l.depot_stock_libelle,
    'q1', l.q1, 'q2', l.q2, 'q3', l.q3, 'com1', l.com1, 'com2', l.com2, 'com3', l.com3,
    'ini1', l.ini1, 'ini2', l.ini2, 'ini3', l.ini3)
  || case when p_pilote then jsonb_build_object(
    'saisi1_par', l.saisi1_par, 'saisi1_le', l.saisi1_le, 'saisi2_par', l.saisi2_par, 'saisi2_le', l.saisi2_le,
    'saisi3_par', l.saisi3_par, 'saisi3_le', l.saisi3_le,
    'qte_finale', public.inv_qte_finale(l),
    'ecart', public.inv_qte_finale(l) - l.qte_theorique,
    'valeur_ecart', round((public.inv_qte_finale(l) - l.qte_theorique) * l.pump, 2),
    'decision', l.decision, 'decision_commentaire', l.decision_commentaire,
    'decision_le', l.decision_le, 'decision_par', l.decision_par,
    'qcorr', l.qcorr, 'qcorr_avant', l.qcorr_avant, 'com_corr', l.com_corr,
    'corr_le', l.corr_le, 'corr_par', l.corr_par)
  else '{}'::jsonb end;
$$;

create or replace function public.inv_corriger(p_ligne_id bigint, p_qte numeric, p_commentaire text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare l public.inventaire_lignes%rowtype; d public.inventaire_depots%rowtype; v_motif text; v_avant numeric;
begin
  perform public.inv_exiger_pilotage();
  select * into l from public.inventaire_lignes where id = p_ligne_id for update;
  if not found then raise exception 'Ligne d''inventaire introuvable'; end if;
  select * into d from public.inventaire_depots where id = l.inv_depot_id;
  if d.statut = 'valide' then raise exception 'Inventaire du dépôt déjà validé : annulez la validation pour corriger'; end if;
  if d.statut = 'preparation' then raise exception 'Le comptage de ce dépôt n''a pas commencé'; end if;
  if d.statut = 'comptage' and l.nb_comptages >= d.comptage_courant then
    raise exception 'Cette référence est en cours de comptage dans l''agence'; end if;

  if p_qte is null then
    update public.inventaire_lignes set qcorr = null, qcorr_avant = null, com_corr = null, corr_le = null, corr_par = null,
      decision = null, decision_commentaire = null, decision_le = null, decision_par = null
    where id = l.id returning * into l;
    return public.inv_ligne_json(l, true);
  end if;

  if p_qte < 0 then raise exception 'La quantité finale ne peut pas être négative'; end if;
  v_motif := left(nullif(trim(coalesce(p_commentaire, '')), ''), 300);
  if v_motif is null then raise exception 'Indiquez le motif de la correction'; end if;
  v_avant := case when l.qcorr is not null then l.qcorr_avant
                  else case l.nb_comptages when 3 then l.q3 when 2 then l.q2 else l.q1 end end;

  update public.inventaire_lignes set
      qcorr = p_qte, qcorr_avant = v_avant, com_corr = v_motif, corr_le = now(), corr_par = public.current_user_email(),
      decision = case when p_qte <> qte_theorique then 'valide' end,
      decision_commentaire = case when p_qte <> qte_theorique then 'Correction finale : ' || v_motif end,
      decision_le = case when p_qte <> qte_theorique then now() end,
      decision_par = case when p_qte <> qte_theorique then public.current_user_email() end
  where id = l.id returning * into l;
  return public.inv_ligne_json(l, true);
end $$;

revoke all on function public.inv_corriger(bigint, numeric, text) from public, anon;
grant execute on function public.inv_corriger(bigint, numeric, text) to authenticated;
