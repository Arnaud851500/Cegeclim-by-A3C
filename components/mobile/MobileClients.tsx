'use client'

import { useEffect, useMemo, useState } from 'react'
import { supabase } from '@/lib/supabaseClient'
import { formatMoney } from '@/components/focus-mensuel/focusMensuelV1'
import MobileDetailSheet, { type DetailField } from './MobileDetailSheet'
import { NavigationChoiceSheet, PhoneChoiceSheet } from './MobileActionSheets'
import VoiceReportButtons from './VoiceReportButtons'
import AssigneeSelect, { useAssignmentOptions } from './AssigneeSelect'
import { assignmentPatch, finDeSemaineIso } from '@/lib/taskAssignment'
import MobileTaskDetailSheet, { type TaskRow } from './MobileTaskDetailSheet'
import { NouveauRdvSheet } from './MobileRdv'
// ÉVOLUTION (2026-09-10) : filtre "Collaborateur" sur la liste des clients
// (options = périmètre de l'utilisateur, voir lib/useCollaborateursPerimetre).
import { collaborateurMatches, useCollaborateursPerimetre } from '@/lib/useCollaborateursPerimetre'
import MobileCollaborateurFilter from './MobileCollaborateurFilter'
// ÉVOLUTION (2026-09-10) : retards de paiement clients (fichier compta "Qui
// vous doit quoi" importé via /retards-paiement) -- pavé "💶 Retards de
// paiement" sous la liste des clients (nb clients, K€ par tranche, total),
// tap -> liste des clients, tap client -> toutes les colonnes du fichier.
// Sur la fiche client : carte "Retards de paiement" avec le total et la
// tranche la plus ancienne. Voir lib/retardsPaiement.ts.
import {
  TRANCHES_RETARD,
  champsDetailRetard,
  fetchRetardsPaiementClient,
  fetchRetardsPaiementListe,
  formatDateFrRetard,
  formatKEurRetard,
  trancheLaPlusAncienne,
  type RetardPaiementClient,
} from '@/lib/retardsPaiement'
// ÉVOLUTION (2026-09-28) : note libre par client ("i" sur la fiche client),
// partagée avec la Synthèse multi-clients et Vision client (table client_notes).
import { ClientNoteButton } from '@/lib/clientNote'

const N = new Date().getFullYear()
const CURRENT_MONTH = new Date().getMonth() + 1
const CA_PROFILE_BANDS = ['400K€', '150K€', '80K€', '20K€', '< 20K€', 'Sans CA'] as const
type CaBand = typeof CA_PROFILE_BANDS[number]

const RDV_TYPE_LABELS: Record<string, string> = {
  meeting: 'RDV', phoneCall: 'Appel', reminder: 'Rappel',
  '4': 'RDV', '7': 'Appel', '9': 'Rappel',
}

// ── Périmètre agence/collaborateur (2026-08-30) ──────────────────────────
// Avant ce correctif, "Mes clients" chargeait TOUTE la table
// synthese_multi_clients_cache sans aucun filtre -- un collaborateur avec
// un périmètre restreint (ex. Damien Mena, agence ANGLET) voyait donc les
// 476 clients de toute l'entreprise, au lieu des 110 clients affichés pour
// lui sur Vision ONE PAGE (pavé "Clients actifs", filtré par
// allowed_collaborateurs / allowed_agences comme toutes les autres pages).
// Repris ici du même mécanisme déjà utilisé côté useMobileAlertsCount.tsx
// (perimetreRef) : allowed_agences ET allowed_collaborateurs de
// user_page_access, restriction cumulative (chaque liste non vide réduit
// encore le résultat), vide = pas de restriction sur ce critère.
type Perimetre = { agences: string[]; collaborateurs: string[] }

function safeNumber(value: any) {
  if (value === null || value === undefined || value === '') return 0
  const n = Number(value)
  return Number.isFinite(n) ? n : 0
}
function safeText(value: any) {
  return String(value ?? '').trim()
}
function caBand(value: number | null | undefined): CaBand {
  const n = safeNumber(value)
  if (n >= 400000) return '400K€'
  if (n >= 150000) return '150K€'
  if (n >= 80000) return '80K€'
  if (n >= 20000) return '20K€'
  if (n > 0) return '< 20K€'
  return 'Sans CA'
}
/** "Damien MENA" -> "D. MENA" -- affiché à côté du numéro de client (liste
 * + fiche), pour identifier le collaborateur qui suit ce client d'un coup
 * d'œil sans ouvrir la fiche complète. Repli sur le nom tel quel si un
 * seul mot (pas de prénom identifiable). */
function formatCollaborateurCourt(nom: string): string {
  const texte = safeText(nom)
  if (!texte) return ''
  const mots = texte.split(/\s+/).filter(Boolean)
  if (mots.length < 2) return texte
  const prenom = mots[0]
  const reste = mots.slice(1).join(' ')
  return `${prenom.charAt(0).toUpperCase()}. ${reste}`
}
function todayIso() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
function yearStartIso() {
  return `${N}-01-01`
}
function yearStartN1Iso() {
  return `${N - 1}-01-01`
}
function sameDayLastYearIso() {
  const d = new Date()
  d.setFullYear(d.getFullYear() - 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
function normalizeDateIso(value: any) {
  const text = safeText(value)
  const iso = text.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/)
  if (iso) return `${iso[1]}-${iso[2].padStart(2, '0')}-${iso[3].padStart(2, '0')}`
  const fr = text.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/)
  if (fr) return `${fr[3]}-${fr[2].padStart(2, '0')}-${fr[1].padStart(2, '0')}`
  return ''
}
function formatDateFr(iso: string) {
  if (!iso) return ''
  const [y, m, d] = iso.split('-')
  return `${d}/${m}/${y}`
}
function parseFirstJsonValue(raw: any): string {
  const text = safeText(raw)
  if (!text || text === '[]') return ''
  try {
    const arr = JSON.parse(text)
    if (Array.isArray(arr) && arr.length > 0 && arr[0]?.value) return String(arr[0].value)
    return ''
  } catch {
    return text
  }
}
function cleanJobTitle(raw: any): string {
  return safeText(raw).replace(/\|/g, ' ').trim()
}
function pick(row: Record<string, any>, keys: string[]) {
  for (const key of keys) {
    const v = row?.[key]
    if (v !== null && v !== undefined && String(v).trim() !== '') return v
  }
  return null
}

/** FIX (2026-08-30) : accepte désormais un périmètre agence/collaborateur
 * et l'applique en filtre Supabase -- restriction cumulative (les deux
 * listes s'appliquent en ET si toutes deux non vides), exactement comme
 * useMobileAlertsCount.tsx pour les autres alertes/listes mobiles. Une
 * liste vide = pas de restriction sur ce critère (comportement inchangé
 * pour un profil sans périmètre, ex. Administrateur). */
async function fetchAllCache(select: string, perimetre: Perimetre, apply?: (q: any) => any) {
  const output: Record<string, any>[] = []
  const chunkSize = 1000
  let from = 0
  while (true) {
    let query = supabase
      .from('synthese_multi_clients_cache')
      .select(select)
      .order('numero_tiers', { ascending: true })
      .range(from, from + chunkSize - 1)
    if (perimetre.collaborateurs.length > 0) query = query.in('collaborateur', perimetre.collaborateurs)
    if (perimetre.agences.length > 0) query = query.in('agence_collaborateur', perimetre.agences)
    if (apply) query = apply(query)
    const { data, error } = await query
    if (error) throw error
    const rows = (data || []) as Record<string, any>[]
    output.push(...rows)
    if (rows.length < chunkSize) break
    from += chunkSize
  }
  return output
}

// RÈGLE B (2026-09-20) : clients « partagés » (fiche SAGE sans représentant ou
// NON AFFECTE). Le cache porte, en plus des lignes row_kind='client' (totaux
// du client, collaborateur NON AFFECTE), des lignes « part » :
//   client_part   -> part d'un collaborateur (collaborateur = code, montants = ses pièces)
//   client_agence -> part d'une agence (collaborateur = NON AFFECTE)
// Un utilisateur au périmètre collaborateur voit ses parts ; sans filtre
// collaborateur, un administrateur voit la ligne unique NON AFFECTE.
type PartKind = 'collab' | 'agence' | null
type CacheRowKind = 'client' | 'client_part' | 'client_agence'

function partKindOf(rowKind: unknown): PartKind {
  if (rowKind === 'client_part') return 'collab'
  if (rowKind === 'client_agence') return 'agence'
  return null
}

type ClientRow = {
  numero: string
  nom: string
  collaborateur: string
  /** Agence du collaborateur (ou de la part agence) telle que portée par le cache. */
  agence: string
  /** RÈGLE B : nature de la ligne (part collaborateur / part agence / ligne complète). */
  partKind: PartKind
  dateCreationIso: string
  caYtdN: number
  caYtdN1: number
  caN1: number
  ca12m: number
  band: CaBand
  devisYtdN: number
  margePctYtdN: number | null
  margePctYtdN1: number | null
}

/** ÉVOLUTION (2026-09-28) : tri de la liste complète des clients. */
type TriListeClients = 'code' | 'nom'

type DocAgrege = {
  numeroPiece: string
  date: string
  reference: string
  montantHt: number
  lignes: { reference_article: string; designation: string; quantite: number; montant_ht: number }[]
}
type ActionRow = { id: string; libelle: string; status: string; due_date: string | null; assigned_to: string | null }
/** Tâche terminée, pour l'historique "6 derniers mois" -- voir
 * ouvrirTachesTerminees() dans ClientDetailScreen. updatedAt sert de date
 * d'achèvement : todo_actions n'a pas de colonne dédiée "terminée le",
 * mais son updated_at reflète le moment du passage à Terminé. */
type TacheTermineeRow = { id: string; libelle: string; dueDate: string | null; updatedAt: string; assignedTo: string | null }
/** ÉVOLUTION : "décision client sur devis" -- voir DevisTransformationSheet. */
type DevisTransformation = {
  id: string
  typeDocument: 'devis' | 'commande'
  numeroPieceDevisOrigine: string
  statut: string
  motif: string | null
  dateLivraisonSouhaitee: string | null
  referenceChantierDemandee: string | null
  createdByName: string | null
  createdAt: string
}
type DevisTransformationLigne = {
  id: string
  numeroLigne: number | null
  origine: 'conservee' | 'supprimee' | 'nouvelle'
  referenceArticle: string
  designation: string
  quantite: number | null
  montantHt: number | null
  tauxRemise: number | null
}
/** ÉVOLUTION (2026-09-02) : "Alertes clients" -- pavé sur l'écran "Mes
 * clients" qui affiche un compteur pour chacune des 3 règles de suivi
 * paramétrables par client (client_alertes_config / client_alertes_historique). */
type ClientAlerteType = 'appels_visites' | 'devis' | 'commande'
type ClientAlerteRow = {
  id: string
  todoActionId: string
  numeroTiers: string
  typeAlerte: ClientAlerteType
  description: string
  dueDate: string | null
  createdAt: string
}
const LABEL_ALERTE_CLIENT: Record<ClientAlerteType, string> = {
  appels_visites: 'Appels/visites insuffisants',
  devis: 'Sans devis',
  commande: 'Sans commande',
}
/** Visite unifiée (BLG synchronisé OU RDV "compagnon CEGECLIM") -- source
 * v_rdv_unifie. blgActivityId/compagnonId : l'un des deux est rempli selon
 * `source`, c'est celui-là qu'il faut passer à VoiceReportButtons. */
type VisiteEvent = {
  rdvId: string
  source: 'blg' | 'compagnon'
  blgActivityId: string | null
  compagnonId: string | null
  type: string
  subject: string
  start: string
  end: string
  allDay: boolean
}
type ContactRow = {
  id: string
  nom: string
  jobTitle: string
  phone: string
  mail: string
}
type AdresseClient = { ligne1: string; codePostal: string; ville: string; telephone: string } | null
type ClientDetail = {
  commandes: DocAgrege[]
  preparations: DocAgrege[]
  livraisons: DocAgrege[]
  retours: DocAgrege[]
  devis: DocAgrege[]
  actions: ActionRow[]
  blYtd: number
  caYtd: number
  caYtdN1: number
  contacts: ContactRow[]
  adresse: AdresseClient
  derniereVisite: VisiteEvent | null
  prochaineVisite: VisiteEvent | null
  devisYtdN1: number
  transformationsEnCours: DevisTransformation[]
  /** ÉVOLUTION (2026-09-28) : champ "Qualité" de la fiche tiers SAGE (ref_tiers.qualite). */
  qualite: string
  loadErrors: string[]
}

/** ÉVOLUTION (2026-09-28) : couleur de la pastille "Qualité" SAGE.
 * Valeurs rencontrées : VERT CHECK / VERT LC / VERT CEGECLIM, ORANGE CEGECLIM,
 * ROUGE COMPTANT, CLOTURE, FG, et variantes préfixées "ROSE" (ROSEROUGECOMPTANT,
 * ROSEORANGE CGCLIM, ROSE VERT LC…) -> couleur principale + anneau rose.
 * Espaces multiples tolérés ("VERT  CHECK"). */
function couleurQualite(raw: string): { couleur: string; rose: boolean } | null {
  const q = safeText(raw).toUpperCase().replace(/\s+/g, ' ')
  if (!q) return null
  const rose = q.startsWith('ROSE')
  const reste = rose ? q.slice(4).trim() : q
  let couleur = '#8A8F99'
  if (reste.includes('VERT')) couleur = '#3F9142'
  else if (reste.includes('ORANGE')) couleur = '#E08A2E'
  else if (reste.includes('ROUGE')) couleur = '#C8433A'
  else if (reste.includes('CLOTURE')) couleur = '#4B5160'
  else if (rose && !reste) couleur = '#E78AB8'
  return { couleur, rose }
}

function PastilleQualite({ qualite }: { qualite: string }) {
  const c = couleurQualite(qualite)
  if (!c) return null
  const libelle = safeText(qualite).replace(/\s+/g, ' ')
  return (
    <span
      title={`Qualité SAGE : ${libelle}`}
      style={{
        display: 'inline-flex', alignItems: 'center', gap: 6, borderRadius: 999,
        border: '1px solid rgba(255,255,255,0.12)', background: 'rgba(255,255,255,0.05)',
        padding: '3px 10px 3px 6px', fontSize: 11.5, fontWeight: 600, color: 'rgba(255,255,255,0.75)',
        whiteSpace: 'nowrap',
      }}
    >
      <span
        aria-hidden="true"
        style={{
          width: 12, height: 12, borderRadius: '50%', background: c.couleur, flexShrink: 0,
          boxShadow: c.rose ? '0 0 0 2px #E78AB8' : 'none',
        }}
      />
      {libelle}
    </span>
  )
}

function aggregateByDocument(
  rows: Record<string, any>[],
  dateFields: string[],
): DocAgrege[] {
  const byPiece = new Map<string, DocAgrege>()
  for (const r of rows) {
    const numeroPiece = safeText(r.numero_piece)
    if (!numeroPiece) continue
    const existing = byPiece.get(numeroPiece)
    const ligne = {
      reference_article: safeText(r.reference_article),
      designation: safeText(r.designation),
      quantite: safeNumber(r.quantite),
      montant_ht: safeNumber(r.montant_ht),
    }
    if (existing) {
      existing.montantHt += ligne.montant_ht
      existing.lignes.push(ligne)
    } else {
      byPiece.set(numeroPiece, {
        numeroPiece,
        date: normalizeDateIso(pick(r, dateFields)),
        reference: safeText(r.reference),
        montantHt: ligne.montant_ht,
        lignes: [ligne],
      })
    }
  }
  return Array.from(byPiece.values()).sort((a, b) => (b.date || '').localeCompare(a.date || ''))
}

