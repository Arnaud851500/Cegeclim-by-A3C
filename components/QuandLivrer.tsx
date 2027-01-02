'use client'

// ============================================================================
// components/QuandLivrer.tsx — « Quand puis-je livrer ? » (20/11/2026)
// ----------------------------------------------------------------------------
// Contrôle avant commande, en libre-service, partagé par l'écran PC
// (/quand-livrer) et l'écran mobile (MobileShell, écran 'livrer').
//
// Deux entrées, une seule mécanique :
//   - un devis (n° tapé ou choisi dans la liste) : lignes dans l'ordre du devis,
//     découpées en blocs sur les lignes de commentaire, cochables par bloc ou
//     ligne à ligne (RPC get_quand_livrer_devis, get_quand_livrer_devis_recherche) ;
//   - une liste collée « référence  quantité » (copier-coller Excel / mail) ou
//     lue sur une photo de commande (route /api/quand-livrer/photo)
//     (RPC get_quand_livrer_articles).
// Dans les deux cas, les quantités cochées sont regroupées par référence et
// envoyées à get_dispo_lignes_quantites (stock projeté : stock − CDC + CDF,
// première date où la quantité entière est promettable, sinon délai d'appro).
//
// Code couleur fixé par Arnaud :
//   vert   = dispo tout de suite ;
//   orange = dispo à une date future (projection stock + arrivages) ;
//   rouge  = stock insuffisant : commande d'appro à passer (date = délai d'appro)
//            ou référence bloquée en appro (non promettable).
// La référence limitante (celle qui fixe la date au plus tôt) est mise en avant.
//
// ÉVOLUTION (23/11/2026, Arnaud) :
//  - deux dates distinctes et explicites : MISE À DISPOSITION AU DÉPÔT (calcul de
//    stock projeté) et LIVRAISON CLIENT AU PLUS TÔT = dispo dépôt + 7 jours
//    calendaires de logistique (préparation + transport) ; le verdict donne la date
//    de livraison client ;
//  - devis : seuls les devis créés au plus tard la veille sont disponibles ; une
//    commande du jour se contrôle par une liste collée, une photo ou une capture ;
//  - clic sur une référence → écran de projection du stock (/stock?ref=, courbe),
//    avec retour sur ce contrôle sans le refaire (état gardé en sessionStorage) ;
//  - blocage appro lu dans BLG (tag « Bloqué achat ») + arrêt appro manuel ;
//    délai d'un nouvel appro = délai article de « Calcul d'appro » s'il est saisi
//    (migration 20261123_quand_livrer_blocage_blg.sql).
//  - DATE DE LIVRAISON PRÉVUE : reprise du devis (date de livraison SAGE, si elle est
//    postérieure à la date du devis — RPC get_quand_livrer_date_document : ferme, sinon estimée),
//    lue sur la photo / capture de la commande, ou saisie. Le verdict dit si elle est
//    tenable (livraison client au plus tôt ≤ date prévue), avec la marge ou le retard,
//    et chaque ligne indique si elle tient cette date (dispo dépôt ≤ date prévue − 7 j).
//  - lecture des lignes collées depuis une grille SAGE / BLG / Excel : la quantité
//    n'est plus le dernier nombre de la ligne (souvent le montant HT) — voir
//    lib/quandLivrerListe.ts ; alerte si une quantité lue n'est pas entière.
//  - captures / photos : plusieurs captures se collent en file d'attente (Ctrl+V ou
//    bouton), « Lire » les traite ensemble (un appel par capture, lignes en double
//    entre captures qui se chevauchent retirées) ; chaque référence lue est rapprochée
//    du catalogue (RPC ql_resoudre_references : séparateurs, désignation, référence
//    tronquée par la grille, faute de lecture) et les corrections sont annoncées.
// Contrôles complémentaires : article en sommeil / inconnu, écart entre le
// tarif de base du devis et le tarif actuel, écart entre le PR du devis et le
// PUMP actuel (ex. cuivre), ancienneté du devis.
// ============================================================================

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '@/lib/supabaseClient'
import { analyserLigneCollee } from '@/lib/quandLivrerListe'

// ─────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────

type TypeLigne = 'ARTICLE' | 'NON_STOCKE' | 'INCONNU' | 'COMMENTAIRE'
type StatutDispo = 'DISPO' | 'DATE_FUTURE' | 'SUR_DELAI_APPRO' | 'BLOQUE_APPRO'
type Couleur = 'vert' | 'orange' | 'rouge' | 'neutre'
type Mode = 'devis' | 'liste'

type Ligne = {
  id: string
  bloc: number
  type: TypeLigne
  ref: string | null
  designation: string | null
  qte: number
  puDevis: number | null
  remise: number | null
  montant: number | null
  puActuel: number | null
  prDevis: number | null
  prActuel: number | null
  prActuelSource: string | null
  sommeil: boolean
  /** Ligne d'origine quand la référence a été basculée sur une équivalence (11/12/2026). */
  origine?: Ligne | null
}

type Bloc = { bloc: number; libelle: string | null }

type EnteteDevis = {
  numero: string
  date_devis: string | null
  numero_tiers: string | null
  client: string | null
  collaborateur: string | null
  reference: string | null
  montant_ht: number | null
  age_jours: number | null
}

type DevisCharge = { entete: EnteteDevis; blocs: Bloc[]; source: 'STRUCTURE' | 'LIGNES' }

type DevisResume = {
  numero_piece: string
  date_devis: string | null
  numero_tiers: string | null
  intitule_tiers: string | null
  collaborateur: string | null
  reference: string | null
  ca_ht: number | null
  nb_lignes: number | null
}

type Dispo = {
  reference_article: string
  qte_demandee: number
  stock_dispo: number
  qte_immediate: number
  date_premiere_dispo: string | null
  qte_premiere_dispo: number | null
  date_dispo_complete: string | null
  date_complete_source: string | null
  statut: StatutDispo
  blocage_appro: boolean
  blocage_source: string | null
  delai_appro_jours: number | null
  delai_source?: 'REFERENCE' | 'CONSTATE' | 'PARAMETRE' | null
  delai_parametre_jours?: number | null
  nb_receptions?: number | null
}

// Durée de tenue de la promesse et équivalences (rpc get_quand_livrer_projection, 11/12/2026).
type EquivalenceProj = {
  ref: string
  rang: number
  origine: string | null
  commentaire: string | null
  designation: string | null
  sommeil: boolean
  statut: StatutDispo | null
  stock_dispo: number | null
  qte_immediate: number | null
  date_dispo_complete: string | null
  tenue_jours: number | null
  conso_mois: number | null
}

type Projection = {
  ref: string
  qte: number
  /** Jours avant la date promise aujourd'hui (0 = dispo au dépôt aujourd'hui ; null = au-delà de 60 j). */
  promesse_j: number | null
  /** Jours pendant lesquels cette date reste tenable au rythme des prises de commande (null = plus de 60 j). */
  tenue_jours: number | null
  /** Unités promettables au-delà de la quantité demandée. */
  marge: number | null
  conso_mois: number | null
  equivalences: EquivalenceProj[]
}

type InfoArticle = {
  reference_article: string
  connu: boolean
  designation: string | null
  famille: string | null
  type_ligne: TypeLigne
  sommeil: boolean
  pu_vente_actuel: number | null
  pr_actuel: number | null
  pr_actuel_source: string | null
}

type EtatSauve = {
  v: 1
  ts: number
  mode: Mode
  texte: string
  recherche: string
  devis: DevisCharge | null
  lignes: Ligne[]
  decochees: string[]
  dispo: [string, Dispo][]
  dateCible?: string
  dateCibleSource?: SourceDate | null
}

type SourceDate = 'DEVIS' | 'DEVIS_FERME' | 'DEVIS_ESTIMEE' | 'PHOTO' | 'SAISIE'
const LIB_SOURCE_DATE: Record<SourceDate, string> = {
  DEVIS_FERME: 'Date de livraison ferme, saisie dans BLG.',
  DEVIS_ESTIMEE: 'Date estimée : reprise de la date initiale des lignes, aucune date saisie dans BLG.',
  DEVIS: 'date de livraison du devis',
  PHOTO: 'lue sur l’image',
  SAISIE: 'saisie',
}

export type QuandLivrerProps = {
  /** Affichage resserré (mobile). */
  compact?: boolean
  /** N° de devis à ouvrir au chargement. */
  initialDevis?: string | null
  /** Liste « REF;QTE,REF;QTE » à contrôler au chargement. */
  initialListe?: string | null
  /** Onglet ouvert au chargement (repli : liste si initialListe, sinon devis). */
  initialMode?: 'devis' | 'liste'
  /** Appelé quand le devis affiché change (synchronisation d'URL côté PC). */
  onDevisChange?: (numero: string | null) => void
  /** Ouvre l'écran de projection du stock d'une référence (PC). Sans cette prop, la référence n'est pas cliquable. */
  onOuvrirArticle?: (ref: string) => void
  /** (23/12/2026) Page bis alimentée par BLG : contrôle gardé à part, pour ne
   * jamais restaurer des résultats BLG sur l'écran SAGE (ni l'inverse). */
  bis?: boolean
}

// ─────────────────────────────────────────────────────────────────────────
// Utilitaires
// ─────────────────────────────────────────────────────────────────────────

// Écarts de prix signalés (Arnaud, 20-21/11/2026) : plus de 10 % ET plus de 10 €
// sur la ligne, dans un sens ou dans l'autre.
//  - ligne au tarif remisé (remise > 0) : écart entre le tarif de base du devis
//    et le tarif actuel ; manque à gagner = écart × (1 − remise) × quantité,
//    c.-à-d. la différence réelle sur le prix remisé facturé au client ;
//  - ligne en prix net (sans remise) : écart entre le PR du devis et le PUMP actuel.
const SEUIL_ECART_PCT = 10
const SEUIL_ECART_EUR = 10
// Une référence dont la valeur dans le document est sous ce seuil est un
// « accessoire » : la date hors accessoires est donnée à part dans le verdict.
const SEUIL_ACCESSOIRE_EUR = 100
// Délai logistique entre la mise à disposition au dépôt et la livraison chez le
// client (préparation + transport), en jours calendaires (Arnaud, 23/11/2026).
export const DELAI_LOGISTIQUE_JOURS = 7
// État du contrôle gardé pour revenir de l'écran de projection sans le refaire.
const CLE_ETAT = 'cegeclim:quand-livrer:etat'
const CLE_RETOUR = 'cegeclim:quand-livrer:retour'
const ETAT_DUREE_MS = 4 * 3600 * 1000

type AlertePrix = { type: 'TARIF' | 'PR'; pct: number; valeur: number }

function alertePrix(l: { puDevis: number | null; puActuel: number | null; remise: number | null; prDevis: number | null; prActuel: number | null; qte: number }): AlertePrix | null {
  const remise = l.remise ?? 0
  if (remise >= 100) return null
  if (remise > 0) {
    const pct = ecartPctBrut(l.puDevis, l.puActuel)
    if (pct === null || l.puDevis === null || l.puActuel === null) return null
    const valeur = (l.puActuel - l.puDevis) * (1 - remise / 100) * (l.qte || 0)
    if (Math.abs(pct) <= SEUIL_ECART_PCT || Math.abs(valeur) <= SEUIL_ECART_EUR) return null
    return { type: 'TARIF', pct, valeur }
  }
  const pct = ecartPctBrut(l.prDevis, l.prActuel)
  if (pct === null || l.prDevis === null || l.prActuel === null) return null
  const valeur = (l.prActuel - l.prDevis) * (l.qte || 0)
  if (Math.abs(pct) <= SEUIL_ECART_PCT || Math.abs(valeur) <= SEUIL_ECART_EUR) return null
  return { type: 'PR', pct, valeur }
}

function valeurLigne(l: { prActuel: number | null; puActuel: number | null; remise: number | null; montant: number | null; qte: number }) {
  if (l.prActuel !== null) return l.prActuel * (l.qte || 0)
  if (l.montant !== null) return l.montant
  if (l.puActuel !== null) return l.puActuel * (1 - (l.remise ?? 0) / 100) * (l.qte || 0)
  return 0
}

function ecartPctBrut(avant: number | null, apres: number | null) {
  if (avant === null || apres === null || avant <= 0 || apres <= 0) return null
  return ((apres - avant) / avant) * 100
}

