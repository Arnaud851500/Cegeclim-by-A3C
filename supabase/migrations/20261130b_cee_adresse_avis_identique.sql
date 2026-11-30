-- Financement CEE (30/11/2026, règle fixée par Arnaud)
--
-- L'adresse de l'avis d'imposition doit figurer À L'IDENTIQUE sur la note de
-- dimensionnement, le devis et la facture. Exemple DORME : « 12 Chemin de
-- Baliu » sur l'avis, « 12 Chemin Baliu » ailleurs → écart bloquant.
--
-- Jusqu'ici :
--   * les textes étaient comparés par mots significatifs (cee_tokens ignore les
--     mots de 2 lettres comme « de » et les types de voie), avec inclusion d'un
--     jeu de mots dans l'autre : « Chemin Baliu » passait pour « Chemin de Baliu » ;
--   * l'adresse de l'avis (adresse du bénéficiaire) n'était jamais comparée à
--     celle de la note de dimensionnement (adresse du chantier).
--
-- Désormais :
--   1. entre deux pièces contrôlées, les adresses sont comparées strictement
--      (seules la casse, les accents, la ponctuation et les espaces sont
--      neutralisés) ; la saisie et SAGE restent comparées souplement ;
--   2. nouvel écart « adresse_avis » : adresse (et code postal) de l'avis
--      d'imposition vs note de dimensionnement, devis et facture. Comme tout
--      écart, il bloque les passages 2 → 3 et 7 → 8 tant qu'il n'est pas
--      corrigé (nouveau contrôle de la pièce) ou accepté avec un commentaire.

create or replace function public.cee_adresse_norm(p text)
returns text
language sql
immutable
set search_path to 'public'
as $function$
  select nullif(btrim(regexp_replace(
           translate(lower(coalesce(p, '')), 'àâäáãåéèêëíìîïóòôöõúùûüçñÿ', 'aaaaaaeeeeiiiiooooouuuucny'),
           '[^a-z0-9]+', ' ', 'g')), '');
$function$;

-- Comparaison de deux valeurs d'une caractéristique selon leurs sources
create or replace function public.cee_valeurs_egales_sources(a text, b text, p_type text, p_champ text, p_source_a text, p_source_b text)
returns boolean
language sql
immutable
set search_path to 'public'
as $function$
  select case
    when p_champ in ('beneficiaire_adresse', 'chantier_adresse')
         and p_source_a not in ('saisie', 'sage') and p_source_b not in ('saisie', 'sage')
         and public.cee_adresse_norm(a) is not null and public.cee_adresse_norm(b) is not null
      then public.cee_adresse_norm(a) = public.cee_adresse_norm(b)
    else public.cee_valeurs_egales(a, b, p_type)
  end;
$function$;

-- Adresse de l'avis d'imposition vs note de dimensionnement, devis, facture
-- Retour : { ecart, avant_travaux, apres_travaux, signature, sources: [{source, valeur, ko, releve_le}] }
create or replace function public.cee_adresse_avis(p_dossier uuid)
returns jsonb
language sql
stable
set search_path to 'public'
as $function$
  with v as (
    select source, champ_code, valeur, releve_le
      from public.cee_dossier_valeurs
     where dossier_id = p_dossier
       and source in ('avis_imposition', 'note_dimensionnement', 'devis', 'facture')
       and champ_code in ('beneficiaire_adresse', 'chantier_adresse', 'beneficiaire_code_postal', 'chantier_code_postal')
       and nullif(btrim(valeur), '') is not null
  ), avis as (
    select max(valeur) filter (where champ_code = 'beneficiaire_adresse') adr,
           max(valeur) filter (where champ_code = 'beneficiaire_code_postal') cp,
           max(releve_le) releve_le
      from v where source = 'avis_imposition'
  ), pieces as (
    -- Note de dimensionnement : adresse du logement ; devis / facture : adresse du client, à défaut du chantier
    select source,
           case when source = 'note_dimensionnement'
                then coalesce(max(valeur) filter (where champ_code = 'chantier_adresse'), max(valeur) filter (where champ_code = 'beneficiaire_adresse'))
                else coalesce(max(valeur) filter (where champ_code = 'beneficiaire_adresse'), max(valeur) filter (where champ_code = 'chantier_adresse')) end adr,
           case when source = 'note_dimensionnement'
                then coalesce(max(valeur) filter (where champ_code = 'chantier_code_postal'), max(valeur) filter (where champ_code = 'beneficiaire_code_postal'))
                else coalesce(max(valeur) filter (where champ_code = 'beneficiaire_code_postal'), max(valeur) filter (where champ_code = 'chantier_code_postal')) end cp,
           max(releve_le) releve_le
      from v where source <> 'avis_imposition'
     group by source
  ), cmp as (
    select p.source, p.adr, p.cp, p.releve_le,
           (public.cee_adresse_norm(p.adr) is distinct from public.cee_adresse_norm(a.adr) and p.adr is not null)
           or (p.cp is not null and a.cp is not null and regexp_replace(p.cp, '\D', '', 'g') <> regexp_replace(a.cp, '\D', '', 'g')) ko
      from pieces p cross join avis a
     where a.adr is not null and p.adr is not null
  ), src as (
    select 'avis_imposition' source, concat_ws(' · ', a.adr, a.cp) valeur, false ko, a.releve_le from avis a where a.adr is not null
    union all
    select source, concat_ws(' · ', adr, cp), ko, releve_le from cmp
  )
  select jsonb_build_object(
    'ecart', coalesce(bool_or(ko), false) and count(*) > 1,
    'avant_travaux', coalesce(bool_or(ko) filter (where source in ('note_dimensionnement', 'devis')), false),
    'apres_travaux', coalesce(bool_or(ko) filter (where source = 'facture'), false),
    'signature', md5(coalesce(string_agg(source || '=' || valeur, '|' order by source), '')),
    'sources', coalesce(jsonb_agg(jsonb_build_object('source', source, 'valeur', valeur, 'ko', ko, 'releve_le', releve_le, 'controle_id', null) order by
                 case source when 'avis_imposition' then 0 when 'note_dimensionnement' then 1 when 'devis' then 2 else 3 end), '[]'))
  from src;