export default function MobileClients({
  cibleNumero,
  cibleNom,
  onCibleConsommee,
  onOpenStock,
  onQuandLivrer,
}: {
  cibleNumero?: string | null
  cibleNom?: string | null
  onCibleConsommee?: () => void
  /** Ouvre le détail stock d'une référence -- passé par MobileShell. */
  onOpenStock?: (reference: string, designation: string) => void
  /** Ouvre « Quand puis-je livrer ? » sur un devis (2026-11-23) -- passé par MobileShell. */
  onQuandLivrer?: (numeroDevis: string) => void
}) {
  const [allClients, setAllClients] = useState<ClientRow[] | null>(null)
  const [clientsError, setClientsError] = useState<string | null>(null)

  const [currentEmail, setCurrentEmail] = useState('')
  const [currentName, setCurrentName] = useState('')
  // null = pas encore résolu (on ne charge pas les clients tant que le
  // périmètre n'est pas connu).
  const [perimetre, setPerimetre] = useState<Perimetre | null>(null)

  // ÉVOLUTION (2026-09-10) : filtre "Collaborateur" -- appliqué côté client
  // sur la liste déjà restreinte au périmètre (allClients), donc sans
  // rechargement. Options = collaborateurs du périmètre.
  const { collaborateurs: collaborateursDisponibles, loading: collaborateursLoading } = useCollaborateursPerimetre(perimetre)
  const [collaborateurFiltre, setCollaborateurFiltre] = useState('')

  useEffect(() => {
    let cancelled = false
    async function loadIdentity() {
      const { data: sessionData } = await supabase.auth.getSession()
      const email = sessionData.session?.user?.email?.toLowerCase()
      if (!email || cancelled) return
      const { data: access } = await supabase
        .from('user_page_access')
        .select('display_name, allowed_agences, allowed_collaborateurs')
        .eq('email', email)
        .maybeSingle()
      if (cancelled) return
      setCurrentEmail(email)
      setCurrentName(String(access?.display_name || '').trim() || email.split('@')[0])
      setPerimetre({
        agences: ((access?.allowed_agences || []) as string[]).map((v) => String(v || '').trim()).filter(Boolean),
        collaborateurs: ((access?.allowed_collaborateurs || []) as string[]).map((v) => String(v || '').trim()).filter(Boolean),
      })
    }
    void loadIdentity()
    return () => { cancelled = true }
  }, [])

  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState<ClientRow | null>(null)
  const [detail, setDetail] = useState<ClientDetail | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)

  const [alertesClientsBrutes, setAlertesClientsBrutes] = useState<ClientAlerteRow[] | null>(null)
  const [alertesClientsOuvertes, setAlertesClientsOuvertes] = useState<ClientAlerteType | null>(null)

  // ÉVOLUTION (2026-09-10) : retards de paiement (dernier fichier compta
  // importé), chargés une fois le périmètre connu -- la RPC applique déjà
  // le périmètre agence/collaborateur ; le filtre "Collaborateur" de
  // l'écran s'applique ensuite côté client (retardsVisibles).
  // null = pas encore chargé ; [] = rien en retard (ou aucun fichier).
  const [retardsBruts, setRetardsBruts] = useState<RetardPaiementClient[] | null>(null)
  const [retardsErreur, setRetardsErreur] = useState<string | null>(null)
  const [retardsListeOuverte, setRetardsListeOuverte] = useState(false)
  const [retardOuvert, setRetardOuvert] = useState<RetardPaiementClient | null>(null)

  // ÉVOLUTION (2026-09-28) : tap sur le compteur "Clients" -> liste complète
  // des clients visibles (périmètre + filtre collaborateur), triable par
  // code ou par nom, avec le CA de l'année en face et un 💶 si le client
  // a des factures en retard dans le dernier fichier compta. La liste reste
  // ouverte au retour de la fiche client (état conservé).
  const [listeClientsOuverte, setListeClientsOuverte] = useState(false)
  const [triListeClients, setTriListeClients] = useState<TriListeClients>('code')

  // ÉVOLUTION (2026-09-28) : filtre "Sans visite depuis plus d'un mois" dans
  // la liste complète des clients. Date de dernière visite réelle (RDV BLG +
  // compagnon CEGECLIM, v_rdv_unifie) lue via la RPC get_smc_visites_batch,
  // déjà utilisée par la Synthèse multi-clients. Un client jamais visité est
  // considéré "sans visite".
  // null = pas encore chargé ; Map vide = RPC indisponible.
  const [dernieresVisites, setDernieresVisites] = useState<Map<string, string> | null>(null)
  const [filtreSansVisite, setFiltreSansVisite] = useState(false)

  useEffect(() => {
    let cancelled = false
    async function charger() {
      try {
        const { data, error } = await supabase.rpc('get_smc_visites_batch', { p_annee: N })
        if (error) throw error
        const map = new Map<string, string>()
        ;((data || []) as Record<string, any>[]).forEach((r) => {
          const numero = safeText(r.numero_tiers)
          const derniere = safeText(r.derniere_visite)
          if (numero && derniere) map.set(numero, derniere)
        })
        if (!cancelled) setDernieresVisites(map)
      } catch (e) {
        console.warn('[MobileClients] dernières visites indisponibles (get_smc_visites_batch) :', e)
        if (!cancelled) setDernieresVisites(new Map())
      }
    }
    void charger()
    return () => { cancelled = true }
  }, [])

  // ÉVOLUTION (2026-09-28) : clients "mis en sommeil" dans SAGE
  // (ref_tiers.mise_en_sommeil = true). Masqués par défaut ; un interrupteur
  // sous le filtre Collaborateur permet de les afficher. Le choix est
  // mémorisé sur le téléphone (localStorage, best-effort).
  // null = pas encore chargé.
  const [numerosEnSommeil, setNumerosEnSommeil] = useState<Set<string> | null>(null)
  const [afficherSommeil, setAfficherSommeilState] = useState(false)
  useEffect(() => {
    // Lu après le montage (pas dans l'initialiseur) pour éviter un écart
    // d'hydratation entre le rendu serveur et le téléphone.
    try {
      if (window.localStorage.getItem('mobileClients.afficherSommeil') === '1') setAfficherSommeilState(true)
    } catch { /* ignoré */ }
  }, [])
  function setAfficherSommeil(v: boolean) {
    setAfficherSommeilState(v)
    try { window.localStorage.setItem('mobileClients.afficherSommeil', v ? '1' : '0') } catch { /* ignoré */ }
  }

  useEffect(() => {
    let cancelled = false
    async function charger() {
      try {
        const numeros = new Set<string>()
        const taille = 1000
        let from = 0
        while (true) {
          const { data, error } = await supabase
            .from('ref_tiers')
            .select('numero')
            .eq('mise_en_sommeil', true)
            .order('numero', { ascending: true })
            .range(from, from + taille - 1)
          if (error) throw error
          const rows = (data || []) as { numero: string | null }[]
          rows.forEach((r) => { const n = safeText(r.numero); if (n) numeros.add(n) })
          if (rows.length < taille) break
          from += taille
        }
        if (!cancelled) setNumerosEnSommeil(numeros)
      } catch (e) {
        console.warn('[MobileClients] liste des clients en sommeil indisponible :', e)
        if (!cancelled) setNumerosEnSommeil(new Set())
      }
    }
    void charger()
    return () => { cancelled = true }
  }, [])

  useEffect(() => {
    let cancelled = false
    async function charger() {
      const { data, error } = await supabase
        .from('client_alertes_historique')
        .select('id, numero_tiers, type_alerte, created_at, todo_actions(id, status, description_action, due_date)')
        .order('created_at', { ascending: false })
        .limit(2000)
      if (cancelled) return
      if (error) {
        console.error('[MobileClients] erreur chargement client_alertes_historique', error)
        setAlertesClientsBrutes([])
        return
      }
      const rows: ClientAlerteRow[] = ((data || []) as any[])
        .filter((r) => r.todo_actions && !['Terminé', 'Annulé'].includes(String(r.todo_actions.status || '')))
        .map((r) => ({
          id: String(r.id),
          todoActionId: String(r.todo_actions.id),
          numeroTiers: String(r.numero_tiers || ''),
          typeAlerte: (r.type_alerte === 'devis' || r.type_alerte === 'commande' ? r.type_alerte : 'appels_visites') as ClientAlerteType,
          description: String(r.todo_actions.description_action || ''),
          dueDate: r.todo_actions.due_date || null,
          createdAt: String(r.created_at || ''),
        }))
      setAlertesClientsBrutes(rows)
    }
    void charger()
    return () => { cancelled = true }
  }, [])

  useEffect(() => {
    if (!perimetre) return
    let cancelled = false
    async function charger() {
      try {
        const rows = await fetchRetardsPaiementListe(perimetre)
        if (cancelled) return
        setRetardsBruts(rows)
        setRetardsErreur(null)
      } catch (e) {
        console.warn('[MobileClients] retards de paiement indisponibles :', e)
        if (cancelled) return
        setRetardsBruts([])
        setRetardsErreur(e instanceof Error ? e.message : String(e))
      }
    }
    void charger()
    return () => { cancelled = true }
  }, [perimetre])

  /** Liste effectivement visible : périmètre (allClients) puis filtre
   * collaborateur. Sert de base aux stats, à la recherche et aux alertes. */
  /** Clients du périmètre / filtre collaborateur, AVANT le filtre "en sommeil"
   * (sert aussi à compter les clients en sommeil pour l'interrupteur). */
  const clientsPerimetre = useMemo(() => {
    if (!allClients) return null
    const perimetreCollab = (perimetre?.collaborateurs.length || 0) > 0
    const perimetreAgenceSeule = !perimetreCollab && (perimetre?.agences.length || 0) > 0
    // RÈGLE B -- une seule ligne par client :
    //  - filtre collaborateur actif : lignes complètes ou parts collaborateur
    //    de ce collaborateur (la ligne complète d'un client partagé porte
    //    NON AFFECTE et ne matche pas) ;
    //  - sans filtre : lignes complètes, plus les parts du périmètre
    //    (parts collaborateur pour un périmètre collaborateur, parts agence
    //    pour un périmètre agence seule) ; un administrateur ne voit que la
    //    ligne complète NON AFFECTE.
    if (collaborateurFiltre) {
      return allClients.filter((c) => c.partKind !== 'agence' && collaborateurMatches(c.collaborateur, collaborateurFiltre))
    }
    return allClients.filter((c) => {
      if (c.partKind === null) return true
      if (c.partKind === 'collab') return perimetreCollab
      return perimetreAgenceSeule
    })
  }, [allClients, collaborateurFiltre, perimetre])

  const nbClientsEnSommeil = useMemo(() => {
    if (!clientsPerimetre || !numerosEnSommeil) return 0
    return clientsPerimetre.filter((c) => numerosEnSommeil.has(c.numero)).length
  }, [clientsPerimetre, numerosEnSommeil])

  /** Liste effectivement visible : périmètre + filtre collaborateur, puis
   * filtre "en sommeil" (masqués par défaut). Sert de base aux stats, à la
   * liste complète, à la recherche et aux alertes. null tant que la liste
   * des clients en sommeil n'est pas chargée (évite des compteurs qui sautent). */
  const clientsVisibles = useMemo(() => {
    if (!clientsPerimetre || !numerosEnSommeil) return null
    if (afficherSommeil) return clientsPerimetre
    return clientsPerimetre.filter((c) => !numerosEnSommeil.has(c.numero))
  }, [clientsPerimetre, numerosEnSommeil, afficherSommeil])

  const alertesClientsRows = useMemo(() => {
    if (!alertesClientsBrutes || !clientsVisibles) return null
    const numerosAutorises = new Set(clientsVisibles.map((c) => c.numero))
    return alertesClientsBrutes.filter((r) => numerosAutorises.has(r.numeroTiers))
  }, [alertesClientsBrutes, clientsVisibles])

  const alertesClientsCounts = useMemo(() => {
    if (!alertesClientsRows) return null
    const counts: Record<ClientAlerteType, number> = { appels_visites: 0, devis: 0, commande: 0 }
    for (const r of alertesClientsRows) counts[r.typeAlerte] += 1
    return counts
  }, [alertesClientsRows])

  /** Retards visibles : filtre "Collaborateur" appliqué sur le
   * collaborateur porté par la vue (même colonne cache que ClientRow). */
  const retardsVisibles = useMemo(() => {
    if (!retardsBruts) return null
    if (!collaborateurFiltre) return retardsBruts
    return retardsBruts.filter((r) => collaborateurMatches(r.collaborateur, collaborateurFiltre))
  }, [retardsBruts, collaborateurFiltre])

  const retardsSynthese = useMemo(() => {
    if (!retardsVisibles) return null
    const somme = (k: keyof RetardPaiementClient) => retardsVisibles.reduce((s, r) => s + Number(r[k] || 0), 0)
    return {
      nbClients: retardsVisibles.length,
      nbLitiges: retardsVisibles.filter((r) => r.en_litige).length,
      total: somme('total_en_retard'),
      tranches: TRANCHES_RETARD.map((t) => ({ ...t, montant: somme(t.key) })),
      dateExtraction: retardsVisibles[0]?.date_extraction || retardsBruts?.[0]?.date_extraction || '',
    }
  }, [retardsVisibles, retardsBruts])

  /** ÉVOLUTION (2026-09-28) : index numéro client -> retard (montant > 0),
   * pour le pictogramme 💶 de la liste complète des clients. Basé sur
   * retardsBruts (déjà au périmètre) : le retard dépend du client, pas du
   * filtre collaborateur. */
  const retardsParNumero = useMemo(() => {
    const map = new Map<string, RetardPaiementClient>()
    for (const r of retardsBruts || []) {
      if (Number(r.total_en_retard || 0) > 0) map.set(safeText(r.numero_tiers), r)
    }
    return map
  }, [retardsBruts])

  /** ÉVOLUTION (2026-09-28) : liste complète triée (code = tri numérique
   * naturel du n° tiers ; nom = ordre alphabétique français, n° en départage). */
  const clientsTries = useMemo(() => {
    if (!clientsVisibles) return []
    const copie = [...clientsVisibles]
    const parCode = (a: ClientRow, b: ClientRow) => a.numero.localeCompare(b.numero, 'fr', { numeric: true, sensitivity: 'base' })
    if (triListeClients === 'nom') {
      copie.sort((a, b) => (a.nom || a.numero).localeCompare(b.nom || b.numero, 'fr', { sensitivity: 'base' }) || parCode(a, b))
    } else {
      copie.sort(parCode)
    }
    return copie
  }, [clientsVisibles, triListeClients])

  /** Limite "il y a un mois" (même jour du mois précédent, 00:00). */
  const limiteUnMois = useMemo(() => {
    const d = new Date()
    d.setHours(0, 0, 0, 0)
    d.setMonth(d.getMonth() - 1)
    return d.getTime()
  }, [])

  function sansVisiteDepuisUnMois(numero: string): boolean {
    const derniere = dernieresVisites?.get(numero)
    if (!derniere) return true
    const t = new Date(derniere).getTime()
    return Number.isNaN(t) || t < limiteUnMois
  }

  const nbSansVisite = useMemo(() => {
    if (!dernieresVisites) return 0
    return clientsTries.filter((c) => sansVisiteDepuisUnMois(c.numero)).length
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientsTries, dernieresVisites, limiteUnMois])

  /** Liste affichée dans le tiroir. MODIF (2026-09-28) : le bouton "Sans
   * visite depuis plus d'un mois" ne MASQUE plus aucun client -- il affiche
   * seulement l'information de visite sur chaque ligne (🕒 orange = pas de
   * visite depuis plus d'un mois / jamais visité ; ✓ vert = visité ce
   * dernier mois), pour voir tous les clients et distinguer les deux. */
  const clientsListe = clientsTries

  const listeClientsSynthese = useMemo(() => {
    const caTotal = clientsListe.reduce((s, c) => s + c.caYtdN, 0)
    const nbEnRetard = clientsListe.filter((c) => retardsParNumero.has(c.numero)).length
    return { caTotal, nbEnRetard }
  }, [clientsListe, retardsParNumero])

  async function terminerAlerteClient(row: ClientAlerteRow) {
    const { error } = await supabase
      .from('todo_actions')
      .update({ status: 'Terminé', updated_at: new Date().toISOString() })
      .eq('id', row.todoActionId)
    if (error) {
      window.alert(error.message)
      return
    }
    setAlertesClientsBrutes((cur) => (cur ? cur.filter((r) => r.id !== row.id) : cur))
  }

  useEffect(() => {
    if (!perimetre) return

    let cancelled = false

    async function load() {
      try {
        // RÈGLE B : lignes client + parts collaborateur (toujours, pour le
        // filtre « Collaborateur ») + parts agence si le périmètre est une
        // agence sans collaborateur. La visibilité fine est faite dans
        // clientsVisibles.
        const p = perimetre as Perimetre
        const rowKinds: CacheRowKind[] = p.agences.length > 0 && p.collaborateurs.length === 0
          ? ['client', 'client_part', 'client_agence']
          : ['client', 'client_part']
        const rows = await fetchAllCache(
          'numero_tiers,intitule_tiers,collaborateur,agence_collaborateur,row_kind,date_creation,ca_n1,ca_ytd_n,ca_ytd_n1,devis_ytd_n,marge_pct_ytd_n,marge_ytd_n1_value',
          p,
          (q) => q.eq('annee', N).in('row_kind', rowKinds),
        )
        if (cancelled) return

        const mapped: ClientRow[] = rows.map((row) => {
          const caYtdN = safeNumber(row.ca_ytd_n)
          const caYtdN1 = safeNumber(row.ca_ytd_n1)
          const caN1 = safeNumber(row.ca_n1)
          const ca12m = caYtdN + Math.max(0, caN1 - caYtdN1)
          const margeYtdN1Value = safeNumber(row.marge_ytd_n1_value)
          return {
            numero: safeText(row.numero_tiers),
            nom: safeText(row.intitule_tiers),
            collaborateur: safeText(row.collaborateur),
            agence: safeText(row.agence_collaborateur),
            partKind: partKindOf(row.row_kind),
            dateCreationIso: normalizeDateIso(row.date_creation),
            caYtdN,
            caYtdN1,
            caN1,
            ca12m,
            band: caBand(ca12m),
            devisYtdN: safeNumber(row.devis_ytd_n),
            margePctYtdN: row.marge_pct_ytd_n === null || row.marge_pct_ytd_n === undefined ? null : safeNumber(row.marge_pct_ytd_n),
            margePctYtdN1: caYtdN1 ? (margeYtdN1Value / caYtdN1) * 100 : null,
          }
        })
        setAllClients(mapped)
      } catch (e) {
        console.error('[MobileClients] erreur chargement synthese_multi_clients_cache', e)
        if (!cancelled) setClientsError(e instanceof Error ? e.message : String(e))
      }
    }

    load()
    return () => {
      cancelled = true
    }
  }, [perimetre])

  const stats = useMemo(() => {
    if (!clientsVisibles) return { total: null as number | null, nouveaux: null as number | null, parProfil: null as { label: string; count: number }[] | null }
    const ys = yearStartIso()
    const nouveaux = clientsVisibles.filter((c) => c.dateCreationIso && c.dateCreationIso >= ys).length
    const counts = new Map<CaBand, number>()
    clientsVisibles.forEach((c) => counts.set(c.band, (counts.get(c.band) || 0) + 1))
    const parProfil = CA_PROFILE_BANDS
      .map((band) => ({ label: band, count: counts.get(band) || 0 }))
      .filter((p) => p.count > 0)
    return { total: clientsVisibles.length, nouveaux, parProfil }
  }, [clientsVisibles])

  const results = useMemo(() => {
    if (!clientsVisibles) return []
    const term = search.trim().toLowerCase()
    if (!term) return []
    return clientsVisibles
      .filter((c) => c.numero.toLowerCase().includes(term) || c.nom.toLowerCase().includes(term))
      .slice(0, 40)
  }, [clientsVisibles, search])

  /** RÈGLE B : retrouve la ligne d'un client en privilégiant celle affichée
   * (part du collaborateur / de l'agence), sinon la ligne complète. */
  function trouverClient(numero: string): ClientRow | undefined {
    const visible = clientsVisibles?.find((c) => c.numero === numero)
    if (visible) return visible
    const complete = allClients?.find((c) => c.numero === numero && c.partKind === null)
    return complete || allClients?.find((c) => c.numero === numero)
  }

  useEffect(() => {
    if (!cibleNumero || !allClients) return
    const trouve = trouverClient(cibleNumero)
    const client: ClientRow = trouve || {
      numero: cibleNumero,
      nom: cibleNom || cibleNumero,
      collaborateur: '',
      agence: '',
      partKind: null,
      dateCreationIso: '',
      caYtdN: 0,
      caYtdN1: 0,
      caN1: 0,
      ca12m: 0,
      band: CA_PROFILE_BANDS[0],
      devisYtdN: 0,
      margePctYtdN: null,
      margePctYtdN1: null,
    }
    void openClient(client)
    onCibleConsommee?.()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cibleNumero, allClients])

  /** Ouvre la fiche client depuis une ligne "retard" (client éventuellement
   * absent du cache, ex. comptes "Clients DIVERS" -> fiche minimale). */
  function ouvrirClientDepuisRetard(r: RetardPaiementClient) {
    const clientTrouve = trouverClient(r.numero_tiers)
    const client: ClientRow = clientTrouve || {
      numero: r.numero_tiers, nom: r.nom_tiers || r.numero_tiers, collaborateur: r.collaborateur, agence: '', partKind: null, dateCreationIso: '',
      caYtdN: 0, caYtdN1: 0, caN1: 0, ca12m: 0, band: CA_PROFILE_BANDS[0],
      devisYtdN: 0, margePctYtdN: null, margePctYtdN1: null,
    }
    setRetardOuvert(null)
    setRetardsListeOuverte(false)
    void openClient(client)
  }

  async function openClient(client: ClientRow) {
    setSelected(client)
    setDetail(null)
    setDetailLoading(true)

    const loadErrors: string[] = []

    try {
      const ys = yearStartIso()
      const today = todayIso()
      const ysN1 = yearStartN1Iso()
      const sameDayN1 = sameDayLastYearIso()
      const nowIso = new Date().toISOString()

      const [
        activiteRes, devisRes, devisConvertisBcRes, devisConvertisFactureRes, actionsRes, monthRes,
        fluxNRes, fluxN1Res, contactsRes, adresseRes,
        visitePasseeRes, visiteFutureRes, transformationsRes,
      ] = await Promise.all([
        supabase
          .from('activite_lignes')
          .select('numero_piece,type_document,reference,date_piece,date_bc,date_pl,date_bl,reference_article,designation,quantite,montant_ht')
          .in('type_document', ['Bon de commande', 'Préparation de livraison', 'Bon de livraison', 'Bon de retour'])
          .eq('numero_tiers_entete', client.numero)
          .limit(600),
        supabase
          .from('devis_lignes')
          .select('numero_piece,reference,date_devis,reference_article,designation,quantite,montant_ht')
          .eq('numero_tiers_entete', client.numero)
          .eq('type_document', 'Devis')
          .order('date_devis', { ascending: false })
          .limit(300),
        supabase
          .from('devis_lignes')
          .select('numero_piece_devis')
          .eq('numero_tiers_entete', client.numero)
          .eq('type_document', 'Bon de commande')
          .not('numero_piece_devis', 'is', null),
        supabase
          .from('facture_lignes')
          .select('numero_piece_devis')
          .eq('numero_tiers_entete', client.numero)
          .not('numero_piece_devis', 'is', null),
        supabase
          .from('todo_actions')
          .select('id,description_action,status,due_date,assigned_to')
          .eq('numero_tiers', client.numero)
          .not('status', 'in', '("Terminé","Annulé")')
          .order('due_date', { ascending: true })
          .limit(30),
        // RÈGLE B : détail mensuel de la même part que la ligne ouverte
        // (month_part du collaborateur, month_agence de l'agence, sinon month).
        (client.partKind === 'collab'
          ? supabase.from('synthese_multi_clients_cache').select('mois,devis_n1').eq('annee', N).eq('row_kind', 'month_part').eq('numero_tiers', client.numero).eq('collaborateur', client.collaborateur)
          : client.partKind === 'agence'
            ? supabase.from('synthese_multi_clients_cache').select('mois,devis_n1').eq('annee', N).eq('row_kind', 'month_agence').eq('numero_tiers', client.numero).eq('agence_collaborateur', client.agence)
            : supabase.from('synthese_multi_clients_cache').select('mois,devis_n1').eq('annee', N).eq('row_kind', 'month').eq('numero_tiers', client.numero)),
        supabase.rpc('get_client_flux_ytd', { p_numero_tiers: client.numero, p_date_debut: ys, p_date_fin: today }),
        supabase.rpc('get_client_flux_ytd', { p_numero_tiers: client.numero, p_date_debut: ysN1, p_date_fin: sameDayN1 }),
        supabase
          .from('partner_base_partner')
          .select('id,first_name,last_name,company_name,job_title,phone,mail')
          .ilike('reference', `${client.numero}-%`)
          .not('reference', 'ilike', '%-liv')
          .order('last_name', { ascending: true })
          .limit(50),
        supabase
          .from('ref_tiers')
          .select('adresse,complement_adresse,code_postal,ville,telephone,qualite')
          .eq('numero', client.numero)
          .maybeSingle(),
        supabase
          .from('v_rdv_unifie')
          .select('rdv_id,source,blg_activity_id,compagnon_id,type,subject,start_date,end_date,all_day')
          .eq('numero_tiers', client.numero)
          .lt('start_date', nowIso)
          .order('start_date', { ascending: false })
          .limit(1),
        supabase
          .from('v_rdv_unifie')
          .select('rdv_id,source,blg_activity_id,compagnon_id,type,subject,start_date,end_date,all_day')
          .eq('numero_tiers', client.numero)
          .gte('start_date', nowIso)
          .order('start_date', { ascending: true })
          .limit(1),
        supabase
          .from('devis_transformations')
          .select('id, type_document, numero_piece_devis_origine, statut, motif, date_livraison_souhaitee, reference_chantier_demandee, created_by_name, created_at')
          .eq('numero_tiers', client.numero)
          .eq('statut', 'a_traiter'),
      ])

      if (activiteRes.error) loadErrors.push(activiteRes.error.message)
      if (devisRes.error) loadErrors.push(devisRes.error.message)
      if (actionsRes.error) loadErrors.push(actionsRes.error.message)
      if (fluxNRes.error) loadErrors.push(fluxNRes.error.message)
      if (fluxN1Res.error) loadErrors.push(fluxN1Res.error.message)
      if (contactsRes.error) loadErrors.push(contactsRes.error.message)
      if (visitePasseeRes.error) loadErrors.push(visitePasseeRes.error.message)
      if (visiteFutureRes.error) loadErrors.push(visiteFutureRes.error.message)
      if (transformationsRes.error) loadErrors.push(transformationsRes.error.message)
      if (devisConvertisBcRes.error) console.warn('[MobileClients] lecture devis->commande impossible :', devisConvertisBcRes.error.message)
      if (devisConvertisFactureRes.error) console.warn('[MobileClients] lecture devis->facture impossible :', devisConvertisFactureRes.error.message)

      const activiteRows = activiteRes.data || []
      const byType = (t: string) => activiteRows.filter((r: any) => r.type_document === t)

      const commandes = aggregateByDocument(byType('Bon de commande'), ['date_bc', 'date_piece'])
      const preparations = aggregateByDocument(byType('Préparation de livraison'), ['date_pl', 'date_piece'])
      const livraisons = aggregateByDocument(byType('Bon de livraison'), ['date_bl', 'date_piece'])
      const retours = aggregateByDocument(byType('Bon de retour'), ['date_bl', 'date_piece'])

      const numerosDevisConvertis = new Set<string>([
        ...((devisConvertisBcRes.data || []) as Array<{ numero_piece_devis: string | null }>).map((r) => safeText(r.numero_piece_devis)),
        ...((devisConvertisFactureRes.data || []) as Array<{ numero_piece_devis: string | null }>).map((r) => safeText(r.numero_piece_devis)),
      ].filter(Boolean))
      const devisNonConvertis = (devisRes.data || []).filter((r: any) => !numerosDevisConvertis.has(safeText(r.numero_piece)))
      const devis = aggregateByDocument(devisNonConvertis, ['date_devis'])

      const fluxN = Array.isArray(fluxNRes.data) ? fluxNRes.data[0] : fluxNRes.data
      const fluxN1 = Array.isArray(fluxN1Res.data) ? fluxN1Res.data[0] : fluxN1Res.data
      const blYtd = safeNumber(fluxN?.bl_ytd)
      const caYtd = safeNumber(fluxN?.ca_ytd)
      const caYtdN1 = safeNumber(fluxN1?.ca_ytd)

      const contacts: ContactRow[] = (contactsRes.data || []).map((r: any) => ({
        id: String(r.id),
        nom: [safeText(r.first_name), safeText(r.last_name)].filter(Boolean).join(' ') || safeText(r.company_name) || 'Contact',
        jobTitle: cleanJobTitle(r.job_title),
        phone: parseFirstJsonValue(r.phone),
        mail: parseFirstJsonValue(r.mail),
      }))

      const adresseRow: any = adresseRes && !('error' in adresseRes && adresseRes.error) ? adresseRes.data : null
      const adresse: AdresseClient = adresseRow && safeText(adresseRow.adresse)
        ? {
            ligne1: [safeText(adresseRow.adresse), safeText(adresseRow.complement_adresse)].filter(Boolean).join(', '),
            codePostal: safeText(adresseRow.code_postal),
            ville: safeText(adresseRow.ville),
            telephone: safeText(adresseRow.telephone),
          }
        : null
      const qualite = safeText(adresseRow?.qualite)

      let devisYtdN1 = 0
      if (monthRes.error) {
        loadErrors.push(monthRes.error.message)
      } else {
        devisYtdN1 = (monthRes.data || [])
          .filter((r: any) => Number(r.mois || 0) <= CURRENT_MONTH)
          .reduce((sum: number, r: any) => sum + safeNumber(r.devis_n1), 0)
      }

      function mapVisite(row: any): VisiteEvent | null {
        if (!row) return null
        return {
          rdvId: String(row.rdv_id ?? ''),
          source: row.source === 'compagnon' ? 'compagnon' : 'blg',
          blgActivityId: row.blg_activity_id ? String(row.blg_activity_id) : null,
          compagnonId: row.compagnon_id ? String(row.compagnon_id) : null,
          type: String(row.type ?? ''),
          subject: String(row.subject || RDV_TYPE_LABELS[String(row.type ?? '')] || 'Activité'),
          start: String(row.start_date || ''),
          end: String(row.end_date || row.start_date || ''),
          allDay: Boolean(row.all_day),
        }
      }
      const derniereVisite = mapVisite((visitePasseeRes.data || [])[0])
      const prochaineVisite = mapVisite((visiteFutureRes.data || [])[0])

      const transformationsEnCours: DevisTransformation[] = transformationsRes.error
        ? []
        : (transformationsRes.data || []).map((r: any) => ({
            id: String(r.id),
            typeDocument: r.type_document === 'commande' ? 'commande' : 'devis',
            numeroPieceDevisOrigine: String(r.numero_piece_devis_origine || ''),
            statut: String(r.statut || ''),
            motif: r.motif || null,
            dateLivraisonSouhaitee: r.date_livraison_souhaitee || null,
            referenceChantierDemandee: r.reference_chantier_demandee || null,
            createdByName: r.created_by_name || null,
            createdAt: String(r.created_at || ''),
          }))

      setDetail({
        commandes, preparations, livraisons, retours, devis,
        actions: actionsRes.error
          ? []
          : (actionsRes.data || []).map((r: any) => ({
              id: String(r.id),
              libelle: String(r.description_action || ''),
              status: String(r.status || ''),
              due_date: r.due_date || null,
              assigned_to: r.assigned_to || null,
            })),
        blYtd,
        caYtd,
        caYtdN1,
        contacts,
        adresse,
        derniereVisite,
        prochaineVisite,
        devisYtdN1,
        transformationsEnCours,
        qualite,
        loadErrors,
      })
    } catch (e) {
      console.error('[MobileClients] erreur chargement fiche client', e)
      setDetail({
        commandes: [], preparations: [], livraisons: [], retours: [], devis: [], actions: [],
        blYtd: 0, caYtd: 0, caYtdN1: 0, contacts: [], adresse: null, derniereVisite: null, prochaineVisite: null, devisYtdN1: 0,
        transformationsEnCours: [],
        qualite: '',
        loadErrors: [e instanceof Error ? e.message : String(e)],
      })
    } finally {
      setDetailLoading(false)
    }
  }

  if (selected) {
    return (
      <ClientDetailScreen
        client={selected}
        detail={detail}
        loading={detailLoading}
        currentEmail={currentEmail}
        currentName={currentName}
        onOpenStock={onOpenStock}
        onQuandLivrer={onQuandLivrer}
        onBack={() => {
          setSelected(null)
          setDetail(null)
        }}
        onActionSaved={(updated) => {
          setDetail((cur) => {
            if (!cur) return cur
            const isNowDone = updated.status === 'Terminé' || updated.status === 'Annulé'
            return {
              ...cur,
              actions: isNowDone
                ? cur.actions.filter((a) => a.id !== updated.id)
                : cur.actions.map((a) =>
                    a.id === updated.id
                      ? {
                          id: updated.id,
                          libelle: updated.description_action || '',
                          status: updated.status,
                          due_date: updated.due_date,
                          assigned_to: updated.assigned_to,
                        }
                      : a,
                  ),
            }
          })
        }}
        onTaskCreated={(created) => {
          setDetail((cur) => (cur ? { ...cur, actions: [...cur.actions, created] } : cur))
        }}
      />
    )
  }

  return (
    <div style={{ padding: '16px 3px', display: 'flex', flexDirection: 'column', gap: 14 }}>
      <input
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        placeholder="Rechercher un client (nom ou n° tiers)"
        style={{
          width: '100%',
          borderRadius: 12,
          border: '1px solid rgba(255,255,255,0.15)',
          background: 'rgba(255,255,255,0.05)',
          color: '#fff',
          padding: '12px 14px',
          fontSize: 15.5,
          outline: 'none',
        }}
      />

      <MobileCollaborateurFilter
        value={collaborateurFiltre}
        options={collaborateursDisponibles}
        loading={collaborateursLoading}
        onChange={setCollaborateurFiltre}
      />

      {/* ── Afficher / masquer les clients en sommeil (SAGE) ── */}
      <div
        style={{
          display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10,
          borderRadius: 12, border: '1px solid rgba(255,255,255,0.10)', background: 'rgba(255,255,255,0.04)',
          padding: '10px 14px',
        }}
      >
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 14, fontWeight: 600, color: '#fff' }}>💤 Clients en sommeil</div>
          <div style={{ fontSize: 11.5, color: 'rgba(255,255,255,0.45)', marginTop: 2 }}>
            {numerosEnSommeil === null
              ? 'Chargement…'
              : `${nbClientsEnSommeil} client${nbClientsEnSommeil > 1 ? 's' : ''} · ${afficherSommeil ? 'affichés' : 'masqués'}`}
          </div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={afficherSommeil}
          aria-label="Afficher les clients en sommeil"
          onClick={() => setAfficherSommeil(!afficherSommeil)}
          style={{
            width: 46, height: 27, borderRadius: 999, border: 'none', position: 'relative', flexShrink: 0,
            background: afficherSommeil ? '#A6A181' : 'rgba(255,255,255,0.15)',
          }}
        >
          <span
            style={{
              position: 'absolute', top: 2.5, left: afficherSommeil ? 21 : 2.5, width: 22, height: 22, borderRadius: '50%',
              background: '#fff', transition: 'left 0.15s ease',
            }}
          />
        </button>
      </div>

      {clientsError && (
        <div style={{ fontSize: 12.5, color: '#e0a685' }}>
          Impossible de charger la base clients (synthese_multi_clients_cache) : {clientsError}
        </div>
      )}

      {!search.trim() && (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <StatCard
              label={collaborateurFiltre ? `Clients · ${formatCollaborateurCourt(collaborateurFiltre)}` : 'Clients'}
              value={stats.total}
              hint={stats.total ? 'Toucher pour la liste' : undefined}
              onClick={stats.total ? () => setListeClientsOuverte(true) : undefined}
            />
            <StatCard label="Nouveaux (année)" value={stats.nouveaux} />
          </div>

          <div
            style={{
              borderRadius: 14,
              border: '1px solid rgba(255,255,255,0.10)',
              background: 'rgba(255,255,255,0.04)',
              padding: '14px 14px 12px',
            }}
          >
            <div
              style={{
                fontSize: 11,
                textTransform: 'uppercase',
                letterSpacing: '0.05em',
                color: 'rgba(255,255,255,0.4)',
                marginBottom: 10,
              }}
            >
              Profil CA 12MG
            </div>
            {stats.parProfil === null ? (
              <div style={{ fontSize: 12.5, color: 'rgba(255,255,255,0.35)' }}>Chargement…</div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {stats.parProfil.map((p) => (
                  <div key={p.label} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 14.5 }}>
                    <span style={{ color: 'rgba(255,255,255,0.75)' }}>{p.label}</span>
                    <span style={{ fontFamily: 'var(--font-mono)', color: '#fff' }}>{p.count}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div
            style={{
              borderRadius: 14,
              border: '1px solid rgba(255,255,255,0.10)',
              background: 'rgba(255,255,255,0.04)',
              padding: '14px 14px 12px',
            }}
          >
            <div
              style={{
                fontSize: 11,
                textTransform: 'uppercase',
                letterSpacing: '0.05em',
                color: 'rgba(255,255,255,0.4)',
                marginBottom: 10,
              }}
            >
              🔔 Alertes clients
            </div>
            {alertesClientsCounts === null ? (
              <div style={{ fontSize: 12.5, color: 'rgba(255,255,255,0.35)' }}>Chargement…</div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {(Object.keys(LABEL_ALERTE_CLIENT) as ClientAlerteType[]).map((type) => {
                  const count = alertesClientsCounts[type]
                  return (
                    <button
                      key={type}
                      type="button"
                      onClick={() => count > 0 && setAlertesClientsOuvertes(type)}
                      disabled={count === 0}
                      style={{
                        display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                        background: 'none', border: 'none', padding: '2px 0', fontSize: 14.5,
                        cursor: count > 0 ? 'pointer' : 'default',
                      }}
                    >
                      <span style={{ color: 'rgba(255,255,255,0.75)' }}>{LABEL_ALERTE_CLIENT[type]}</span>
                      <span style={{ fontFamily: 'var(--font-mono)', color: count > 0 ? '#E8A96A' : '#fff', fontWeight: count > 0 ? 700 : 400 }}>
                        {count}
                      </span>
                    </button>
                  )
                })}
              </div>
            )}
          </div>

          {/* ── Retards de paiement (fichier compta) ── */}
          <div
            onClick={() => retardsSynthese && retardsSynthese.nbClients > 0 && setRetardsListeOuverte(true)}
            style={{
              borderRadius: 14,
              border: '1px solid rgba(193,104,60,0.30)',
              background: 'rgba(193,104,60,0.08)',
              padding: '14px 14px 12px',
              cursor: retardsSynthese && retardsSynthese.nbClients > 0 ? 'pointer' : 'default',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 10 }}>
              <span style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'rgba(255,255,255,0.4)' }}>
                💶 Retards de paiement
              </span>
              {retardsSynthese?.dateExtraction && (
                <span style={{ fontSize: 10.5, color: 'rgba(255,255,255,0.35)' }}>au {formatDateFrRetard(retardsSynthese.dateExtraction)}</span>
              )}
            </div>
            {retardsSynthese === null ? (
              <div style={{ fontSize: 12.5, color: 'rgba(255,255,255,0.35)' }}>Chargement…</div>
            ) : retardsErreur ? (
              <div style={{ fontSize: 12.5, color: '#e0a685' }}>Donnée indisponible : {retardsErreur}</div>
            ) : !retardsSynthese.dateExtraction ? (
              <div style={{ fontSize: 12.5, color: 'rgba(255,255,255,0.35)' }}>Aucun fichier compta importé.</div>
            ) : retardsSynthese.nbClients === 0 ? (
              <div style={{ fontSize: 12.5, color: 'rgba(255,255,255,0.35)' }}>Aucun client en retard sur ce périmètre.</div>
            ) : (
              <>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 8 }}>
                  <span style={{ fontSize: 14.5, color: 'rgba(255,255,255,0.85)' }}>
                    <span style={{ fontFamily: 'var(--font-mono)', fontWeight: 700, color: '#E8A96A' }}>{retardsSynthese.nbClients}</span> client{retardsSynthese.nbClients > 1 ? 's' : ''}
                    {retardsSynthese.nbLitiges > 0 && <span style={{ fontSize: 12, color: 'rgba(255,255,255,0.45)' }}> · {retardsSynthese.nbLitiges} en litige</span>}
                  </span>
                  <span style={{ fontFamily: 'var(--font-mono)', fontSize: 18, fontWeight: 700, color: '#E8A96A' }}>{formatKEurRetard(retardsSynthese.total)}</span>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  {retardsSynthese.tranches.map((t) => (
                    <div key={t.key} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13.5 }}>
                      <span style={{ color: 'rgba(255,255,255,0.65)' }}>{t.label}</span>
                      <span style={{ fontFamily: 'var(--font-mono)', color: t.montant > 0 ? '#fff' : 'rgba(255,255,255,0.3)' }}>
                        {formatKEurRetard(t.montant)}
                      </span>
                    </div>
                  ))}
                </div>
                <div style={{ marginTop: 8, fontSize: 11, color: 'rgba(255,255,255,0.4)' }}>Toucher pour voir la liste des clients</div>
              </>
            )}
          </div>
        </>
      )}

      {/* ── Liste complète des clients (tap sur le compteur "Clients") ── */}
      {listeClientsOuverte && (
        <div
          style={{ position: 'fixed', inset: 0, zIndex: 240, background: 'rgba(6,10,18,0.62)', display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }}
          onClick={() => setListeClientsOuverte(false)}
        >
          <div
            style={{ width: '100%', maxWidth: 480, maxHeight: '88vh', overflowY: 'auto', background: '#141A26', borderTopLeftRadius: 20, borderTopRightRadius: 20, border: '1px solid rgba(255,255,255,0.08)', padding: '12px 18px 26px', display: 'flex', flexDirection: 'column', gap: 8 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ width: 36, height: 4, borderRadius: 2, background: 'rgba(255,255,255,0.2)', margin: '0 auto 6px' }} />
            <div style={{ fontSize: 16, fontWeight: 700, color: '#fff' }}>
              Clients{collaborateurFiltre ? ` · ${formatCollaborateurCourt(collaborateurFiltre)}` : ''}
            </div>
            <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.45)' }}>
              {clientsListe.length} client{clientsListe.length > 1 ? 's' : ''} · CA {N} : {formatMoney(listeClientsSynthese.caTotal)}
              {listeClientsSynthese.nbEnRetard > 0 && ` · 💶 ${listeClientsSynthese.nbEnRetard} en retard de paiement`}
              {filtreSansVisite && dernieresVisites && ` · 🕒 ${nbSansVisite} sans visite depuis plus d'un mois`}
            </div>

            {/* Sélecteur de tri + en-tête de colonnes (collants en haut du tiroir) */}
            <div style={{ position: 'sticky', top: -12, zIndex: 1, background: '#141A26', paddingTop: 6, paddingBottom: 6, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'flex', gap: 6, padding: 3, borderRadius: 10, background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.08)' }}>
                {([['code', 'Par code'], ['nom', 'Par nom']] as [TriListeClients, string][]).map(([valeur, libelle]) => {
                  const actif = triListeClients === valeur
                  return (
                    <button
                      key={valeur}
                      type="button"
                      onClick={() => setTriListeClients(valeur)}
                      style={{
                        flex: 1, padding: '8px', borderRadius: 8, border: 'none',
                        background: actif ? '#A6A181' : 'transparent',
                        color: actif ? '#141A26' : 'rgba(255,255,255,0.7)',
                        fontSize: 13, fontWeight: 700,
                      }}
                    >
                      {libelle}
                    </button>
                  )
                })}
              </div>
              {/* Filtre "sans visite depuis plus d'un mois" */}
              <button
                type="button"
                role="switch"
                aria-checked={filtreSansVisite}
                disabled={dernieresVisites === null}
                onClick={() => setFiltreSansVisite((v) => !v)}
                style={{
                  display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, width: '100%',
                  padding: '9px 12px', borderRadius: 10, textAlign: 'left',
                  border: `1px solid ${filtreSansVisite ? 'rgba(214,154,74,0.55)' : 'rgba(255,255,255,0.10)'}`,
                  background: filtreSansVisite ? 'rgba(214,154,74,0.16)' : 'rgba(255,255,255,0.04)',
                }}
              >
                <span style={{ minWidth: 0 }}>
                  <span style={{ display: 'block', fontSize: 13.5, fontWeight: 700, color: '#fff' }}>🕒 Sans visite depuis plus d'un mois</span>
                  <span style={{ display: 'block', fontSize: 11, color: 'rgba(255,255,255,0.45)', marginTop: 1 }}>
                    {dernieresVisites === null ? 'Chargement des visites…' : `${nbSansVisite} client${nbSansVisite > 1 ? 's' : ''} (jamais visités inclus)`}
                  </span>
                </span>
                <span
                  aria-hidden="true"
                  style={{
                    width: 42, height: 25, borderRadius: 999, position: 'relative', flexShrink: 0,
                    background: filtreSansVisite ? '#D69A4A' : 'rgba(255,255,255,0.15)',
                  }}
                >
                  <span
                    style={{
                      position: 'absolute', top: 2.5, left: filtreSansVisite ? 19.5 : 2.5, width: 20, height: 20, borderRadius: '50%',
                      background: '#fff', transition: 'left 0.15s ease',
                    }}
                  />
                </span>
              </button>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10.5, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'rgba(255,255,255,0.4)', padding: '0 12px' }}>
                <span>{triListeClients === 'code' ? 'N° · Client' : 'Client · N°'}</span>
                <span>CA {N}</span>
              </div>
            </div>

            {clientsVisibles === null ? (
              <div style={{ fontSize: 13, color: 'rgba(255,255,255,0.4)', padding: '10px 0' }}>Chargement…</div>
            ) : clientsListe.length === 0 ? (
              <div style={{ fontSize: 13, color: 'rgba(255,255,255,0.4)', padding: '10px 0' }}>
                Aucun client.
              </div>
            ) : (
              clientsListe.map((c) => {
                const retard = retardsParNumero.get(c.numero)
                return (
                  <div
                    key={`${c.numero}|${c.partKind || 'client'}|${c.collaborateur}|${c.agence}`}
                    onClick={() => void openClient(c)}
                    style={{
                      display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10,
                      borderRadius: 12,
                      border: `1px solid ${retard ? 'rgba(193,104,60,0.30)' : 'rgba(255,255,255,0.08)'}`,
                      background: retard ? 'rgba(193,104,60,0.07)' : 'rgba(255,255,255,0.03)',
                      padding: '9px 12px', cursor: 'pointer',
                    }}
                  >
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, minWidth: 0 }}>
                        {retard && (
                          <span
                            title={`Factures en retard : ${formatKEurRetard(retard.total_en_retard)}`}
                            aria-label="Factures en retard de paiement"
                            style={{ fontSize: 13, flexShrink: 0 }}
                          >
                            💶
                          </span>
                        )}
                        {triListeClients === 'code' && (
                          <span style={{ fontFamily: 'var(--font-mono)', fontSize: 13, color: 'rgba(255,255,255,0.55)', flexShrink: 0 }}>{c.numero}</span>
                        )}
                        <span style={{ fontSize: 14.5, fontWeight: 600, color: '#fff', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }}>
                          {c.nom || '(nom non renseigné)'}
                        </span>
                      </div>
                      <div style={{ fontSize: 11.5, color: 'rgba(255,255,255,0.4)', marginTop: 2 }}>
                        {triListeClients === 'nom' && <>N° {c.numero}</>}
                        {c.collaborateur && (
                          <span style={{ color: 'rgba(166,161,129,0.9)' }}>
                            {triListeClients === 'nom' ? ' ' : ''}({formatCollaborateurCourt(c.collaborateur)})
                          </span>
                        )}
                        {c.partKind && <span style={{ color: '#b9a7e6' }}> · partagé</span>}
                        {numerosEnSommeil?.has(c.numero) && <span style={{ color: '#9aa4b8' }}> · 💤 en sommeil</span>}
                        {filtreSansVisite && dernieresVisites && (() => {
                          const derniere = dernieresVisites.get(c.numero)
                          const dateTexte = derniere ? formatDateFr(normalizeDateIso(derniere.slice(0, 10))) : ''
                          return sansVisiteDepuisUnMois(c.numero) ? (
                            <span style={{ color: '#E8A96A' }}>{' · 🕒 '}{derniere ? `visite le ${dateTexte}` : 'jamais visité'}</span>
                          ) : (
                            <span style={{ color: '#8fd4a8' }}>{` · ✓ visite le ${dateTexte}`}</span>
                          )
                        })()}
                        {retard && (
                          <span style={{ color: '#e0a685' }}> · retard {formatKEurRetard(retard.total_en_retard)}{retard.en_litige ? ' · litige' : ''}</span>
                        )}
                      </div>
                    </div>
                    <div
                      style={{
                        fontFamily: 'var(--font-mono)', fontSize: 13.5, whiteSpace: 'nowrap', flexShrink: 0,
                        color: c.caYtdN > 0 ? '#fff' : c.caYtdN < 0 ? '#e0a685' : 'rgba(255,255,255,0.3)',
                      }}
                    >
                      {formatMoney(c.caYtdN)}
                    </div>
                  </div>
                )
              })
            )}

            {retardsParNumero.size > 0 && retardsSynthese?.dateExtraction && (
              <div style={{ fontSize: 11, color: 'rgba(255,255,255,0.4)', marginTop: 4 }}>
                💶 = factures en retard de paiement (situation compta au {formatDateFrRetard(retardsSynthese.dateExtraction)}).
              </div>
            )}

            <button
              type="button"
              onClick={() => setListeClientsOuverte(false)}
              style={{ marginTop: 8, padding: '12px', borderRadius: 12, border: '1px solid rgba(255,255,255,0.15)', background: 'transparent', color: 'rgba(255,255,255,0.7)', fontSize: 13, fontWeight: 600 }}
            >
              Fermer
            </button>
          </div>
        </div>
      )}

      {alertesClientsOuvertes && (
        <div
          style={{ position: 'fixed', inset: 0, zIndex: 240, background: 'rgba(6,10,18,0.62)', display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }}
          onClick={() => setAlertesClientsOuvertes(null)}
        >
          <div
            style={{ width: '100%', maxWidth: 480, maxHeight: '80vh', overflowY: 'auto', background: '#141A26', borderTopLeftRadius: 20, borderTopRightRadius: 20, border: '1px solid rgba(255,255,255,0.08)', padding: '12px 18px 26px', display: 'flex', flexDirection: 'column', gap: 10 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ width: 36, height: 4, borderRadius: 2, background: 'rgba(255,255,255,0.2)', margin: '0 auto 6px' }} />
            <div style={{ fontSize: 16, fontWeight: 700, color: '#fff' }}>{LABEL_ALERTE_CLIENT[alertesClientsOuvertes]}</div>
            <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.45)', marginBottom: 4 }}>🔔 Alertes clients</div>

            {(alertesClientsRows || []).filter((r) => r.typeAlerte === alertesClientsOuvertes).length === 0 ? (
              <div style={{ fontSize: 13, color: 'rgba(255,255,255,0.4)', padding: '10px 0' }}>Aucun client concerné.</div>
            ) : (
              (alertesClientsRows || [])
                .filter((r) => r.typeAlerte === alertesClientsOuvertes)
                .map((r) => {
                  const clientTrouve = trouverClient(r.numeroTiers)
                  return (
                    <div
                      key={r.id}
                      style={{ borderRadius: 12, border: '1px solid rgba(255,255,255,0.08)', background: 'rgba(255,255,255,0.03)', padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: 6 }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'flex-start' }}>
                        <button
                          type="button"
                          onClick={() => {
                            setAlertesClientsOuvertes(null)
                            const client: ClientRow = clientTrouve || {
                              numero: r.numeroTiers, nom: r.numeroTiers, collaborateur: '', agence: '', partKind: null, dateCreationIso: '',
                              caYtdN: 0, caYtdN1: 0, caN1: 0, ca12m: 0, band: CA_PROFILE_BANDS[0],
                              devisYtdN: 0, margePctYtdN: null, margePctYtdN1: null,
                            }
                            void openClient(client)
                          }}
                          style={{
                            textAlign: 'left', background: 'none', border: 'none', padding: 0,
                            color: '#E8A96A', fontSize: 14.5, fontWeight: 700, textDecoration: 'underline', textUnderlineOffset: 2,
                          }}
                        >
                          {clientTrouve?.nom || r.numeroTiers}
                          <span style={{ color: 'rgba(255,255,255,0.4)', fontWeight: 400, fontSize: 12 }}> (N° {r.numeroTiers})</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void terminerAlerteClient(r)}
                          style={{
                            flexShrink: 0, padding: '5px 10px', borderRadius: 999,
                            border: '1px solid rgba(63,145,66,0.4)', background: 'rgba(63,145,66,0.14)',
                            color: '#8fd4a8', fontSize: 11.5, fontWeight: 700,
                          }}
                        >
                          ✓ Terminer
                        </button>
                      </div>
                      <div style={{ fontSize: 13, color: '#fff', lineHeight: 1.4 }}>{r.description}</div>
                      <div style={{ fontSize: 11, color: 'rgba(255,255,255,0.4)' }}>Créée le {formatDateFr(normalizeDateIso(r.createdAt))}</div>
                    </div>
                  )
                })
            )}

            <button
              type="button"
              onClick={() => setAlertesClientsOuvertes(null)}
              style={{ marginTop: 8, padding: '12px', borderRadius: 12, border: '1px solid rgba(255,255,255,0.15)', background: 'transparent', color: 'rgba(255,255,255,0.7)', fontSize: 13, fontWeight: 600 }}
            >
              Fermer
            </button>
          </div>
        </div>
      )}

      {/* ── Liste des clients en retard de paiement ── */}
      {retardsListeOuverte && retardsSynthese && (
        <div
          style={{ position: 'fixed', inset: 0, zIndex: 240, background: 'rgba(6,10,18,0.62)', display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }}
          onClick={() => setRetardsListeOuverte(false)}
        >
          <div
            style={{ width: '100%', maxWidth: 480, maxHeight: '85vh', overflowY: 'auto', background: '#141A26', borderTopLeftRadius: 20, borderTopRightRadius: 20, border: '1px solid rgba(255,255,255,0.08)', padding: '12px 18px 26px', display: 'flex', flexDirection: 'column', gap: 8 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ width: 36, height: 4, borderRadius: 2, background: 'rgba(255,255,255,0.2)', margin: '0 auto 6px' }} />
            <div style={{ fontSize: 16, fontWeight: 700, color: '#fff' }}>Retards de paiement</div>
            <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.45)', marginBottom: 4 }}>
              {retardsSynthese.nbClients} clients · {formatKEurRetard(retardsSynthese.total)} · situation compta au {formatDateFrRetard(retardsSynthese.dateExtraction)}
            </div>

            {(retardsVisibles || []).map((r) => {
              const tranche = trancheLaPlusAncienne(r)
              return (
                <div
                  key={r.numero_tiers}
                  onClick={() => { setRetardsListeOuverte(false); setRetardOuvert(r) }}
                  style={{ borderRadius: 12, border: '1px solid rgba(255,255,255,0.08)', background: 'rgba(255,255,255,0.03)', padding: '10px 12px', cursor: 'pointer' }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'baseline' }}>
                    <span style={{ fontSize: 14.5, fontWeight: 600, color: '#fff', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {r.nom_tiers || r.numero_tiers}
                    </span>
                    <span style={{ fontFamily: 'var(--font-mono)', fontSize: 14, fontWeight: 700, color: '#E8A96A', whiteSpace: 'nowrap' }}>
                      {formatKEurRetard(r.total_en_retard)}
                    </span>
                  </div>
                  <div style={{ fontSize: 11.5, color: 'rgba(255,255,255,0.45)', marginTop: 3, display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                    <span>
                      N° {r.numero_tiers}
                      {r.collaborateur && <span style={{ color: 'rgba(166,161,129,0.9)' }}> ({formatCollaborateurCourt(r.collaborateur)})</span>}
                      {r.en_litige && <span style={{ color: '#e0a685' }}> · litige</span>}
                    </span>
                    {tranche && <span style={{ color: tranche.key === 'retard_plus_45' ? '#e0a685' : 'rgba(255,255,255,0.6)', whiteSpace: 'nowrap' }}>{tranche.court}</span>}
                  </div>
                </div>
              )
            })}

            <button
              type="button"
              onClick={() => setRetardsListeOuverte(false)}
              style={{ marginTop: 8, padding: '12px', borderRadius: 12, border: '1px solid rgba(255,255,255,0.15)', background: 'transparent', color: 'rgba(255,255,255,0.7)', fontSize: 13, fontWeight: 600 }}
            >
              Fermer
            </button>
          </div>
        </div>
      )}

      {retardOuvert && (
        <MobileDetailSheet
          title={retardOuvert.nom_tiers || retardOuvert.numero_tiers}
          subtitle={`Retards de paiement · ${formatKEurRetard(retardOuvert.total_en_retard)}${trancheLaPlusAncienne(retardOuvert) ? ` · ${trancheLaPlusAncienne(retardOuvert)!.label.toLowerCase()}` : ''}`}
          fields={champsDetailRetard(retardOuvert)}
          footer={
            <button
              type="button"
              onClick={() => ouvrirClientDepuisRetard(retardOuvert)}
              style={{
                display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
                padding: '13px', borderRadius: 12, border: '1px solid rgba(75,146,172,0.4)',
                background: 'rgba(75,146,172,0.14)', color: '#8FC7DA', fontSize: 14, fontWeight: 700,
              }}
            >
              👤 Ouvrir la fiche client
            </button>
          }
          onClose={() => { setRetardOuvert(null); setRetardsListeOuverte(true) }}
        />
      )}

      {search.trim() && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {clientsVisibles === null ? (
            <div style={{ fontSize: 13, color: 'rgba(255,255,255,0.4)' }}>Chargement…</div>
          ) : results.length === 0 ? (
            <div style={{ fontSize: 13, color: 'rgba(255,255,255,0.4)' }}>
              Aucun client trouvé{collaborateurFiltre ? ` pour ${collaborateurFiltre}` : ''}.
            </div>
          ) : (
            results.map((c) => (
              <button
                key={c.numero}
                onClick={() => openClient(c)}
                style={{
                  textAlign: 'left',
                  borderRadius: 12,
                  border: '1px solid rgba(255,255,255,0.10)',
                  background: 'rgba(255,255,255,0.04)',
                  padding: '11px 13px',
                  color: '#fff',
                }}
              >
                <div style={{ fontSize: 15.5, fontWeight: 600 }}>{c.nom || '(nom non renseigné)'}</div>
                <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.4)', marginTop: 2 }}>
                  N° {c.numero}
                  {c.collaborateur && <span style={{ color: 'rgba(166,161,129,0.9)' }}> ({formatCollaborateurCourt(c.collaborateur)})</span>}
                  {c.partKind && <span style={{ color: '#b9a7e6' }}> · partagé</span>}
                  {numerosEnSommeil?.has(c.numero) && <span style={{ color: '#9aa4b8' }}> · 💤 en sommeil</span>}
                </div>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  )
}

function StatCard({ label, value, hint, onClick }: { label: string; value: number | null; hint?: string; onClick?: () => void }) {
  return (
    <div
      onClick={onClick}
      role={onClick ? 'button' : undefined}
      style={{
        borderRadius: 14,
        border: `1px solid ${onClick ? 'rgba(166,161,129,0.30)' : 'rgba(255,255,255,0.10)'}`,
        background: 'rgba(255,255,255,0.04)',
        padding: '12px 14px',
        cursor: onClick ? 'pointer' : 'default',
      }}
    >
      <div style={{ fontSize: 10.5, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'rgba(255,255,255,0.4)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
        {label}
      </div>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 6, marginTop: 4 }}>
        <span style={{ fontFamily: 'var(--font-mono)', fontSize: 23, fontWeight: 600, color: '#fff' }}>
          {value === null ? '—' : value}
        </span>
        {onClick && <span style={{ fontSize: 16, color: 'rgba(255,255,255,0.35)' }}>›</span>}
      </div>
      {hint && <div style={{ fontSize: 10.5, color: 'rgba(255,255,255,0.35)', marginTop: 2 }}>{hint}</div>}
    </div>
  )
}

function EvolLine({ value, n1, isPoints }: { value: number | null; n1: number | null; isPoints?: boolean }) {
  if (value === null || n1 === null) return <span style={{ color: 'rgba(255,255,255,0.4)' }}>N-1 : —</span>
  const delta = isPoints ? value - n1 : n1 ? ((value - n1) / Math.abs(n1)) * 100 : null
  return (
    <>
      {delta !== null && (
        <span style={{ color: delta >= 0 ? '#8fd4a8' : '#e0a685', fontWeight: 600 }}>
          {delta >= 0 ? '▲' : '▼'} {Math.abs(delta).toFixed(1)}{isPoints ? ' pts' : '%'}
        </span>
      )}
      <span style={{ color: 'rgba(255,255,255,0.4)' }}>
        {' '}N-1 : {isPoints ? `${n1.toFixed(1)} %` : formatMoney(n1)}
      </span>
    </>
  )
}

function ClientDetailScreen({
  client, detail, loading, currentEmail, currentName, onBack, onActionSaved, onTaskCreated, onOpenStock, onQuandLivrer,
}: {
  client: ClientRow
  detail: ClientDetail | null
  loading: boolean
  currentEmail: string
  currentName: string
  onBack: () => void
  onActionSaved: (updated: TaskRow) => void
  onTaskCreated: (created: ActionRow) => void
  onOpenStock?: (reference: string, designation: string) => void
  onQuandLivrer?: (numeroDevis: string) => void
}) {
  const [openDetail, setOpenDetail] = useState<{ title: string; subtitle?: string; fields: DetailField[]; footer?: React.ReactNode } | null>(null)
  const [openTask, setOpenTask] = useState<TaskRow | null>(null)
  const [contactsOuverts, setContactsOuverts] = useState(false)
  const [navigationVers, setNavigationVers] = useState<{ adresse: string; lat?: number | null; lon?: number | null } | null>(null)
  const [appelVers, setAppelVers] = useState<string | null>(null)
  const [nouvelleTacheOuverte, setNouvelleTacheOuverte] = useState(false)
  const [nouveauRdvOuvert, setNouveauRdvOuvert] = useState(false)
  const [devisATraiter, setDevisATraiter] = useState<DocAgrege | null>(null)
  const [transformationsOuvertes, setTransformationsOuvertes] = useState(false)
  const [transformations, setTransformations] = useState<DevisTransformation[] | null>(null)
  const [transformationsLoading, setTransformationsLoading] = useState(false)
  const [commandeAModifier, setCommandeAModifier] = useState<DocAgrege | null>(null)

  // ÉVOLUTION (2026-09-10) : retards de paiement réels du client (dernier
  // fichier compta importé). undefined = chargement, null = rien en retard.
  const [retardClient, setRetardClient] = useState<RetardPaiementClient | null | undefined>(undefined)

  useEffect(() => {
    let cancelled = false
    setRetardClient(undefined)
    fetchRetardsPaiementClient(client.numero)
      .then((r) => { if (!cancelled) setRetardClient(r && r.total_en_retard > 0 ? r : null) })
      .catch((e) => { console.warn('[MobileClients] retard de paiement client indisponible :', e); if (!cancelled) setRetardClient(null) })
    return () => { cancelled = true }
  }, [client.numero])

  const transformationsParPiece = useMemo(() => {
    const map: Record<string, DevisTransformation> = {}
    for (const t of detail?.transformationsEnCours || []) {
      map[t.numeroPieceDevisOrigine] = t
    }
    return map
  }, [detail?.transformationsEnCours])

  const [alertesConfig, setAlertesConfig] = useState<{
    min_appels_visites_mois: number | null
    max_jours_sans_devis: number | null
    max_jours_sans_commande: number | null
  } | null>(null)
  const [alertesSaving, setAlertesSaving] = useState(false)
  const [alertesSaved, setAlertesSaved] = useState(false)
  const [alertesOuvertes, setAlertesOuvertes] = useState(false)

  useEffect(() => {
    let cancelled = false
    async function charger() {
      setAlertesConfig(null)
      const { data, error } = await supabase.rpc('get_client_alertes_config', { p_numero_tiers: client.numero })
      if (cancelled) return
      if (error) {
        console.warn('[MobileClients] lecture alertes config impossible :', error.message)
        setAlertesConfig({ min_appels_visites_mois: null, max_jours_sans_devis: null, max_jours_sans_commande: null })
        return
      }
      const row = Array.isArray(data) ? data[0] : data
      setAlertesConfig({
        min_appels_visites_mois: row?.min_appels_visites_mois ?? null,
        max_jours_sans_devis: row?.max_jours_sans_devis ?? null,
        max_jours_sans_commande: row?.max_jours_sans_commande ?? null,
      })
    }
    void charger()
    return () => { cancelled = true }
  }, [client.numero])

  async function enregistrerAlertesConfig() {
    if (!alertesConfig) return
    setAlertesSaving(true)
    setAlertesSaved(false)
    try {
      const { error } = await supabase.rpc('upsert_client_alertes_config', {
        p_numero_tiers: client.numero,
        p_min_appels_visites_mois: alertesConfig.min_appels_visites_mois,
        p_max_jours_sans_devis: alertesConfig.max_jours_sans_devis,
        p_max_jours_sans_commande: alertesConfig.max_jours_sans_commande,
        p_updated_by_email: currentEmail || null,
      })
      if (error) throw error
      setAlertesSaved(true)
      window.setTimeout(() => setAlertesSaved(false), 2000)
    } catch (e) {
      console.error('[MobileClients] échec enregistrement alertes config', e)
    } finally {
      setAlertesSaving(false)
    }
  }

  const [tachesTermineesOuvertes, setTachesTermineesOuvertes] = useState(false)
  const [tachesTerminees, setTachesTerminees] = useState<TacheTermineeRow[] | null>(null)
  const [tachesTermineesLoading, setTachesTermineesLoading] = useState(false)

  async function ouvrirTachesTerminees() {
    setTachesTermineesOuvertes(true)
    setTachesTermineesLoading(true)
    const depuis = new Date()
    depuis.setMonth(depuis.getMonth() - 6)
    const { data, error } = await supabase
      .from('todo_actions')
      .select('id, description_action, due_date, assigned_to, updated_at')
      .eq('numero_tiers', client.numero)
      .eq('status', 'Terminé')
      .gte('updated_at', depuis.toISOString())
      .order('updated_at', { ascending: false })
      .limit(100)
    setTachesTermineesLoading(false)
    if (error) {
      console.error('[MobileClients] erreur chargement tâches terminées', error)
      setTachesTerminees([])
      return
    }
    setTachesTerminees(
      (data || []).map((r: any) => ({
        id: String(r.id),
        libelle: String(r.description_action || ''),
        dueDate: r.due_date || null,
        updatedAt: String(r.updated_at || ''),
        assignedTo: r.assigned_to || null,
      })),
    )
  }

  async function ouvrirTransformations() {
    setTransformationsOuvertes(true)
    setTransformationsLoading(true)
    const { data, error } = await supabase
      .from('devis_transformations')
      .select('id, type_document, numero_piece_devis_origine, statut, motif, date_livraison_souhaitee, reference_chantier_demandee, created_by_name, created_at')
      .eq('numero_tiers', client.numero)
      .order('created_at', { ascending: false })
      .limit(50)
    setTransformationsLoading(false)
    if (error) {
      console.error('[MobileClients] erreur chargement devis_transformations', error)
      setTransformations([])
      return
    }
    setTransformations(
      (data || []).map((r: any) => ({
        id: String(r.id),
        typeDocument: r.type_document === 'commande' ? 'commande' : 'devis',
        numeroPieceDevisOrigine: String(r.numero_piece_devis_origine || ''),
        statut: String(r.statut || ''),
        motif: r.motif || null,
        dateLivraisonSouhaitee: r.date_livraison_souhaitee || null,
        referenceChantierDemandee: r.reference_chantier_demandee || null,
        createdByName: r.created_by_name || null,
        createdAt: String(r.created_at || ''),
      })),
    )
  }

  async function openTransformationDetail(t: DevisTransformation) {
    async function marquerTransforme() {
      const { error: err } = await supabase
        .from('devis_transformations')
        .update({ statut: 'transforme', updated_at: new Date().toISOString() })
        .eq('id', t.id)
      if (err) {
        window.alert(err.message)
        return
      }
      setOpenDetail(null)
      setTransformations((cur) => (cur ? cur.map((x) => (x.id === t.id ? { ...x, statut: 'transforme' } : x)) : cur))
    }
    const statutLabel = t.statut === 'transforme' ? '✅ Transformé' : t.statut === 'annule' ? '✖ Annulé' : '⏳ À traiter'
    const footerMarquer = t.statut === 'a_traiter' ? (
      <button
        type="button"
        onClick={() => void marquerTransforme()}
        style={{ padding: '13px', borderRadius: 12, border: 'none', background: '#A6A181', color: '#141A26', fontSize: 14, fontWeight: 700 }}
      >
        ✓ Marquer comme traité
      </button>
    ) : undefined

    if (t.typeDocument === 'commande') {
      setOpenDetail({
        title: `Modification de commande — ${t.numeroPieceDevisOrigine}`,
        subtitle: `${statutLabel}${t.motif ? ` · ${t.motif}` : ''}`,
        fields: [
          { label: 'Nouvelle date de livraison souhaitée', value: t.dateLivraisonSouhaitee ? formatDateFr(t.dateLivraisonSouhaitee) : '—' },
          { label: 'Nouvelle référence chantier', value: t.referenceChantierDemandee || '—' },
          { label: 'Demandé par', value: [t.createdByName, formatDateFr(normalizeDateIso(t.createdAt))].filter(Boolean).join(' · ') || '—' },
        ],
        footer: footerMarquer,
      })
      return
    }

    const { data, error } = await supabase
      .from('devis_transformation_lignes')
      .select('id, numero_ligne, origine, reference_article, designation, quantite, montant_ht, taux_remise')
      .eq('transformation_id', t.id)
      .order('numero_ligne', { ascending: true })
    if (error) {
      console.error('[MobileClients] erreur chargement devis_transformation_lignes', error)
    }
    const lignes: DevisTransformationLigne[] = (data || []).map((r: any) => ({
      id: String(r.id),
      numeroLigne: r.numero_ligne === null || r.numero_ligne === undefined ? null : Number(r.numero_ligne),
      origine: r.origine,
      referenceArticle: String(r.reference_article || ''),
      designation: String(r.designation || ''),
      quantite: r.quantite === null || r.quantite === undefined ? null : safeNumber(r.quantite),
      montantHt: r.montant_ht === null || r.montant_ht === undefined ? null : safeNumber(r.montant_ht),
      tauxRemise: r.taux_remise === null || r.taux_remise === undefined ? null : safeNumber(r.taux_remise),
    }))
    const labelOrigine: Record<string, string> = { conservee: 'Conservée', supprimee: 'À supprimer', nouvelle: 'Nouvelle' }
    setOpenDetail({
      title: `Devis à transformer en CDC — ${t.numeroPieceDevisOrigine}`,
      subtitle: `${statutLabel}${t.motif ? ` · ${t.motif}` : ''}`,
      fields: lignes.map((l) => ({
        label: `${l.numeroLigne ? `L${l.numeroLigne} · ` : ''}[${labelOrigine[l.origine] || l.origine}] ${l.referenceArticle || '—'}${l.designation ? ` — ${l.designation}` : ''}`,
        value: [
          l.quantite !== null ? `Qté ${l.quantite}` : null,
          l.tauxRemise !== null ? `Remise ${l.tauxRemise}%` : null,
          l.montantHt !== null ? formatMoney(l.montantHt) : null,
        ].filter(Boolean).join(' · ') || '—',
      })),
      footer: footerMarquer,
    })
  }

  function openActionDetail(a: ActionRow) {
    setOpenTask({
      id: a.id,
      description_action: a.libelle,
      status: a.status,
      due_date: a.due_date,
      numero_tiers: client.numero,
      assigned_to: a.assigned_to,
    })
  }

  async function openDocDetail(d: DocAgrege, type: string) {
    const enCours = transformationsParPiece[d.numeroPiece]
    const estDevisAvecTraitement = type === 'Devis' && enCours && enCours.typeDocument === 'devis'
    const estCommandeAvecTraitement = type === 'Bon de commande' && enCours && enCours.typeDocument === 'commande'

    let lignesTraitement: DevisTransformationLigne[] = []
    if (estDevisAvecTraitement) {
      const { data } = await supabase
        .from('devis_transformation_lignes')
        .select('id, numero_ligne, origine, reference_article, designation, quantite, montant_ht, taux_remise')
        .eq('transformation_id', enCours!.id)
        .order('numero_ligne', { ascending: true })
      lignesTraitement = (data || []).map((r: any) => ({
        id: String(r.id),
        numeroLigne: r.numero_ligne === null || r.numero_ligne === undefined ? null : Number(r.numero_ligne),
        origine: r.origine,
        referenceArticle: String(r.reference_article || ''),
        designation: String(r.designation || ''),
        quantite: r.quantite === null || r.quantite === undefined ? null : safeNumber(r.quantite),
        montantHt: r.montant_ht === null || r.montant_ht === undefined ? null : safeNumber(r.montant_ht),
        tauxRemise: r.taux_remise === null || r.taux_remise === undefined ? null : safeNumber(r.taux_remise),
      }))
    }
    const lignesSupprimees = lignesTraitement.filter((l) => l.origine === 'supprimee')
    const lignesNouvelles = lignesTraitement.filter((l) => l.origine === 'nouvelle')

    const champArticle = (l: { reference_article: string; designation: string; quantite: number; montant_ht: number }): DetailField => {
      const supprimee = lignesSupprimees.some((s) => s.referenceArticle === l.reference_article && s.designation === l.designation)
      return {
        label: `${supprimee ? '🗑 ' : ''}${l.reference_article || '—'}${l.designation ? ` — ${l.designation}` : ''}`,
        value: `${l.quantite} × ${formatMoney(l.montant_ht)}${supprimee ? ' · à supprimer' : ''}`,
        onClick: onOpenStock && l.reference_article ? () => onOpenStock(l.reference_article, l.designation) : undefined,
      }
    }

    // ÉVOLUTION (2026-09-28) : pour un devis, les lignes sont relues dans
    // l'ordre SAGE (DL_Ligne) avec les lignes de commentaire, via le RPC
    // get_devis_lignes_structure (sage.devis_lignes_structure, alimentée
    // par l'export Devis_lignes_structure). Commentaires -> intertitres,
    // lignes vides et « Numéro de série : » vides masquées, numéro de série
    // renseigné -> note sous l'article. Si la structure n'est pas (encore)
    // disponible pour ce devis, on garde l'affichage historique d.lignes.
    let champsLignes: DetailField[] = d.lignes.map(champArticle)
    if (type === 'Devis') {
      const { data: structure, error: structureError } = await supabase
        .rpc('get_devis_lignes_structure', { p_numero_piece: d.numeroPiece })
      if (structureError) {
        console.warn('[MobileClients] structure devis indisponible :', structureError.message)
      } else if (Array.isArray(structure) && structure.length > 0) {
        const reconstruits: DetailField[] = []
        for (const r of structure as Array<Record<string, any>>) {
          const ref = safeText(r.ar_ref).trim()
          const design = safeText(r.dl_design).trim()
          const serie = design.match(/^num[ée]ro\s+de\s+s[ée]rie\s*:?\s*(.*)$/i)
          if (serie || ref.toUpperCase().startsWith('NUMEROSERIE')) {
            const valeurSerie = (serie ? serie[1] : '').trim()
            if (valeurSerie) reconstruits.push({ kind: 'note', label: 'N° de série :', value: valeurSerie })
            continue
          }
          if (!ref) {
            const texte = design.replace(/^[-–—\s]+|[-–—\s]+$/g, '').trim()
            if (texte) reconstruits.push({ kind: 'section', label: texte, value: '' })
            continue
          }
          reconstruits.push(champArticle({
            reference_article: ref,
            designation: design,
            quantite: safeNumber(r.dl_qte),
            montant_ht: safeNumber(r.dl_montantht),
          }))
        }
        champsLignes = reconstruits
      }
    }

    const champsBase: DetailField[] = [
      { label: 'Date', value: formatDateFr(d.date) },
      { label: 'Référence chantier', value: d.reference || '—' },
      { label: 'Montant total HT', value: formatMoney(d.montantHt) },
      ...champsLignes,
      ...lignesNouvelles.map((l) => ({
        label: `➕ ${l.referenceArticle || '—'}${l.designation ? ` — ${l.designation}` : ''}`,
        value: [
          l.quantite !== null ? `Qté ${l.quantite}` : null,
          l.tauxRemise !== null ? `Remise ${l.tauxRemise}%` : null,
          'nouvelle ligne',
        ].filter(Boolean).join(' · '),
      })),
    ]

    if (estCommandeAvecTraitement) {
      champsBase.push(
        { label: 'Nouvelle date de livraison souhaitée', value: enCours!.dateLivraisonSouhaitee ? formatDateFr(enCours!.dateLivraisonSouhaitee) : '—' },
        { label: 'Nouvelle référence chantier demandée', value: enCours!.referenceChantierDemandee || '—' },
      )
    }

    // ÉVOLUTION (2026-11-23, Arnaud) : sur un devis, bouton « À quelle date puis-je
    // livrer ? » -> écran « Quand puis-je livrer ? » empilé avec ce devis déjà chargé
    // (rien à ressaisir) ; la fenêtre du devis reste ouverte en dessous, « ← Retour »
    // y ramène.
    const boutonQuandLivrer = type === 'Devis' && onQuandLivrer ? (
      <button
        type="button"
        onClick={() => onQuandLivrer(d.numeroPiece)}
        style={{
          display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
          padding: '13px', borderRadius: 12, border: '1px solid rgba(193,104,60,0.55)',
          background: 'rgba(193,104,60,0.2)', color: '#F0A27A', fontSize: 14, fontWeight: 700,
        }}
      >
        🚚 À quelle date puis-je livrer ?
      </button>
    ) : null

    let footer: React.ReactNode | undefined
    if (estDevisAvecTraitement || estCommandeAvecTraitement) {
      footer = (
        <button
          type="button"
          onClick={() => { setOpenDetail(null); void openTransformationDetail(enCours!) }}
          style={{
            display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
            padding: '13px', borderRadius: 12, border: '1px solid rgba(75,146,172,0.4)',
            background: 'rgba(75,146,172,0.14)', color: '#8FC7DA', fontSize: 14, fontWeight: 700,
          }}
        >
          👁 Voir le traitement en cours
        </button>
      )
    } else if (type === 'Devis') {
      footer = (
        <button
          type="button"
          onClick={() => { setOpenDetail(null); setDevisATraiter(d) }}
          style={{
            display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
            padding: '13px', borderRadius: 12, border: '1px solid rgba(230,159,74,0.4)',
            background: 'rgba(230,159,74,0.14)', color: '#E8A96A', fontSize: 14, fontWeight: 700,
          }}
        >
          🔧 Traiter ce devis (décision client)
        </button>
      )
    } else if (type === 'Bon de commande') {
      footer = (
        <button
          type="button"
          onClick={() => { setOpenDetail(null); setCommandeAModifier(d) }}
          style={{
            display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
            padding: '13px', borderRadius: 12, border: '1px solid rgba(75,146,172,0.4)',
            background: 'rgba(75,146,172,0.14)', color: '#8FC7DA', fontSize: 14, fontWeight: 700,
          }}
        >
          📅 Modifier livraison / référence chantier
        </button>
      )
    }

    if (boutonQuandLivrer) {
      footer = (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {boutonQuandLivrer}
          {footer}
        </div>
      )
    }

    setOpenDetail({
      title: d.numeroPiece || '(sans numéro)',
      subtitle: `${type} · ${formatMoney(d.montantHt)}`,
      fields: champsBase,
      footer,
    })
  }

  function openContactsDetail() {
    setContactsOuverts(true)
  }

  function openVisiteDetail(v: VisiteEvent) {
    const startDate = v.start ? new Date(v.start) : null
    const endDate = v.end ? new Date(v.end) : null
    const fmtTime = (d: Date | null) => (d ? d.toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '')
    const activityId = v.source === 'compagnon' ? v.compagnonId : v.blgActivityId
    setOpenDetail({
      title: v.subject,
      subtitle: `${RDV_TYPE_LABELS[v.type] || v.type || 'Activité'}${v.source === 'compagnon' ? ' · RDV compagnon' : ''}`,
      fields: [
        { label: 'Client', value: `${client.nom} (${client.numero})` },
        { label: 'Début', value: v.allDay ? (startDate ? startDate.toLocaleDateString('fr-FR') : '') : fmtTime(startDate) },
        { label: 'Fin', value: v.allDay ? (endDate ? endDate.toLocaleDateString('fr-FR') : '') : fmtTime(endDate) },
        { label: 'Toute la journée', value: v.allDay ? 'Oui' : 'Non' },
      ],
      footer: (
        <VoiceReportButtons
          numeroTiers={client.numero}
          clientNom={client.nom}
          rdvActivityId={activityId}
          rdvLabel={v.subject}
          userEmail={currentEmail}
          userName={currentName}
        />
      ),
    })
  }

  /** Fiche complète des retards de paiement (toutes les colonnes du fichier compta). */
  function openRetardDetail() {
    if (!retardClient) return
    const tranche = trancheLaPlusAncienne(retardClient)
    setOpenDetail({
      title: 'Retards de paiement',
      subtitle: `${formatKEurRetard(retardClient.total_en_retard)}${tranche ? ` · ${tranche.label.toLowerCase()}` : ''} · situation au ${formatDateFrRetard(retardClient.date_extraction)}`,
      fields: champsDetailRetard(retardClient),
    })
  }

  const retardTranche = trancheLaPlusAncienne(retardClient || null)

  return (
    <div style={{ display: 'flex', flexDirection: 'column' }}>
      <button
        onClick={onBack}
        style={{
          alignSelf: 'flex-start',
          margin: '12px 0 4px 10px',
          border: '1px solid rgba(255,255,255,0.18)',
          borderRadius: 9,
          padding: '6px 11px',
          fontSize: 12.5,
          color: 'rgba(255,255,255,0.75)',
          background: 'transparent',
        }}
      >
        ← Recherche
      </button>

      <div style={{ padding: '16px 3px', display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div>
          {/* ÉVOLUTION (2026-09-28) : pastille "Qualité" SAGE, en haut à droite au-dessus des boutons */}
          {!loading && detail?.qualite && (
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 6 }}>
              <PastilleQualite qualite={detail.qualite} />
            </div>
          )}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
              <div style={{ fontSize: 20, fontWeight: 700, color: '#fff' }}>{client.nom || '(nom non renseigné)'}</div>
              {/* ÉVOLUTION (2026-09-28) : note libre du client (même note que SMC / Vision client) */}
              <ClientNoteButton numeroTiers={client.numero} clientNom={client.nom} variant="dark" size={22} />
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              {!loading && detail && (
                <button
                  onClick={openContactsDetail}
                  style={{
                    display: 'inline-flex', alignItems: 'center', gap: 4, borderRadius: 999,
                    border: '1px solid rgba(255,255,255,0.15)', background: 'rgba(255,255,255,0.06)',
                    color: 'rgba(255,255,255,0.75)', fontSize: 12, fontWeight: 600, padding: '3px 9px',
                    cursor: 'pointer',
                  }}
                >
                  👤 {detail.contacts.length}
                </button>
              )}
              {!loading && detail && detail.adresse && (
                <button
                  onClick={() => setNavigationVers({
                    adresse: [detail.adresse!.ligne1, detail.adresse!.codePostal, detail.adresse!.ville].filter(Boolean).join(', '),
                  })}
                  style={{
                    display: 'inline-flex', alignItems: 'center', gap: 4, borderRadius: 999,
                    border: '1px solid rgba(75,146,172,0.3)', background: 'rgba(75,146,172,0.12)',
                    color: '#8FC7DA', fontSize: 12, fontWeight: 600, padding: '3px 9px',
                    cursor: 'pointer',
                  }}
                >
                  📍 Adresse
                </button>
              )}
              <button
                type="button"
                onClick={() => setNouvelleTacheOuverte(true)}
                style={{
                  display: 'inline-flex', alignItems: 'center', gap: 4, borderRadius: 999,
                  border: '1px solid rgba(63,145,66,0.35)', background: 'rgba(63,145,66,0.12)',
                  color: '#8fd4a8', fontSize: 12, fontWeight: 700, padding: '3px 9px',
                  cursor: 'pointer',
                }}
              >
                + Tâche
              </button>
              <button
                type="button"
                onClick={() => setNouveauRdvOuvert(true)}
                style={{
                  display: 'inline-flex', alignItems: 'center', gap: 4, borderRadius: 999,
                  border: '1px solid rgba(75,146,172,0.35)', background: 'rgba(75,146,172,0.12)',
                  color: '#8FC7DA', fontSize: 12, fontWeight: 700, padding: '3px 9px',
                  cursor: 'pointer',
                }}
              >
                + RDV
              </button>
            </div>
          </div>
          <div style={{ fontSize: 12.5, color: 'rgba(255,255,255,0.4)', marginTop: 2 }}>
            N° {client.numero}
            {client.collaborateur && <span style={{ color: 'rgba(166,161,129,0.9)' }}> ({formatCollaborateurCourt(client.collaborateur)})</span>}
            {client.partKind && (
              <span style={{ color: '#b9a7e6' }}>
                {' '}· client partagé : montants limités {client.partKind === 'collab' ? `aux pièces de ${formatCollaborateurCourt(client.collaborateur)}` : `à l'agence ${client.agence}`}
              </span>
            )}
          </div>
        </div>

        {detail && detail.loadErrors.length > 0 && (
          <div style={{ fontSize: 12, color: '#e0a685' }}>
            {detail.loadErrors.join(' · ')}
          </div>
        )}

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          <MiniCard
            label="Dernière visite"
            value={loading ? '…' : detail?.derniereVisite ? formatDateFr(detail.derniereVisite.start.slice(0, 10)) : 'Non renseigné'}
            onClick={detail?.derniereVisite ? () => openVisiteDetail(detail.derniereVisite!) : undefined}
          />
          <MiniCard
            label="Prochaine visite"
            value={loading ? '…' : detail?.prochaineVisite ? formatDateFr(detail.prochaineVisite.start.slice(0, 10)) : 'Non renseigné'}
            onClick={detail?.prochaineVisite ? () => openVisiteDetail(detail.prochaineVisite!) : undefined}
          />
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          <StatMini label="CA depuis le 1er janvier (avoirs inclus)" value={loading || !detail ? '…' : formatMoney(detail.caYtd)}>
            {loading || !detail ? <span style={{ color: 'rgba(255,255,255,0.4)' }}>…</span> : <EvolLine value={detail.caYtd} n1={detail.caYtdN1} />}
          </StatMini>
          <StatMini label="Devis depuis le 1er janvier" value={formatMoney(client.devisYtdN)}>
            {loading || !detail ? <span style={{ color: 'rgba(255,255,255,0.4)' }}>…</span> : <EvolLine value={client.devisYtdN} n1={detail.devisYtdN1} />}
          </StatMini>
        </div>

        <StatMini label="BL depuis le 1er janvier" value={loading || !detail ? '…' : formatMoney(detail.blYtd)} />

        {/* ── Retards de paiement (fichier compta) ── */}
        <div
          onClick={retardClient ? openRetardDetail : undefined}
          style={{
            borderRadius: 14,
            border: `1px solid ${retardClient ? 'rgba(193,104,60,0.35)' : 'rgba(255,255,255,0.10)'}`,
            background: retardClient ? 'rgba(193,104,60,0.10)' : 'rgba(255,255,255,0.04)',
            padding: '12px 13px',
            cursor: retardClient ? 'pointer' : 'default',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
            <span style={{ fontSize: 10.5, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'rgba(255,255,255,0.4)' }}>
              💶 Retards de paiement
            </span>
            {retardClient && (
              <span style={{ fontSize: 10.5, color: 'rgba(255,255,255,0.35)' }}>au {formatDateFrRetard(retardClient.date_extraction)}</span>
            )}
          </div>
          <div style={{ fontFamily: 'var(--font-mono)', fontSize: 20, fontWeight: 700, color: retardClient ? '#E8A96A' : '#8fd4a8', marginTop: 4 }}>
            {retardClient === undefined ? '…' : retardClient ? formatMoney(retardClient.total_en_retard) : formatMoney(0)}
          </div>
          {retardClient === null && (
            <div style={{ marginTop: 4, fontSize: 11.5, color: 'rgba(255,255,255,0.4)' }}>Aucun retard dans le dernier fichier compta.</div>
          )}
          {retardClient && (
            <div style={{ marginTop: 6, fontSize: 12, display: 'flex', flexDirection: 'column', gap: 3 }}>
              {retardTranche && <div style={{ color: '#e0a685', fontWeight: 600 }}>{retardTranche.label}</div>}
              {TRANCHES_RETARD.filter((t) => retardClient[t.key] > 0).map((t) => (
                <div key={t.key} style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: 'rgba(255,255,255,0.6)' }}>{t.court}</span>
                  <span style={{ fontFamily: 'var(--font-mono)', color: '#fff' }}>{formatMoney(retardClient[t.key])}</span>
                </div>
              ))}
              {retardClient.en_litige && <div style={{ color: '#e0a685' }}>⚠ En litige{retardClient.intitule_litige ? ` · ${retardClient.intitule_litige}` : ''}</div>}
              {retardClient.niveau_relance && (
                <div style={{ color: 'rgba(255,255,255,0.45)', fontSize: 11.5 }}>
                  Relance {retardClient.niveau_relance}{retardClient.effectue_le ? ` le ${formatDateFrRetard(retardClient.effectue_le)}` : ''}
                </div>
              )}
              <div style={{ fontSize: 11, color: 'rgba(255,255,255,0.4)', marginTop: 2 }}>Toucher pour le détail compta (promesses, commentaires…)</div>
            </div>
          )}
        </div>

        <div
          style={{
            borderRadius: 14, border: '1px solid rgba(255,255,255,0.10)', background: 'rgba(255,255,255,0.04)',
            padding: '12px 13px',
          }}
        >
          <div style={{ fontSize: 10.5, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'rgba(255,255,255,0.4)' }}>
            Marge depuis le 1er janvier
          </div>
          <div style={{ fontFamily: 'var(--font-mono)', fontSize: 20, fontWeight: 700, color: '#fff', marginTop: 4 }}>
            {client.margePctYtdN === null ? '—' : `${client.margePctYtdN.toFixed(1)} %`}
          </div>
          <div style={{ marginTop: 5, fontSize: 11.5 }}>
            <EvolLine value={client.margePctYtdN} n1={client.margePctYtdN1} isPoints />
          </div>
        </div>

        <div
          style={{
            borderRadius: 14, border: '1px solid rgba(255,255,255,0.10)', background: 'rgba(255,255,255,0.04)',
            padding: '12px 13px',
          }}
        >
          <div
            onClick={() => setAlertesOuvertes((cur) => !cur)}
            style={{
              display: 'flex', alignItems: 'center', justifyContent: 'space-between', cursor: 'pointer',
              marginBottom: alertesOuvertes ? 8 : 0,
            }}
          >
            <span style={{ fontSize: 10.5, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'rgba(255,255,255,0.4)' }}>
              🔔 Alertes de suivi
            </span>
            <span style={{ fontSize: 11, color: 'rgba(255,255,255,0.4)', transform: alertesOuvertes ? 'rotate(180deg)' : 'none', transition: 'transform 0.15s' }}>
              ▾
            </span>
          </div>
          {alertesOuvertes && (
            !alertesConfig ? (
              <div style={{ fontSize: 12.5, color: 'rgba(255,255,255,0.35)' }}>Chargement…</div>
            ) : (
              <>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
                  <AlerteSeuilField
                    label="Nb d'appels/visites min par mois"
                    value={alertesConfig.min_appels_visites_mois}
                    onChange={(v) => setAlertesConfig((cur) => (cur ? { ...cur, min_appels_visites_mois: v } : cur))}
                  />
                  <AlerteSeuilField
                    label="Nb de jours sans devis"
                    value={alertesConfig.max_jours_sans_devis}
                    onChange={(v) => setAlertesConfig((cur) => (cur ? { ...cur, max_jours_sans_devis: v } : cur))}
                  />
                  <AlerteSeuilField
                    label="Nb de jours sans commande"
                    value={alertesConfig.max_jours_sans_commande}
                    onChange={(v) => setAlertesConfig((cur) => (cur ? { ...cur, max_jours_sans_commande: v } : cur))}
                  />
                </div>
                <button
                  type="button"
                  onClick={() => void enregistrerAlertesConfig()}
                  disabled={alertesSaving}
                  style={{
                    marginTop: 10, width: '100%', padding: '10px', borderRadius: 10,
                    border: '1px solid rgba(166,161,129,0.4)',
                    background: alertesSaved ? 'rgba(63,145,66,0.18)' : 'rgba(166,161,129,0.16)',
                    color: alertesSaved ? '#8fd4a8' : '#e4dfc9', fontSize: 13, fontWeight: 700,
                  }}
                >
                  {alertesSaving ? 'Enregistrement…' : alertesSaved ? '✓ Enregistré' : 'Enregistrer les seuils'}
                </button>
                <p style={{ marginTop: 8, fontSize: 10.5, color: 'rgba(255,255,255,0.35)', lineHeight: 1.4 }}>
                  Un champ vide désactive la règle correspondante. Le contrôle tourne une fois par jour et crée une tâche dans « À faire » quand un seuil est dépassé.
                </p>
              </>
            )
          )}
        </div>

        <Section title="Actions">
          {loading ? (
            <Loading />
          ) : !detail || detail.actions.length === 0 ? (
            <Empty text="Aucune action en cours pour ce client." />
          ) : (
            detail.actions.map((a) => (
              <TacheRowItem key={a.id} action={a} onClick={() => openActionDetail(a)} />
            ))
          )}
        </Section>

        <RowItem
          title="✅ Tâches terminées (6 derniers mois)"
          onClick={() => void ouvrirTachesTerminees()}
        />

        <DocumentSection title="Commandes (CDC)" loading={loading} docs={detail?.commandes} transformationsParPiece={transformationsParPiece} onOpen={(d) => openDocDetail(d, 'Bon de commande')} />
        <DocumentSection title="Préparations de livraison (PL)" loading={loading} docs={detail?.preparations} onOpen={(d) => openDocDetail(d, 'Préparation de livraison')} />
        <DocumentSection title="Bons de livraison (BL)" loading={loading} docs={detail?.livraisons} onOpen={(d) => openDocDetail(d, 'Bon de livraison')} />
        <DocumentSection title="Bons de retour (BR)" loading={loading} docs={detail?.retours} onOpen={(d) => openDocDetail(d, 'Bon de retour')} />
        <DocumentSection title="Devis" loading={loading} docs={detail?.devis} transformationsParPiece={transformationsParPiece} onOpen={(d) => openDocDetail(d, 'Devis')} />

        <RowItem
          title="🔧 Documents à traiter (devis / commandes)"
          onClick={() => void ouvrirTransformations()}
        />
      </div>

      {openDetail && (
        <MobileDetailSheet
          title={openDetail.title}
          subtitle={openDetail.subtitle}
          fields={openDetail.fields}
          footer={openDetail.footer}
          onClose={() => setOpenDetail(null)}
        />
      )}

      {openTask && (
        <MobileTaskDetailSheet
          task={openTask}
          onClose={() => setOpenTask(null)}
          onSaved={onActionSaved}
        />
      )}

      {contactsOuverts && (
        <div
          style={{ position: 'fixed', inset: 0, zIndex: 240, background: 'rgba(6,10,18,0.62)', display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }}
          onClick={() => setContactsOuverts(false)}
        >
          <div
            style={{ width: '100%', maxWidth: 480, maxHeight: '80vh', overflowY: 'auto', background: '#141A26', borderTopLeftRadius: 20, borderTopRightRadius: 20, border: '1px solid rgba(255,255,255,0.08)', padding: '12px 18px 26px', display: 'flex', flexDirection: 'column', gap: 10 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ width: 36, height: 4, borderRadius: 2, background: 'rgba(255,255,255,0.2)', margin: '0 auto 6px' }} />
            <div style={{ fontSize: 16, fontWeight: 700, color: '#fff' }}>Contacts</div>
            <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.45)', marginBottom: 4 }}>{client.nom || client.numero}</div>

            {(detail?.contacts || []).length === 0 && (
              <div style={{ fontSize: 13, color: 'rgba(255,255,255,0.4)', padding: '10px 0' }}>Aucun contact.</div>
            )}

            {(detail?.contacts || []).map((c) => (
              <div key={c.id} style={{ borderRadius: 12, border: '1px solid rgba(255,255,255,0.08)', background: 'rgba(255,255,255,0.03)', padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: 6 }}>
                <div style={{ fontSize: 14.5, fontWeight: 700, color: '#fff' }}>
                  {c.nom}{c.jobTitle ? <span style={{ fontWeight: 400, color: 'rgba(255,255,255,0.5)' }}> — {c.jobTitle}</span> : null}
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  {c.phone && (
                    <button
                      type="button"
                      onClick={() => setAppelVers(c.phone)}
                      style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '7px 11px', borderRadius: 999, border: '1px solid rgba(63,145,66,0.35)', background: 'rgba(63,145,66,0.12)', color: '#8fd4a8', fontSize: 12.5, fontWeight: 600 }}
                    >
                      📞 {c.phone}
                    </button>
                  )}
                  {c.mail && (
                    <a
                      href={`mailto:${c.mail}`}
                      style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '7px 11px', borderRadius: 999, border: '1px solid rgba(75,146,172,0.35)', background: 'rgba(75,146,172,0.12)', color: '#8FC7DA', fontSize: 12.5, fontWeight: 600, textDecoration: 'none' }}
                    >
                      ✉️ {c.mail}
                    </a>
                  )}
                  {!c.phone && !c.mail && (
                    <span style={{ fontSize: 12, color: 'rgba(255,255,255,0.35)' }}>Pas de coordonnées</span>
                  )}
                </div>
              </div>
            ))}

            <button
              type="button"
              onClick={() => setContactsOuverts(false)}
              style={{ marginTop: 8, padding: '12px', borderRadius: 12, border: '1px solid rgba(255,255,255,0.15)', background: 'transparent', color: 'rgba(255,255,255,0.7)', fontSize: 13, fontWeight: 600 }}
            >
              Fermer
            </button>
          </div>
        </div>
      )}

      {tachesTermineesOuvertes && (
        <div
          style={{ position: 'fixed', inset: 0, zIndex: 240, background: 'rgba(6,10,18,0.62)', display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }}
          onClick={() => setTachesTermineesOuvertes(false)}
        >
          <div
            style={{ width: '100%', maxWidth: 480, maxHeight: '80vh', overflowY: 'auto', background: '#141A26', borderTopLeftRadius: 20, borderTopRightRadius: 20, border: '1px solid rgba(255,255,255,0.08)', padding: '12px 18px 26px', display: 'flex', flexDirection: 'column', gap: 10 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ width: 36, height: 4, borderRadius: 2, background: 'rgba(255,255,255,0.2)', margin: '0 auto 6px' }} />
            <div style={{ fontSize: 16, fontWeight: 700, color: '#fff' }}>Tâches terminées</div>
            <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.45)', marginBottom: 4 }}>{client.nom || client.numero} · 6 derniers mois</div>

            {tachesTermineesLoading ? (
              <div style={{ fontSize: 13, color: 'rgba(255,255,255,0.4)', padding: '10px 0' }}>Chargement…</div>
            ) : !tachesTerminees || tachesTerminees.length === 0 ? (
              <div style={{ fontSize: 13, color: 'rgba(255,255,255,0.4)', padding: '10px 0' }}>Aucune tâche terminée sur cette période.</div>
            ) : (
              tachesTerminees.map((t) => (
                <div key={t.id} style={{ borderRadius: 12, border: '1px solid rgba(255,255,255,0.08)', background: 'rgba(255,255,255,0.03)', padding: '10px 12px' }}>
                  <div style={{ fontSize: 13.5, color: '#fff', lineHeight: 1.4 }}>{t.libelle || '(sans libellé)'}</div>
                  <div style={{ fontSize: 11.5, color: 'rgba(255,255,255,0.4)', marginTop: 4 }}>
                    Terminée le {formatDateFr(normalizeDateIso(t.updatedAt))}
                    {t.assignedTo ? ` · ${t.assignedTo}` : ''}
                  </div>
                </div>
              ))
            )}

            <button
              type="button"
              onClick={() => setTachesTermineesOuvertes(false)}
              style={{ marginTop: 8, padding: '12px', borderRadius: 12, border: '1px solid rgba(255,255,255,0.15)', background: 'transparent', color: 'rgba(255,255,255,0.7)', fontSize: 13, fontWeight: 600 }}
            >
              Fermer
            </button>
          </div>
        </div>
      )}

      {nouvelleTacheOuverte && (
        <NouvelleTacheSheet
          client={client}
          currentEmail={currentEmail}
          currentName={currentName}
          onClose={() => setNouvelleTacheOuverte(false)}
          onCreated={(task) => onTaskCreated(task)}
        />
      )}

      {nouveauRdvOuvert && (
        <NouveauRdvSheet
          currentEmail={currentEmail}
          currentName={currentName}
          clientPreselectionne={{ numero: client.numero, nom: client.nom }}
          onClose={() => setNouveauRdvOuvert(false)}
          onCreated={() => {}}
        />
      )}

      {devisATraiter && (
        <DevisTransformationSheet
          client={client}
          devis={devisATraiter}
          currentEmail={currentEmail}
          currentName={currentName}
          onClose={() => setDevisATraiter(null)}
          onCreated={(task) => onTaskCreated(task)}
        />
      )}

      {commandeAModifier && (
        <CommandeModificationSheet
          numeroTiers={client.numero}
          nomClient={client.nom}
          numeroPiece={commandeAModifier.numeroPiece}
          referenceActuelle={commandeAModifier.reference}
          currentEmail={currentEmail}
          currentName={currentName}
          onClose={() => setCommandeAModifier(null)}
          onCreated={(task) => onTaskCreated(task)}
        />
      )}

      {transformationsOuvertes && (
        <div
          style={{ position: 'fixed', inset: 0, zIndex: 240, background: 'rgba(6,10,18,0.62)', display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }}
          onClick={() => setTransformationsOuvertes(false)}
        >
          <div
            style={{ width: '100%', maxWidth: 480, maxHeight: '80vh', overflowY: 'auto', background: '#141A26', borderTopLeftRadius: 20, borderTopRightRadius: 20, border: '1px solid rgba(255,255,255,0.08)', padding: '12px 18px 26px', display: 'flex', flexDirection: 'column', gap: 10 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ width: 36, height: 4, borderRadius: 2, background: 'rgba(255,255,255,0.2)', margin: '0 auto 6px' }} />
            <div style={{ fontSize: 16, fontWeight: 700, color: '#fff' }}>Documents à traiter</div>
            <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.45)', marginBottom: 4 }}>{client.nom || client.numero}</div>

            {transformationsLoading ? (
              <div style={{ fontSize: 13, color: 'rgba(255,255,255,0.4)', padding: '10px 0' }}>Chargement…</div>
            ) : !transformations || transformations.length === 0 ? (
              <div style={{ fontSize: 13, color: 'rgba(255,255,255,0.4)', padding: '10px 0' }}>Aucun document à traiter pour ce client.</div>
            ) : (
              transformations.map((t) => (
                <div
                  key={t.id}
                  onClick={() => { setTransformationsOuvertes(false); void openTransformationDetail(t) }}
                  style={{ borderRadius: 12, border: '1px solid rgba(255,255,255,0.08)', background: 'rgba(255,255,255,0.03)', padding: '10px 12px', cursor: 'pointer' }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                    <span style={{ fontSize: 14.5, fontWeight: 600, color: '#fff' }}>
                      <span style={{ fontSize: 11, fontWeight: 700, color: 'rgba(255,255,255,0.4)', textTransform: 'uppercase' }}>
                        {t.typeDocument === 'commande' ? 'Commande' : 'Devis'}
                      </span>{' '}
                      {t.numeroPieceDevisOrigine || '—'}
                    </span>
                    <span style={{ fontSize: 12, fontWeight: 700, color: t.statut === 'transforme' ? '#8fd4a8' : t.statut === 'annule' ? 'rgba(255,255,255,0.4)' : '#E8A96A' }}>
                      {t.statut === 'transforme' ? '✅ Traité' : t.statut === 'annule' ? '✖ Annulé' : '⏳ À traiter'}
                    </span>
                  </div>
                  <div style={{ fontSize: 11.5, color: 'rgba(255,255,255,0.45)', marginTop: 3 }}>
                    {[t.createdByName, formatDateFr(normalizeDateIso(t.createdAt)), t.motif].filter(Boolean).join(' · ')}
                  </div>
                </div>
              ))
            )}

            <button
              type="button"
              onClick={() => setTransformationsOuvertes(false)}
              style={{ marginTop: 8, padding: '12px', borderRadius: 12, border: '1px solid rgba(255,255,255,0.15)', background: 'transparent', color: 'rgba(255,255,255,0.7)', fontSize: 13, fontWeight: 600 }}
            >
              Fermer
            </button>
          </div>
        </div>
      )}

      {navigationVers && (
        <NavigationChoiceSheet adresse={navigationVers.adresse} lat={navigationVers.lat} lon={navigationVers.lon} onClose={() => setNavigationVers(null)} />
      )}
      {appelVers && <PhoneChoiceSheet telephone={appelVers} onClose={() => setAppelVers(null)} />}
    </div>
  )
}

