---
titre: Organisation du transport
description: Écran « Organisation du transport » (pavé Logistique, /logistique/transport) et portail transporteur — BL à préparer de tous les dépôts, tournées, enlèvements en agence, contraintes de livraison
aliases: [organisation du transport, tournées transport, portail transporteur, contraintes de livraison, /logistique/transport]
---
- Écran alimenté par BLG : BL de tous les dépôts par défaut (sélection de plusieurs dépôts possible), statut « À préparer » et non organisés par défaut ; case « inclure les statuts déjà livrés » pour les BL repris de SAGE
- Par BL : n°, statut transport court, statut BLG, dates de création / planifiée / demandée / enlèvement et dépôt, tags, transporteur, client, agence, adresse de livraison (et si ≠ adresse client), dimensionnement des palettes, consigne de livraison, nb de palettes, métrage plancher, nb lignes, CDC, contact, poids, volume
- Nb de palettes et métrage lus dans le commentaire interne du BL (« 2 x 80*120 »), sinon estimés (≈) ; les pavés portent sur les BL cochés, à défaut sur la liste
- Transporteur = champ « Transporteur » du BL dans BLG ; « à renseigner » s'il est vide (le planning BLG ne suffit pas)
- Tags GTA / GTB / GEZE : tag saisi dans le Compagnon, sinon tag BLG, sinon commentaire interne ; les tags posés sur les BL dans BLG ne sont pas encore synchronisés
- Tournées par tag et date planifiée : max 500 km (paramétrable), 5h45 de route, métrage ≤ porteur hayon ; au-delà, un client est proposé en affrètement ; un BL au départ d'une agence ajoute un arrêt « Enlèvement » avant sa livraison
- Validation = code tournée + PDF et Excel ; le PDF contient une synthèse puis une page par BL avec réserves et signatures (expéditeur, transporteur, destinataire : nom, date, heure) ; portail transporteur (code d'accès) pour saisir les RDV et télécharger les mêmes documents
- Onglet « Contraintes de livraison » : téléphone, horaires et accès par client et par lieu, saisis ou importés d'Excel, rattachés au n° de client BLG par rapprochement (à vérifier en cas de doute) ; ils s'ajoutent à la consigne des BL du client (liste, tournée, PDF, Excel, portail), pas aux tournées déjà validées
