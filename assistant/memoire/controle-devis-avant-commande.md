---
titre: Quand puis-je livrer ? — contrôle devis avant commande
description: Écran de contrôle d'un devis ou d'une liste d'articles avant création de la commande (date de livraison au plus tôt, écarts de tarif, articles obsolètes)
aliases: [contrôle devis, transformation devis en commande, date au plus tôt, simulateur de commande, Quand puis-je livrer]
---
- Problème : commandes créées (saisie directe Sage → BLG, ou devis transformé en tout ou partie) avec des dates de livraison impossibles ; le contrôle des dates interdites ([[dates-livraison-interdites]]) est du rétroviseur
- Problème 2 : devis anciens (6 à 8 mois) dont le PUMP / tarif de base a beaucoup évolué (ex. cuivre)
- Écran très simple : n° de devis (ou liste) → chaque ligne avec dispo (de suite ou date au plus tôt, via le stock projeté), contrôle ligne à ligne, date au plus tôt du devis en en-tête ; désélection de lignes ou de blocs (les blocs sont séparés par des lignes de commentaire ; ordre des lignes importé depuis septembre)
- Signaler références en blocage appro / obsolètes et écarts de tarif de base (pas les remises) : écarts > 10 % et > 10 € sur la ligne, en % et en valeur, manque à gagner sur la différence réelle remisée
- Même écran pour une nouvelle commande : coller une liste articles + quantités ou importer/photographier une commande ; même mécanique, résultat instantané
- Règle de dispo : projection get_stock_dispo_nouvelle_commande_v2 (première date avec au moins 1 pièce + quantité promettable) ; si insuffisant, afficher aussi la date de la quantité complète ; sinon date au délai d'appro du fournisseur BLG
- Code couleur : vert = dispo, orange = dispo à date future, rouge = commande d'appro à passer ; mettre en lumière la référence limitante ; dates pertinentes (éviter qu'un petit produit à 180 j devienne limitant)
- Contexte : ~10 M€ de CDC à livrer en portefeuille, beaucoup mal datées, qui mangent la dispo ; pas d'alerte sur les commandes mal datées, seulement « commande d'appro à passer »
- Accès : mini bloc très visible sur l'accueil nommé « Quand puis-je livrer ? » ; à terme aussi dans le mobile et remontée dans BLG
- Analyse demandée (21/11/2026) : sur un an, hors Hitachi, références dont le prix de vente évolue de plus de 10 % entre devis → CDC et CDC → BL (CDC créées > 1 mois avant le BL), avec manque à gagner
