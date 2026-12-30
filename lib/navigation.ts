// ============================================================================
// lib/navigation.ts — Source unique de l'arborescence de l'intranet
// ----------------------------------------------------------------------------
// ÉVOLUTION (2026-09-15) : la navigation desktop reprend l'expérience mobile
// (blocs colorés). Tous les écrans sont regroupés ici en « blocs », chaque bloc
// portant 1..n pages. Ce fichier est consommé par :
//   - app/accueil/page.tsx        : grille de blocs + panneau des pages du bloc
//   - components/ClientRootShell  : bouton MENU, volet « Arborescence », titre
//                                   de page, contrôle d'accès (/unauthorized)
// Pour ajouter un écran : une ligne dans le bon bloc, rien d'autre à toucher.
//
// ÉVOLUTION (2026-09-16) : « Mes clients » réduit à Prospects / Clients (carte),
// Suivi multi clients et Vision client 360 (les deux derniers sortis de « Mon
// activité ») ; Liste globale (/clients) reste uniquement sous Admin ; Clients
// CEGECLIM et Suivi prospects retirés de l'arborescence ; bloc « Mes tâches /
// Mes RDV » = Todo List + Agenda (+ Documents).
// ÉVOLUTION (2026-10-04) : « Calcul de besoin - Appro » (/stock/calcul-besoin)
// ajouté en tête du bloc Stocks & logistique.
// ÉVOLUTION (2026-10-09) : nouveau bloc « Mes agences / Mes commerciaux » =
// Suivi agences – commerciaux (/suivi-agences, nouvel écran) + Objectifs
// (/objectifs, droit can_objectifs des profils).
// ÉVOLUTION (2026-10-13) : Suivi agences – commerciaux ouvert par le droit
// dédié can_suivi_agences (coché dans /autorisation) ; le périmètre agence /
// collaborateur de l'utilisateur est appliqué par les RPC de l'écran
// (migration 20261013_suivi_agences_droit_perimetre.sql).
// ÉVOLUTION (2026-10-24) : « Allocation AirH2O 600 / 800 » (/stock/allocation-airh2o),
// droit nominatif can_allocation_ro (lib/allocationRo.ts + table stock_alloc_ro_acces).
// ÉVOLUTION (2026-10-26) : entrée de menu « Allocation AirH2O 600 / 800 »
// rattachée au droit can_dashboard (au lieu de can_allocation_ro).
// 21/12/2026 : écran « Plan d’expédition FMS » supprimé (nettoyage, sans usage) ; la vue agence reste.
// ÉVOLUTION (2026-11-04) : « Plan d’expédition FMS » (/stock/plan-expedition-fms) ajouté sous
// Portefeuille commandes fournisseurs (droit can_superuser ; page et RPC réservées à Arnaud).
// ÉVOLUTION (2026-11-19) : « Tarifs fournisseurs » (/stock/tarifs-fournisseurs, can_appro) — tarif d'achat SAGE
// et comparaison des propositions de tarif déposées. Migration 20261119e_tarifs_fournisseurs.sql.
// ÉVOLUTION (2026-11-20) : « Engagement Hitachi » ouvert au profil Direction, au profil « Piliers et
// visu large » et aux membres des Piliers (droit calculé can_engagement_hitachi, rpc
// hitachi_engagement_autorise) ; règles de rattachement modifiables par Arnaud seul.
// ÉVOLUTION (2026-11-19) : « Engagement Hitachi » (/stock/engagement-hitachi), droit can_superuser,
// page et RPC réservées à Arnaud (hitachi_engagement_autorise). Migration 20261119_engagement_hitachi.sql.
// ÉVOLUTION (2026-11-05) : « Plan d’expédition – vue agence » (/stock/plan-expedition-fms/agences), même droit.
// ÉVOLUTION (2026-12-03) : « Organisation du transport » (/logistique/transport) ajouté sous
// Stocks & logistique (côté SQL : transport_peut_organiser). Depuis le 23/12/2026 : droit dédié
// can_transport (profil « Organisation du transport »). Migration 20261223d_droit_organisation_transport.sql.
// ÉVOLUTION (2026-11-08) : la vue agence rejoint le tronc commun Stocks & logistique (can_stocks :
// TCI/TCS, TCS, Logistique), limitée au périmètre agence / collaborateur de l'utilisateur.
// Migration 20261108_plan_expedition_vue_agence_tronc_commun.sql.
// ÉVOLUTION (2026-10-23) : « Portefeuille commandes fournisseurs » (/stock/portefeuille-cdf)
// ajouté sous Calcul de besoin - Appro (droit can_stocks).
// ÉVOLUTION (2026-10-21) : « Pénuries – vue mensuelle » (/stock/penurie/mensuel)
// ajoutée sous Références en pénurie (même droit can_activites).
// ÉVOLUTION (21/12/2026) : « Stocks & logistique » rangé en deux sous-chapitres
// (Général / Appro & Log, champ section) dans l'ordre demandé par Arnaud ;
// « Engagement Hitachi » (contrat Hitachi) déplacé dans « Mes agences / Mes
// commerciaux » ; « Portefeuille de commandes » renommé « Portefeuille de
// livraisons (clients) ».
// ÉVOLUTION (2026-10-21) : « Équivalences R/O AirH2O » (/stock/equivalences-ro),
// backups d'anciennes générations par glisser-déposer (table stock_equivalences).
// ÉVOLUTION (2026-10-27) : refonte des droits (classeur refonte_droits_ecrans) —
// nouveaux droits can_appro (écrans appro / pénurie / projection), can_superuser
// (indicateurs, analyse IA, performance, cycle de synchro, statistiques),
// can_projetblg (bloc Projet BLG), can_paiement (MAJ retards paiement) ;
// can_stocks = écrans stock consultation (portefeuille cde, équivalences,
// allocation, stocks, analyse dépôt). Migration 20261027_refonte_droits_ecrans.sql.
// ÉVOLUTION (2026-10-29) : « Activité SAGE – statuts BLG » (/controle-sage-blg/activite-sage-blg)
// ajouté au bloc Projet BLG (droit can_projetblg). Migration 20261029_activite_sage_blg_statuts.sql.
// ÉVOLUTION (2026-10-30) : « Portefeuille BLG – SAGE » (/controle-sage-blg/portefeuille-blg-sage),
// bloc Projet BLG (can_projetblg). Migration 20261029d_portefeuille_blg_sage.sql.
// ÉVOLUTION (2026-12-14) : « Encours clients BLG » (/controle-sage-blg/encours-clients), bloc Projet BLG
// (can_projetblg). Migrations 20261214_encours_client_blg.sql et 20261214b_encours_client_blg_rpc.sql.
// ÉVOLUTION (2026-12-21) : « Consommation IA » (/admin/consommation-ia, can_autorisation) ajouté au bloc Admin —
// journal ia_usage des appels Claude et OpenAI (voix), migration 20261221_consommation_ia.
// ÉVOLUTION (2026-11-16) : « Requêteur » (/admin/requeteur, can_autorisation) ajouté au bloc Admin —
// requêtes métier à la volée avec alerte de requête lourde et export Excel (migration 20261116c_requeteur_metier.sql).
// ÉVOLUTION (2026-12-04) : « Démarrage BLG – tickets » (/demarrage-blg) ajouté au bloc Projet BLG,
// ouvert à tout utilisateur connecté (pas d'accessKey) ; le support démarrage (can_projetblg,
// admins, intervenants déclarés) traite les tickets. Migration 20261204c_demarrage_blg_tickets.sql.
// « Démarrage BLG – monitoring » (/demarrage-blg/monitoring, can_projetblg ; la RPC exige aussi le
// support démarrage). Migration 20261204d_demarrage_blg_monitoring.sql.
// ÉVOLUTION (2026-12-08) : écrans de démarrage BLG sortis du bloc Projet BLG vers un bloc « Démarrage BLG »
// (droit dédié can_demarrage_blg ; tickets toujours ouverts à tous). Migration 20261208b_droit_demarrage_blg.sql.
// ÉVOLUTION (2026-11-15) : « Flux de données » (/admin/flux-donnees, can_autorisation) ajouté au bloc Admin —
// schéma en couches sources → Supabase → Vercel avec état des synchronisations (migration 20261115a_admin_flux_donnees.sql).
// ÉVOLUTION (2026-11-01) : « Inventaire – pilotage achats » (/stock/inventaire, can_appro) et
// « Inventaire – saisie dépôt » (/stock/inventaire/saisie, can_stocks, dépôt de l'agence).
// Migration 20261101_inventaire_annuel.sql.
// ÉVOLUTION (2026-11-26) : V2 de la saisie validée (saisies par équipe cumulées, tri famille, feuille
// portrait — migration 20261126_inventaire_saisies_equipes.sql) ; la page de test saisie-bis est supprimée.
// ÉVOLUTION (2026-11-12) : « Contrôle stock FMS – MyStock » (/stock/controle-mystock, can_appro) :
// image MyStock de fin de journée J comparée au stock SAGE FMS de fin de J (photo quotidienne).
// Migrations 20261112a_stock_depot_snapshot_journalier.sql et 20261112b_controle_stock_mystock.sql.
// ÉVOLUTION (2026-11-02) : nouveau bloc « Hotline technique » (SAV PV / thermique) :
// console d'appel et tickets (can_hotline), éditeur de diagnostic et statistiques
// (can_hotline_expert). Migration 20261102_hotline_technique.sql.
// ÉVOLUTION (2026-11-26) : « Analyse des ventes & devis » (/analyse-ventes) ajouté au bloc Mon activité —
// droit dédié can_analyse_ventes (+ can_voir_marge pour la marge). Migration 20261126d_analyse_ventes_devis.sql.
// ÉVOLUTION (2026-12-10) : « Construction du budget » (/budget) ajouté au bloc Mes agences / Mes
// commerciaux, droit can_contrats_objectifs (direction), verrouillé en base par budget_peut_acceder.
// Migration 20261210_budget_construction.sql.
// ÉVOLUTION (2026-11-25) : « Contrats d’objectifs » sort du droit can_dashboard → droit dédié
// can_contrats_objectifs (profils Direction et Administrateur), verrouillé aussi en base (obj_peut_lire).
// ÉVOLUTION (2026-11-03) : « Contrats d’objectifs » (/objectifs/contrats) ajouté au bloc
// Mes agences / Mes commerciaux (menu sous can_dashboard ; lecture / écriture contrôlées
// en base par obj_peut_lire / obj_peut_modifier). Migration 20261103_contrats_objectifs.sql.
// ÉVOLUTION (2026-11-03, suite) : l'écran Objectifs (/objectifs) est retiré du menu — les
// objectifs du suivi agences / commerciaux viennent désormais des contrats d'objectifs
// (get_suivi_objectifs, migration 20261103f). La page reste ouvrable par URL.
// ÉVOLUTION (2026-11-03, suite) : « Activité SAGE – statuts BLG » retiré du menu — son périmètre
// (commandes terminées dans BLG encore ouvertes dans SAGE, PL / BL / BR sans CDC) est repris par
// « Portefeuille BLG – SAGE » (migration 20261103_portefeuille_blg_sage_terminees_sans_cdc.sql).
// La page reste ouvrable par URL.
// ÉVOLUTION (2026-11-03, suite) : nouveau bloc « Guides BLG » (/guides-blg, droit can_guides_blg) —
// chapitres HTML des modes opératoires BLG Cloud déposés tels quels (migration 20261103g_guides_blg.sql).
// ÉVOLUTION (2026-11-15) : le bloc « Guides BLG » devient « Guide utilisateur Compagnon & BLG » :
// sa fenêtre propose le guide BLG (/guides-blg) ou le guide du compagnon (/guides-compagnon,
// chapitres HTML rangés par pavé dans guides-compagnon/<id du pavé>/, migration
// 20261115a_guides_compagnon.sql). Même droit can_guides_blg pour les deux.
// ÉVOLUTION (2026-11-19) : nouveau bloc « Réunion Piliers / Feuille de route » (/piliers) —
// réservé aux membres de la réunion mensuelle des Piliers (droit calculé can_piliers =
// membre actif de piliers_membres, rpc piliers_suis_membre ; RLS côté base).
// Migration 20261119a_reunion_piliers.sql.
// ÉVOLUTION (2026-11-20) : « Quand puis-je livrer ? » (/quand-livrer, can_stocks) en tête de
// Stocks & logistique — contrôle avant commande d'un devis ou d'une liste collée (date au plus
// tôt par ligne, référence limitante, sommeil, écarts de tarif / PR). Aussi en raccourci sur
// l'accueil PC et mobile. Migration 20261120c_quand_puis_je_livrer.sql.
// ÉVOLUTION (2026-12-07) : « Contrôle des transferts agence » (/stock/controle-transferts,
// can_appro) — demande de transfert FMS → agence (PDF SAGE, capture ou liste) confrontée à la
// dispo FMS et aux commandes clients agence / FMS. Migration 20261207d_controle_transferts_agence.sql.
// ÉVOLUTION (2026-12-15) : « Bridge CA hors stat » (/bridge-ca) ajouté au bloc Mon activité — droit
// calculé can_bridge_ca (liste nominative ecrans_reserves 'bridge_ca' : Laetitia C. et Arnaud).
// Migration 20261215b_bridge_ca_hors_stat.sql.
// ÉVOLUTION (2026-12-23) : « Stocks bis (données BLG) » (/stock/bis, can_projetblg) dans le bloc
// Projet BLG : bascule de SAGE vers BLG, chaque écran est d'abord proposé en version bis.
// Migrations 20261223e_source_blg_domaine_stock.sql et 20261223f_ecran_stocks_source_blg.sql.
// Puis « Quand puis-je livrer ? bis » (/quand-livrer/bis) : 20261223g_quand_livrer_source_blg.sql.
// ÉVOLUTION (2026-12-24) : « Références en pénurie bis » et « Contrôle des transferts bis » :
// 20261224a_penurie_transferts_source_blg.sql. Puis « Analyse stock dépôt bis » et « Calcul de
// besoin bis » : 20261224b_stock_agence_calcul_besoin_source_blg.sql.
// ÉVOLUTION (2026-12-27) : commandes clients, BL, commandes fournisseurs et dates interdites lus dans
// BLG par toutes les pages bis ; ajout de « Portefeuille de livraisons bis » (/portefeuille-livraison/bis).
// Migration 20261227b_commandes_source_blg.sql.
// Le bloc « Mes alertes » de l'accueil n'est pas ici : il n'a pas de page, il
// ouvre le Centre d'alertes (components/AlertsContext.tsx + ClientRootShell).

