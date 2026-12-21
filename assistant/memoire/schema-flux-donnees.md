---
titre: Schéma des flux de données
description: Architecture des flux de données du compagnon (sources → Supabase → Vercel) et supervision dans Admin
aliases: [schéma des flux, architecture du compagnon, supervision des flux, schéma Admin, flux de données]
---
- Sources : Sirene, ADEME, RGE, compagnie maritime, SAGE, Hitachi E-Parts (Hi-Parts), BLG, saisies ou imports manuels
- Schéma dans l'administration avec, par bloc et flux, volumétrie, date/heure de dernière mise à jour et code couleur d'état
- Bandes horizontales par couche : sources ; Supabase (données de base, puis données calculées et fréquences) ; Vercel (blocs)
