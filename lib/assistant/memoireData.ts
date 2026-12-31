// Fichier généré par scripts/build-assistant-memoire.mjs — ne pas modifier à la main.
// Source : assistant/memoire/*.md (45 fiches).

export type FicheMemoire = { slug: string; titre: string; description: string; aliases: string[]; contenu: string }

export const MEMOIRE_EMPREINTE = "3c81ebaf1c569c36"

export const MEMOIRE_FICHES: FicheMemoire[] = [
  {
    "slug": "allocation-airh2o",
    "titre": "Allocation AirH2O 600 / 800",
    "description": "Écran « Allocation AirH2O 600 / 800 » (/stock/allocation-airh2o) — règles d'accès et de calcul fixées par Arnaud",
    "aliases": [
      "Allocation AirH2O",
      "allocation R/O",
      "/stock/allocation-airh2o"
    ],
    "contenu": "- Règle d'accès (26/10/2026) : les 4 utilisateurs de la liste nominative can_allocation_ro modifient les colonnes Allocation ; les utilisateurs can_dashboard ouvrent uniquement la vue de l'agence qui leur est rattachée (tous les collaborateurs de l'agence), en lecture\n- Vision figée au 26/10/2026 : A attribuer = Dispo + Arrivage 2026 + BL et PL créés depuis le 26/10 ; contrôle par agence : BL/PL depuis 26/10 + CDC Liv 2026 ≤ Allocation 2026\n- Les CDC à livrer en 2027 sont livrables au plus tôt le 31/03/2027 : le stock et les CDF de 2026 sont répartis en allocations 2026 (on peut quand même décider de garder du stock sur certaines références)\n- Partie AirH2O 800 masquée pour tous sauf les 4 personnes qui saisissent les allocations ; les autres collaborateurs ont l'info dans les équivalences R/O\n- 30/11/2026 : l'écran doit se mettre à jour au même rythme que les imports d'activité SAGE (8h, 10h, 12h, 16h, 18h…), pas une fois par jour\n- 20/12/2026 : vue « Allocation T1 2027 » (bascule dans le tableau) — arrivages janv./févr./mars, CDC à livrer en janv./févr./mars par agence, allocation par agence de la part des nouvelles CDF (table stock_alloc_ro_periode, période 2027-T1) ; A attribuer T1 = reste 2026 non attribué + arrivages janv.–mars ; contrôle : CDC janv.+févr.+mars ≤ allocation T1"
  },
  {
    "slug": "analyse-ventes",
    "titre": "Analyse des ventes & devis",
    "description": "Écran « Analyse des ventes & devis » (/analyse-ventes, Mon activité), issu du Requêteur — choix d'Arnaud (familles, clients, marge, sources)",
    "aliases": [
      "Analyse des ventes & devis",
      "/analyse-ventes",
      "requêteur commercial",
      "analyse ventes"
    ],
    "contenu": "- Écran de requêtage rapide pour les commerciaux (26/11/2026), encapsulant le [[requeteur-metier]], suite à une demande de Michaël G. (CA par catégorie et par article, par client, sur une période, export Excel ; idem sur les devis et leur transformation)\n- Lecture par familles macro et/ou familles, sans table de correspondance supplémentaire ; plusieurs clients sélectionnables (pas de gestion de client payeur pour l'instant) ; on choisit dès le départ si on lit les lignes de facturation, de CDC ou de BL, BL non facturés inclus ; l'affichage de la marge est un droit réglé dans la gestion des accès\n- 04/12/2026 : choix du flux de documents (reconstitution des CDC, même quand il n'y a eu qu'un BL) pour comparer de date à date avec l'année passée les quantités expédiées ou en CDC avec une date de livraison dans la période ; résultat en tableau année en ligne × mois en colonnes, ou en graphe (barres) à la famille ou à la référence"
  },
  {
    "slug": "architecture-pipeline",
    "titre": "Architecture et pipeline de données",
    "description": "Pipeline SAGE et BLG → Supabase (VPS, pg_cron, synchros), tables et vues clés, jobs admin",
    "aliases": [
      "pipeline",
      "import SAGE",
      "synchro",
      "VPS",
      "pg_cron",
      "sync_sage_to_activite_tables"
    ],
    "contenu": "- SAGE 100 SQL Server (SRV-CEGE-SQL-20\\ENTREPRISE) → exports CSV PowerShell (TSE) → Supabase Storage → script VPS Node.js import-sage-from-storage.ts (~/sage-import, systemd sage-import.timer) → schéma sage → fonctions de synchro pg_cron (sync_sage_to_activite_tables, ~6 min) vers les tables métier ; voir [[import-sage-par-lot]]\n- Tables SAGE importées : facture_du_jour (DP_VENTES / DP_VENTES_LIGNES), devis_hier_aujourdhui, activite_non_facturee, bdcf (CDF ouvertes, type 12), stock_depot (sto_qte, sto_res, sto_qtemini/maxi), tiers, tiers_complet, contact, nomenclature, article, article_fournisseur…\n- Tables métier : facture_lignes (CA facturé), activite_lignes / activite_entete (CDC, PL, BL non facturés), devis_lignes, ref_tiers (fiche client, representant, blg_id_tiers), ref_collaborateurs (agence du collaborateur), ref_articles, synthese_multi_clients_cache (SMC), indicateur_flux_articles_mensuel, indicateur_cycle_documents, caches Focus mensuel\n- BLG : rôle Postgres blg_sync sur le VPS (user blgsync, sync.js 03:00, sync_business.js 03:30) vers le schéma blg (partner_base_partner, article_part, article_part_stock, sale_quote, movement_movement, invoice_invoice_line…) ; vues v_appro_cdf_entete / v_appro_cdf_lignes / v_appro_bl / v_appro_faf_lignes ; liens BLG prod https://app.blgcloud.com/dakar-11/?app/…\n- Jobs admin : admin_background_jobs dépilée chaque minute par pg_cron (process_admin_background_jobs) ; admin_vps_commands écoutée par le VPS (Realtime) pour déclencher imports / synchros\n- Facturation SAGE faite en lot en fin de mois (≈ 94 % du CA d'août daté du 31/08) ; octobre 2024 jamais chargé dans facture_lignes\n- Rapports mensuels PDF Entreprise + agences générés sur le VPS le 5 (Documents › Rapport d'activité)"
  },
  {
    "slug": "assistant-claude-compagnon",
    "titre": "Assistant Claude du compagnon",
    "description": "L'assistant virtuel intégré au compagnon (API Claude) — mémoire collective, outils, migration OpenAI → Claude",
    "aliases": [
      "assistant compagnon",
      "mémoire collective",
      "mémoire compagnon",
      "API Claude compagnon"
    ],
    "contenu": "- Assistant Claude dans le compagnon via l'API Anthropic, d'abord en écrit, la voix ensuite ; même pertinence que les conversations d'Arnaud avec Claude\n- Mémoire collective = ces fiches (table assistant_memoire), exportées de la mémoire Claude d'Arnaud en ne gardant que les sujets CEGECLIM ; mises à jour tant qu'Arnaud continue de travailler directement avec Claude\n- Accès depuis l'écran d'accueil, réservé dans un premier temps à Arnaud\n- 18/12/2026 : les appels IA « texte » des routes historiques (atelier-ai, résumé vocal, voice-report, atelier-ai-db, actualités, contrôle des pièces CEE, Quand puis-je livrer photo, transferts, tarifs, inventaire) passent par lib/ai/claudeCompat.ts (fetchIA) : API Claude dès que ANTHROPIC_API_KEY est posée sur Vercel, OpenAI sinon ; OpenAI reste pour la retranscription (audio/transcriptions) et la synthèse vocale (audio/speech)\n- Modèles : assistant = ASSISTANT_MODEL (défaut claude-opus-5-5) ; routes migrées = CLAUDE_COMPAT_MODEL (défaut claude-sonnet-5-5)\n- Mise à jour de la mémoire : fiches assistant/memoire/*.md du dépôt, puis node scripts/build-assistant-memoire.mjs et push ; synchronisation automatique de la table assistant_memoire au premier appel\n- 21/12/2026 : l'assistant cherche aussi sur internet (web_search / web_fetch de l'API Claude, 10 $ les 1 000 recherches) pour comparer CEGECLIM au marché ; sources affichées sous la réponse ; aucune donnée interne dans les recherches ; coupure par ASSISTANT_WEB=0 sur Vercel"
  },
  {
    "slug": "calcul-besoin-appro",
    "titre": "Calcul de besoin - Appro",
    "description": "Écran « Calcul de besoin - Appro » (/stock/calcul-besoin) — choix d'Arnaud sur transferts entre dépôts, contremarques et filtres",
    "aliases": [
      "calcul de besoin",
      "/stock/calcul-besoin",
      "Action dépôts",
      "transferts agence FMS"
    ],
    "contenu": "- Filtre Famille macro et filtre MyStock OUI / NON / tous à la place de « MYSTOCK actives » (23/10/2026)\n- Une CDC non couverte doit faire apparaître l'action à mener — transfert depuis une agence, transfert inter-agences, ou appro contremarque pour une référence non MYSTOCK\n- Transferts agence → FMS : douteux pour les grosses rotations (un réappro sera lancé de toute façon) ; pertinents pour les références sans réappro fournisseur avant longtemps ; règle : transfert seulement si le besoin tombe avant la prochaine réception fournisseur ou s'il n'y a pas de réappro proche\n- Protection de l'agence cédante : lui laisser 3 mois de couverture de ses propres sorties\n- Délais articles Hitachi (23/11/2026, périmètre Hitachi seulement) : références vues dans une CDF BLG Hitachi « CONT… » des 9 derniers mois = 180 j ; autres références Hitachi actives avec tag BLG « FMS » = 90 j, sans tag FMS = 20 j ; ces délais servent aussi au contrôle « Quand puis-je livrer ? » quand un nouvel appro est nécessaire"
  },
  {
    "slug": "contexte-cegeclim",
    "titre": "Contexte CEGECLIM et du compagnon",
    "description": "Qui est CEGECLIM, qui est Arnaud, ce qu'est le compagnon — à lire pour toute question générale",
    "aliases": [
      "CEGECLIM",
      "compagnon",
      "Arnaud",
      "CEGECLIM by A3C"
    ],
    "contenu": "- CEGECLIM : distributeur CVC / génie climatique (pompes à chaleur R/R et R/O, photovoltaïque, ECS…), siège à Anglet (Pays Basque), agences dans le Sud-Ouest (Anglet, Pau, Dax, Arcachon, Marmande, Mérignac, Artigues, Brive, La Rochelle, Angoulême, Périgueux…), plateforme logistique externalisée FMS (dépôt central, prestataire en UO) ; fournisseur principal HITACHI (code H0001)\n- Arnaud Valanchauskas : Supply Chain Director, développeur unique du compagnon ; comptes a.valanchauskas@cegeclim-energies.com\n- Le compagnon (« CEGECLIM by A3C ») : intranet Next.js / TypeScript / Supabase / Tailwind, déployé sur Vercel (cdg1, cegeclim-by-a3-c.vercel.app), dépôt GitHub Arnaud851500/Cegeclim-by-A3C, projet Supabase gchwihltydsplarhveyv ; version PC (blocs colorés) et mobile PWA pour les commerciaux\n- ERP : SAGE 100 historique, bascule vers BLG (BLG Cloud) le 4 janvier 2027 ; données SAGE dans le schéma sage, données BLG dans le schéma blg (miroirs publics), tables métier dans public\n- Vocabulaire : CDC = commande client ; CDF = commande fournisseur ; BL = bon de livraison ; PL = préparation de livraison ; BR = bon de retour ; TCI = technico-commercial itinérant ; TCS = technico-commercial sédentaire ; R/R = air/air ; R/O = air/eau ; GE = groupe extérieur ; UI = unité intérieure ; ECS = eau chaude sanitaire ; MYSTOCK = référence stockée chez FMS ; UO = unité d'œuvre ; famille macro = regroupement de familles produits ; quantité pertinente = familles comptées en unités\n- Arnaud parle français, veut des réponses directes, des chiffres vérifiés et des fichiers / listes directement utilisables"
  },
  {
    "slug": "controle-articles-sage-blg",
    "titre": "Articles SAGE / BLG",
    "description": "Écran « Articles SAGE / BLG » (Projet BLG) — règles de comparaison (poids MyStock, n° de série, transport, UO)",
    "aliases": [
      "Articles SAGE / BLG",
      "comparaison articles",
      "/controle-sage-blg/articles"
    ],
    "contenu": "- app/controle-sage-blg/articles/page.tsx, bloc Projet BLG : onglets SAGE / BLG / Comparaison, vue Nomenclatures ; source v_controle_article_sage_blg\n- Dans la liste de comparaison, choisir les champs affichés indépendamment des pastilles de filtre\n- Règle poids (13/10/2026) : seules les références MyStock = OUI / tag FMS doivent avoir un poids ; incohérence = référence MyStock sans poids dans BLG (vide ou 0), poids SAGE non comparé\n- Règle n° de série (13/10/2026) : un article SAGE dont la nomenclature contient un article NUMEROSERIE* doit être dans BLG soit nature « Parc … » + gestion de stock Matériel, soit nature « Classique … » + gestion de stock Classique + gestion des numéros de série Obligatoire ou Facultatif\n- Transport : les articles SAGE portant en nomenclature un article TRANSPORTxxx sont transposés dans BLG par un tag Transport du même nom (TransportPV1…), qui déclenche la ligne complémentaire de frais de transport\n- UO FMS BLG (cases à cocher) : UO CLASSIQUE, UO PANNEAUX, UO ACCPV, UO BALLOT, UO RUBBERFOOT ; à faire correspondre aux UO SAGE\n- Les références commençant par X sont d'anciennes références : un doublon de référence fournisseur entre XABC et ABC dans BLG n'est pas une erreur"
  },
  {
    "slug": "controle-clients-sage-blg",
    "titre": "Clients SAGE / BLG",
    "description": "Écran « Clients SAGE / BLG » (Projet BLG) — règles de comparaison (encours, représentant, adresses, téléphones, filtres par défaut)",
    "aliases": [
      "Clients SAGE / BLG",
      "contrôle cohérence client",
      "/controle-sage-blg/clients"
    ],
    "contenu": "- app/controle-sage-blg/clients/page.tsx ; s'ouvre directement sur l'onglet Comparaison, filtres par défaut enregistrables pour écarter les faux positifs (25/11/2026)\n- Encours autorisé : BLG ne peut pas porter 0 ; une valeur BLG vide, 0, 0,1 ou 1 face à 0 dans SAGE = OK\n- Représentant : « DCAZES Jérémy » (SAGE) et « Jérémy CAZES-CARRERE » (BLG) sont le même collaborateur ; commercial vide dans BLG = mise à jour non faite dans BLG\n- Adresse de livraison principale : même n° d'adresse (li_principal SAGE ↔ mainDelivery BLG) = identique quel que soit le libellé ; n° différent = écart ; n° absent d'un côté = partiel\n- Téléphone comparé sur les 9 derniers chiffres (indicatifs et zéro national retirés, plusieurs numéros SAGE séparés par / acceptés)\n- Table controle_champ_maitre : champs déclarés « BLG maître » exclus de la comparaison\n- Liens BLG prod : https://app.blgcloud.com/dakar-11/?app/crm/company/<crm_id># (crm_id = blg.partner_base_partner.crm_id ; ref_tiers.blg_id_tiers = partner_id numérique)"
  },
  {
    "slug": "controle-devis-avant-commande",
    "titre": "Quand puis-je livrer ? — contrôle devis avant commande",
    "description": "Écran de contrôle d'un devis ou d'une liste d'articles avant création de la commande (date de livraison au plus tôt, écarts de tarif, articles obsolètes)",
    "aliases": [
      "contrôle devis",
      "transformation devis en commande",
      "date au plus tôt",
      "simulateur de commande",
      "Quand puis-je livrer"
    ],
    "contenu": "- Problème : commandes créées (saisie directe Sage → BLG, ou devis transformé en tout ou partie) avec des dates de livraison impossibles ; le contrôle des dates interdites ([[dates-livraison-interdites]]) est du rétroviseur\n- Problème 2 : devis anciens (6 à 8 mois) dont le PUMP / tarif de base a beaucoup évolué (ex. cuivre)\n- Écran très simple : n° de devis (ou liste) → chaque ligne avec dispo (de suite ou date au plus tôt, via le stock projeté), contrôle ligne à ligne, date au plus tôt du devis en en-tête ; désélection de lignes ou de blocs (les blocs sont séparés par des lignes de commentaire ; ordre des lignes importé depuis septembre)\n- Signaler références en blocage appro / obsolètes et écarts de tarif de base (pas les remises) : écarts > 10 % et > 10 € sur la ligne, en % et en valeur, manque à gagner sur la différence réelle remisée\n- Même écran pour une nouvelle commande : coller une liste articles + quantités ou importer/photographier une commande ; même mécanique, résultat instantané\n- Règle de dispo : projection get_stock_dispo_nouvelle_commande_v2 (première date avec au moins 1 pièce + quantité promettable) ; si insuffisant, afficher aussi la date de la quantité complète ; sinon date au délai d'appro du fournisseur BLG\n- Code couleur : vert = dispo, orange = dispo à date future, rouge = commande d'appro à passer ; mettre en lumière la référence limitante ; dates pertinentes (éviter qu'un petit produit à 180 j devienne limitant)\n- Contexte : ~10 M€ de CDC à livrer en portefeuille, beaucoup mal datées, qui mangent la dispo ; pas d'alerte sur les commandes mal datées, seulement « commande d'appro à passer »\n- Accès : mini bloc très visible sur l'accueil nommé « Quand puis-je livrer ? » ; à terme aussi dans le mobile et remontée dans BLG\n- Analyse demandée (21/11/2026) : sur un an, hors Hitachi, références dont le prix de vente évolue de plus de 10 % entre devis → CDC et CDC → BL (CDC créées > 1 mois avant le BL), avec manque à gagner"
  },
  {
    "slug": "controle-stock-fms-mystock",
    "titre": "Contrôle stock FMS / MyStock",
    "description": "Contrôle de cohérence stock dépôt FMS (Sage) vs image MyStock du prestataire FMS — stock reconstitué",
    "aliases": [
      "contrôle MyStock",
      "stock reconstitué FMS",
      "écarts Sage MyStock"
    ],
    "contenu": "- FMS (plateforme logistique) envoie une image de son stock MyStock, comparée au stock Sage du dépôt FMS\n- ~99 % des écarts viennent du décalage de synchronisation (BL passés entre-temps), contrôle fait à J+1/J+2 ; les mouvements Sage n'ont qu'une date, pas d'heure\n- L'image MyStock = stock de fin de journée J, après réceptions et expéditions du jour\n- Injecter un fichier MyStock daté et obtenir les écarts sur un stock Sage reconstitué ; écran rattaché au droit can_appro"
  },
  {
    "slug": "controle-transferts-agence",
    "titre": "Contrôle des transferts agence",
    "description": "Écran d'aide à la décision sur les transferts FMS → agence demandés par les agences",
    "aliases": [
      "contrôle des transferts",
      "transferts agence",
      "mouvement de transfert",
      "/stock/controle-transferts"
    ],
    "contenu": "- Les transferts sont les demandes des agences pour obtenir du stock de FMS (pour leur stock ou leurs CDC à livrer)\n- Source : PDF SAGE « Mouvement de transfert » (chaque article apparaît deux fois, garder la ligne positive) ; injection PDF ou capture d'écran\n- Par ligne : référence, quantité demandée, dispo immédiate ou date de première dispo, quantités à livrer depuis le dépôt de l'agence dans le mois et au total, idem depuis FMS"
  },
  {
    "slug": "dates-livraison-interdites",
    "titre": "Dates de livraison interdites",
    "description": "Suivi quotidien des CDC créées avec une date de livraison interdite — écran, périmètre, clôture",
    "aliases": [
      "date de livraison interdite",
      "promesses interdites",
      "?promesse=interdite"
    ],
    "contenu": "- Repérer à chaque mise à jour du portefeuille les CDC saisies avec une date de livraison interdite (au détriment de commandes antérieures), même règle que l'écran Reconstruction du stock ; chaque commercial agit avec action + commentaire (décaler la date ou déprioriser une autre commande)\n- Intégré au Portefeuille livraison (filtre ?promesse=interdite) ; périmètre = CDC ouvertes créées depuis 7 jours ; alerte accueil PC et mobile\n- Clôture : action + vérification à la synchro ; une commande dépriorisée doit avoir pris une date acceptable ; bouton pour masquer les commandes traitées avant la synchro\n- Exclusions : mêmes règles que le Portefeuille (références hors stock SAGE, période figée d'appro) ; pas de date interdite si un appro passé à la saisie arrive avant que le stock projeté devienne négatif\n- Proposer la date de promesse au plus court si un appro est lancé le jour même ; liens référence vers l'écran Stock articles ; droit d'affichage dédié\n- Délais : 150 références Hitachi (H0001) à 180 j sans sécurité ; 90 j pour les autres références Hitachi uniquement\n- 03/12/2026 : un utilisateur restreint à des collaborateurs ne compte que les commandes dont il est le représentant ; un profil restreint à une agence garde toute l'agence"
  },
  {
    "slug": "demarrage-blg",
    "titre": "Démarrage BLG (4 janvier)",
    "description": "Organisation du support au démarrage BLG — matrice d'escalade par agence, ticketing simplifié, tableau de bord quotidien direction",
    "aliases": [
      "démarrage BLG",
      "go-live BLG",
      "support démarrage",
      "hypercare BLG",
      "monitoring démarrage"
    ],
    "contenu": "- Démarrage de BLG le 4 janvier 2027 ; réunion d'organisation du support le 04/12/2026\n- Communiquer agence par agence les ressources présentes (éditeur BLG, équipe projet, key users) et une matrice d'escalade, format fiche recto-verso\n- Point quotidien direction appuyé sur un tableau de bord léger : indicateurs système + saisies subjectives de l'équipe projet (humeur)\n- Ticketing simplifié dérivé de la hotline : pièce jointe ou saisie simple (process, bloquant ou non, description), catégories autorisations / ergonomie / process de vente / logistique, pris en charge par équipe projet ou BLG\n- Métriques entreprise et par agence : BL / CA du jour vs N-1 et veille, devis saisis et marge, transferts agences/FMS, réceptions — repérer les agences en rouge (souvent besoin de formation)\n- Pavé « Démarrage » dans le bloc Projet BLG regroupant les trois briques\n- Agences du démarrage : Anglet, Pau, Dax, Arcachon, Marmande, Mérignac, Artigues, Brive, La Rochelle, Angoulême, Périgueux\n- Écrans qui exploitent la largeur de page pour gagner en hauteur"
  },
  {
    "slug": "deploiement-compagnon",
    "titre": "Déploiement du compagnon",
    "description": "Déploiement du compagnon auprès des équipes (TCI mobile, TCS en PC)",
    "aliases": [
      "déploiement compagnon",
      "accès TCS",
      "technico-commerciaux sédentaires"
    ],
    "contenu": "- Lancement mobile auprès des commerciaux (TCI) le 28/09/2026 via QR code (app ajoutée à l'écran d'accueil ; parc iPhone / Android)\n- Octobre 2026 : ouverture aux 12 technico-commerciaux sédentaires (TCS) en version PC uniquement — connexion par adresse mail, chaque TCS voit son agence, visites guidées Teams"
  },
  {
    "slug": "dossiers-cee-drapo",
    "titre": "Dossiers CEE / DRAPO (Financement)",
    "description": "Parcours des dossiers d'aides CEE (Prime CEE) — statuts en parallèle des étapes DRAPO, contrôle des pièces, remplacement du suivi Notion",
    "aliases": [
      "parcours CEE",
      "dossiers CEE",
      "DRAPO",
      "aides CEE",
      "Financement CEE",
      "primes C2E"
    ],
    "contenu": "- Brique « aide au financement des travaux (Prime CEE) » : création de dossier, contrôle des pièces, suivi d'avancement, vision clients / dossiers en cours (bloc Financement, droit can_financement, portail /financement)\n- Dossiers aujourd'hui suivis dans un CRM Notion ; le dossier du compagnon doit porter autant de caractéristiques que la fiche Notion ; import depuis l'export CSV Notion\n- Délégataire DRAPO ; parcours = 16 statuts CEGECLIM (0 à 15) répartis dans 6 étapes DRAPO, plus sorties Devis KO / Prime rejetée\n- Distinguer champs saisis à l'ouverture et champs remplis par le contrôle de cohérence des pièces (note de dim., devis, facture, avis d'imposition, commandes/BL/factures CEGECLIM) ; tracer les dates de contrôle de chaque document, recontrôles compris ; activation manuelle de chaque étape avec date d'effet et commentaire\n- Socle SQL : cee_etapes, cee_dossiers, cee_dossier_statuts_historique, cee_dossier_pieces, cee_pieces_types, cee_notes_dimensionnement, cee_controles, cee_controle_checklists ; vues v_cee_dashboard_etapes / v_cee_dossiers_liste / v_cee_temps_traversee\n- Relecteur de pièces /financement/controle-pieces (routes /api/financement/controle-pieces/* aujourd'hui sur OpenAI, à migrer vers l'API Claude)\n- Rattachement automatique dossier CEE ↔ parcours SAGE du pro quand aucun n° devis/commande n'est saisi ; création automatique du dossier au contrôle d'un devis ou d'une note si la clé « nom du client final + nom du pro » n'existe dans aucun dossier non clôturé\n- Échéance de paiement exceptionnelle à récupérer dans le corps de la facture CEGECLIM rattachée\n- L'adresse de l'avis d'imposition doit figurer à l'identique sur la note de dimensionnement, le devis et la facture (« Chemin de Baliu » vs « Chemin Baliu » = écart) ; un tel écart ne passe pas la validation finale\n- Liste des dossiers triable sur chaque colonne, avec les écarts à valider ; écran « Clients Convention CEE » (/financement/clients-cee, clients sage.tiers_complet.convention_cee=OUI)"
  },
  {
    "slug": "encours-client",
    "titre": "Encours client",
    "description": "Règle CEGECLIM de calcul de l'encours client (déblocage des commandes), suivie dans un ticket Trello du projet BLG",
    "aliases": [
      "encours client",
      "encours autorisé",
      "déblocage encours",
      "calcul de l'encours"
    ],
    "contenu": "- Une commande peut être débloquée si l'encours est inférieur à l'encours autorisé\n- Encours client = factures non acquittées (y compris les avoirs) + documents de vente (ou lignes) livrés non facturés ou livrés partiellement non facturés (y compris les retours)\n- Ticket Trello du projet BLG sur ce calcul (nov. 2026) ; écran « Encours clients BLG » (/controle-sage-blg/encours-clients, bloc Projet BLG)"
  },
  {
    "slug": "engagement-hitachi",
    "titre": "Engagement Hitachi",
    "description": "Écran « Engagement Hitachi » (/stock/engagement-hitachi) — suivi de l'engagement annuel avec Hitachi (objectifs annexe 6)",
    "aliases": [
      "Engagement Hitachi",
      "/stock/engagement-hitachi",
      "objectifs Hitachi annexe 6"
    ],
    "contenu": "- Engagement de l'année avec HITACHI (qté et valeur d'achat par gamme de l'annexe 6) : situation achats (réel reçu + ferme à livrer sur l'année) et ventes (réel BL + ferme à livrer), atteint / pas atteint\n- Gammes cliquables pour modifier les familles et sous-familles (SAGE / BLG) rattachées ; en unités les quantités pertinentes, en euros la totalité des familles\n- Ouvert au profil Direction et aux Piliers (droit calculé can_engagement_hitachi, rpc hitachi_engagement_autorise) ; règles modifiables par Arnaud seul\n- Vue reproduisant la forme de l'annexe 6, avec le réel du compagnon en lignes sous chaque bloc"
  },
  {
    "slug": "fil-actualite-theme",
    "titre": "Fil d'actualité, nouveautés, mode clair",
    "description": "Fil d'actualité du bandeau, « Nouveau dans votre compagnon », mode clair/sombre PC, bloc Mes alertes",
    "aliases": [
      "fil d'actualité",
      "/actualites",
      "nouveautés du compagnon",
      "mode clair"
    ],
    "contenu": "- Bouton mode clair / sombre sur l'interface PC\n- Alertes affichées en gros compteurs (rouge / vert) dans le bloc « Mes alertes » de l'accueil\n- Bandeau = fil d'actualité défilant (infos utiles au commerce) ; clic → écran /actualites ; quelques rédacteurs (table actualites_redacteurs) ; tableaux, captures, liens ; « ne plus afficher » retire du bandeau mais reste dans le fil ; publications ciblables sur une équipe\n- Icône clignotante « Nouveau dans votre compagnon » listant les nouveautés\n- Série de publications « Dispo » (première : famille Air-Eau R/O) ; assistant IA de rédaction (route /api/actualites/assistant, aujourd'hui OpenAI) qui met en forme un mail collé + consignes\n- Fil et nouveautés portés aussi sur le mobile"
  },
  {
    "slug": "formation-blg",
    "titre": "Formation BLG",
    "description": "Formation des logisticiens et des commerciaux sur BLG",
    "aliases": [
      "formation BLG",
      "formation logisticiens"
    ],
    "contenu": "- L'équipe d'Arnaud forme les logisticiens à BLG ; schéma des flux agence/dépôt réutilisable pour les modules appro (min-max, commandes clients), retours clients et inventaire\n- Arnaud forme lui-même les TCS sur la partie commerciale (3 demi-journées en présentiel à Anglet), dans la continuité de la formation de Marie-Laure (4 sessions courtes + « open bar » le vendredi)"
  },
  {
    "slug": "gouvernance-compagnon",
    "titre": "Gouvernance du compagnon",
    "description": "Partage de l'évolution du compagnon à des utilisateurs experts, pages bis de test, validation",
    "aliases": [
      "utilisateurs experts",
      "pages bis",
      "gouvernance du compagnon",
      "Claude Teams partagé"
    ],
    "contenu": "- Partager la gestion fonctionnelle du compagnon (accès, performance, évolutions) sans tout remettre à l'informatique\n- Quelques utilisateurs clés avec un accès Claude partagé et une fiche de contexte reprenant la mémoire, formés pour demander modifs ou nouveaux écrans\n- Évolutions limitées aux données déjà dans Supabase, sans nouveaux connecteurs ni champs Sage/BLG\n- Pas d'environnement de test : toute modif d'un expert passe par une page bis miroir, bouton « je valide » qui écrase la page de prod\n- Claude doit challenger les demandes des experts (allers-retours comme une expression de besoin) et poser des garde-fous de performance"
  },
  {
    "slug": "guides-blg",
    "titre": "Guides utilisateur Compagnon & BLG",
    "description": "Modes opératoires BLG Cloud (chapitres HTML) et guide « Mon Compagnon » par pavé",
    "aliases": [
      "Guides BLG",
      "modes opératoires BLG",
      "MODOP BLG",
      "/guides-blg"
    ],
    "contenu": "- Bibliothèque de guides HTML dans le compagnon : chapitres BLG Cloud (un HTML autonome par chapitre) déposés tels quels, lecture intégrée\n- Sources sur Teams (« CEGECLIM <=> BLG // Marcel ») ; raccourci du dossier Teams dans le OneDrive d'Arnaud synchronisé sur son Mac, d'où les chapitres modifiés sont republiés automatiquement\n- Ordre des pavés : Généralités / Articles / Clients / Opportunités / Devis / Logistique ; pavé « Formation » (dossier Teams « z - Formation », PDF seulement) ; enregistrements Teams MP4 déposés manuellement par Arnaud\n- Bloc « Guide Utilisateur Compagnon & BLG » : guide BLG ou guide « Mon Compagnon » rangé par pavé de l'accueil (premier chapitre : Hotline)\n- Guides avec impressions d'écran (faisables via le navigateur d'Arnaud connecté au compagnon)"
  },
  {
    "slug": "hotline-technique-sav",
    "titre": "Hotline technique / SAV",
    "description": "Pavé « Hotline technique / SAV » — ticketing Thermie et Soleil, 3CX, diagnostic guidé, niveaux 1/2/3, Hi-Parts",
    "aliases": [
      "hotline technique",
      "hotline photovoltaïque",
      "SAV",
      "ticketing hotline",
      "diagnostic guidé",
      "Thermie",
      "Soleil"
    ],
    "contenu": "- Pavé pour les services techniques (SAV, hotline photovoltaïque « Soleil », hotline thermique « Thermie ») à destination des pros et des agences, mise en service ou run ; deux entrées, populations et numéros différents\n- Besoins : capter les tickets, suivre ouverts et évolution, timestamps, escalade N1 → N2 → N3, stats (origine, durées, tous les champs)\n- N1 possiblement peu technique, suit un déroulé normé ; diagnostic par arbre de questions-réponses (documents, points à vérifier, firmwares), éditable par un profil « Hotline expert », parcours maintenus via un Excel normé\n- Compagnon PC interconnecté avec 3CX : numéro appelant → contact/client SAGE ou BLG, ticket pré-rempli, historique d'appels ; panneau temps réel (ventes, documents de mise en service, schémas) ; envoi de documents par Outlook du poste\n- Idée : diagnostic en self-service sur un extranet mobile pour les clients\n- Thermie : choix Gainable / R/R / R/O ; classification des tickets (symptôme, organe, actions, issue) rattachée aux ~22 000 tickets historiques ; bloc mobile « Hotline - Ticketing »\n- Hi-Parts (hitachi.spelog.com) : catalogue copié (accord Hitachi), vue éclatée depuis le GE/UI, pièce (n° + prix public HT) reprise dans un commentaire central du ticket\n- Règles : numérotation TICKJJMMAA + compteur du jour ; résolu = clos ; fonctions HOTLINE N1/N2/N3, N2 rattachés à des départements, escalade N2 vers le collaborateur du département du client ; le N2 peut redescendre au N1 ; motif en « Note rapide » ; commentaire interne exclu du PDF ; bandeau violet pour le collaborateur destinataire d'une escalade\n- Soleil : NIV 1 motif, NIV 2 marque onduleur (Hoymiles / Solis / Autre), NIV 3 équipement ; onduleur et batterie au lieu de GE/UI ; sévérité obligatoire ; champ facultatif « Transférer le ticket vers »\n- Libellés des niveaux : Thermie N1 Hotliner / N2 Itinérant / N3 Philippe V. ; Soleil N1 Hotliner / N2 Technicien / N3 Gilarno ; statut manuel « Pour traitement » ; entrée « ADV » (Pauline et Lucie) dans « Client à rappeler par »\n- Retours d'ergonomie : Philippe VERGES (Thermie), Jean LABARRÈRE (Soleil)"
  },
  {
    "slug": "import-sage-par-lot",
    "titre": "Import SAGE par lot (publication atomique)",
    "description": "Import SAGE → Supabase en publication atomique par lot — import VPS, sage.import_lots, badge de fraîcheur, horaires",
    "aliases": [
      "publication atomique SAGE",
      "import par lot",
      "sage.import_lots",
      "get_sage_import_statut"
    ],
    "contenu": "- 20/10/2026 : stock et dispo affichés faux car lus pendant une synchronisation → publication atomique par lot (migration 20261020f, script VPS import-sage-from-storage.ts) ; get_sage_import_statut() affiché dans l'app (badge de fraîcheur)\n- 20261020g : groupe stock/CDF/portefeuille/entêtes obligatoire, seuil de baisse 90 % sur le portefeuille (facturation de fin de mois), heure de publication réelle ; admin-command-listener.ts relit les commandes en attente ; synchros planifiées restantes 08h10 et 14h10, la publication de lot fait la synchro\n- Imports d'activité SAGE dans la journée vers 8h, 10h, 12h, 16h, 18h puis 21h\n- 20261130z : un lot soumis orphelin ne bloque plus les imports suivants (blocage du 28/11 16:05)\n- 30/11/2026 : la publication des lots faisait planter l'instance Supabase (2 Go) → instance passée à 4 Go ; réflexion sur l'actualisation des agrégats avec BLG (mises à jour toutes les 5 min)\n- Incident VPS diagnostiqué et rattrapé manuellement (cycle de synchro manqué, août 2026)"
  },
  {
    "slug": "inventaire-annuel",
    "titre": "Inventaire annuel",
    "description": "Écran d'inventaire de fin d'année (/stock/inventaire) — pilotage achats + saisie par dépôt, 3 comptages",
    "aliases": [
      "inventaire fin d'année",
      "inventaire annuel",
      "/stock/inventaire"
    ],
    "contenu": "- Inventaire de fin d'année 2026 (vers le 28/11/2026), dépôt par dépôt\n- Pilotage par les achats : activer les listes par dépôt (dépôts, familles, fournisseurs), voir saisies, avancement et écarts, lancer 2e puis 3e comptage avant de valider l'écart final ; écarts imprimables et extraits en Excel pour créer dans SAGE le document qui passe les écarts\n- Écran agence : PDF et saisie des comptages 1/2/3, initiales de l'inventoriste différentes d'un comptage à l'autre (deux inventoristes possibles) ; colonnes réf. CEGECLIM, réf. fournisseur, désignation, qté en stock, saisie, valeur au PUMP, commentaire ; « fin du comptage » seulement quand tout est saisi, puis verrouillage\n- Plusieurs équipes par liste (papier ou tablettes) ; un article rangé dans plusieurs zones : les quantités des équipes s'additionnent ; tri alphabétique ou famille ; feuille portrait dense, pagination x/y\n- Feuilles scannées (PDF) intégrées avec reconnaissance (initiales, quantités, commentaires ; zone barrée = pas de quantité), toujours validées par la personne qui intègre\n- « Corrections finales » avant validation d'un dépôt : saisie de la quantité finale sur une ou plusieurs références"
  },
  {
    "slug": "migration-ecrans-blg",
    "titre": "Migration des écrans vers BLG",
    "description": "Migration progressive de l'alimentation des écrans opérationnels de SAGE (imports VPS) vers BLG, écran par écran — règles de dépôt, d'agence, de représentant",
    "aliases": [
      "migration BLG",
      "alimentation BLG",
      "bascule des écrans",
      "zéro changement utilisateur"
    ],
    "contenu": "- Objectif (16/11/2026) : alimenter petit à petit les écrans opérationnels (CA, stocks, projections…) par les données BLG ; à la bascule, mêmes informations et mêmes valeurs, zéro changement utilisateur ; les imports SAGE via VPS seront arrêtés, imports BLG plus fréquents\n- Point d'appui : l'écran « flux de données » de l'administration (sources, fréquences, traitements, vues, pages)\n- Premier périmètre : tuiles « BL du jour » et « Création des CDC » de Vision One Page ; un BL créé sans CDC alimente aussi la valeur CDC du jour\n- Dans BLG le dépôt n'est porté que par les lignes de mouvement (BL) ; l'en-tête de commande porte l'établissement émetteur (ex. CEGECLIM (Mérignac))\n- Règle de dépôt : ligne de CDC livrée → dépôt de la ligne de BL ; ligne sans BL → dépôt de la ligne de CDC s'il existe ; sinon dépôt de l'établissement émetteur\n- Demain, rattachement d'une commande à une agence via l'établissement émetteur en en-tête (plus via l'agence du commercial) ; commandes BLG émises par FMS corrigées par Arnaud\n- CA d'un représentant : commercial de la fiche client BLG (interlocuteur « salesperson ») ; client « NON AFFECTE » → représentant porté sur la facture (règle B)\n- Écart CA HT BLG > SAGE sur les mêmes factures : frais de port (9 €) en pied de facture SAGE et D3E"
  },
  {
    "slug": "organisation-transport",
    "titre": "Organisation du transport",
    "description": "Écran « Organisation du transport » (pavé Logistique, /logistique/transport) et portail transporteur — BL à préparer de tous les dépôts, tournées, enlèvements en agence, contraintes de livraison",
    "aliases": [
      "organisation du transport",
      "tournées transport",
      "portail transporteur",
      "contraintes de livraison",
      "/logistique/transport"
    ],
    "contenu": "- Écran alimenté par BLG : BL de tous les dépôts par défaut (sélection de plusieurs dépôts possible), statut « À préparer » et non organisés par défaut ; case « inclure les statuts déjà livrés » pour les BL repris de SAGE\n- Par BL : n°, statut transport court, statut BLG, dates de création / planifiée / demandée / enlèvement et dépôt, tags, transporteur, client, agence, adresse de livraison (et si ≠ adresse client), dimensionnement des palettes, consigne de livraison, nb de palettes, métrage plancher, nb lignes, CDC, contact, poids, volume\n- Nb de palettes et métrage lus dans le commentaire interne du BL (« 2 x 80*120 »), sinon estimés (≈) ; les pavés portent sur les BL cochés, à défaut sur la liste\n- Transporteur = champ « Transporteur » du BL dans BLG ; « à renseigner » s'il est vide (le planning BLG ne suffit pas)\n- Tags GTA / GTB / GEZE : tag saisi dans le Compagnon, sinon tag BLG, sinon commentaire interne ; les tags posés sur les BL dans BLG ne sont pas encore synchronisés\n- Tournées par tag et date planifiée : max 500 km (paramétrable), 5h45 de route, métrage ≤ porteur hayon ; au-delà, un client est proposé en affrètement ; un BL au départ d'une agence ajoute un arrêt « Enlèvement » avant sa livraison\n- Validation = code tournée + PDF et Excel ; le PDF contient une synthèse puis une page par BL avec réserves et signatures (expéditeur, transporteur, destinataire : nom, date, heure) ; portail transporteur (code d'accès) pour saisir les RDV et télécharger les mêmes documents\n- Onglet « Contraintes de livraison » : téléphone, horaires et accès par client et par lieu, saisis ou importés d'Excel, rattachés au n° de client BLG par rapprochement (à vérifier en cas de doute) ; ils s'ajoutent à la consigne des BL du client (liste, tournée, PDF, Excel, portail), pas aux tournées déjà validées"
  },
  {
    "slug": "penurie-rr-ro",
    "titre": "Pénurie R/R et R/O hiver 2026-2027",
    "description": "Pénurie R/R et R/O — gammes AirH2O 600/800, écoulement des anciennes gammes, substitution, allocation",
    "aliases": [
      "pénurie R/O",
      "pénurie RR RO",
      "état des lieux pénurie",
      "AirH2O"
    ],
    "contenu": "- Anciennes gammes R/O (Premium, S-Combi, S80, Yutaki) remplacées par AirH2O 600 et 800, en tension d'appro jusqu'à fin mars 2027 (problème de ventilateurs) : pas plus d'arrivages que les CDF déjà passées ; futurs arrivages regroupés fin mars\n- Stratégie : s'appuyer sur les arrivages en commande et écouler tous les stocks d'anciennes gammes\n- Substitution par usage (chauffage seul, + ECS, combi, monobloc H / H combi) : solution complète ancienne génération (groupe + module + accessoire/ballon) viable seulement si tous les composants sont en stock ; écran Équivalences R/O ; puissance équivalente ou supérieure ; gestion commerciale et marge\n- Courbes en quantités pertinentes (familles quantite_pertinente = Oui) pour comparer commandes et expéditions R/R et R/O\n- Allocation par agence des groupes AirH2O tailles ≥ 3,5 (voir [[allocation-airh2o]]) ; saisie réservée à Julien Ithurbide, Stéphane, Jean-Marc et Arnaud\n- Communication de la situation via le fil d'actualité du compagnon"
  },
  {
    "slug": "pieges-techniques",
    "titre": "Pièges techniques Supabase / Vercel",
    "description": "Pièges et conventions techniques connus du compagnon (timeouts, pg-safeupdate, RLS, plans génériques, mémoire)",
    "aliases": [
      "pièges Supabase",
      "timeouts",
      "pg-safeupdate",
      "RLS sans policy",
      "conventions techniques"
    ],
    "contenu": "- Timeouts des rôles : anon 3 s, authenticated 30 s, authenticator 90 s\n- pg-safeupdate préchargé sur authenticator : tout DELETE / UPDATE sans WHERE dans une fonction appelée via PostgREST échoue (21000) — utiliser TRUNCATE ou un WHERE (y compris sur tables temporaires)\n- Activer le RLS sans policy bloque silencieusement les rôles non service_role (incident blg_sync août 2026, todo_actions)\n- Fonction SQL paramétrée sur grosse fenêtre : plan générique figé → timeout ; réécrire en PL/pgSQL avec RETURN QUERY EXECUTE … USING\n- Rebuild annuel lourd a fait redémarrer Postgres (mémoire) → par trimestres ; job pg_cron multi-instructions avec commit a bloqué le scheduler → une seule instruction par job ; gros rebuilds la nuit 23:00–07:00\n- Instance Supabase passée à 4 Go (30/11/2026)\n- Préférer apply_migration pour fonctions et pg_cron, execute_sql pour les vérifications ; ne pas déployer d'Edge Function > 50 Ko via l'outil MCP\n- Simuler une session utilisateur : set local role authenticated; set local request.jwt.claims = '{\"email\":\"…\",\"role\":\"authenticated\"}'\n- Next.js 16 : lire la doc embarquée (node_modules/next/dist/docs) avant d'écrire du code ; proxy.ts refuse tout /api sans jeton Supabase (lib/apiAuthFetch.ts l'ajoute)\n- Livrables : fichiers complets, jamais de diffs ; Claude peut pousser directement sur main"
  },
  {
    "slug": "plan-appro-operation-hitachi",
    "titre": "Opération Hitachi 2027 — plan d'appro",
    "description": "Opération fournisseur Hitachi 2027 — plan d'appro mensuel mars–septembre et couverture de stock dans Calcul de besoin",
    "aliases": [
      "Opération Hitachi 2027",
      "plan d'appro",
      "plan d'appro & couverture"
    ],
    "contenu": "- Tarif plus avantageux à condition de commander très tôt ; livraisons mars–septembre, une commande par mois ; 16 références (RAC-DJ/VJ…WHAE, RAK-DJ/VJ…RHAE/PHAE, RAM-G…HCE)\n- Pilotage dans « Calcul de besoin » : projection selon hypothèses de conso (N-1 × %), chaînages de références, quantités d'appro mensuelles, couverture en qté / mois / valeur, groupes de références à la volée"
  },
  {
    "slug": "plan-expedition-fms",
    "titre": "Plan d'expédition FMS (écran supprimé)",
    "description": "Écrans « Plan d'expédition FMS » et vue agence supprimés du compagnon (31/12/2026) — restent les règles de palettisation (ECS, GE R/O, GE R/R)",
    "aliases": [
      "plan d'expédition FMS",
      "/stock/plan-expedition-fms",
      "vue agence frise",
      "expéditions FMS"
    ],
    "contenu": "- Écrans supprimés du compagnon : ne plus y renvoyer un utilisateur (Plan d'expédition FMS le 21/12/2026, vue agence le 31/12/2026)\n- À l'origine : planifier les expéditions au départ de FMS (clients et transferts FMS → agences), vue agence en frise ; vue agence dans le tronc commun Stocks & logistique (TCI, TCS, logisticiens) ; recalcul automatique quotidien après la synchro du matin\n- Palettisation : ECS (ballons, TAW…) = 1 par palette ; groupes extérieurs R/O = 1 par palette ; groupes extérieurs R/R = 4 par palette\n- Code postal de livraison par client sur le planning ; commentaire de la CDF SAGE (« CONT 10 … ») sur l'écran containers\n- Capacité FMS ~100 palettes/jour ; en période d'arrivages, anticiper les transferts FMS → agences pour saturer FMS avant les containers"
  },
  {
    "slug": "portefeuille-commandes-fournisseurs",
    "titre": "Portefeuille commandes fournisseurs (CDF)",
    "description": "Écran « Portefeuille commandes fournisseurs » (Appro, /stock/portefeuille-cdf) — alertes et relances CDF, suivi containers CONT Hitachi",
    "aliases": [
      "portefeuille fournisseurs",
      "pilotage CDF",
      "suivi containers",
      "alertes appro",
      "relances fournisseurs",
      "CONT"
    ],
    "contenu": "- Pilotage des CDF pour des routines de nettoyage, relance et alerte, distinct de [[calcul-besoin-appro]]\n- Alertes : CDF « CONT » Hitachi (containers Asie) 9-10 semaines avant livraison estimée (n° de container, booking) ; commandes SANS AR vers FMS après X jours ; relance des CDF dont dépendent des CDC\n- N° de container saisi dans SAGE en commentaire des lignes ; a priori un container par commande ; AR lu dans le statut SAGE (« AR OK ») ; une CDF CONT « AR OK » sans n° de container remonte dans l'alerte\n- Suivi bateau via site gratuit (MSC, CMA CGM) ; relevé Claude quotidien (matin) via le bouton « Lancer la mise à jour Claude des dates de containers » (Arnaud, Julien j.ithurbide@, Lydia l.duval@)\n- Écran : CDF hors FMS masquées par défaut ; filtres qualité fournisseur et famille macro ; CDF à plusieurs dates = ligne dépliable par date ; vue « par échéance »\n- Code couleur quand le bateau est arrivé au port puis déchargé ; plus d'alerte « Marge critique » ensuite ; date de RDV de déchargement FMS saisissable par container (rouge si incohérente), reprise auto depuis les commentaires CDF\n- Poids, volumes et dimensions des articles dans la table articles BLG (estimation des palettes)"
  },
  {
    "slug": "portefeuille-livraison",
    "titre": "Portefeuille de commandes clients",
    "description": "Écran « Portefeuille de commandes » (/portefeuille-livraison) — V2 officielle depuis le 25/11/2026, couverture stock des CDC",
    "aliases": [
      "Portefeuille cde",
      "portefeuille de commandes",
      "portefeuille livraison",
      "CDC à livrer"
    ],
    "contenu": "- V2 : KPI réduits avec info-bulles, synthèse repliée, sélection par défaut sur les 2 prochains mois, recherche libre, fenêtre par commande avec les lignes en souci en premier ; export Excel et suivi des frais de port\n- Une seule pastille « Date interdite à traiter » (clic : horizon 3 mois, tableau filtré) ; garder l'historique des dates de livraison des commandes\n- Règle CEGECLIM : un BL créé sans commande client qui prend du stock est interdit\n- Couverture stock : vues v_portefeuille_couverture_stock / v_couverture_stock_receptions (statuts COUVERT / COUVERT_PAR_RECEPTION / RECEPTION_TARDIVE / RUPTURE) ; stock global tous dépôts, besoins servis par date de livraison puis date de création, CDF en retard ou sans date = dispo demain ; CDC > 180 j et CDF > 365 j ignorées (appro_parametres)\n- Alerte « Commande non complète à la date de livraison client » (clé NON_SERVABLE, ?couverture=non-servable) : chercher une substitution, déprioriser une autre commande, contacter le client"
  },
  {
    "slug": "projet-depot-logistique",
    "titre": "Projet dépôt logistique",
    "description": "Réflexion sur l'achat d'un bâtiment logistique vs modèle actuel 100 % variable en UO",
    "aliases": [
      "achat dépôt",
      "acquisition entrepôt",
      "internalisation logistique"
    ],
    "contenu": "- Coûts logistiques aujourd'hui variabilisés via des UO (unités d'œuvre), ratio ~2,2 % du CA hors transport\n- Étude de l'acquisition d'un bâtiment (frais fixes sans faire déraper les coûts globaux) ; visite d'un dépôt le 13/11/2026"
  },
  {
    "slug": "rapprochement-sage-blg",
    "titre": "Rapprochement SAGE ↔ BLG",
    "description": "Nettoyage avant bascule BLG — rapprochement SAGE ↔ BLG des stocks par dépôt, CDF et CDC, règles d'écart",
    "aliases": [
      "rapprochement SAGE BLG",
      "/rapprochement-sage-blg",
      "nettoyage SAGE BLG",
      "Portefeuille BLG SAGE"
    ],
    "contenu": "- Écran « Rapprochement SAGE-BLG » supprimé du compagnon le 31/12/2026 : renvoyer vers « Portefeuille BLG – SAGE » et « Stock & PUMP SAGE – BLG »\n- Comparer stocks dépôt par dépôt, CDF et CDC dans SAGE et BLG ; identifier vite le type d'écart et comment nettoyer\n- Écarts connus : lignes soldées / supprimées dans SAGE non remontées dans BLG ; statuts (en cours BLG / finalisé SAGE) ; comparaison des entêtes séparée de celle des lignes\n- Articles « Matériel » BLG : repris à la bascule en éclatant les quantités en pièces (n° de série factice) ; d'ici là comparer au stock pièce BLG\n- Filtre « archivée BLG » oui / non / tous\n- Objectif : chaque matin, le portefeuille BLG colle au portefeuille SAGE de la veille au soir (correction manuelle quotidienne dans BLG). Une CDC en PL / BL non facturé encore ouverte dans BLG = décalage temporel, pas un écart ; ouverte dans BLG mais sortie du portefeuille SAGE = vrai écart\n- « Portefeuille BLG ↔ SAGE » = écran unique de rapprochement (commandes terminées BLG encore ouvertes SAGE, PL / BL / BR sans CDC) ; volet Achats avec les CDF terminées dans BLG ayant un reliquat (cas CDF017410)\n- Encours autorisé et assurance crédit lus sur la division « CEGECLIM (siège) » de la fiche client BLG ; côté BLG 0, 0,1 ou vide = 0 SAGE\n- Tracer et dater les suppressions / modifications de CDC dans le portefeuille SAGE pour voir celles non répercutées dans BLG\n- Bascule fin d'année : fichier xlsx d'import du stock SAGE (codes dépôts BLG, Parc / Matériel, réf + réf fournisseur + ID BLG, Parc éclaté par unité) ; stock en PL compté comme dispo\n- BL SAGE sans CDC (comptoir) impossibles dans BLG ; dans les flux on considère une CDC au jour du BL ; les BL SAGE se retrouvent dans BLG comme mouvements à la date du BL ; lien BL ↔ facture via le n° de BL des lignes de facture ; lignes SAGE d'information (PAIEMENT, FEDEX, REF…) non reprises ; lignes BLG à référence vide (sous-totaux) ignorées"
  },
  {
    "slug": "references-penurie",
    "titre": "Références en pénurie",
    "description": "Écran « Références en pénurie » (/stock/penurie) et règle de période figée d'appro pour les alertes sur les CDC",
    "aliases": [
      "références en pénurie",
      "/stock/penurie",
      "période figée",
      "prochaine dispo"
    ],
    "contenu": "- Liste des références en pénurie avec date de prochaine dispo (≠ aujourd'hui), pour ne plus promettre de dates intenables\n- Prochaine dispo = projection stock actuel + CDC à livrer + CDF en cours ; filtre pour les appros (comprendre pourquoi l'appro n'est pas lancé ou arrive tard)\n- Règle : si la date souhaitée par le client est au-delà du délai minimum d'appro fournisseur (hors période figée), pas d'alerte — un nouvel appro peut couvrir\n- Contexte oct. 2026 : demande en forte hausse, stocks bas, ruptures R/O et certains groupes extérieurs / UI gainables ; besoin d'une vision dispo vs portefeuille vs prévisions, d'outils commerciaux (substitution, décalage, discours, priorisation) et d'une routine anti-pénurie\n- Vue mensuelle octobre → mars (/stock/penurie/mensuel) : arrivages, commandes fermes, fermes non tenables, stock manquant ; bouton ferme / prévisionnel (100 % N-1, ou 121 % R/O et 191 % R/R)"
  },
  {
    "slug": "refonte-droits-ecrans",
    "titre": "Droits des écrans (can_xxx)",
    "description": "Droits can_xxx de l'app — affectation des écrans aux utilisateurs et périmètres",
    "aliases": [
      "refonte des can_",
      "droits écrans",
      "affectation des écrans",
      "can_xxx",
      "autorisations"
    ],
    "contenu": "- Refonte des droits (27/10/2026) : can_appro (appro / pénurie / projection), can_superuser (indicateurs, analyse IA, performance, cycle de synchro, statistiques), can_projetblg (bloc Projet BLG), can_paiement (retards de paiement), can_stocks (écrans stock consultation), can_financement, can_dashboard, can_autorisation (administration)\n- Droits dans user_page_access (par utilisateur) et access_profiles (profils, profils complémentaires) ; un droit admin peut venir du profil « Administrateur »\n- Périmètre utilisateur : allowed_agences + allowed_departements + allowed_collaborateurs (cumulatifs) ; un utilisateur restreint voit les pièces des clients dont il est le représentant actuel sur la fiche client (my_allowed_tiers_set)\n- Arborescence des écrans dans lib/navigation.ts (blocs → pages, droits)"
  },
  {
    "slug": "regles-gestion",
    "titre": "Règles de gestion transverses",
    "description": "Règles métier CEGECLIM transverses — CA et représentant (règle B NON AFFECTE), périmètres, agence, dispo à date, vocabulaire stock",
    "aliases": [
      "règles de gestion",
      "règle B",
      "NON AFFECTE",
      "périmètre collaborateur",
      "dispo à date",
      "stock projeté"
    ],
    "contenu": "- CA d'un client = au représentant de sa fiche client (ref_tiers.representant, demain salesperson BLG), pas à celui de la pièce\n- Règle B (20/09/2026) : clients « NON AFFECTE » ou à représentant vide → CA réparti selon le représentant (VL_RENOM) porté par le document de vente ; client partagé compté 1 fois chez chaque collaborateur qui l'a facturé ; un collaborateur restreint ne voit que ses pièces sur un client partagé ; même repli sur devis / CDC / BL ; fonctions collab_effectif, tiers_non_affecte\n- Filtre agence = agence rattachée sur la fiche collaborateur (ref_collaborateurs), pas celle de la fiche tiers ; vocabulaire des agences = celui des collaborateurs (LAROCHELLE, PERIGUEUX, GDS COMPTES, SAV/JMLADEUIX, NON AFFECTE…)\n- Périmètre « fiche client actuelle » : un utilisateur restreint voit toutes les pièces des clients dont il est aujourd'hui le représentant ; RLS via my_allowed_tiers_set() ; les vues sont security_invoker\n- Dispo à date : quantité promissible à une date = point bas du stock projeté (stock + entrées CDF − besoins CDC, chacun à sa date) entre la date demandée et la fin du délai d'appro ; une CDC due au-delà du délai d'appro ne bloque pas le stock\n- Vocabulaire stock : « Qté dispo pour nouvelles CDC avec livraison d'ici à », « CDC à livrer d'ici à », « CDF à recevoir d'ici à », « Stock Sage − PL »\n- Ventes déduites dans le calcul de besoin = réservé SAGE (sto_res) du dépôt FMS ; encours fournisseurs BLG + CDC à livrer ; date de livraison CDF lue dans les commentaires BLG si non saisie\n- Stratégies d'appro fournisseur : Long terme (CBN externalisé IA, Hitachi), Au fil de l'eau (CBN mensuel BLG), Contremarque, A la demande, Urgence (tables appro_fournisseur_strategie, appro_parametres, appro_article_stock_min) ; stock min = μ×L/30 + z×σ×√(L/30) sur 12 mois de sorties BL\n- Reconstruction du stock / CDC servies avant leur tour : file des promesses par date de livraison puis antériorité ; verdicts OK / INTENABLE / CREE_RETARD (get_stock_reconstruction) ; écran Disponibilité par groupe d'articles (stock_groupes_articles, get_stock_groupe_disponibilite)\n- Retards de paiement : export compta « Qui vous doit quoi » importé (retards_paiement_clients, v_retards_paiement_actuel)"
  },
  {
    "slug": "requeteur-metier",
    "titre": "Requêteur métier",
    "description": "Écran « Requêteur » (/admin/requeteur) — requêtes à la volée tournées métier",
    "aliases": [
      "Requêteur",
      "requêteur métier",
      "/admin/requeteur",
      "écran de requête à la volée"
    ],
    "contenu": "- Requêtes à la volée simples : choix des champs et filtres, alerte si trop lourde, liste triable, filtrable, export Excel ; tourné métier, pas technique\n- Test d'acceptation : Laure produit seule la liste des BL créés du jour (agence, client, CDC, dépôt, nb lignes, valeur, représentant, dates BL et CDC)\n- Décliné pour les commerciaux dans [[analyse-ventes]] (factures, devis, familles macro, top articles)"
  },
  {
    "slug": "reunion-piliers",
    "titre": "Réunion des Piliers",
    "description": "Réunion mensuelle des Piliers de CEGECLIM et rubrique « Réunion Piliers / Feuille de route » (/piliers)",
    "aliases": [
      "Réunion Piliers",
      "Piliers",
      "Feuille de route",
      "/piliers"
    ],
    "contenu": "- Réunion des responsables (« Piliers ») environ une fois par mois sur une journée ; météo puis revue des actions\n- Membres : Jean-Marc (DG), Gracien (créateur, à la retraite, donne son avis), Laetitia (RH & Finance), Laure (Log / ADV / SI & Communication), Philippe (SAV et technique), Gilarno (PV), Stéphane (directeur, nord Aquitaine), Julien (Achat / Appro & Prescription), Arnaud (« électron libre » : compagnon, process, routines)\n- Rubrique réservée : infos, actions, sujets, projets, porteurs, prochaine update, priorisation, marquage « impacte le CA »\n- Lignes d'action ajoutables à la volée pendant la météo ; sujet « action » rattaché au membre concerné ; un rédacteur par réunion ; clôture seulement si les sujets sont tranchés et priorisés ; réunion rouvrable ; tâches avec commentaire, capture ou fichier depuis le compte rendu"
  },
  {
    "slug": "schema-flux-donnees",
    "titre": "Schéma des flux de données",
    "description": "Architecture des flux de données du compagnon (sources → Supabase → Vercel) et supervision dans Admin",
    "aliases": [
      "schéma des flux",
      "architecture du compagnon",
      "supervision des flux",
      "schéma Admin",
      "flux de données"
    ],
    "contenu": "- Sources : Sirene, ADEME, RGE, compagnie maritime, SAGE, Hitachi E-Parts (Hi-Parts), BLG, saisies ou imports manuels\n- Schéma dans l'administration avec, par bloc et flux, volumétrie, date/heure de dernière mise à jour et code couleur d'état\n- Bandes horizontales par couche : sources ; Supabase (données de base, puis données calculées et fréquences) ; Vercel (blocs)"
  },
  {
    "slug": "stock-agence",
    "titre": "Analyse stock agence / MIN-MAX",
    "description": "Analyse du stock des agences (/stock/analyse-agence) — réappro MYSTOCK depuis FMS, MIN/MAX par dépôt, références remplacées",
    "aliases": [
      "analyse stock agence",
      "stock Anglet",
      "/stock/analyse-agence",
      "MIN MAX"
    ],
    "contenu": "- Analyse à partir des ventes départ dépôt (test Anglet)\n- Références MYSTOCK réapprovisionnées en agence depuis FMS 2 fois par semaine ; stock agence = 1 semaine de délai ; pics de ventes départ agence → stock MIN\n- Décider de stocker ou non, proposer MIN/MAX, valeur du sur-stock, références à ne plus stocker / à stocker\n- Le stock agence sert les ventes quasi immédiates : décision fondée sur les ventes issues d'un BL sans commande ou d'une commande de moins de 10 jours\n- MIN/MAX figés par dépôt, recalculés sur demande ; extraction pour BLG (ID BLG, mise à 0 des références sortantes, nom du dépôt en 1re colonne, 2e feuille ID BLG, blocage appro, référence remplaçante), tous dépôts hors FMS\n- Ventes d'une référence remplacée comptées sur la remplaçante ; obsolète sans CDF ouverte et sans blocage → blocage appro Compagnon + « remplacé par » ; obsolète sans stock société → plus de MIN/MAX\n- Dispo à terme comparé au MIN : seulement les CDC à livrer sous 21 jours ; sans MIN/MAX et insuffisant : quantité restant à sourcer (transfert si MYSTOCK, sinon achat ou transfert inter-dépôt)"
  },
  {
    "slug": "suivi-agences-objectifs",
    "titre": "Mes agences / Mes commerciaux, contrats d'objectifs",
    "description": "Suivi agences/commerciaux (/suivi-agences), contrats d'objectifs (/objectifs/contrats), règles de primes et d'impayés",
    "aliases": [
      "Mes agences / Mes commerciaux",
      "suivi agences commerciaux",
      "/suivi-agences",
      "objectifs commerciaux",
      "contrats d'objectifs"
    ],
    "contenu": "- Suivi agences/collaborateurs : CA facturé, évolution vs N-1, croix de positionnement trimestrielle (ralentissement signalé par couleur), fiche détail avec marge, familles des objectifs, profil CA clients, créations de comptes\n- Comparaison à l'entreprise « hors SAV & JM LADEUIX et CVC » (CVC = un client) ; chiffres « hors statistique : exclus »\n- Primes de l'année N payées en avril N+1 ; objectif « zéro impayé > 45 jours » ; prime versée par défaut chaque mois ≈ 80 % du résultat N-1 ; marge suivie mensuellement\n- Agence avec un seul commercial : il reprend les objectifs de l'agence ; objectif agence = somme des objectifs des contrats de ses collaborateurs ; objectifs nombre de clients par tranche de CA 12 mois glissants = type d'objectif individuel\n- Contrats d'objectifs : le commercial voit sa fiche sans la modifier ; la direction modifie et évalue les primes qualitatives ; objectif CA perso ou CA agence ; date de fin de contrat arrête calculs et avances ; primes familles et taux de transformation automatiques ; taux de transformation des devis calculé à 60 jours\n- Import / export Excel normé des contrats (avenants, copie 2027)\n- Accès : /suivi-agences et /objectifs/contrats réservés à Stéphane C., Jean-Marc L., Laetitia C. et Arnaud"
  },
  {
    "slug": "taches-affectation",
    "titre": "Tâches et affectation",
    "description": "Todo List façon Trello, affectation des tâches, groupes, équipes et règles de visibilité",
    "aliases": [
      "affectation des tâches",
      "Assignée à",
      "groupes de tâches",
      "alerte tâche affectée",
      "Todo List"
    ],
    "contenu": "- « Assignée à » en liste déroulante (fiche client mobile) ; à la modification d'une date de livraison ou d'un devis, choisir directement à qui affecter la tâche générée ; échéance par défaut = fin de semaine\n- Groupes d'affectation proposés en premier ; tous les membres voient la tâche, le premier qui la traite la fait disparaître chez les autres ; alerte bandeau (violet) quand une tâche m'est affectée\n- Todo List façon Trello (vues Tableur / Planning / Colonnes) ; champs category_id, team_id, concerned_person (« Personne concernée » ≠ « Confiée à ») ; tables todo_categories, todo_teams, todo_team_members gérées par l'Administrateur\n- Visibilité : une tâche est visible seulement si créée par moi, confiée à moi, ou rattachée à une équipe dont je suis membre — pour tous les profils\n- Tâche avec un client et sans catégorie → « Affectées à 1 client »"
  },
  {
    "slug": "tarifs-fournisseurs",
    "titre": "Tarifs fournisseurs",
    "description": "Écran « Tarifs fournisseurs » (/stock/tarifs-fournisseurs) — prix d'achat SAGE et comparaison des propositions de tarif, remises Hitachi BLG",
    "aliases": [
      "Tarifs fournisseurs",
      "/stock/tarifs-fournisseurs",
      "propositions de tarif",
      "comparaison tarifs"
    ],
    "contenu": "- Afficher les prix d'achat actuels (paliers) et injecter un Excel ou PDF de proposition de tarif ; comparaison immédiate, évolution %, conséquences en € sur la masse d'achat annuelle ; coef de calcul du PV client ; base SAGE\n- Par défaut seulement les articles appariés avec des achats ; liste fournisseurs triable par désignation ou code ; séparation achats FMS / agences\n- BLG HITACHI : remises par famille paramétrées dans BLG selon le type de commande ; prix public Cegeclim = prix tarif × 1 (prix public SAGE injecté dans le prix tarif BLG)\n- Types de commande Stock / Réapprovisionnement / Urgent : Réappro = remise par famille pour toutes les références ; Stock = containers Asie, remise limitée aux références achetables en Asie (familles HIT R/R UI Mono/Multi/TripleC, R/R UE Mono, R/R UE Multi, Chauffe Eau Thermo entières ; Accessoires en exception par référence)"
  },
  {
    "slug": "vision-one-page",
    "titre": "Vision ONE PAGE",
    "description": "Écran « Vision ONE PAGE » (/tableaux-de-bord/vision-tci) — version à widgets, graphes familles, agenda/todo",
    "aliases": [
      "Vision ONE PAGE",
      "vision-tci",
      "Vision TCI"
    ],
    "contenu": "- Version à widgets officielle depuis le 10/11/2026 ; disposition d'Arnaud imposée à tous\n- Graphes par type de document (BL, Factures, CDC, Devis) : Mensuel (barre N-1 fine), Cumulé, Base 100 mensuelle ; portefeuille CDC hebdo empilé par famille ; métriques Jour / MTD / YTD avec évolution N-1\n- Graphes sur les 2/3 gauche, agenda et todo compacts à droite tenant sur une hauteur d'écran\n- Clic : CDC / BL / Factures → Focus mensuel ; Devis → analyse des devis ; portefeuille → Portefeuille livraison\n- RPC get_vision_tci_kpi ; BL via get_vision_tci_bl_journalier réécrite en PL/pgSQL (plan générique figé d'une fonction SQL = timeout)\n- Réaffectation de clients à un commercial : l'historique suit le représentant actuel de la fiche client ; le commercial ne voit que ses clients"
  }
]
