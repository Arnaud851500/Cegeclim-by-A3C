-- 16/12/2026 — Portefeuille livraison : commandes en enlèvement dans une autre agence
--
-- Besoin : un logisticien voit dans son portefeuille les commandes des clients de
-- son agence (agence du représentant). Il doit aussi voir les commandes des clients
-- rattachés à d'autres agences dont l'ENLÈVEMENT est prévu dans son agence
-- (ex. CDC185351 : client LAROCHELLE, enlèvement « COMPTOIR AGENCE » à ARTIGUES).
--
-- Source SAGE : activite_entete.expedition = 'COMPTOIR AGENCE' + depot_stockage.
-- Le libellé de dépôt est ramené au code agence des collaborateurs :
--   'ARTIGUES CEGECLIM' → ARTIGUES, 'LA ROCHELLE CEGECLIM' → LAROCHELLE,
--   'DAX CEGECLIM' → MEES (le dépôt de Dax est celui de l'agence MEES),
--   FMS (central) → pas d'agence.
--
-- Colonnes ajoutées en fin de vue (compatibles avec CREATE OR REPLACE) :
--   expedition, depot_entete, agence_enlevement.

create or replace function public.agence_de_depot(p_depot text)
returns text
language sql
immutable
set search_path = public
as $$
  select case
    when p_depot is null or btrim(p_depot) = '' then null
    when upper(btrim(p_depot)) = 'FMS' then null
    else nullif(
      case replace(upper(regexp_replace(btrim(p_depot), '\s+CEGECLIM$', '', 'i')), ' ', '')
        when 'DAX' then 'MEES'
        else replace(upper(regexp_replace(btrim(p_depot), '\s+CEGECLIM$', '', 'i')), ' ', '')
      end, '')
  end
$$;

create or replace view public.v_portefeuille_livraison_lignes as
 WITH base AS (
         SELECT al.id,
            al.type_document,
            al.numero_piece,
            al.numero_tiers_entete,
            al.date_piece,
            al.date_livraison,
            al.reference_article,
            al.reference,
            al.designation_article,
            al.quantite,
            al.montant_ht,
            al.collaborateur,
                CASE
                    WHEN upper(TRIM(BOTH FROM al.type_document)) ~~ '%BON DE COMMANDE%'::text THEN 'CDC'::text
                    WHEN upper(TRIM(BOTH FROM al.type_document)) ~~ '%BON DE LIVRAISON%'::text THEN 'BL'::text
                    WHEN upper(TRIM(BOTH FROM al.type_document)) ~~ '%PREPARATION DE LIVRAISON%'::text THEN 'PL'::text
                    WHEN upper(TRIM(BOTH FROM al.type_document)) ~~ '%PRÉPARATION DE LIVRAISON%'::text THEN 'PL'::text
                    WHEN upper(TRIM(BOTH FROM al.type_document)) ~~ '%BON DE RETOUR%'::text THEN 'BR'::text
                    ELSE TRIM(BOTH FROM upper(al.type_document))
                END AS type_document_code
           FROM activite_lignes al
        ), article_resolved AS (
         SELECT b.id,
            b.type_document,
            b.numero_piece,
            b.numero_tiers_entete,
            b.date_piece,
            b.date_livraison,
            b.reference_article,
            b.reference,
            b.designation_article,
            b.quantite,
            b.montant_ht,
            b.collaborateur,
            b.type_document_code,
            NULLIF(TRIM(BOTH FROM COALESCE(b.reference_article, ''::text)), ''::text) AS reference_article_directe,
            NULLIF(TRIM(BOTH FROM COALESCE(b.reference, ''::text)), ''::text) AS reference_document,
            ra_direct.designation AS matched_designation_directe,
            ra_direct.famille AS matched_famille_directe,
            ra_legacy.reference_article AS matched_reference_article_legacy,
            ra_legacy.designation AS matched_designation_legacy,
            ra_legacy.famille AS matched_famille_legacy
           FROM base b
             LEFT JOIN ref_articles ra_direct ON ra_direct.reference_article = NULLIF(TRIM(BOTH FROM COALESCE(b.reference_article, ''::text)), ''::text)
             LEFT JOIN ref_articles ra_legacy ON ra_legacy.reference_article = NULLIF(TRIM(BOTH FROM COALESCE(b.reference_article, ''::text)), ''::text)
        ), tiers_resolved AS (
         SELECT ar.id,
            ar.type_document,
            ar.numero_piece,
            ar.numero_tiers_entete,
            ar.date_piece,
            ar.date_livraison,
            ar.reference_article,
            ar.reference,
            ar.designation_article,
            ar.quantite,
            ar.montant_ht,
            ar.collaborateur,
            ar.type_document_code,
            ar.reference_article_directe,
            ar.reference_document,
            ar.matched_designation_directe,
            ar.matched_famille_directe,
            ar.matched_reference_article_legacy,
            ar.matched_designation_legacy,
            ar.matched_famille_legacy,
            rt.numero AS rt_numero,
            rt.intitule AS rt_intitule,
            rt.mise_en_sommeil AS rt_mise_en_sommeil,
            rt.representant AS rt_representant,
            rc.agence AS rc_agence,
            rt.numero IS NOT NULL AND tiers_non_affecte(rt.representant) AS tiers_non_affecte
           FROM article_resolved ar
             LEFT JOIN ref_tiers rt ON rt.numero = ar.numero_tiers_entete
             LEFT JOIN ref_collaborateurs rc ON rc.nom = rt.representant
        )
 SELECT tr.id,
    tr.type_document_code AS type_document,
    tr.numero_piece AS numero_document,
    COALESCE(tr.numero_tiers_entete, tr.rt_numero, ''::text) AS numero_tiers,
    COALESCE(tr.rt_intitule, ''::text) AS nom_tiers,
    tr.date_piece AS date_creation_document,
    tr.date_livraison,
        CASE
            WHEN tr.date_livraison IS NULL THEN 'SANS_DATE_LIVRAISON'::text
            WHEN (tr.type_document_code = ANY (ARRAY['CDC'::text, 'PL'::text])) AND tr.date_livraison < '2026-01-01'::date THEN 'AVANT_2026'::text
            ELSE to_char(tr.date_livraison::timestamp with time zone, 'YYYY-MM'::text)
        END AS mois_livraison,
    COALESCE(tr.reference_article_directe, tr.matched_reference_article_legacy, ''::text) AS reference_article,
    COALESCE(tr.reference_document, ''::text) AS reference,
    COALESCE(tr.designation_article, tr.matched_designation_directe, tr.matched_designation_legacy, ''::text) AS designation_article,
    COALESCE(tr.matched_famille_directe, tr.matched_famille_legacy, ''::text) AS famille,
    COALESCE(rf.famille_macro, 'Sans famille macro'::text) AS famille_macro,
    COALESCE(tr.quantite, 0::numeric) AS quantite,
    COALESCE(tr.montant_ht, 0::numeric)::numeric(14,2) AS montant_ht,
    COALESCE(tr.rt_mise_en_sommeil, false) AS client_en_sommeil,
    tr.rt_representant AS code_representant,
        CASE
            WHEN tr.tiers_non_affecte THEN COALESCE(collab_piece_code(tr.collaborateur), NULLIF(btrim(tr.collaborateur), ''::text), 'NON AFFECTE'::text)
            ELSE COALESCE(tr.rt_representant, 'Sans représentant'::text)
        END AS representant,
        CASE
            WHEN tr.tiers_non_affecte THEN COALESCE(collab_piece_agence(tr.collaborateur), 'Sans agence'::text)
            ELSE COALESCE(tr.rc_agence, 'Sans agence'::text)
        END AS agence,
    ae.expedition,
    ae.depot_stockage AS depot_entete,
        CASE
            WHEN upper(btrim(COALESCE(ae.expedition, ''::text))) = 'COMPTOIR AGENCE'::text THEN agence_de_depot(ae.depot_stockage)
            ELSE NULL::text
        END AS agence_enlevement
   FROM tiers_resolved tr
     LEFT JOIN ref_familles rf ON rf.famille = COALESCE(tr.matched_famille_directe, tr.matched_famille_legacy, ''::text)
     LEFT JOIN activite_entete ae ON ae.numero_piece = tr.numero_piece
  WHERE tr.type_document_code = ANY (ARRAY['CDC'::text, 'PL'::text, 'BL'::text, 'BR'::text]);

grant execute on function public.agence_de_depot(text) to authenticated, service_role;
