---
titre: Vision ONE PAGE
description: Écran « Vision ONE PAGE » (/tableaux-de-bord/vision-tci) — version à widgets, graphes familles, agenda/todo
aliases: [Vision ONE PAGE, vision-tci, Vision TCI]
---
- Version à widgets officielle depuis le 10/11/2026 ; disposition d'Arnaud imposée à tous
- Graphes par type de document (BL, Factures, CDC, Devis) : Mensuel (barre N-1 fine), Cumulé, Base 100 mensuelle ; portefeuille CDC hebdo empilé par famille ; métriques Jour / MTD / YTD avec évolution N-1
- Graphes sur les 2/3 gauche, agenda et todo compacts à droite tenant sur une hauteur d'écran
- Clic : CDC / BL / Factures → Focus mensuel ; Devis → analyse des devis ; portefeuille → Portefeuille livraison
- RPC get_vision_tci_kpi ; BL via get_vision_tci_bl_journalier réécrite en PL/pgSQL (plan générique figé d'une fonction SQL = timeout)
- Réaffectation de clients à un commercial : l'historique suit le représentant actuel de la fiche client ; le commercial ne voit que ses clients
