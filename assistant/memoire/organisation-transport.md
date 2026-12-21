---
titre: Organisation du transport
description: Écran « Organisation du transport » (pavé Logistique, /logistique/transport) et portail transporteur — tournées depuis FMS
aliases: [organisation du transport, tournées transport, portail transporteur, /logistique/transport]
---
- Écran alimenté par BLG, BL au départ de FMS (filtre FMS par défaut), par défaut les BL à préparer non encore organisés
- Par BL : n°, statut, dates de création / livraison demandée / planifiée, transporteur, adresse de livraison (et si ≠ adresse client), poids, volume, nb lignes, CDC liée, client, tags, agence, date d'enlèvement, contact, commentaire interne séparé en « consigne de livraison » et « dimensionnement des palettes »
- Tournées selon les TAG des BL pour respecter la date : max 500 km (paramétrable), 5h45 de route (Google Maps), métrage ≤ porteur hayon ; au-delà d'un camion, proposer en affrètement le client qui pénalise le plus la tournée
- Validation = code tournée + PDF et Excel pour le transporteur ; portail transporteur (code d'accès) pour saisir les RDV négociés avec chaque client
- En prod les BL BLG sont des reprises ; l'environnement de test BLG a des BL plus complets
