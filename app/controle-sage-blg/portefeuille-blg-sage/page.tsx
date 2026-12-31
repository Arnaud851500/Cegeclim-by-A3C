'use client'

// ============================================================================
// app/controle-sage-blg/portefeuille-blg-sage/page.tsx
// Écran « Portefeuille BLG ↔ SAGE » (Projet BLG) — 30/10/2026
// ----------------------------------------------------------------------------
// Sens inverse de l'écran « Activité SAGE ↔ statuts BLG » : on part des
// commandes BLG ouvertes (validée / en cours / à facturer) et des commandes
// archivées, et on regarde où elles se trouvent dans SAGE.
//  - lignes   = statut BLG (comme le panneau gauche des ventes BLG)
//  - colonnes = situation dans SAGE : CDC à livrer, en préparation (PL),
//               BL non facturé, soldée et facturée, soldée sans facture,
//               absente de SAGE
//  - chaque case porte un verdict : OK, décalage normal (BL pas encore
//    facturé), à analyser, à corriger dans BLG.
// Objectif : chaque matin, les cases « à corriger » listent les commandes à
// solder / archiver / supprimer dans BLG pour que le portefeuille BLG colle au
// portefeuille SAGE (suppressions de lignes ou de pièces non reportées…).
//
// SQL (migration 20261029d_portefeuille_blg_sage.sql, appliquée en prod) :
//   table portefeuille_blg_sage_cache, rafraîchie par pg_cron
//   « portefeuille-blg-sage-hourly » (h+42) et par refresh_portefeuille_blg_sage()
//   get_portefeuille_blg_sage_matrice(p_agence)
//   get_portefeuille_blg_sage_liste(p_statut, p_situation, p_verdict, p_agence)
// 30/10/2026 : ligne « Absente de BLG » (statut ABSENT_BLG) = CDC du portefeuille SAGE
// sans commande BLG ; migration 20261030_portefeuille_absentes_blg.sql.
// 30/10/2026 (b) : volet Achats (?domaine=achat) — commandes d'achat BLG × CDF / BLF / FAF SAGE
// (sage.bdcf) ; migration 20261030b_portefeuille_achats_blg_sage.sql.
// 03/11/2026 : reprend tout le périmètre de l'écran « Activité SAGE ↔ statuts BLG » (retiré du menu) :
//   - ligne « Commande terminée » (S42) : terminée dans BLG mais encore ouverte dans SAGE → à corriger ;
//   - ligne « Sans CDC (PL / BL / BR) » (SANS_CDC) : pièces SAGE en cours non rattachées à une CDC,
//     une ligne par pièce ; PL > 30 j = à corriger (dans SAGE), BL / BR > 30 j = à analyser ;
//   - nouvelle colonne « Bon de retour » (BR).
//   Migration 20261103_portefeuille_blg_sage_terminees_sans_cdc.sql.
// 03/11/2026 (b) : code couleur des cases renforcé (fond plus opaque, bordure 6 px, contour et
//   chiffre dans la couleur du verdict hors « Cohérent »).
// 09/11/2026 : dates de livraison souhaitées (ventes) en entête et en lignes, SAGE ↔ BLG :
//   colonne « Livr. souhaitée » (entête SAGE / entête BLG, plage des lignes à livrer, nb de lignes
//   en écart), filtre « Écart de date de livraison », détail des lignes par CDC (▸ Lignes) via
//   get_portefeuille_blg_sage_lignes_dates(p_reference). Écart = date présente des deux côtés et
//   différente. Migration 20261109b_portefeuille_blg_sage_dates_souhaitees.sql.
// 07/12/2026 : achats — CDF « Terminée » dans BLG, sorties du portefeuille SAGE mais avec un reste à
//   recevoir sur leurs lignes BLG (ex. CDF017410) : ligne « Terminée avec reliquat BLG » (S30_RELIQUAT),
//   verdict à corriger ; filtre Reliquats terminées Inclus / Masqués / Seuls (?reliquats=masques|seuls),
//   paramètre p_reliquats des RPC matrice / liste. Migration 20261207_portefeuille_achats_reliquats_terminees.sql.
// 07/12/2026 (soir) : bouton « ↻ Synchro BLG » (même déclencheur VPS que l'écran Clients SAGE / BLG,
//   route /api/blg-sync) : lance la synchro BLG, suit son avancement dans blg.sync_log
//   (get_last_sync_status) puis recalcule le portefeuille quand elle est terminée ; lien
//   « État de la synchro » = 10 dernières tables synchronisées.
// 15/12/2026 : ventes — comparaison des VALEURS en cours, plus seulement des statuts. Valeur BLG =
//   reste à facturer (quantité − quantité facturée) × prix net, lignes articles + DEEE + frais / régul
//   (transport, REGULTARIF, gestes commerciaux GCO…, qui ont toujours un « non livré » à 0 dans BLG) ;
//   valeur SAGE = montant HT des lignes CDC à livrer + PL + BL non facturés. Écart > 1 € → nouveau
//   verdict « Écart de valeur » (ECART_VALEUR, à la place de Cohérent / Décalage normal), décomposé en
//   DEEE / frais-régul / articles ; bandeau de synthèse, colonne « Valeur BLG ↔ SAGE », filtre par
//   cause, et détail article par article dans « ▸ Lignes » (get_portefeuille_blg_sage_lignes_valeurs).
//   Migration 20261215_portefeuille_blg_sage_ecarts_valeur.sql.
// 27/12/2026 : bandeau « Synthèse direction » en haut d'écran (SyntheseDirection.tsx) : commandes clients,
//   commandes fournisseurs et stock, SAGE / BLG / écart + ce qui reste à corriger. Volet Achats : contrôle
//   de VALEUR du reste à recevoir (écart > 1 € et > 0,01 %), verdict « Écart de valeur » comme aux ventes.
//   Migration 20261227a_portefeuille_synthese_direction.sql.
// 28/12/2026 : ventes — l'écart de valeur ne compte plus la DEEE ni la participation surtaxe transport
//   (TAXETRANS, 9 €) : BLG les porte sur la commande, SAGE en pied de pièce. Restent les vrais écarts
//   (articles, frais). Migration 20261228c_portefeuille_ecarts_hors_deee.sql.
//   Onglet « Corrections à faire » (?vue=corrections, CorrectionsBlg.tsx, lib/correctionsBlg.ts) : le
//   classeur Corrections_BLG_avant_bascule tenu à jour. Migration 20261228b_corrections_blg.sql.
//   Onglet « DEEE par commande » (?vue=deee&cdc=CDC175329, DeeeCommande.tsx). Migration 20261229g.
// 29/12/2026 : ventes — cause exacte de l'écart de valeur (quantité, prix, remise, article manquant / en trop,
//   frais) dans la liste, le détail, le filtre et l'export ; valeurs recalculées toutes les 5 min
//   (cron portefeuille-valeurs-5min), statuts à h+12 et h+42. Migration 20261229h.
// 30/12/2026 : achats — les lignes en écart s'affichent sous chaque CDF « Écart de valeur » (LignesAchats.tsx) :
//   SAGE / BLG, cause (quantité, prix, manquant, en trop), constat, détail des lignes y compris archivées dans
//   BLG ; onglet « Lignes en écart » dans l'export. Article non géré en stock (suivi SAGE « Aucun ») : reste à
//   recevoir = quantité non facturée. Migration 20261230c_portefeuille_achats_lignes_en_ecart.sql.
// 30/12/2026 : onglet « Alertes de valeur » (?vue=alertes, AlertesPhoto.tsx) : photo de Sage et alertes quand un prix,
//   une remise ou une quantité change dans BLG. Migration 20261230d_photo_sage_alertes_blg.sql.
// URL : ?statut=S43&situation=FACTUREE&verdict=A_CORRIGER&agence=PAU
// ============================================================================

