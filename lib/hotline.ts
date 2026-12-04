// ============================================================================
// lib/hotline.ts — Hotline technique / SAV (02/11/2026)
// ----------------------------------------------------------------------------
// Types et accès base du module Hotline (écrans /hotline/*). Tout passe par les
// tables hotline_* et les RPC hotline_* (migration
// supabase/migrations/20261102_hotline_technique.sql) : rien d'autre dans
// l'application ne dépend de ce fichier.
//
// Intégration 3CX : dans la configuration CRM / « Ouvrir une URL sur appel
// entrant » du client 3CX, renseigner
//   https://cegeclim-by-a3-c.vercel.app/hotline?tel=%CallerNumber%&ligne=%CalledNumber%
// (noms de variables selon la version de 3CX). La console s'ouvre, identifie
// l'appelant et choisit la filière d'après la ligne appelée (hotline_lignes).
// ============================================================================

import { supabase } from '@/lib/supabaseClient'

export type Filiere = 'PV' | 'THERMIQUE'
export type Motif = 'MISE_EN_SERVICE' | 'EXPLOITATION'
/** (12/11/2026) Plus d'état « Clos » : un ticket résolu est clos. */
/** (04/12/2026) POUR_TRAITEMENT : posé à la main depuis la console, non résolu, en fin de liste. */
export type Statut = 'OUVERT' | 'EN_COURS' | 'ATTENTE_CLIENT' | 'ESCALADE' | 'POUR_TRAITEMENT' | 'RESOLU'
export type TypeEtape =
  | 'OUVERTURE'
  | 'IDENTIFICATION'
  | 'NOTE_RAPIDE'
  | 'QUESTION'
  | 'DOCUMENT'
  | 'COMMENTAIRE'
  | 'COMMENTAIRE_INTERNE'
  | 'ESCALADE'
  | 'REDESCENTE'
  | 'RAPPEL'
  | 'REPRISE'
  | 'TRANSFERT'
  | 'PRECONISATION'
  | 'RESOLUTION'
  | 'CLOTURE'
  | 'REOUVERTURE'
  | 'PIECE_JOINTE'
  | 'DEMANDE_PIECE'

/** Gamme thermique (04/11/2026) : gainable, R/R (air/air), R/O (air/eau). */
export type Gamme = 'GAINABLE' | 'RR' | 'RO'
export const GAMMES: Array<{ value: Gamme; label: string; titre: string }> = [
  { value: 'GAINABLE', label: 'Gainable', titre: 'Climatisation gainable' },
  { value: 'RR', label: 'R/R', titre: 'Air / air (split, multi-split, muraux)' },
  { value: 'RO', label: 'R/O', titre: 'Air / eau (PAC)' },
]
/** Nature de l'appel (04/11/2026, reprise de l'ancien outil de ticketing). */
export type Nature = 'DEPANNAGE' | 'QUESTION_TECHNIQUE' | 'ASSISTANCE' | 'DEMANDE_GARANTIE' | 'DEMANDE_DEVIS' | 'LIVRAISON_PIECE' | 'AUTRE'
export const NATURES: Array<{ value: Nature; label: string }> = [
  { value: 'DEPANNAGE', label: 'Dépannage' },
  { value: 'QUESTION_TECHNIQUE', label: 'Question technique' },
  { value: 'ASSISTANCE', label: 'Assistance / réglage' },
  { value: 'DEMANDE_GARANTIE', label: 'Demande de garantie' },
  { value: 'DEMANDE_DEVIS', label: 'Demande de devis' },
  { value: 'LIVRAISON_PIECE', label: 'Livraison de pièce' },
  { value: 'AUTRE', label: 'Autre' },
]
export function libelleNature(value: string | null | undefined) {
  return NATURES.find((n) => n.value === value)?.label || ''
}

export function libelleGamme(value: string | null | undefined) {
  return GAMMES.find((g) => g.value === value)?.label || ''
}

export const FILIERES: Array<{ value: Filiere; label: string; court: string; icon: string }> = [
  // (13/11/2026) filière PV renommée « Soleil » (code PV conservé en base)
  { value: 'PV', label: 'Soleil', court: 'Soleil', icon: '☀️' },
  { value: 'THERMIQUE', label: 'Thermique', court: 'Thermie', icon: '🔥' },
]

export const MOTIFS: Array<{ value: Motif; label: string }> = [
  { value: 'MISE_EN_SERVICE', label: 'Mise en service' },
  { value: 'EXPLOITATION', label: 'Problème en exploitation' },
]

/**
 * (13/11/2026, retours ergonomie) Code couleur repris de l'ancien outil, lisible
 * par les malvoyants : rose = appel non pris, vert = pris / en cours,
 * orange = en attente côté client, violet = escaladé, gris = résolu.
 * `row` = fond de ligne dans la liste des tickets.
 */
export const STATUTS: Record<Statut, { label: string; tone: string; bg: string; row: string }> = {
  OUVERT: { label: 'Non pris', tone: '#A3245E', bg: '#FBE4EF', row: '#FDF0F6' },
  EN_COURS: { label: 'En cours', tone: '#2F6B3A', bg: '#DDF0E0', row: '#EEF8F0' },
  ATTENTE_CLIENT: { label: 'Attente client', tone: '#9A4D06', bg: '#FDE6CC', row: '#FEF3E6' },
  ESCALADE: { label: 'Escaladé', tone: '#5B3A9E', bg: '#ECE5F8', row: '#F5F1FC' },
  POUR_TRAITEMENT: { label: 'Pour traitement', tone: '#1E5A73', bg: '#D6EBF2', row: '#EDF6F9' },
  RESOLU: { label: 'Résolu', tone: '#5F6670', bg: '#ECEEF1', row: '#FFFFFF' },
}

/** Statut d'un ticket lu en base ou dans un export ancien (« CLOS » = résolu). */
export function styleStatut(statut: string | null | undefined) {
  return STATUTS[(statut === 'CLOS' ? 'RESOLU' : statut) as Statut] || STATUTS.OUVERT
}

export function estResolu(t: { statut?: string | null } | null | undefined) {
  return t?.statut === 'RESOLU' || t?.statut === 'CLOS'
}

/** (12/11/2026) Non résolus d'abord, puis du plus récent au plus ancien. */
export function trierTickets<T extends { statut?: string | null; opened_at?: string | null }>(liste: T[]): T[] {
  return [...liste].sort((a, b) => Number(estResolu(a)) - Number(estResolu(b)) || String(b.opened_at || '').localeCompare(String(a.opened_at || '')))
}

export const ETAPE_LIBELLES: Record<TypeEtape, string> = {
  OUVERTURE: 'Ouverture',
  IDENTIFICATION: 'Identification',
  NOTE_RAPIDE: 'Note rapide',
  QUESTION: 'Diagnostic',
  DOCUMENT: 'Document envoyé',
  COMMENTAIRE: 'Commentaire',
  COMMENTAIRE_INTERNE: 'Commentaire interne',
  ESCALADE: 'Escalade',
  REDESCENTE: 'Retour au niveau inférieur',
  RAPPEL: 'Rappel client',
  REPRISE: 'Reprise du traitement',
  TRANSFERT: 'Transfert',
  PRECONISATION: 'Préconisation',
  RESOLUTION: 'Résolution',
  CLOTURE: 'Clôture',
  REOUVERTURE: 'Réouverture',
  PIECE_JOINTE: 'Pièce jointe',
  DEMANDE_PIECE: 'Demande de pièce',
}

export type DocumentLien = {
  titre: string
  type?: string
  url?: string
  /** (14/11/2026) Fichier déposé dans le bucket hotline-documents. */
  chemin?: string
  /** Texte du mail proposé à la place du message standard (fiche pièce d'une vue éclatée). */
  message?: string
}

export type Choix = {
  libelle: string
  /** Nœud suivant ; null = fin de parcours avec préconisation. */
  suivant: string | null
  preconisation?: string
  /** Fin de parcours qui propose l'escalade au niveau supérieur. */
  escalade?: boolean
}

export type Arbre = {
  id: string
  /** Code stable (ex. TH-MES-1), clé de l'import Excel. */
  code?: string | null
  filiere: Filiere
  motif: Motif
  /** Thermique uniquement : GAINABLE, RR, RO ; vide = toutes gammes. */
  gamme?: Gamme | null
  nom: string
  famille: string | null
  actif: boolean
  publie_extranet: boolean
  noeud_racine: string | null
  updated_at?: string
  updated_by?: string | null
}

export type Noeud = {
  id: string
  /** Code stable dans le parcours (ex. Q1), clé de l'import Excel. */
  code?: string | null
  arbre_id: string
  question: string
  aide: string | null
  documents: DocumentLien[]
  choix: Choix[]
  ordre: number
}

