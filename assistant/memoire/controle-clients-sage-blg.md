---
titre: Clients SAGE / BLG
description: Écran « Clients SAGE / BLG » (Projet BLG) — règles de comparaison (encours, représentant, adresses, téléphones, filtres par défaut)
aliases: [Clients SAGE / BLG, contrôle cohérence client, /controle-sage-blg/clients]
---
- app/controle-sage-blg/clients/page.tsx ; s'ouvre directement sur l'onglet Comparaison, filtres par défaut enregistrables pour écarter les faux positifs (25/11/2026)
- Encours autorisé : BLG ne peut pas porter 0 ; une valeur BLG vide, 0, 0,1 ou 1 face à 0 dans SAGE = OK
- Représentant : « DCAZES Jérémy » (SAGE) et « Jérémy CAZES-CARRERE » (BLG) sont le même collaborateur ; commercial vide dans BLG = mise à jour non faite dans BLG
- Adresse de livraison principale : même n° d'adresse (li_principal SAGE ↔ mainDelivery BLG) = identique quel que soit le libellé ; n° différent = écart ; n° absent d'un côté = partiel
- Téléphone comparé sur les 9 derniers chiffres (indicatifs et zéro national retirés, plusieurs numéros SAGE séparés par / acceptés)
- Table controle_champ_maitre : champs déclarés « BLG maître » exclus de la comparaison
- Liens BLG prod : https://app.blgcloud.com/dakar-11/?app/crm/company/<crm_id># (crm_id = blg.partner_base_partner.crm_id ; ref_tiers.blg_id_tiers = partner_id numérique)