/** ÉVOLUTION : création d'une tâche directement depuis la fiche client. */
function NouvelleTacheSheet({
  client, currentEmail, currentName, onClose, onCreated,
}: {
  client: ClientRow
  currentEmail: string
  currentName: string
  onClose: () => void
  onCreated: (task: ActionRow) => void
}) {
  const [description, setDescription] = useState('')
  // ÉVOLUTION (2026-10-15) : échéance par défaut = fin de semaine (vendredi),
  // « Assignée à » = liste déroulante (groupes puis personnes), moi par défaut.
  const [dueDate, setDueDate] = useState(() => finDeSemaineIso())
  const [assignedTo, setAssignedTo] = useState((currentEmail || '').trim().toLowerCase())
  const assignmentOptions = useAssignmentOptions()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [modeVocal, setModeVocal] = useState(false)
  // FIX (2026-09-02) : hauteur max dynamique via visualViewport (clavier iOS).
  const [hauteurMaxPx, setHauteurMaxPx] = useState<number | null>(null)
  useEffect(() => {
    const vv = (window as any).visualViewport as VisualViewport | undefined
    if (!vv) return
    function ajuster() {
      setHauteurMaxPx(vv!.height * 0.92)
    }
    ajuster()
    vv.addEventListener('resize', ajuster)
    return () => vv.removeEventListener('resize', ajuster)
  }, [])

  async function creer() {
    if (!description.trim()) { setError('La description est obligatoire.'); return }
    setSaving(true)
    setError('')
    try {
      const { data, error: err } = await supabase
        .from('todo_actions')
        .insert({
          numero_tiers: client.numero,
          description_action: description.trim(),
          due_date: dueDate || null,
          ...assignmentPatch(assignedTo),
          status: 'Non débuté',
          created_by_email: currentEmail,
          created_by_name: currentName,
        })
        .select('id, description_action, status, due_date, assigned_to')
        .single()
      if (err) throw err
      onCreated({
        id: String(data.id),
        libelle: String(data.description_action || ''),
        status: String(data.status || ''),
        due_date: data.due_date || null,
        assigned_to: data.assigned_to || null,
      })
      onClose()
    } catch (e: any) {
      setError(e?.message || 'Erreur lors de la création de la tâche.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 260, background: 'rgba(6,10,18,0.65)', display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }} onClick={() => !saving && onClose()}>
      <div style={{ width: '100%', maxWidth: 480, maxHeight: hauteurMaxPx ? `${hauteurMaxPx}px` : '88vh', overflowY: 'auto', background: '#141A26', borderTopLeftRadius: 20, borderTopRightRadius: 20, border: '1px solid rgba(255,255,255,0.1)', padding: '12px 18px 26px', display: 'flex', flexDirection: 'column', gap: 12 }} onClick={(e) => e.stopPropagation()}>
        <div style={{ width: 36, height: 4, borderRadius: 2, background: 'rgba(255,255,255,0.2)', margin: '0 auto 2px' }} />
        <div style={{ fontSize: 16, fontWeight: 700, color: '#fff' }}>Nouvelle tâche</div>
        <div style={{ fontSize: 11.5, color: 'rgba(255,255,255,0.45)', marginTop: -6 }}>{client.nom || client.numero}</div>

        <div>
          <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.55)', marginBottom: 6 }}>Description</div>
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={3}
            placeholder="Ex. : Relancer sur le devis en cours…"
            autoFocus
            style={{ width: '100%', borderRadius: 10, border: '1px solid rgba(255,255,255,0.15)', background: 'rgba(255,255,255,0.05)', color: '#fff', padding: '10px', fontSize: 14.5, resize: 'vertical' }}
          />
        </div>

        <div style={{ display: 'flex', gap: 8 }}>
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.55)', marginBottom: 6 }}>Échéance</div>
            <input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} style={{ width: '100%', height: 42, borderRadius: 10, border: '1px solid rgba(255,255,255,0.15)', background: 'rgba(255,255,255,0.05)', color: '#fff', padding: '0 10px', fontSize: 14.5 }} />
          </div>
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.55)', marginBottom: 6 }}>Assignée à</div>
            <AssigneeSelect value={assignedTo} onChange={setAssignedTo} options={assignmentOptions} myEmail={currentEmail} />
          </div>
        </div>

        {error && <div style={{ fontSize: 13, color: '#e0a685' }}>{error}</div>}

        <button
          type="button"
          onClick={() => void creer()}
          disabled={saving}
          style={{ padding: '13px', borderRadius: 12, border: 'none', background: '#A6A181', color: '#141A26', fontSize: 14.5, fontWeight: 700 }}
        >
          {saving ? 'Création…' : 'Créer la tâche'}
        </button>

        <div style={{ borderTop: '1px solid rgba(255,255,255,0.08)', paddingTop: 12 }}>
          <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'rgba(255,255,255,0.5)', marginBottom: 8 }}>
            Ou par la voix
          </div>
          <button
            type="button"
            onClick={() => setModeVocal(true)}
            style={{
              width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
              padding: '12px', borderRadius: 12, border: '1px solid rgba(166,161,129,0.35)',
              background: 'rgba(166,161,129,0.12)', color: '#e4dfc9', fontSize: 14, fontWeight: 700,
            }}
          >
            🎙️ Tâche vocale
          </button>
        </div>

        <button
          type="button"
          onClick={() => !saving && onClose()}
          style={{ padding: '11px', borderRadius: 12, border: '1px solid rgba(255,255,255,0.15)', background: 'transparent', color: 'rgba(255,255,255,0.7)', fontSize: 13, fontWeight: 600 }}
        >
          Fermer
        </button>
      </div>

      {modeVocal && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 280, background: '#0B1220' }}>
          <VoiceReportButtons
            numeroTiers={client.numero}
            clientNom={client.nom}
            modeUnique="tache"
            labelBouton="Tâche vocale"
            pleinEcran
            demarrageAuto
            userEmail={currentEmail}
            userName={currentName}
            // ÉVOLUTION (2026-09-20) : à la fin du flux vocal (récapitulatif
            // fermé, ou mode "sans retour visuel"), on referme la dictée ET
            // le tiroir de création : retour direct sur la fiche client.
            onTermine={() => { setModeVocal(false); onClose() }}
          />
          <button
            type="button"
            onClick={() => setModeVocal(false)}
            aria-label="Fermer"
            style={{
              position: 'fixed', top: 18, right: 18, zIndex: 290,
              width: 40, height: 40, borderRadius: '50%', border: '1px solid rgba(255,255,255,0.25)',
              background: 'rgba(20,26,38,0.9)', color: '#fff', fontSize: 20, lineHeight: 1,
            }}
          >
            ✕
          </button>
        </div>
      )}
    </div>
  )
}

