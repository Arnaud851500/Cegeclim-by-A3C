-- Contrôle de cohérence clients SAGE ↔ BLG : contacts par rôle.
--
-- Ajoute à blg.controle_tiers_sage_blg (colonnes ajoutées en fin de vue, les
-- colonnes existantes sont inchangées) :
--   * Contacts CERFA
--       SAGE : contacts du service « CERFA » (ct_nservice_code = 8)
--       BLG  : liens contact dont la fonction est « cerfa » / « Contact CERFA »
--   * Contacts de facturation
--       SAGE : pas de notion de contact de facturation. Candidats = contacts des
--              services FACTURE EMAIL (6), ADMINISTRATIF COMPTABLE (2) et CERFA (8),
--              suffixés du service.
--       BLG  : « Contacts de facturation » de la gestion (division) —
--              partner_company_legal_entity_invoicee_contact.
--   * Télécommunication / commande
--       SAGE : onglet Télécommunication de la fiche tiers (e-mail, téléphone,
--              télécopie, site).
--       BLG  : liens contact dont la fonction contient « commande » (contact qui
--              doit porter l'info commande).
-- Chaque contact est rendu « Nom · e-mail · téléphone » (text[]) ; la
-- comparaison (nom équivalent ou e-mail commun) est faite côté écran.

CREATE OR REPLACE VIEW blg.controle_tiers_sage_blg AS
 WITH sage_representant AS (
         SELECT rt_1.numero,
            rc.nom_prenom AS representant_resolu,
            rc.prenom AS representant_prenom
           FROM (ref_tiers rt_1
             LEFT JOIN ref_collaborateurs rc ON ((upper(TRIM(BOTH FROM rc.nom)) = upper(TRIM(BOTH FROM rt_1.representant)))))
        ), sage_contacts AS (
         SELECT c.ct_ctnum AS numero,
            count(*) AS nb,
            array_agg(TRIM(BOTH FROM regexp_replace(concat_ws(' '::text, c.ct_ctnom, c.ct_ctprenom), '\s+'::text, ' '::text, 'g'::text)) ORDER BY c.ct_ctnom, c.ct_ctprenom) AS liste
           FROM sage.contact c
          GROUP BY c.ct_ctnum
        ), blg_contacts AS (
         SELECT link.company_fk,
            array_agg(TRIM(BOTH FROM regexp_replace(concat_ws(' '::text, c.first_name, c.last_name), '\s+'::text, ' '::text, 'g'::text)) ORDER BY (c.first_name IS NOT NULL) DESC, link.preferred DESC NULLS LAST, c.id) AS liste
           FROM (blg.partner_company_contact_link link
             JOIN blg.partner_base_partner c ON ((c.id = link.contact_fk)))
          GROUP BY link.company_fk
        ), sage_adresses AS (
         SELECT a.ct_num AS numero,
            count(*) AS nb,
            (array_agg(a.li_no ORDER BY a.li_no) FILTER (WHERE (a.li_principal = ANY (ARRAY['1'::text, 'true'::text, 't'::text]))))[1] AS principale_no,
            (array_agg(concat_ws(' · '::text, ('n°'::text || a.li_no), NULLIF(a.li_intitule, ''::text), TRIM(BOTH FROM concat_ws(' '::text, a.li_adresse, a.li_complement, a.li_codepostal, a.li_ville))) ORDER BY a.li_no) FILTER (WHERE (a.li_principal = ANY (ARRAY['1'::text, 'true'::text, 't'::text]))))[1] AS principale
           FROM sage.adresse_livraison a
          GROUP BY a.ct_num
        ), blg_adresses AS (
         SELECT x.company_fk,
            count(*) AS nb,
            (array_agg(x.no ORDER BY x.id) FILTER (WHERE x.est_principale))[1] AS principale_no,
            (array_agg(x.libelle ORDER BY x.id) FILTER (WHERE x.est_principale))[1] AS principale
           FROM ( SELECT DISTINCT ON (clem.company_fk, d.id) clem.company_fk,
                    d.id,
                    "substring"(d.reference, '-([^-]+)-liv$'::text) AS no,
                    (((d.custom_fields)::jsonb ->> 'mainDelivery'::text) = 'oui'::text) AS est_principale,
                    concat_ws(' · '::text, ('n°'::text || "substring"(d.reference, '-([^-]+)-liv$'::text)), NULLIF(d.company_name, ''::text), (d.address ->> 'formatted'::text)) AS libelle
                   FROM ((blg.partner_company_legal_entity_delivery dp
                     JOIN blg.partner_company_legal_entity_management clem ON ((clem.id = dp.company_legal_entity_management_fk)))
                     JOIN blg.partner_base_partner d ON ((d.id = dp.delivery_fk)))) x
          GROUP BY x.company_fk
        ), sage_contacts_roles AS (
         SELECT c.ct_ctnum AS numero,
            array_agg(concat_ws(' · '::text,
                COALESCE(NULLIF(TRIM(BOTH FROM regexp_replace(concat_ws(' '::text, c.ct_ctnom, c.ct_ctprenom), '\s+'::text, ' '::text, 'g'::text)), ''::text), '(sans nom)'::text),
                NULLIF(TRIM(BOTH FROM c.ct_ctemail), ''::text),
                NULLIF(TRIM(BOTH FROM c.ct_cttelephone), ''::text),
                NULLIF(TRIM(BOTH FROM c.ct_cttelportable), ''::text))
              ORDER BY c.ct_ctnom, c.ct_ctprenom) FILTER (WHERE (c.ct_nservice_code = '8'::text)) AS cerfa,
            array_agg(concat_ws(' · '::text,
                COALESCE(NULLIF(TRIM(BOTH FROM regexp_replace(concat_ws(' '::text, c.ct_ctnom, c.ct_ctprenom), '\s+'::text, ' '::text, 'g'::text)), ''::text), '(sans nom)'::text) || ' (' || c.ct_nservice || ')',
                NULLIF(TRIM(BOTH FROM c.ct_ctemail), ''::text),
                NULLIF(TRIM(BOTH FROM c.ct_cttelephone), ''::text),
                NULLIF(TRIM(BOTH FROM c.ct_cttelportable), ''::text))
              ORDER BY CASE c.ct_nservice_code WHEN '6'::text THEN 1 WHEN '2'::text THEN 2 ELSE 3 END, c.ct_ctnom, c.ct_ctprenom)
              FILTER (WHERE (c.ct_nservice_code = ANY (ARRAY['6'::text, '2'::text, '8'::text]))) AS facturation
           FROM sage.contact c
          GROUP BY c.ct_ctnum
        ), blg_contacts_detail AS (
         SELECT c.id,
            concat_ws(' · '::text,
                COALESCE(NULLIF(TRIM(BOTH FROM regexp_replace(concat_ws(' '::text, c.first_name, c.last_name), '\s+'::text, ' '::text, 'g'::text)), ''::text), '(sans nom)'::text),
                ( SELECT string_agg((m.value ->> 'value'::text), ', '::text)
                   FROM jsonb_array_elements((NULLIF(c.mail, ''::text))::jsonb) m(value)),
                ( SELECT string_agg((p.value ->> 'value'::text), ', '::text)
                   FROM jsonb_array_elements((NULLIF(c.phone, ''::text))::jsonb) p(value))) AS libelle,
            (c.job_title ~* '\|(cerfa|contact-cerfa)\|'::text) AS est_cerfa,
            (c.job_title ~* 'command'::text) AS est_commande
           FROM blg.partner_base_partner c
          WHERE (c.type = 'contact'::text)
        ), blg_contacts_roles AS (
         SELECT link.company_fk,
            array_agg(d.libelle ORDER BY d.id) FILTER (WHERE d.est_cerfa) AS cerfa,
            array_agg(d.libelle ORDER BY d.id) FILTER (WHERE d.est_commande) AS commande
           FROM (blg.partner_company_contact_link link
             JOIN blg_contacts_detail d ON ((d.id = link.contact_fk)))
          GROUP BY link.company_fk
        ), blg_contacts_facturation AS (
         SELECT x.company_fk,
            array_agg(x.libelle ORDER BY x.id) AS liste
           FROM ( SELECT DISTINCT m.company_fk,
                    d.id,
                    d.libelle
                   FROM ((blg.partner_company_legal_entity_invoicee_contact i
                     JOIN blg.partner_company_legal_entity_management m ON ((m.id = i.company_legal_entity_management_fk)))
                     JOIN blg_contacts_detail d ON ((d.id = i.contact_fk)))) x
          GROUP BY x.company_fk
        )
 SELECT rt.numero AS numero_tiers,
    rt.blg_id_tiers,
    b.partner_id AS blg_partner_id,
        CASE
            WHEN (b.partner_id IS NULL) THEN 'manquant_blg'::text
            ELSE 'apparie'::text
        END AS statut_appariement,
    rt.intitule AS sage_intitule,
    b.intitule_tiers AS blg_intitule,
    rt.siret AS sage_siret,
    b.siret AS blg_siret,
    rt.code_naf AS sage_code_naf,
    b.naf_code AS blg_code_naf,
    rt.code_postal AS sage_code_postal,
    b.code_postal AS blg_code_postal,
    rt.ville AS sage_ville,
    b.ville AS blg_ville,
    sr.representant_resolu AS sage_representant,
    b.commercial AS blg_commercial,
    rt.encours_autorise AS sage_encours,
    b.limite_encours AS blg_encours,
    rt.assurance_credit AS sage_assurance_credit,
    b.montant_assurance_credit AS blg_assurance_credit,
    rt.famille AS sage_famille,
    b.famille AS blg_famille,
    rt.frais_facturation AS sage_frais_facturation,
    b.frais_facturation AS blg_frais_facturation,
    rt.routage_promo AS sage_routage_promo,
    b.routage_promo AS blg_routage_promo,
    rt.facture_email AS sage_facture_email,
    b.facture_electronique AS blg_facture_electronique,
    rt.releve_facture AS sage_releve_facture,
    b.releve_facture AS blg_releve_facture,
    rt.type_facture AS sage_type_facture,
    b.type_facture AS blg_type_facture,
    rt.capacite_expiration AS sage_capacite_expiration,
    b.capacite_expiration AS blg_capacite_expiration,
    array_remove(ARRAY[
        CASE
            WHEN ((b.partner_id IS NOT NULL) AND (rt.intitule IS DISTINCT FROM b.intitule_tiers)) THEN 'intitule'::text
            ELSE NULL::text
        END,
        CASE
            WHEN ((b.partner_id IS NOT NULL) AND (NULLIF(rt.siret, ''::text) IS NOT NULL) AND (NULLIF(b.siret, ''::text) IS NOT NULL) AND (rt.siret IS DISTINCT FROM b.siret)) THEN 'siret'::text
            ELSE NULL::text
        END,
        CASE
            WHEN ((b.partner_id IS NOT NULL) AND (NULLIF(rt.code_naf, ''::text) IS NOT NULL) AND (NULLIF(b.naf_code, ''::text) IS NOT NULL) AND (rt.code_naf IS DISTINCT FROM b.naf_code)) THEN 'code_naf'::text
            ELSE NULL::text
        END,
        CASE
            WHEN ((b.partner_id IS NOT NULL) AND (NULLIF(rt.code_postal, ''::text) IS NOT NULL) AND (NULLIF(b.code_postal, ''::text) IS NOT NULL) AND (rt.code_postal IS DISTINCT FROM b.code_postal)) THEN 'code_postal'::text
            ELSE NULL::text
        END,
        CASE
            WHEN ((b.partner_id IS NOT NULL) AND (NULLIF(rt.ville, ''::text) IS NOT NULL) AND (NULLIF(b.ville, ''::text) IS NOT NULL) AND (upper(rt.ville) IS DISTINCT FROM upper(b.ville))) THEN 'ville'::text
            ELSE NULL::text
        END,
        CASE
            WHEN ((b.partner_id IS NOT NULL) AND (sr.representant_prenom IS NOT NULL) AND (b.commercial IS NOT NULL) AND (b.commercial !~~* (('%'::text || sr.representant_prenom) || '%'::text))) THEN 'representant'::text
            ELSE NULL::text
        END,
        CASE
            WHEN ((b.partner_id IS NOT NULL) AND ((rt.encours_autorise)::double precision IS DISTINCT FROM b.limite_encours)) THEN 'encours'::text
            ELSE NULL::text
        END,
        CASE
            WHEN ((b.partner_id IS NOT NULL) AND ((rt.assurance_credit)::double precision IS DISTINCT FROM b.montant_assurance_credit)) THEN 'assurance_credit'::text
            ELSE NULL::text
        END,
        CASE
            WHEN ((b.partner_id IS NOT NULL) AND (NULLIF(rt.famille, ''::text) IS NOT NULL) AND (NULLIF(b.famille, ''::text) IS NOT NULL) AND (upper(rt.famille) IS DISTINCT FROM upper(b.famille))) THEN 'famille'::text
            ELSE NULL::text
        END,
        CASE
            WHEN ((b.partner_id IS NOT NULL) AND (NULLIF(rt.frais_facturation, ''::text) IS NOT NULL) AND (NULLIF(b.frais_facturation, ''::text) IS NOT NULL) AND (upper(rt.frais_facturation) IS DISTINCT FROM upper(b.frais_facturation))) THEN 'frais_facturation'::text
            ELSE NULL::text
        END,
        CASE
            WHEN ((b.partner_id IS NOT NULL) AND (NULLIF(rt.releve_facture, ''::text) IS NOT NULL) AND (NULLIF(b.releve_facture, ''::text) IS NOT NULL) AND (upper(rt.releve_facture) IS DISTINCT FROM upper(b.releve_facture))) THEN 'releve_facture'::text
            ELSE NULL::text
        END,
        CASE
            WHEN ((b.partner_id IS NOT NULL) AND (NULLIF(rt.type_facture, ''::text) IS NOT NULL) AND (NULLIF(b.type_facture, ''::text) IS NOT NULL) AND (upper(rt.type_facture) IS DISTINCT FROM upper(b.type_facture))) THEN 'type_facture'::text
            ELSE NULL::text
        END,
        CASE
            WHEN ((b.partner_id IS NOT NULL) AND (rt.capacite_expiration IS DISTINCT FROM b.capacite_expiration)) THEN 'capacite_expiration'::text
            ELSE NULL::text
        END,
        CASE
            WHEN ((b.partner_id IS NOT NULL) AND (NULLIF(rt.routage_promo, ''::text) IS NOT NULL) AND (NULLIF(b.routage_promo, ''::text) IS NOT NULL) AND (upper(rt.routage_promo) IS DISTINCT FROM upper(b.routage_promo))) THEN 'routage_promo'::text
            ELSE NULL::text
        END,
        CASE
            WHEN ((b.partner_id IS NOT NULL) AND (NULLIF(rt.facture_email, ''::text) IS NOT NULL) AND (NULLIF(b.facture_electronique, ''::text) IS NOT NULL) AND (upper(rt.facture_email) IS DISTINCT FROM upper(b.facture_electronique))) THEN 'facture_email'::text
            ELSE NULL::text
        END,
        CASE
            WHEN ((b.partner_id IS NOT NULL) AND (NULLIF(rt.banque_nom, ''::text) IS NOT NULL) AND (NULLIF(b.banque, ''::text) IS NOT NULL) AND (upper(rt.banque_nom) IS DISTINCT FROM upper(b.banque))) THEN 'banque_nom'::text
            ELSE NULL::text
        END,
        CASE
            WHEN ((b.partner_id IS NOT NULL) AND (NULLIF(rt.banque_bban, ''::text) IS NOT NULL) AND (NULLIF(b.iban, ''::text) IS NOT NULL) AND (rt.banque_bban IS DISTINCT FROM "right"(b.iban, 23))) THEN 'banque_bban'::text
            ELSE NULL::text
        END,
        CASE
            WHEN ((b.partner_id IS NOT NULL) AND (NULLIF(rt.attestation_capacite, ''::text) IS NOT NULL) AND (NULLIF(b.attestation_capacite, ''::text) IS NOT NULL) AND (TRIM(BOTH FROM rt.attestation_capacite) IS DISTINCT FROM TRIM(BOTH FROM b.attestation_capacite))) THEN 'attestation_capacite'::text
            ELSE NULL::text
        END,
        CASE
            WHEN ((b.partner_id IS NOT NULL) AND (normaliser_telephone_fr(rt.telephone) IS NOT NULL) AND (normaliser_telephone_fr(extraire_premier_telephone_blg(b.telephone)) IS NOT NULL) AND (normaliser_telephone_fr(rt.telephone) IS DISTINCT FROM normaliser_telephone_fr(extraire_premier_telephone_blg(b.telephone)))) THEN 'telephone'::text
            ELSE NULL::text
        END,
        CASE
            WHEN ((b.partner_id IS NOT NULL) AND (NULLIF(rt.numero_identifiant, ''::text) IS NOT NULL) AND (NULLIF(b.tva_intra, ''::text) IS NOT NULL) AND (upper(TRIM(BOTH FROM rt.numero_identifiant)) IS DISTINCT FROM upper(TRIM(BOTH FROM b.tva_intra)))) THEN 'numero_identifiant'::text
            ELSE NULL::text
        END], NULL::text) AS champs_en_ecart,
    rt.mise_en_sommeil AS sage_mise_en_sommeil,
    b.est_entite_interne_cegeclim AS blg_est_entite_interne,
    b.est_adresse_livraison AS blg_est_adresse_livraison,
    rt.updated_at AS sage_updated_at,
    b.last_update AS blg_last_update,
    rt.qualite AS sage_qualite,
    b.tags AS blg_tags,
    rt.contact AS sage_contact,
    b.contacts_resume AS blg_contacts_resume,
    b.contact_principal AS blg_contact_principal,
    b.nb_contacts AS blg_nb_contacts,
    rt.agence_rattachement AS sage_agence_rattachement,
    b.iban AS blg_iban,
    b.banque AS blg_banque,
    rt.abrege AS sage_abrege,
    b.nom_court AS blg_nom_court,
    rt.banque_nom AS sage_banque,
    rt.banque_bban AS sage_banque_bban,
    rt.categorie_af_gaf AS sage_categorie_af_gaf,
    rt.attestation_capacite AS sage_attestation_capacite,
    b.attestation_capacite AS blg_attestation_capacite,
    b.division AS blg_division,
    rt.telephone AS sage_telephone,
    extraire_premier_telephone_blg(b.telephone) AS blg_telephone,
    rt.numero_identifiant AS sage_numero_identifiant,
    b.tva_intra AS blg_tva_intra,
    concat_ws(' '::text, rt.adresse, rt.complement_adresse) AS sage_adresse,
    b.adresse_complete AS blg_adresse,
    bp.crm_id AS blg_crm_id,
    (COALESCE(sc.nb, (0)::bigint))::integer AS sage_nb_contacts,
    sc.liste AS sage_contacts_liste,
    bc.liste AS blg_contacts_liste,
    (COALESCE(sa.nb, (0)::bigint))::integer AS sage_nb_adresses_livraison,
    (COALESCE(ba.nb, (0)::bigint))::integer AS blg_nb_adresses_livraison,
    sa.principale_no AS sage_livraison_principale_no,
    ba.principale_no AS blg_livraison_principale_no,
    sa.principale AS sage_adresse_livraison_principale,
    ba.principale AS blg_adresse_livraison_principale,
    -- Nouvelles colonnes : contacts par rôle
    scr.cerfa AS sage_contacts_cerfa,
    bcr.cerfa AS blg_contacts_cerfa,
    scr.facturation AS sage_contacts_facturation,
    bcf.liste AS blg_contacts_facturation,
    NULLIF(concat_ws(' · '::text,
        NULLIF(TRIM(BOTH FROM rt.email), ''::text),
        'Tél. '::text || NULLIF(TRIM(BOTH FROM rt.telephone), ''::text),
        'Fax '::text || NULLIF(TRIM(BOTH FROM rt.telecopie), ''::text),
        NULLIF(TRIM(BOTH FROM rt.site), ''::text)), ''::text) AS sage_telecommunication,
    NULLIF(TRIM(BOTH FROM rt.email), ''::text) AS sage_email,
    bcr.commande AS blg_contacts_commande
   FROM ((((((((((ref_tiers rt
     LEFT JOIN sage_representant sr ON ((sr.numero = rt.numero)))
     LEFT JOIN blg.ref_tiers_blg b ON (((b.partner_id = (NULLIF(rt.blg_id_tiers, ''::text))::integer) OR ((NULLIF(rt.blg_id_tiers, ''::text) IS NULL) AND (b.numero_tiers = rt.numero)))))
     LEFT JOIN blg.partner_base_partner bp ON ((bp.id = b.partner_id)))
     LEFT JOIN sage_contacts sc ON ((sc.numero = rt.numero)))
     LEFT JOIN blg_contacts bc ON ((bc.company_fk = b.partner_id)))
     LEFT JOIN sage_adresses sa ON ((sa.numero = rt.numero)))
     LEFT JOIN blg_adresses ba ON ((ba.company_fk = b.partner_id)))
     LEFT JOIN sage_contacts_roles scr ON ((scr.numero = rt.numero)))
     LEFT JOIN blg_contacts_roles bcr ON ((bcr.company_fk = b.partner_id)))
     LEFT JOIN blg_contacts_facturation bcf ON ((bcf.company_fk = b.partner_id)));
