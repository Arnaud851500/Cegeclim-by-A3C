-- Portail transporteur : une tournée validée il y a moins de 14 jours reste visible même
-- si sa date de livraison est passée de plus de 7 jours (23/12/2026). Avant, une tournée
-- créée le 23/12 pour le 07/12 n'apparaissait jamais chez le transporteur.
-- Seule la dernière condition change ; droits d'exécution conservés (create or replace).

create or replace function public.transport_portail_tournees(p_code text)
returns jsonb
language plpgsql volatile security definer
set search_path to 'public'
as $$
declare
  v_tr uuid := public.transport_portail_identifier(p_code);
begin
  if v_tr is null then
    perform pg_sleep(1);
    return jsonb_build_object('ok', false, 'erreur', 'Code d''accès inconnu ou désactivé.');
  end if;
  insert into public.transport_portail_journal (transporteur_id, action) values (v_tr, 'consultation');
  return jsonb_build_object(
    'ok', true,
    'transporteur', (select jsonb_build_object('nom', nom, 'code', code) from public.transport_transporteurs where id = v_tr),
    'tournees', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', t.id, 'code', t.code, 'type', t.type, 'date_livraison', t.date_livraison, 'statut', t.statut,
        'km', t.km, 'duree_route_min', t.duree_route_min, 'metrage', t.metrage, 'poids_kg', t.poids_kg,
        'volume_m3', t.volume_m3, 'palettes', t.palettes, 'nb_arrets', t.nb_arrets, 'commentaire', t.commentaire,
        'commentaire_transporteur', t.commentaire_transporteur,
        'arrets', (
          select jsonb_agg(jsonb_build_object(
            'id', a.id, 'ordre', a.ordre, 'bl_reference', a.bl_reference, 'client_nom', a.client_nom,
            'adresse', a.adresse, 'code_postal', a.code_postal, 'ville', a.ville, 'poids_kg', a.poids_kg,
            'volume_m3', a.volume_m3, 'palettes', a.palettes, 'metrage', a.metrage,
            'consigne_livraison', a.consigne_livraison, 'dimensionnement', a.dimensionnement,
            'contact_nom', a.contact_nom, 'contact_tel', a.contact_tel, 'date_demandee', a.date_demandee,
            'rdv_date', a.rdv_date, 'rdv_heure_debut', a.rdv_heure_debut, 'rdv_heure_fin', a.rdv_heure_fin,
            'rdv_commentaire', a.rdv_commentaire) order by a.ordre)
          from public.transport_tournee_arrets a where a.tournee_id = t.id)
      ) order by t.date_livraison, t.code)
      from public.transport_tournees t
      where t.transporteur_id = v_tr
        and t.statut in ('validee', 'envoyee', 'acceptee', 'rdv_complets')
        and (t.date_livraison >= current_date - 7 or t.created_at >= now() - interval '14 days')
    ), '[]'::jsonb)
  );
end;
$$;
