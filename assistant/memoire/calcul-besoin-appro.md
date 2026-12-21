---
titre: Calcul de besoin - Appro
description: Écran « Calcul de besoin - Appro » (/stock/calcul-besoin) — choix d'Arnaud sur transferts entre dépôts, contremarques et filtres
aliases: [calcul de besoin, /stock/calcul-besoin, Action dépôts, transferts agence FMS]
---
- Filtre Famille macro et filtre MyStock OUI / NON / tous à la place de « MYSTOCK actives » (23/10/2026)
- Une CDC non couverte doit faire apparaître l'action à mener — transfert depuis une agence, transfert inter-agences, ou appro contremarque pour une référence non MYSTOCK
- Transferts agence → FMS : douteux pour les grosses rotations (un réappro sera lancé de toute façon) ; pertinents pour les références sans réappro fournisseur avant longtemps ; règle : transfert seulement si le besoin tombe avant la prochaine réception fournisseur ou s'il n'y a pas de réappro proche
- Protection de l'agence cédante : lui laisser 3 mois de couverture de ses propres sorties
- Délais articles Hitachi (23/11/2026, périmètre Hitachi seulement) : références vues dans une CDF BLG Hitachi « CONT… » des 9 derniers mois = 180 j ; autres références Hitachi actives avec tag BLG « FMS » = 90 j, sans tag FMS = 20 j ; ces délais servent aussi au contrôle « Quand puis-je livrer ? » quand un nouvel appro est nécessaire