import React, { Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import ExcelJS from 'exceljs'
import { supabase } from '@/lib/supabaseClient'
import { themed, tc } from '@/lib/theme'
import SyntheseDirection, { lignesSynthese, type SynthesePortefeuilles, type SyntheseStock, type SyntheseCible } from './SyntheseDirection'
import AlertesPhoto from './AlertesPhoto'
import CorrectionsBlg from './CorrectionsBlg'
import LignesAchats, { constatAchat, type LigneAchat } from './LignesAchats'
import DeeeCommande from './DeeeCommande'

// ── Types ────────────────────────────────────────────────────────────────────
type Verdict = 'OK' | 'DECALAGE' | 'A_ANALYSER' | 'ECART_VALEUR' | 'A_CORRIGER'
type EcartType = 'OK' | 'ARRONDI' | 'DEEE' | 'FRAIS' | 'ARTICLES'
type EcartFiltre = '' | 'FRAIS' | 'ARTICLES' | CauseValeur
// Cause exacte d'un écart de valeur (interne.causes_ecart_valeur)
type CauseValeur = 'QUANTITE' | 'PRIX' | 'REMISE' | 'MANQUANT' | 'EN_TROP'
type CauseLigne = { article: string; cause: CauseValeur | 'FRAIS'; montant: number }

type MatriceRow = {
  statut_code: string
  statut_libelle: string
  statut_ordre: number
  situation_code: string
  situation_libelle: string
  situation_ordre: number
  verdict: Verdict
  nb: number
  nb_recent: number
  blg_montant_ht: number
  blg_reste_ht: number
  sage_montant_en_cours: number
  sage_montant_facture: number
  blg_reste_facturer_ht?: number
  ecart_valeur_ht?: number
}

type Valeurs = {
  nb_compares: number
  nb_egaux: number
  nb_ecarts: number
  blg_reste_facturer: number
  sage_en_cours: number
  ecart: number
  ecart_deee: number
  ecart_frais: number
  ecart_articles: number
  nb_deee: number
  nb_frais: number
  nb_articles: number
}

type MatricePayload = {
  refreshed_at: string | null
  blg_synchro: string | null
  sage_import: string | null
  agences: string[]
  statuts_a_qualifier: string[]
  reliquats: { nb: number; reste: number }
  valeurs: Valeurs | null
  rows: MatriceRow[]
}

type ListeRow = {
  blg_id: number | null
  blg_document_id: string | null
  reference: string
  statut_code: string
  statut_libelle: string
  archivee: boolean
  archive_motif: string | null
  blg_delivery_status: string | null
  blg_invoice_status: string | null
  blg_order_date: string | null
  blg_last_update: string | null
  blg_montant_ht: number | null
  blg_reste_ht: number | null
  blg_nb_lignes: number | null
  blg_nb_lignes_a_livrer: number | null
  numero_tiers: string | null
  intitule_tiers: string | null
  agence: string | null
  collaborateur: string | null
  situation_code: string
  situation_libelle: string
  verdict: Verdict
  sage_montant_en_cours: number | null
  sage_nb_lignes_en_cours: number | null
  sage_pieces_en_cours: string | null
  sage_date_creation: string | null
  sage_date_livraison: string | null
  sage_montant_facture: number | null
  sage_nb_factures: number | null
  sage_factures: string | null
  sage_derniere_facture: string | null
  facture_recente: boolean
  lien_blg: string | null
  blg_date_livraison_souhaitee?: string | null
  ecart_date_entete?: boolean
  sage_lignes_date_min?: string | null
  sage_lignes_date_max?: string | null
  blg_lignes_date_min?: string | null
  blg_lignes_date_max?: string | null
  nb_lignes_dates_comparees?: number | null
  nb_lignes_ecart_date?: number | null
  blg_reste_facturer_ht?: number | null
  blg_deee_ht?: number | null
  blg_frais_ht?: number | null
  sage_frais_ht?: number | null
  ecart_valeur_ht?: number | null
  ecart_deee_ht?: number | null
  ecart_frais_ht?: number | null
  ecart_articles_ht?: number | null
  ecart_type?: EcartType | null
  causes_valeur?: { cause: CauseValeur | 'FRAIS'; montant: number; articles: string[] }[] | null
  valeurs_le?: string | null
  lignes_ecart?: LigneAchat[] | null
  sage_valeur_ht?: number | null
  verdict_statut?: Verdict | null
}

type LigneValeur = {
  reference_article: string | null
  designation: string | null
  categorie: 'ARTICLE' | 'DEEE' | 'TAXE' | 'FRAIS'
  sage_qte_en_cours: number | null
  sage_montant_en_cours: number | null
  sage_pieces: string | null
  blg_qte: number | null
  blg_qte_facturee: number | null
  blg_qte_reste: number | null
  blg_reste_facturer: number | null
  ecart: number
}

type LigneDate = {
  reference_article: string | null
  designation: string | null
  presence: 'LES_DEUX' | 'SAGE_SEUL' | 'BLG_SEUL'
  sage_qte: number | null
  sage_qte_a_livrer: number | null
  sage_etats: string | null
  sage_date_souhaitee: string | null
  sage_date_max: string | null
  sage_plusieurs_dates: boolean
  blg_qte: number | null
  blg_qte_a_livrer: number | null
  blg_etats: string | null
  blg_date_souhaitee: string | null
  blg_date_max: string | null
  blg_plusieurs_dates: boolean
  ecart_date: boolean
}
type LignesState = { loading: boolean; error: string | null; lignes: LigneDate[]; valeurs: LigneValeur[]; causes: CauseLigne[]; erreurValeurs: string | null; achats?: LigneAchat[] }

type SyncLogEntry = { table_name: string; rows_synced: number | null; status: string; started_at: string | null; finished_at: string }
type SyncEtat = { phase: 'idle' | 'lancement' | 'en_cours' | 'recalcul'; message: string | null; error: string | null }

type Selection = { statut: string | null; situation: string | null; verdict: Verdict | null }
type Domaine = 'VENTE' | 'ACHAT'
type Reliquats = 'inclus' | 'masques' | 'seuls'
type Metric = 'nb' | 'reste' | 'sage' | 'facture' | 'ecart'
type SortKey = 'reference' | 'intitule_tiers' | 'agence' | 'blg_order_date' | 'sage_date_livraison' | 'blg_reste_ht' | 'blg_montant_ht' | 'sage_montant_facture' | 'sage_derniere_facture' | 'ecart_valeur_ht'
type Agg = { nb: number; nb_recent: number; reste: number; blg: number; sage: number; facture: number; ecart: number; verdicts: Set<Verdict> }

// ── Constantes ───────────────────────────────────────────────────────────────
const SITUATIONS_VENTE: { code: string; label: string; hint: string }[] = [
  { code: 'A_LIVRER', label: 'CDC à livrer', hint: 'La CDC a encore des lignes à livrer dans SAGE' },
  { code: 'PL', label: 'En préparation (PL)', hint: 'Lignes en préparation de livraison dans SAGE' },
  { code: 'BL', label: 'BL non facturé', hint: 'Lignes livrées, BL pas encore facturé dans SAGE' },
  { code: 'BR', label: 'Bon de retour', hint: 'Bon de retour SAGE en cours, non rattaché à une CDC' },
  { code: 'FACTUREE', label: 'Soldée, facturée', hint: 'Plus rien en cours dans SAGE ; au moins une facture rattachée à la CDC' },
  { code: 'SOLDEE', label: 'Soldée, sans facture', hint: 'En-tête SAGE connu, plus aucune ligne en cours ni facturée (lignes supprimées / soldées)' },
  { code: 'ABSENTE', label: 'Absente de SAGE', hint: 'Aucune trace de la CDC dans l’activité ni dans les factures SAGE' },
]

const SITUATIONS_ACHAT: { code: string; label: string; hint: string }[] = [
  { code: 'A_RECEVOIR', label: 'CDF à recevoir', hint: 'La CDF a encore des lignes à recevoir dans SAGE' },
  { code: 'BLF', label: 'BLF non facturé', hint: 'Réception SAGE (BLF) pas encore facturée, rattachée à la CDF' },
  { code: 'FAF', label: 'Facturée récemment', hint: 'Plus rien à recevoir ; facture fournisseur (FAF) récente rattachée à la CDF' },
  { code: 'SORTIE', label: 'Sortie du portefeuille SAGE', hint: 'Plus rien en cours dans SAGE : réceptionnée et facturée, ou lignes / pièce supprimées' },
]

const TEXTES: Record<Domaine, {
  titre: string; sousTitre: string; tiers: string; lieu: string; reste: string; resteCourt: string
  piecesSage: string; facturesSage: string; note: string; noteListe: string
}> = {
  VENTE: {
    titre: 'Portefeuille BLG ↔ SAGE — Ventes',
    sousTitre: 'Commandes clients BLG ouvertes (validée, en cours, à facturer), terminées encore ouvertes dans SAGE et archivées, plus les CDC SAGE absentes de BLG et les PL / BL / BR SAGE sans CDC, rangées selon leur situation dans SAGE. Les cases « À corriger » sont la liste de travail quotidienne.',
    tiers: 'Client', lieu: 'Agence', reste: 'Reste à livrer BLG', resteCourt: 'Reste BLG',
    piecesSage: 'Pièces SAGE en cours', facturesSage: 'Factures SAGE',
    note: 'Périmètre BLG : ventes CDC (hors service) au statut Commande validée, en cours, à facturer (et statut 21), Commande terminée seulement si la CDC est encore ouverte dans SAGE (à corriger), plus les commandes archivées. Ligne « Absente de BLG » : CDC du portefeuille SAGE sans commande BLG — décalage normal si créée aujourd’hui (interface de la nuit), à corriger sinon. Ligne « Sans CDC » : PL, BL et BR SAGE en cours non rattachés à une CDC (une ligne par pièce) — décalage normal sous 30 jours ; au-delà, PL à corriger (préparation orpheline à nettoyer dans SAGE), BL / BR à analyser. Situation SAGE lue dans l’activité du dernier import (CDC à livrer, PL, BL non facturés) puis dans les factures rattachées à la CDC. Commande « à facturer » dans BLG et encore à livrer dans SAGE : normal s’il ne reste dans SAGE que des prestations (mise en service…), à analyser s’il reste de la marchandise suivie en stock. Reste à livrer BLG = quantité non livrée × prix net des lignes BLG. Valeur : pour les commandes encore en cours dans SAGE (CDC à livrer, PL, BL non facturé), le reste à facturer BLG (articles + frais / régul, hors DEEE et surtaxe transport) doit égaler le montant en cours SAGE à 1 € près, sinon la commande passe en « Écart de valeur » même si son statut est cohérent. Calcul mis à jour chaque heure (h+42) ou avec « Recalculer ».',
    noteListe: '« Facture récente » : la CDC a été facturée dans SAGE il y a 2 jours ou moins ; BLG ne l’a peut-être pas encore reçue (synchro de nuit), ce n’est pas forcément un écart. Le lien ↗ ouvre la commande dans BLG.',
  },
  ACHAT: {
    titre: 'Portefeuille BLG ↔ SAGE — Achats',
    sousTitre: 'Commandes d’achat BLG ouvertes (en cours, réception partielle, à facturer, facturée partiellement), terminées encore ouvertes dans SAGE, terminées avec un reliquat à recevoir dans BLG, archivées, plus les CDF SAGE absentes de BLG, rangées selon leur situation dans SAGE (CDF à recevoir, BLF non facturé, facture récente). Les cases « À corriger dans BLG » sont la liste de travail quotidienne.',
    tiers: 'Fournisseur', lieu: 'Lieu de livraison', reste: 'Reste à recevoir BLG', resteCourt: 'Reste BLG',
    piecesSage: 'BLF SAGE non facturés', facturesSage: 'Factures fournisseur (FAF)',
    note: 'Périmètre BLG : commandes d’achat CDF aux statuts ouverts, archivées, et terminées si la CDF est encore ouverte dans SAGE ou si des lignes BLG portent encore une quantité non reçue. Ligne « Terminée avec reliquat BLG » : CDF terminée dans BLG et sortie du portefeuille SAGE mais avec un reste à recevoir sur ses lignes BLG — à corriger dans BLG (solder les lignes ou archiver), filtrable avec « Reliquats terminées ». Situation SAGE lue dans le portefeuille achats SAGE (CDF non réceptionnées, BLF non facturés, factures fournisseur récentes) ; « Sortie du portefeuille SAGE » = réceptionnée et facturée, ou supprimée. Ligne « Absente de BLG » : CDF SAGE sans commande d’achat BLG — décalage normal si datée du jour, à corriger sinon. Reste à recevoir BLG = quantité non reçue × prix d’achat des lignes BLG. Valeur : pour les CDF encore à recevoir dans SAGE, le reste à recevoir BLG (y compris frais, régul et prestations non facturés) doit égaler celui de SAGE (à 1 € ou 0,01 % près), sinon la CDF passe en « Écart de valeur ». Libellés des statuts d’achat BLG déduits des données (*). Calcul mis à jour chaque heure (h+42) ou avec « Recalculer ».',
    noteListe: '« FAF récente » : une facture fournisseur rattachée à la CDF est encore dans le portefeuille SAGE ; BLG ne l’a peut-être pas encore reçue. Le lien ↗ ouvre la commande d’achat dans BLG.',
  },
}

const VERDICTS: Record<Verdict, { label: string; color: string; bg: string; hint: string }> = {
  A_CORRIGER: { label: 'À corriger dans BLG', color: '#E07A4E', bg: 'rgba(224,122,78,0.40)', hint: 'Commande ouverte dans BLG mais sortie du portefeuille SAGE (ou archivée / terminée à tort) : solder, archiver ou désarchiver dans BLG. Ligne « Sans CDC » : PL orpheline de plus de 30 jours à nettoyer dans SAGE.' },
  A_ANALYSER: { label: 'À analyser', color: '#E0A961', bg: 'rgba(224,169,97,0.32)', hint: 'Statut BLG et situation SAGE peu compatibles, à regarder au cas par cas.' },
  DECALAGE: { label: 'Décalage normal', color: '#8FC7DA', bg: 'rgba(143,199,218,0.24)', hint: 'BL SAGE pas encore facturé (se résorbe à la facturation), CDC créée aujourd’hui dans SAGE qui attend l’interface SAGE → BLG de la nuit, ou BLF SAGE du jour pas encore remonté dans BLG avec un montant identique (écart ≤ 2 € ou 0,1 %).' },
  ECART_VALEUR: { label: 'Écart de valeur', color: '#B89AE8', bg: 'rgba(184,154,232,0.30)', hint: 'Statut cohérent (ou décalage normal) mais la valeur à expédier / facturer diffère de plus de 1 € entre BLG (reste à facturer, frais compris, hors DEEE et surtaxe transport) et SAGE (CDC à livrer + PL + BL non facturés) : frais / régul / geste commercial d’un seul côté, quantités ou prix d’articles différents. À aligner dans BLG ou dans SAGE. Achats : reste à recevoir BLG différent du reste à recevoir SAGE.' },
  OK: { label: 'Cohérent', color: '#7FC79A', bg: 'rgba(127,199,154,0.16)', hint: 'Statut BLG cohérent avec la situation SAGE et, pour les commandes en cours dans SAGE, même valeur à expédier / facturer (à 1 € près).' },
}
const VERDICT_ORDRE: Verdict[] = ['A_CORRIGER', 'ECART_VALEUR', 'A_ANALYSER', 'DECALAGE', 'OK']

const ECARTS: Record<Exclude<EcartFiltre, ''>, { label: string; court: string; hint: string }> = {
  ARTICLES: { label: 'Articles (quantité, prix, remise)', court: 'Articles', hint: 'Lignes articles différentes : quantité restante, prix ou remise, ligne présente d’un seul côté (hors DEEE et frais).' },
  FRAIS: { label: 'Frais / régul / gestes', court: 'Frais', hint: 'Articles TRANSPORT*, REGUL*, GCO* (gestes commerciaux), INTERV*, FRAIS*, PORT* : montant différent entre BLG et SAGE.' },
  QUANTITE: { label: 'Quantité', court: 'Quantité', hint: 'La quantité restante diffère entre BLG et SAGE.' },
  PRIX: { label: 'Prix', court: 'Prix', hint: 'Mêmes quantités et même remise, mais prix unitaire différent.' },
  REMISE: { label: 'Remise', court: 'Remise', hint: 'Le taux de remise diffère entre BLG et SAGE.' },
  MANQUANT: { label: 'Article manquant dans BLG', court: 'Manquant BLG', hint: 'Article en cours dans SAGE, sans reste à facturer dans BLG.' },
  EN_TROP: { label: 'Article en trop dans BLG', court: 'En trop BLG', hint: 'Article en cours dans BLG, absent de SAGE.' },
}
const ECART_ORDRE: ('ARTICLES' | 'FRAIS')[] = ['ARTICLES', 'FRAIS']
const CAUSE_ORDRE: CauseValeur[] = ['QUANTITE', 'PRIX', 'REMISE', 'MANQUANT', 'EN_TROP']
const CAUSES_ACHAT: CauseValeur[] = ['QUANTITE', 'PRIX', 'MANQUANT', 'EN_TROP']

/** Causes exactes avec leur montant ; à défaut (achats, calcul ancien), la répartition articles / frais. */
function causesDe(r: ListeRow): { code: Exclude<EcartFiltre, ''>; montant: number; articles: string[] }[] {
  const familles = ecartsDe(r)
  if (!familles.length) return []
  if (r.causes_valeur?.length) return r.causes_valeur.map((c) => ({ code: c.cause, montant: num(c.montant), articles: c.articles ?? [] }))
  return familles.map((c) => ({ code: c, montant: num(c === 'FRAIS' ? r.ecart_frais_ht : r.ecart_articles_ht), articles: [] }))
}

function ecartsDe(r: ListeRow): ('ARTICLES' | 'FRAIS')[] {
  const out: ('ARTICLES' | 'FRAIS')[] = []
  if (Math.abs(num(r.ecart_valeur_ht)) <= 1 || r.ecart_type === 'OK' || r.ecart_type === 'ARRONDI') return out
  if (Math.abs(num(r.ecart_articles_ht)) > 1) out.push('ARTICLES')
  if (Math.abs(num(r.ecart_frais_ht)) > 1) out.push('FRAIS')
  return out
}

const nfEurSigne = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: 'exceptZero' })
const nfEurSigne0 = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0, signDisplay: 'exceptZero' })

const RELIQUATS_LABELS: Record<Reliquats, string> = { inclus: 'Inclus', masques: 'Masqués', seuls: 'Seuls' }

const LIVRAISON_LABELS: Record<string, string> = {
  notDelivered: 'Non livré', partiallyDelivered: 'Part. livré', delivered: 'Livré', notConcerned: 'Non concerné',
}
const FACTURATION_LABELS: Record<string, string> = {
  notInvoiced: 'Non facturé', partiallyInvoiced: 'Part. facturé', invoiced: 'Facturé',
}