function num(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

function aujourdhuiIso() {
  const d = new Date()
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const j = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${j}`
}

function ajouterJours(iso: string, n: number) {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number)
  const date = new Date(y, m - 1, d + n)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

/** Date de livraison client = mise à disposition au dépôt + délai logistique. */
function dateClient(isoDepot: string) {
  return ajouterJours(isoDepot, DELAI_LOGISTIQUE_JOURS)
}

function fmtDate(iso: string | null | undefined, avecJour = true) {
  if (!iso) return '—'
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number)
  const date = new Date(y, m - 1, d)
  const base = `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}/${y}`
  if (!avecJour) return base
  const jour = date.toLocaleDateString('fr-FR', { weekday: 'short' })
  return `${jour} ${base}`
}

function fmtQte(n: number | null | undefined) {
  if (n === null || n === undefined) return '—'
  return Number.isInteger(n) ? String(n) : n.toLocaleString('fr-FR', { maximumFractionDigits: 2 })
}

function fmtEur(n: number | null | undefined, dec = 2) {
  if (n === null || n === undefined) return '—'
  return n.toLocaleString('fr-FR', { minimumFractionDigits: dec, maximumFractionDigits: dec }) + ' €'
}

function fmtPct(p: number) {
  const s = p > 0 ? '+' : ''
  return `${s}${p.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} %`
}

function joursEntre(a: string, b: string) {
  const da = new Date(a.slice(0, 10) + 'T00:00:00')
  const db = new Date(b.slice(0, 10) + 'T00:00:00')
  return Math.round((db.getTime() - da.getTime()) / 86400000)
}

/** Ligne lue sur une capture par l'IA. */
type LigneImage = { ref: string; qte: number; designation?: string; tronquee?: boolean }

const MAX_CAPTURES = 8

/** Nombre de lignes en tête de « suite » qui répètent la fin de « avant » (captures qui se chevauchent). */
function chevauchement(avant: LigneImage[], suite: LigneImage[]): number {
  const cle = (l: LigneImage) => `${l.ref.replace(/(\.\.\.|…|\.\.)$/, '')}|${l.qte}|${(l.designation || '').toUpperCase().replace(/[^A-Z0-9]/g, '')}`
  for (let m = Math.min(avant.length, suite.length); m >= 1; m--) {
    let ok = true
    for (let k = 0; k < m && ok; k++) ok = cle(avant[avant.length - m + k]) === cle(suite[k])
    // Une seule ligne commune ne compte que si elle porte une désignation (sinon simple répétition possible).
    if (ok && (m > 1 || (suite[0].designation || '').length > 5)) return m
  }
  return 0
}

/** Réduit une image avant envoi à l'IA (assez grande pour lire une capture d'écran de grille). */
async function imageVersDataUrl(fichier: File, max = 2400): Promise<string> {
  const url = URL.createObjectURL(fichier)
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image()
      i.onload = () => resolve(i)
      i.onerror = () => reject(new Error('Image illisible.'))
      i.src = url
    })
    const k = Math.min(1, max / Math.max(img.width, img.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(img.width * k)
    canvas.height = Math.round(img.height * k)
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Image illisible.')
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    return canvas.toDataURL('image/jpeg', 0.92)
  } finally {
    URL.revokeObjectURL(url)
  }
}

// ─────────────────────────────────────────────────────────────────────────
// Lecture d'une ligne au regard de la dispo
// ─────────────────────────────────────────────────────────────────────────

type Lecture = {
  couleur: Couleur
  /** Date de mise à disposition au dépôt (null = non promettable). */
  date: string | null
  titre: string
  detail: string | null
}

function lireDispo(d: Dispo | undefined, aujourdhui: string): Lecture {
  if (!d) return { couleur: 'neutre', date: null, titre: 'Calcul…', detail: null }
  const partiel =
    d.statut !== 'DISPO' && d.qte_immediate > 0
      ? `${fmtQte(d.qte_immediate)} dispo tout de suite`
      : d.statut !== 'DISPO' &&
          d.date_premiere_dispo &&
          d.qte_premiere_dispo !== null &&
          d.qte_premiere_dispo < d.qte_demandee &&
          (!d.date_dispo_complete || d.date_premiere_dispo < d.date_dispo_complete)
        ? `${fmtQte(d.qte_premiere_dispo)} dispo le ${fmtDate(d.date_premiere_dispo, false)}`
        : null
  switch (d.statut) {
    case 'DISPO':
      return { couleur: 'vert', date: aujourdhui, titre: 'Dispo au dépôt aujourd’hui', detail: null }
    case 'DATE_FUTURE':
      return { couleur: 'orange', date: d.date_dispo_complete, titre: `Dispo au dépôt le ${fmtDate(d.date_dispo_complete)}`, detail: partiel }
    case 'SUR_DELAI_APPRO':
      return {
        couleur: 'rouge',
        date: d.date_dispo_complete,
        titre: `Appro à passer — dépôt le ${fmtDate(d.date_dispo_complete)}`,
        detail: [
          d.delai_source === 'REFERENCE'
            ? `délai article (Calcul d’appro) ${d.delai_appro_jours ?? '?'} j`
            : d.delai_source === 'CONSTATE'
              ? `délai constaté ${d.delai_appro_jours ?? '?'} j`
              : `délai fournisseur / défaut ${d.delai_appro_jours ?? '?'} j`,
          partiel,
        ].filter(Boolean).join(' · '),
      }
    case 'BLOQUE_APPRO':
      return {
        couleur: 'rouge',
        date: null,
        titre: 'Non promettable — bloqué appro',
        detail: [
          d.blocage_source === 'BLG' ? 'bloqué achat dans BLG'
            : d.blocage_source === 'MANUEL' ? 'arrêt appro (Calcul d’appro)'
              : d.blocage_source === 'BLG+MANUEL' ? 'bloqué achat BLG + arrêt appro'
                : d.blocage_source === 'SAGE' ? 'blocage appro SAGE' : null,
          partiel,
        ].filter(Boolean).join(' · ') || null,
      }
    default:
      return { couleur: 'neutre', date: null, titre: '—', detail: null }
  }
}

// Seuils d'alerte de la durée de tenue de la promesse (jours).
const TENUE_ROUGE = 7
const TENUE_ORANGE = 14
const TENUE_AFFICHEE = 30

/** Date de mise à disposition au dépôt d'une équivalence (null = non promettable). */
function dateEquivalence(e: EquivalenceProj, aujourdhui: string): string | null {
  if (!e.statut || e.statut === 'BLOQUE_APPRO') return null
  if (e.statut === 'DISPO') return aujourdhui
  return e.date_dispo_complete
}

function libelleDateDepot(date: string | null, aujourdhui: string) {
  if (!date) return 'non promettable'
  return date <= aujourdhui ? 'dispo aujourd’hui' : `dépôt le ${fmtDate(date, false)}`
}

function libelleTenue(t: number) {
  return t <= 0 ? 'promesse déjà fragile' : `tient ~${t} j`
}

function niveauTenue(t: number): 'rouge' | 'orange' | 'doux' {
  return t <= TENUE_ROUGE ? 'rouge' : t <= TENUE_ORANGE ? 'orange' : 'doux'
}

// Couleurs pleines (lisibles en clair comme en sombre) : trait = bordure et
// pastille, fond = teinte de la ligne, encre = texte sur fond de page.
const COULEURS: Record<Couleur, { trait: string; fond: string; encre: string }> = {
  vert: { trait: '#2E8B57', fond: 'rgba(46,139,87,0.10)', encre: 'var(--cg-ok-text)' },
  orange: { trait: '#D9861C', fond: 'rgba(217,134,28,0.13)', encre: 'var(--cg-warn-ink)' },
  rouge: { trait: '#C8372D', fond: 'rgba(200,55,45,0.13)', encre: 'var(--cg-danger-text)' },
  neutre: { trait: 'rgba(var(--cg-ink-rgb),0.18)', fond: 'transparent', encre: 'rgba(var(--cg-ink-rgb),0.6)' },
}

const RANG: Record<Couleur, number> = { neutre: 0, vert: 1, orange: 2, rouge: 3 }

// ─────────────────────────────────────────────────────────────────────────
// Composant
// ─────────────────────────────────────────────────────────────────────────

export default function QuandLivrer({ compact = false, initialDevis, initialListe, initialMode, onDevisChange, onOuvrirArticle, bis = false }: QuandLivrerProps) {
  const cleEtat = bis ? `${CLE_ETAT}:bis` : CLE_ETAT
  const cleRetour = bis ? `${CLE_RETOUR}:bis` : CLE_RETOUR
  const aujourdhui = useMemo(() => aujourdhuiIso(), [])

  const [mode, setMode] = useState<Mode>(initialMode ?? (initialListe ? 'liste' : 'devis'))

  // Devis
  const [recherche, setRecherche] = useState('')
  const [suggestions, setSuggestions] = useState<DevisResume[]>([])
  const [recents, setRecents] = useState<DevisResume[]>([])
  const [suggestOuvert, setSuggestOuvert] = useState(false)
  const [devis, setDevis] = useState<DevisCharge | null>(null)

  // Liste collée
  const [texte, setTexte] = useState(initialListe ? initialListe.split(',').map((x) => x.replace(';', '\t')).join('\n') : '')
  const [photoEnCours, setPhotoEnCours] = useState(false)
  const [captures, setCaptures] = useState<{ id: string; url: string }[]>([])
  const fichierRef = useRef<HTMLInputElement | null>(null)

  // Commun
  const [lignes, setLignes] = useState<Ligne[]>([])
  const [decochees, setDecochees] = useState<Set<string>>(new Set())
  const [dispo, setDispo] = useState<Map<string, Dispo>>(new Map())
  const [projection, setProjection] = useState<Map<string, Projection>>(new Map())
  const [chargement, setChargement] = useState(false)
  const [calcul, setCalcul] = useState(false)
  const [erreur, setErreur] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  // Date de livraison prévue au client (ISO), à tenir
  const [dateCible, setDateCible] = useState('')
  const [dateCibleSource, setDateCibleSource] = useState<SourceDate | null>(null)
  const requete = useRef(0)

  // ── Liste des derniers devis (périmètre de l'utilisateur) ──────────────
  useEffect(() => {
    let annule = false
    void supabase.rpc('get_quand_livrer_devis_recherche', { p_q: null, p_limit: 15 }).then(({ data }) => {
      if (!annule && Array.isArray(data)) setRecents(data as DevisResume[])
    })
    return () => { annule = true }
  }, [])

  useEffect(() => {
    const q = recherche.trim()
    if (q.length < 2) { setSuggestions([]); return }
    const t = setTimeout(() => {
      void supabase.rpc('get_quand_livrer_devis_recherche', { p_q: q, p_limit: 12 }).then(({ data }) => {
        if (Array.isArray(data)) setSuggestions(data as DevisResume[])
      })
    }, 220)
    return () => clearTimeout(t)
  }, [recherche])

  // ── Chargement d'un devis ──────────────────────────────────────────────
  const chargerDevis = useCallback(async (numero: string) => {
    const n = numero.trim().toUpperCase()
    if (!n) return
    setSuggestOuvert(false)
    setChargement(true)
    setErreur(null)
    setMessage(null)
    try {
      const { data, error } = await supabase.rpc('get_quand_livrer_devis', { p_numero: n })
      if (error) throw error
      const res = data as any
      if (!res?.trouve) {
        setErreur(res?.refuse ? `Le devis ${n} n’est pas dans votre périmètre.` : `Devis ${n} introuvable.`)
        return
      }
      const ls: Ligne[] = (res.lignes || []).map((l: any, i: number) => ({
        id: `d${i}`,
        bloc: Number(l.bloc) || 1,
        type: (l.type || 'INCONNU') as TypeLigne,
        ref: l.ref || null,
        designation: l.designation || null,
        qte: num(l.qte) ?? 0,
        puDevis: num(l.pu_devis),
        remise: num(l.remise_pct),
        montant: num(l.montant_ht),
        puActuel: num(l.pu_actuel),
        prDevis: num(l.pr_devis),
        prActuel: num(l.pr_actuel),
        prActuelSource: l.pr_actuel_source || null,
        sommeil: Boolean(l.sommeil),
      }))
      setMode('devis')
      setDevis({ entete: res.entete, blocs: res.blocs || [], source: res.source })
      setLignes(ls)
      setDecochees(new Set())
      setDispo(new Map())
      setRecherche(n)
      setDateCible('')
      setDateCibleSource(null)
      onDevisChange?.(n)
      void supabase.rpc('get_quand_livrer_date_document', { p_numero: n }).then(({ data }) => {
        const doc = data as { date?: string | null; nature?: 'FERME' | 'ESTIMEE' | null } | null
        if (!doc?.date) return
        setDateCible(doc.date.slice(0, 10))
        setDateCibleSource(doc.nature === 'FERME' ? 'DEVIS_FERME' : doc.nature === 'ESTIMEE' ? 'DEVIS_ESTIMEE' : 'DEVIS')
      })
    } catch (e: any) {
      setErreur(e?.message || 'Erreur au chargement du devis.')
    } finally {
      setChargement(false)
    }
  }, [onDevisChange])

  // ── Contrôle d'une liste collée ────────────────────────────────────────
  const controlerListe = useCallback(async (source?: string) => {
    const brut = source ?? texte
    const items = brut.split(/\r?\n/).map(analyserLigneCollee).filter(Boolean) as { ref: string; qte: number }[]
    if (!items.length) { setErreur('Aucune référence reconnue. Collez une ligne par article : référence puis quantité.'); return }
    setChargement(true)
    setErreur(null)
    setMessage(null)
    try {
      const refs = Array.from(new Set(items.map((x) => x.ref)))
      const { data, error } = await supabase.rpc('get_quand_livrer_articles', { p_refs: refs })
      if (error) throw error
      const infos = new Map<string, InfoArticle>(((data as InfoArticle[]) || []).map((x) => [x.reference_article, x]))
      const ls: Ligne[] = items.map((it, i) => {
        const inf = infos.get(it.ref)
        return {
          id: `l${i}`,
          bloc: 1,
          type: (inf?.type_ligne || 'INCONNU') as TypeLigne,
          ref: it.ref,
          designation: inf?.designation || null,
          qte: it.qte,
          puDevis: null,
          remise: null,
          montant: null,
          puActuel: num(inf?.pu_vente_actuel),
          prDevis: null,
          prActuel: num(inf?.pr_actuel),
          prActuelSource: inf?.pr_actuel_source || null,
          sommeil: Boolean(inf?.sommeil),
        }
      })
      // Quantités non entières : souvent un montant ou un prix pris pour une quantité.
      const decimales = items.filter((x) => !Number.isInteger(x.qte))
      if (decimales.length) {
        setMessage(`${decimales.length} quantité${decimales.length > 1 ? 's' : ''} non entière${decimales.length > 1 ? 's' : ''} lue${decimales.length > 1 ? 's' : ''} (${decimales.slice(0, 3).map((x) => `${x.ref} : ${fmtQte(x.qte)}`).join(', ')}${decimales.length > 3 ? '…' : ''}) — vérifiez la colonne quantité de la liste collée.`)
      }
      setMode('liste')
      // La date venait du devis affiché jusque-là : elle ne vaut pas pour cette liste.
      if (devis) { setDateCible(''); setDateCibleSource(null) }
      setDevis(null)
      setLignes(ls)
      setDecochees(new Set())
      setDispo(new Map())
      onDevisChange?.(null)
    } catch (e: any) {
      setErreur(e?.message || 'Erreur au contrôle de la liste.')
    } finally {
      setChargement(false)
    }
  }, [texte, onDevisChange, devis])

  // Ouverture initiale : retour de l'écran de projection (état gardé), sinon URL
  const initFait = useRef(false)
  const restaure = useRef(false)
  useEffect(() => {
    if (initFait.current) return
    initFait.current = true
    try {
      const retour = window.sessionStorage.getItem(cleRetour) === '1'
      window.sessionStorage.removeItem(cleRetour)
      const brut = retour ? window.sessionStorage.getItem(cleEtat) : null
      const e = brut ? (JSON.parse(brut) as EtatSauve) : null
      const memeDevis = !initialDevis || (e?.devis?.entete.numero || '') === initialDevis.trim().toUpperCase()
      if (e && e.v === 1 && Date.now() - e.ts < ETAT_DUREE_MS && e.lignes.length && memeDevis) {
        restaure.current = true
        setMode(e.mode)
        setTexte(e.texte)
        setRecherche(e.recherche)
        setDevis(e.devis)
        setLignes(e.lignes)
        setDecochees(new Set(e.decochees))
        setDispo(new Map(e.dispo))
        setDateCible(e.dateCible || '')
        setDateCibleSource(e.dateCibleSource ?? null)
        return
      }
    } catch { /* stockage indisponible : contrôle normal */ }
    if (initialDevis) void chargerDevis(initialDevis)
    else if (initialListe) void controlerListe()
  }, [initialDevis, initialListe, chargerDevis, controlerListe, cleEtat, cleRetour])

  // État gardé pour le retour depuis l'écran de projection du stock
  useEffect(() => {
    if (!lignes.length) return
    try {
      const e: EtatSauve = {
        v: 1, ts: Date.now(), mode, texte, recherche, devis, lignes,
        decochees: Array.from(decochees), dispo: Array.from(dispo.entries()), dateCible, dateCibleSource,
      }
      window.sessionStorage.setItem(cleEtat, JSON.stringify(e))
    } catch { /* stockage plein ou indisponible */ }
  }, [mode, texte, recherche, devis, lignes, decochees, dispo, dateCible, dateCibleSource, cleEtat])

  const ouvrirArticle = useCallback((ref: string) => {
    if (!onOuvrirArticle) return
    // Sur mobile (compact), l'écran reste monté dans la pile : rien à restaurer au retour.
    if (!compact) { try { window.sessionStorage.setItem(cleRetour, '1') } catch { /* sans retour mémorisé */ } }
    onOuvrirArticle(ref)
  }, [onOuvrirArticle, compact, cleRetour])

  // ── Photo / image d'une commande ───────────────────────────────────────
  // ── Captures / photos en attente, lues ensemble sur validation ─────────
  const ajouterCaptures = useCallback(async (fichiers: FileList | File[] | null) => {
    const liste = fichiers ? Array.from(fichiers).filter((f) => f.type.startsWith('image/')) : []
    if (!liste.length) return
    setErreur(null)
    try {
      const lues = await Promise.all(liste.map(async (f) => ({ id: `${Date.now()}-${Math.random().toString(36).slice(2)}`, url: await imageVersDataUrl(f) })))
      setCaptures((prev) => [...prev, ...lues].slice(0, MAX_CAPTURES))
      if (captures.length + lues.length > MAX_CAPTURES) setMessage(`${MAX_CAPTURES} captures au plus par lecture.`)
    } catch (e: unknown) {
      setErreur(e instanceof Error ? e.message : 'Image illisible.')
    } finally {
      if (fichierRef.current) fichierRef.current.value = ''
    }
  }, [captures.length])

  // Capture collée n'importe où sur l'écran (onglet liste), pas seulement dans la zone de texte.
  useEffect(() => {
    if (mode !== 'liste') return
    function onPaste(e: ClipboardEvent) {
      const t = e.target as HTMLElement | null
      if (t && t.tagName === 'TEXTAREA') return // géré par la zone de texte
      const imgs = Array.from(e.clipboardData?.files || []).filter((f) => f.type.startsWith('image/'))
      if (imgs.length) { e.preventDefault(); void ajouterCaptures(imgs) }
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [mode, ajouterCaptures])

  const lireCaptures = useCallback(async () => {
    if (!captures.length) return
    setPhotoEnCours(true)
    setErreur(null)
    setMessage(null)
    try {
      // Une capture par appel, en parallèle : pas de réponse tronquée sur une grosse commande.
      const reponses = await Promise.all(captures.map(async (c, k) => {
        const res = await fetch('/api/quand-livrer/photo', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ images: [c.url] }),
        })
        const json = await res.json().catch(() => null)
        if (!res.ok) throw new Error(`Capture ${k + 1} : ${json?.error || `lecture impossible (${res.status})`}`)
        return json as { lignes?: LigneImage[]; date_livraison?: string | null }
      }))
      // Assemblage dans l'ordre des captures, en retirant le chevauchement entre deux captures successives.
      let lus: LigneImage[] = []
      let doublons = 0
      for (const r of reponses) {
        const ls = Array.isArray(r?.lignes) ? r.lignes : []
        const recouvrement = chevauchement(lus, ls)
        doublons += recouvrement
        lus = [...lus, ...ls.slice(recouvrement)]
      }
      if (!lus.length) { setErreur('Aucune référence lue sur les captures.'); return }
      const dateLue = reponses.map((r) => r?.date_livraison).find((d): d is string => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d)) ?? null

      // Rapprochement du catalogue : fautes de lecture, références tronquées, désignation.
      let corrections: string[] = []
      const { data: resolu } = await supabase.rpc('ql_resoudre_references', {
        p_lignes: lus.map((x) => ({ ref: x.ref, designation: x.designation || null, tronquee: Boolean(x.tronquee) })),
      })
      if (Array.isArray(resolu)) {
        const r = resolu as { i: number; lu: string; ref: string; methode: string }[]
        lus = lus.map((x, k) => (r[k]?.ref ? { ...x, ref: r[k].ref } : x))
        corrections = r
          .filter((x) => x.methode !== 'EXACTE' && x.methode !== 'NON_TROUVEE' && x.lu.replace(/(\.\.\.|…|\.\.)$/, '') !== x.ref)
          .map((x) => `${x.lu} → ${x.ref}`)
      }

      const ajout = lus.map((x) => `${x.ref}\t${x.qte}`).join('\n')
      const nouveau = texte.trim() ? `${texte.trim()}\n${ajout}` : ajout
      setTexte(nouveau)
      setCaptures([])
      await controlerListe(nouveau)
      if (dateLue) { setDateCible(dateLue); setDateCibleSource('PHOTO') }
      setMessage([
        `${lus.length} ligne${lus.length > 1 ? 's' : ''} lue${lus.length > 1 ? 's' : ''} sur ${reponses.length} capture${reponses.length > 1 ? 's' : ''}`,
        dateLue ? `date de livraison prévue ${fmtDate(dateLue, false)}` : null,
        doublons ? `${doublons} ligne${doublons > 1 ? 's' : ''} en double entre captures retirée${doublons > 1 ? 's' : ''}` : null,
        corrections.length ? `${corrections.length} référence${corrections.length > 1 ? 's' : ''} rapprochée${corrections.length > 1 ? 's' : ''} du catalogue : ${corrections.join(', ')}` : null,
      ].filter(Boolean).join(' · ') + ' — vérifiez la liste avant de vous y fier.')
    } catch (e: unknown) {
      setErreur(e instanceof Error ? e.message : 'Lecture des captures impossible.')
    } finally {
      setPhotoEnCours(false)
    }
  }, [captures, texte, controlerListe])

  // ── Sélection → quantités par référence → dispo ────────────────────────
  const selection = useMemo(() => lignes.filter((l) => !decochees.has(l.id)), [lignes, decochees])

  const qteParRef = useMemo(() => {
    const m = new Map<string, number>()
    for (const l of selection) {
      if (l.type !== 'ARTICLE' || !l.ref || l.qte <= 0) continue
      m.set(l.ref, (m.get(l.ref) || 0) + l.qte)
    }
    return m
  }, [selection])

  const valeurParRef = useMemo(() => {
    const m = new Map<string, number>()
    for (const l of selection) {
      if (l.type !== 'ARTICLE' || !l.ref) continue
      m.set(l.ref, (m.get(l.ref) || 0) + valeurLigne(l))
    }
    return m
  }, [selection])

  const cleSelection = useMemo(() => JSON.stringify(Array.from(qteParRef.entries()).sort()), [qteParRef])

  useEffect(() => {
    const payload = Array.from(qteParRef.entries()).map(([ref, qte]) => ({ ref, qte }))
    if (!payload.length) { setDispo(new Map()); setProjection(new Map()); return }
    const id = ++requete.current
    setCalcul(true)
    const t = setTimeout(async () => {
      // Durée de tenue et équivalences : calcul à part, qui n'empêche pas l'affichage des dates.
      void supabase.rpc('get_quand_livrer_projection', { p_lignes: payload }).then(({ data: proj, error: errProj }) => {
        if (id !== requete.current) return
        if (errProj) { console.error('Quand livrer - projection', errProj); setProjection(new Map()); return }
        const mp = new Map<string, Projection>()
        type EqBrute = Omit<EquivalenceProj, 'rang' | 'stock_dispo' | 'qte_immediate' | 'tenue_jours' | 'conso_mois' | 'sommeil'> & Record<'rang' | 'stock_dispo' | 'qte_immediate' | 'tenue_jours' | 'conso_mois' | 'sommeil', unknown>
        type ProjBrute = { ref: string; qte: unknown; promesse_j: unknown; tenue_jours: unknown; marge: unknown; conso_mois: unknown; equivalences: EqBrute[] | null }
        for (const r of (proj as ProjBrute[] | null) || []) {
          mp.set(r.ref, {
            ref: r.ref,
            qte: Number(r.qte) || 0,
            promesse_j: num(r.promesse_j),
            tenue_jours: num(r.tenue_jours),
            marge: num(r.marge),
            conso_mois: num(r.conso_mois),
            equivalences: (r.equivalences || []).map((e) => ({
              ...e,
              rang: Number(e.rang) || 0,
              stock_dispo: num(e.stock_dispo),
              qte_immediate: num(e.qte_immediate),
              tenue_jours: num(e.tenue_jours),
              conso_mois: num(e.conso_mois),
              sommeil: Boolean(e.sommeil),
            })),
          })
        }
        setProjection(mp)
      })
      const { data, error } = await supabase.rpc('get_quand_livrer_dispo', { p_lignes: payload })
      if (id !== requete.current) return
      setCalcul(false)
      if (error) { setErreur(`Calcul de dispo impossible : ${error.message}`); return }
      const m = new Map<string, Dispo>()
      for (const r of (data as any[]) || []) {
        m.set(r.reference_article, {
          ...r,
          qte_demandee: Number(r.qte_demandee) || 0,
          stock_dispo: Number(r.stock_dispo) || 0,
          qte_immediate: Number(r.qte_immediate) || 0,
          qte_premiere_dispo: num(r.qte_premiere_dispo),
          delai_appro_jours: num(r.delai_appro_jours),
        })
      }
      setDispo(m)
    }, 120)
    return () => clearTimeout(t)
    // cleSelection résume qteParRef
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cleSelection])

  // ── Synthèse ───────────────────────────────────────────────────────────
  const synthese = useMemo(() => {
    const refs = Array.from(qteParRef.keys())
    const lectures = new Map<string, Lecture>()
    for (const r of refs) lectures.set(r, lireDispo(dispo.get(r), aujourdhui))
    const pret = refs.length > 0 && refs.every((r) => dispo.has(r))
    let dateMax: string | null = null
    let couleur: Couleur = refs.length ? 'vert' : 'neutre'
    const bloquees: string[] = []
    const aCommander: string[] = []
    for (const r of refs) {
      const lec = lectures.get(r)!
      if (RANG[lec.couleur] > RANG[couleur]) couleur = lec.couleur
      if (dispo.get(r)?.statut === 'BLOQUE_APPRO') bloquees.push(r)
      else if (lec.date && (!dateMax || lec.date > dateMax)) dateMax = lec.date
      if (dispo.get(r)?.statut === 'SUR_DELAI_APPRO') aCommander.push(r)
    }
    const limitantes = dateMax && dateMax > aujourdhui
      ? refs.filter((r) => dispo.get(r)?.statut !== 'BLOQUE_APPRO' && lectures.get(r)?.date === dateMax)
      : []
    // Date hors accessoires : références dont la valeur dans le document < seuil.
    const equipements = refs.filter((r) => (valeurParRef.get(r) ?? 0) >= SEUIL_ACCESSOIRE_EUR)
    let dateEquip: string | null = null
    let equipBloque = false
    for (const r of equipements) {
      if (dispo.get(r)?.statut === 'BLOQUE_APPRO') { equipBloque = true; continue }
      const dte = lectures.get(r)?.date
      if (dte && (!dateEquip || dte > dateEquip)) dateEquip = dte
    }
    if (equipements.length && !dateEquip && !equipBloque) dateEquip = aujourdhui
    const accessoiresRetardants = refs.filter((r) => (valeurParRef.get(r) ?? 0) < SEUIL_ACCESSOIRE_EUR && (
      dispo.get(r)?.statut === 'BLOQUE_APPRO' || (lectures.get(r)?.date ?? '') > (dateEquip ?? aujourdhui)))
    const horsAccessoires = pret && equipements.length > 0 && !equipBloque && dateEquip && accessoiresRetardants.length > 0
      ? { date: dateEquip, refs: accessoiresRetardants }
      : null
    // Date de livraison prévue : tenable si la livraison client au plus tôt est ≤ date prévue,
    // c.-à-d. si chaque référence est au dépôt au plus tard à la date prévue − délai logistique.
    let cible: null | { date: string; depotMax: string; tenable: boolean; ecartJours: number | null; refsEnRetard: string[]; tropProche: boolean } = null
    if (dateCible && pret && refs.length) {
      const depotMax = ajouterJours(dateCible, -DELAI_LOGISTIQUE_JOURS)
      const refsEnRetard = refs.filter((r) => dispo.get(r)?.statut === 'BLOQUE_APPRO' || (lectures.get(r)?.date ?? '') > depotMax)
      const tenable = refsEnRetard.length === 0
      const ecartJours = dateMax && bloquees.length === 0 ? joursEntre(dateClient(dateMax), dateCible) : null
      cible = { date: dateCible, depotMax, tenable, ecartJours, refsEnRetard, tropProche: depotMax < aujourdhui }
    }
    return { refs, lectures, pret, dateMax, couleur, bloquees, aCommander, limitantes: new Set([...limitantes, ...bloquees]), horsAccessoires, cible }
  }, [qteParRef, valeurParRef, dispo, aujourdhui, dateCible])

  // ── Tenue des promesses et date en basculant sur les équivalences ─────
  const promesses = useMemo(() => {
    const fragiles: { ref: string; tenue: number }[] = []
    const bascules: { ref: string; vers: string; rang: number; date: string }[] = []
    let dateAlt: string | null = null
    let altBloquee = false
    for (const r of synthese.refs) {
      const lec = synthese.lectures.get(r)
      const p = projection.get(r)
      if (lec?.date && p && p.tenue_jours !== null && p.tenue_jours <= TENUE_ORANGE) fragiles.push({ ref: r, tenue: p.tenue_jours })
      const propre = lec?.date ?? null
      let meilleure: { vers: string; rang: number; date: string } | null = null
      for (const e of p?.equivalences ?? []) {
        const d = dateEquivalence(e, aujourdhui)
        if (d && (!meilleure || d < meilleure.date)) meilleure = { vers: e.ref, rang: e.rang, date: d }
      }
      let retenue = propre
      if (meilleure && (!propre || meilleure.date < propre)) {
        bascules.push({ ref: r, ...meilleure })
        retenue = meilleure.date
      }
      if (!retenue) altBloquee = true
      else if (!dateAlt || retenue > dateAlt) dateAlt = retenue
    }
    fragiles.sort((x, y) => x.tenue - y.tenue)
    return { fragiles, bascules, dateAlt: altBloquee ? null : dateAlt, altBloquee }
  }, [synthese, projection, aujourdhui])

  // Bascule d'une ligne sur une équivalence (la ligne d'origine est gardée pour revenir).
  const basculerEquivalence = (id: string, e: EquivalenceProj) => {
    setLignes((prev) => prev.map((l) => (l.id !== id ? l : {
      ...l,
      origine: l.origine ?? { ...l, origine: null },
      ref: e.ref,
      designation: e.designation,
      type: 'ARTICLE',
      sommeil: e.sommeil,
      puActuel: null,
      prActuel: null,
      prActuelSource: null,
    })))
  }
  const annulerBascule = (id: string) => {
    setLignes((prev) => prev.map((l) => (l.id === id && l.origine ? { ...l.origine, origine: null } : l)))
  }

  const controles = useMemo(() => {
    const articles = selection.filter((l) => l.ref && l.type !== 'COMMENTAIRE')
    const sommeil = articles.filter((l) => l.sommeil)
    const inconnues = articles.filter((l) => l.type === 'INCONNU')
    const ecartPrix = articles.filter((l) => l.type === 'ARTICLE' && alertePrix(l) !== null)
    const ecartPrixValeur = ecartPrix.reduce((t, l) => t + (alertePrix(l)?.valeur ?? 0), 0)
    // Marge sur les lignes cochées qui portent un montant.
    let montant = 0
    let coutDevis = 0
    let coutActuel = 0
    let prDevisComplet = true
    let avecMontant = false
    for (const l of selection) {
      if (l.montant === null || l.type === 'COMMENTAIRE') continue
      avecMontant = true
      montant += l.montant
      const prD = l.prDevis
      const prA = l.prActuel ?? l.prDevis
      if (l.type === 'ARTICLE' && prD === null) prDevisComplet = false
      coutDevis += (prD ?? prA ?? 0) * l.qte
      coutActuel += (prA ?? 0) * l.qte
    }
    return {
      sommeil, inconnues, ecartPrix, ecartPrixValeur,
      marge: avecMontant ? { montant, margeDevis: prDevisComplet ? montant - coutDevis : null, margeActuelle: montant - coutActuel } : null,
    }
  }, [selection])

  // ── Points clés du pavé de synthèse (17/12/2026) ──────────────────────
  // Article limitant, équivalence plus rapide, manque à gagner et durée de
  // validité estimée de la promesse, affichés en grand dans le verdict.
  const cles = useMemo(() => {
    const designations = new Map<string, string>()
    for (const l of selection) if (l.ref && l.designation && !designations.has(l.ref)) designations.set(l.ref, l.designation)
    const limitants = Array.from(synthese.limitantes).map((r) => ({
      ref: r,
      designation: designations.get(r) ?? null,
      bloque: synthese.bloquees.includes(r),
      date: synthese.lectures.get(r)?.date ?? null,
    }))
    // Équivalences : d'abord celles qui débloquent une référence limitante.
    const bascules = [...promesses.bascules].sort((a, b) => Number(synthese.limitantes.has(b.ref)) - Number(synthese.limitantes.has(a.ref)) || a.date.localeCompare(b.date))
    const dateAvant = synthese.dateMax
    const dateMeilleure = promesses.dateAlt && (synthese.bloquees.length > 0 || !dateAvant || promesses.dateAlt < dateAvant) ? promesses.dateAlt : null
    const gainJours = dateMeilleure && dateAvant && synthese.bloquees.length === 0 ? joursEntre(dateMeilleure, dateAvant) : null
    // Manque à gagner : écarts de prix regroupés par référence.
    const parRef = new Map<string, number>()
    for (const l of controles.ecartPrix) parRef.set(l.ref!, (parRef.get(l.ref!) ?? 0) + (alertePrix(l)?.valeur ?? 0))
    const ecarts = Array.from(parRef, ([ref, valeur]) => ({ ref, valeur, designation: designations.get(ref) ?? null }))
      .sort((a, b) => Math.abs(b.valeur) - Math.abs(a.valeur))
    // Validité de la promesse : la plus courte tenue parmi les références promises.
    let validite: { jours: number | null; ref: string | null; connue: boolean } = { jours: null, ref: null, connue: false }
    for (const r of synthese.refs) {
      if (!synthese.lectures.get(r)?.date) continue
      const p = projection.get(r)
      if (!p) continue
      if (!validite.connue) validite = { jours: null, ref: null, connue: true }
      if (p.tenue_jours !== null && (validite.jours === null || p.tenue_jours < validite.jours)) validite = { jours: p.tenue_jours, ref: r, connue: true }
    }
    return { limitants, bascules, dateMeilleure, gainJours, ecarts, ecartTotal: controles.ecartPrixValeur, validite, designations }
  }, [selection, synthese, promesses, controles, projection])

  // ── Actions de sélection ───────────────────────────────────────────────
  const basculerLigne = (id: string) => {
    setDecochees((prev) => {
      const s = new Set(prev)
      if (s.has(id)) s.delete(id)
      else s.add(id)
      return s
    })
  }

  const lignesDuBloc = useCallback((b: number) => lignes.filter((l) => l.bloc === b && l.type !== 'COMMENTAIRE'), [lignes])

  const basculerBloc = (b: number) => {
    const ids = lignesDuBloc(b).map((l) => l.id)
    setDecochees((prev) => {
      const s = new Set(prev)
      const toutCoche = ids.every((id) => !s.has(id))
      for (const id of ids) {
        if (toutCoche) s.add(id)
        else s.delete(id)
      }
      return s
    })
  }

  const copierResume = async () => {
    const lignesTxt: string[] = []
    if (devis) lignesTxt.push(`Devis ${devis.entete.numero} — ${devis.entete.client ?? ''}`.trim())
    if (synthese.dateMax) {
      lignesTxt.push(`Livraison client au plus tôt : ${fmtDate(dateClient(synthese.dateMax))}`)
      lignesTxt.push(`(mise à disposition au dépôt le ${fmtDate(synthese.dateMax)} + ${DELAI_LOGISTIQUE_JOURS} jours calendaires de logistique)`)
    }
    if (synthese.cible) {
      lignesTxt.push(synthese.cible.tenable
        ? `Date de livraison prévue ${fmtDate(synthese.cible.date)} : tenable${synthese.cible.ecartJours !== null ? ` (marge ${synthese.cible.ecartJours} j)` : ''}`
        : `Date de livraison prévue ${fmtDate(synthese.cible.date)} : NON tenable${synthese.cible.ecartJours !== null ? ` (${-synthese.cible.ecartJours} j de retard)` : ''} — ${synthese.cible.refsEnRetard.join(', ')}`)
    }
    if (synthese.limitantes.size) lignesTxt.push(`Référence(s) limitante(s) : ${Array.from(synthese.limitantes).join(', ')}`)
    if (synthese.bloquees.length) lignesTxt.push(`Non promettable (blocage appro) : ${synthese.bloquees.join(', ')}`)
    if (synthese.aCommander.length) lignesTxt.push(`Commande d’appro à passer : ${synthese.aCommander.join(', ')}`)
    if (promesses.fragiles.length) lignesTxt.push(`Promesse fragile : ${promesses.fragiles.map((f) => `${f.ref} (${libelleTenue(f.tenue)})`).join(', ')}`)
    if (promesses.bascules.length) {
      lignesTxt.push(`Avec équivalences : ${promesses.dateAlt ? `livraison client le ${fmtDate(dateClient(promesses.dateAlt))}` : 'toujours non promettable'} — ${promesses.bascules.map((b) => `${b.ref} → ${b.vers}`).join(', ')}`)
    }
    if (cles.ecarts.length) lignesTxt.push(`${cles.ecartTotal > 0 ? 'Manque à gagner' : 'Gain sur prix'} : ${fmtEur(Math.abs(cles.ecartTotal), 0)} — ${cles.ecarts.map((e) => `${e.ref} ${fmtEur(e.valeur, 0)}`).join(', ')}`)
    if (cles.validite.connue) {
      lignesTxt.push(cles.validite.jours === null
        ? 'Validité estimée de la promesse : plus de 60 jours'
        : `Validité estimée de la promesse : ~${Math.max(cles.validite.jours, 0)} j (jusqu’au ~${fmtDate(ajouterJours(aujourdhui, Math.max(cles.validite.jours, 0)), false)}, fixée par ${cles.validite.ref})`)
    }
    const basculees = selection.filter((l) => l.origine?.ref)
    if (basculees.length) lignesTxt.push(`Lignes basculées sur équivalence : ${basculees.map((l) => `${l.origine!.ref} → ${l.ref}`).join(', ')}`)
    try {
      await navigator.clipboard.writeText(lignesTxt.join('\n'))
      setMessage('Résumé copié.')
    } catch {
      setMessage(lignesTxt.join(' · '))
    }
  }

  // ── Rendu ──────────────────────────────────────────────────────────────
  const aDesResultats = lignes.length > 0
  const blocs: Bloc[] = devis ? devis.blocs : [{ bloc: 1, libelle: null }]
  const plusieursBlocs = blocs.filter((b) => lignesDuBloc(b.bloc).length > 0).length > 1

  return (
    <div className={`ql ${compact ? 'qlCompact' : ''}`}>
      <style>{CSS}</style>

      {!compact && (
        <header className="qlHead">
          <div className="qlKicker">AIDE À LA COMMANDE</div>
          <h1 className="qlTitre">Quand puis-je livrer ?</h1>
          <p className="qlLead">
            Avant de créer la commande dans SAGE ou BLG : la <b>date de livraison client au plus tôt</b> = date de mise à disposition au dépôt
            (stock projeté : stock − commandes clients déjà prises + commandes fournisseurs) <b>+ {DELAI_LOGISTIQUE_JOURS} jours calendaires de logistique</b>,
            ligne à ligne, et les points à revoir sur un devis ancien. Contrôlez un devis créé au plus tard la veille, ou une liste d’articles
            collée, photographiée ou en capture d’écran.
          </p>
        </header>
      )}

      <div className="qlOnglets" role="tablist">
        <button type="button" role="tab" aria-selected={mode === 'devis'} className={mode === 'devis' ? 'on' : ''} onClick={() => setMode('devis')}>
          📄 Un devis
        </button>
        <button type="button" role="tab" aria-selected={mode === 'liste'} className={mode === 'liste' ? 'on' : ''} onClick={() => setMode('liste')}>
          📋 Une liste d’articles
        </button>
      </div>

      {mode === 'devis' ? (
        <div className="qlSaisie">
          <form
            className="qlRecherche"
            onSubmit={(e) => {
              e.preventDefault()
              const q = recherche.trim()
              if (/^[A-Z]{1,4}\d{3,}$/i.test(q)) void chargerDevis(q)
              else if (suggestions[0]) void chargerDevis(suggestions[0].numero_piece)
            }}
          >
            <input
              className="qlInput"
              value={recherche}
              onChange={(e) => { setRecherche(e.target.value); setSuggestOuvert(true) }}
              onFocus={() => setSuggestOuvert(true)}
              onBlur={() => setTimeout(() => setSuggestOuvert(false), 180)}
              placeholder="N° de devis, client ou référence chantier…"
              autoComplete="off"
              inputMode="search"
              autoFocus={!compact && !initialDevis}
            />
            <button type="submit" className="qlBtn qlBtnPrim" disabled={chargement}>
              {chargement ? '…' : 'Contrôler'}
            </button>
            {suggestOuvert && (recherche.trim().length >= 2 ? suggestions : recents).length > 0 && (
              <div className="qlSuggest">
                <div className="qlSuggestTitre">{recherche.trim().length >= 2 ? 'Devis trouvés' : 'Vos derniers devis'}</div>
                {(recherche.trim().length >= 2 ? suggestions : recents).map((d) => (
                  <button key={d.numero_piece} type="button" className="qlSuggestItem" onMouseDown={(e) => e.preventDefault()} onClick={() => void chargerDevis(d.numero_piece)}>
                    <span className="qlMono">{d.numero_piece}</span>
                    <span className="qlSuggestClient">{d.intitule_tiers || d.numero_tiers}{d.reference ? ` · ${d.reference}` : ''}</span>
                    <span className="qlSuggestMeta">{fmtDate(d.date_devis, false)} · {fmtEur(d.ca_ht, 0)}</span>
                  </button>
                ))}
              </div>
            )}
          </form>
          <div className="qlAide">
            Devis enregistrés jusqu’à la veille : les devis créés aujourd’hui ne sont pas encore disponibles.
            Pour une commande du jour, utilisez « Une liste d’articles » : coller une liste, une photo ou une capture d’écran.
          </div>
        </div>
      ) : (
        <div className="qlSaisie">
          <textarea
            className="qlTexte"
            value={texte}
            onChange={(e) => setTexte(e.target.value)}
            onPaste={(e) => {
              const imgs = Array.from(e.clipboardData.files || []).filter((f) => f.type.startsWith('image/'))
              if (imgs.length) { e.preventDefault(); void ajouterCaptures(imgs) }
            }}
            placeholder={'Une ligne par article : référence puis quantité\n(copier-coller depuis Excel, un mail, un bon de commande…)\n\nRAK-DJ35RHAE\t3\nSPX-URFG1\t3'}
            rows={compact ? 6 : 7}
          />
          <div className="qlActions">
            <button type="button" className="qlBtn qlBtnPrim" onClick={() => void controlerListe()} disabled={chargement || !texte.trim()}>
              {chargement ? '…' : 'Contrôler la liste'}
            </button>
            <button type="button" className="qlBtn" onClick={() => fichierRef.current?.click()} disabled={photoEnCours}>
              📷 {captures.length ? 'Ajouter une photo / capture' : 'Photo / capture d’écran de la commande'}
            </button>
            {texte && (
              <button type="button" className="qlBtn qlBtnGhost" onClick={() => { setTexte(''); setLignes([]); setDispo(new Map()); setDateCible(''); setDateCibleSource(null) }}>
                Effacer
              </button>
            )}
            <input
              ref={fichierRef}
              type="file"
              accept="image/*"
              capture="environment"
              multiple
              hidden
              onChange={(e) => void ajouterCaptures(e.target.files)}
            />
          </div>
          {captures.length > 0 && (
            <div className="qlCaptures">
              <div className="qlCapturesListe">
                {captures.map((c, k) => (
                  <figure key={c.id} className="qlCapture">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={c.url} alt={`Capture ${k + 1}`} />
                    <figcaption>{k + 1}</figcaption>
                    <button type="button" title="Retirer cette capture" onClick={() => setCaptures((prev) => prev.filter((x) => x.id !== c.id))} disabled={photoEnCours}>✕</button>
                  </figure>
                ))}
              </div>
              <div className="qlCapturesActions">
                <span>
                  {captures.length} capture{captures.length > 1 ? 's' : ''} prête{captures.length > 1 ? 's' : ''}, dans l’ordre de la commande.
                  {' '}Collez la suite (Ctrl+V) si la commande tient sur plusieurs écrans, puis lancez la lecture.
                </span>
                <button type="button" className="qlBtn qlBtnPrim" onClick={() => void lireCaptures()} disabled={photoEnCours}>
                  {photoEnCours ? 'Lecture en cours…' : `✔ Lire ${captures.length > 1 ? `les ${captures.length} captures` : 'la capture'}`}
                </button>
                <button type="button" className="qlBtn qlBtnGhost" onClick={() => setCaptures([])} disabled={photoEnCours}>Vider</button>
              </div>
            </div>
          )}
          <div className="qlAide">
            Collez une liste (Excel, mail…), une ou plusieurs captures d’écran (Ctrl+V, une par écran pour une grosse commande), ou prenez des photos :
            les captures s’ajoutent en attente, puis « Lire » les traite ensemble. Les références lues sont rapprochées du catalogue (fautes de lecture,
            références tronquées).
          </div>
        </div>
      )}

      {(mode === 'liste' || devis) && (
        <div className="qlCible">
          <label>
            <span className="qlCibleLib">Date de livraison prévue au client</span>
            <input
              type="date"
              className="qlCibleInput"
              value={dateCible}
              min={aujourdhui}
              onChange={(e) => { setDateCible(e.target.value); setDateCibleSource(e.target.value ? 'SAISIE' : null) }}
            />
          </label>
          {dateCible ? (
            <>
              <span className="qlAide">{dateCibleSource ? LIB_SOURCE_DATE[dateCibleSource] : ''}</span>
              <button type="button" className="qlBtn qlBtnGhost qlBtnSmall" onClick={() => { setDateCible(''); setDateCibleSource(null) }}>Retirer</button>
            </>
          ) : (
            <span className="qlAide">
              {devis ? 'Pas de date de livraison annoncée sur ce devis : saisissez-la pour savoir si elle est tenable.' : 'Facultatif : la date annoncée au client (commande, devis), pour savoir si elle est tenable.'}
            </span>
          )}
        </div>
      )}

      {erreur && <div className="qlMsg qlErr">{erreur}</div>}
      {message && <div className="qlMsg">{message}</div>}

      {aDesResultats && (
        <>
          {/* ── Verdict ─────────────────────────────────────────────── */}
          <section className="qlVerdict" style={{ borderColor: COULEURS[synthese.couleur].trait, background: COULEURS[synthese.couleur].fond }}>
            <div className="qlVerdictMain">
              <div className="qlVerdictLabel">
                {devis ? <>Devis <b>{devis.entete.numero}</b> · {devis.entete.client}{devis.entete.reference ? ` · ${devis.entete.reference}` : ''}</> : 'Liste d’articles'}
                {calcul && <span className="qlSpin" aria-label="calcul en cours" />}
              </div>
              <div className="qlVerdictDate" style={{ color: COULEURS[synthese.couleur].encre }}>
                {synthese.refs.length === 0
                  ? 'Aucun article stocké coché'
                  : !synthese.pret
                    ? 'Calcul en cours…'
                    : synthese.dateMax === null
                      ? 'Non promettable'
                      : `Livraison client au plus tôt le ${fmtDate(dateClient(synthese.dateMax))}`}
              </div>
              {synthese.pret && synthese.dateMax && (
                <div className="qlVerdictDepot">
                  {synthese.dateMax <= aujourdhui
                    ? <>Tout est <b>dispo au dépôt aujourd’hui</b></>
                    : <>Mise à disposition au dépôt le <b>{fmtDate(synthese.dateMax)}</b></>}
                  {' '}+ <b>{DELAI_LOGISTIQUE_JOURS} jours calendaires</b> de logistique (préparation + transport)
                  {' '}· livraison client dans {joursEntre(aujourdhui, dateClient(synthese.dateMax))} jours
                </div>
              )}
              {synthese.cible && (
                <div className={`qlCibleVerdict ${synthese.cible.tenable ? 'ok' : 'ko'}`}>
                  {synthese.cible.tenable ? (
                    <>
                      ✔ <b>Date prévue du {fmtDate(synthese.cible.date)} tenable</b>
                      {synthese.cible.ecartJours !== null && <> · marge de {synthese.cible.ecartJours} jour{synthese.cible.ecartJours > 1 ? 's' : ''}</>}
                      {' '}(toutes les références au dépôt au plus tard le {fmtDate(synthese.cible.depotMax, false)})
                    </>
                  ) : (
                    <>
                      ✖ <b>Date prévue du {fmtDate(synthese.cible.date)} non tenable</b>
                      {synthese.cible.ecartJours !== null && synthese.cible.ecartJours < 0 && <> · {-synthese.cible.ecartJours} jour{-synthese.cible.ecartJours > 1 ? 's' : ''} de retard</>}
                      {synthese.cible.tropProche && <> · moins de {DELAI_LOGISTIQUE_JOURS} jours de logistique avant cette date</>}
                      {' '}— à revoir :{' '}
                      {synthese.cible.refsEnRetard.map((r) => (
                        onOuvrirArticle
                          ? <button key={r} type="button" className="qlLimitante qlLienRef" title="Voir la projection du stock (courbe)" onClick={() => ouvrirArticle(r)}>{r} ↗</button>
                          : <span key={r} className="qlLimitante">{r}</span>
                      ))}
                    </>
                  )}
                </div>
              )}
              {synthese.pret && synthese.dateMax && synthese.dateMax > aujourdhui && (
                <div className="qlVerdictSous">
                  Date fixée par{' '}
                  {Array.from(synthese.limitantes).filter((r) => !synthese.bloquees.includes(r)).map((r) => (
                    onOuvrirArticle
                      ? <button key={r} type="button" className="qlLimitante qlLienRef" title="Voir la projection du stock (courbe)" onClick={() => ouvrirArticle(r)}>⚑ {r} ↗</button>
                      : <span key={r} className="qlLimitante">⚑ {r}</span>
                  ))}
                </div>
              )}
              {synthese.pret && synthese.bloquees.length > 0 && (
                <div className="qlVerdictSous">
                  Non promettable{synthese.dateMax ? ' en plus' : ''} : {synthese.bloquees.map((r) => <span key={r} className="qlLimitante">⛔ {r}</span>)}
                </div>
              )}
              {synthese.horsAccessoires && (
                <div className="qlVerdictSous qlHorsAcc">
                  Sans les accessoires (moins de {SEUIL_ACCESSOIRE_EUR} € dans le document) :{' '}
                  <b>livraison client le {fmtDate(dateClient(synthese.horsAccessoires.date))}</b> (dépôt {synthese.horsAccessoires.date <= aujourdhui ? 'aujourd’hui' : `le ${fmtDate(synthese.horsAccessoires.date, false)}`})
                  {' '}— à traiter à part : {synthese.horsAccessoires.refs.join(', ')}
                </div>
              )}
              {synthese.pret && synthese.aCommander.length > 0 && (
                <div className="qlVerdictSous">🛒 Commande d’appro à passer : {synthese.aCommander.join(', ')}</div>
              )}
              {synthese.pret && promesses.fragiles.length > 0 && (
                <div className="qlVerdictSous" title="Au rythme actuel des prises de commande des autres clients, la date affichée ne sera plus tenable au-delà de ce délai si la commande n’est pas passée.">
                  ⏳ Promesse fragile :{' '}
                  {promesses.fragiles.map((f) => (
                    <span key={f.ref} className={`qlTenue ${niveauTenue(f.tenue)}`}>{f.ref} · {libelleTenue(f.tenue)}</span>
                  ))}
                </div>
              )}
              {synthese.pret && promesses.bascules.length > 0 && (
                <div className="qlVerdictSous qlAvecEq">
                  ↔ Avec équivalences :{' '}
                  <b>{promesses.dateAlt ? `livraison client le ${fmtDate(dateClient(promesses.dateAlt))}` : 'toujours non promettable'}</b>
                  {' '}en basculant{' '}
                  {promesses.bascules.map((b) => (
                    <span key={b.ref} className="qlLimitante">{b.ref} → {b.vers}</span>
                  ))}
                </div>
              )}
              {synthese.pret && synthese.refs.length > 0 && (
                <div className="qlCles">
                  <div className={`qlCle ${cles.limitants.some((x) => x.bloque) ? 'ko' : cles.limitants.length ? 'warn' : 'ok'}`}>
                    <div className="qlCleTitre">⚑ Article limitant</div>
                    {cles.limitants.length === 0 ? (
                      <div className="qlCleValeur">Aucun — tout est dispo au dépôt</div>
                    ) : cles.limitants.slice(0, 3).map((x) => (
                      <div key={x.ref} className="qlCleLigne">
                        {onOuvrirArticle
                          ? <button type="button" className="qlCleRef qlLienRef" title="Voir la projection du stock (courbe)" onClick={() => ouvrirArticle(x.ref)}>{x.ref} ↗</button>
                          : <span className="qlCleRef">{x.ref}</span>}
                        {x.designation && <span className="qlCleDesig">{x.designation}</span>}
                        <span className="qlCleDetail">{x.bloque ? '⛔ non promettable (blocage appro)' : `au dépôt le ${fmtDate(x.date, false)}`}</span>
                      </div>
                    ))}
                    {cles.limitants.length > 3 && <div className="qlCleDetail">+ {cles.limitants.length - 3} autre{cles.limitants.length > 4 ? 's' : ''}</div>}
                  </div>

                  <div className={`qlCle ${cles.dateMeilleure ? 'ok' : 'neutre'}`}>
                    <div className="qlCleTitre">↔ Équivalence &amp; date meilleure</div>
                    {cles.bascules.length === 0 ? (
                      <div className="qlCleValeur qlCleMuet">Aucune équivalence plus rapide</div>
                    ) : (
                      <>
                        {cles.dateMeilleure && (
                          <div className="qlCleValeur">
                            Livraison client le {fmtDate(dateClient(cles.dateMeilleure))}
                            {cles.gainJours !== null && cles.gainJours > 0 && <span className="qlCleGain"> · {cles.gainJours} j gagné{cles.gainJours > 1 ? 's' : ''}</span>}
                          </div>
                        )}
                        {cles.bascules.slice(0, 3).map((b) => (
                          <div key={b.ref} className="qlCleLigne">
                            <span className="qlCleRef">{b.ref} → {b.vers}</span>
                            <span className="qlCleDetail">rang {b.rang} · {b.date <= aujourdhui ? 'dispo aujourd’hui' : `au dépôt le ${fmtDate(b.date, false)}`}</span>
                            {cles.designations.get(b.ref) && <span className="qlCleDesig">{cles.designations.get(b.ref)}</span>}
                          </div>
                        ))}
                        {!cles.dateMeilleure && <div className="qlCleDetail">Ne change pas la date globale</div>}
                      </>
                    )}
                  </div>

                  <div className={`qlCle ${cles.ecartTotal > 0 ? 'ko' : cles.ecarts.length ? 'ok' : 'neutre'}`}>
                    <div className="qlCleTitre">€ {cles.ecartTotal < 0 ? 'Gain sur prix' : 'Manque à gagner'}</div>
                    {cles.ecarts.length === 0 ? (
                      <div className="qlCleValeur qlCleMuet">Aucun écart de prix significatif</div>
                    ) : (
                      <>
                        <div className="qlCleValeur">{fmtEur(Math.abs(cles.ecartTotal), 0)}</div>
                        {cles.ecarts.slice(0, 3).map((e) => (
                          <div key={e.ref} className="qlCleLigne">
                            <span className="qlCleRef">{e.ref}</span>
                            <span className="qlCleDetail">{e.valeur > 0 ? '−' : '+'}{fmtEur(Math.abs(e.valeur), 0)}</span>
                            {e.designation && <span className="qlCleDesig">{e.designation}</span>}
                          </div>
                        ))}
                        {cles.ecarts.length > 3 && <div className="qlCleDetail">+ {cles.ecarts.length - 3} autre{cles.ecarts.length > 4 ? 's' : ''}</div>}
                      </>
                    )}
                  </div>

                  <div
                    className={`qlCle qlCleValidite ${!cles.validite.connue ? 'neutre' : cles.validite.jours === null ? 'ok' : niveauTenue(cles.validite.jours) === 'doux' ? 'ok' : niveauTenue(cles.validite.jours) === 'orange' ? 'warn' : 'ko'}`}
                    title="Durée pendant laquelle la date annoncée reste tenable au rythme actuel des prises de commande des autres clients, si la commande n’est pas passée entre-temps."
                  >
                    <div className="qlCleTitre">⏳ Validité estimée de la promesse</div>
                    {!cles.validite.connue ? (
                      <div className="qlCleValeur qlCleMuet">{synthese.dateMax ? 'Calcul en cours…' : 'Sans objet (non promettable)'}</div>
                    ) : cles.validite.jours === null ? (
                      <div className="qlCleValeur">Plus de 60 jours</div>
                    ) : cles.validite.jours <= 0 ? (
                      <>
                        <div className="qlCleValeur">Déjà fragile</div>
                        <div className="qlCleDetail">À confirmer aujourd’hui — fixée par {cles.validite.ref}</div>
                      </>
                    ) : (
                      <>
                        <div className="qlCleValeur">≈ {cles.validite.jours} jour{cles.validite.jours > 1 ? 's' : ''}</div>
                        <div className="qlCleDetail">jusqu’au ~{fmtDate(ajouterJours(aujourdhui, cles.validite.jours), false)} · fixée par <b>{cles.validite.ref}</b></div>
                      </>
                    )}
                  </div>
                </div>
              )}
            </div>
            <div className="qlVerdictCote">
              {devis && devis.entete.age_jours !== null && devis.entete.age_jours > 60 && (
                <div className="qlPuce qlPuceWarn">Devis de {Math.round(devis.entete.age_jours / 30)} mois</div>
              )}
              {controles.inconnues.length > 0 && <div className="qlPuce qlPuceErr">{controles.inconnues.length} réf. inconnue{controles.inconnues.length > 1 ? 's' : ''}</div>}
              {controles.sommeil.length > 0 && <div className="qlPuce qlPuceErr">{controles.sommeil.length} article{controles.sommeil.length > 1 ? 's' : ''} en sommeil</div>}
              {controles.ecartPrix.length > 0 && (
                <div
                  className={`qlPuce ${controles.ecartPrixValeur > 0 ? 'qlPuceErr' : 'qlPuceWarn'}`}
                  title={`Lignes dont le tarif de base (ou le PR pour les prix nets) a bougé de plus de ${SEUIL_ECART_PCT} % et de plus de ${SEUIL_ECART_EUR} € sur la ligne, remise du devis appliquée`}
                >
                  {controles.ecartPrix.length} écart{controles.ecartPrix.length > 1 ? 's' : ''} de prix · {controles.ecartPrixValeur > 0 ? 'manque à gagner ' : 'gain '}{fmtEur(Math.abs(controles.ecartPrixValeur), 0)}
                </div>
              )}
              {devis && controles.marge && (
                <div className="qlMarge">
                  <div>Montant coché : <b>{fmtEur(controles.marge.montant, 0)}</b></div>
                  {controles.marge.margeDevis !== null && (
                    <div>Marge au PR du devis : {fmtEur(controles.marge.margeDevis, 0)} ({controles.marge.montant ? fmtPct((controles.marge.margeDevis / controles.marge.montant) * 100).replace('+', '') : '—'})</div>
                  )}
                  <div>
                    Marge au PUMP actuel : <b>{fmtEur(controles.marge.margeActuelle, 0)}</b> ({controles.marge.montant ? fmtPct((controles.marge.margeActuelle / controles.marge.montant) * 100).replace('+', '') : '—'})
                  </div>
                </div>
              )}
              <button type="button" className="qlBtn qlBtnSmall" onClick={() => void copierResume()} disabled={!synthese.pret}>Copier le résumé</button>
            </div>
          </section>

          <div className="qlLegende">
            <span><i style={{ background: COULEURS.vert.trait }} /> dispo au dépôt tout de suite</span>
            <span><i style={{ background: COULEURS.orange.trait }} /> dispo au dépôt à une date future</span>
            <span><i style={{ background: COULEURS.rouge.trait }} /> commande d’appro à passer / non promettable</span>
            <span>⚑ référence limitante</span>
            <span>⏳ tient ~N j : délai au-delà duquel la date ne sera plus tenable au rythme actuel des commandes</span>
            <span>↔ équivalence (rang) : référence de remplacement, à valider avec le client</span>
            <span>Dates des lignes = mise à disposition au dépôt ; livraison client = + {DELAI_LOGISTIQUE_JOURS} j</span>
            {onOuvrirArticle && <span className="qlAide">Cliquez une référence pour voir la projection de son stock (courbe).</span>}
            {devis?.source === 'LIGNES' && <span className="qlAide">Devis antérieur au tri des lignes : un seul bloc, cochez ligne à ligne.</span>}
            {plusieursBlocs && <span className="qlAide">Décochez un bloc pour voir la date sans lui.</span>}
          </div>

          {/* ── Lignes, par bloc ────────────────────────────────────── */}
          <div className="qlLignes">
            {blocs.map((b) => {
              const lb = lignes.filter((l) => l.bloc === b.bloc)
              const selectionnables = lb.filter((l) => l.type !== 'COMMENTAIRE')
              if (!selectionnables.length) return null
              const nbCoches = selectionnables.filter((l) => !decochees.has(l.id)).length
              // Date et couleur du bloc (lignes cochées)
              let couleurBloc: Couleur = 'neutre'
              let dateBloc: string | null = null
              for (const l of selectionnables) {
                if (decochees.has(l.id) || l.type !== 'ARTICLE' || !l.ref) continue
                const lec = synthese.lectures.get(l.ref)
                if (!lec) continue
                if (RANG[lec.couleur] > RANG[couleurBloc]) couleurBloc = lec.couleur
                if (lec.date && (!dateBloc || lec.date > dateBloc)) dateBloc = lec.date
              }
              return (
                <section key={b.bloc} className="qlBloc">
                  {(plusieursBlocs || b.libelle) && (
                    <label className="qlBlocTete">
                      <input
                        type="checkbox"
                        checked={nbCoches === selectionnables.length}
                        ref={(el) => { if (el) el.indeterminate = nbCoches > 0 && nbCoches < selectionnables.length }}
                        onChange={() => basculerBloc(b.bloc)}
                      />
                      <span className="qlBlocNom">{b.libelle || `Bloc ${b.bloc}`}</span>
                      {nbCoches > 0 && couleurBloc !== 'neutre' && (
                        <span className="qlBlocDate" style={{ color: COULEURS[couleurBloc].encre, borderColor: COULEURS[couleurBloc].trait }}>
                          {dateBloc ? `livraison client ≥ ${fmtDate(dateClient(dateBloc), false)}` : 'non promettable'}
                        </span>
                      )}
                      {nbCoches > 0 && synthese.cible && couleurBloc !== 'neutre' && (
                        dateBloc && dateBloc <= synthese.cible.depotMax
                          ? <span className="qlTient ok">✔ tient le {fmtDate(synthese.cible.date, false)}</span>
                          : <span className="qlTient ko">✖ ne tient pas le {fmtDate(synthese.cible.date, false)}</span>
                      )}
                      {nbCoches === 0 && <span className="qlBlocDate">retiré</span>}
                    </label>
                  )}
                  {lb.map((l) => {
                    if (l.type === 'COMMENTAIRE') {
                      if (!l.designation || l.designation === b.libelle) return null
                      return <div key={l.id} className="qlCommentaire">{l.designation}</div>
                    }
                    return (
                      <LigneVue
                        key={l.id}
                        l={l}
                        coche={!decochees.has(l.id)}
                        onBascule={() => basculerLigne(l.id)}
                        lecture={l.ref ? synthese.lectures.get(l.ref) : undefined}
                        dispo={l.ref ? dispo.get(l.ref) : undefined}
                        qteTotaleRef={l.ref ? qteParRef.get(l.ref) ?? null : null}
                        limitante={Boolean(l.ref && synthese.limitantes.has(l.ref))}
                        avecPrixDevis={Boolean(devis)}
                        onOuvrirArticle={onOuvrirArticle ? ouvrirArticle : undefined}
                        depotMaxCible={synthese.cible?.depotMax ?? null}
                        projection={l.ref ? projection.get(l.ref) : undefined}
                        aujourdhui={aujourdhui}
                        onBasculer={(e) => basculerEquivalence(l.id, e)}
                        onAnnulerBascule={() => annulerBascule(l.id)}
                      />
                    )
                  })}
                </section>
              )
            })}
          </div>

          <p className="qlNote">
            Chaque ligne donne la date de <b>mise à disposition au dépôt</b> ; la <b>livraison client</b> ajoute {DELAI_LOGISTIQUE_JOURS} jours calendaires
            de logistique (préparation + transport). Le calcul tient compte de toutes les commandes clients déjà en portefeuille à leur date de livraison ferme, sinon estimée :
            une commande mal datée peut retarder la date affichée. Sans stock ni commande fournisseur suffisants, la date est celle d’un nouvel appro :
            aujourd’hui + délai article saisi dans « Calcul d’appro » (sinon délai constaté, sinon délai fournisseur). Références bloquées achat dans BLG :
            non promettables.
            {' '}« Tient ~N j » : au rythme actuel des prises de commande des autres clients (prévision 3 mois, sinon moyenne 12 mois), nombre de jours
            pendant lesquels la date affichée reste tenable si la commande n’est pas encore passée (en rouge sous {TENUE_ROUGE + 1} jours, en orange sous {TENUE_ORANGE + 1} jours ;
            rien au-delà de {TENUE_AFFICHEE} jours). C’est une estimation à partir d’une moyenne. Les équivalences viennent de la table des équivalences stock
            (rang 1 = préférée) ; une équivalence peut changer de puissance ou de marque : à valider avec le client avant de basculer.
          </p>
        </>
      )}
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────
// Une ligne
// ─────────────────────────────────────────────────────────────────────────

function LigneVue({
  l, coche, onBascule, lecture, dispo, qteTotaleRef, limitante, onOuvrirArticle, depotMaxCible,
  projection, aujourdhui, onBasculer, onAnnulerBascule,
}: {
  l: Ligne
  coche: boolean
  onBascule: () => void
  lecture: Lecture | undefined
  dispo: Dispo | undefined
  qteTotaleRef: number | null
  limitante: boolean
  avecPrixDevis: boolean
  onOuvrirArticle?: (ref: string) => void
  /** Date limite de mise à disposition au dépôt pour tenir la date prévue (null = pas de date prévue). */
  depotMaxCible: string | null
  projection: Projection | undefined
  aujourdhui: string
  onBasculer: (e: EquivalenceProj) => void
  onAnnulerBascule: () => void
}) {
  const estArticle = l.type === 'ARTICLE'

  // Lignes non stockées (n° de série, prestations, textes) : une ligne discrète.
  if (l.type === 'NON_STOCKE') {
    return (
      <div className={`qlLigneMini ${coche ? '' : 'off'}`}>
        <input type="checkbox" checked={coche} onChange={onBascule} />
        <span className="qlMono">{l.ref}</span>
        <span className="qlMiniDesign">{l.designation}</span>
        <span className="qlMiniTag">non stocké · hors calcul</span>
      </div>
    )
  }

  const couleur: Couleur = !coche ? 'neutre' : l.type === 'INCONNU' ? 'rouge' : lecture?.couleur ?? 'neutre'
  const c = COULEURS[couleur]
  const alerte = estArticle ? alertePrix(l) : null
  const lim = limitante && coche

  const details = [
    estArticle && coche ? lecture?.detail : null,
    estArticle && coche && lecture?.date ? `livraison client ≥ ${fmtDate(dateClient(lecture.date), false)}` : null,
    estArticle && coche && dispo ? `stock dispo ${fmtQte(dispo.stock_dispo)}` : null,
  ].filter(Boolean).join(' · ')

  const tenue = estArticle && coche && lecture?.date && projection && projection.tenue_jours !== null && projection.tenue_jours <= TENUE_AFFICHEE
    ? projection.tenue_jours
    : null
  const equivalences = estArticle && coche ? projection?.equivalences ?? [] : []
  const montrerEq = equivalences.length > 0 && (
    !lecture || lecture.couleur !== 'vert' || (tenue !== null && tenue <= TENUE_ORANGE) || Boolean(l.origine))

  return (
    <>
    <div
      className={`qlLigne ${coche ? '' : 'off'} ${lim ? 'limitante' : ''}`}
      style={{ borderLeftColor: c.trait, background: lim ? undefined : c.fond, ...(lim ? { ['--ql-lim' as string]: c.trait } : {}) }}
    >
      <input className="qlCase" type="checkbox" checked={coche} onChange={onBascule} />

      <div className="qlRefCol">
        {lim && <span className="qlLimBadge" style={{ background: c.trait }}>⚑ LIMITANTE</span>}
        {onOuvrirArticle && l.ref && l.type !== 'INCONNU' ? (
          <button type="button" className="qlMono qlRefCode qlLienRef" title="Voir la projection du stock (courbe)" onClick={() => onOuvrirArticle(l.ref!)}>
            {l.ref} <span aria-hidden="true">↗</span>
          </button>
        ) : (
          <span className="qlMono qlRefCode">{l.ref}</span>
        )}
        {l.sommeil && <span className="qlBadge qlBadgeErr">sommeil</span>}
        {l.type === 'INCONNU' && <span className="qlBadge qlBadgeErr">inconnue</span>}
        {l.origine?.ref && <span className="qlBadge qlBadgeEq" title={`Ligne basculée : référence du devis ${l.origine.ref}`}>↔ remplace {l.origine.ref}</span>}
      </div>

      <div className="qlDesign" title={l.designation || ''}>{l.designation || '—'}</div>

      <div className="qlQte">
        <span className="qlQteVal">{fmtQte(l.qte)}</span>
        {estArticle && qteTotaleRef !== null && qteTotaleRef > l.qte && coche && (
          <span className="qlQteTot" title="Quantité totale de cette référence dans les lignes cochées">/{fmtQte(qteTotaleRef)}</span>
        )}
      </div>

      <div className="qlDispo">
        {estArticle && coche ? (
          <>
            <span className="qlPill" style={{ background: c.trait }}>{lecture?.titre ?? '…'}</span>
            {tenue !== null && (
              <span
                className={`qlTenue ${niveauTenue(tenue)}`}
                title={`Au rythme des prises de commande (~${fmtQte(projection?.conso_mois ?? 0)} / mois), cette date ne sera plus tenable dans ~${tenue} jour${tenue > 1 ? 's' : ''} si la commande n’est pas passée`
                  + (projection?.marge !== null && projection?.marge !== undefined ? ` · marge ${fmtQte(projection.marge)} unité${projection.marge > 1 ? 's' : ''} au-delà de la quantité demandée` : '')}
              >
                ⏳ {libelleTenue(tenue)}
              </span>
            )}
            {depotMaxCible && lecture && lecture.couleur !== 'neutre' && (
              lecture.date && lecture.date <= depotMaxCible
                ? <span className="qlTient ok" title="Au dépôt à temps pour la date de livraison prévue">✔ tient la date</span>
                : <span className="qlTient ko" title="Pas au dépôt à temps pour la date de livraison prévue">
                    ✖ {lecture.date ? `+${joursEntre(depotMaxCible, lecture.date)} j` : 'bloquée'}
                  </span>
            )}
            {details && <span className="qlDispoDetail">{details}</span>}
          </>
        ) : l.type === 'INCONNU' ? (
          <span className="qlPill" style={{ background: COULEURS.rouge.trait }}>Référence à corriger</span>
        ) : (
          <span className="qlDispoDetail">retirée</span>
        )}
      </div>

      <div className="qlPrix">
        {alerte && (
          <span
            className={`qlEcartPr ${alerte.pct > 0 ? 'hausse' : 'baisse'}`}
            title={alerte.type === 'TARIF'
              ? `Tarif de base ${fmtEur(l.puDevis)} au devis → ${fmtEur(l.puActuel)} aujourd’hui ; remise ${fmtQte(l.remise)} % ; ${alerte.valeur > 0 ? 'manque à gagner' : 'gain'} = écart × (1 − remise) × quantité`
              : `Prix net sans remise : PR du devis ${fmtEur(l.prDevis)} → ${l.prActuelSource === 'PUMP' ? 'PUMP' : 'dernier achat'} ${fmtEur(l.prActuel)} par unité`}
          >
            {alerte.type === 'TARIF' ? 'Tarif' : 'PR'} <b>{fmtPct(alerte.pct)}</b> · <b>{alerte.valeur > 0 ? '−' : '+'}{fmtEur(Math.abs(alerte.valeur), 0)}</b>
          </span>
        )}
      </div>
    </div>
    {(montrerEq || (coche && l.origine)) && (
      <div className="qlEqLigne">
        <span className="qlEqTitre">↔ Équivalences</span>
        {equivalences.map((e) => {
          const d = dateEquivalence(e, aujourdhui)
          const mieux = d !== null && (!lecture?.date || d < lecture.date)
          const t = e.tenue_jours
          return (
            <span key={e.ref} className={`qlEq ${d === null ? 'ko' : mieux ? 'mieux' : ''}`} title={[e.designation, e.origine === 'manuel' ? 'équivalence saisie' : 'équivalence automatique', e.commentaire].filter(Boolean).join(' · ')}>
              <span className="qlMono">{e.ref}</span>
              <span className="qlEqRang">rang {e.rang}</span>
              <span>{libelleDateDepot(d, aujourdhui)}</span>
              {d !== null && e.stock_dispo !== null && <span className="qlEqDoux">stock {fmtQte(e.stock_dispo)}</span>}
              {d !== null && t !== null && t <= TENUE_AFFICHEE && <span className={`qlTenue ${niveauTenue(t)}`}>⏳ {libelleTenue(t)}</span>}
              {e.sommeil && <span className="qlBadge qlBadgeErr">sommeil</span>}
              {d !== null && (
                <button type="button" className="qlBtn qlBtnSmall qlBtnGhost" onClick={() => onBasculer(e)} title="Remplacer la référence de cette ligne par l’équivalence pour recalculer la date">
                  Basculer
                </button>
              )}
            </span>
          )
        })}
        {l.origine && (
          <button type="button" className="qlBtn qlBtnSmall" onClick={onAnnulerBascule}>↩ Revenir à {l.origine.ref}</button>
        )}
      </div>
    )}
    </>
  )
}

// ─────────────────────────────────────────────────────────────────────────
// Styles (variables de thème : clair et sombre)
// ─────────────────────────────────────────────────────────────────────────

const CSS = `
.ql { color: var(--cg-ink); font-family: inherit; max-width: 1920px; margin: 0 auto; padding: 14px 22px 32px; }
.qlCompact { padding: 12px 10px 28px; }
.qlHead { margin-bottom: 10px; display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 18px; }
.qlKicker { font-size: 11px; letter-spacing: 0.18em; font-weight: 700; color: var(--cg-sauge); }
.qlTitre { font-size: 26px; font-weight: 700; margin: 0; letter-spacing: -0.01em; }
.qlLead { margin: 0; font-size: 13px; color: rgba(var(--cg-ink-rgb),0.6); flex-basis: 100%; line-height: 1.45; }
.qlOnglets { display: inline-flex; gap: 4px; padding: 3px; border-radius: 12px; background: rgba(var(--cg-ink-rgb),0.06); margin-bottom: 8px; }
.qlOnglets button { border: 0; background: transparent; color: rgba(var(--cg-ink-rgb),0.7); font: inherit; font-size: 14px; font-weight: 600; padding: 6px 14px; border-radius: 9px; cursor: pointer; }
.qlOnglets button.on { background: var(--cg-ink); color: var(--cg-bg); }
.qlSaisie { margin-bottom: 10px; }
.qlRecherche { position: relative; display: flex; gap: 8px; max-width: 760px; }
.qlInput, .qlTexte { flex: 1; width: 100%; font: inherit; font-size: 16px; color: var(--cg-ink); background: rgba(var(--cg-ink-rgb),0.05); border: 1px solid rgba(var(--cg-ink-rgb),0.18); border-radius: 12px; padding: 9px 14px; outline: none; }
.qlInput:focus, .qlTexte:focus { border-color: var(--cg-accent); }
.qlTexte { display: block; max-width: 760px; font-family: 'IBM Plex Mono', ui-monospace, monospace; font-size: 14px; resize: vertical; }
.qlActions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 8px; }
.qlBtn { font: inherit; font-size: 14px; font-weight: 600; padding: 10px 14px; border-radius: 11px; border: 1px solid rgba(var(--cg-ink-rgb),0.2); background: rgba(var(--cg-ink-rgb),0.06); color: var(--cg-ink); cursor: pointer; white-space: nowrap; }
.qlBtn:hover:not(:disabled) { background: rgba(var(--cg-ink-rgb),0.12); }
.qlBtn:disabled { opacity: 0.5; cursor: default; }
.qlBtnPrim { background: #C1683C; border-color: #C1683C; color: #fff; }
.qlBtnPrim:hover:not(:disabled) { background: #A9572F; }
.qlBtnGhost { background: transparent; }
.qlBtnSmall { padding: 6px 10px; font-size: 12.5px; }
.qlAide { font-size: 12px; color: rgba(var(--cg-ink-rgb),0.5); margin-top: 6px; }
.qlSuggest { position: absolute; z-index: 30; top: calc(100% + 6px); left: 0; right: 0; background: var(--cg-surface); border: 1px solid rgba(var(--cg-ink-rgb),0.16); border-radius: 12px; box-shadow: 0 18px 40px rgba(0,0,0,calc(0.35 * var(--cg-shadow-k))); max-height: 380px; overflow: auto; padding: 6px; }
.qlSuggestTitre { font-size: 11px; letter-spacing: 0.12em; text-transform: uppercase; color: rgba(var(--cg-ink-rgb),0.5); padding: 6px 8px; }
.qlSuggestItem { display: grid; grid-template-columns: 96px 1fr auto; gap: 10px; align-items: baseline; width: 100%; text-align: left; border: 0; background: transparent; color: var(--cg-ink); font: inherit; font-size: 13.5px; padding: 8px; border-radius: 8px; cursor: pointer; }
.qlSuggestItem:hover { background: rgba(var(--cg-ink-rgb),0.08); }
.qlSuggestClient { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.qlSuggestMeta { font-size: 12px; color: rgba(var(--cg-ink-rgb),0.55); white-space: nowrap; }
.qlMono { font-family: 'IBM Plex Mono', ui-monospace, monospace; font-weight: 600; }
.qlMsg { margin: 8px 0; padding: 10px 12px; border-radius: 10px; background: rgba(var(--cg-ink-rgb),0.06); font-size: 13.5px; }
.qlErr { background: var(--cg-danger-bg); color: var(--cg-danger-text); border: 1px solid var(--cg-danger-border); }
.qlVerdict { display: flex; flex-wrap: wrap; gap: 12px 24px; justify-content: space-between; border: 1px solid; border-left-width: 6px; border-radius: 14px; padding: 10px 16px; margin: 4px 0 8px; }
.qlVerdictMain { flex: 1 1 420px; min-width: 0; }
.qlVerdictLabel { font-size: 13px; color: rgba(var(--cg-ink-rgb),0.7); display: flex; align-items: center; gap: 8px; }
.qlVerdictDate { font-size: 24px; font-weight: 700; margin: 2px 0 4px; letter-spacing: -0.01em; }
.qlCaptures { margin-top: 8px; max-width: 1100px; border: 1px dashed rgba(var(--cg-ink-rgb),0.3); border-radius: 12px; padding: 8px 10px; background: rgba(var(--cg-ink-rgb),0.03); }
.qlCapturesListe { display: flex; flex-wrap: wrap; gap: 8px; }
.qlCapture { position: relative; margin: 0; width: 150px; height: 96px; border-radius: 8px; overflow: hidden; border: 1px solid rgba(var(--cg-ink-rgb),0.2); background: #000; }
.qlCapture img { width: 100%; height: 100%; object-fit: cover; object-position: top left; display: block; }
.qlCapture figcaption { position: absolute; left: 4px; bottom: 4px; background: rgba(0,0,0,0.7); color: #fff; font-size: 11px; font-weight: 700; padding: 1px 6px; border-radius: 6px; }
.qlCapture button { position: absolute; top: 3px; right: 3px; border: 0; border-radius: 6px; background: rgba(0,0,0,0.7); color: #fff; font-size: 12px; cursor: pointer; padding: 1px 6px; }
.qlCapturesActions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 10px; margin-top: 8px; font-size: 12.5px; color: rgba(var(--cg-ink-rgb),0.75); }
.qlCapturesActions span { flex: 1 1 320px; }
.qlCible { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; margin: 2px 0 10px; }
.qlCible label { display: flex; align-items: center; gap: 10px; }
.qlCibleLib { font-size: 13.5px; font-weight: 700; }
.qlCibleInput { font: inherit; font-size: 15px; color: var(--cg-ink); background: rgba(var(--cg-ink-rgb),0.05); border: 1px solid rgba(var(--cg-ink-rgb),0.22); border-radius: 10px; padding: 6px 10px; color-scheme: light dark; }
.qlCible .qlAide { margin: 0; }
.qlCibleVerdict { font-size: 14px; margin: 4px 0 6px; padding: 6px 12px; border-radius: 10px; display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.qlCibleVerdict.ok { background: rgba(46,139,87,0.16); color: var(--cg-ok-text); border: 1px solid rgba(46,139,87,0.5); }
.qlCibleVerdict.ko { background: rgba(200,55,45,0.16); color: var(--cg-danger-text); border: 1px solid rgba(200,55,45,0.55); }
.qlTient { font-size: 12px; font-weight: 700; padding: 2px 8px; border-radius: 999px; white-space: nowrap; }
.qlTient.ok { background: rgba(46,139,87,0.16); color: var(--cg-ok-text); }
.qlTient.ko { background: rgba(200,55,45,0.18); color: var(--cg-danger-text); }
.qlVerdictDepot { font-size: 13px; color: rgba(var(--cg-ink-rgb),0.8); margin: 0 0 4px; }
.qlLienRef { border: 0; background: transparent; color: inherit; padding: 0; cursor: pointer; text-decoration: underline; text-decoration-style: dotted; text-underline-offset: 3px; font: inherit; }
button.qlLimitante.qlLienRef { padding: 2px 8px; background: rgba(var(--cg-ink-rgb),0.12); text-decoration: none; font-family: 'IBM Plex Mono', ui-monospace, monospace; font-weight: 700; }
.qlLienRef:hover { color: var(--cg-accent); }
.qlRefCode.qlLienRef { font-family: 'IBM Plex Mono', ui-monospace, monospace; font-weight: 600; font-size: 14px; white-space: nowrap; }
.qlLigne.limitante .qlRefCode.qlLienRef { font-size: 15.5px; }
.qlCles { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 8px; margin: 10px 0 6px; }
.qlCle { border-radius: 10px; padding: 8px 12px; background: var(--cg-surface, rgba(255,255,255,0.6)); border: 1px solid rgba(var(--cg-ink-rgb),0.12); border-top-width: 4px; min-width: 0; }
.qlCle.ok { border-top-color: #2E8B57; }
.qlCle.warn { border-top-color: #D9861C; }
.qlCle.ko { border-top-color: #C8372D; }
.qlCle.neutre { border-top-color: rgba(var(--cg-ink-rgb),0.25); }
.qlCleTitre { font-size: 11px; font-weight: 800; text-transform: uppercase; letter-spacing: .04em; color: rgba(var(--cg-ink-rgb),0.65); margin-bottom: 4px; }
.qlCleValeur { font-size: 19px; font-weight: 800; line-height: 1.2; margin-bottom: 2px; }
.qlCleValidite .qlCleValeur { font-size: 24px; }
.qlCle.ko .qlCleValeur { color: var(--cg-danger-text); }
.qlCle.warn .qlCleValeur { color: var(--cg-warn-ink); }
.qlCle.ok .qlCleValeur { color: var(--cg-ok-text); }
.qlCleMuet { font-size: 14px !important; font-weight: 600 !important; color: rgba(var(--cg-ink-rgb),0.6) !important; }
.qlCleLigne { display: flex; flex-wrap: wrap; gap: 2px 8px; align-items: baseline; margin-top: 3px; }
.qlCleRef { font-size: 16px; font-weight: 800; font-family: ui-monospace, monospace; background: none; border: 0; padding: 0; color: inherit; }
button.qlCleRef { cursor: pointer; text-decoration: underline dotted; }
.qlCleDesig { flex-basis: 100%; font-size: 12px; color: rgba(var(--cg-ink-rgb),0.7); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.qlCleDetail { font-size: 13px; color: rgba(var(--cg-ink-rgb),0.8); }
.qlCleGain { font-size: 14px; color: var(--cg-ok-text); }
.qlVerdictSous { font-size: 13px; margin-top: 2px; display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.qlLimitante { font-family: 'IBM Plex Mono', ui-monospace, monospace; font-weight: 700; padding: 2px 8px; border-radius: 999px; background: rgba(var(--cg-ink-rgb),0.12); }
.qlVerdictCote { display: flex; flex-direction: column; align-items: flex-end; gap: 4px; flex: 0 1 340px; }
.qlPuce { font-size: 12.5px; font-weight: 600; padding: 4px 10px; border-radius: 999px; }
.qlPuceWarn { background: rgba(214,154,74,0.18); color: var(--cg-warn-ink); }
.qlPuceErr { background: var(--cg-danger-bg); color: var(--cg-danger-text); }
.qlMarge { font-size: 12.5px; text-align: right; color: rgba(var(--cg-ink-rgb),0.75); line-height: 1.5; }
.qlLegende { display: flex; flex-wrap: wrap; gap: 14px; font-size: 12px; color: rgba(var(--cg-ink-rgb),0.6); margin: 2px 0 6px; align-items: center; }
.qlLegende i { display: inline-block; width: 10px; height: 10px; border-radius: 3px; margin-right: 5px; vertical-align: -1px; }
.qlLegende .qlAide { margin: 0; }
.qlLignes { display: flex; flex-direction: column; gap: 8px; }
.qlBloc { border: 1px solid rgba(var(--cg-ink-rgb),0.1); border-radius: 10px; overflow: hidden; background: rgba(var(--cg-ink-rgb),0.02); }
.qlBlocTete { display: flex; align-items: center; gap: 10px; padding: 6px 14px; background: rgba(var(--cg-ink-rgb),0.06); cursor: pointer; font-weight: 700; font-size: 13.5px; }
.qlBlocTete input { width: 17px; height: 17px; }
.qlBlocNom { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.qlBlocDate { font-size: 12px; font-weight: 600; border: 1px solid rgba(var(--cg-ink-rgb),0.2); border-radius: 999px; padding: 2px 9px; white-space: nowrap; color: rgba(var(--cg-ink-rgb),0.6); }
.qlCommentaire { font-size: 12px; font-style: italic; color: rgba(var(--cg-ink-rgb),0.5); padding: 2px 14px 2px 42px; }
.qlLigne { display: grid; grid-template-columns: 22px minmax(150px, 210px) minmax(180px, 1fr) 64px minmax(330px, 1.1fr) minmax(150px, 190px); gap: 12px; align-items: center; padding: 5px 14px; border-left: 6px solid; border-top: 1px solid rgba(var(--cg-ink-rgb),0.07); min-height: 36px; }
.qlLigne.off { opacity: 0.4; background: transparent !important; }
.qlLigne.limitante { background: color-mix(in srgb, var(--ql-lim) 24%, transparent); box-shadow: inset 0 0 0 2px var(--ql-lim); }
.qlLigne.limitante .qlRefCode { font-size: 15.5px; }
.qlCase { width: 16px; height: 16px; margin: 0; }
.qlRefCol { display: flex; align-items: center; gap: 6px; min-width: 0; flex-wrap: wrap; }
.qlRefCode { font-size: 14px; white-space: nowrap; }
.qlLimBadge { color: #fff; font-size: 10.5px; font-weight: 800; letter-spacing: 0.05em; padding: 2px 7px; border-radius: 5px; white-space: nowrap; }
.qlPill { display: inline-block; color: #fff; font-size: 13px; font-weight: 700; padding: 3px 10px; border-radius: 999px; line-height: 1.35; white-space: nowrap; }
.qlLigneMini { display: flex; align-items: center; gap: 10px; padding: 1px 14px 1px 20px; border-top: 1px solid rgba(var(--cg-ink-rgb),0.04); font-size: 11.5px; color: rgba(var(--cg-ink-rgb),0.42); }
.qlLigneMini.off { opacity: 0.5; }
.qlLigneMini input { width: 13px; height: 13px; margin: 0; }
.qlLigneMini .qlMono { font-size: 11.5px; }
.qlMiniDesign { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.qlMiniTag { font-size: 11px; white-space: nowrap; }
.qlHorsAcc { padding: 4px 10px; border-radius: 8px; background: rgba(var(--cg-ink-rgb),0.08); }
.qlEcartPr { display: inline-block; white-space: nowrap; padding: 2px 9px; border-radius: 8px; font-size: 12.5px; }
.qlEcartPr.hausse { background: rgba(200,55,45,0.14); color: var(--cg-danger-text); border: 1px solid rgba(200,55,45,0.45); }
.qlEcartPr.baisse { background: rgba(46,139,87,0.12); color: var(--cg-ok-text); border: 1px solid rgba(46,139,87,0.4); }
.qlCase input { width: 17px; height: 17px; margin-top: 2px; }
.qlArt { min-width: 0; }
.qlRef { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; font-size: 14px; }
.qlDesign { font-size: 12.5px; color: rgba(var(--cg-ink-rgb),0.62); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
.qlBadge { font-size: 11px; font-weight: 700; padding: 1px 7px; border-radius: 999px; background: rgba(var(--cg-ink-rgb),0.1); color: rgba(var(--cg-ink-rgb),0.75); }
.qlBadgeLim { background: var(--cg-warn); color: #1b1206; }
.qlBadgeErr { background: var(--cg-danger-bg); color: var(--cg-danger-text); }
.qlQte { text-align: right; font-variant-numeric: tabular-nums; }
.qlQteVal { font-size: 15px; font-weight: 700; }
.qlQteTot { font-size: 11px; color: rgba(var(--cg-ink-rgb),0.5); margin-left: 2px; }
.qlDispoTitre { font-size: 13.5px; font-weight: 700; }
.qlDispo { display: flex; align-items: center; gap: 10px; min-width: 0; }
.qlDispoDetail { font-size: 12px; color: rgba(var(--cg-ink-rgb),0.6); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
.qlPrix { font-size: 12.5px; text-align: right; font-variant-numeric: tabular-nums; line-height: 1.3; color: rgba(var(--cg-ink-rgb),0.8); }
.qlPrixDoux { color: rgba(var(--cg-ink-rgb),0.6); }
.qlPrixAlerte { color: var(--cg-warn-ink); font-weight: 600; }
.qlRemise { color: rgba(var(--cg-ink-rgb),0.5); font-weight: 400; }
.qlTenue { display: inline-block; font-size: 12px; font-weight: 700; padding: 2px 8px; border-radius: 999px; white-space: nowrap; }
.qlTenue.rouge { background: rgba(200,55,45,0.18); color: var(--cg-danger-text); border: 1px solid rgba(200,55,45,0.5); }
.qlTenue.orange { background: rgba(217,134,28,0.16); color: var(--cg-warn-ink); border: 1px solid rgba(217,134,28,0.5); }
.qlTenue.doux { background: rgba(var(--cg-ink-rgb),0.07); color: rgba(var(--cg-ink-rgb),0.7); border: 1px solid rgba(var(--cg-ink-rgb),0.15); }
.qlAvecEq { padding: 4px 10px; border-radius: 8px; background: rgba(46,139,87,0.10); }
.qlBadgeEq { background: rgba(46,139,87,0.16); color: var(--cg-ok-text); }
.qlEqLigne { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 8px; padding: 4px 14px 6px 48px; border-left: 6px solid transparent; font-size: 12.5px; background: rgba(var(--cg-ink-rgb),0.03); }
.qlEqTitre { font-weight: 700; color: rgba(var(--cg-ink-rgb),0.7); }
.qlEq { display: inline-flex; flex-wrap: wrap; align-items: center; gap: 6px; padding: 3px 4px 3px 10px; border-radius: 10px; border: 1px solid rgba(var(--cg-ink-rgb),0.18); background: var(--cg-surface); }
.qlEq.mieux { border-color: rgba(46,139,87,0.6); background: rgba(46,139,87,0.10); }
.qlEq.ko { opacity: 0.6; padding-right: 10px; }
.qlEq .qlMono { font-size: 12.5px; }
.qlEqRang { font-size: 11px; color: rgba(var(--cg-ink-rgb),0.55); }
.qlEqDoux { color: rgba(var(--cg-ink-rgb),0.55); }
.qlEq .qlBtnSmall { padding: 3px 9px; font-size: 12px; }
.qlNote { font-size: 12px; color: rgba(var(--cg-ink-rgb),0.5); margin-top: 14px; }
.qlSpin { width: 12px; height: 12px; border-radius: 50%; border: 2px solid rgba(var(--cg-ink-rgb),0.25); border-top-color: var(--cg-ink); animation: qlTourne 0.8s linear infinite; display: inline-block; }
@keyframes qlTourne { to { transform: rotate(360deg); } }
@media (max-width: 900px) {
  .qlLigne { grid-template-columns: 22px 1fr auto; gap: 4px 10px; padding: 6px 10px; }
  .qlDesign { grid-column: 2 / -1; grid-row: 2; }
  .qlDispo, .qlPrix { grid-column: 2 / -1; text-align: left; flex-wrap: wrap; }
  .qlDispoDetail { white-space: normal; }
  .qlEqLigne { padding-left: 32px; }
  .qlVerdictCote { align-items: flex-start; flex-basis: 100%; }
  .qlMarge { text-align: left; }
  .qlVerdictDate { font-size: 21px; }
  .qlSuggestItem { grid-template-columns: 84px 1fr; }
  .qlSuggestMeta { grid-column: 2; }
}
`