export type Ticket = {
  id: string
  numero: string
  filiere: Filiere
  motif: Motif | null
  gamme?: Gamme | null
  statut: Statut
  niveau: number
  source: string
  telephone_appelant: string | null
  ligne_appelee: string | null
  numero_tiers: string | null
  intitule_tiers: string | null
  contact_nom: string | null
  contact_email: string | null
  chantier: string | null
  /** Unité intérieure : n° de série et modèle. */
  numero_serie: string | null
  reference_article: string | null
  /** Groupe extérieur (04/11/2026). */
  modele_ge?: string | null
  serie_ge?: string | null
  nature?: Nature | null
  code_defaut?: string | null
  date_mes?: string | null
  /** Classification (08/11/2026) : codes du référentiel hotline_classif_valeurs. */
  symptome?: string | null
  organe?: string | null
  actions?: string[] | null
  issue?: string | null
  /** SAISIE = choisie par le hotliner ; AUTO_2026_11 = déduite de l'historique. */
  classif_source?: 'SAISIE' | 'AUTO_2026_11' | null
  classif_at?: string | null
  description: string | null
  preconisation: string | null
  arbre_id: string | null
  ouvert_par: string
  assigne_a: string | null
  /** (12/11/2026) Collaborateur N1 chargé de rappeler le client. */
  rappel_par?: string | null
  rappel_demande_le?: string | null
  rappel_demande_par?: string | null
  /** (13/11/2026) Soleil : NIV 2 marque de l'onduleur, NIV 3 équipement. */
  pv_marque?: MarqueSoleil | null
  pv_equipement?: string | null
  onduleur_modele?: string | null
  onduleur_serie?: string | null
  batterie_modele?: string | null
  batterie_serie?: string | null
  severite?: Severite | null
  /** Reprise du traitement (Soleil) : date, action, tâche créée. */
  reprise_le?: string | null
  reprise_action?: ActionReprise | null
  reprise_precision?: string | null
  reprise_par?: string | null
  reprise_todo_id?: string | null
  opened_at: string
  first_action_at: string | null
  escalated_at: string | null
  resolved_at: string | null
  closed_at: string | null
  updated_at: string
  /** (13/11/2026) Présence : hotliner qui a le ticket ouvert dans la console (rafraîchi chaque minute). */
  consulte_par?: string | null
  consulte_le?: string | null
  /** (13/11/2026) Ticket de test, numéroté TEST… et supprimable. */
  est_test?: boolean
  /** (20/11/2026) Nombre de « le client rappelle » (trigger sur les étapes RAPPEL de relance). */
  nb_rappels_client?: number
}

export type Etape = {
  id: number
  ticket_id: string
  at: string
  auteur: string
  type: TypeEtape
  libelle: string
  noeud_id: string | null
  details: Record<string, unknown> | null
}

export type Appelant = {
  source: string
  numero_tiers: string | null
  intitule: string | null
  contact: string | null
  telephone: string | null
  ville: string | null
  agence: string | null
  representant: string | null
  /** (02/11/2026) Contact (carnet hotline, SAGE, BLG), sinon fiche tiers. */
  email?: string | null
}

export type TicketHistorique = Pick<
  Ticket,
  | 'id'
  | 'numero'
  | 'filiere'
  | 'motif'
  | 'statut'
  | 'niveau'
  | 'opened_at'
  | 'description'
  | 'preconisation'
  | 'chantier'
  | 'numero_serie'
  | 'contact_nom'
  | 'intitule_tiers'
  | 'numero_tiers'
  | 'nature'
  | 'modele_ge'
  | 'serie_ge'
  | 'reference_article'
  | 'code_defaut'
  | 'source'
> & { assigne_a?: string | null; rappel_par?: string | null }

export type DocumentVente = {
  numero_piece: string
  numero_bl: string | null
  date: string
  numero_tiers: string | null
  reference: string | null
  projet: string | null
  montant_ht: number | null
  articles: string[] | null
  series: string[] | null
}

/** (02/11/2026) Trois historiques distincts : client (code tiers), contact
 * (même numéro appelant, ou même contact chez ce client), chantier / machine
 * (même chantier ou même n° de série). */
export type Contexte = {
  ticketsClient: TicketHistorique[]
  ticketsContact: TicketHistorique[]
  ticketsChantier: TicketHistorique[]
  documents: DocumentVente[]
}

export const CONTEXTE_VIDE: Contexte = { ticketsClient: [], ticketsContact: [], ticketsChantier: [], documents: [] }

export type TiersTrouve = {
  numero_tiers: string
  intitule: string | null
  ville: string | null
  code_postal: string | null
  agence: string | null
  telephone: string | null
  email?: string | null
}

export type Ligne = { numero: string; filiere: Filiere; libelle: string; actif: boolean }

// ----------------------------------------------------------------------------
// Classification des tickets (08/11/2026)
// ----------------------------------------------------------------------------
// Référentiel hotline_classif_valeurs (migration 20261108_hotline_classification.sql),
// issu de l'analyse des 22 370 tickets thermie de l'ancien outil :
//   symptome (1 valeur), organe défaillant (1), actions (plusieurs), issue (1,
//   obligatoire pour passer un ticket thermique en Résolu / Clos — contrôlé
//   aussi par le trigger hotline_ticket_classif_controle).
export type AxeClassif = 'symptome' | 'organe' | 'action' | 'issue'
export type ValeurClassif = { axe: AxeClassif; code: string; libelle: string; aide: string | null; ordre: number; actif: boolean }
export type Classification = Record<AxeClassif, ValeurClassif[]>
export const CLASSIF_VIDE: Classification = { symptome: [], organe: [], action: [], issue: [] }
export const AXES_CLASSIF: Array<{ axe: AxeClassif; label: string }> = [
  { axe: 'symptome', label: 'Symptôme' },
  { axe: 'organe', label: 'Organe défaillant' },
  { axe: 'action', label: 'Actions menées' },
  { axe: 'issue', label: 'Issue' },
]

let classifCache: Promise<Classification> | null = null

export function chargerClassification(): Promise<Classification> {
  if (!classifCache) {
    classifCache = (async () => {
      const { data, error } = await supabase.from('hotline_classif_valeurs').select('*').order('ordre')
      if (error) throw error
      const res: Classification = { symptome: [], organe: [], action: [], issue: [] }
      ;((data || []) as ValeurClassif[]).forEach((v) => {
        if (res[v.axe]) res[v.axe].push(v)
      })
      return res
    })().catch((e) => {
      classifCache = null
      throw e
    })
  }
  return classifCache
}

export function libelleClassif(classif: Classification, axe: AxeClassif, code: string | null | undefined) {
  if (!code) return ''
  return classif[axe].find((v) => v.code === code)?.libelle || code
}

/** Issue obligatoire avant Résolu / Clos : tickets thermiques hors import. */
export function issueRequise(t: Pick<Ticket, 'filiere' | 'source'>) {
  return t.filiere === 'THERMIQUE' && t.source !== 'IMPORT'
}

// ----------------------------------------------------------------------------
// Formatage
// ----------------------------------------------------------------------------
export function telCle(value: string | null | undefined) {
  const digits = String(value || '').replace(/\D/g, '')
  return digits.length >= 9 ? digits.slice(-9) : ''
}

/**
 * (04/12/2026) N° de téléphone réduit à ses chiffres, au format national :
 * « +33 6 82… », « 0033… », « (06) 82… », « 06.82.99… », « 06/82… » → « 0682… ».
 * Un n° à 9 chiffres sans 0 initial (« 6 82 99 43 12 ») reçoit son 0.
 */
export function telChiffres(value: string | null | undefined) {
  let d = String(value || '').replace(/\D/g, '')
  if (d.startsWith('0033')) d = `0${d.slice(4)}`
  else if (d.startsWith('33') && d.length === 11) d = `0${d.slice(2)}`
  else if (d.length === 9 && !d.startsWith('0')) d = `0${d}`
  return d
}

/** (04/12/2026) Saisie qui ressemble à un n° de téléphone (chiffres et séparateurs, au moins 4 chiffres). */
export function estRechercheTelephone(q: string) {
  return /^[\d\s./\-+()]+$/.test(q.trim()) && q.replace(/\D/g, '').length >= 4
}

/** (04/12/2026) Un n° (complet ou partiel) contient-il la saisie, quels que soient les séparateurs ? */
export function telContient(valeur: string | null | undefined, saisie: string) {
  const v = telChiffres(valeur)
  if (!v) return false
  const brut = saisie.replace(/\D/g, '')
  if (!brut) return false
  // Saisie complète normalisée (+33…, 0033…) ou partielle telle quelle (« 82 99 43 »).
  return v.includes(telChiffres(saisie)) || v.includes(brut)
}

/**
 * (04/12/2026) Motif ILIKE (syntaxe PostgREST, * = joker) pour retrouver un n°
 * côté base quel que soit son format : « 06 82 99 » → « *6*8*2*9*9* » (le 0
 * national et l'indicatif sont retirés, la base peut porter +33). Le résultat
 * est ensuite affiné par telContient.
 */
export function motifTelephone(saisie: string) {
  let d = saisie.replace(/\D/g, '')
  if (d.startsWith('0033')) d = d.slice(4)
  else if (d.startsWith('33') && d.length === 11) d = d.slice(2)
  else if (d.startsWith('0')) d = d.slice(1)
  return d ? `*${d.split('').join('*')}*` : ''
}

export function fmtTel(value: string | null | undefined) {
  const cle = telCle(value)
  if (!cle) return String(value || '')
  return `0${cle}`.replace(/(\d{2})(?=\d)/g, '$1 ').trim()
}

export function fmtDateHeure(value: string | null | undefined) {
  if (!value) return '—'
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' })
}

export function fmtHeure(value: string | null | undefined) {
  if (!value) return ''
  const d = new Date(value)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

export function fmtDate(value: string | null | undefined) {
  if (!value) return '—'
  const d = new Date(value)
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString('fr-FR')
}

export function fmtDuree(debut: string | null | undefined, fin: string | null | undefined) {
  if (!debut || !fin) return '—'
  const ms = new Date(fin).getTime() - new Date(debut).getTime()
  if (!Number.isFinite(ms) || ms < 0) return '—'
  const min = Math.round(ms / 60000)
  if (min < 60) return `${min} min`
  const h = Math.floor(min / 60)
  if (h < 48) return `${h} h ${String(min % 60).padStart(2, '0')}`
  return `${Math.round(h / 24)} j`
}

export function fmtHeures(value: number | null | undefined) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return '—'
  const h = Number(value)
  if (h < 1) return `${Math.round(h * 60)} min`
  if (h < 48) return `${h.toFixed(1).replace('.', ',')} h`
  return `${(h / 24).toFixed(1).replace('.', ',')} j`
}