// ── Utilitaires ──────────────────────────────────────────────────────────────
const nf0 = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 })
const nfEur = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 })
const nfEur2 = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', minimumFractionDigits: 2, maximumFractionDigits: 2 })

function num(v: unknown): number {
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) ? n : 0
}

function fmtDate(v: string | null | undefined): string {
  if (!v) return '—'
  const d = new Date(v.length <= 10 ? `${v}T00:00:00` : v)
  if (Number.isNaN(d.getTime()) || d.getFullYear() < 1900) return '—'
  return d.toLocaleDateString('fr-FR')
}

function fmtPlage(min: string | null | undefined, max: string | null | undefined): string {
  if (!min && !max) return '—'
  if (!min || !max || min === max) return fmtDate(min ?? max)
  return `${fmtDate(min)} → ${fmtDate(max)}`
}

function hasEcartDate(r: ListeRow): boolean {
  return !!r.ecart_date_entete || num(r.nb_lignes_ecart_date) > 0
}

const ECART_COLOR = '#E07A4E'

function fmtDateTime(v: string | null | undefined): string {
  if (!v) return '—'
  const d = new Date(v)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
}

function emptyAgg(): Agg {
  return { nb: 0, nb_recent: 0, reste: 0, blg: 0, sage: 0, facture: 0, ecart: 0, verdicts: new Set() }
}

function isVerdict(v: string | null): v is Verdict {
  return v === 'OK' || v === 'DECALAGE' || v === 'A_ANALYSER' || v === 'ECART_VALEUR' || v === 'A_CORRIGER'
}

// ── Styles ───────────────────────────────────────────────────────────────────
const s = themed({
  page: { padding: '20px 24px 48px', color: '#F5F3EC', fontFamily: '"IBM Plex Sans", system-ui, sans-serif', minHeight: '100vh', background: '#0B1220' },
  header: { display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', justifyContent: 'space-between', gap: 16, marginBottom: 18 },
  title: { margin: 0, fontFamily: '"Space Grotesk", system-ui, sans-serif', fontSize: 26, fontWeight: 700, letterSpacing: -0.3, color: '#ffffff' },
  subtitle: { margin: '6px 0 0', fontSize: 13, color: 'rgba(245,243,236,0.62)', maxWidth: 920, lineHeight: 1.5 },
  fresh: { fontSize: 12, color: 'rgba(245,243,236,0.55)', fontFamily: '"IBM Plex Mono", monospace', textAlign: 'right', lineHeight: 1.6 },
  toolbar: { display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', margin: '0 0 16px', padding: '12px 14px', borderRadius: 12, background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.08)' },
  label: { fontSize: 11, textTransform: 'uppercase', letterSpacing: 0.6, color: 'rgba(245,243,236,0.55)', marginRight: 4 },
  input: { background: 'rgba(11,18,32,0.9)', color: '#F5F3EC', border: '1px solid rgba(255,255,255,0.16)', borderRadius: 8, padding: '7px 10px', fontSize: 13 },
  btn: { background: 'rgba(255,255,255,0.08)', color: '#F5F3EC', border: '1px solid rgba(255,255,255,0.16)', borderRadius: 8, padding: '7px 12px', fontSize: 13, cursor: 'pointer' },
  btnPrimary: { background: '#A6A181', color: '#0B1220', border: '1px solid #A6A181', borderRadius: 8, padding: '7px 12px', fontSize: 13, fontWeight: 600, cursor: 'pointer' },
  seg: { display: 'inline-flex', borderRadius: 8, overflow: 'hidden', border: '1px solid rgba(255,255,255,0.16)' },
  segBtn: { background: 'transparent', color: 'rgba(245,243,236,0.75)', border: 'none', padding: '7px 11px', fontSize: 12, cursor: 'pointer' },
  segBtnOn: { background: 'rgba(166,161,129,0.28)', color: '#ffffff', border: 'none', padding: '7px 11px', fontSize: 12, cursor: 'pointer', fontWeight: 600 },
  kpis: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 10, marginBottom: 16 },
  kpi: { padding: '12px 14px', borderRadius: 12, background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.08)', cursor: 'pointer' },
  kpiLabel: { fontSize: 11, textTransform: 'uppercase', letterSpacing: 0.5, fontWeight: 600 },
  kpiValue: { fontSize: 22, fontWeight: 700, color: '#ffffff', fontFamily: '"Space Grotesk", system-ui, sans-serif', marginTop: 4 },
  kpiSub: { fontSize: 12, color: 'rgba(245,243,236,0.55)', marginTop: 2 },
  card: { borderRadius: 14, background: 'rgba(255,255,255,0.035)', border: '1px solid rgba(255,255,255,0.08)', overflow: 'hidden' },
  cardHead: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '12px 16px', borderBottom: '1px solid rgba(255,255,255,0.08)' },
  cardTitle: { margin: 0, fontSize: 15, fontWeight: 600, color: '#ffffff', fontFamily: '"Space Grotesk", system-ui, sans-serif' },
  scroll: { overflowX: 'auto' },
  table: { width: '100%', borderCollapse: 'collapse', fontSize: 13 },
  th: { position: 'sticky', top: 0, background: '#101A2E', color: 'rgba(245,243,236,0.7)', fontWeight: 600, fontSize: 11, textTransform: 'uppercase', letterSpacing: 0.5, padding: '9px 10px', textAlign: 'left', borderBottom: '1px solid rgba(255,255,255,0.1)', whiteSpace: 'nowrap' },
  thNum: { position: 'sticky', top: 0, background: '#101A2E', color: 'rgba(245,243,236,0.7)', fontWeight: 600, fontSize: 11, textTransform: 'uppercase', letterSpacing: 0.5, padding: '9px 10px', textAlign: 'right', borderBottom: '1px solid rgba(255,255,255,0.1)', whiteSpace: 'nowrap' },
  td: { padding: '8px 10px', borderBottom: '1px solid rgba(255,255,255,0.06)', verticalAlign: 'top' },
  tdNum: { padding: '8px 10px', borderBottom: '1px solid rgba(255,255,255,0.06)', textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', verticalAlign: 'top' },
  rowLabel: { padding: '10px 12px', borderBottom: '1px solid rgba(255,255,255,0.06)', cursor: 'pointer', whiteSpace: 'nowrap', fontWeight: 600, color: '#ffffff' },
  cellEmpty: { padding: '10px 12px', borderBottom: '1px solid rgba(255,255,255,0.06)', textAlign: 'right', color: 'rgba(245,243,236,0.2)' },
  big: { fontSize: 15, fontWeight: 600, color: '#ffffff' },
  small: { display: 'block', fontSize: 11, color: 'rgba(245,243,236,0.55)', marginTop: 2 },
  mono: { fontFamily: '"IBM Plex Mono", monospace', fontSize: 12 },
  muted: { color: 'rgba(245,243,236,0.5)', fontSize: 12 },
  badge: { display: 'inline-block', padding: '2px 8px', borderRadius: 999, fontSize: 11, fontWeight: 600, whiteSpace: 'nowrap' },
  link: { color: '#8FC7DA', textDecoration: 'none' },
  error: { padding: '12px 14px', borderRadius: 10, background: 'rgba(193,104,60,0.15)', border: '1px solid rgba(193,104,60,0.5)', color: '#E07A4E', marginBottom: 16, fontSize: 13 },
  info: { padding: '10px 14px', borderRadius: 10, background: 'rgba(143,199,218,0.10)', border: '1px solid rgba(143,199,218,0.35)', color: '#8FC7DA', marginBottom: 16, fontSize: 13 },
  note: { fontSize: 12, color: 'rgba(245,243,236,0.55)', padding: '10px 16px', lineHeight: 1.5 },
  sortable: { cursor: 'pointer', userSelect: 'none' },
})

// ── Page ─────────────────────────────────────────────────────────────────────
export default function PortefeuilleBlgSagePage() {
  return (
    <Suspense fallback={<div style={s.page}>Chargement…</div>}>
      <PortefeuilleBlgSageContent />
    </Suspense>
  )
}

