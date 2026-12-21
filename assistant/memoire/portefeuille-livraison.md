---
titre: Portefeuille de commandes clients
description: Écran « Portefeuille de commandes » (/portefeuille-livraison) — V2 officielle depuis le 25/11/2026, couverture stock des CDC
aliases: [Portefeuille cde, portefeuille de commandes, portefeuille livraison, CDC à livrer]
---
- V2 : KPI réduits avec info-bulles, synthèse repliée, sélection par défaut sur les 2 prochains mois, recherche libre, fenêtre par commande avec les lignes en souci en premier ; export Excel et suivi des frais de port
- Une seule pastille « Date interdite à traiter » (clic : horizon 3 mois, tableau filtré) ; garder l'historique des dates de livraison des commandes
- Règle CEGECLIM : un BL créé sans commande client qui prend du stock est interdit
- Couverture stock : vues v_portefeuille_couverture_stock / v_couverture_stock_receptions (statuts COUVERT / COUVERT_PAR_RECEPTION / RECEPTION_TARDIVE / RUPTURE) ; stock global tous dépôts, besoins servis par date de livraison puis date de création, CDF en retard ou sans date = dispo demain ; CDC > 180 j et CDF > 365 j ignorées (appro_parametres)
- Alerte « Commande non complète à la date de livraison client » (clé NON_SERVABLE, ?couverture=non-servable) : chercher une substitution, déprioriser une autre commande, contacter le client