// ============================================================================

import type { AccessRights } from '@/components/AccessContext'
import type { DomaineDonnees } from '@/lib/sourcesBlg'

export type MenuAccessKey = Exclude<
  keyof AccessRights,
  | 'allowed_scopes'
  | 'allowed_agences'
  | 'allowed_collaborateurs'
  | 'allowed_departements'
  | 'allowed_codes_postaux'
  | 'display_name'
  | 'default_landing_page'
  | 'profile_id'
  | 'profile_code'
  | 'profile_name'
  | 'show_alert_cerfa_ko'
  | 'show_alert_cdc_liv_avant_2026'
  | 'show_alert_controle_frais_port'
  | 'show_alert_capacite_gaz'
  | 'show_alert_todo'
  | 'show_alert_data_coherence'
  | 'show_alert_dates_interdites'
  | 'can_change_scope'
  | 'can_voir_marge'
>

export type NavPage = {
  /** Libellé affiché dans le bloc et le volet (sans numérotation). */
  label: string
  path: string
  /** Droit requis. Absent = visible pour tout utilisateur connecté. */
  accessKey?: MenuAccessKey
  /** Titre affiché dans le bandeau quand la page est active (repli : label). */
  activeLabel?: string
  /** Une phrase, affichée sous le libellé dans le panneau du bloc. */
  description?: string
  /** (21/12/2026) Sous-chapitre dans le bloc : un intertitre est affiché
   * devant la première page de chaque sous-chapitre (ex. « Général »). */
  section?: string
  /** (23/12/2026) Domaines de données lus par l'écran, une fois celui-ci
   * rebranché sur les vues SAGE / BLG : pilote le logo BLG du bandeau. */
  domaines?: DomaineDonnees[]
}