/** ÉVOLUTION : composition du document "Devis à transformer en CDC". */
function DevisTransformationSheet({
  client, devis, currentEmail, currentName, onClose, onCreated,
}: {
  client: ClientRow
  devis: DocAgrege
  currentEmail: string
  currentName: string
  onClose: () => void
  onCreated: (task: ActionRow) => void
}) {
  const [motif, setMotif] = useState('')
  // ÉVOLUTION (2026-10-15) : la tâche générée est affectée dès la création
  // (groupe ou personne), échéance fin de semaine par défaut.
  const [assignedTo, setAssignedTo] = useState((currentEmail || '').trim().toLowerCase())
  const [dueDate, setDueDate] = useState(() => finDeSemaineIso())
  const assignmentOptions = useAssignmentOptions()
  const [garder, setGarder] = useState<boolean[]>(() => devis.lignes.map(() => true))

  const [nouvelles, setNouvelles] = useState<{ reference: string; designation: string; quantite: number; tauxRemise: string }[]>([])
  const [refSearch, setRefSearch] = useState('')
  const [refResults, setRefResults] = useState<{ reference_article: string; designation: string }[]>([])
  const [refSelectionnee, setRefSelectionnee] = useState<{ reference: string; designation: string } | null>(null)
  const [qteAAjouter, setQteAAjouter] = useState(1)
  const [remiseAAjouter, setRemiseAAjouter] = useState('')

  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    const q = refSearch.trim()
    if (!q || refSelectionnee) { setRefResults([]); return }
    const t = window.setTimeout(async () => {
      const { data } = await supabase
        .from('v_stock_articles_latest')
        .select('reference_article, designation')
        .or(`reference_article.ilike.%${q}%,designation.ilike.%${q}%`)
        .limit(10)
      setRefResults(((data || []) as any[]).map((r) => ({ reference_article: String(r.reference_article || ''), designation: String(r.designation || '') })))
    }, 250)
    return () => window.clearTimeout(t)
  }, [refSearch, refSelectionnee])

  function ajouterLigne() {
    if (!refSelectionnee) return
    setNouvelles((cur) => [...cur, {
      reference: refSelectionnee.reference,
      designation: refSelectionnee.designation,
      quantite: qteAAjouter || 1,
      tauxRemise: remiseAAjouter,
    }])
    setRefSelectionnee(null)
    setRefSearch('')
    setQteAAjouter(1)
    setRemiseAAjouter('')
  }

  function retirerNouvelleLigne(index: number) {
    setNouvelles((cur) => cur.filter((_, i) => i !== index))
  }

  async function valider() {
    setSaving(true)
    setError('')
    try {
      const { data: transfo, error: errTransfo } = await supabase
        .from('devis_transformations')
        .insert({
          numero_tiers: client.numero,
          type_document: 'devis',
          numero_piece_devis_origine: devis.numeroPiece,
          statut: 'a_traiter',
          motif: motif.trim() || null,
          created_by_email: currentEmail,
          created_by_name: currentName,
        })
        .select('id')
        .single()
      if (errTransfo) throw errTransfo
      const transformationId = transfo.id as string

      const lignesOrigine = devis.lignes.map((l, i) => ({
        transformation_id: transformationId,
        numero_ligne: i + 1,
        origine: garder[i] ? 'conservee' : 'supprimee',
        reference_article: l.reference_article || null,
        designation: l.designation || null,
        quantite: l.quantite,
        montant_ht: l.montant_ht,
        taux_remise: null as number | null,
      }))
      const lignesNouvelles = nouvelles.map((n, i) => ({
        transformation_id: transformationId,
        numero_ligne: devis.lignes.length + i + 1,
        origine: 'nouvelle',
        reference_article: n.reference || null,
        designation: n.designation || null,
        quantite: n.quantite,
        montant_ht: null as number | null,
        taux_remise: n.tauxRemise.trim() === '' ? null : Number(n.tauxRemise),
      }))
      const lignesAInserer = [...lignesOrigine, ...lignesNouvelles]

      if (lignesAInserer.length > 0) {
        const { error: errLignes } = await supabase.from('devis_transformation_lignes').insert(lignesAInserer)
        if (errLignes) throw errLignes
      }

      const lignesSupprimeesDetail = lignesOrigine.filter((l) => l.origine === 'supprimee')
      const lignesNouvellesDetail = lignesNouvelles

      const commentaireParts: string[] = []
      if (motif.trim()) commentaireParts.push(`Motif : ${motif.trim()}`)
      if (lignesSupprimeesDetail.length > 0) {
        commentaireParts.push(
          `Lignes supprimées :\n${lignesSupprimeesDetail
            .map((l) => `- L${l.numero_ligne} : ${l.reference_article || '—'}${l.designation ? ` — ${l.designation}` : ''} (${l.quantite} × ${formatMoney(l.montant_ht || 0)})`)
            .join('\n')}`,
        )
      }
      if (lignesNouvellesDetail.length > 0) {
        commentaireParts.push(
          `Lignes ajoutées :\n${lignesNouvellesDetail
            .map((l) => `- L${l.numero_ligne} : ${l.reference_article || '—'}${l.designation ? ` — ${l.designation}` : ''} (qté ${l.quantite}${l.taux_remise !== null ? `, remise ${l.taux_remise}%` : ''})`)
            .join('\n')}`,
        )
      }

      const { data: tache, error: errTache } = await supabase
        .from('todo_actions')
        .insert({
          numero_tiers: client.numero,
          description_action: `Transformer le devis ${devis.numeroPiece} en commande — Client : ${client.nom || client.numero} (N° ${client.numero})`,
          comment_progress: commentaireParts.join('\n\n') || null,
          status: 'Non débuté',
          ...assignmentPatch(assignedTo),
          due_date: dueDate || null,
          created_by_email: currentEmail,
          created_by_name: currentName,
          devis_transformation_id: transformationId,
        })
        .select('id, description_action, status, due_date, assigned_to')
        .single()
      if (errTache) throw errTache

      onCreated({
        id: String(tache.id),
        libelle: String(tache.description_action || ''),
        status: String(tache.status || ''),
        due_date: tache.due_date || null,
        assigned_to: tache.assigned_to || null,
      })
      onClose()
    } catch (e: any) {
      setError(e?.message || 'Erreur lors de la génération du document.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 260, background: 'rgba(6,10,18,0.65)', display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }} onClick={() => !saving && onClose()}>
      <div style={{ width: '100%', maxWidth: 480, maxHeight: '90vh', overflowY: 'auto', background: '#141A26', borderTopLeftRadius: 20, borderTopRightRadius: 20, border: '1px solid rgba(255,255,255,0.1)', padding: '12px 18px 26px', display: 'flex', flexDirection: 'column', gap: 12 }} onClick={(e) => e.stopPropagation()}>
        <div style={{ width: 36, height: 4, borderRadius: 2, background: 'rgba(255,255,255,0.2)', margin: '0 auto 2px' }} />
        <div style={{ fontSize: 16, fontWeight: 700, color: '#fff' }}>Traiter le devis {devis.numeroPiece}</div>
        <div style={{ fontSize: 11.5, color: 'rgba(255,255,255,0.45)', marginTop: -6 }}>{client.nom || client.numero} — décision prise par le client</div>

        <div>
          <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.55)', marginBottom: 6 }}>Motif / précisions (facultatif)</div>
          <textarea
            value={motif}
            onChange={(e) => setMotif(e.target.value)}
            rows={2}
            placeholder="Ex. : Client valide sauf la ligne pompe, ajoute 2 vannes…"
            style={{ width: '100%', borderRadius: 10, border: '1px solid rgba(255,255,255,0.15)', background: 'rgba(255,255,255,0.05)', color: '#fff', padding: '10px', fontSize: 14, resize: 'vertical' }}
          />
        </div>

        <div>
          <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'rgba(255,255,255,0.5)', marginBottom: 8 }}>
            Lignes du devis — décocher pour retirer
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {devis.lignes.map((l, i) => (
              <label
                key={i}
                style={{
                  display: 'flex', alignItems: 'center', gap: 10, borderRadius: 10,
                  border: '1px solid rgba(255,255,255,0.08)',
                  background: garder[i] ? 'rgba(255,255,255,0.03)' : 'rgba(193,104,60,0.10)',
                  padding: '9px 11px', cursor: 'pointer',
                }}
              >
                <input
                  type="checkbox"
                  checked={garder[i]}
                  onChange={(e) => setGarder((cur) => cur.map((g, idx) => (idx === i ? e.target.checked : g)))}
                  style={{ width: 18, height: 18, flexShrink: 0 }}
                />
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{
                    fontSize: 13.5, color: garder[i] ? '#fff' : 'rgba(255,255,255,0.55)',
                    textDecoration: garder[i] ? 'none' : 'line-through',
                  }}>
                    {l.reference_article || '—'}{l.designation ? ` — ${l.designation}` : ''}
                  </div>
                  <div style={{ fontSize: 11.5, color: 'rgba(255,255,255,0.4)' }}>
                    {l.quantite} × {formatMoney(l.montant_ht)}
                  </div>
                </div>
              </label>
            ))}
          </div>
        </div>

        <div>
          <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'rgba(255,255,255,0.5)', marginBottom: 8 }}>
            Nouvelles lignes
          </div>

          {nouvelles.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 10 }}>
              {nouvelles.map((n, i) => (
                <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 8, borderRadius: 10, border: '1px solid rgba(75,146,172,0.3)', background: 'rgba(75,146,172,0.1)', padding: '9px 11px' }}>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ fontSize: 13.5, color: '#fff' }}>{n.reference || '—'}{n.designation ? ` — ${n.designation}` : ''}</div>
                    <div style={{ fontSize: 11.5, color: 'rgba(255,255,255,0.5)' }}>
                      Qté {n.quantite}{n.tauxRemise.trim() !== '' ? ` · Remise ${n.tauxRemise}%` : ''}
                    </div>
                  </div>
                  <button type="button" onClick={() => retirerNouvelleLigne(i)} style={{ border: 'none', background: 'transparent', color: '#e0a685', fontSize: 16, padding: 4 }}>✕</button>
                </div>
              ))}
            </div>
          )}

          <div style={{ position: 'relative' }}>
            <input
              value={refSelectionnee ? `${refSelectionnee.reference} — ${refSelectionnee.designation}` : refSearch}
              onChange={(e) => { setRefSearch(e.target.value); setRefSelectionnee(null) }}
              placeholder="Référence ou désignation…"
              style={{ width: '100%', height: 42, borderRadius: 10, border: '1px solid rgba(255,255,255,0.15)', background: 'rgba(255,255,255,0.05)', color: '#fff', padding: '0 10px', fontSize: 14 }}
            />
            {refSelectionnee && (
              <button type="button" onClick={() => { setRefSelectionnee(null); setRefSearch('') }} style={{ marginTop: 4, background: 'none', border: 'none', color: '#e0a685', fontSize: 11.5, fontWeight: 600, padding: 0 }}>Retirer</button>
            )}
            {refResults.length > 0 && !refSelectionnee && (
              <div style={{ marginTop: 6, borderRadius: 10, border: '1px solid rgba(255,255,255,0.12)', background: '#0B1220', overflow: 'hidden', maxHeight: 220, overflowY: 'auto' }}>
                {refResults.map((r) => (
                  <button
                    key={r.reference_article}
                    type="button"
                    onClick={() => { setRefSelectionnee({ reference: r.reference_article, designation: r.designation }); setRefResults([]) }}
                    style={{ display: 'block', width: '100%', textAlign: 'left', padding: '9px 12px', border: 'none', borderBottom: '1px solid rgba(255,255,255,0.06)', background: 'transparent', color: '#fff', fontSize: 13 }}
                  >
                    <span style={{ color: '#E8A96A', fontWeight: 700 }}>{r.reference_article}</span> · {r.designation}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: 11.5, color: 'rgba(255,255,255,0.5)', marginBottom: 4 }}>Quantité</div>
              <input type="number" value={qteAAjouter} onChange={(e) => setQteAAjouter(Number(e.target.value) || 1)} min={1} style={{ width: '100%', height: 38, borderRadius: 10, border: '1px solid rgba(255,255,255,0.15)', background: 'rgba(255,255,255,0.05)', color: '#fff', padding: '0 10px', fontSize: 13.5 }} />
            </div>
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: 11.5, color: 'rgba(255,255,255,0.5)', marginBottom: 4 }}>Remise % (manuel)</div>
              <input type="number" value={remiseAAjouter} onChange={(e) => setRemiseAAjouter(e.target.value)} placeholder="—" style={{ width: '100%', height: 38, borderRadius: 10, border: '1px solid rgba(255,255,255,0.15)', background: 'rgba(255,255,255,0.05)', color: '#fff', padding: '0 10px', fontSize: 13.5 }} />
            </div>
            <button
              type="button"
              onClick={ajouterLigne}
              disabled={!refSelectionnee}
              style={{
                alignSelf: 'flex-end', height: 38, padding: '0 14px', borderRadius: 10, border: 'none',
                background: refSelectionnee ? 'rgba(63,145,66,0.25)' : 'rgba(63,145,66,0.1)',
                color: refSelectionnee ? '#8fd4a8' : 'rgba(143,212,168,0.4)', fontSize: 13, fontWeight: 700,
              }}
            >
              + Ajouter
            </button>
          </div>
        </div>

        <AffectationTacheFields
          assignedTo={assignedTo}
          onAssignedTo={setAssignedTo}
          dueDate={dueDate}
          onDueDate={setDueDate}
          options={assignmentOptions}
          myEmail={currentEmail}
        />

        {error && <div style={{ fontSize: 13, color: '#e0a685' }}>{error}</div>}

        <p style={{ fontSize: 10.5, color: 'rgba(255,255,255,0.35)', lineHeight: 1.4, margin: 0 }}>
          Génère un document « Devis à transformer en CDC » (consultable dans « Documents à traiter » sur la fiche client) et une tâche de suivi, avec le détail des lignes retirées/ajoutées en commentaire. La commande elle-même reste à saisir dans Sage ; une fois la tâche clôturée, ce document est automatiquement marqué comme traité.
        </p>

        <button
          type="button"
          onClick={() => void valider()}
          disabled={saving}
          style={{ padding: '13px', borderRadius: 12, border: 'none', background: '#A6A181', color: '#141A26', fontSize: 14.5, fontWeight: 700 }}
        >
          {saving ? 'Génération…' : 'Générer le document + tâche'}
        </button>
        <button
          type="button"
          onClick={() => !saving && onClose()}
          style={{ padding: '11px', borderRadius: 12, border: '1px solid rgba(255,255,255,0.15)', background: 'transparent', color: 'rgba(255,255,255,0.7)', fontSize: 13, fontWeight: 600 }}
        >
          Annuler
        </button>
      </div>
    </div>
  )
}