export function fmtEuro(value: number | null | undefined) {
  if (value === null || value === undefined) return '—'
  return Number(value).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 })
}

export function libelleFiliere(value: string | null | undefined) {
  return FILIERES.find((f) => f.value === value)?.label || String(value || '—')
}

/**
 * (04/12/2026) Libellés des niveaux d'escalade, par filière (choix d'Arnaud) :
 *  - Thermie : N1 Hotliner, N2 Itinérant, N3 Philippe V.
 *  - Soleil  : N1 Hotliner, N2 Technicien, N3 Gilarno
 * Sans filière (filtre « Toutes filières ») : les deux libellés réunis.
 * La valeur stockée reste le numéro (1 / 2 / 3).
 */
export const NIVEAUX_LIBELLES: Record<'THERMIQUE' | 'PV', Record<1 | 2 | 3, string>> = {
  THERMIQUE: { 1: 'Hotliner', 2: 'Itinérant', 3: 'Philippe V.' },
  PV: { 1: 'Hotliner', 2: 'Technicien', 3: 'Gilarno' },
}

export function libelleNiveau(niveau: number | null | undefined, filiere?: string | null) {
  const n = Math.min(3, Math.max(1, Number(niveau) || 1)) as 1 | 2 | 3
  if (filiere === 'THERMIQUE' || filiere === 'PV') return NIVEAUX_LIBELLES[filiere][n]
  const t = NIVEAUX_LIBELLES.THERMIQUE[n]
  const s = NIVEAUX_LIBELLES.PV[n]
  return t === s ? t : `${t} / ${s}`
}

export function libelleMotif(value: string | null | undefined) {
  return MOTIFS.find((m) => m.value === value)?.label || 'Non renseigné'
}

export function messageErreur(error: unknown) {
  const text = String((error as { message?: string })?.message || error || 'Erreur inconnue')
  if (/hotline_|does not exist|schema cache/i.test(text) && /relation|function|table|schema cache/i.test(text)) {
    return `${text} — la migration 20261102_hotline_technique.sql n’est peut-être pas encore appliquée.`
  }
  return text
}

export function normaliserNoeud(row: Record<string, unknown>): Noeud {
  const docs = Array.isArray(row.documents) ? (row.documents as DocumentLien[]) : []
  const choix = Array.isArray(row.choix) ? (row.choix as Choix[]) : []
  return {
    id: String(row.id),
    code: (row.code as string | null) ?? null,
    arbre_id: String(row.arbre_id),
    question: String(row.question || ''),
    aide: (row.aide as string | null) ?? null,
    documents: docs.map((d) => ({ titre: String(d?.titre || ''), type: d?.type || 'PDF', url: d?.url || '', ...(d?.chemin ? { chemin: String(d.chemin) } : {}) })),
    choix: choix.map((c) => ({
      libelle: String(c?.libelle || ''),
      suivant: c?.suivant ? String(c.suivant) : null,
      preconisation: c?.preconisation || '',
      escalade: Boolean(c?.escalade),
    })),
    ordre: Number(row.ordre || 0),
  }
}

// ----------------------------------------------------------------------------
// Accès base
// ----------------------------------------------------------------------------
export async function identifierAppelant(telephone: string): Promise<Appelant[]> {
  const { data, error } = await supabase.rpc('hotline_identifier_appelant', { p_telephone: telephone })
  if (error) throw error
  return (Array.isArray(data) ? data : []) as Appelant[]
}

export async function chargerContexte(params: {
  numeroTiers?: string | null
  telephone?: string | null
  chantier?: string | null
  numeroSerie?: string | null
  contactNom?: string | null
}): Promise<Contexte> {
  const { data, error } = await supabase.rpc('hotline_contexte', {
    p_numero_tiers: params.numeroTiers || null,
    p_telephone: params.telephone || null,
    p_chantier: params.chantier || null,
    p_numero_serie: params.numeroSerie || null,
    p_contact_nom: params.contactNom || null,
  })
  if (error) throw error
  const value = (data || {}) as Record<string, unknown>
  const liste = (k: string) => (Array.isArray(value[k]) ? (value[k] as TicketHistorique[]) : [])
  return {
    ticketsClient: liste('tickets_client'),
    ticketsContact: liste('tickets_contact'),
    ticketsChantier: liste('tickets_chantier'),
    documents: Array.isArray(value.documents) ? (value.documents as DocumentVente[]) : [],
  }
}

/** (02/11/2026) Expédition retrouvée par chantier / référence produit / n° de
 * série : commande initiale (CDC), date d'expédition (BL), factures et tous
 * les produits livrés avec ce BL. RPC hotline_livraisons. */
export type LigneLivree = {
  reference_article: string | null
  designation: string | null
  quantite: number | null
  series: string[] | null
  correspond: boolean
}

export type Livraison = {
  numero_bl: string
  date_bl: string | null
  numero_cdc: string | null
  date_cdc: string | null
  factures: string[] | null
  numero_tiers: string | null
  intitule: string | null
  chantier: string | null
  projet: string | null
  depot: string | null
  collaborateur: string | null
  lignes: LigneLivree[]
}

export async function chargerLivraisons(params: {
  numeroTiers?: string | null
  chantier?: string | null
  referenceArticle?: string | null
  numeroSerie?: string | null
}): Promise<Livraison[]> {
  const { data, error } = await supabase.rpc('hotline_livraisons', {
    p_numero_tiers: params.numeroTiers || null,
    p_chantier: params.chantier || null,
    p_reference_article: params.referenceArticle || null,
    p_numero_serie: params.numeroSerie || null,
  })
  if (error) throw error
  return (Array.isArray(data) ? data : []) as Livraison[]
}

/** (02/11/2026) Dossier de vente du client (même reconstitution que l'écran
 * Clients Convention CEE) : devis → commande → BL → facture, retrouvé par
 * référence chantier, n° de pièce ou produit. RPC hotline_dossiers. */
export type ProduitDossier = {
  reference_article: string | null
  designation: string | null
  quantite: number | null
  correspond: boolean
  statut?: string
}

export type PieceDossier = { piece: string; date: string | null; ht: number | null }

export type Dossier = {
  cle: string
  reference: string | null
  etape: 'Devis' | 'Commandé' | 'Livré' | 'Facturé'
  date_debut: string | null
  date_fin: string | null
  cdc: { piece: string | null; date: string | null; en_cours: boolean } | null
  devis: PieceDossier[]
  factures: PieceDossier[]
  bls: Array<{ piece: string; date: string | null; facture: boolean; factures: string[] | null; lignes: ProduitDossier[] | null }>
  reste_a_livrer: ProduitDossier[]
  devis_lignes: ProduitDossier[]
}

export async function chargerDossiers(numeroTiers: string, recherche?: string | null): Promise<{ total: number; dossiers: Dossier[] }> {
  const { data, error } = await supabase.rpc('hotline_dossiers', { p_numero_tiers: numeroTiers, p_recherche: recherche || null })
  if (error) throw error
  const v = (data || {}) as { total?: number; dossiers?: Dossier[] }
  return { total: Number(v.total || 0), dossiers: Array.isArray(v.dossiers) ? v.dossiers : [] }
}

/** Aide à la saisie du client : par code tiers (début) ou par nom (contient). */
export async function rechercherTiers(q: string): Promise<TiersTrouve[]> {
  if (q.trim().length < 2) return []
  const { data, error } = await supabase.rpc('hotline_rechercher_tiers', { p_q: q.trim() })
  if (error) throw error
  return (Array.isArray(data) ? data : []) as TiersTrouve[]
}

export async function chargerLignes(): Promise<Ligne[]> {
  const { data, error } = await supabase.from('hotline_lignes').select('*').order('filiere')
  if (error) throw error
  return (data || []) as Ligne[]
}

export async function chargerArbres(options?: { actifsSeulement?: boolean }): Promise<Arbre[]> {
  let query = supabase.from('hotline_arbres').select('*').order('filiere').order('motif').order('nom')
  if (options?.actifsSeulement) query = query.eq('actif', true)
  const { data, error } = await query
  if (error) throw error
  return (data || []) as Arbre[]
}

export async function chargerNoeuds(arbreId: string): Promise<Noeud[]> {
  const { data, error } = await supabase.from('hotline_noeuds').select('*').eq('arbre_id', arbreId).order('ordre')
  if (error) throw error
  return ((data || []) as Record<string, unknown>[]).map(normaliserNoeud)
}

export async function ajouterEtape(
  ticketId: string,
  type: TypeEtape,
  libelle: string,
  extra?: { noeud_id?: string | null; details?: Record<string, unknown> | null },
) {
  const { error } = await supabase.from('hotline_ticket_etapes').insert({
    ticket_id: ticketId,
    type,
    libelle,
    noeud_id: extra?.noeud_id ?? null,
    details: extra?.details ?? null,
  })
  if (error) throw error
}

export async function chargerEtapes(ticketId: string): Promise<Etape[]> {
  const { data, error } = await supabase.from('hotline_ticket_etapes').select('*').eq('ticket_id', ticketId).order('at')
  if (error) throw error
  return (data || []) as Etape[]
}

export async function majTicket(ticketId: string, patch: Partial<Ticket>) {
  const { error } = await supabase
    .from('hotline_tickets')
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq('id', ticketId)
  if (error) throw error
}

/** Actions de cycle de vie : met à jour le ticket ET journalise l'étape (les
 * horodatages first_action / escalade / résolution sont posés par le trigger
 * hotline_etape_horodater). */

