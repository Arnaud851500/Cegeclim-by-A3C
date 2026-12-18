---
titre: Import SAGE par lot (publication atomique)
description: Import SAGE → Supabase en publication atomique par lot — import VPS, sage.import_lots, badge de fraîcheur, horaires
aliases: [publication atomique SAGE, import par lot, sage.import_lots, get_sage_import_statut]
---
- 20/10/2026 : stock et dispo affichés faux car lus pendant une synchronisation → publication atomique par lot (migration 20261020f, script VPS import-sage-from-storage.ts) ; get_sage_import_statut() affiché dans l'app (badge de fraîcheur)
- 20261020g : groupe stock/CDF/portefeuille/entêtes obligatoire, seuil de baisse 90 % sur le portefeuille (facturation de fin de mois), heure de publication réelle ; admin-command-listener.ts relit les commandes en attente ; synchros planifiées restantes 08h10 et 14h10, la publication de lot fait la synchro
- Imports d'activité SAGE dans la journée vers 8h, 10h, 12h, 16h, 18h puis 21h
- 20261130z : un lot soumis orphelin ne bloque plus les imports suivants (blocage du 28/11 16:05)
- 30/11/2026 : la publication des lots faisait planter l'instance Supabase (2 Go) → instance passée à 4 Go ; réflexion sur l'actualisation des agrégats avec BLG (mises à jour toutes les 5 min)
- Incident VPS diagnostiqué et rattrapé manuellement (cycle de synchro manqué, août 2026)
