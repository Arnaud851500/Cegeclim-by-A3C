---
titre: Dossiers CEE / DRAPO (Financement)
description: Parcours des dossiers d'aides CEE (Prime CEE) — statuts en parallèle des étapes DRAPO, contrôle des pièces, remplacement du suivi Notion
aliases: [parcours CEE, dossiers CEE, DRAPO, aides CEE, Financement CEE, primes C2E]
---
- Brique « aide au financement des travaux (Prime CEE) » : création de dossier, contrôle des pièces, suivi d'avancement, vision clients / dossiers en cours (bloc Financement, droit can_financement, portail /financement)
- Dossiers aujourd'hui suivis dans un CRM Notion ; le dossier du compagnon doit porter autant de caractéristiques que la fiche Notion ; import depuis l'export CSV Notion
- Délégataire DRAPO ; parcours = 16 statuts CEGECLIM (0 à 15) répartis dans 6 étapes DRAPO, plus sorties Devis KO / Prime rejetée
- Distinguer champs saisis à l'ouverture et champs remplis par le contrôle de cohérence des pièces (note de dim., devis, facture, avis d'imposition, commandes/BL/factures CEGECLIM) ; tracer les dates de contrôle de chaque document, recontrôles compris ; activation manuelle de chaque étape avec date d'effet et commentaire
- Socle SQL : cee_etapes, cee_dossiers, cee_dossier_statuts_historique, cee_dossier_pieces, cee_pieces_types, cee_notes_dimensionnement, cee_controles, cee_controle_checklists ; vues v_cee_dashboard_etapes / v_cee_dossiers_liste / v_cee_temps_traversee
- Relecteur de pièces /financement/controle-pieces (routes /api/financement/controle-pieces/* aujourd'hui sur OpenAI, à migrer vers l'API Claude)
- Rattachement automatique dossier CEE ↔ parcours SAGE du pro quand aucun n° devis/commande n'est saisi ; création automatique du dossier au contrôle d'un devis ou d'une note si la clé « nom du client final + nom du pro » n'existe dans aucun dossier non clôturé
- Échéance de paiement exceptionnelle à récupérer dans le corps de la facture CEGECLIM rattachée
- L'adresse de l'avis d'imposition doit figurer à l'identique sur la note de dimensionnement, le devis et la facture (« Chemin de Baliu » vs « Chemin Baliu » = écart) ; un tel écart ne passe pas la validation finale
- Liste des dossiers triable sur chaque colonne, avec les écarts à valider ; écran « Clients Convention CEE » (/financement/clients-cee, clients sage.tiers_complet.convention_cee=OUI)