// ----------------------------------------------------------------------------
// Collaborateurs hotline (12/11/2026) : fonction N1 / N2 / N3 portée par
// user_page_access.hotline_niveau, départements du N2 (hotline_departements).
// RPC hotline_collaborateurs(p_numero_tiers) : par_defaut = N2 du département
// du client.
// ----------------------------------------------------------------------------
export type Collaborateur = {
  email: string
  nom: string
  niveau: 1 | 2 | 3
  /** Environnement hotline : PV (Soleil), THERMIQUE, ou null (les deux). */
  filiere?: Filiere | null
  departements: string[]
  par_defaut: boolean
}

export type Collaborateurs = { departement: string | null; codePostal: string | null; liste: Collaborateur[] }

export const COLLABORATEURS_VIDE: Collaborateurs = { departement: null, codePostal: null, liste: [] }

export async function chargerCollaborateurs(numeroTiers?: string | null): Promise<Collaborateurs> {
  const { data, error } = await supabase.rpc('hotline_collaborateurs', { p_numero_tiers: numeroTiers || null })
  if (error) throw error
  const v = (data || {}) as { departement?: string | null; code_postal?: string | null; collaborateurs?: Collaborateur[] }
  return {
    departement: v.departement || null,
    codePostal: v.code_postal || null,
    liste: Array.isArray(v.collaborateurs) ? v.collaborateurs.map((c) => ({ ...c, niveau: Number(c.niveau) as 1 | 2 | 3, departements: c.departements || [] })) : [],
  }
}

export function nomCollaborateur(email: string | null | undefined, collab?: Collaborateurs | Collaborateur[] | null) {
  if (!email) return ''
  const liste = Array.isArray(collab) ? collab : collab?.liste || []
  return liste.find((c) => c.email.toLowerCase() === email.toLowerCase())?.nom || email.split('@')[0]
}

export type Destinataire = { email: string; nom: string } | null

/** Escalade au niveau supérieur, confiée au collaborateur choisi (obligatoire au N2). */
export async function escalader(
  ticket: Pick<Ticket, 'id' | 'niveau'> & { actions?: string[] | null; filiere?: string | null },
  motif: string,
  destinataire?: Destinataire,
) {
  const niveau = Math.min(3, (ticket.niveau || 1) + 1)
  // L'escalade est aussi une action de la classification (08/11/2026).
  const actions = Array.from(new Set([...(ticket.actions || []), 'ESCALADE']))
  await majTicket(ticket.id, { niveau, statut: 'ESCALADE', actions, ...(destinataire ? { assigne_a: destinataire.email } : {}) })
  await ajouterEtape(
    ticket.id,
    'ESCALADE',
    `Escalade ${libelleNiveau(niveau, ticket.filiere)}${destinataire ? ` → ${destinataire.nom}` : ''}${motif ? ` : ${motif}` : ''}`,
    { details: { niveau, destinataire: destinataire?.email || null } },
  )
  return niveau
}

/** (12/11/2026) Le N2 (ou N3) redescend le ticket d'un niveau. */
export async function redescendre(ticket: Pick<Ticket, 'id' | 'niveau'> & { filiere?: string | null }, motif: string, destinataire?: Destinataire) {
  const niveau = Math.max(1, (ticket.niveau || 1) - 1)
  await majTicket(ticket.id, { niveau, statut: 'EN_COURS', ...(destinataire ? { assigne_a: destinataire.email } : {}) })
  await ajouterEtape(
    ticket.id,
    'REDESCENTE',
    `Retour au ${libelleNiveau(niveau, ticket.filiere)}${destinataire ? ` → ${destinataire.nom}` : ''}${motif ? ` : ${motif}` : ''}`,
    { details: { niveau, destinataire: destinataire?.email || null } },
  )
  return niveau
}

/** Résolu = clos (12/11/2026). */
export async function resoudre(ticketId: string, preconisation: string) {
  await majTicket(ticketId, { statut: 'RESOLU', preconisation: preconisation || null, rappel_par: null })
  await ajouterEtape(ticketId, 'RESOLUTION', preconisation ? `Résolu : ${preconisation}` : 'Résolu')
}

export async function rouvrir(ticketId: string) {
  await majTicket(ticketId, { statut: 'EN_COURS' })
  await ajouterEtape(ticketId, 'REOUVERTURE', 'Ticket rouvert')
}

/** (12/11/2026) Rappel du client confié à un collaborateur N1 (null = rappel annulé). */
export async function demanderRappel(ticketId: string, destinataire: Destinataire, commentaire?: string) {
  await majTicket(ticketId, {
    rappel_par: destinataire?.email || null,
    rappel_demande_le: destinataire ? new Date().toISOString() : null,
  })
  await ajouterEtape(
    ticketId,
    'RAPPEL',
    destinataire ? `Client à rappeler par ${destinataire.nom}${commentaire ? ` : ${commentaire}` : ''}` : `Demande de rappel retirée${commentaire ? ` : ${commentaire}` : ''}`,
    { details: { rappel_par: destinataire?.email || null } },
  )
}

export async function rappelEffectue(ticketId: string, qui: string, commentaire?: string) {
  await majTicket(ticketId, { rappel_par: null })
  await ajouterEtape(ticketId, 'RAPPEL', `Client rappelé par ${qui}${commentaire ? ` : ${commentaire}` : ''}`, { details: { fait: true } })
}

/**
 * (27/11/2026) Valeurs de « rappel_par » qui concernent l'utilisateur : son
 * e-mail, plus « ADV » s'il fait partie des collaborateurs ADV paramétrés
 * (hotline_parametres.adv_destinataires).
 */
let advCache: Promise<string[]> | null = null
export async function mesValeursRappel(email: string | null | undefined): Promise<string[]> {
  if (!email) return []
  advCache ??= Promise.resolve(supabase.rpc('hotline_adv_destinataires')).then(({ data }) => ((data as string[] | null) || []).map((e) => e.toLowerCase()))
  const adv = await advCache.catch(() => [] as string[])
  return adv.includes(email.toLowerCase()) ? [email, 'ADV'] : [email]
}

/** (18/11/2026) Soleil : transfert du ticket à un collaborateur (assigné + alerte du bandeau violet). */
export async function transfererTicket(ticket: Pick<Ticket, 'id' | 'statut'>, destinataire: { email: string; nom: string }, motif?: string) {
  await majTicket(ticket.id, { assigne_a: destinataire.email, ...(ticket.statut === 'OUVERT' ? { statut: 'EN_COURS' as const } : {}) })
  await ajouterEtape(ticket.id, 'TRANSFERT', `Ticket transféré à ${destinataire.nom}${motif ? ` : ${motif}` : ''}`, {
    details: { destinataire: destinataire.email },
  })
}

/** (14/11/2026) Le client rappelle : la demande de rappel est relancée (horodatée, hotliner noté). */
export async function relancerRappel(ticket: Pick<Ticket, 'id' | 'rappel_par'>, qui: string, nomRappel?: string, commentaire?: string) {
  if (ticket.rappel_par) await majTicket(ticket.id, { rappel_demande_le: new Date().toISOString() })
  await ajouterEtape(
    ticket.id,
    'RAPPEL',
    `Le client a rappelé (pris par ${qui})${ticket.rappel_par ? ` · demande de rappel relancée${nomRappel ? ` à ${nomRappel}` : ''}` : ''}${commentaire ? ` : ${commentaire}` : ''}`,
    { details: { relance: true, rappel_par: ticket.rappel_par || null } },
  )
}

/** (14/11/2026) Modèles GE / UI connus commençant par la saisie (catalogue Hi-Parts + tickets). */
export type ModeleConnu = { modele: string; type: 'GE' | 'UI' | 'AUTRE'; source: string; n: number }
export async function chargerModelesConnus(q: string): Promise<ModeleConnu[]> {
  const { data, error } = await supabase.rpc('hotline_modeles_connus', { p_q: q, p_limite: 12 })
  if (error) throw error
  return ((data || []) as Array<Record<string, unknown>>).map((r) => ({ modele: String(r.modele), type: (r.type as ModeleConnu['type']) || 'AUTRE', source: String(r.source || ''), n: Number(r.n) || 0 }))
}

/** (14/11/2026) Tickets résolus proches, avec la solution apportée (colonne d'aide de la console). */
export type CasSimilaire = {
  id: string
  numero: string
  opened_at: string
  intitule_tiers: string | null
  chantier: string | null
  code_defaut: string | null
  modele: string | null
  description: string | null
  solution: string | null
  raisons: string[]
  score: number
}
export async function chargerCasSimilaires(p: {
  filiere: string
  code_defaut?: string
  modele_ge?: string
  modele_ui?: string
  onduleur?: string
  marque?: string
  equipement?: string
  exclure?: string | null
}): Promise<CasSimilaire[]> {
  const { data, error } = await supabase.rpc('hotline_cas_similaires', {
    p_filiere: p.filiere,
    p_code_defaut: p.code_defaut || null,
    p_modele_ge: p.modele_ge || null,
    p_modele_ui: p.modele_ui || null,
    p_onduleur: p.onduleur || null,
    p_marque: p.marque || null,
    p_equipement: p.equipement || null,
    p_exclure: p.exclure || null,
    p_limite: 6,
  })
  if (error) throw error
  return (data || []) as CasSimilaire[]
}

/** (12/11/2026) Motif de l'appel repris en tête des commentaires. */
export async function noteRapide(ticketId: string, texte: string, modification = false) {
  if (!texte.trim()) return
  await ajouterEtape(ticketId, 'NOTE_RAPIDE', texte.trim(), { details: modification ? { modification: true } : null })
}

