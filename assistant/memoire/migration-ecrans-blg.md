---
titre: Migration des écrans vers BLG
description: Migration progressive de l'alimentation des écrans opérationnels de SAGE (imports VPS) vers BLG, écran par écran — règles de dépôt, d'agence, de représentant
aliases: [migration BLG, alimentation BLG, bascule des écrans, zéro changement utilisateur]
---
- Objectif (16/11/2026) : alimenter petit à petit les écrans opérationnels (CA, stocks, projections…) par les données BLG ; à la bascule, mêmes informations et mêmes valeurs, zéro changement utilisateur ; les imports SAGE via VPS seront arrêtés, imports BLG plus fréquents
- Point d'appui : l'écran « flux de données » de l'administration (sources, fréquences, traitements, vues, pages)
- Premier périmètre : tuiles « BL du jour » et « Création des CDC » de Vision One Page ; un BL créé sans CDC alimente aussi la valeur CDC du jour
- Dans BLG le dépôt n'est porté que par les lignes de mouvement (BL) ; l'en-tête de commande porte l'établissement émetteur (ex. CEGECLIM (Mérignac))
- Règle de dépôt : ligne de CDC livrée → dépôt de la ligne de BL ; ligne sans BL → dépôt de la ligne de CDC s'il existe ; sinon dépôt de l'établissement émetteur
- Demain, rattachement d'une commande à une agence via l'établissement émetteur en en-tête (plus via l'agence du commercial) ; commandes BLG émises par FMS corrigées par Arnaud
- CA d'un représentant : commercial de la fiche client BLG (interlocuteur « salesperson ») ; client « NON AFFECTE » → représentant porté sur la facture (règle B)
- Écart CA HT BLG > SAGE sur les mêmes factures : frais de port (9 €) en pied de facture SAGE et D3E