export type NavBloc = {
  id: string
  label: string
  subtitle: string
  /** Emoji, même registre que MobileHome (utilisé seul dans le volet
   * Arborescence et le fil d'Ariane). */
  icon: string
  /** Emojis affichés côte à côte sur le bloc de l'accueil quand le bloc
   * regroupe plusieurs univers (ex. tâches + agenda). Repli : [icon]. */
  icons?: string[]
  /** Dégradé du bloc (haut → bas), charte mobile. */
  gradient: [string, string]
  /** Fond du carré icône. */
  iconBg: string
  /** (10/12/2026) Écran ouvert directement au clic sur le bloc de l'accueil,
   * à la place du panneau listant les écrans (ex. carte du démarrage BLG). */
  entree?: string
  pages: NavPage[]
}

export const ACCUEIL_PATH = '/accueil'

// ----------------------------------------------------------------------------
// Arborescence
// ----------------------------------------------------------------------------
export const NAV_BLOCS: NavBloc[] = [
  {
    id: 'piliers',
    label: 'Réunion Piliers / Feuille de route',
    subtitle: 'Actions, décisions, sujets entre deux réunions',
    icon: '🏛️',
    icons: ['🏛️', '🧭'],
    gradient: ['#7A5EA8', '#4A3870'],
    iconBg: 'rgba(255,255,255,0.18)',
    pages: [
      { label: 'Réunion Piliers / Feuille de route', path: '/piliers', activeLabel: 'Réunion Piliers / Feuille de route', accessKey: 'can_piliers', description: 'Déroulé de la réunion (météo, revue des actions, nouveaux sujets, communication), feuille de route partagée et sujets à remonter entre deux réunions — réservé aux membres.' },
    ],
  },
  {
    id: 'activite',
    label: 'Mon activité',
    subtitle: 'Devis · CDC · BL · Factures · Marge',
    icon: '📊',
    gradient: ['#245A9E', '#173B6C'],
    iconBg: 'rgba(255,255,255,0.18)',
    pages: [
      { label: 'Vision ONE PAGE', path: '/tableaux-de-bord/vision-tci', domaines: ['devis', 'cdc_bl', 'factures', 'referentiels'], accessKey: 'can_dashboard', description: 'Synthèse TCI en une page : commandes, livraisons, facturation, marge.' },
      { label: 'Activité quotidienne', path: '/focus_mensuel2', domaines: ['devis', 'cdc_bl', 'factures', 'referentiels'], accessKey: 'can_dashboard', description: 'Focus mensuel jour par jour, faits marquants et projection de CA.' },
      { label: 'Tableaux de bord', path: '/atelier-analyse', accessKey: 'can_autorisation', description: 'Atelier d’analyse et tableaux de bord personnalisables.' },
      { label: 'Analyse devis', path: '/cycle-documents', domaines: ['devis', 'cdc_bl', 'factures', 'referentiels'], accessKey: 'can_dashboard', description: 'Cycle des documents et transformation des devis.' },
      { label: 'Bridge CA hors stat', path: '/bridge-ca', activeLabel: 'Bridge CA hors stat', accessKey: 'can_bridge_ca', description: 'Passage du CA facturé hors stat exclu au CA hors stat inclus sur une période : BFA, refacturations interco et éléments exceptionnels, avec le détail des factures.' },
      { label: 'Analyse des ventes & devis', path: '/analyse-ventes', accessKey: 'can_analyse_ventes', description: 'CA et quantités par client, famille macro, famille ou article sur une période (factures, BL, CDC ou devis), top N, sous-totaux et export Excel.' },
      { label: 'Courbes de flux', path: '/approvisionnements', domaines: ['devis', 'cdc_bl', 'factures', 'referentiels'], accessKey: 'can_dashboard', description: 'Courbes Devis – CDC – BL – Factures dans le temps.' },
      { label: 'Activités – CA', path: '/activites', accessKey: 'can_activites', description: 'Suivre les activités et les indicateurs de chiffre d’affaires.' },
      { label: 'Indicateurs', path: '/indicateurs', accessKey: 'can_superuser', description: 'Principaux indicateurs de performance (commerce, services, coûts, stocks).' },
      { label: 'Analyse IA', path: '/atelier-analyse/assistant', accessKey: 'can_superuser', description: 'Assistant d’analyse conversationnel sur les données de l’activité.' },
      { label: 'Indicateurs (pilotage)', path: '/Indicateurs', accessKey: 'can_superuser', description: 'Vue pilotage des indicateurs, réservée aux super-utilisateurs.' },
    ],
  },
  {
    id: 'clients',
    label: 'Mes clients',
    subtitle: 'Prospects, suivi multi clients, vision 360',
    icon: '👥',
    gradient: ['#4E7A2A', '#2F5219'],
    iconBg: 'rgba(255,255,255,0.18)',
    pages: [
      { label: 'Prospects / Clients', path: '/carte', accessKey: 'can_carte', description: 'Liste et carte des prospects et clients pour les analyses géographiques et le suivi commercial.' },
      { label: 'Suivi multi clients', path: '/synthese_multi_clients', domaines: ['devis', 'cdc_bl', 'factures', 'referentiels'], accessKey: 'can_dashboard', description: 'Tableau comparatif client par client sur l’année et en cumul.' },
      { label: 'Vision client 360', path: '/vision-client', domaines: ['devis', 'cdc_bl', 'factures', 'referentiels'], activeLabel: 'Vision client', accessKey: 'can_dashboard', description: 'Fiche complète d’un client : historique, documents, retards de paiement.' },
    ],
  },
  {
    id: 'agences-commerciaux',
    label: 'Mes agences / Mes commerciaux',
    subtitle: 'Suivi du CA, positionnement, objectifs',
    icon: '🏢',
    icons: ['🏢', '🎯'],
    gradient: ['#2D6F86', '#18465A'],
    iconBg: 'rgba(255,255,255,0.18)',
    pages: [
      { label: 'Suivi agences – commerciaux', path: '/suivi-agences', activeLabel: 'Suivi agences – commerciaux', accessKey: 'can_suivi_agences', description: 'CA facturé N-2 / N-1 / N par agence et collaborateur, évolution vs N-1 et vs entreprise, croix de positionnement trimestrielle, fiche détaillée — limité aux agences / collaborateurs autorisés.' },
      { label: 'Construction du budget', path: '/budget', activeLabel: 'Construction du budget', accessKey: 'can_budget', description: 'Budget de CA de l’année suivante par famille : atterrissage de l’année (facturé, expédié, reste à sortir), évolution à ISO périmètre, agences, résorption du carnet de commandes, nouveaux départements, grands comptes, puis budget achats et part Hitachi. Scénarios partagés.' },
      { label: 'Budget par familles BLG', path: '/budget/familles-blg', activeLabel: 'Budget par familles BLG', accessKey: 'can_budget', description: 'Le même budget (atterrissage, ventes, stock, achats, historique) présenté par famille et sous-famille BLG, pour chaque scénario enregistré, avec export Excel. Les hypothèses se règlent dans Construction du budget.' },
      { label: 'Contrats d’objectifs', path: '/objectifs/contrats', activeLabel: 'Contrats d’objectifs', accessKey: 'can_contrats_objectifs', description: 'Contrat d’objectifs signé par chaque commercial : objectif CA, commission sur marge, avances, primes annuelles. Le commercial voit sa fiche ; la direction modifie, évalue et importe le classeur.' },
      { label: 'Engagement Hitachi', path: '/stock/engagement-hitachi', domaines: ['cdc_bl', 'cdf', 'factures', 'referentiels'], activeLabel: 'Engagement Hitachi', accessKey: 'can_engagement_hitachi', description: 'Objectifs annuels Hitachi (annexe 6) : CA et quantités par gamme, situation à date en achats (reçu + ferme) et en ventes (BL + CDC à livrer), vue annexe 6 — Direction et Piliers.' },
    ],
  },
  {
    id: 'territoire',
    label: 'Territoire',
    subtitle: 'Régions, départements, agences',
    icon: '🗺️',
    gradient: ['#236B54', '#154536'],
    iconBg: 'rgba(255,255,255,0.18)',
    pages: [
      { label: 'Région – Département', path: '/territoire', activeLabel: 'Région-Dépt.', accessKey: 'can_territoire', description: 'Territoires, potentiels PAC et attractivité par département et par région.' },
      { label: 'Agences', path: '/agences', accessKey: 'can_agences', description: 'Agences, effectifs, surfaces, rattachements et caractéristiques principales.' },
      { label: 'Cartographie', path: '/cartographie', accessKey: 'can_cartographie', description: 'Représentation géographique des données sur fond de carte.' },
    ],
  },
  {
    id: 'taches',
    label: 'Mes tâches / Mes RDV',
    subtitle: 'À traiter en priorité, agenda, documents',
    icon: '✅',
    icons: ['✅', '📅'],
    gradient: ['#A5482A', '#6E2E19'],
    iconBg: 'rgba(255,255,255,0.18)',
    pages: [
      { label: 'Todo List', path: '/todo', accessKey: 'can_todo', description: 'Créer, suivre et mettre à jour les tâches.' },
      { label: 'Agenda', path: '/agenda', accessKey: 'can_dashboard', description: 'Planning des rendez-vous, comptes rendus, dictée vocale et recherche de documents.' },
      { label: 'Documents', path: '/documents', accessKey: 'can_documents', description: 'Documents, dossiers et pièces partagées selon les droits attribués.' },
    ],
  },
  {
    id: 'logistique',
    label: 'Stocks & logistique',
    subtitle: 'Portefeuille, projection, dépôts',
    icon: '📦',
    gradient: ['#8B8767', '#5E5A44'],
    iconBg: 'rgba(255,255,255,0.18)',
    pages: [
      { section: 'Général', label: 'Quand puis-je livrer ?', path: '/quand-livrer', domaines: ['stock', 'cdc_bl', 'cdf', 'devis', 'referentiels'], activeLabel: 'Quand puis-je livrer ?', accessKey: 'can_stocks', description: 'Avant de créer la commande : date de livraison au plus tôt d’un devis (par bloc) ou d’une liste d’articles collée / photographiée, référence limitante, articles en sommeil, écarts de tarif et de PR.' },
      { section: 'Général', label: 'Portefeuille de livraisons (clients)', path: '/portefeuille-livraison', domaines: ['stock', 'cdc_bl', 'cdf', 'referentiels'], activeLabel: 'Portefeuille de livraisons (clients)', accessKey: 'can_stocks', description: 'CDC à livrer, contrôle des frais de port, couverture stock.' },
      { section: 'Général', label: 'Stocks', path: '/stock', domaines: ['stock', 'cdc_bl', 'cdf', 'referentiels'], accessKey: 'can_stocks', description: 'Consultation des stocks (FMS et Agences), stocks prévisionnels et visu des dates de disponibilité .' },
      { section: 'Général', label: 'Références en pénurie', path: '/stock/penurie', domaines: ['stock', 'cdc_bl', 'cdf', 'referentiels'], activeLabel: 'Références en pénurie', accessKey: 'can_appro', description: 'Prochaine date de dispo pour une nouvelle commande client (stock, CDC, CDF, délai d’appro) — vue commandes clients et vue appro.' },
      { section: 'Général', label: 'Allocation AirH2O 600 / 800', path: '/stock/allocation-airh2o', domaines: ['stock', 'cdc_bl', 'cdf', 'factures', 'referentiels'], activeLabel: 'Allocation AirH2O 600 / 800', accessKey: 'can_stocks', description: 'Groupes AirH2O 600 / 800 T3,5 à 6 : dispo, arrivages, CDC et BL par agence, reste à attribuer et allocations par agence (vue complète réservée ; droit de profil « Allocation AirH2O » = vue de son agence, en lecture).' },
      { section: 'Général', label: 'Analyse Stock Depot', path: '/stock/analyse-agence', domaines: ['stock', 'cdc_bl', 'cdf', 'factures', 'referentiels'], accessKey: 'can_stocks', description: 'Analyse stock Dépot, proposition MIN / MAX ' },
      { section: 'Général', label: 'Inventaire – saisie dépôt', path: '/stock/inventaire/saisie', activeLabel: 'Inventaire – saisie', accessKey: 'can_stocks', description: 'Saisie des comptages de votre dépôt (1er, 2e, 3e) par équipe, quantités cumulées entre équipes, tri alpha ou famille, impression de la liste à compter, intégration des feuilles scannées.' },
      { section: 'Appro & Log', label: 'Calcul de besoin - Appro', path: '/stock/calcul-besoin', domaines: ['stock', 'cdc_bl', 'cdf', 'factures', 'referentiels'], activeLabel: 'Calcul de besoin - Appro', accessKey: 'can_appro', description: 'Propositions de commande fournisseur par article, paramètres d’appro, conso retenue et écrêtage des ventes exceptionnelles.' },
      { section: 'Appro & Log', label: 'Contrôle des transferts agence', path: '/stock/controle-transferts', domaines: ['stock', 'cdc_bl', 'cdf', 'referentiels'], activeLabel: 'Contrôle des transferts agence', accessKey: 'can_appro', description: 'Demande de transfert FMS → agence (PDF du mouvement SAGE, capture d’écran ou liste) : dispo FMS immédiate ou date de première dispo, commandes clients à livrer depuis l’agence et depuis FMS (30 j / total), décision proposée par ligne.' },
      { section: 'Appro & Log', label: 'Portefeuille commandes fournisseurs', path: '/stock/portefeuille-cdf', domaines: ['stock', 'cdc_bl', 'cdf', 'referentiels'], activeLabel: 'Portefeuille commandes fournisseurs', accessKey: 'can_appro', description: 'CDF ouvertes : alertes containers (n°, suivi bateau, marge), sans AR, CDF attendues par des CDC à faire confirmer, dates dépassées.' },
      { section: 'Appro & Log', label: 'Pénuries – vue mensuelle', path: '/stock/penurie/mensuel', domaines: ['stock', 'cdc_bl', 'cdf', 'factures', 'referentiels'], activeLabel: 'Pénuries – vue mensuelle', accessKey: 'can_appro', description: 'Octobre → mars : arrivages, commandes fermes, commandes non tenables et solde projeté, en ferme ou avec prévisions (N-1 × coef.), par référence ou en quantité pertinente, avec courbes.' },
      { section: 'Appro & Log', label: 'Équivalences articles', path: '/stock/equivalences', domaines: ['stock', 'cdc_bl', 'cdf', 'referentiels'], activeLabel: 'Équivalences articles', accessKey: 'can_stocks', description: 'Références de remplacement par référence demandée (toutes familles), classées par rang, avec commentaire et dispo de chacune ; proposées dans « Quand puis-je livrer ? ». Saisie : droits Appro ou Administrateur.' },
      { section: 'Appro & Log', label: 'Équivalences R/O AirH2O', path: '/stock/equivalences-ro', domaines: ['stock', 'cdc_bl', 'cdf', 'factures', 'referentiels'], activeLabel: 'Équivalences R/O AirH2O 600 / 800', accessKey: 'can_stocks', description: 'Groupes AirH2O 600 / 800 par taille et par usage (S, S + ECS, Combi, monobloc H) : solution actuelle et solutions d’anciennes générations en stock, composant limitant, quantité réalisable et écart de prix, en glisser-déposer.' },
      { section: 'Appro & Log', label: 'Tarifs fournisseurs', path: '/stock/tarifs-fournisseurs', activeLabel: 'Tarifs fournisseurs', accessKey: 'can_appro', description: 'Prix d’achat actuels SAGE (paliers, coef., PV) et comparaison immédiate des propositions de tarif déposées (Excel, CSV, PDF) : évolution % et impact € sur la masse d’achat annuelle.' },
      { section: 'Appro & Log', label: 'Organisation du transport', path: '/logistique/transport', activeLabel: 'Organisation du transport', accessKey: 'can_transport', description: 'BL BLG au départ de FMS à organiser : dates, adresses, poids, volume, métrage, consignes ; propositions de tournées porteur hayon par tag et date (500 km, 5h45 de route, paramétrables), affrètement du client le plus pénalisant, validation avec code tournée, PDF / Excel et portail transporteur pour les RDV.' },
      { section: 'Appro & Log', label: 'Inventaire – pilotage achats', path: '/stock/inventaire', activeLabel: 'Inventaire – pilotage', accessKey: 'can_appro', description: 'Inventaire de fin d’année : listes par dépôt (familles, fournisseurs), avancement, écarts au PUMP, 2e / 3e comptage, validation, PDF et Excel pour SAGE.' },
      { section: 'Appro & Log', label: 'Reconstitution Stock', path: '/stock/reconstruction', domaines: ['stock', 'cdc_bl', 'cdf', 'factures', 'referentiels'], accessKey: 'can_appro', description: 'Reconstruction du stock projeté et vérification des promesses.' },
      { section: 'Appro & Log', label: 'Vision dispo par groupe d article', path: '/stock/groupes', domaines: ['stock', 'cdc_bl', 'cdf', 'referentiels'], accessKey: 'can_appro', description: 'Visibilité de la dispo à venir et des livraisons possibles.' },
      { section: 'Appro & Log', label: 'Contrôle stock FMS – MyStock', path: '/stock/controle-mystock', activeLabel: 'Contrôle stock FMS – MyStock', accessKey: 'can_appro', description: 'Image de stock MyStock du prestataire FMS comparée au stock SAGE du dépôt FMS de fin de journée J : écarts, BL du jour, valeur, suivi des écarts.' },
      { section: 'Appro & Log', label: 'Plan d’expédition – vue agence', path: '/stock/plan-expedition-fms/agences', domaines: ['stock', 'cdc_bl', 'cdf', 'referentiels'], activeLabel: 'Plan d’expédition – vue agence', accessKey: 'can_stocks', description: 'Par agence (commercial) : commandes rangées par dépôt de départ, frise des livraisons avec GE / UI / palettes, manques et complétude, glisser-déposer date ou dépôt, scission des envois — limité aux agences de l’utilisateur.' },
      { section: 'Appro & Log', label: 'Projection stock', path: '/stocks-disponibilites2', domaines: ['stock', 'cdc_bl', 'cdf', 'factures', 'referentiels'], accessKey: 'can_appro', description: 'Stock projeté par référence, hypothèses mensuelles et substitutions.' },
    ],
  },
  {
    id: 'financement',
    label: 'Financement',
    subtitle: 'Dossiers CEE et aides financières',
    icon: '💶',
    gradient: ['#1F5A46', '#0E2A22'],
    iconBg: 'rgba(217,182,92,0.22)',
    pages: [
      { label: 'Creation Dossier', path: '/financement/dossiers/nouveau', activeLabel: 'Creation d un nouveau dossier', accessKey: 'can_financement', description: 'Création d un dossier' },
      { label: 'Parcours des dossiers CEE', path: '/financement', accessKey: 'can_financement', description: 'Tableau de bord des dossiers par étape : prêt, à corriger, bloqué.' },
      { label: 'Contrôle des pièces (IA)', path: '/financement/controle-pieces', activeLabel: 'Contrôle des pièces CEE', accessKey: 'can_financement', description: 'Vérification assistée des pièces et de la note de dimensionnement.' },
      { label: 'Import des dossiers (Notion)', path: '/financement/import', activeLabel: 'Import des dossiers CEE', accessKey: 'can_financement', description: 'Import d’un export CSV Notion : création des dossiers, avec suppression préalable des dossiers en base (administrateur).' },
      { label: 'Clients Convention CEE', path: '/financement/clients-cee', activeLabel: 'Clients Convention-CEE', accessKey: 'can_financement', description: 'Clients SAGE « Convention CEE = OUI » : devis, commandes, BL et factures (R/O, CEE Premium).' },
    ],
  },
  {
    id: 'hotline',
    label: 'Hotline technique',
    subtitle: 'SAV photovoltaïque et thermique',
    icon: '🎧',
    icons: ['🎧', '☀️', '🔥'],
    gradient: ['#8C5A1C', '#5A3810'],
    iconBg: 'rgba(255,255,255,0.18)',
    pages: [
      { label: 'Console d’appel', path: '/hotline', activeLabel: 'Hotline – console d’appel', accessKey: 'can_hotline', description: 'Appel entrant (3CX) : identification du client SAGE / BLG, ticket pré-rempli, diagnostic guidé, documents à envoyer.' },
      { label: 'Tickets', path: '/hotline/tickets', activeLabel: 'Hotline – tickets', accessKey: 'can_hotline', description: 'Tickets ouverts, en cours et escaladés (niveaux 1, 2, 3), chronologie horodatée, prise en charge.' },
      { label: 'Synthèse escalades', path: '/hotline/escalades', activeLabel: 'Hotline – synthèse des escalades', accessKey: 'can_hotline_expert', description: 'Tickets escaladés au niveau 2 et 3 en attente, ancienneté, prise en charge, demandes de pièces au SAV.' },
      { label: 'Éditeur de diagnostic', path: '/hotline/diagnostic', activeLabel: 'Hotline – éditeur de diagnostic', accessKey: 'can_hotline_editeur', description: 'Parcours de questions-réponses par filière et motif, documents à proposer, préconisations, lignes 3CX.' },
      { label: 'Statistiques hotline', path: '/hotline/stats', activeLabel: 'Hotline – statistiques', accessKey: 'can_hotline_expert', description: 'Origine des appels, mise en service vs exploitation, délais de prise en charge et de résolution, escalades.' },
    ],
  },
  {
    id: 'blg',
    label: 'Projet BLG',
    subtitle: 'Cohérence SAGE ↔ BLG, appro',
    icon: '🔁',
    gradient: ['#54459F', '#352B6B'],
    iconBg: 'rgba(255,255,255,0.18)',
    pages: [
      { label: 'Stocks bis (données BLG)', path: '/stock/bis', activeLabel: 'Stocks bis — données BLG', domaines: ['stock', 'cdc_bl', 'cdf', 'referentiels'], accessKey: 'can_projetblg', description: 'Écran Stocks avec stock, commandes clients et commandes fournisseurs de BLG, à comparer à l’écran actuel avant la bascule.' },
      { label: 'Portefeuille de livraisons bis (données BLG)', path: '/portefeuille-livraison/bis', activeLabel: 'Portefeuille livraisons bis (BLG)', domaines: ['stock', 'cdc_bl', 'cdf', 'referentiels'], accessKey: 'can_projetblg', description: 'Même portefeuille avec commandes clients, BL, stock, commandes fournisseurs et dates interdites de BLG, à comparer à l’écran actuel avant la bascule.' },
      { label: 'Quand puis-je livrer ? bis (données BLG)', path: '/quand-livrer/bis', activeLabel: 'Quand livrer ? bis (BLG)', domaines: ['stock', 'cdc_bl', 'cdf', 'devis', 'referentiels'], accessKey: 'can_projetblg', description: 'Même contrôle avec stock, commandes clients et commandes fournisseurs de BLG, à comparer à l’écran actuel avant la bascule. Devis encore issus de SAGE.' },
      { label: 'Références en pénurie bis (données BLG)', path: '/stock/penurie/bis', activeLabel: 'Pénuries bis (BLG)', domaines: ['stock', 'cdc_bl', 'cdf', 'referentiels'], accessKey: 'can_projetblg', description: 'Même écran avec stock, commandes clients et commandes fournisseurs de BLG, à comparer à l’écran actuel avant la bascule.' },
      { label: 'Contrôle des transferts bis (données BLG)', path: '/stock/controle-transferts/bis', activeLabel: 'Transferts bis (BLG)', domaines: ['stock', 'cdc_bl', 'cdf', 'referentiels'], accessKey: 'can_projetblg', description: 'Même contrôle avec stock, commandes clients et commandes fournisseurs de BLG, à comparer à l’écran actuel avant la bascule.' },
      { label: 'Analyse stock dépôt bis (données BLG)', path: '/stock/analyse-agence/bis', activeLabel: 'Stock dépôt bis (BLG)', domaines: ['stock', 'cdc_bl', 'cdf', 'factures', 'referentiels'], accessKey: 'can_projetblg', description: 'Même analyse avec stock, commandes clients et commandes fournisseurs de BLG, à comparer à l’écran actuel avant la bascule. Historique des ventes encore issu de SAGE.' },
      { label: 'Calcul de besoin bis (données BLG)', path: '/stock/calcul-besoin/bis', activeLabel: 'Calcul besoin bis (BLG)', domaines: ['stock', 'cdc_bl', 'cdf', 'factures', 'referentiels'], accessKey: 'can_projetblg', description: 'Même calcul avec stock, commandes clients et commandes fournisseurs de BLG, à comparer à l’écran actuel avant la bascule. Historique des ventes encore issu de SAGE.' },
      { label: 'Articles SAGE – BLG', path: '/controle-sage-blg/articles', activeLabel: 'Contrôle cohérence Articles SAGE-BLG', accessKey: 'can_projetblg', description: 'Contrôle de cohérence des articles entre SAGE et BLG.' },
      { label: 'Clients SAGE – BLG', path: '/controle-sage-blg/clients', activeLabel: 'Contrôle cohérence Client SAGE-BLG', accessKey: 'can_projetblg', description: 'Contrôle de cohérence des tiers, contacts et adresses de livraison.' },
      { label: 'Fournisseurs SAGE – BLG', path: '/controle-sage-blg/fournisseur-sage-blg', activeLabel: 'Contrôle cohérence Fournisseur SAGE-BLG', accessKey: 'can_projetblg', description: 'Contrôle de cohérence fournisseurs et articles entre SAGE et BLG.' },
      { label: 'Rapprochement SAGE-BLG', path: '/controle-sage-blg/rapprochement-sage-blg', activeLabel: 'Rapprochement Sage-BLG, CDC, CDF, Stocks', accessKey: 'can_projetblg', description: 'Contrôle de cohérence SAGE-BLG CDC, CDF, Stock' },
      { label: 'Stock & PUMP SAGE – BLG', path: '/controle-sage-blg/stock-pump-sage-blg', activeLabel: 'Stock & PUMP SAGE ↔ BLG', accessKey: 'can_projetblg', description: 'Photo du stock SAGE du soir (23h20) comparée au stock BLG, par dépôt : écarts de quantité et de PUMP, synthèse par dépôt et export Excel.' },
      { label: 'Portefeuille BLG – SAGE', path: '/controle-sage-blg/portefeuille-blg-sage', activeLabel: 'Portefeuille BLG ↔ SAGE', accessKey: 'can_projetblg', description: 'Ventes (CDC) et achats (CDF) : commandes BLG ouvertes, terminées encore ouvertes dans SAGE et archivées × situation dans SAGE, plus les commandes SAGE absentes de BLG et les PL / BL / BR sans CDC — cases à corriger chaque jour, listes et export. Onglet « Corrections à faire » : liste à jour des lignes à corriger dans BLG avant la bascule, avec ce qu’il faut faire.' },
      { label: 'Flux des CDC SAGE', path: '/controle-sage-blg/flux-cdc-sage', activeLabel: 'Flux des CDC SAGE (suppressions / modifications)', accessKey: 'can_projetblg', description: 'Suppressions et modifications des commandes clients SAGE, datées à chaque import, et leur répercussion dans BLG.' },
      { label: 'Encours clients BLG', path: '/controle-sage-blg/encours-clients', activeLabel: 'Encours clients BLG', accessKey: 'can_projetblg', description: 'Encours contrôlé TTC (factures non acquittées + livré non facturé) face à l’encours autorisé, reste à livrer des CDC en indicatif, comparaison SAGE, commandes fantômes et factures de plus de 3 mois non acquittées.' },
      
    ],
  },
  {
    id: 'demarrage-blg',
    label: 'Démarrage BLG',
    subtitle: 'Tickets, dispositif, monitoring',
    icon: '🚀',
    gradient: ['#8A4B14', '#5A2E0A'],
    iconBg: 'rgba(255,255,255,0.18)',
    // (10/12/2026) Le clic sur le bloc ouvre la carte « Quand ça coince » en plein
    // écran ; ses liens en tête mènent aux tickets et au monitoring. Le récap
    // une page et les fiches par agence sont supprimés (remplacés par la carte).
    entree: '/demarrage-blg/carte',
    pages: [
      { label: 'Démarrage BLG – carte « Quand ça coince »', path: '/demarrage-blg/carte', activeLabel: 'Démarrage BLG — quand ça coince', description: 'La carte à afficher et à imprimer : agences et interlocuteurs support démarrage, numéros à appeler, les 4 marches de résolution.' },
      { label: 'Démarrage BLG – tickets', path: '/demarrage-blg', activeLabel: 'Démarrage BLG — tickets', description: 'Signaler un blocage ou une demande au démarrage de BLG (photo, capture, PDF), suivre ses tickets ; le support démarrage les prend en charge et les résout.' },
      { label: 'Démarrage BLG – monitoring', path: '/demarrage-blg/monitoring', activeLabel: 'Monitoring du démarrage BLG', accessKey: 'can_demarrage_blg', description: 'Point quotidien avec la direction : flux BLG par agence (BL, CA, CDC, devis et marge, transferts, réceptions) vs veille et N-1, tickets, météo de l’équipe projet, voyant par agence.' },
    ],
  },
  {
    id: 'guides',
    label: 'Guide utilisateur Compagnon & BLG',
    subtitle: 'Mon Compagnon · BLG Cloud',
    icon: '📘',
    icons: ['🧭', '📘'],
    gradient: ['#2E6E66', '#173C3A'],
    iconBg: 'rgba(255,255,255,0.18)',
    pages: [
      { label: 'Guide utilisateur BLG', path: '/guides-blg', activeLabel: 'Guide utilisateur BLG — modes opératoires', accessKey: 'can_guides_blg', description: 'Chapitres des modes opératoires BLG Cloud : fiches clients, contacts, adresses de livraison, blocage, archivage, recherches…' },
      { label: 'Guide utilisateur « Mon Compagnon »', path: '/guides-compagnon', activeLabel: 'Guide utilisateur — Mon Compagnon', accessKey: 'can_guides_blg', description: 'Mode d’emploi des écrans du compagnon, pavé par pavé : captures commentées pas à pas (Hotline technique…).' },
    ],
  },
  {
    id: 'admin',
    label: 'Admin',
    subtitle: 'Profils, imports, synchronisation',
    icon: '🛠️',
    gradient: ['#2F4A3C', '#1B2C24'],
    iconBg: 'rgba(255,255,255,0.14)',
    pages: [
      { label: 'Profils et autorisations', path: '/autorisation', accessKey: 'can_autorisation', description: 'Accès utilisateurs, scopes, agences autorisées et départements visibles.' },
      { label: 'MAJ base clients', path: '/clients', activeLabel: 'MAJ Base clients', accessKey: 'can_autorisation', description: 'Mise à jour de la base clients.' },
      { label: 'MAJ données activité', path: '/Import', activeLabel: 'MAJ Données Activité', accessKey: 'can_autorisation', description: 'Imports, contrôles des agrégats et cohérence des données.' },
      { label: 'Planification des jobs', path: '/admin/planification', activeLabel: 'Job scheduling', accessKey: 'can_autorisation', description: 'Planification des synchronisations et recalculs.' },
      { label: 'Performance des extractions', path: '/admin/performance-extraction', activeLabel: 'Performance des extractions', accessKey: 'can_superuser', description: 'Durée des exports SAGE (TSE) par lancement, historique et journal d’exécution.' },
      { label: 'Requêteur', path: '/admin/requeteur', activeLabel: 'Requêteur', accessKey: 'can_autorisation', description: 'Construire une liste à la volée (documents, factures, devis, clients, stock), la trier, la filtrer et l’exporter sur Excel.' },
      { label: 'Consommation IA', path: '/admin/consommation-ia', activeLabel: 'Consommation IA', accessKey: 'can_autorisation', description: 'Utilisation et coût des API Claude et OpenAI (voix) : par jour, par modèle, par fonctionnalité et par utilisateur.' },
      { label: 'Flux de données', path: '/admin/flux-donnees', activeLabel: 'Flux de données', accessKey: 'can_autorisation', description: 'Schéma des sources, de Supabase et des blocs du compagnon, avec l’état de chaque synchronisation.' },
      { label: 'Cycle de synchronisation', path: '/cycle-synchronisation', activeLabel: 'Cycle Synchronisation data', accessKey: 'can_superuser', description: 'État et historique des cycles de synchronisation SAGE → Supabase.' },
      { label: 'MAJ retards paiement', path: '/retards-paiement', activeLabel: 'Retards de paiements', accessKey: 'can_paiement', description: 'Intégration du fichier des retards de paiemnets.' },
      { label: 'Statistiques usage', path: '/admin/statistiques-usage', activeLabel: 'Statistiques usage', accessKey: 'can_superuser', description: 'Suivi de l utilisation de l outil pour accompagnement' },
    ],
  },
]