// (14/11/2026, retours Soleil de Jean LABARRÈRE) Identifiant demandé selon le
// matériel : SOLIS, Hoymiles, Solar Edge → ID centrale (supervision) au lieu
// du n° de série onduleur ; batterie Soluna → n° de série du dongle.
export function idCentraleOnduleur(t: { onduleur_modele?: string | null; pv_marque?: string | null; pv_equipement?: string | null }) {
  return /SOLIS|HOYMILES|SOLAR\s*-?\s*EDGE/i.test(t.onduleur_modele || '') || t.pv_marque === 'SOLIS' || t.pv_marque === 'HOYMILES' || t.pv_equipement === 'SOLAR_EDGE'
}
export function libelleSerieOnduleur(t: { onduleur_modele?: string | null; pv_marque?: string | null; pv_equipement?: string | null }) {
  return idCentraleOnduleur(t) ? 'ID centrale' : 'N° de série onduleur'
}
export function libelleSerieBatterie(t: { batterie_modele?: string | null }) {
  return /SOLUNA/i.test(t.batterie_modele || '') ? 'N° de série dongle' : 'N° de série batterie'
}
/** Libellé court pour les fiches : « ID centrale X » / « dongle X » / « n° X ». */
export function serieOnduleurCourt(t: { onduleur_modele?: string | null; onduleur_serie?: string | null; pv_marque?: string | null; pv_equipement?: string | null }) {
  return t.onduleur_serie ? `${idCentraleOnduleur(t) ? 'ID centrale' : 'n°'} ${t.onduleur_serie}` : ''
}
export function serieBatterieCourt(t: { batterie_modele?: string | null; batterie_serie?: string | null }) {
  return t.batterie_serie ? `${/SOLUNA/i.test(t.batterie_modele || '') ? 'dongle n°' : 'n°'} ${t.batterie_serie}` : ''
}

/** Comptes autorisés à l'import CSV de l'ancien outil (contrôle aussi en base : hotline_importer_historique). */
export const COMPTES_IMPORT_HISTORIQUE = ['valancha@gmail.com', 'a.valanchauskas@cegeclim-energies.com', 'p.verges@cegeclim-energies.com']

// ----------------------------------------------------------------------------
// Retours d'ergonomie V1 (13/11/2026)
// ----------------------------------------------------------------------------

/** Le client doit revenir vers nous (relevé, photo, rappel…) : ligne orange. */
export async function mettreEnAttenteClient(ticketId: string, precision?: string) {
  await majTicket(ticketId, { statut: 'ATTENTE_CLIENT' })
  await ajouterEtape(ticketId, 'COMMENTAIRE', `En attente du client${precision ? ` : ${precision}` : ''}`, { details: { attente_client: true } })
}

/**
 * (04/12/2026) Statut « Pour traitement » posé (ou retiré) à la main depuis la
 * console : le ticket reste non résolu mais part en fin de liste.
 * Nécessite la migration 20261204a_hotline_statut_pour_traitement.sql.
 */
export async function basculerPourTraitement(ticketId: string, activer: boolean) {
  try {
    await majTicket(ticketId, { statut: activer ? 'POUR_TRAITEMENT' : 'EN_COURS' })
  } catch (e) {
    if (/statut_check|check constraint/i.test(messageErreur(e))) {
      throw new Error('Le statut « Pour traitement » n’est pas encore activé en base (migration 20261204a à appliquer).')
    }
    throw e
  }
  await ajouterEtape(ticketId, 'COMMENTAIRE', activer ? '🗂 Ticket passé « Pour traitement »' : 'Ticket repris : « Pour traitement » levé, retour En cours')
}

/** Journalisation rapide : appel tombé sur la messagerie (hotliner et heure enregistrés). */
export async function messagerieTelephonique(ticket: Pick<Ticket, 'id' | 'statut'> & { rappel_par?: string | null }) {
  await ajouterEtape(ticket.id, 'COMMENTAIRE', '📞 Messagerie téléphonique : message laissé au client', { details: { messagerie: true } })
  // (20/11/2026) Le rappel demandé est fait (message laissé) : la demande de rappel est levée.
  // Le compteur « le client rappelle » repart à zéro (le client vient d'être rappelé).
  const patch: Partial<Ticket> = { nb_rappels_client: 0 }
  if (ticket.statut !== 'RESOLU' && ticket.statut !== 'ESCALADE') patch.statut = 'ATTENTE_CLIENT'
  if (ticket.rappel_par) patch.rappel_par = null
  if (ticket.statut !== 'RESOLU') await majTicket(ticket.id, patch)
}

/** Présence : le ticket est ouvert dans la console de `email` (null = libéré). Sans toucher updated_at. */
export async function signalerConsultation(ticketId: string, email: string | null) {
  await supabase
    .from('hotline_tickets')
    .update({ consulte_par: email, consulte_le: email ? new Date().toISOString() : null })
    .eq('id', ticketId)
}

/** Ticket ouvert par un autre hotliner il y a moins de 3 minutes. */
export function consulteParUnAutre(t: Pick<Ticket, 'consulte_par' | 'consulte_le'>, email: string | null | undefined) {
  if (!t.consulte_par || !t.consulte_le) return false
  if (email && t.consulte_par.toLowerCase() === email.toLowerCase()) return false
  return Date.now() - new Date(t.consulte_le).getTime() < 3 * 60 * 1000
}

const CHAMPS_DUPLIQUES = [
  'filiere', 'motif', 'gamme', 'telephone_appelant', 'ligne_appelee', 'numero_tiers', 'intitule_tiers', 'contact_nom', 'contact_email',
  'chantier', 'numero_serie', 'reference_article', 'modele_ge', 'serie_ge', 'nature', 'code_defaut', 'date_mes', 'description', 'arbre_id',
  'pv_marque', 'pv_equipement', 'onduleur_modele', 'onduleur_serie', 'batterie_modele', 'batterie_serie', 'severite', 'est_test',
] as const

/** Nouveau ticket reprenant les caractéristiques d'un ticket clos (le ticket clos reste verrouillé). */
export async function dupliquerTicket(source: Ticket, email: string | null): Promise<Ticket> {
  const copie: Record<string, unknown> = {}
  for (const c of CHAMPS_DUPLIQUES) copie[c] = (source as Record<string, unknown>)[c] ?? null
  if (copie.est_test === null) copie.est_test = false
  const { data, error } = await supabase
    .from('hotline_tickets')
    .insert({ ...copie, source: 'MANUEL', statut: 'EN_COURS', niveau: 1, assigne_a: email })
    .select('*')
    .single()
  if (error) throw error
  const t = data as Ticket
  await ajouterEtape(t.id, 'OUVERTURE', `Ticket ${t.numero} ouvert · Repris du ticket clos ${source.numero}`, { details: { repris_de: source.id, repris_de_numero: source.numero } })
  await noteRapide(t.id, `Repris du ticket clos ${source.numero}${source.description ? `\n${source.description}` : ''}`)
  return t
}

/** Paramètres hotline (console d'administration). */
export type ParametresHotline = {
  cloture_auto_jours: number | null
  export_auto_jours: number | null
  diagnostic_guide_actif: boolean
  classification_detaillee_active: boolean
}
export const PARAMETRES_DEFAUT: ParametresHotline = {
  cloture_auto_jours: null,
  export_auto_jours: null,
  diagnostic_guide_actif: false,
  classification_detaillee_active: false,
}

export async function chargerParametres(): Promise<ParametresHotline> {
  const { data, error } = await supabase.from('hotline_parametres').select('cle, valeur')
  if (error) throw error
  const p: Record<string, unknown> = { ...PARAMETRES_DEFAUT }
  for (const r of (data || []) as Array<{ cle: string; valeur: unknown }>) p[r.cle] = r.valeur
  return p as ParametresHotline
}

export async function majParametre<K extends keyof ParametresHotline>(cle: K, valeur: ParametresHotline[K]) {
  const { error } = await supabase.from('hotline_parametres').update({ valeur, updated_at: new Date().toISOString() }).eq('cle', cle)
  if (error) throw error
}

export async function supprimerTicketsTest(): Promise<number> {
  const { data, error } = await supabase.rpc('hotline_supprimer_tickets_test')
  if (error) throw error
  return Number(data) || 0
}

/** Commentaire visible de l'appelant (fiche PDF) ou purement interne. */
export function estInterne(e: Pick<Etape, 'type'>) {
  return e.type === 'COMMENTAIRE_INTERNE'
}

// ----------------------------------------------------------------------------
// Modèles possibles d'après le début d'un n° de série (12/11/2026)
// ----------------------------------------------------------------------------
export type ModeleSerie = { type: 'GE' | 'UI'; modele: string; n: number; dernier: string | null; exemples: string[] | null }

export async function chargerModelesParSerie(prefixe: string): Promise<ModeleSerie[]> {
  if (prefixe.replace(/\s/g, '').length < 3) return []
  const { data, error } = await supabase.rpc('hotline_modeles_par_serie', { p_prefixe: prefixe })
  if (error) throw error
  return (Array.isArray(data) ? data : []) as ModeleSerie[]
}

// ----------------------------------------------------------------------------
// Envoi d'un document à l'appelant (02/11/2026)
// ----------------------------------------------------------------------------
// Un lien mailto: ne peut pas porter de pièce jointe. On génère donc un
// brouillon d'e-mail .eml (en-tête « X-Unsent: 1 ») : Outlook l'ouvre comme un
// NOUVEAU message, destinataire, objet, texte et pièce jointe déjà remplis, il
// ne reste qu'à cliquer sur Envoyer.
// Le document est téléchargé depuis son lien ; si le site qui l'héberge
// l'interdit (CORS) ou si le lien est vide, le message part avec le lien dans
// le texte à la place de la pièce jointe.
// Pour qu'Outlook s'ouvre directement : associer les fichiers .eml à Outlook
// (Mac : clic droit sur un .eml › Lire les informations › Ouvrir avec ›
// Microsoft Outlook › Tout modifier ; Windows : Ouvrir avec › Outlook ›
// Toujours).

