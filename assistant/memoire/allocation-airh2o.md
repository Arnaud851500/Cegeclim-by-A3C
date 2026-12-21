---
titre: Allocation AirH2O 600 / 800
description: Écran « Allocation AirH2O 600 / 800 » (/stock/allocation-airh2o) — règles d'accès et de calcul fixées par Arnaud
aliases: [Allocation AirH2O, allocation R/O, /stock/allocation-airh2o]
---
- Règle d'accès (26/10/2026) : les 4 utilisateurs de la liste nominative can_allocation_ro modifient les colonnes Allocation ; les utilisateurs can_dashboard ouvrent uniquement la vue de l'agence qui leur est rattachée (tous les collaborateurs de l'agence), en lecture
- Vision figée au 26/10/2026 : A attribuer = Dispo + Arrivage 2026 + BL et PL créés depuis le 26/10 ; contrôle par agence : BL/PL depuis 26/10 + CDC Liv 2026 ≤ Allocation 2026
- Les CDC à livrer en 2027 sont livrables au plus tôt le 31/03/2027 : le stock et les CDF de 2026 sont répartis en allocations 2026 (on peut quand même décider de garder du stock sur certaines références)
- Partie AirH2O 800 masquée pour tous sauf les 4 personnes qui saisissent les allocations ; les autres collaborateurs ont l'info dans les équivalences R/O
- 30/11/2026 : l'écran doit se mettre à jour au même rythme que les imports d'activité SAGE (8h, 10h, 12h, 16h, 18h…), pas une fois par jour
- 20/12/2026 : vue « Allocation T1 2027 » (bascule dans le tableau) — arrivages janv./févr./mars, CDC à livrer en janv./févr./mars par agence, allocation par agence de la part des nouvelles CDF (table stock_alloc_ro_periode, période 2027-T1) ; A attribuer T1 = reste 2026 non attribué + arrivages janv.–mars ; contrôle : CDC janv.+févr.+mars ≤ allocation T1