$function$;

create or replace function public.cee_get_coherence(p_dossier uuid)
returns jsonb
language plpgsql
stable
set search_path to 'public'
as $function$
declare
  d record; c record; v_sources jsonb; v_ecart boolean; v_sig text; v_acc record;
  v_ecarts jsonb := '[]'; v_regles jsonb := '[]'; v_controles jsonb; v_premium boolean;
  r record; v_adr jsonb;
begin
  if not public.peut_acceder_financement() then raise exception 'Accès non autorisé'; end if;
  select * into d from public.cee_dossiers where id = p_dossier;
  if not found then raise exception 'Dossier introuvable'; end if;

  -- Écarts entre sources
  for c in
    select ch.code, ch.libelle, ch.groupe, ch.type, ch.ordre
    from public.cee_champs ch
    where exists (select 1 from public.cee_dossier_valeurs v where v.dossier_id = p_dossier and v.champ_code = ch.code)
    order by ch.ordre
  loop
    select jsonb_agg(jsonb_build_object('source', v.source, 'valeur', v.valeur, 'releve_le', v.releve_le, 'controle_id', v.controle_id) order by v.source),
           md5(string_agg(v.source || '=' || coalesce(v.valeur, ''), '|' order by v.source))
      into v_sources, v_sig
    from public.cee_dossier_valeurs v where v.dossier_id = p_dossier and v.champ_code = c.code;

    select exists (
      select 1 from public.cee_dossier_valeurs a join public.cee_dossier_valeurs b
        on b.dossier_id = a.dossier_id and b.champ_code = a.champ_code and b.source > a.source
      where a.dossier_id = p_dossier and a.champ_code = c.code
        and not public.cee_valeurs_egales_sources(a.valeur, b.valeur, c.type, c.code, a.source, b.source)
    ) into v_ecart;

    if v_ecart then
      select * into v_acc from public.cee_ecarts_acceptes where dossier_id = p_dossier and champ_code = c.code;
      v_ecarts := v_ecarts || jsonb_build_object(
        'champ', c.code, 'libelle', c.libelle, 'groupe', c.groupe, 'sources', v_sources, 'signature', v_sig,
        'accepte', coalesce(v_acc.signature = v_sig, false),
        'accepte_commentaire', case when v_acc.signature = v_sig then v_acc.commentaire end,
        'accepte_par', case when v_acc.signature = v_sig then v_acc.accepte_par end,
        'accepte_le', case when v_acc.signature = v_sig then v_acc.accepte_le end,
        'avant_travaux', exists (select 1 from public.cee_dossier_valeurs v where v.dossier_id = p_dossier and v.champ_code = c.code
                                   and v.source in ('avis_imposition', 'note_dimensionnement', 'devis', 'cadre_contribution', 'saisie')),
        'apres_travaux', exists (select 1 from public.cee_dossier_valeurs v where v.dossier_id = p_dossier and v.champ_code = c.code
                                   and v.source in ('facture'))
      );
    end if;
  end loop;

  -- Adresse de l'avis d'imposition identique sur ND, devis et facture (30/11/2026)
  v_adr := public.cee_adresse_avis(p_dossier);
  if coalesce((v_adr ->> 'ecart')::boolean, false) then
    select * into v_acc from public.cee_ecarts_acceptes where dossier_id = p_dossier and champ_code = 'adresse_avis';
    v_ecarts := v_ecarts || jsonb_build_object(
      'champ', 'adresse_avis',
      'libelle', 'Adresse de l''avis d''imposition identique sur la note de dimensionnement, le devis et la facture',
      'groupe', 'Acteurs et contacts',
      'sources', v_adr -> 'sources', 'signature', v_adr ->> 'signature',
      'accepte', coalesce(v_acc.signature = v_adr ->> 'signature', false),
      'accepte_commentaire', case when v_acc.signature = v_adr ->> 'signature' then v_acc.commentaire end,
      'accepte_par', case when v_acc.signature = v_adr ->> 'signature' then v_acc.accepte_par end,
      'accepte_le', case when v_acc.signature = v_adr ->> 'signature' then v_acc.accepte_le end,
      'avant_travaux', coalesce((v_adr ->> 'avant_travaux')::boolean, false),
      'apres_travaux', coalesce((v_adr ->> 'apres_travaux')::boolean, false)
    );
  end if;

  v_premium := coalesce(d.offre_aides ilike '%premium%', false) or coalesce(d.mention_cee_sage, false);

  for r in
    select * from (values
      ('nd_avant_devis', 'Date d''édition de la ND antérieure ou égale à la signature du devis', 's03',
        case when d.date_edition_nd is null or d.date_signature_devis is null then 'na'
             when d.date_edition_nd <= d.date_signature_devis then 'ok' else 'ko' end,
        format('ND du %s · devis signé le %s', to_char(d.date_edition_nd, 'DD/MM/YYYY'), to_char(d.date_signature_devis, 'DD/MM/YYYY'))),
      ('signature_14j_cc', 'Devis signé au plus tard 14 jours après la date du cadre de contribution', 's03',
        case when d.date_cadre_contribution is null or d.date_signature_devis is null then 'na'
             when d.date_signature_devis <= d.date_cadre_contribution + 14 then 'ok' else 'ko' end,
        format('CC du %s · devis signé le %s', to_char(d.date_cadre_contribution, 'DD/MM/YYYY'), to_char(d.date_signature_devis, 'DD/MM/YYYY'))),
      ('visite_avant_devis', 'Visite préalable antérieure ou égale à l''édition du devis', 's03',
        case when d.date_visite_prealable is null or d.date_devis is null then 'na'
             when d.date_visite_prealable <= d.date_devis then 'ok' else 'ko' end,
        format('Visite le %s · devis édité le %s', to_char(d.date_visite_prealable, 'DD/MM/YYYY'), to_char(d.date_devis, 'DD/MM/YYYY'))),
      ('travaux_14j_signature', 'Date des travaux au moins 14 jours après la signature du devis', 's08',
        case when d.date_fin_travaux is null or d.date_signature_devis is null then 'na'
             when d.date_fin_travaux >= d.date_signature_devis + 14 then 'ok' else 'ko' end,
        format('Devis signé le %s · travaux le %s', to_char(d.date_signature_devis, 'DD/MM/YYYY'), to_char(d.date_fin_travaux, 'DD/MM/YYYY'))),
      ('facture_apres_travaux', 'Facture travaux postérieure ou égale aux travaux', 's08',
        case when d.date_fin_travaux is null or d.date_facture_travaux is null then 'na'
             when d.date_facture_travaux >= d.date_fin_travaux then 'ok' else 'ko' end,
        format('Travaux le %s · facture le %s', to_char(d.date_fin_travaux, 'DD/MM/YYYY'), to_char(d.date_facture_travaux, 'DD/MM/YYYY'))),
      ('bl_apres_validation', 'BL CEGECLIM émis après la validation avant travaux (statut 6)', null,
        case when d.date_livraison_cegeclim is null then 'na'
             when d.date_validation_avant_travaux is null then 'ko'
             when d.date_livraison_cegeclim >= d.date_validation_avant_travaux then 'ok' else 'ko' end,
        format('Validation avant travaux : %s · livraison : %s', coalesce(to_char(d.date_validation_avant_travaux, 'DD/MM/YYYY'), 'non reçue'), to_char(d.date_livraison_cegeclim, 'DD/MM/YYYY'))),
      ('depot_14j_livraison', 'Dépôt après travaux sous 14 jours après la livraison CEGECLIM', null,
        case when d.date_livraison_cegeclim is null then 'na'
             when d.date_cloture_prime is null then case when current_date > d.date_livraison_cegeclim + 14 then 'ko' else 'na' end
             when d.date_cloture_prime <= d.date_livraison_cegeclim + 14 then 'ok' else 'ko' end,
        case when d.date_livraison_cegeclim is not null then format('Livraison le %s · dépôt après travaux : %s', to_char(d.date_livraison_cegeclim, 'DD/MM/YYYY'), coalesce(to_char(d.date_cloture_prime, 'DD/MM/YYYY'), 'pas encore')) end),
      ('cofrac_avant_echeance', 'Validation COFRAC avant l''échéance de la facture CEGECLIM', null,
        case when d.date_echeance_facture is null then 'na'
             when d.date_validation_cofrac is null then case when current_date > d.date_echeance_facture then 'ko' else 'na' end
             when d.date_validation_cofrac <= d.date_echeance_facture then 'ok' else 'ko' end,
        case when d.date_echeance_facture is not null then format('Échéance %s · COFRAC : %s', to_char(d.date_echeance_facture, 'DD/MM/YYYY'), coalesce(to_char(d.date_validation_cofrac, 'DD/MM/YYYY'), 'pas encore')) end),
      ('premium_versement_apres_cofrac', 'Offre premium : prime versée seulement après validation COFRAC (statut 14)', null,
        case when not v_premium or d.date_versement_prime is null then 'na'
             when d.date_validation_cofrac is not null and d.date_versement_prime >= d.date_validation_cofrac then 'ok' else 'ko' end,
        format('COFRAC : %s · versement : %s', coalesce(to_char(d.date_validation_cofrac, 'DD/MM/YYYY'), 'non validé'), to_char(d.date_versement_prime, 'DD/MM/YYYY')))
    ) t(code, libelle, bloque_vers, statut, detail)
  loop
    v_regles := v_regles || jsonb_build_object('code', r.code, 'libelle', r.libelle, 'bloque_vers', r.bloque_vers, 'statut', r.statut,
      'detail', case when r.statut = 'na' and (r.detail is null or r.code not in ('depot_14j_livraison', 'cofrac_avant_echeance')) then 'Dates à renseigner' else r.detail end);
  end loop;

  select coalesce(jsonb_object_agg(type_piece, jsonb_build_object('id', id, 'passage', passage, 'verdict', verdict, 'controle_le', controle_le, 'controle_par', controle_par)), '{}')
    into v_controles
  from (
    select distinct on (type_piece) * from public.cee_controles where dossier_id = p_dossier order by type_piece, controle_le desc
  ) x;

  return jsonb_build_object('ecarts', v_ecarts, 'regles', v_regles, 'controles', v_controles, 'premium', v_premium);