const MIME_PAR_EXTENSION: Record<string, string> = {
  pdf: 'application/pdf',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  zip: 'application/zip',
  bin: 'application/octet-stream',
  hex: 'application/octet-stream',
  mp4: 'video/mp4',
}

const EXTENSION_PAR_MIME: Record<string, string> = Object.fromEntries(
  Object.entries(MIME_PAR_EXTENSION).map(([ext, mime]) => [mime, ext]),
)

function base64Utf8(text: string) {
  const bytes = new TextEncoder().encode(text)
  let bin = ''
  bytes.forEach((b) => (bin += String.fromCharCode(b)))
  return btoa(bin)
}

function base64Blob(buffer: ArrayBuffer) {
  const bytes = new Uint8Array(buffer)
  let bin = ''
  const pas = 0x8000
  for (let i = 0; i < bytes.length; i += pas) bin += String.fromCharCode(...bytes.subarray(i, i + pas))
  return btoa(bin)
}

/** Lignes de 76 caractères (RFC 2045). */
function plier(base64: string) {
  return base64.replace(/.{1,76}/g, '$&\r\n').trimEnd()
}

function enTeteUtf8(text: string) {
  return /^[\x20-\x7e]*$/.test(text) ? text : `=?UTF-8?B?${base64Utf8(text)}?=`
}

function nomFichier(doc: DocumentLien, mime: string) {
  const depuisUrl = (() => {
    try {
      const chemin = decodeURIComponent(new URL(String(doc.url)).pathname)
      return chemin.split('/').pop() || ''
    } catch {
      return ''
    }
  })()
  const extUrl = /\.([a-z0-9]{2,5})$/i.exec(depuisUrl)?.[1]?.toLowerCase()
  const ext = extUrl || EXTENSION_PAR_MIME[mime] || (doc.type || 'pdf').toLowerCase()
  const base = (doc.titre || 'document').replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'document'
  return base.toLowerCase().endsWith(`.${ext}`) ? base : `${base}.${ext}`
}

async function telechargerDocument(doc: DocumentLien) {
  if (!doc.url || !/^https?:\/\//i.test(doc.url)) return null
  try {
    const res = await fetch(doc.url, { mode: 'cors', credentials: 'omit' })
    if (!res.ok) return null
    const blob = await res.blob()
    if (blob.size > 20 * 1024 * 1024) return null // au-delà, le lien est plus raisonnable
    const mime = (blob.type || '').split(';')[0] || 'application/octet-stream'
    return { mime, contenu: base64Blob(await blob.arrayBuffer()) }
  } catch {
    return null
  }
}

/** Crée et télécharge le brouillon .eml. Renvoie si le document a pu être joint. */
export async function creerBrouillonEmail(params: {
  doc: DocumentLien
  destinataire?: string | null
  contactNom?: string | null
  ticketNumero?: string | null
  /** Objet et texte saisis dans la fenêtre d'envoi (sinon textes par défaut). */
  objet?: string | null
  texte?: string | null
}): Promise<{ joint: boolean; fichier: string }> {
  const { doc } = params
  const piece = await telechargerDocument(doc)
  const objet = params.objet || `${params.ticketNumero ? `[${params.ticketNumero}] ` : ''}${doc.titre}`
  const bonjour = params.contactNom ? `Bonjour ${params.contactNom},` : 'Bonjour,'
  const corpsBase =
    params.texte ||
    `${bonjour}\n\nComme convenu au téléphone, vous trouverez ci-joint le document « ${doc.titre} ».\n\nBien cordialement,\nLe support technique CEGECLIM`
  const corps = piece || !doc.url ? corpsBase : `${corpsBase}\n\nLien vers le document « ${doc.titre} » :\n${doc.url}`

  const frontiere = `----=_Hotline_${Date.now().toString(36)}`
  const lignes = [
    'X-Unsent: 1',
    `To: ${params.destinataire || ''}`,
    `Subject: ${enTeteUtf8(objet)}`,
    'MIME-Version: 1.0',
  ]
  if (piece) {
    const fichier = nomFichier(doc, piece.mime)
    lignes.push(
      `Content-Type: multipart/mixed; boundary="${frontiere}"`,
      '',
      `--${frontiere}`,
      'Content-Type: text/plain; charset=UTF-8',
      'Content-Transfer-Encoding: base64',
      '',
      plier(base64Utf8(corps)),
      '',
      `--${frontiere}`,
      `Content-Type: ${piece.mime}; name="${enTeteUtf8(fichier)}"`,
      'Content-Transfer-Encoding: base64',
      `Content-Disposition: attachment; filename="${enTeteUtf8(fichier)}"; filename*=UTF-8''${encodeURIComponent(fichier)}`,
      '',
      plier(piece.contenu),
      '',
      `--${frontiere}--`,
      '',
    )
  } else {
    lignes.push('Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', plier(base64Utf8(corps)), '')
  }

  const fichierEml = `${(objet || 'document').replace(/[\\/:*?"<>|]+/g, ' ').trim()}.eml`
  const url = URL.createObjectURL(new Blob([lignes.join('\r\n')], { type: 'message/rfc822' }))
  const a = document.createElement('a')
  a.href = url
  a.download = fichierEml
  document.body.appendChild(a)
  a.click()
  a.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
  return { joint: Boolean(piece), fichier: fichierEml }
}

// ----------------------------------------------------------------------------
// Envoi par la messagerie du poste (02/11/2026, demande d'Arnaud : pas d'envoi
// par un service tiers, le mail part du client de messagerie de l'utilisateur)
// ----------------------------------------------------------------------------
// Un navigateur ne peut pas déposer une pièce jointe dans la messagerie locale.
// - Windows : brouillon .eml (X-Unsent) → Outlook l'ouvre en NOUVEAU message,
//   document déjà joint.
// - Mac / autres : Outlook pour Mac et Apple Mail ouvrent un .eml en lecture
//   seule. On ouvre donc un nouveau message via mailto: (destinataire, objet,
//   texte) et on télécharge le document à côté, à glisser dans le message.

export function posteWindows() {
  return typeof navigator !== 'undefined' && /windows/i.test(navigator.userAgent)
}

/** Télécharge le document sur le poste. Renvoie le nom du fichier, ou null si
 * le document n'est pas récupérable depuis le navigateur. */
export async function telechargerPieceJointe(doc: DocumentLien): Promise<string | null> {
  const piece = await telechargerDocument(doc)
  if (!piece) return null
  const fichier = nomFichier(doc, piece.mime)
  const octets = Uint8Array.from(atob(piece.contenu), (c) => c.charCodeAt(0))
  const url = URL.createObjectURL(new Blob([octets], { type: piece.mime }))
  const a = document.createElement('a')
  a.href = url
  a.download = fichier
  document.body.appendChild(a)
  a.click()
  a.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
  return fichier
}

/** Ouvre un nouveau message dans la messagerie par défaut du poste. */
export function ouvrirMessagerie(params: { to: string; subject: string; body: string }) {
  const enc = (v: string) => encodeURIComponent(v).replace(/%0A/g, '%0D%0A')
  window.location.href = `mailto:${encodeURIComponent(params.to.trim()).replace(/%40/g, '@')}?subject=${enc(params.subject)}&body=${enc(params.body)}`
}

export function messageEnvoiDocument(doc: DocumentLien, contactNom?: string | null) {
  const bonjour = contactNom ? `Bonjour ${contactNom},` : 'Bonjour,'
  return `${bonjour}\n\nComme convenu au téléphone, vous trouverez ci-joint le document « ${doc.titre} ».\n\nBien cordialement,\nLe support technique CEGECLIM`
}

// ----------------------------------------------------------------------------
// Pièces jointes des tickets (03/11/2026) — bucket privé « hotline-pieces »,
// table hotline_ticket_pieces (migration 20261103_hotline_pieces_jointes.sql)
// ----------------------------------------------------------------------------
export const BUCKET_PIECES = 'hotline-pieces'
export const TAILLE_MAX_PIECE = 25 * 1024 * 1024

export type OriginePiece = 'PC' | 'MAIL' | 'PRESSE_PAPIER'

export type PieceJointe = {
  id: string
  ticket_id: string
  chemin: string
  nom: string
  type_mime: string | null
  taille: number | null
  origine: OriginePiece
  mail_objet: string | null
  mail_de: string | null
  mail_date: string | null
  ajoute_par: string
  ajoute_le: string
}

export function estMail(nom: string, mime?: string | null) {
  return /\.(eml|msg)$/i.test(nom) || mime === 'message/rfc822' || mime === 'application/vnd.ms-outlook'
}

export function estImage(nom: string, mime?: string | null) {
  return (mime || '').startsWith('image/') || /\.(png|jpe?g|gif|webp|heic|bmp)$/i.test(nom)
}

export function fmtTaille(octets: number | null | undefined) {
  if (!octets) return ''
  if (octets < 1024) return `${octets} o`
  if (octets < 1024 * 1024) return `${Math.round(octets / 1024)} Ko`
  return `${(octets / 1024 / 1024).toFixed(1).replace('.', ',')} Mo`
}

/** Décode les mots encodés des en-têtes de mail (=?UTF-8?B?...?= / ?Q?). */
function decoderEnTete(valeur: string) {
  return valeur.replace(/\?=\s+=\?/g, '?==?').replace(/=\?([^?]+)\?([BbQq])\?([^?]*)\?=/g, (_m, charset: string, enc: string, texte: string) => {
    try {
      let octets: Uint8Array
      if (enc.toUpperCase() === 'B') {
        octets = Uint8Array.from(atob(texte), (c) => c.charCodeAt(0))
      } else {
        const q = texte.replace(/_/g, ' ').replace(/=([0-9A-Fa-f]{2})/g, (_x: string, h: string) => String.fromCharCode(parseInt(h, 16)))
        octets = Uint8Array.from(q, (c) => c.charCodeAt(0))
      }
      return new TextDecoder(charset.toLowerCase() === 'utf8' ? 'utf-8' : charset).decode(octets)
    } catch {
      return texte
    }
  })
}

/** Objet, expéditeur et date d'un mail .eml (en-têtes RFC 822). Les .msg
 * (format binaire Outlook Windows) gardent leur nom de fichier, qu'Outlook
 * forme à partir de l'objet du mail. */
export async function lireEnTetesMail(fichier: File): Promise<{ objet: string | null; de: string | null; date: string | null }> {
  if (!/\.eml$/i.test(fichier.name) && fichier.type !== 'message/rfc822') {
    return { objet: fichier.name.replace(/\.(msg|eml)$/i, '') || null, de: null, date: null }
  }
  const texte = await fichier.slice(0, 96 * 1024).text()
  const entete = texte.split(/\r?\n\r?\n/)[0].replace(/\r?\n[ \t]+/g, ' ')
  const champ = (nom: string) => {
    const m = new RegExp(`^${nom}:\\s*(.*)$`, 'im').exec(entete)
    return m ? decoderEnTete(m[1].trim()) : null
  }
  const brut = champ('Date')
  const date = brut && !Number.isNaN(new Date(brut).getTime()) ? new Date(brut).toISOString() : null
  return { objet: champ('Subject'), de: champ('From'), date }
}

export async function chargerPieces(ticketId: string): Promise<PieceJointe[]> {
  const { data, error } = await supabase.from('hotline_ticket_pieces').select('*').eq('ticket_id', ticketId).order('ajoute_le')
  if (error) throw error
  return (data || []) as PieceJointe[]
}

export async function ajouterPiece(ticketId: string, fichier: File, origine: OriginePiece): Promise<PieceJointe> {
  if (fichier.size > TAILLE_MAX_PIECE) throw new Error(`« ${fichier.name} » dépasse 25 Mo.`)
  const mail = estMail(fichier.name, fichier.type)
  const entetes = mail ? await lireEnTetesMail(fichier) : { objet: null, de: null, date: null }
  const nomPropre = (fichier.name || 'fichier').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9._-]+/g, '_').slice(-120)
  const chemin = `${ticketId}/${Date.now()}-${Math.random().toString(36).slice(2, 7)}-${nomPropre}`
  const { error: errUpload } = await supabase.storage.from(BUCKET_PIECES).upload(chemin, fichier, {
    contentType: fichier.type || (mail ? 'message/rfc822' : 'application/octet-stream'),
    upsert: false,
  })
  if (errUpload) throw errUpload
  const { data, error } = await supabase
    .from('hotline_ticket_pieces')
    .insert({
      ticket_id: ticketId,
      chemin,
      nom: fichier.name || 'fichier',
      type_mime: fichier.type || null,
      taille: fichier.size,
      origine: mail ? 'MAIL' : origine,
      mail_objet: entetes.objet,
      mail_de: entetes.de,
      mail_date: entetes.date,
    })
    .select('*')
    .single()
  if (error) {
    await supabase.storage.from(BUCKET_PIECES).remove([chemin])
    throw error
  }
  const piece = data as PieceJointe
  const libelle = mail
    ? `Mail joint : ${entetes.objet || fichier.name}${entetes.de ? ` (de ${entetes.de})` : ''}`
    : origine === 'PRESSE_PAPIER'
      ? `Capture collée : ${fichier.name}`
      : `Fichier joint : ${fichier.name}`
  await ajouterEtape(ticketId, 'PIECE_JOINTE', libelle, { details: { piece_id: piece.id, nom: piece.nom, taille: piece.taille } })
  return piece
}