/** ÉVOLUTION : modification d'une commande (date de livraison souhaitée
 * et/ou référence chantier). EXPORTÉ pour MobileAlertes.tsx. */
export function CommandeModificationSheet({
  numeroTiers, nomClient, numeroPiece, referenceActuelle, currentEmail, currentName, onClose, onCreated,
}: {
  numeroTiers: string
  nomClient: string
  numeroPiece: string
  referenceActuelle: string
  currentEmail: string
  currentName: string
  onClose: () => void
  onCreated?: (task: { id: string; libelle: string; status: string; due_date: string | null; assigned_to: string | null }) => void
}) {
  const [dateLivraison, setDateLivraison] = useState('')
  const [referenceChantier, setReferenceChantier] = useState(referenceActuelle || '')
  // ÉVOLUTION (2026-10-15) : affectation de la tâche dès la demande.
  const [assignedTo, setAssignedTo] = useState((currentEmail || '').trim().toLowerCase())
  const [dueDate, setDueDate] = useState(() => finDeSemaineIso())
  const assignmentOptions = useAssignmentOptions()
  const [motif, setMotif] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  async function valider() {
    const dateChangee = dateLivraison !== ''
    const refChangee = referenceChantier.trim() !== (referenceActuelle || '').trim()
    if (!dateChangee && !refChangee) {
      setError('Renseignez au moins une nouvelle date de livraison ou une nouvelle référence chantier.')
      return
    }
    setSaving(true)
    setError('')
    try {
      const { data: transfo, error: errTransfo } = await supabase
        .from('devis_transformations')
        .insert({
          numero_tiers: numeroTiers,
          type_document: 'commande',
          numero_piece_devis_origine: numeroPiece,
          statut: 'a_traiter',
          motif: motif.trim() || null,
          date_livraison_souhaitee: dateChangee ? dateLivraison : null,
          reference_chantier_demandee: refChangee ? referenceChantier.trim() : null,
          created_by_email: currentEmail,
          created_by_name: currentName,
        })
        .select('id')
        .single()
      if (errTransfo) throw errTransfo

      const commentaireParts: string[] = []
      if (motif.trim()) commentaireParts.push(`Motif : ${motif.trim()}`)
      if (dateChangee) commentaireParts.push(`Nouvelle date de livraison souhaitée : ${formatDateFr(dateLivraison)}`)
      if (refChangee) commentaireParts.push(`Référence chantier actuelle : ${referenceActuelle || '—'} → demandée : ${referenceChantier.trim() || '—'}`)

      const { data: tache, error: errTache } = await supabase
        .from('todo_actions')
        .insert({
          numero_tiers: numeroTiers,
          description_action: `Reporter dans l'ERP la modification de la commande ${numeroPiece} — Client : ${nomClient || numeroTiers} (N° ${numeroTiers})`,
          comment_progress: commentaireParts.join('\n') || null,
          status: 'Non débuté',
          ...assignmentPatch(assignedTo),
          due_date: dueDate || null,
          created_by_email: currentEmail,
          created_by_name: currentName,
          devis_transformation_id: transfo.id,
        })
        .select('id, description_action, status, due_date, assigned_to')
        .single()
      if (errTache) throw errTache

      onCreated?.({
        id: String(tache.id),
        libelle: String(tache.description_action || ''),
        status: String(tache.status || ''),
        due_date: tache.due_date || null,
        assigned_to: tache.assigned_to || null,
      })
      onClose()
    } catch (e: any) {
      setError(e?.message || 'Erreur lors de la génération de la demande.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 260, background: 'rgba(6,10,18,0.65)', display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }} onClick={() => !saving && onClose()}>
      <div style={{ width: '100%', maxWidth: 480, maxHeight: '90vh', overflowY: 'auto', background: '#141A26', borderTopLeftRadius: 20, borderTopRightRadius: 20, border: '1px solid rgba(255,255,255,0.1)', padding: '12px 18px 26px', display: 'flex', flexDirection: 'column', gap: 12 }} onClick={(e) => e.stopPropagation()}>
        <div style={{ width: 36, height: 4, borderRadius: 2, background: 'rgba(255,255,255,0.2)', margin: '0 auto 2px' }} />
        <div style={{ fontSize: 16, fontWeight: 700, color: '#fff' }}>Modifier la commande {numeroPiece}</div>
        <div style={{ fontSize: 11.5, color: 'rgba(255,255,255,0.45)', marginTop: -6 }}>{nomClient || numeroTiers}</div>

        <div>
          <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.55)', marginBottom: 6 }}>Nouvelle date de livraison souhaitée</div>
          <input type="date" value={dateLivraison} onChange={(e) => setDateLivraison(e.target.value)} style={{ width: '100%', height: 42, borderRadius: 10, border: '1px solid rgba(255,255,255,0.15)', background: 'rgba(255,255,255,0.05)', color: '#fff', padding: '0 10px', fontSize: 14.5 }} />
        </div>

        <div>
          <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.55)', marginBottom: 6 }}>Référence chantier</div>
          <input value={referenceChantier} onChange={(e) => setReferenceChantier(e.target.value)} placeholder="Référence chantier…" style={{ width: '100%', height: 42, borderRadius: 10, border: '1px solid rgba(255,255,255,0.15)', background: 'rgba(255,255,255,0.05)', color: '#fff', padding: '0 10px', fontSize: 14.5 }} />
          <div style={{ fontSize: 11, color: 'rgba(255,255,255,0.35)', marginTop: 4 }}>Actuelle : {referenceActuelle || '—'}</div>
        </div>

        <div>
          <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.55)', marginBottom: 6 }}>Motif / précisions (facultatif)</div>
          <textarea
            value={motif}
            onChange={(e) => setMotif(e.target.value)}
            rows={2}
            placeholder="Ex. : Client demande un report de livraison de 2 semaines…"
            style={{ width: '100%', borderRadius: 10, border: '1px solid rgba(255,255,255,0.15)', background: 'rgba(255,255,255,0.05)', color: '#fff', padding: '10px', fontSize: 14, resize: 'vertical' }}
          />
        </div>

        <AffectationTacheFields
          assignedTo={assignedTo}
          onAssignedTo={setAssignedTo}
          dueDate={dueDate}
          onDueDate={setDueDate}
          options={assignmentOptions}
          myEmail={currentEmail}
        />

        {error && <div style={{ fontSize: 13, color: '#e0a685' }}>{error}</div>}

        <p style={{ fontSize: 10.5, color: 'rgba(255,255,255,0.35)', lineHeight: 1.4, margin: 0 }}>
          Génère une demande (consultable dans « Documents à traiter ») et une tâche pour reporter ce changement dans Sage — la modification n'est pas appliquée automatiquement dans l'ERP.
        </p>

        <button
          type="button"
          onClick={() => void valider()}
          disabled={saving}
          style={{ padding: '13px', borderRadius: 12, border: 'none', background: '#A6A181', color: '#141A26', fontSize: 14.5, fontWeight: 700 }}
        >
          {saving ? 'Génération…' : 'Générer la demande + tâche'}
        </button>
        <button
          type="button"
          onClick={() => !saving && onClose()}
          style={{ padding: '11px', borderRadius: 12, border: '1px solid rgba(255,255,255,0.15)', background: 'transparent', color: 'rgba(255,255,255,0.7)', fontSize: 13, fontWeight: 600 }}
        >
          Annuler
        </button>
      </div>
    </div>
  )
}

