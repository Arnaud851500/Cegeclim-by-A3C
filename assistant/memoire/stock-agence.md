---
titre: Analyse stock agence / MIN-MAX
description: Analyse du stock des agences (/stock/analyse-agence) — réappro MYSTOCK depuis FMS, MIN/MAX par dépôt, références remplacées
aliases: [analyse stock agence, stock Anglet, /stock/analyse-agence, MIN MAX]
---
- Analyse à partir des ventes départ dépôt (test Anglet)
- Références MYSTOCK réapprovisionnées en agence depuis FMS 2 fois par semaine ; stock agence = 1 semaine de délai ; pics de ventes départ agence → stock MIN
- Décider de stocker ou non, proposer MIN/MAX, valeur du sur-stock, références à ne plus stocker / à stocker
- Le stock agence sert les ventes quasi immédiates : décision fondée sur les ventes issues d'un BL sans commande ou d'une commande de moins de 10 jours
- MIN/MAX figés par dépôt, recalculés sur demande ; extraction pour BLG (ID BLG, mise à 0 des références sortantes, nom du dépôt en 1re colonne, 2e feuille ID BLG, blocage appro, référence remplaçante), tous dépôts hors FMS
- Ventes d'une référence remplacée comptées sur la remplaçante ; obsolète sans CDF ouverte et sans blocage → blocage appro Compagnon + « remplacé par » ; obsolète sans stock société → plus de MIN/MAX
- Dispo à terme comparé au MIN : seulement les CDC à livrer sous 21 jours ; sans MIN/MAX et insuffisant : quantité restant à sourcer (transfert si MYSTOCK, sinon achat ou transfert inter-dépôt)
