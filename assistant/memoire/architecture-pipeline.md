---
titre: Architecture et pipeline de données
description: Pipeline SAGE et BLG → Supabase (VPS, pg_cron, synchros), tables et vues clés, jobs admin
aliases: [pipeline, import SAGE, synchro, VPS, pg_cron, sync_sage_to_activite_tables]
---
- SAGE 100 SQL Server (SRV-CEGE-SQL-20\ENTREPRISE) → exports CSV PowerShell (TSE) → Supabase Storage → script VPS Node.js import-sage-from-storage.ts (~/sage-import, systemd sage-import.timer) → schéma sage → fonctions de synchro pg_cron (sync_sage_to_activite_tables, ~6 min) vers les tables métier ; voir [[import-sage-par-lot]]
- Tables SAGE importées : facture_du_jour (DP_VENTES / DP_VENTES_LIGNES), devis_hier_aujourdhui, activite_non_facturee, bdcf (CDF ouvertes, type 12), stock_depot (sto_qte, sto_res, sto_qtemini/maxi), tiers, tiers_complet, contact, nomenclature, article, article_fournisseur…
- Tables métier : facture_lignes (CA facturé), activite_lignes / activite_entete (CDC, PL, BL non facturés), devis_lignes, ref_tiers (fiche client, representant, blg_id_tiers), ref_collaborateurs (agence du collaborateur), ref_articles, synthese_multi_clients_cache (SMC), indicateur_flux_articles_mensuel, indicateur_cycle_documents, caches Focus mensuel
- BLG : rôle Postgres blg_sync sur le VPS (user blgsync, sync.js 03:00, sync_business.js 03:30) vers le schéma blg (partner_base_partner, article_part, article_part_stock, sale_quote, movement_movement, invoice_invoice_line…) ; vues v_appro_cdf_entete / v_appro_cdf_lignes / v_appro_bl / v_appro_faf_lignes ; liens BLG prod https://app.blgcloud.com/dakar-11/?app/…
- Jobs admin : admin_background_jobs dépilée chaque minute par pg_cron (process_admin_background_jobs) ; admin_vps_commands écoutée par le VPS (Realtime) pour déclencher imports / synchros
- Facturation SAGE faite en lot en fin de mois (≈ 94 % du CA d'août daté du 31/08) ; octobre 2024 jamais chargé dans facture_lignes
- Rapports mensuels PDF Entreprise + agences générés sur le VPS le 5 (Documents › Rapport d'activité)