export async function supprimerPiece(piece: PieceJointe) {
  const { error } = await supabase.from('hotline_ticket_pieces').delete().eq('id', piece.id)
  if (error) throw error
  await supabase.storage.from(BUCKET_PIECES).remove([piece.chemin])
  await ajouterEtape(piece.ticket_id, 'PIECE_JOINTE', `Pièce jointe retirée : ${piece.mail_objet || piece.nom}`)
}

export async function liensPieces(chemins: string[], telechargement = false): Promise<Record<string, string>> {
  if (!chemins.length) return {}
  const { data, error } = await supabase.storage.from(BUCKET_PIECES).createSignedUrls(chemins, 3600, telechargement ? { download: true } : undefined)
  if (error) throw error
  const res: Record<string, string> = {}
  ;(data || []).forEach((d) => {
    if (d.path && d.signedUrl) res[d.path] = d.signedUrl
  })
  return res
}


// ----------------------------------------------------------------------------
// Vues éclatées interactives et demandes de pièces (04/11/2026)
// Migration 20261104_hotline_gamme_vues_eclatees.sql. Un document de parcours
// de type VUE_ECLATEE (url « vue:<référence> ») ouvre la vue de la référence.
// ----------------------------------------------------------------------------
export type PieceVue = {
  id: string
  repere: string
  libelle: string
  reference_piece: string | null
  label_x: number
  label_y: number
  cible_x: number
  cible_y: number
  prix_ht: number | null
  stock_fms: number | null
  stock_agence: number | null
  delai_reappro: string | null
  ordre: number
}

export type VueEclatee = {
  id: string
  reference_article: string
  titre: string
  image_url: string
  largeur: number
  hauteur: number
  simulation: boolean
  pieces: PieceVue[]
}

export type DemandePiece = {
  id: string
  ticket_id: string | null
  reference_article: string | null
  repere: string | null
  libelle: string
  reference_piece: string | null
  quantite: number
  numero_tiers: string | null
  intitule_tiers: string | null
  chantier: string | null
  destinataire: string | null
  commentaire: string | null
  statut: 'DEMANDEE' | 'EXPEDIEE' | 'ANNULEE'
  simulation: boolean
  demande_par: string
  demande_le: string
}

/** Référence article visée par un document « vue éclatée », sinon null. */
export function referenceVue(doc: DocumentLien | null | undefined): string | null {
  if (!doc) return null
  const url = String(doc.url || '')
  if (/^vue:/i.test(url)) return url.slice(4).trim().toUpperCase() || null
  if (String(doc.type || '').toUpperCase() === 'VUE_ECLATEE') return (url || doc.titre.replace(/^vue éclatée\s*/i, '')).trim().toUpperCase() || null
  return null
}

/** Références article ayant une vue éclatée (en majuscules). */
export async function chargerReferencesVues(): Promise<string[]> {
  const { data, error } = await supabase.from('hotline_vues_eclatees').select('reference_article')
  if (error) throw error
  return ((data || []) as Array<{ reference_article: string }>).map((r) => r.reference_article.toUpperCase())
}

export async function chargerVue(reference: string): Promise<VueEclatee | null> {
  const { data, error } = await supabase
    .from('hotline_vues_eclatees')
    .select('*, pieces:hotline_vue_pieces(*)')
    .ilike('reference_article', reference.trim())
    .maybeSingle()
  if (error) throw error
  if (!data) return null
  const v = data as VueEclatee
  const num = (x: unknown) => (x === null || x === undefined ? null : Number(x))
  return {
    ...v,
    pieces: (v.pieces || [])
      .map((p) => ({ ...p, label_x: Number(p.label_x), label_y: Number(p.label_y), cible_x: Number(p.cible_x), cible_y: Number(p.cible_y), prix_ht: num(p.prix_ht) }))
      .sort((a, b) => a.ordre - b.ordre),
  }
}

export async function demanderPiece(d: {
  ticketId: string
  vue: VueEclatee
  piece: PieceVue
  quantite: number
  numeroTiers?: string | null
  intituleTiers?: string | null
  chantier?: string | null
  destinataire?: string | null
  commentaire?: string | null
}): Promise<DemandePiece> {
  const { data, error } = await supabase
    .from('hotline_demandes_pieces')
    .insert({
      ticket_id: d.ticketId,
      reference_article: d.vue.reference_article,
      repere: d.piece.repere,
      libelle: d.piece.libelle,
      reference_piece: d.piece.reference_piece,
      quantite: d.quantite,
      numero_tiers: d.numeroTiers || null,
      intitule_tiers: d.intituleTiers || null,
      chantier: d.chantier || null,
      destinataire: d.destinataire || null,
      commentaire: d.commentaire || null,
      simulation: d.vue.simulation,
    })
    .select('*')
    .single()
  if (error) throw error
  const demande = data as DemandePiece
  await ajouterEtape(
    d.ticketId,
    'DEMANDE_PIECE',
    `Envoi demandé au SAV : ${d.quantite} × ${d.piece.libelle} (repère ${d.piece.repere}${d.piece.reference_piece ? `, ${d.piece.reference_piece}` : ''}) pour ${d.intituleTiers || 'le client'}${d.chantier ? ` — chantier ${d.chantier}` : ''}${d.vue.simulation ? ' [simulation]' : ''}`,
    { details: { demande_id: demande.id, reference_article: d.vue.reference_article } },
  )
  return demande
}

export async function chargerDemandesPieces(ticketId?: string): Promise<DemandePiece[]> {
  let q = supabase.from('hotline_demandes_pieces').select('*').order('demande_le', { ascending: false }).limit(200)
  if (ticketId) q = q.eq('ticket_id', ticketId)
  const { data, error } = await q
  if (error) throw error
  return (data || []) as DemandePiece[]
}

