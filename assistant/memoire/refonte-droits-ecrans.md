---
titre: Droits des écrans (can_xxx)
description: Droits can_xxx de l'app — affectation des écrans aux utilisateurs et périmètres
aliases: [refonte des can_, droits écrans, affectation des écrans, can_xxx, autorisations]
---
- Refonte des droits (27/10/2026) : can_appro (appro / pénurie / projection), can_superuser (indicateurs, analyse IA, performance, cycle de synchro, statistiques), can_projetblg (bloc Projet BLG), can_paiement (retards de paiement), can_stocks (écrans stock consultation), can_financement, can_dashboard, can_autorisation (administration)
- Droits dans user_page_access (par utilisateur) et access_profiles (profils, profils complémentaires) ; un droit admin peut venir du profil « Administrateur »
- Périmètre utilisateur : allowed_agences + allowed_departements + allowed_collaborateurs (cumulatifs) ; un utilisateur restreint voit les pièces des clients dont il est le représentant actuel sur la fiche client (my_allowed_tiers_set)
- Arborescence des écrans dans lib/navigation.ts (blocs → pages, droits)
