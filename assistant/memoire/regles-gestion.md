---
titre: Règles de gestion transverses
description: Règles métier CEGECLIM transverses — CA et représentant (règle B NON AFFECTE), périmètres, agence, dispo à date, vocabulaire stock
aliases: [règles de gestion, règle B, NON AFFECTE, périmètre collaborateur, dispo à date, stock projeté]
---
- CA d'un client = au représentant de sa fiche client (ref_tiers.representant, demain salesperson BLG), pas à celui de la pièce
- Règle B (20/09/2026) : clients « NON AFFECTE » ou à représentant vide → CA réparti selon le représentant (VL_RENOM) porté par le document de vente ; client partagé compté 1 fois chez chaque collaborateur qui l'a facturé ; un collaborateur restreint ne voit que ses pièces sur un client partagé ; même repli sur devis / CDC / BL ; fonctions collab_effectif, tiers_non_affecte
- Filtre agence = agence rattachée sur la fiche collaborateur (ref_collaborateurs), pas celle de la fiche tiers ; vocabulaire des agences = celui des collaborateurs (LAROCHELLE, PERIGUEUX, GDS COMPTES, SAV/JMLADEUIX, NON AFFECTE…)
- Périmètre « fiche client actuelle » : un utilisateur restreint voit toutes les pièces des clients dont il est aujourd'hui le représentant ; RLS via my_allowed_tiers_set() ; les vues sont security_invoker
- Dispo à date : quantité promissible à une date = point bas du stock projeté (stock + entrées CDF − besoins CDC, chacun à sa date) entre la date demandée et la fin du délai d'appro ; une CDC due au-delà du délai d'appro ne bloque pas le stock
- Vocabulaire stock : « Qté dispo pour nouvelles CDC avec livraison d'ici à », « CDC à livrer d'ici à », « CDF à recevoir d'ici à », « Stock Sage − PL »
- Ventes déduites dans le calcul de besoin = réservé SAGE (sto_res) du dépôt FMS ; encours fournisseurs BLG + CDC à livrer ; date de livraison CDF lue dans les commentaires BLG si non saisie
- Stratégies d'appro fournisseur : Long terme (CBN externalisé IA, Hitachi), Au fil de l'eau (CBN mensuel BLG), Contremarque, A la demande, Urgence (tables appro_fournisseur_strategie, appro_parametres, appro_article_stock_min) ; stock min = μ×L/30 + z×σ×√(L/30) sur 12 mois de sorties BL
- Reconstruction du stock / CDC servies avant leur tour : file des promesses par date de livraison puis antériorité ; verdicts OK / INTENABLE / CREE_RETARD (get_stock_reconstruction) ; écran Disponibilité par groupe d'articles (stock_groupes_articles, get_stock_groupe_disponibilite)
- Retards de paiement : export compta « Qui vous doit quoi » importé (retards_paiement_clients, v_retards_paiement_actuel)