/** ÉVOLUTION (2026-10-15) : bloc « Tâche générée » des tiroirs Traiter un
 * devis / Modifier une commande — affectation (groupe ou personne) et
 * échéance choisies dès la demande, sans repasser par la tâche. */
function AffectationTacheFields({
  assignedTo, onAssignedTo, dueDate, onDueDate, options, myEmail,
}: {
  assignedTo: string
  onAssignedTo: (v: string) => void
  dueDate: string
  onDueDate: (v: string) => void
  options: ReturnType<typeof useAssignmentOptions>
  myEmail: string
}) {
  return (
    <div style={{ borderRadius: 12, border: '1px solid rgba(166,161,129,0.25)', background: 'rgba(166,161,129,0.06)', padding: '10px 12px' }}>
      <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'rgba(255,255,255,0.5)', marginBottom: 8 }}>
        Tâche générée
      </div>
      <div style={{ display: 'flex', gap: 8 }}>
        <div style={{ flex: 1.3, minWidth: 0 }}>
          <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.55)', marginBottom: 6 }}>Affecter à</div>
          <AssigneeSelect value={assignedTo} onChange={onAssignedTo} options={options} myEmail={myEmail} />
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.55)', marginBottom: 6 }}>Échéance</div>
          <input type="date" value={dueDate} onChange={(e) => onDueDate(e.target.value)} style={{ width: '100%', height: 42, borderRadius: 10, border: '1px solid rgba(255,255,255,0.15)', background: 'rgba(255,255,255,0.05)', color: '#fff', padding: '0 8px', fontSize: 14 }} />
        </div>
      </div>
    </div>
  )
}

