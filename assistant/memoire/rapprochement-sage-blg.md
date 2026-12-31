---
titre: Rapprochement SAGE ↔ BLG
description: Nettoyage avant bascule BLG — rapprochement SAGE ↔ BLG des stocks par dépôt, CDF et CDC, règles d'écart
aliases: [rapprochement SAGE BLG, /rapprochement-sage-blg, nettoyage SAGE BLG, Portefeuille BLG SAGE]
---
- Écran « Rapprochement SAGE-BLG » supprimé du compagnon le 31/12/2026 : renvoyer vers « Portefeuille BLG – SAGE » et « Stock & PUMP SAGE – BLG »
- Comparer stocks dépôt par dépôt, CDF et CDC dans SAGE et BLG ; identifier vite le type d'écart et comment nettoyer
- Écarts connus : lignes soldées / supprimées dans SAGE non remontées dans BLG ; statuts (en cours BLG / finalisé SAGE) ; comparaison des entêtes séparée de celle des lignes
- Articles « Matériel » BLG : repris à la bascule en éclatant les quantités en pièces (n° de série factice) ; d'ici là comparer au stock pièce BLG
- Filtre « archivée BLG » oui / non / tous
- Objectif : chaque matin, le portefeuille BLG colle au portefeuille SAGE de la veille au soir (correction manuelle quotidienne dans BLG). Une CDC en PL / BL non facturé encore ouverte dans BLG = décalage temporel, pas un écart ; ouverte dans BLG mais sortie du portefeuille SAGE = vrai écart
- « Portefeuille BLG ↔ SAGE » = écran unique de rapprochement (commandes terminées BLG encore ouvertes SAGE, PL / BL / BR sans CDC) ; volet Achats avec les CDF terminées dans BLG ayant un reliquat (cas CDF017410)
- Encours autorisé et assurance crédit lus sur la division « CEGECLIM (siège) » de la fiche client BLG ; côté BLG 0, 0,1 ou vide = 0 SAGE
- Tracer et dater les suppressions / modifications de CDC dans le portefeuille SAGE pour voir celles non répercutées dans BLG
- Bascule fin d'année : fichier xlsx d'import du stock SAGE (codes dépôts BLG, Parc / Matériel, réf + réf fournisseur + ID BLG, Parc éclaté par unité) ; stock en PL compté comme dispo
- BL SAGE sans CDC (comptoir) impossibles dans BLG ; dans les flux on considère une CDC au jour du BL ; les BL SAGE se retrouvent dans BLG comme mouvements à la date du BL ; lien BL ↔ facture via le n° de BL des lignes de facture ; lignes SAGE d'information (PAIEMENT, FEDEX, REF…) non reprises ; lignes BLG à référence vide (sous-totaux) ignorées