function PortefeuilleBlgSageContent() {
  const router = useRouter()
  const searchParams = useSearchParams()

  const [vue, setVue] = useState<'portefeuille' | 'corrections' | 'deee' | 'alertes'>(() => { const v = searchParams.get('vue'); return v === 'corrections' || v === 'deee' || v === 'alertes' ? v : 'portefeuille' })
  const [cdcDeee, setCdcDeee] = useState(searchParams.get('cdc') || '')
  const [domaine, setDomaine] = useState<Domaine>(searchParams.get('domaine') === 'achat' ? 'ACHAT' : 'VENTE')
  const SITUATIONS = domaine === 'ACHAT' ? SITUATIONS_ACHAT : SITUATIONS_VENTE
  const T = TEXTES[domaine]
  const [agence, setAgence] = useState<string>(searchParams.get('agence') ?? '')
  const [reliquats, setReliquats] = useState<Reliquats>(() => {
    const r = searchParams.get('reliquats')
    return r === 'masques' || r === 'seuls' ? r : 'inclus'
  })
  // Le filtre ne concerne que les achats.
  const pReliquats: Reliquats = domaine === 'ACHAT' ? reliquats : 'inclus'
  const [metric, setMetric] = useState<Metric>('nb')
  const [selection, setSelection] = useState<Selection>(() => {
    const v = searchParams.get('verdict')
    return { statut: searchParams.get('statut'), situation: searchParams.get('situation'), verdict: isVerdict(v) ? v : null }
  })
  // Liste ouverte depuis la synthèse direction : filtre exact, valable tant que la sélection n'a pas changé.
  const [cible, setCible] = useState<{ sel: Selection; label: string; test: (r: ListeRow) => boolean } | null>(null)
  const focus = cible && cible.sel === selection ? cible : null
  const hasSelection = selection.statut !== null || selection.situation !== null || selection.verdict !== null || focus !== null

  // Données : réponse mémorisée avec la clé de requête qui l'a produite.
  const [refreshTick, setRefreshTick] = useState(0)
  const matriceKey = JSON.stringify([domaine, agence, pReliquats, refreshTick])
  const listeKey = JSON.stringify([domaine, selection, agence, pReliquats, refreshTick])
  const [matriceState, setMatriceState] = useState<{ key: string; data: MatricePayload | null; error: string | null } | null>(null)
  const [listeState, setListeState] = useState<{ key: string; rows: ListeRow[]; error: string | null } | null>(null)
  const matrice = matriceState?.data ?? null
  const loadingMatrice = matriceState?.key !== matriceKey
  const rows = useMemo(() => (hasSelection ? listeState?.rows ?? [] : []), [hasSelection, listeState])
  const loadingListe = hasSelection && listeState?.key !== listeKey
  const [recalcul, setRecalcul] = useState<{ running: boolean; message: string | null; error: string | null }>({ running: false, message: null, error: null })
  const [sync, setSync] = useState<SyncEtat>({ phase: 'idle', message: null, error: null })
  const [syncLog, setSyncLog] = useState<SyncLogEntry[] | null>(null)
  const syncActif = useRef(true)
  const syntheseRef = useRef<{ portefeuilles: SynthesePortefeuilles | null; stock: SyntheseStock | null }>({ portefeuilles: null, stock: null })
  useEffect(() => {
    syncActif.current = true
    return () => {
      syncActif.current = false
    }
  }, [])
  const error = sync.error ?? recalcul.error ?? matriceState?.error ?? (hasSelection ? listeState?.error : null) ?? null

  const [search, setSearch] = useState('')
  const [masquerRecentes, setMasquerRecentes] = useState(false)
  const [ecartDatesSeul, setEcartDatesSeul] = useState(false)
  const [ecartFiltre, setEcartFiltre] = useState<EcartFiltre>(() => {
    const e = searchParams.get('ecart')
    return e === 'FRAIS' || e === 'ARTICLES' ? e : ''
  })
  const [ouvertes, setOuvertes] = useState<Set<string>>(new Set())
  const [lignesParCdc, setLignesParCdc] = useState<Record<string, LignesState>>({})
  const [sortKey, setSortKey] = useState<SortKey>('blg_reste_ht')
  const [sortAsc, setSortAsc] = useState(false)
  const [limit, setLimit] = useState(300)

  // URL
  useEffect(() => {
    const p = new URLSearchParams()
    if (vue !== 'portefeuille') p.set('vue', vue)
    if (vue === 'deee' && cdcDeee) p.set('cdc', cdcDeee)
    if (selection.statut) p.set('statut', selection.statut)
    if (selection.situation) p.set('situation', selection.situation)
    if (selection.verdict) p.set('verdict', selection.verdict)
    if (agence) p.set('agence', agence)
    if (domaine === 'ACHAT') p.set('domaine', 'achat')
    if (domaine === 'ACHAT' && reliquats !== 'inclus') p.set('reliquats', reliquats)
    if (domaine === 'VENTE' && ecartFiltre) p.set('ecart', ecartFiltre)
    const qs = p.toString()
    router.replace(qs ? `?${qs}` : '?', { scroll: false })
  }, [vue, cdcDeee, selection, agence, domaine, reliquats, ecartFiltre, router])

  // Matrice
  useEffect(() => {
    let active = true
    const key = matriceKey
    supabase.rpc('get_portefeuille_blg_sage_matrice', { p_agence: agence || null, p_domaine: domaine, p_reliquats: pReliquats }).then(({ data, error: err }) => {
      if (!active) return
      if (err) {
        setMatriceState({ key, data: null, error: `Matrice : ${err.message}` })
        return
      }
      const payload = (data ?? {}) as Partial<MatricePayload>
      setMatriceState({
        key,
        error: null,
        data: {
          refreshed_at: payload.refreshed_at ?? null,
          blg_synchro: payload.blg_synchro ?? null,
          sage_import: payload.sage_import ?? null,
          agences: payload.agences ?? [],
          statuts_a_qualifier: payload.statuts_a_qualifier ?? [],
          reliquats: { nb: num(payload.reliquats?.nb), reste: num(payload.reliquats?.reste) },
          valeurs: payload.valeurs
            ? (Object.fromEntries(Object.entries(payload.valeurs).map(([k, v]) => [k, num(v)])) as Valeurs)
            : null,
          rows: (payload.rows ?? []).map((r) => ({
            ...r,
            nb: num(r.nb),
            nb_recent: num(r.nb_recent),
            blg_montant_ht: num(r.blg_montant_ht),
            blg_reste_ht: num(r.blg_reste_ht),
            sage_montant_en_cours: num(r.sage_montant_en_cours),
            sage_montant_facture: num(r.sage_montant_facture),
            blg_reste_facturer_ht: num(r.blg_reste_facturer_ht),
            ecart_valeur_ht: num(r.ecart_valeur_ht),
          })),
        },
      })
    })
    return () => {
      active = false
    }
  }, [matriceKey, agence, domaine, pReliquats])

  // Liste
  useEffect(() => {
    if (!hasSelection) return
    let active = true
    const key = listeKey
    supabase
      .rpc('get_portefeuille_blg_sage_liste', {
        p_statut: selection.statut,
        p_situation: selection.situation,
        p_verdict: selection.verdict,
        p_agence: agence || null,
        p_domaine: domaine,
        p_reliquats: pReliquats,
      })
      .then(({ data, error: err }) => {
        if (!active) return
        if (err) {
          setListeState({ key, rows: [], error: `Liste : ${err.message}` })
          return
        }
        const payload = (data ?? {}) as { rows?: ListeRow[] }
        setListeState({ key, rows: payload.rows ?? [], error: null })
      })
    return () => {
      active = false
    }
  }, [listeKey, hasSelection, selection, agence, domaine, pReliquats])

  // ── Agrégats ──────────────────────────────────────────────────────────────
  const statuts = useMemo(() => {
    const m = new Map<string, { code: string; libelle: string; ordre: number }>()
    for (const r of matrice?.rows ?? []) if (!m.has(r.statut_code)) m.set(r.statut_code, { code: r.statut_code, libelle: r.statut_libelle, ordre: r.statut_ordre })
    return Array.from(m.values()).sort((a, b) => a.ordre - b.ordre)
  }, [matrice])

  const agg = useMemo(() => {
    const m = new Map<string, Agg>()
    const add = (key: string, r: MatriceRow) => {
      const cur = m.get(key) ?? emptyAgg()
      cur.nb += r.nb
      cur.nb_recent += r.nb_recent
      cur.reste += r.blg_reste_ht
      cur.blg += r.blg_montant_ht
      cur.sage += r.sage_montant_en_cours
      cur.facture += r.sage_montant_facture
      cur.ecart += num(r.ecart_valeur_ht)
      cur.verdicts.add(r.verdict)
      m.set(key, cur)
    }
    for (const r of matrice?.rows ?? []) {
      add(`${r.statut_code}|${r.situation_code}`, r)
      add(`${r.statut_code}|*`, r)
      add(`*|${r.situation_code}`, r)
      add('*|*', r)
      add(`V|${r.verdict}`, r)
    }
    return m
  }, [matrice])

  // Une case peut mêler plusieurs verdicts (ex. Absente de BLG : du jour / plus ancienne) : on affiche le plus grave.
  const cellVerdict = (statut: string, situation: string): Verdict | null => {
    const vs = agg.get(`${statut}|${situation}`)?.verdicts
    return vs ? VERDICT_ORDRE.find((v) => vs.has(v)) ?? null : null
  }
  const aQualifier = new Set(matrice?.statuts_a_qualifier ?? [])

  // ── Liste filtrée / triée ─────────────────────────────────────────────────
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    let out = focus ? rows.filter(focus.test) : rows
    if (q) {
      out = out.filter((r) =>
        [r.reference, r.numero_tiers, r.intitule_tiers, r.agence, r.collaborateur, r.sage_pieces_en_cours, r.sage_factures, r.archive_motif, ...(r.lignes_ecart ?? []).map((l) => l.reference_article)]
          .some((v) => (v ?? '').toLowerCase().includes(q)),
      )
    }
    if (masquerRecentes) out = out.filter((r) => !r.facture_recente)
    if (ecartDatesSeul && domaine === 'VENTE') out = out.filter(hasEcartDate)
    if (ecartFiltre) out = out.filter((r) => ecartsDe(r).some((e) => e === ecartFiltre) || causesDe(r).some((c) => c.code === ecartFiltre))
    const dir = sortAsc ? 1 : -1
    const val = (r: ListeRow): string | number => {
      switch (sortKey) {
        case 'blg_reste_ht': return num(r.blg_reste_ht)
        case 'blg_montant_ht': return num(r.blg_montant_ht)
        case 'sage_montant_facture': return num(r.sage_montant_facture)
        case 'ecart_valeur_ht': return Math.abs(num(r.ecart_valeur_ht))
        default: return ((r[sortKey] as string | null) ?? '').toString()
      }
    }
    return [...out].sort((a, b) => {
      const va = val(a)
      const vb = val(b)
      if (typeof va === 'number' && typeof vb === 'number') return (va - vb) * dir
      return String(va).localeCompare(String(vb), 'fr') * dir
    })
  }, [rows, focus, search, masquerRecentes, ecartDatesSeul, ecartFiltre, domaine, sortKey, sortAsc])

  const listeTotaux = useMemo(
    () => ({
      nb: filtered.length,
      reste: filtered.reduce((a, r) => a + num(r.blg_reste_ht), 0),
      blg: filtered.reduce((a, r) => a + num(r.blg_montant_ht), 0),
      recentes: rows.filter((r) => r.facture_recente).length,
      ecartDates: rows.filter(hasEcartDate).length,
      ecartValeur: filtered.reduce((a, r) => a + num(r.ecart_valeur_ht), 0),
      nbEcartValeur: filtered.filter((r) => ecartsDe(r).length > 0).length,
    }),
    [filtered, rows],
  )

  const toggleSort = (k: SortKey) => {
    if (sortKey === k) setSortAsc((v) => !v)
    else {
      setSortKey(k)
      setSortAsc(k === 'reference' || k === 'intitule_tiers' || k === 'agence')
    }
  }

  // ── Détail des lignes (dates souhaitées) ──────────────────────────────────
  const toggleLignes = (ref: string) => {
    setOuvertes((prev) => {
      const next = new Set(prev)
      if (next.has(ref)) next.delete(ref)
      else next.add(ref)
      return next
    })
    if (lignesParCdc[ref] && !lignesParCdc[ref].error) return
    setLignesParCdc((prev) => ({ ...prev, [ref]: { loading: true, error: null, lignes: [], valeurs: [], causes: [], erreurValeurs: null } }))
    if (domaine === 'ACHAT') {
      void supabase.rpc('get_portefeuille_blg_sage_lignes_achats', { p_reference: ref }).then(({ data, error: err }) => {
        setLignesParCdc((prev) => ({
          ...prev,
          [ref]: { loading: false, error: err ? err.message : null, lignes: [], valeurs: [], causes: [], erreurValeurs: null, achats: (data ?? []) as LigneAchat[] },
        }))
      })
      return
    }
    void Promise.all([
      supabase.rpc('get_portefeuille_blg_sage_lignes_dates', { p_reference: ref }),
      supabase.rpc('get_portefeuille_blg_sage_lignes_valeurs', { p_reference: ref }),
    ]).then(([dates, valeurs]) => {
      const pd = (dates.data ?? {}) as { lignes?: LigneDate[] }
      const pv = (valeurs.data ?? {}) as { lignes?: LigneValeur[]; causes?: CauseLigne[] }
      setLignesParCdc((prev) => ({
        ...prev,
        [ref]: {
          loading: false,
          error: dates.error ? dates.error.message : null,
          lignes: dates.error ? [] : pd.lignes ?? [],
          valeurs: valeurs.error ? [] : pv.lignes ?? [],
          causes: valeurs.error ? [] : pv.causes ?? [],
          erreurValeurs: valeurs.error ? valeurs.error.message : null,
        },
      }))
    })
  }

  const select = (sel: Selection) => {
    const same = sel.statut === selection.statut && sel.situation === selection.situation && sel.verdict === selection.verdict
    setSelection(same ? { statut: null, situation: null, verdict: null } : sel)
    setLimit(300)
  }
  const isSelected = (sel: Selection) =>
    sel.statut === selection.statut && sel.situation === selection.situation && sel.verdict === selection.verdict

  const selectionLabel = useMemo(() => {
    if (focus) return focus.label
    const parts: string[] = []
    if (selection.verdict) parts.push(VERDICTS[selection.verdict].label)
    if (selection.statut) parts.push(`BLG : ${statuts.find((x) => x.code === selection.statut)?.libelle ?? selection.statut}`)
    if (selection.situation) parts.push(`SAGE : ${SITUATIONS.find((x) => x.code === selection.situation)?.label ?? selection.situation}`)
    return parts.join(' · ') || 'Toutes les commandes'
  }, [selection, statuts, SITUATIONS, focus])

  // ── Recalcul ──────────────────────────────────────────────────────────────
  const recalculer = async () => {
    setRecalcul({ running: true, message: 'Recalcul en cours (≈ 20 s)…', error: null })
    const { data, error: err } = await supabase.rpc('refresh_portefeuille_blg_sage')
    if (err) {
      setRecalcul({ running: false, message: null, error: `Le recalcul a échoué : ${err.message}` })
      return
    }
    const res = (data ?? {}) as { rows?: number; skipped?: boolean }
    setRecalcul({
      running: false,
      error: null,
      message: res.skipped ? 'Un recalcul était déjà en cours : résultat affiché dans quelques secondes.' : `Recalcul terminé : ${nf0.format(num(res.rows))} commandes.`,
    })
    setLignesParCdc({})
    setOuvertes(new Set())
    setRefreshTick((n) => n + 1)
  }

  // ── Synchro BLG (VPS) puis recalcul ───────────────────────────────────────
  const derniereSynchro = async (): Promise<{ derniere: number; lignes: SyncLogEntry[] }> => {
    const { data } = await supabase.rpc('get_last_sync_status')
    const lignes = (data ?? []) as SyncLogEntry[]
    const derniere = lignes.reduce((m, l) => Math.max(m, new Date(l.finished_at).getTime() || 0), 0)
    return { derniere, lignes }
  }

  const lancerSynchroBlg = async () => {
    setSync({ phase: 'lancement', message: 'Lancement de la synchro BLG sur le VPS…', error: null })
    setRecalcul({ running: false, message: null, error: null })
    const avant = (await derniereSynchro()).derniere
    try {
      const res = await fetch('/api/blg-sync', { method: 'POST' })
      const data = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) {
        setSync({ phase: 'idle', message: null, error: `Synchro BLG : ${data.error || res.statusText}` })
        return
      }
    } catch (e) {
      setSync({ phase: 'idle', message: null, error: `Impossible de joindre le serveur de synchro : ${(e as Error).message}` })
      return
    }
    // Suivi dans blg.sync_log : la synchro écrit une ligne par table ; terminée quand plus
    // rien n'arrive pendant 45 s après au moins une table synchronisée (8 min maximum).
    const debut = Date.now()
    let vu = avant
    let dernierMouvement = 0
    while (syncActif.current && Date.now() - debut < 8 * 60_000) {
      const ecoule = Math.round((Date.now() - debut) / 1000)
      setSync({
        phase: 'en_cours',
        message: `Synchro BLG en cours sur le VPS (${ecoule} s)… ${dernierMouvement ? 'tables en cours de mise à jour' : 'en attente des premières tables'} — le portefeuille sera recalculé à la fin (en général 1 à 3 min).`,
        error: null,
      })
      await new Promise((r) => setTimeout(r, 15_000))
      if (!syncActif.current) return
      const { derniere } = await derniereSynchro()
      if (derniere > vu) {
        vu = derniere
        dernierMouvement = Date.now()
      } else if (dernierMouvement && Date.now() - dernierMouvement >= 45_000) {
        break
      }
    }
    if (!syncActif.current) return
    if (!dernierMouvement) {
      setSync({ phase: 'idle', message: null, error: 'Aucune table BLG synchronisée depuis le lancement : vérifier l’état de la synchro (VPS).' })
      return
    }
    setSync({ phase: 'recalcul', message: 'Synchro BLG terminée — recalcul du portefeuille…', error: null })
    await recalculer()
    setSync({ phase: 'idle', message: `Synchro BLG terminée à ${new Date(vu).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}, portefeuille recalculé.`, error: null })
  }

  const etatSynchro = async () => {
    if (syncLog) {
      setSyncLog(null)
      return
    }
    setSyncLog((await derniereSynchro()).lignes)
  }
  const syncEnCours = sync.phase !== 'idle'

  // ── Export Excel ──────────────────────────────────────────────────────────
  const exportExcel = async () => {
    const wb = new ExcelJS.Workbook()
    wb.creator = 'CEGECLIM by A3C'
    const wsM = wb.addWorksheet('Matrice')
    wsM.addRow([
      T.titre,
      `Calcul : ${fmtDateTime(matrice?.refreshed_at)}`,
      agence ? `${T.lieu} : ${agence}` : 'Tous',
      ...(domaine === 'ACHAT' ? [`Reliquats terminées : ${RELIQUATS_LABELS[reliquats]}`] : []),
    ])
    wsM.addRow([])
    const h = wsM.addRow(['Statut BLG', ...SITUATIONS.flatMap((x) => [`${x.label} (nb)`, `${x.label} (${T.resteCourt} HT)`]), 'Total (nb)', `Total (${T.resteCourt} HT)`])
    h.font = { bold: true }
    for (const st of statuts) {
      const cells = SITUATIONS.flatMap((x) => {
        const a = agg.get(`${st.code}|${x.code}`)
        return a ? [a.nb, Math.round(a.reste * 100) / 100] : [null, null]
      })
      const t = agg.get(`${st.code}|*`)
      wsM.addRow([st.libelle, ...cells, t?.nb ?? 0, Math.round((t?.reste ?? 0) * 100) / 100])
    }
    wsM.addRow([])
    const hv = wsM.addRow(['Verdict', 'Commandes', `${T.reste} HT`])
    hv.font = { bold: true }
    for (const v of VERDICT_ORDRE) {
      const a = agg.get(`V|${v}`)
      wsM.addRow([VERDICTS[v].label, a?.nb ?? 0, Math.round((a?.reste ?? 0) * 100) / 100])
    }
    wsM.columns.forEach((c, i) => { c.width = i === 0 ? 26 : 16 })

    const synthese = lignesSynthese(syntheseRef.current.portefeuilles, syntheseRef.current.stock)
    if (synthese.length) {
      const wsS = wb.addWorksheet('Synthèse direction')
      wsS.addRow(['Synthèse direction SAGE ↔ BLG — toutes agences', `Calcul : ${fmtDateTime(syntheseRef.current.portefeuilles?.refreshed_at)}`])
      wsS.addRow([])
      wsS.addRow(['Rubrique', 'Nombre / quantité SAGE', 'Nombre / quantité BLG', 'Valeur SAGE HT', 'Valeur BLG HT', 'Écart BLG − SAGE HT']).font = { bold: true }
      for (const l of synthese) {
        wsS.addRow([l.titre, l.sageNb, l.blgNb, l.sageHt, l.blgHt, l.blgHt - l.sageHt]).font = { bold: true }
        for (const p of l.points) wsS.addRow([`   ${p.info ? 'Pour info — ' : 'À corriger — '}${p.label}`, p.nb, null, p.ht ?? null])
      }
      wsS.columns.forEach((c, i) => {
        c.width = i === 0 ? 74 : 22
        if (i > 2) c.numFmt = '#,##0 €'
      })
    }

    if (filtered.length) {
      const ws = wb.addWorksheet('Liste')
      const cols: [string, (r: ListeRow) => unknown][] = [
        ['Verdict', (r) => VERDICTS[r.verdict]?.label ?? r.verdict],
        ['CDC', (r) => r.reference],
        ['Lien BLG', (r) => (r.lien_blg ? { text: 'Ouvrir', hyperlink: r.lien_blg } : '')],
        ['Statut BLG', (r) => r.statut_libelle],
        ['Motif archivage', (r) => r.archive_motif ?? ''],
        ['Livraison BLG', (r) => LIVRAISON_LABELS[r.blg_delivery_status ?? ''] ?? r.blg_delivery_status ?? ''],
        ['Facturation BLG', (r) => FACTURATION_LABELS[r.blg_invoice_status ?? ''] ?? r.blg_invoice_status ?? ''],
        ['Date cde BLG', (r) => fmtDate(r.blg_order_date)],
        ['Dernière modif BLG', (r) => fmtDate(r.blg_last_update)],
        ...(domaine === 'VENTE'
          ? ([
              ['Livr. souhaitée SAGE (entête)', (r) => fmtDate(r.sage_date_livraison)],
              ['Livr. souhaitée BLG (entête)', (r) => fmtDate(r.blg_date_livraison_souhaitee)],
              ['Écart date entête', (r) => (r.ecart_date_entete ? 'Oui' : '')],
              ['Livr. souhaitée SAGE (lignes à livrer)', (r) => fmtPlage(r.sage_lignes_date_min, r.sage_lignes_date_max)],
              ['Livr. souhaitée BLG (lignes à livrer)', (r) => fmtPlage(r.blg_lignes_date_min, r.blg_lignes_date_max)],
              ['Lignes comparées (date)', (r) => num(r.nb_lignes_dates_comparees)],
              ['Lignes en écart de date', (r) => num(r.nb_lignes_ecart_date)],
            ] as [string, (r: ListeRow) => unknown][])
          : ([['Réception prévue SAGE', (r) => fmtDate(r.sage_date_livraison)]] as [string, (r: ListeRow) => unknown][])),
        ...(domaine === 'VENTE'
          ? ([
              ['Reste à facturer BLG HT (frais compris, hors DEEE et surtaxe transport)', (r) => (r.ecart_type ? num(r.blg_reste_facturer_ht) : '')],
              ['Écart valeur BLG − SAGE HT', (r) => (r.ecart_type ? num(r.ecart_valeur_ht) : '')],
              ['DEEE BLG (hors écart)', (r) => (r.ecart_type ? num(r.blg_deee_ht) : '')],
              ['dont frais / régul / gestes', (r) => (r.ecart_type ? num(r.ecart_frais_ht) : '')],
              ['dont articles (quantité, prix, remise)', (r) => (r.ecart_type ? num(r.ecart_articles_ht) : '')],
              ['Causes de l’écart', (r) => causesDe(r).map((c) => `${ECARTS[c.code].label} ${nfEurSigne.format(c.montant)}${c.articles.length ? ` (${c.articles.join(', ')})` : ''}`).join(' ; ')],
              ['Verdict de statut', (r) => (r.verdict_statut ? VERDICTS[r.verdict_statut]?.label ?? r.verdict_statut : '')],
            ] as [string, (r: ListeRow) => unknown][])
          : ([
              ['Reste à recevoir BLG HT (frais compris)', (r) => (r.ecart_type ? num(r.blg_reste_facturer_ht) : '')],
              ['Reste à recevoir SAGE HT', (r) => (r.ecart_type ? num(r.sage_valeur_ht) : '')],
              ['Écart valeur BLG − SAGE HT', (r) => (r.ecart_type ? num(r.ecart_valeur_ht) : '')],
              ['Causes de l’écart', (r) => causesDe(r).map((c) => `${ECARTS[c.code].label} ${nfEurSigne.format(c.montant)}${c.articles.length ? ` (${c.articles.join(', ')})` : ''}`).join(' ; ')],
              ['Verdict de statut', (r) => (r.verdict_statut ? VERDICTS[r.verdict_statut]?.label ?? r.verdict_statut : '')],
            ] as [string, (r: ListeRow) => unknown][])),
        ['N° tiers', (r) => r.numero_tiers ?? ''],
        [T.tiers, (r) => r.intitule_tiers ?? ''],
        [T.lieu, (r) => r.agence ?? ''],
        ['Collaborateur', (r) => r.collaborateur ?? ''],
        ['Lignes BLG', (r) => num(r.blg_nb_lignes)],
        ['Lignes BLG à livrer', (r) => num(r.blg_nb_lignes_a_livrer)],
        ['Montant BLG HT', (r) => num(r.blg_montant_ht)],
        [`${T.reste} HT`, (r) => num(r.blg_reste_ht)],
        ['Situation SAGE', (r) => r.situation_libelle],
        [T.piecesSage, (r) => r.sage_pieces_en_cours ?? ''],
        ['Montant SAGE en cours HT', (r) => num(r.sage_montant_en_cours)],
        [T.facturesSage, (r) => r.sage_factures ?? ''],
        ['Montant facturé HT', (r) => num(r.sage_montant_facture)],
        ['Dernière facture', (r) => fmtDate(r.sage_derniere_facture)],
        ['Facture récente (≤ 2 j)', (r) => (r.facture_recente ? 'Oui' : '')],
      ]
      ws.addRow([selectionLabel])
      const hr = ws.addRow(cols.map((c) => c[0]))
      hr.font = { bold: true }
      for (const r of filtered) ws.addRow(cols.map((c) => c[1](r)))
      ws.columns.forEach((c) => { c.width = 16 })
      ws.views = [{ state: 'frozen', ySplit: 2 }]

      const enEcart = domaine === 'ACHAT' ? filtered.filter((r) => causesDe(r).length > 0 && r.lignes_ecart?.length) : []
      if (enEcart.length) {
        const wsL = wb.addWorksheet('Lignes en écart')
        wsL.addRow(['CDF', 'Fournisseur', 'Article', 'Désignation', 'Cause', 'Lignes SAGE', 'Reste SAGE', 'Montant SAGE HT', 'Lignes BLG', 'Commandé BLG', 'Reçu BLG', 'Facturé BLG', 'Reste BLG', 'Montant BLG HT', 'Écart BLG − SAGE HT', 'Constat']).font = { bold: true }
        for (const r of enEcart) {
          for (const l of r.lignes_ecart ?? []) {
            wsL.addRow([r.reference, r.intitule_tiers ?? '', l.reference_article ?? '', l.designation ?? '', l.cause ? ECARTS[l.cause].label : '', num(l.sage_nb), num(l.sage_qte), num(l.sage_montant), num(l.blg_nb), num(l.blg_qte), num(l.blg_qte_recue), num(l.blg_qte_facturee), num(l.blg_qte_reste), num(l.blg_montant), num(l.ecart), constatAchat(l)])
          }
        }
        wsL.columns.forEach((c, i) => { c.width = [12, 22, 22, 46, 24][i] ?? (i === 15 ? 80 : 16) })
        wsL.views = [{ state: 'frozen', ySplit: 1 }]
      }
    }

    const buf = await wb.xlsx.writeBuffer()
    const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `portefeuille_blg_sage_${domaine.toLowerCase()}_${new Date().toISOString().slice(0, 10)}.xlsx`
    a.click()
    URL.revokeObjectURL(url)
  }

  // ── Rendu d'une case ──────────────────────────────────────────────────────
  const renderValue = (a?: Agg, verdict: Verdict | null = null) => {
    if (!a) return null
    const main =
      metric === 'nb'
        ? nf0.format(a.nb)
        : metric === 'reste'
          ? nfEur.format(a.reste)
          : metric === 'sage'
            ? nfEur.format(a.sage)
            : metric === 'ecart'
              ? (Math.abs(a.ecart) < 0.5 ? '0 €' : nfEurSigne0.format(a.ecart))
              : nfEur.format(a.facture)
    const sub = metric === 'nb' ? `reste BLG ${nfEur.format(a.reste)}` : `${nf0.format(a.nb)} cde`
    return (
      <>
        <span style={{ ...s.big, ...(verdict && verdict !== 'OK' ? { color: tc(VERDICTS[verdict].color), fontWeight: 700 } : {}) }}>{main}</span>
        <span style={s.small}>{sub}</span>
      </>
    )
  }

  const cellStyle = (verdict: Verdict | null, selected: boolean): React.CSSProperties => {
    const v = verdict ? VERDICTS[verdict] : null
    return {
      padding: '10px 12px',
      borderBottom: tc('1px solid rgba(255,255,255,0.06)'),
      textAlign: 'right',
      cursor: 'pointer',
      whiteSpace: 'nowrap',
      fontVariantNumeric: 'tabular-nums',
      background: v ? tc(v.bg) : undefined,
      borderLeft: v ? `6px solid ${tc(v.color)}` : undefined,
      outline: v && verdict !== 'OK' ? `1px solid ${tc(v.color)}` : undefined,
      outlineOffset: -1,
      boxShadow: selected ? `inset 0 0 0 2px ${tc('#A6A181')}` : undefined,
    }
  }

  const total = agg.get('*|*')

  const onglets = (
    <div style={{ ...s.seg, marginBottom: 16 }}>
      {([['portefeuille', 'Portefeuille'], ['alertes', 'Alertes de valeur'], ['corrections', 'Corrections à faire'], ['deee', 'DEEE par commande']] as ['portefeuille' | 'corrections' | 'deee' | 'alertes', string][]).map(([k, l]) => (
        <button key={k} type="button" aria-pressed={vue === k} style={{ ...(vue === k ? s.segBtnOn : s.segBtn), fontSize: 15, padding: '10px 18px' }} onClick={() => setVue(k)}>{l}</button>
      ))}
    </div>
  )

  if (vue !== 'portefeuille') {
    return (
      <div style={s.page}>
        <h1 style={{ ...s.title, marginBottom: 14 }}>Portefeuille BLG ↔ SAGE</h1>
        {onglets}
        {vue === 'deee' ? <DeeeCommande initiale={cdcDeee} onChercher={setCdcDeee} /> : vue === 'alertes' ? <AlertesPhoto /> : <CorrectionsBlg />}
      </div>
    )
  }

  return (
    <div style={s.page}>
      <div style={s.header}>
        <div>
          <h1 style={s.title}>{T.titre}</h1>
          <p style={s.subtitle}>{T.sousTitre}</p>
        </div>
        <div style={s.fresh}>
          {domaine === 'ACHAT' ? 'Calcul' : 'Statuts'} : {fmtDateTime(matrice?.refreshed_at)}{domaine === 'ACHAT' ? '' : ' · écarts de valeur : toutes les 5 min'}
          {loadingMatrice ? ' · chargement…' : ''}
          <br />
          Synchro BLG : {fmtDateTime(matrice?.blg_synchro)} · SAGE figé, dernier import : {fmtDateTime(matrice?.sage_import)}
        </div>
      </div>

      {onglets}

      {error && <div style={s.error}>{error}</div>}
      {sync.message && <div style={s.info}>{sync.message}</div>}
      {recalcul.message && !syncEnCours && <div style={s.info}>{recalcul.message}</div>}
      {syncLog && (
        <div style={{ ...s.card, marginBottom: 16 }}>
          <div style={s.cardHead}>
            <h2 style={s.cardTitle}>Dernières tables BLG synchronisées</h2>
            <button type="button" style={s.btn} onClick={() => setSyncLog(null)}>Fermer</button>
          </div>
          <table style={s.table}>
            <tbody>
              {syncLog.map((l, i) => (
                <tr key={`${l.table_name}-${i}`}>
                  <td style={{ ...s.td, ...s.mono }}>{l.table_name}</td>
                  <td style={s.tdNum}>{nf0.format(num(l.rows_synced))} lignes</td>
                  <td style={{ ...s.td, color: tc(l.status === 'ok' ? '#7FC79A' : '#E07A4E'), fontWeight: 700 }}>{l.status}</td>
                  <td style={{ ...s.td, ...s.muted }}>{fmtDateTime(l.finished_at)}</td>
                </tr>
              ))}
              {syncLog.length === 0 && (
                <tr>
                  <td style={s.td}>Aucune synchro enregistrée.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      <SyntheseDirection
        refreshTick={refreshTick}
        onData={(d) => { syntheseRef.current = d }}
        onSelect={(c: SyntheseCible) => {
          const sel: Selection = { statut: c.statut ?? null, situation: c.situation ?? null, verdict: c.verdict ?? null }
          setDomaine(c.domaine)
          setAgence('')
          setEcartFiltre('')
          setMasquerRecentes(false)
          setEcartDatesSeul(false)
          setReliquats(c.reliquats ?? 'inclus')
          setSelection(sel)
          setCible({ sel, label: c.label, test: c.test })
          setSearch('')
          setLimit(300)
          setTimeout(() => document.getElementById('liste-portefeuille')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 150)
        }}
      />

      <div style={s.toolbar}>
        <div style={s.seg}>
          {([['VENTE', 'Ventes (CDC)'], ['ACHAT', 'Achats (CDF)']] as [Domaine, string][]).map(([k, l]) => (
            <button
              key={k}
              type="button"
              style={domaine === k ? s.segBtnOn : s.segBtn}
              onClick={() => {
                if (k === domaine) return
                setDomaine(k)
                setAgence('')
                setEcartFiltre('')
                setSelection({ statut: null, situation: null, verdict: null })
                setSearch('')
                setLimit(300)
              }}
            >
              {l}
            </button>
          ))}
        </div>
        <span style={{ ...s.label, marginLeft: 8 }}>{T.lieu}</span>
        <select style={s.input} value={agence} onChange={(e) => { setAgence(e.target.value); setLimit(300) }}>
          <option value="">Toutes</option>
          {(matrice?.agences ?? []).map((a) => (
            <option key={a} value={a}>{a}</option>
          ))}
        </select>
        {domaine === 'ACHAT' && (
          <>
            <span
              style={{ ...s.label, marginLeft: 8 }}
              title="CDF terminées dans BLG, sorties du portefeuille SAGE, dont des lignes BLG portent encore une quantité non reçue"
            >
              Reliquats terminées{matrice ? ` (${nf0.format(matrice.reliquats.nb)} · ${nfEur.format(matrice.reliquats.reste)})` : ''}
            </span>
            <div style={s.seg}>
              {(['inclus', 'masques', 'seuls'] as Reliquats[]).map((k) => (
                <button
                  key={k}
                  type="button"
                  style={reliquats === k ? s.segBtnOn : s.segBtn}
                  onClick={() => {
                    if (k === reliquats) return
                    setReliquats(k)
                    setLimit(300)
                  }}
                >
                  {RELIQUATS_LABELS[k]}
                </button>
              ))}
            </div>
          </>
        )}
        <span style={{ ...s.label, marginLeft: 8 }}>Afficher</span>
        <div style={s.seg}>
          {([['nb', 'Commandes'], ['reste', T.reste], ['sage', 'En cours SAGE'], ['facture', 'Facturé SAGE'], ['ecart', 'Écart valeur BLG − SAGE']] as [Metric, string][]).map(([k, l]) => (
            <button key={k} type="button" style={metric === k ? s.segBtnOn : s.segBtn} onClick={() => setMetric(k)}>{l}</button>
          ))}
        </div>
        <div style={{ flex: 1 }} />
        <button
          type="button"
          style={s.btn}
          onClick={() => void lancerSynchroBlg()}
          disabled={syncEnCours || recalcul.running}
          title="Lance la synchro BLG sur le VPS (comme l’écran Clients SAGE / BLG), puis recalcule le portefeuille quand elle est terminée"
        >
          {syncEnCours ? 'Synchro BLG…' : '↻ Synchro BLG'}
        </button>
        <button type="button" style={{ ...s.btn, background: 'transparent', border: 'none', color: tc('#E0A961'), padding: '7px 4px', fontSize: 12 }} onClick={() => void etatSynchro()}>
          État de la synchro
        </button>
        <button type="button" style={s.btn} onClick={() => void recalculer()} disabled={recalcul.running || syncEnCours}>
          {recalcul.running ? 'Recalcul…' : 'Recalculer'}
        </button>
        <button type="button" style={s.btnPrimary} onClick={() => void exportExcel()} disabled={!matrice}>Export Excel</button>
      </div>

      {/* Verdicts */}
      <div style={s.kpis}>
        {VERDICT_ORDRE.map((v) => {
          const a = agg.get(`V|${v}`)
          const sel: Selection = { statut: null, situation: null, verdict: v }
          const meta = VERDICTS[v]
          return (
            <div
              key={v}
              style={{ ...s.kpi, borderLeft: `4px solid ${tc(meta.color)}`, ...(isSelected(sel) ? { background: tc(meta.bg), borderColor: tc(meta.color) } : {}) }}
              onClick={() => a && select(sel)}
              title={meta.hint}
            >
              <div style={{ ...s.kpiLabel, color: tc(meta.color) }}>{meta.label}</div>
              <div style={s.kpiValue}>{nf0.format(a?.nb ?? 0)}</div>
              <div style={s.kpiSub}>
                {v === 'ECART_VALEUR'
                  ? `écart BLG − SAGE ${nfEurSigne0.format(a?.ecart ?? 0)}`
                  : `${T.reste.charAt(0).toLowerCase() + T.reste.slice(1)} ${nfEur.format(a?.reste ?? 0)}`}
              </div>
            </div>
          )
        })}
      </div>

      {/* Valeurs en cours BLG ↔ SAGE */}
      {matrice?.valeurs && matrice.valeurs.nb_compares > 0 && (
        <div style={{ ...s.card, marginBottom: 16, padding: '12px 16px', display: 'flex', flexWrap: 'wrap', gap: 18, alignItems: 'center' }}>
          <div style={{ minWidth: 260 }}>
            <div style={{ ...s.kpiLabel, color: tc(VERDICTS.ECART_VALEUR.color) }}>{domaine === 'ACHAT' ? 'Valeur à recevoir' : 'Valeur à expédier / facturer'}</div>
            <div style={{ fontSize: 13, marginTop: 4 }}>
              BLG <strong>{nfEur.format(matrice.valeurs.blg_reste_facturer)}</strong>
              <span style={s.muted}> · </span>
              SAGE <strong>{nfEur.format(matrice.valeurs.sage_en_cours)}</strong>
              <span style={s.muted}> · </span>
              écart <strong style={{ color: tc(Math.abs(matrice.valeurs.ecart) > 1 ? VERDICTS.ECART_VALEUR.color : VERDICTS.OK.color) }}>{nfEurSigne0.format(matrice.valeurs.ecart)}</strong>
            </div>
            <div style={s.small}>
              {nf0.format(matrice.valeurs.nb_compares)} commandes en cours dans SAGE comparées · {nf0.format(matrice.valeurs.nb_egaux)} à la même valeur ({domaine === 'ACHAT' ? '± 1 € ou 0,01 %' : '± 1 €'}) · {nf0.format(matrice.valeurs.nb_ecarts)} en écart
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {domaine === 'VENTE' && ECART_ORDRE.map((e) => {
              const nb = e === 'FRAIS' ? matrice.valeurs!.nb_frais : matrice.valeurs!.nb_articles
              const mt = e === 'FRAIS' ? matrice.valeurs!.ecart_frais : matrice.valeurs!.ecart_articles
              const actif = ecartFiltre === e && selection.verdict === 'ECART_VALEUR' && !selection.statut && !selection.situation
              return (
                <button
                  key={e}
                  type="button"
                  title={`${ECARTS[e].hint} Cliquer pour lister ces commandes.`}
                  onClick={() => {
                    if (actif) {
                      setEcartFiltre('')
                      setSelection({ statut: null, situation: null, verdict: null })
                    } else {
                      setEcartFiltre(e)
                      setSelection({ statut: null, situation: null, verdict: 'ECART_VALEUR' })
                      setLimit(300)
                    }
                  }}
                  style={{
                    ...s.btn,
                    textAlign: 'left',
                    borderColor: tc(actif ? VERDICTS.ECART_VALEUR.color : 'rgba(255,255,255,0.16)'),
                    background: tc(actif ? VERDICTS.ECART_VALEUR.bg : 'rgba(255,255,255,0.06)'),
                  }}
                >
                  <span style={{ fontWeight: 600 }}>{ECARTS[e].label}</span>
                  <span style={s.small}>{nf0.format(nb)} cde · {nfEurSigne0.format(mt)}</span>
                </button>
              )
            })}
          </div>
        </div>
      )}

      {/* Matrice */}
      <div style={{ ...s.card, marginBottom: 18 }}>
        <div style={s.cardHead}>
          <h2 style={s.cardTitle}>Statut BLG × situation dans SAGE</h2>
          <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
            {VERDICT_ORDRE.map((v) => (
              <span key={v} style={{ fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <span style={{ width: 10, height: 10, borderRadius: 2, background: tc(VERDICTS[v].color) }} />
                {VERDICTS[v].label}
              </span>
            ))}
            {hasSelection && (
              <button type="button" style={s.btn} onClick={() => setSelection({ statut: null, situation: null, verdict: null })}>Effacer la sélection</button>
            )}
          </div>
        </div>
        <div style={s.scroll}>
          <table style={s.table}>
            <thead>
              <tr>
                <th style={s.th}>Statut BLG ↓ / SAGE →</th>
                {SITUATIONS.map((x) => (
                  <th key={x.code} style={{ ...s.thNum, cursor: 'pointer' }} title={x.hint} onClick={() => select({ statut: null, situation: x.code, verdict: null })}>
                    {x.label}
                  </th>
                ))}
                <th style={s.thNum}>Total</th>
              </tr>
            </thead>
            <tbody>
              {statuts.map((st) => (
                <tr key={st.code}>
                  <td
                    style={{ ...s.rowLabel, ...(isSelected({ statut: st.code, situation: null, verdict: null }) ? { boxShadow: `inset 0 0 0 2px ${tc('#A6A181')}` } : {}) }}
                    onClick={() => select({ statut: st.code, situation: null, verdict: null })}
                  >
                    {st.libelle}
                    {aQualifier.has(st.code) && <span title="Libellé déduit des données BLG, à confirmer" style={s.muted}> *</span>}
                  </td>
                  {SITUATIONS.map((x) => {
                    const a = agg.get(`${st.code}|${x.code}`)
                    if (!a) return <td key={x.code} style={s.cellEmpty}>·</td>
                    const sel: Selection = { statut: st.code, situation: x.code, verdict: null }
                    const v = cellVerdict(st.code, x.code)
                    return (
                      <td key={x.code} style={cellStyle(v, isSelected(sel))} onClick={() => select(sel)} title={v ? `${VERDICTS[v].label} — ${VERDICTS[v].hint}` : undefined}>
                        {renderValue(a, v)}
                      </td>
                    )
                  })}
                  <td style={{ ...cellStyle(null, isSelected({ statut: st.code, situation: null, verdict: null })) }} onClick={() => select({ statut: st.code, situation: null, verdict: null })}>
                    {renderValue(agg.get(`${st.code}|*`))}
                  </td>
                </tr>
              ))}
              {statuts.length > 0 && (
                <tr>
                  <td style={{ ...s.rowLabel, cursor: 'default' }}>Total</td>
                  {SITUATIONS.map((x) => {
                    const a = agg.get(`*|${x.code}`)
                    if (!a) return <td key={x.code} style={s.cellEmpty}>·</td>
                    const sel: Selection = { statut: null, situation: x.code, verdict: null }
                    return (
                      <td key={x.code} style={cellStyle(null, isSelected(sel))} onClick={() => select(sel)}>
                        {renderValue(a)}
                      </td>
                    )
                  })}
                  <td style={{ ...cellStyle(null, false), cursor: 'default' }}>{renderValue(total)}</td>
                </tr>
              )}
              {!loadingMatrice && statuts.length === 0 && (
                <tr>
                  <td style={s.td} colSpan={SITUATIONS.length + 2}>Aucune commande sur ce périmètre.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div style={s.note}>{T.note}</div>
      </div>

      {/* Liste */}
      {hasSelection && (
        <div id="liste-portefeuille" style={s.card}>
          <div style={s.cardHead}>
            <div>
              <h2 style={s.cardTitle}>{selectionLabel}</h2>
              <div style={{ ...s.muted, marginTop: 4 }}>
                {loadingListe
                  ? 'Chargement…'
                  : `${nf0.format(listeTotaux.nb)} commandes · montant BLG ${nfEur.format(listeTotaux.blg)} · ${(T.reste.charAt(0).toLowerCase() + T.reste.slice(1))} ${nfEur.format(listeTotaux.reste)}${listeTotaux.recentes ? ` · ${nf0.format(listeTotaux.recentes)} facturée(s) depuis ≤ 2 j` : ''}${domaine === 'VENTE' && listeTotaux.ecartDates ? ` · ${nf0.format(listeTotaux.ecartDates)} en écart de date de livraison` : ''}${listeTotaux.nbEcartValeur ? ` · ${nf0.format(listeTotaux.nbEcartValeur)} en écart de valeur (${nfEurSigne0.format(listeTotaux.ecartValeur)})` : ''}`}
              </div>
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <input style={{ ...s.input, minWidth: 260 }} placeholder={domaine === 'ACHAT' ? 'Rechercher : CDF, fournisseur, BLF, FAF…' : 'Rechercher : CDC, client, facture…'} value={search} onChange={(e) => setSearch(e.target.value)} />
              <label style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }} title="Commandes facturées dans SAGE depuis 2 jours ou moins : BLG n'a peut-être pas encore reçu la facture.">
                <input type="checkbox" checked={masquerRecentes} onChange={(e) => setMasquerRecentes(e.target.checked)} />
                {domaine === 'ACHAT' ? 'Masquer les FAF récentes' : 'Masquer les factures récentes (≤ 2 j)'}
              </label>
              {domaine === 'VENTE' && (
                <label style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }} title="Date de livraison souhaitée différente entre SAGE et BLG, en entête ou sur au moins une ligne à livrer.">
                  <input type="checkbox" checked={ecartDatesSeul} onChange={(e) => setEcartDatesSeul(e.target.checked)} />
                  Écart de date de livraison uniquement
                </label>
              )}
              <select
                style={s.input}
                value={ecartFiltre}
                onChange={(e) => setEcartFiltre(e.target.value as EcartFiltre)}
                title="Ne garder que les commandes dont la valeur BLG ↔ SAGE diffère pour cette cause"
              >
                <option value="">Écart de valeur : tous</option>
                {(domaine === 'ACHAT' ? CAUSES_ACHAT : [...ECART_ORDRE, ...CAUSE_ORDRE]).map((e) => (
                  <option key={e} value={e}>Écart : {ECARTS[e].label}</option>
                ))}
              </select>
            </div>
          </div>
          <div style={{ ...s.scroll, maxHeight: '70vh', overflowY: 'auto' }}>
            <table style={s.table}>
              <thead>
                <tr>
                  <th style={{ ...s.th, ...s.sortable }} onClick={() => toggleSort('reference')}>{domaine === 'ACHAT' ? 'CDF BLG' : 'CDC / pièce SAGE'}</th>
                  <th style={s.th}>Statut BLG</th>
                  <th style={{ ...s.th, ...s.sortable }} onClick={() => toggleSort('blg_order_date')}>Cde BLG</th>
                  {domaine === 'VENTE' && (
                    <th style={{ ...s.th, ...s.sortable }} onClick={() => toggleSort('sage_date_livraison')} title="Date de livraison souhaitée : entête SAGE / entête BLG, puis plage des lignes à livrer de chaque côté">
                      Livr. souhaitée
                    </th>
                  )}
                  <th style={{ ...s.th, ...s.sortable }} onClick={() => toggleSort('intitule_tiers')}>{T.tiers}</th>
                  <th style={{ ...s.th, ...s.sortable }} onClick={() => toggleSort('agence')}>{T.lieu}</th>
                  <th style={s.thNum}>Lignes BLG</th>
                  <th style={{ ...s.thNum, ...s.sortable }} onClick={() => toggleSort('blg_montant_ht')}>Montant BLG</th>
                  <th style={{ ...s.thNum, ...s.sortable }} onClick={() => toggleSort('blg_reste_ht')}>{T.resteCourt}</th>
                  <th
                    style={{ ...s.thNum, ...s.sortable }}
                    onClick={() => toggleSort('ecart_valeur_ht')}
                    title={domaine === 'ACHAT'
                      ? 'Reste à recevoir BLG (y compris frais, régul et prestations non facturés) comparé au reste à recevoir SAGE'
                      : 'Reste à facturer BLG (articles + frais / régul, hors DEEE et surtaxe transport) comparé au montant en cours SAGE (CDC à livrer + PL + BL non facturés)'}
                  >
                    Valeur BLG ↔ SAGE
                  </th>
                  <th style={{ ...s.th, borderLeft: '2px solid rgba(166,161,129,0.5)' }}>Situation SAGE</th>
                  <th style={s.th}>{T.piecesSage}</th>
                  <th style={s.th}>{T.facturesSage}</th>
                  <th style={{ ...s.thNum, ...s.sortable }} onClick={() => toggleSort('sage_montant_facture')}>Facturé SAGE</th>
                  <th style={{ ...s.th, ...s.sortable }} onClick={() => toggleSort('sage_derniere_facture')}>Dernière fact.</th>
                </tr>
              </thead>
              <tbody>
                {filtered.slice(0, limit).map((r) => {
                  const v = VERDICTS[r.verdict]
                  const ouverte = ouvertes.has(r.reference)
                  const peutDetailler = domaine === 'VENTE' ? r.statut_code !== 'SANS_CDC' : r.situation_code === 'A_RECEVOIR' || num(r.blg_nb_lignes_a_livrer) > 0
                  const lignesEcart = domaine === 'ACHAT' && causesDe(r).length > 0 ? r.lignes_ecart ?? [] : []
                  return (
                    <React.Fragment key={r.reference}>
                    <tr>
                      <td style={{ ...s.td, whiteSpace: 'nowrap', borderLeft: `3px solid ${tc(v?.color ?? '#9AA3B5')}` }}>
                        {r.lien_blg ? (
                          <a href={r.lien_blg} target="_blank" rel="noreferrer" style={{ ...s.mono, ...s.link }} title="Ouvrir la commande dans BLG">
                            {r.reference} ↗
                          </a>
                        ) : (
                          <span style={s.mono}>{r.reference}</span>
                        )}
                        <span style={{ ...s.small, color: tc(v?.color ?? '#9AA3B5') }}>{v?.label ?? r.verdict}</span>
                        {peutDetailler && (
                          <button
                            type="button"
                            onClick={() => toggleLignes(r.reference)}
                            style={{ ...s.btn, padding: '2px 8px', fontSize: 11, marginTop: 4 }}
                            title={domaine === 'ACHAT' ? 'Toutes les lignes de la CDF, SAGE et BLG' : 'Détail des lignes : valeurs en cours et dates de livraison souhaitées SAGE / BLG'}
                          >
                            {ouverte ? '▾' : '▸'} {domaine === 'ACHAT' ? 'Toutes les lignes' : 'Lignes'}
                          </button>
                        )}
                      </td>
                      <td style={{ ...s.td, whiteSpace: 'nowrap' }}>
                        <span>{r.statut_libelle}</span>
                        <span style={s.small}>
                          {LIVRAISON_LABELS[r.blg_delivery_status ?? ''] ?? r.blg_delivery_status ?? '—'} · {FACTURATION_LABELS[r.blg_invoice_status ?? ''] ?? r.blg_invoice_status ?? '—'}
                        </span>
                        {r.archivee && <span style={s.small}>Motif : {r.archive_motif ?? 'Sans motif'}</span>}
                      </td>
                      <td style={{ ...s.td, whiteSpace: 'nowrap' }}>
                        {fmtDate(r.blg_order_date)}
                        <span style={s.small}>modif. {fmtDate(r.blg_last_update)}</span>
                      </td>
                      {domaine === 'VENTE' && (
                        <td style={{ ...s.td, whiteSpace: 'nowrap' }}>
                          <span style={r.ecart_date_entete ? { color: tc(ECART_COLOR), fontWeight: 700 } : undefined} title="Entête : SAGE / BLG">
                            <span style={s.muted}>S </span>{fmtDate(r.sage_date_livraison)}
                            <span style={s.muted}> · B </span>{fmtDate(r.blg_date_livraison_souhaitee)}
                          </span>
                          {(r.sage_lignes_date_min || r.blg_lignes_date_min) && (
                            <span style={s.small} title="Lignes à livrer : plage SAGE / plage BLG">
                              lignes S {fmtPlage(r.sage_lignes_date_min, r.sage_lignes_date_max)} · B {fmtPlage(r.blg_lignes_date_min, r.blg_lignes_date_max)}
                            </span>
                          )}
                          {num(r.nb_lignes_ecart_date) > 0 ? (
                            <span style={{ ...s.small, color: tc(ECART_COLOR), fontWeight: 600 }}>
                              {nf0.format(num(r.nb_lignes_ecart_date))} / {nf0.format(num(r.nb_lignes_dates_comparees))} ligne(s) en écart
                            </span>
                          ) : r.ecart_date_entete ? (
                            <span style={{ ...s.small, color: tc(ECART_COLOR), fontWeight: 600 }}>écart en entête</span>
                          ) : null}
                        </td>
                      )}
                      <td style={s.td}>
                        <span>{r.intitule_tiers ?? '—'}</span>
                        <span style={s.small}>{r.numero_tiers ?? ''}{r.collaborateur ? ` · ${r.collaborateur}` : ''}</span>
                      </td>
                      <td style={{ ...s.td, whiteSpace: 'nowrap' }}>{r.agence ?? '—'}</td>
                      <td style={s.tdNum}>
                        {nf0.format(num(r.blg_nb_lignes))}
                        <span style={s.small}>{nf0.format(num(r.blg_nb_lignes_a_livrer))} {domaine === 'ACHAT' ? 'à recevoir' : 'à livrer'}</span>
                      </td>
                      <td style={s.tdNum}>{nfEur2.format(num(r.blg_montant_ht))}</td>
                      <td style={s.tdNum}>{num(r.blg_reste_ht) ? nfEur2.format(num(r.blg_reste_ht)) : <span style={s.muted}>0</span>}</td>
                      <CelluleValeur r={r} achat={domaine === 'ACHAT'} />
                      <td style={{ ...s.td, borderLeft: '2px solid rgba(166,161,129,0.35)', whiteSpace: 'nowrap' }}>
                        {r.situation_libelle}
                        {num(r.sage_montant_en_cours) !== 0 && (
                          <span style={s.small}>{nfEur2.format(num(r.sage_montant_en_cours))} · {nf0.format(num(r.sage_nb_lignes_en_cours))} l.</span>
                        )}
                        {domaine === 'ACHAT' && r.sage_date_livraison && <span style={s.small}>Récept. prévue {fmtDate(r.sage_date_livraison)}</span>}
                      </td>
                      <td style={{ ...s.td, maxWidth: 200 }}>
                        {r.sage_pieces_en_cours ? <span style={s.mono}>{r.sage_pieces_en_cours}</span> : <span style={s.muted}>—</span>}
                      </td>
                      <td style={{ ...s.td, maxWidth: 200 }}>
                        {r.sage_factures ? <span style={s.mono}>{r.sage_factures}</span> : <span style={s.muted}>—</span>}
                        {num(r.sage_nb_factures) > 1 && <span style={s.small}>{nf0.format(num(r.sage_nb_factures))} factures</span>}
                      </td>
                      <td style={s.tdNum}>{num(r.sage_montant_facture) ? nfEur2.format(num(r.sage_montant_facture)) : <span style={s.muted}>—</span>}</td>
                      <td style={{ ...s.td, whiteSpace: 'nowrap' }}>
                        {fmtDate(r.sage_derniere_facture)}
                        {r.facture_recente && <span style={{ ...s.small, color: tc('#8FC7DA') }}>{domaine === 'ACHAT' ? 'FAF récente' : 'récente : synchro BLG ?'}</span>}
                      </td>
                    </tr>
                    {lignesEcart.length > 0 && !ouverte && (
                      <tr>
                        <td colSpan={14} style={{ ...s.td, background: tc('rgba(255,255,255,0.03)'), padding: '10px 16px 14px 28px' }}>
                          <LignesAchats lignes={lignesEcart} />
                        </td>
                      </tr>
                    )}
                    {ouverte && peutDetailler && (
                      <tr>
                        <td colSpan={domaine === 'VENTE' ? 15 : 14} style={{ ...s.td, background: tc('rgba(255,255,255,0.03)'), padding: '10px 16px 14px 28px' }}>
                          {domaine === 'ACHAT' ? (
                            <LignesAchats lignes={lignesParCdc[r.reference]?.achats ?? []} toutes chargement={lignesParCdc[r.reference]?.loading ?? true} erreur={lignesParCdc[r.reference]?.error} />
                          ) : (
                            <>
                              <LignesValeurs etat={lignesParCdc[r.reference]} />
                              <LignesDates etat={lignesParCdc[r.reference]} />
                            </>
                          )}
                        </td>
                      </tr>
                    )}
                    </React.Fragment>
                  )
                })}
                {!loadingListe && filtered.length === 0 && (
                  <tr>
                    <td style={s.td} colSpan={domaine === 'VENTE' ? 15 : 14}>Aucune commande.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          {filtered.length > limit && (
            <div style={{ padding: 12, textAlign: 'center' }}>
              <button type="button" style={s.btn} onClick={() => setLimit((l) => l + 500)}>
                Afficher plus ({nf0.format(filtered.length - limit)} restantes)
              </button>
            </div>
          )}
          <div style={s.note}>
            {T.noteListe}
            {domaine === 'VENTE' && ' « Valeur BLG ↔ SAGE » : reste à facturer BLG (quantité non facturée × prix net, articles + frais / régul / gestes commerciaux, hors DEEE et surtaxe transport) comparé au montant HT en cours dans SAGE (CDC à livrer + PL + BL non facturés) ; écart BLG − SAGE en violet au-delà de 1 €, avec sa cause (articles, frais). « Livr. souhaitée » : S = SAGE, B = BLG ; en orange quand les deux dates existent et diffèrent (une date absente d’un côté n’est pas comptée en écart). Le bouton « ▸ Lignes » détaille, article par article, les valeurs en cours de chaque côté puis la date souhaitée des lignes encore à livrer.'}
          </div>
        </div>
      )}
    </div>
  )
}

// ── Détail des lignes d'une CDC : dates de livraison souhaitées SAGE ↔ BLG ──
const PRESENCE_LABELS: Record<LigneDate['presence'], string> = { LES_DEUX: 'SAGE + BLG', SAGE_SEUL: 'SAGE seul', BLG_SEUL: 'BLG seul' }

function LignesDates({ etat }: { etat?: LignesState }) {
  if (!etat || etat.loading) return <span style={s.muted}>Chargement des lignes…</span>
  if (etat.error) return <span style={{ color: tc(ECART_COLOR), fontSize: 12 }}>Lignes : {etat.error}</span>
  if (!etat.lignes.length) return <span style={s.muted}>Aucune ligne article.</span>
  const nbEcart = etat.lignes.filter((l) => l.ecart_date).length
  const dateCell = (d: string | null, max: string | null, plusieurs: boolean, ecart: boolean) => (
    <td style={{ ...s.td, whiteSpace: 'nowrap', ...(ecart ? { color: tc(ECART_COLOR), fontWeight: 700 } : {}) }}>
      {fmtDate(d)}
      {plusieurs && <span style={s.small}>→ {fmtDate(max)} (plusieurs dates)</span>}
    </td>
  )
  return (
    <div>
      <div style={{ ...s.muted, marginBottom: 6 }}>
        {nf0.format(etat.lignes.length)} article(s){nbEcart ? ` · ` : ''}
        {nbEcart > 0 && <span style={{ color: tc(ECART_COLOR), fontWeight: 600 }}>{nf0.format(nbEcart)} en écart de date souhaitée</span>}
      </div>
      <table style={{ ...s.table, fontSize: 12 }}>
        <thead>
          <tr>
            <th style={s.th}>Article</th>
            <th style={s.th}>Présence</th>
            <th style={{ ...s.thNum, borderLeft: '2px solid rgba(166,161,129,0.5)' }}>Qté SAGE</th>
            <th style={s.thNum}>À livrer SAGE</th>
            <th style={s.th}>État SAGE</th>
            <th style={s.th}>Livr. souhaitée SAGE</th>
            <th style={{ ...s.thNum, borderLeft: '2px solid rgba(166,161,129,0.5)' }}>Qté BLG</th>
            <th style={s.thNum}>À livrer BLG</th>
            <th style={s.th}>État BLG</th>
            <th style={s.th}>Livr. souhaitée BLG</th>
          </tr>
        </thead>
        <tbody>
          {etat.lignes.map((l, i) => (
            <tr key={`${l.reference_article ?? ''}-${i}`}>
              <td style={s.td}>
                <span style={s.mono}>{l.reference_article ?? '—'}</span>
                <span style={s.small}>{l.designation ?? ''}</span>
              </td>
              <td style={{ ...s.td, whiteSpace: 'nowrap', ...(l.presence !== 'LES_DEUX' ? { color: tc('#E0A961') } : {}) }}>{PRESENCE_LABELS[l.presence]}</td>
              <td style={{ ...s.tdNum, borderLeft: '2px solid rgba(166,161,129,0.35)' }}>{l.sage_qte == null ? '—' : nf0.format(num(l.sage_qte))}</td>
              <td style={s.tdNum}>{l.sage_qte_a_livrer == null ? '—' : nf0.format(num(l.sage_qte_a_livrer))}</td>
              <td style={s.td}>{l.sage_etats ?? '—'}</td>
              {dateCell(l.sage_date_souhaitee, l.sage_date_max, l.sage_plusieurs_dates, l.ecart_date)}
              <td style={{ ...s.tdNum, borderLeft: '2px solid rgba(166,161,129,0.35)' }}>{l.blg_qte == null ? '—' : nf0.format(num(l.blg_qte))}</td>
              <td style={s.tdNum}>{l.blg_qte_a_livrer == null ? '—' : nf0.format(num(l.blg_qte_a_livrer))}</td>
              <td style={s.td}>{l.blg_etats ?? '—'}</td>
              {dateCell(l.blg_date_souhaitee, l.blg_date_max, l.blg_plusieurs_dates, l.ecart_date)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

// ── Valeur en cours par article : SAGE (CDC + PL + BL non facturés) ↔ BLG (reste à facturer) ──
const CATEGORIE_LABELS: Record<LigneValeur['categorie'], string> = { ARTICLE: 'Article', DEEE: 'DEEE (hors écart)', TAXE: 'Surtaxe transport (hors écart)', FRAIS: 'Frais / régul' }

function CelluleValeur({ r, achat }: { r: ListeRow; achat: boolean }) {
  if (!r.ecart_type) return <td style={s.tdNum}><span style={s.muted}>—</span></td>
  const ecart = num(r.ecart_valeur_ht)
  const causes = causesDe(r)
  const enEcart = causes.length > 0
  const valeurSage = achat ? num(r.sage_valeur_ht) : num(r.sage_montant_en_cours)
  const detail = achat ? [
    `Reste à recevoir BLG ${nfEur2.format(num(r.blg_reste_facturer_ht))}`,
    `Reste à recevoir SAGE ${nfEur2.format(valeurSage)}`,
    `Écart ${nfEurSigne.format(ecart)}`,
    ...causes.map((c) => `${ECARTS[c.code].label} ${nfEurSigne.format(c.montant)}${c.articles.length ? ` : ${c.articles.join(', ')}` : ''}`),
  ].join('\n') : [
    `Reste à facturer BLG ${nfEur2.format(num(r.blg_reste_facturer_ht))} (dont frais / régul ${nfEur2.format(num(r.blg_frais_ht))}), hors DEEE ${nfEur2.format(num(r.blg_deee_ht))}`,
    `En cours SAGE ${nfEur2.format(num(r.sage_montant_en_cours))} (dont frais / régul ${nfEur2.format(num(r.sage_frais_ht))})`,
    `Écart ${nfEurSigne.format(ecart)} = frais ${nfEurSigne.format(num(r.ecart_frais_ht))} + articles ${nfEurSigne.format(num(r.ecart_articles_ht))}`,
    ...causes.map((c) => `${ECARTS[c.code].label} ${nfEurSigne.format(c.montant)}${c.articles.length ? ` : ${c.articles.join(', ')}` : ''}`),
    ...(r.valeurs_le ? [`Valeurs recalculées le ${fmtDateTime(r.valeurs_le)}`] : []),
  ].join('\n')
  return (
    <td style={s.tdNum} title={detail}>
      <span style={enEcart ? { color: tc(VERDICTS.ECART_VALEUR.color), fontWeight: 700 } : { color: tc(VERDICTS.OK.color) }}>
        {enEcart ? nfEurSigne.format(ecart) : '='}
      </span>
      <span style={s.small}>B {nfEur2.format(num(r.blg_reste_facturer_ht))}</span>
      <span style={s.small}>S {nfEur2.format(valeurSage)}</span>
      {enEcart && (
        <span style={{ ...s.small, color: tc(VERDICTS.ECART_VALEUR.color) }}>
          {causes.map((c) => `${ECARTS[c.code].court} ${nfEurSigne0.format(c.montant)}`).join(' · ')}
        </span>
      )}
    </td>
  )
}

function LignesValeurs({ etat }: { etat?: LignesState }) {
  if (!etat || etat.loading) return null
  if (etat.erreurValeurs) return <div style={{ color: tc(ECART_COLOR), fontSize: 12, marginBottom: 10 }}>Valeurs : {etat.erreurValeurs}</div>
  if (!etat.valeurs.length) return null
  const lignes = etat.valeurs
  const enEcart = lignes.filter((l) => Math.abs(num(l.ecart)) > 0.05)
  const totB = lignes.filter((l) => l.categorie !== 'DEEE' && l.categorie !== 'TAXE').reduce((a, l) => a + num(l.blg_reste_facturer), 0)
  const totS = lignes.reduce((a, l) => a + num(l.sage_montant_en_cours), 0)
  const qte = (v: number | null) => (v == null ? '—' : nf0.format(num(v)))
  return (
    <div style={{ marginBottom: 14 }}>
      <div style={{ ...s.muted, marginBottom: 6 }}>
        Valeur en cours : BLG {nfEur2.format(totB)} · SAGE {nfEur2.format(totS)} ·{' '}
        <span style={{ color: tc(Math.abs(totB - totS) > 1 ? VERDICTS.ECART_VALEUR.color : VERDICTS.OK.color), fontWeight: 600 }}>
          écart {nfEurSigne.format(totB - totS)}
        </span>
        {enEcart.length > 0 && ` · ${nf0.format(enEcart.length)} article(s) en écart (en tête de liste)`}
      </div>
      <table style={{ ...s.table, fontSize: 12 }}>
        <thead>
          <tr>
            <th style={s.th}>Article</th>
            <th style={s.th}>Type</th>
            <th style={{ ...s.thNum, borderLeft: '2px solid rgba(166,161,129,0.5)' }}>Qté en cours SAGE</th>
            <th style={s.thNum}>Montant en cours SAGE</th>
            <th style={s.th}>Pièces SAGE</th>
            <th style={{ ...s.thNum, borderLeft: '2px solid rgba(166,161,129,0.5)' }}>Qté BLG</th>
            <th style={s.thNum}>Facturée BLG</th>
            <th style={s.thNum}>Reste BLG</th>
            <th style={s.thNum}>Reste à facturer BLG</th>
            <th style={{ ...s.thNum, borderLeft: '2px solid rgba(166,161,129,0.5)' }}>Écart BLG − SAGE</th>
          </tr>
        </thead>
        <tbody>
          {lignes.map((l, i) => {
            const ec = num(l.ecart)
            const ko = Math.abs(ec) > 0.05
            return (
              <tr key={`${l.reference_article ?? ''}-${i}`}>
                <td style={s.td}>
                  <span style={s.mono}>{l.reference_article ?? '—'}</span>
                  <span style={s.small}>{l.designation ?? ''}</span>
                </td>
                <td style={{ ...s.td, whiteSpace: 'nowrap', ...(l.categorie !== 'ARTICLE' ? { color: tc('#E0A961') } : {}) }}>{CATEGORIE_LABELS[l.categorie]}</td>
                <td style={{ ...s.tdNum, borderLeft: '2px solid rgba(166,161,129,0.35)' }}>{qte(l.sage_qte_en_cours)}</td>
                <td style={s.tdNum}>{l.sage_montant_en_cours == null ? <span style={s.muted}>absent</span> : nfEur2.format(num(l.sage_montant_en_cours))}</td>
                <td style={{ ...s.td, ...s.mono, maxWidth: 180 }}>{l.sage_pieces ?? '—'}</td>
                <td style={{ ...s.tdNum, borderLeft: '2px solid rgba(166,161,129,0.35)' }}>{qte(l.blg_qte)}</td>
                <td style={s.tdNum}>{qte(l.blg_qte_facturee)}</td>
                <td style={s.tdNum}>{qte(l.blg_qte_reste)}</td>
                <td style={s.tdNum}>{l.blg_reste_facturer == null ? <span style={s.muted}>absent</span> : nfEur2.format(num(l.blg_reste_facturer))}</td>
                <td style={{ ...s.tdNum, borderLeft: '2px solid rgba(166,161,129,0.35)', ...(ko ? { color: tc(VERDICTS.ECART_VALEUR.color), fontWeight: 700 } : { color: tc('rgba(245,243,236,0.4)') }) }}>
                  {ko ? nfEurSigne.format(ec) : '='}
                  {ko && (
                    <span style={s.small}>
                      {etat.causes
                        .filter((c) => c.article === (l.reference_article ?? '').trim().toUpperCase())
                        .map((c) => ECARTS[c.cause].court)
                        .join(' + ')}
                    </span>
                  )}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