function DocumentSection({
  title, loading, docs, transformationsParPiece, onOpen,
}: { title: string; loading: boolean; docs: DocAgrege[] | undefined; transformationsParPiece?: Record<string, DevisTransformation>; onOpen: (d: DocAgrege) => void }) {
  return (
    <Section title={title}>
      {loading ? (
        <Loading />
      ) : !docs || docs.length === 0 ? (
        <Empty text="Aucun document." />
      ) : (
        docs.map((d) => (
          <RowItem
            key={d.numeroPiece}
            title={d.numeroPiece}
            reference={d.reference}
            subtitle={formatDateFr(d.date)}
            trailing={formatMoney(d.montantHt)}
            badge={transformationsParPiece?.[d.numeroPiece] ? <PastilleTraitement /> : undefined}
            onClick={() => onOpen(d)}
          />
        ))
      )}
    </Section>
  )
}

function StatMini({ label, value, children }: { label: string; value: string; children?: React.ReactNode }) {
  return (
    <div
      style={{
        borderRadius: 14, border: '1px solid rgba(255,255,255,0.10)', background: 'rgba(255,255,255,0.04)',
        padding: '12px 13px',
      }}
    >
      <div style={{ fontSize: 10.5, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'rgba(255,255,255,0.4)' }}>
        {label}
      </div>
      <div style={{ fontFamily: 'var(--font-mono)', fontSize: 20, fontWeight: 700, color: '#fff', marginTop: 4 }}>
        {value}
      </div>
      {children && <div style={{ marginTop: 5, fontSize: 11.5 }}>{children}</div>}
    </div>
  )
}

