---
titre: Contrôle stock FMS / MyStock
description: Contrôle de cohérence stock dépôt FMS (Sage) vs image MyStock du prestataire FMS — stock reconstitué
aliases: [contrôle MyStock, stock reconstitué FMS, écarts Sage MyStock]
---
- FMS (plateforme logistique) envoie une image de son stock MyStock, comparée au stock Sage du dépôt FMS
- ~99 % des écarts viennent du décalage de synchronisation (BL passés entre-temps), contrôle fait à J+1/J+2 ; les mouvements Sage n'ont qu'une date, pas d'heure
- L'image MyStock = stock de fin de journée J, après réceptions et expéditions du jour
- Injecter un fichier MyStock daté et obtenir les écarts sur un stock Sage reconstitué ; écran rattaché au droit can_appro