// ----------------------------------------------------------------------------
// Helpers
// ----------------------------------------------------------------------------
export function isPageAllowed(page: NavPage, rights: AccessRights) {
  return !page.accessKey || Boolean(rights[page.accessKey])
}

/** Blocs visibles pour un utilisateur : seuls les blocs ayant au moins une
 * page autorisée sont retournés, chacun réduit à ses pages autorisées. */
export function getVisibleBlocs(rights: AccessRights): NavBloc[] {
  return NAV_BLOCS
    .map((bloc) => ({ ...bloc, pages: bloc.pages.filter((page) => isPageAllowed(page, rights)) }))
    .filter((bloc) => bloc.pages.length > 0)
}

export function isPagePathActive(pagePath: string, pathname: string) {
  if (pathname === pagePath) return true
  if (pagePath === '/') return false
  return pathname.startsWith(`${pagePath}/`)
}

/** Page active (la plus spécifique) et son bloc, tous blocs confondus.
 * Ex. /financement/controle-pieces gagne sur /financement. */
export function findActivePage(pathname: string, rights?: AccessRights): { bloc: NavBloc; page: NavPage } | null {
  let best: { bloc: NavBloc; page: NavPage } | null = null
  const blocs = rights ? getVisibleBlocs(rights) : NAV_BLOCS
  for (const bloc of blocs) {
    for (const page of bloc.pages) {
      if (!isPagePathActive(page.path, pathname)) continue
      if (!best || page.path.length > best.page.path.length) best = { bloc, page }
    }
  }
  return best
}

/** Un chemin est autorisé s'il n'est pas dans l'arborescence (page libre :
 * fiches, accueil…) ou si AU MOINS une entrée de ce chemin est ouverte par
 * un droit de l'utilisateur (ex. /clients existe dans « Mes clients » via
 * can_clients et dans « Admin » via can_autorisation). */
export function isPathAllowed(pathname: string, rights: AccessRights) {
  const entries = NAV_BLOCS.flatMap((bloc) => bloc.pages).filter((page) => page.path === pathname)
  if (entries.length === 0) return true
  return entries.some((page) => isPageAllowed(page, rights))
}

/** Droits « historiques » (commercial, pilotage, admin), hors financement. */
export function hasStandardMenuAccess(rights: AccessRights) {
  return NAV_BLOCS
    .filter((bloc) => bloc.id !== 'financement')
    // (04/12/2026) Les écrans ouverts à tous (sans accessKey, ex. Démarrage BLG)
    // ne comptent pas : un profil « aides financières » pur reste isolé.
    .some((bloc) => bloc.pages.some((page) => Boolean(page.accessKey) && isPageAllowed(page, rights)))
}

export function pageTitleFor(page: NavPage) {
  return page.activeLabel || page.label
}