function MiniCard({ label, value, onClick }: { label: string; value: string; onClick?: () => void }) {
  return (
    <div
      onClick={onClick}
      style={{
        borderRadius: 14,
        border: '1px solid rgba(255,255,255,0.10)',
        background: 'rgba(255,255,255,0.04)',
        padding: '11px 13px',
        cursor: onClick ? 'pointer' : 'default',
      }}
    >
      <div style={{ fontSize: 10.5, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'rgba(255,255,255,0.4)' }}>
        {label}
      </div>
      <div style={{ fontSize: 14.5, color: '#fff', marginTop: 4 }}>{value}</div>
    </div>
  )
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div style={{ fontSize: 11.5, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'rgba(255,255,255,0.4)', padding: '0 2px' }}>
        {title}
      </div>
      {children}
    </div>
  )
}

function pastilleCouleurAction(dueDateIso: string): string {
  if (!dueDateIso) return '#3F9142'
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const echeance = new Date(`${dueDateIso}T00:00:00`)
  if (Number.isNaN(echeance.getTime())) return '#3F9142'
  const diffJours = Math.round((echeance.getTime() - today.getTime()) / 86400000)
  if (diffJours < 0) return '#C1683C'
  if (diffJours <= 4) return '#D69A4A'
  return '#3F9142'
}

function TacheRowItem({ action, onClick }: { action: ActionRow; onClick: () => void }) {
  const dueIso = normalizeDateIso(action.due_date || '')
  return (
    <div
      onClick={onClick}
      style={{
        display: 'flex', flexDirection: 'column', gap: 4,
        borderRadius: 12, border: '1px solid rgba(255,255,255,0.08)', background: 'rgba(255,255,255,0.03)',
        padding: '9px 12px', cursor: 'pointer',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span aria-hidden="true" style={{ width: 8, height: 8, borderRadius: '50%', background: pastilleCouleurAction(dueIso), flexShrink: 0 }} />
        <span style={{ fontSize: 14.5, color: '#fff', flex: 1, minWidth: 0, wordBreak: 'break-word', lineHeight: 1.4 }}>
          {action.libelle || '(sans libellé)'}
        </span>
        {dueIso && (
          <span style={{ fontFamily: 'var(--font-mono)', fontSize: 13, color: 'rgba(255,255,255,0.75)', whiteSpace: 'nowrap', flexShrink: 0 }}>
            {formatDateFr(dueIso)}
          </span>
        )}
      </div>
      {action.assigned_to && (
        <div style={{ fontSize: 11.5, color: 'rgba(255,255,255,0.4)', marginLeft: 16 }}>
          Assigné : {action.assigned_to}
        </div>
      )}
    </div>
  )
}

function RowItem({
  title, reference, subtitle, trailing, badge, onClick,
}: { title: string; reference?: string; subtitle?: string; trailing?: string; badge?: React.ReactNode; onClick?: () => void }) {
  return (
    <div
      onClick={onClick}
      style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        borderRadius: 12,
        border: '1px solid rgba(255,255,255,0.08)',
        background: 'rgba(255,255,255,0.03)',
        padding: '9px 12px',
        cursor: onClick ? 'pointer' : 'default',
      }}
    >
      <div style={{ minWidth: 0 }}>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, minWidth: 0 }}>
          {badge}
          <span style={{ fontSize: 14.5, color: '#fff', flexShrink: 0, whiteSpace: 'nowrap' }}>{title}</span>
          {reference && (
            <span
              style={{
                fontSize: 14.5, color: 'rgba(255,255,255,0.55)',
                overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0,
              }}
            >
              {reference}
            </span>
          )}
        </div>
        {subtitle && <div style={{ fontSize: 11.5, color: 'rgba(255,255,255,0.4)', marginTop: 1 }}>{subtitle}</div>}
      </div>
      {trailing && (
        <div style={{ fontFamily: 'var(--font-mono)', fontSize: 13, color: 'rgba(255,255,255,0.75)', whiteSpace: 'nowrap', marginLeft: 10 }}>
          {trailing}
        </div>
      )}
    </div>
  )
}

function PastilleTraitement() {
  return (
    <span
      title="Traitement en cours"
      aria-hidden="true"
      style={{ fontSize: 13, flexShrink: 0, color: '#E8A96A' }}
    >
      ⭐
    </span>
  )
}

function AlerteSeuilField({
  label, value, onChange,
}: { label: string; value: number | null; onChange: (v: number | null) => void }) {
  return (
    <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
      <span style={{ fontSize: 12.5, color: 'rgba(255,255,255,0.75)', flex: 1 }}>{label}</span>
      <input
        type="number"
        min={1}
        value={value ?? ''}
        onChange={(e) => {
          const raw = e.target.value
          onChange(raw === '' ? null : Math.max(1, Number(raw)))
        }}
        placeholder="—"
        style={{
          width: 64, borderRadius: 8, border: '1px solid rgba(255,255,255,0.15)',
          background: 'rgba(255,255,255,0.06)', color: '#fff', padding: '6px 8px', fontSize: 13, textAlign: 'right',
        }}
      />
    </label>
  )
}

function Loading() {
  return <div style={{ fontSize: 12.5, color: 'rgba(255,255,255,0.35)', padding: '4px 2px' }}>Chargement…</div>
}
function Empty({ text }: { text: string }) {
  return <div style={{ fontSize: 12.5, color: 'rgba(255,255,255,0.35)', padding: '4px 2px' }}>{text}</div>
}