end $function$;

-- Acceptation : la signature de l'écart « adresse_avis » porte sur les adresses comparées
create or replace function public.cee_accepter_ecart(p_dossier uuid, p_champ text, p_commentaire text)
returns jsonb
language plpgsql
set search_path to 'public'
as $function$
declare v_sig text;
begin
  if not public.peut_acceder_financement() then raise exception 'Accès non autorisé'; end if;
  if coalesce(btrim(p_commentaire), '') = '' then raise exception 'Un commentaire est obligatoire pour accepter un écart.'; end if;
  if p_champ = 'adresse_avis' then
    v_sig := public.cee_adresse_avis(p_dossier) ->> 'signature';
  else
    select md5(string_agg(source || '=' || coalesce(valeur, ''), '|' order by source)) into v_sig
    from public.cee_dossier_valeurs where dossier_id = p_dossier and champ_code = p_champ;
  end if;
  if v_sig is null then raise exception 'Aucune valeur à comparer pour ce champ.'; end if;
  insert into public.cee_ecarts_acceptes (dossier_id, champ_code, signature, commentaire, accepte_le, accepte_par)
  values (p_dossier, p_champ, v_sig, btrim(p_commentaire), now(), coalesce(auth.jwt() ->> 'email', current_user))
  on conflict (dossier_id, champ_code) do update
    set signature = excluded.signature, commentaire = excluded.commentaire, accepte_le = now(), accepte_par = excluded.accepte_par;
  return jsonb_build_object('ok', true);
end $function$;