export async function majDemandePiece(demande: DemandePiece, statut: DemandePiece['statut']) {
  const { error } = await supabase.from('hotline_demandes_pieces').update({ statut }).eq('id', demande.id)
  if (error) throw error
  if (demande.ticket_id) {
    await ajouterEtape(
      demande.ticket_id,
      'DEMANDE_PIECE',
      `${statut === 'EXPEDIEE' ? 'Pièce expédiée par le SAV' : statut === 'ANNULEE' ? 'Demande de pièce annulée' : 'Demande de pièce remise en attente'} : ${demande.quantite} × ${demande.libelle}${demande.simulation ? ' [simulation]' : ''}`,
      { details: { demande_id: demande.id } },
    )
  }
}

// ============================================================================
// Environnement « Soleil » (13/11/2026, demande d'Arnaud)
// ----------------------------------------------------------------------------
// NIV 1 = motif (mise en service / problème en exploitation),
// NIV 2 = marque de l'onduleur → notices CEGECLIM de la marque (en tête),
// NIV 3 = équipement selon la marque → fiches techniques + notices fabricant
// (séparées visuellement). Documents : table hotline_docs_soleil, fichiers dans
// le bucket public « hotline-documents ». Migration 20261113a_hotline_soleil.sql.
// ============================================================================
export type MarqueSoleil = 'HOYMILES' | 'SOLIS' | 'AUTRE'

export const MARQUES_SOLEIL: Array<{
  value: MarqueSoleil
  label: string
  couleur: string
  fond: string
  /** Notices CEGECLIM attendues en NIV 2 (aide à la saisie). */
  notices?: string
  equipements: Array<{ value: string; label: string }>
}> = [
  {
    value: 'HOYMILES',
    label: 'Hoymiles',
    couleur: '#1E3A6E',
    fond: '#E9EEF7',
    equipements: [
      { value: 'MICRO_ONDULEUR', label: 'Micro-onduleur' },
      { value: 'ONDULEUR', label: 'Onduleur' },
      { value: 'BATTERIE', label: 'Batterie' },
      { value: 'MONITORING', label: 'Monitoring & Autre' },
    ],
  },
  {
    value: 'SOLIS',
    label: 'Solis',
    couleur: '#B4561F',
    fond: '#FBEEE6',
    equipements: [
      { value: 'ONDULEUR', label: 'Onduleur' },
      { value: 'BATTERIE', label: 'Batterie' },
      { value: 'MONITORING', label: 'Monitoring / Autre' },
    ],
  },
  {
    value: 'AUTRE',
    label: 'Autre',
    couleur: '#6B4F9E',
    fond: '#F2EEF9',
    notices: 'Notices Huawei + Wallbox + Solar Edge',
    equipements: [
      { value: 'SOLAR_EDGE', label: 'Solar Edge' },
      { value: 'HUAWEI', label: 'Huawei' },
      { value: 'VE', label: 'V.E' },
      { value: 'AUTRE', label: 'Autre' },
    ],
  },
]

export function marqueSoleil(value: string | null | undefined) {
  return MARQUES_SOLEIL.find((m) => m.value === value) || null
}

export function libelleEquipementSoleil(marque: string | null | undefined, equipement: string | null | undefined) {
  return marqueSoleil(marque)?.equipements.find((e) => e.value === equipement)?.label || equipement || ''
}

export type Severite = 'NON_BLOQUANT' | 'BLOQUANT' | 'CRITIQUE'

export const SEVERITES: Array<{ value: Severite; label: string; tone: string; bg: string }> = [
  { value: 'NON_BLOQUANT', label: 'Non bloquant', tone: '#2F6B3A', bg: '#E5F2E7' },
  { value: 'BLOQUANT', label: 'Bloquant', tone: '#8A5A11', bg: '#FDF2DD' },
  { value: 'CRITIQUE', label: 'Critique', tone: '#A32C2C', bg: '#FCE9E6' },
]

export function styleSeverite(value: string | null | undefined) {
  return SEVERITES.find((s) => s.value === value) || null
}

export type ActionReprise = 'RAPPELER' | 'MAIL' | 'AUTRE'

export const ACTIONS_REPRISE: Array<{ value: ActionReprise; label: string }> = [
  { value: 'RAPPELER', label: 'Rappeler le client' },
  { value: 'MAIL', label: 'Envoyer un mail' },
  { value: 'AUTRE', label: 'Autre (à préciser)' },
]

export type CategorieDocSoleil = 'NOTICE_CEGECLIM' | 'FICHE_TECHNIQUE' | 'NOTICE_FABRICANT'

export const CATEGORIES_DOC_SOLEIL: Array<{ value: CategorieDocSoleil; label: string }> = [
  { value: 'NOTICE_CEGECLIM', label: 'Notice CEGECLIM' },
  { value: 'FICHE_TECHNIQUE', label: 'Fiche technique' },
  { value: 'NOTICE_FABRICANT', label: 'Notice fabricant' },
]

export type DocSoleil = {
  id: string
  marque: MarqueSoleil
  equipement: string | null
  categorie: CategorieDocSoleil
  titre: string
  url: string
  chemin: string | null
  ordre: number
}

export async function chargerDocsSoleil(marque?: MarqueSoleil | null): Promise<DocSoleil[]> {
  let q = supabase.from('hotline_docs_soleil').select('*').order('marque').order('equipement', { nullsFirst: true }).order('ordre').order('titre')
  if (marque) q = q.eq('marque', marque)
  const { data, error } = await q
  if (error) throw error
  return (data || []) as DocSoleil[]
}

/** Environnement hotline de l'utilisateur connecté (Autorisations › Utilisateurs › Hotline). */
export async function chargerMonEnvironnement(): Promise<{ filiere: Filiere | null; niveau: number | null }> {
  const { data, error } = await supabase.rpc('hotline_mon_environnement')
  if (error) return { filiere: null, niveau: null }
  const v = (data || {}) as { filiere?: Filiere | null; niveau?: number | null }
  return { filiere: v.filiere || null, niveau: v.niveau ?? null }
}

/**
 * (04/12/2026) Filière par défaut des onglets du ticketing : celle du profil
 * (Autorisation › Environnement hotline) ; à défaut, la filière très
 * majoritaire (au moins 80 %, au moins 5 tickets) des tickets assignés à
 * l'utilisateur ces 90 derniers jours.
 */
export async function chargerFiliereParDefaut(utilisateur: string | null | undefined): Promise<Filiere | null> {
  const env = await chargerMonEnvironnement()
  if (env.filiere) return env.filiere
  if (!utilisateur) return null
  const { data, error } = await supabase
    .from('hotline_tickets')
    .select('filiere')
    .eq('assigne_a', utilisateur)
    .gt('opened_at', new Date(Date.now() - 90 * 86_400_000).toISOString())
    .limit(1000)
  if (error || !data?.length) return null
  const compte = new Map<Filiere, number>()
  for (const r of data as Array<{ filiere: Filiere | null }>) if (r.filiere) compte.set(r.filiere, (compte.get(r.filiere) || 0) + 1)
  const [top] = [...compte.entries()].sort((a, b) => b[1] - a[1])
  return top && data.length >= 5 && top[1] >= 0.8 * data.length ? top[0] : null
}

/**
 * Reprise du traitement d'un ticket Soleil non résolu : date + action, et
 * tâche créée dans la Todo List du collaborateur concerné (bandeau violet
 * « tâche affectée » s'il ne l'a pas créée lui-même).
 */
export async function planifierReprise(
  ticket: Pick<Ticket, 'id' | 'numero' | 'numero_tiers' | 'intitule_tiers' | 'contact_nom' | 'telephone_appelant' | 'description'>,
  reprise: { date: string; action: ActionReprise; precision: string; pour: { email: string; nom: string } },
  auteur: { email: string; nom: string },
) {
  const libelleAction = reprise.action === 'AUTRE' ? reprise.precision.trim() || 'Autre action' : ACTIONS_REPRISE.find((a) => a.value === reprise.action)?.label || ''
  const client = ticket.intitule_tiers || ticket.numero_tiers || ticket.contact_nom || 'client'
  const description = [
    `Hotline ${ticket.numero} — ${libelleAction} (${client})`,
    ticket.contact_nom ? `Contact : ${ticket.contact_nom}` : '',
    ticket.telephone_appelant ? `Tél. : ${fmtTel(ticket.telephone_appelant)}` : '',
    reprise.action !== 'AUTRE' && reprise.precision.trim() ? `Précision : ${reprise.precision.trim()}` : '',
    ticket.description ? `Motif de l'appel : ${ticket.description}` : '',
  ]
    .filter(Boolean)
    .join('\n')
  const { data: tache, error } = await supabase
    .from('todo_actions')
    .insert({
      created_by_email: auteur.email,
      created_by_name: auteur.nom,
      description_action: description,
      assigned_to: reprise.pour.email,
      due_date: reprise.date,
      numero_tiers: ticket.numero_tiers || null,
    })
    .select('id')
    .single()
  if (error) throw error
  await majTicket(ticket.id, {
    reprise_le: reprise.date,
    reprise_action: reprise.action,
    reprise_precision: reprise.precision.trim() || null,
    reprise_par: reprise.pour.email,
    reprise_todo_id: (tache as { id: string }).id,
  })
  await ajouterEtape(
    ticket.id,
    'REPRISE',
    `Reprise du traitement le ${fmtDate(reprise.date)} : ${libelleAction}${reprise.action !== 'AUTRE' && reprise.precision.trim() ? ` — ${reprise.precision.trim()}` : ''} → ${reprise.pour.nom}`,
    { details: { date: reprise.date, action: reprise.action, pour: reprise.pour.email, todo_id: (tache as { id: string }).id } },
  )
}
