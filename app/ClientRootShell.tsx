'use client'

import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import type React from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabaseClient'
// 09/11/2026 : ajoute le jeton de session aux appels /api (exigé par proxy.ts)
import '@/lib/apiAuthFetch'
import { logUserEvent } from '@/lib/audit'
import { AccessProvider, useAccess } from '@/components/AccessContext'
import { Analytics } from '@vercel/analytics/next'
import AutoLogout from '@/components/autologout'
import { usePageFilterAccess } from '@/lib/pageAccessFilters'
import { useViewport } from '@/lib/useViewport'
import MobileBrandBar from '@/components/mobile/MobileBrandBar'
import { SpeedInsights } from "@vercel/speed-insights/next"
import {
  SocieteFilterProvider,
  useSocieteFilter,
  type SocieteFilter,
} from '@/components/SocieteFilterContext'
// ÉVOLUTION (2026-09-09) : la pastille "CDC < 2026" devient "CDC liv < M-2"
// (règle glissante partagée avec /portefeuille-livraison et le mobile --
// voir lib/cdcRetard.ts). Le droit d'accès garde son nom historique
// show_alert_cdc_liv_avant_2026, aucune migration côté base.
import { CDC_RETARD_LABEL, getCdcRetardDescription, getCdcRetardThresholdIso } from '@/lib/cdcRetard'
// ÉVOLUTION (2026-10-20) : alerte « Date de livraison interdite » (CDC créées
// récemment dont la date promise ne tient pas compte du stock) -- voir
// lib/cdcPromesses.ts. Droit dédié show_alert_dates_interdites (profil
// d'accès, écran Autorisations), indépendant de l'alerte CDC.
import { PROMESSES_ALERT_LABEL, PROMESSES_FENETRE_JOURS, PROMESSES_OPEN_EVENT, PROMESSES_URL, fetchPromessesAlerte } from '@/lib/cdcPromesses'

// ÉVOLUTION (2026-09-15) : navigation desktop alignée sur le mobile.
// - L'arborescence (blocs → écrans) vit dans lib/navigation.ts, partagée avec
//   app/accueil/page.tsx (grille de blocs).
// - Les groupes déroulants au survol du bandeau sont remplacés par :
//     • un bouton MENU qui ramène sur /accueil (la grille de blocs) ;
//     • un bouton « Arborescence » qui ouvre un volet vertical dépliable
//       (bloc → écrans) pour changer d'écran sans repasser par l'accueil ;
//     • un fil d'Ariane « Bloc › Écran » rappelant où l'on se trouve.
// - Le contrôle d'accès (/unauthorized) et le titre de page lisent la même
//   arborescence.
import { AlertsContext, type AlertItem } from '@/components/AlertsContext'
// ÉVOLUTION (2026-10-13) : bandeau PC réorganisé (demande Arnaud).
// - les pastilles d'alerte quittent le bandeau : les compteurs s'affichent en
//   grand dans le bloc « Mes alertes » de l'accueil ; il reste ici un bouton
//   compact « Mes alertes » (nombre d'alertes à traiter) qui ouvre le Centre
//   d'alertes depuis n'importe quel écran ;
// - la place libérée accueille le fil d'actualité défilant
//   (components/actualites/NewsTicker.tsx, écran /actualites) ;
// - en haut à droite : « Nouveau dans votre compagnon » (icône clignotante,
//   fenêtre des nouveautés) et le sélecteur de thème Clair / Sombre ;
// - thème : les couleurs du bandeau, du volet Arborescence et des fenêtres
//   passent par themed()/tc() (lib/theme.ts). Le bandeau suit le choix de
//   l'utilisateur ; la zone de contenu ne passe en clair que pour les écrans
//   déjà adaptés (LIGHT_READY_PATHS), les autres restent sombres.
import { ThemeProvider, ThemeToggle, useTheme } from '@/components/ThemeContext'
import { isLightReadyPath, tc, themed } from '@/lib/theme'
import NewsTicker from '@/components/actualites/NewsTicker'
import BlgLinkButton from '@/components/BlgLinkButton'
import SourceBlgBadge from '@/components/SourceBlgBadge'
import AssistantCompagnon from '@/components/assistant/AssistantCompagnon'
import TaskAssignmentBanner from '@/components/TaskAssignmentBanner'
import HotlineAssignmentBanner from '@/components/HotlineAssignmentBanner'
// ÉVOLUTION (2026-09-15 soir) : Centre d'alertes.
// - nouvelle pastille « Commande non complète à la date de livraison client »
//   (ex-« Non servables », renommée le 2026-09-16) = CDC dont au moins une
//   ligne est en rupture ou couverte par une réception tardive, livraison
//   dans les 2 mois (v_portefeuille_couverture_stock) ; clic →
//   /portefeuille-livraison avec le filtre couverture et l'horizon 2 mois.
// - toutes les pastilles sont exposées via AlertsContext ; le bloc « Mes
//   alertes » de l'accueil et le titre « Mes alertes » du bandeau ouvrent la
//   fenêtre flottante « Centre d'alertes » rendue ici.
// ÉVOLUTION (2026-09-16) : Centre d'alertes réorganisé (demande Arnaud) :
//   une ligne par alerte = pavé alerte (compteur, clic = même écran que la
//   pastille) · pavé « Objectif » (0, ou vigilance) · pavé « Ce qui est
//   attendu » (action à mener dans SAGE / BLG, avec étapes numérotées si
//   besoin), et un rappel en tête : les corrections se font dans SAGE / BLG,
//   l'alerte disparaît à la synchronisation suivante.
import {
  ACCUEIL_PATH,
  findActivePage,
  getVisibleBlocs,
  hasStandardMenuAccess as computeStandardMenuAccess,
  isPathAllowed,
  pageTitleFor,
  type NavBloc,
} from '@/lib/navigation'

// ÉVOLUTION (2026-09-14) : univers « Aides financières » (dossiers CEE).
// - /financement/login est une seconde porte d'entrée, publique comme /login,
//   qui ne parle que d'aides financières (pas de pilotage commercial).
// - le droit can_financement ouvre le groupe de menu « Aides financières ».
// - un profil qui n'a QUE ce droit voit un bandeau neutre (titre, page
//   d'atterrissage mobile, déconnexion) sans référence au commercial.

const LOGIN_PATH = '/login'
const FINANCEMENT_LOGIN_PATH = '/financement/login'
const FINANCEMENT_HOME = '/financement'
const INSTALLER_PATH = '/installer'
// ÉVOLUTION (2026-12-03) : portail transporteur, public (code d'accès propre,
// pas de compte compagnon) — traité comme une page de connexion : pas de
// redirection vers /login, pas de bandeau.
const TRANSPORTEUR_PATH = '/transporteur'

/** Libellé de l'alerte couverture stock (ex-« Non servables »). Utilisé tel
 * quel dans le bandeau, le Centre d'alertes et les infobulles. */
const COUVERTURE_ALERT_LABEL = 'Cde non complète à la date liv client'

type StatusLevel = 'red' | 'orange' | 'green'

type UserAccessProfile = {
  email?: string | null
  display_name?: string | null
  access_profile_id?: string | null
  allowed_agence?: string | string[] | null
  allowed_agences?: string | string[] | null
  allowed_collaborateurs?: string | string[] | null
  allowed_departements?: string | string[] | null
  allowed_codes_postaux?: string | string[] | null
  can_todo?: boolean | null
}

type StatusScopeOverride = {
  active: boolean
  agences?: string[] | string | null
  collaborateurs?: string[] | string | null
}

type TodoSignal = {
  status: StatusLevel
  count: number
}

type CdcLivAvant2026Signal = {
  status: StatusLevel
  count: number
}

/** Pastille « Commande non complète à la date de livraison client » : CDC
 * (documents distincts) ayant au moins une ligne RUPTURE ou RECEPTION_TARDIVE
 * avec une date de livraison dans les COUVERTURE_HORIZON_MOIS prochains mois. */
type CouvertureStockSignal = {
  status: StatusLevel
  count: number
  nbLignes: number
  nbClients: number
}

const COUVERTURE_HORIZON_MOIS = 2

type ControleFraisPortSignal = {
  status: StatusLevel
  count: number
  missingGroups: number
  blToRemove: number
  otherGroups: number
}

type CerfaKoRow = {
  key: string
  raw: Record<string, any>
  idValue: string | number | null
  dateFacture: string
  numeroFacture: string
  lienFacture: string
  lienTiers: string
  numeroTiers: string
  intituleTiers: string
  reference: string
  projet: string
  collaborateur: string
  agence: string
  affaireDraft: string
  checked: boolean
  saving: boolean
}

type CertificationAlertKind = 'capacite'

type CertificationSignal = {
  status: StatusLevel
  count: number
  expiredCount: number
  soonCount: number
}

type CertificationAlertRow = {
  kind: CertificationAlertKind
  alert_status: 'expired' | 'soon'
  numero_tiers: string
  designation: string
  departement: string
  representant: string
  agence?: string | null
  agence_rattachement?: string | null
  agence_collaborateur?: string | null
  date_validite_client: string | null
  date_validite_ref_tiers: string | null
  date_validite: string | null
  jours_ecart: number
  siret: string
}

// ── Pastille "Cohérence données" ──────────────────────────────────────
// Reflète public.data_coherence_alert_status (table singleton rafraîchie
// par cron horaire + après chaque synchro Sage, cf. session du
// 2026-08-30). Compare Factures/Devis/CDC/BL entre lignes sources, caches,
// indicateurs et flux articles sur M-3 -> M (hors SMC, contrôlée à part en
// année/YTD). Le détail complet ("Contrôle des agrégats", 20 mois) reste
// sur /Import, onglet Contrôles -- cette pastille n'en est qu'un résumé
// rapide sur les 4 derniers mois.
type DataCoherenceSignal = {
  status: StatusLevel
  koMonths: number
  checkedMonths: number
  maxAbsEcart: number
  lastCheckedAt: string | null
}

type DataCoherenceMonthRow = {
  annee: number
  mois: number
  issues: string[]
  ecartMax: number
}

// ── Volet « Arborescence » ────────────────────────────────────────────
// Panneau latéral droit, blocs dépliables (bloc → écrans), écran courant
// surligné. Le bloc de l'écran courant est déplié à l'ouverture.
function NavigationTree({
  open,
  blocs,
  pathname,
  onNavigate,
  onClose,
}: {
  open: boolean
  blocs: NavBloc[]
  pathname: string
  onNavigate: (path: string) => void
  onClose: () => void
}) {
  const activeEntry = useMemo(() => findActivePage(pathname), [pathname])
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})

  useEffect(() => {
    if (!open) return
    setExpanded(activeEntry ? { [activeEntry.bloc.id]: true } : {})
  }, [open, activeEntry])

  useEffect(() => {
    if (!open) return
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open) return null

  const allExpanded = blocs.every((bloc) => expanded[bloc.id])

  return (
    <div style={styles.treeBackdrop} onClick={onClose} role="presentation">
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Arborescence des écrans"
        style={styles.treePanel}
        onClick={(event) => event.stopPropagation()}
      >
        <div style={styles.treeHeader}>
          <div>
            <div style={styles.treeTitle}>Arborescence</div>
            <div style={styles.treeSubtitle}>
              {blocs.length} bloc{blocs.length > 1 ? 's' : ''} · {blocs.reduce((s, b) => s + b.pages.length, 0)} écrans
            </div>
          </div>
          <div style={styles.treeHeaderActions}>
            <button
              type="button"
              className="cgcTreeGhost"
              style={styles.treeGhostBtn}
              onClick={() =>
                setExpanded(allExpanded ? {} : Object.fromEntries(blocs.map((bloc) => [bloc.id, true])))
              }
            >
              {allExpanded ? 'Tout replier' : 'Tout déplier'}
            </button>
            <button type="button" className="cgcTreeGhost" style={styles.treeCloseBtn} onClick={onClose} aria-label="Fermer">
              ✕
            </button>
          </div>
        </div>

        <button
          type="button"
          className="cgcTreeHome"
          style={{
            ...styles.treeHome,
            ...(pathname === ACCUEIL_PATH ? styles.treeHomeActive : {}),
          }}
          onClick={() => onNavigate(ACCUEIL_PATH)}
        >
          <span style={styles.treeHomeIcon}>☰</span>
          <span>Accueil — tous les blocs</span>
        </button>

        <div style={styles.treeBody}>
          {blocs.map((bloc) => {
            const isOpen = Boolean(expanded[bloc.id])
            const isActiveBloc = activeEntry?.bloc.id === bloc.id
            return (
              <div key={bloc.id} style={styles.treeBloc}>
                <button
                  type="button"
                  className="cgcTreeBloc"
                  aria-expanded={isOpen}
                  style={{
                    ...styles.treeBlocBtn,
                    ...(isActiveBloc ? styles.treeBlocBtnActive : {}),
                  }}
                  onClick={() => setExpanded((current) => ({ ...current, [bloc.id]: !current[bloc.id] }))}
                >
                  <span
                    style={{
                      ...styles.treeBlocIcon,
                      background: `linear-gradient(180deg, ${bloc.gradient[0]}, ${bloc.gradient[1]})`,
                    }}
                  >
                    {bloc.icon}
                  </span>
                  <span style={{ minWidth: 0, flex: 1 }}>
                    <span style={styles.treeBlocLabel}>{bloc.label}</span>
                    <span style={styles.treeBlocMeta}>{bloc.pages.length} écran{bloc.pages.length > 1 ? 's' : ''}</span>
                  </span>
                  <span
                    style={{
                      ...styles.treeCaret,
                      transform: isOpen ? 'rotate(90deg)' : 'rotate(0deg)',
                    }}
                    aria-hidden="true"
                  >
                    ›
                  </span>
                </button>

                {isOpen && (
                  <div style={styles.treePages}>
                    {bloc.pages.map((page, index) => {
                      const active = activeEntry?.page.path === page.path && activeEntry.bloc.id === bloc.id
                      const intertitre = page.section && page.section !== bloc.pages[index - 1]?.section
                      return (
                        <Fragment key={`${bloc.id}-${page.path}`}>
                        {intertitre ? <div style={styles.treeSection}>{page.section}</div> : null}
                        <button
                          type="button"
                          className="cgcTreePage"
                          aria-current={active ? 'page' : undefined}
                          style={{
                            ...styles.treePageBtn,
                            ...(active ? styles.treePageBtnActive : {}),
                          }}
                          onClick={() => onNavigate(page.path)}
                        >
                          <span style={styles.treePageIndex}>{index + 1}</span>
                          <span style={styles.treePageLabel}>{page.label}</span>
                        </button>
                        </Fragment>
                      )
                    })}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </aside>
    </div>
  )
}

function normalizeLoose(value: any) {
  return String(value ?? '').trim().toLowerCase()
}

function cleanText(value: any) {
  return String(value ?? '').trim()
}

function rawValue(row: Record<string, any> | null | undefined, keys: string[]) {
  if (!row) return null
  for (const key of keys) {
    if (row[key] !== null && row[key] !== undefined && String(row[key]).trim() !== '') return row[key]
  }
  return null
}

function extractLeadingCode(value: any) {
  const text = cleanText(value)
  if (!text) return ''
  return text.split(/\s[-–—·|:]\s|\s+-\s+|\s+—\s+|\s+–\s+/)[0]?.trim() || text
}

function parseAllowedAgences(value: any) {
  const isNoRestriction = (item: string) => {
    const normalized = item.trim().toLowerCase()
    return !normalized || ['global', 'tous', 'tout', 'all', '*', '[]', '{}', 'null', 'none', 'aucune'].includes(normalized)
  }

  const values = Array.isArray(value)
    ? value.map(cleanText)
    : cleanText(value).split(/[;,|\n]+/).map((item) => item.trim())

  return values.filter((item) => !isNoRestriction(item))
}
function parseAllowedCollaborateurs(value: any) {
  const isNoRestriction = (item: string) => {
    const normalized = item.trim().toLowerCase()
    return !normalized || ['global', 'tous', 'tout', 'all', '*', '[]', '{}', 'null', 'none', 'aucune'].includes(normalized)
  }

  const values = Array.isArray(value)
    ? value.map(cleanText)
    : cleanText(value).split(/[;,|\n]+/).map((item) => item.trim())

  return values.filter((item) => !isNoRestriction(item))
}

function normalizeComparable(value: any) {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
}

function uniqueCleanTexts(values: any[]) {
  return Array.from(new Set(values.map((value) => cleanText(value)).filter(Boolean)))
}

function chunkArray<T>(values: T[], size = 400) {
  const output: T[][] = []
  for (let index = 0; index < values.length; index += size) {
    output.push(values.slice(index, index + size))
  }
  return output
}

function agenceMatchesAllowed(agence: string, allowedAgences: string[]) {
  if (!allowedAgences.length) return true
  const normalizedAgence = normalizeComparable(agence)
  if (!normalizedAgence) return false
  return allowedAgences.some((allowed) => {
    const normalizedAllowed = normalizeComparable(allowed)
    return normalizedAgence === normalizedAllowed || normalizedAgence.includes(normalizedAllowed) || normalizedAllowed.includes(normalizedAgence)
  })
}

function todayIso() {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

function formatDateFr(value: any) {
  const text = cleanText(value)
  if (!text) return ''
  const iso = text.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/)
  if (iso) return `${iso[3].padStart(2, '0')}/${iso[2].padStart(2, '0')}/${iso[1]}`
  return text
}

function buildCerfaKey(row: Record<string, any>, index: number) {
  const idValue = rawValue(row, ['id', 'ligne_id', 'uuid'])
  if (idValue !== null && idValue !== undefined) return String(idValue)
  return [
    rawValue(row, ['numero_piece', 'num_piece', 'numero_facture', 'facture', 'piece', 'document']),
    rawValue(row, ['date_facture', 'date_piece', 'date_document', 'date']),
    rawValue(row, ['numero_tiers', 'numero_tiers_entete', 'code_tiers', 'tiers', 'client_code']),
    rawValue(row, ['reference_article', 'reference', 'code_article', 'article']),
    index,
  ].map((v) => cleanText(v)).join('__')
}

function AppShell({ children }: { children: React.ReactNode }) {
  const router = useRouter()
  const pathname = usePathname()
  const { societeFilter, setSocieteFilter } = useSocieteFilter()
  const { loading: accessLoading, rights, email } = useAccess()
  const { isMobile } = useViewport()

  const [treeOpen, setTreeOpen] = useState(false)
  const [sessionChecked, setSessionChecked] = useState(false)
  const [hasSession, setHasSession] = useState(false)
  const [pageFloatingLayerOpen, setPageFloatingLayerOpen] = useState(false)
  const [headerHiddenForScroll, setHeaderHiddenForScroll] = useState(false)
  const [todoSignal, setTodoSignal] = useState<TodoSignal>({ status: 'green', count: 0 })
  const [cdcLivAvant2026Signal, setCdcLivAvant2026Signal] = useState<CdcLivAvant2026Signal>({
    status: 'green',
    count: 0,
  })
  const [couvertureStockSignal, setCouvertureStockSignal] = useState<CouvertureStockSignal>({
    status: 'green',
    count: 0,
    nbLignes: 0,
    nbClients: 0,
  })
  const [alertCenterOpen, setAlertCenterOpen] = useState(false)
  const [photoSageSignal, setPhotoSageSignal] = useState<{ commandes: number; remises: number; impact: number } | null>(null)
  const [promessesSignal, setPromessesSignal] = useState<{ count: number; enAttente: number; nonConfirmee: number; indisponible: boolean }>({ count: 0, enAttente: 0, nonConfirmee: 0, indisponible: true })
  const [controleFraisPortSignal, setControleFraisPortSignal] = useState<ControleFraisPortSignal>({
    status: 'green',
    count: 0,
    missingGroups: 0,
    blToRemove: 0,
    otherGroups: 0,
  })
  const [cerfaKoCount, setCerfaKoCount] = useState(0)
  const [cerfaRows, setCerfaRows] = useState<CerfaKoRow[]>([])
  const [cerfaModalOpen, setCerfaModalOpen] = useState(false)
  const [cerfaLoading, setCerfaLoading] = useState(false)
  const [cerfaError, setCerfaError] = useState<string | null>(null)
  const [certificationSignals, setCertificationSignals] = useState<Record<CertificationAlertKind, CertificationSignal>>({
    capacite: { status: 'green', count: 0, expiredCount: 0, soonCount: 0 },
  })
  const [certificationModalOpen, setCertificationModalOpen] = useState(false)
  const [certificationModalKind, setCertificationModalKind] = useState<CertificationAlertKind>('capacite')
  const [certificationRows, setCertificationRows] = useState<CertificationAlertRow[]>([])
  const [certificationLoading, setCertificationLoading] = useState(false)
  const [certificationError, setCertificationError] = useState<string | null>(null)

  // ── Cohérence données (cf. type DataCoherenceSignal plus haut) ────────
  const [dataCoherenceSignal, setDataCoherenceSignal] = useState<DataCoherenceSignal>({
    status: 'green',
    koMonths: 0,
    checkedMonths: 0,
    maxAbsEcart: 0,
    lastCheckedAt: null,
  })
  const [dataCoherenceModalOpen, setDataCoherenceModalOpen] = useState(false)
  const [dataCoherenceRows, setDataCoherenceRows] = useState<DataCoherenceMonthRow[]>([])
  const [dataCoherenceLoading, setDataCoherenceLoading] = useState(false)
  const [dataCoherenceError, setDataCoherenceError] = useState<string | null>(null)
  const [dataCoherenceRefreshing, setDataCoherenceRefreshing] = useState(false)

  const lastLoggedPathRef = useRef<string | null>(null)
  // Ne se déclenche qu'une seule fois par session (pas à chaque navigation
  // client-side) : force l'atterrissage sur le menu mobile /accueil à la
  // connexion, quelle que soit la default_landing_page configurée pour le
  // profil (souvent une page desktop comme /tableaux-de-bord/vision-tci, qui
  // sur mobile bascule directement sur "Mon activité" — pas le menu voulu).
  const mobileLandingRedirectedRef = useRef(false)
  const lastStatusRefreshRef = useRef(0)
  const access = usePageFilterAccess()
  const [statusScopeOverride, setStatusScopeOverride] = useState<StatusScopeOverride | null>(null)
  const isFinancementArea = pathname === FINANCEMENT_HOME || pathname.startsWith(`${FINANCEMENT_HOME}/`)
  // /installer (25/09/2026) : page publique d'installation sur l'écran
  // d'accueil, ouverte par le QR code — même traitement qu'une page de
  // connexion (pas de redirection, pas de bandeau).
  const isLoginPage = pathname === LOGIN_PATH || pathname === FINANCEMENT_LOGIN_PATH || pathname === INSTALLER_PATH || pathname === TRANSPORTEUR_PATH || pathname.startsWith(`${TRANSPORTEUR_PATH}/`)
  // Porte d'entrée à utiliser quand il faut renvoyer vers la connexion :
  // on reste dans l'univers d'où l'on vient.
  const loginPathForArea = isFinancementArea ? FINANCEMENT_LOGIN_PATH : LOGIN_PATH
  const isUnauthorizedPage = pathname === '/unauthorized'
  const isPortefeuilleLivraisonPage = pathname === '/portefeuille-livraison' || pathname.startsWith('/portefeuille-livraison/')
  const isPdfPrintPage =
    pathname === '/focus_mensuel_print' ||
    pathname.startsWith('/focus_mensuel_print/')

  const isPublicShellPage = isLoginPage || isPdfPrintPage

  // AccessContext.tsx expose désormais show_alert_data_coherence
  // nativement (ajouté le 2026-08-30) -- plus besoin de cast.
  const showDataCoherence = rights.show_alert_data_coherence

  const hasVisibleStatusLights =
    rights.show_alert_cerfa_ko ||
    rights.show_alert_cdc_liv_avant_2026 ||
    rights.show_alert_controle_frais_port ||
    rights.show_alert_capacite_gaz ||
    rights.show_alert_todo ||
    showDataCoherence ||
    rights.show_alert_dates_interdites ||
    rights.can_projetblg

  const visibleAlertCount = [
    rights.show_alert_cerfa_ko,
    rights.show_alert_cdc_liv_avant_2026,
    rights.show_alert_controle_frais_port,
    rights.show_alert_capacite_gaz,
    rights.show_alert_todo,
    showDataCoherence,
    rights.show_alert_dates_interdites,
    rights.can_projetblg,
  ].filter(Boolean).length

  // Droits « historiques » (commercial, pilotage, admin), hors financement.
  const hasStandardMenuAccess = computeStandardMenuAccess(rights)

  const hasAnyMenuAccess = hasStandardMenuAccess || Boolean(rights.can_financement)

  // Profil « aides financières » pur : rien du pilotage commercial ne doit
  // transparaître dans le bandeau.
  const isFinancementOnly = Boolean(rights.can_financement) && !hasStandardMenuAccess

  // Arborescence visible pour l'utilisateur (blocs réduits aux écrans
  // autorisés) et écran actif.
  const visibleBlocs = useMemo(() => getVisibleBlocs(rights), [rights])
  const activeEntry = useMemo(() => findActivePage(pathname), [pathname])
  const isAccueilPage = pathname === ACCUEIL_PATH

  // Thème (13/10/2026) : le bandeau et les fenêtres suivent le choix de
  // l'utilisateur ; la zone de contenu ne passe en clair que sur les écrans
  // adaptés (lib/theme.ts → LIGHT_READY_PATHS).
  const { theme } = useTheme()
  const contentTheme = isLightReadyPath(pathname) ? theme : 'dark'

  const backgroundImageUrl =
    'https://gchwihltydsplarhveyv.supabase.co/storage/v1/object/sign/Logo%20et%20images/Image%20site%20CEGECLIM%20maison.jpg?token=eyJraWQiOiJzdG9yYWdlLXVybC1zaWduaW5nLWtleV8yZWU1N2MxYS05ZjJjLTQ1OTItYjE0Ny03ZGE2YzlmOTRmMDIiLCJhbGciOiJIUzI1NiJ9.eyJ1cmwiOiJMb2dvIGV0IGltYWdlcy9JbWFnZSBzaXRlIENFR0VDTElNIG1haXNvbi5qcGciLCJpYXQiOjE3NzU1MDYyNTEsImV4cCI6NDg5NzU3MDI1MX0.d1YT7_-xD44QOm2LFbZIfpkjh9kiIGjpJiEuJxV0rMM'

  function getAllowedAgencesForStatus(accessProfile?: UserAccessProfile | null) {
    const fromHook = parseAllowedAgences(access.allowedAgences)
    if (fromHook.length) return fromHook

    const fromPageFilter = statusScopeOverride?.active
      ? parseAllowedAgences(statusScopeOverride.agences)
      : []
    if (fromPageFilter.length) return fromPageFilter

    return parseAllowedAgences((accessProfile as any)?.allowed_agences ?? (accessProfile as any)?.allowed_agence)
  }

  function getAllowedCollaborateursForStatus(accessProfile?: UserAccessProfile | null) {
    const fromHook = parseAllowedCollaborateurs(access.allowedCollaborateurs)
    if (fromHook.length) return fromHook

    const fromPageFilter = statusScopeOverride?.active
      ? parseAllowedCollaborateurs(statusScopeOverride.collaborateurs)
      : []
    if (fromPageFilter.length) return fromPageFilter

    return parseAllowedCollaborateurs((accessProfile as any)?.allowed_collaborateurs)
  }

  function certificationRowAgence(row: Record<string, any>) {
    return cleanText(rawValue(row, ['agence', 'agence_rattachement', 'agence_collaborateur', 'agence_document']))
  }

  function certificationRowRepresentant(row: Record<string, any>) {
    return cleanText(rawValue(row, ['representant', 'collaborateur', 'collaborateur_tiers', 'collaborateur_facture', 'commercial']))
  }

  async function fetchCertificationRefTiersByNumero(numeroTiersValues: string[]) {
    const rows: Record<string, any>[] = []
    const cleanedValues = uniqueCleanTexts(numeroTiersValues)

    for (const group of chunkArray(cleanedValues, 400)) {
      const { data, error } = await supabase
        .from('ref_tiers')
        .select('numero,representant,agence_rattachement,depot_rattachement')
        .in('numero', group)

      if (error) throw error
      rows.push(...((data || []) as Record<string, any>[]))
    }

    return rows
  }

  async function fetchCertificationCollaborateurAgences() {
    const { data, error } = await supabase
      .from('ref_collaborateurs')
      .select('*')
      .range(0, 9999)

    if (error) throw error

    const agenceByCollaborateur = new Map<string, string>()

    ;((data || []) as Record<string, any>[]).forEach((row) => {
      const nom = cleanText(rawValue(row, ['nom', 'collaborateur', 'representant', 'code']))
      const agence = cleanText(rawValue(row, ['agence', 'agence_rattachement', 'agence_collaborateur']))
      if (nom && agence) agenceByCollaborateur.set(normalizeComparable(nom), agence)
    })

    return agenceByCollaborateur
  }

  async function enrichCertificationRowsWithAgence(rows: Record<string, any>[]) {
    if (!rows.length) return rows

    const numeroTiersValues = uniqueCleanTexts(
      rows.map((row) => extractLeadingCode(rawValue(row, ['numero_tiers', 'numero_tiers_entete', 'code_tiers', 'tiers', 'client_code'])))
    )

    const [refTiersRows, agenceByCollaborateur] = await Promise.all([
      fetchCertificationRefTiersByNumero(numeroTiersValues),
      fetchCertificationCollaborateurAgences(),
    ])

    const refTiersByNumero = new Map<string, Record<string, any>>()
    refTiersRows.forEach((row) => {
      const numero = cleanText(rawValue(row, ['numero', 'numero_tiers', 'code_tiers']))
      if (numero) refTiersByNumero.set(normalizeComparable(numero), row)
    })

    return rows.map((row) => {
      const numeroTiers = extractLeadingCode(rawValue(row, ['numero_tiers', 'numero_tiers_entete', 'code_tiers', 'tiers', 'client_code']))
      const refTier = numeroTiers ? refTiersByNumero.get(normalizeComparable(numeroTiers)) : null
      const representant = certificationRowRepresentant(row) || cleanText(rawValue(refTier, ['representant', 'collaborateur', 'commercial']))
      const agenceDepuisCollaborateur = representant ? agenceByCollaborateur.get(normalizeComparable(representant)) : ''
      const agence = certificationRowAgence(row)
        || agenceDepuisCollaborateur
        || cleanText(rawValue(refTier, ['agence_rattachement', 'agence', 'depot_rattachement']))

      return {
        ...row,
        numero_tiers: numeroTiers || row.numero_tiers,
        representant: representant || row.representant,
        agence: agence || row.agence,
        agence_rattachement: agence || row.agence_rattachement,
        agence_collaborateur: agence || row.agence_collaborateur,
      }
    })
  }
  function collaborateurMatchesAllowed(collaborateur: string, allowedCollaborateurs: string[]) {
  if (!allowedCollaborateurs.length) return true
  const normalizedCollaborateur = normalizeComparable(collaborateur)
  if (!normalizedCollaborateur) return false

  return allowedCollaborateurs.some((allowed) => {
    const normalizedAllowed = normalizeComparable(allowed)
    return (
      normalizedCollaborateur === normalizedAllowed ||
      normalizedCollaborateur.includes(normalizedAllowed) ||
      normalizedAllowed.includes(normalizedCollaborateur)
    )
  })
}
  function filterCertificationRowsForAccess(
    rows: Record<string, any>[],
    allowedAgences: string[],
    allowedCollaborateurs: string[]
  ) {
    return rows.filter((row) => {
      const representant = certificationRowRepresentant(row)
      const agence = certificationRowAgence(row)

      if (allowedCollaborateurs.length > 0) {
        return collaborateurMatchesAllowed(representant, allowedCollaborateurs)
      }

      if (allowedAgences.length > 0) {
        return agenceMatchesAllowed(agence, allowedAgences)
      }

      return true
    })
  }

  /** Titre de page dynamique pour le bandeau du haut -- reprend le libellé
   * de l'écran actif dans l'arborescence (activeLabel prioritaire sur label).
   * Retombe sur "Suivi commercial & prospect" pour les pages qui ne sont pas
   * dans l'arborescence (accueil, fiches, etc.) -- ou sur "Pilotage des aides
   * financières" pour un profil financement seul. */
  /** (22/12/2026) Salutation affichée dans le bandeau (PC : à la place du
   * titre « Accueil » ; mobile : dans la barre du haut), au lieu d'une ligne
   * « Bonjour, … » qui prenait de la hauteur sur l'accueil. */
  const nomSalutation =
    String(rights.display_name || '').trim() ||
    String(email || '').split('@')[0].replace(/[._-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
  const nbEcransVisibles = visibleBlocs.reduce((sum, bloc) => sum + bloc.pages.length, 0)

  function getCurrentPageTitle(): string {
    if (isAccueilPage) return isFinancementOnly ? 'Pilotage des aides financières' : 'Accueil'
    if (activeEntry) return pageTitleFor(activeEntry.page)
    return isFinancementOnly ? 'Pilotage des aides financières' : 'Suivi commercial & prospect'
  }

  function navigateFromTree(path: string) {
    setTreeOpen(false)
    router.push(path)
  }

  useEffect(() => {
    let isMounted = true

    async function initSession() {
      const { data } = await supabase.auth.getSession()
      if (!isMounted) return

      const exists = Boolean(data.session)
      setHasSession(exists)
      setSessionChecked(true)

      if (!exists && !isPublicShellPage) {
        router.replace(loginPathForArea)
      }
    }

    void initSession()

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      const exists = Boolean(session)
      setHasSession(exists)
      setSessionChecked(true)

      if (!exists && !isPublicShellPage) {
        router.replace(loginPathForArea)
      }
    })

    return () => {
      isMounted = false
      subscription.unsubscribe()
    }
  }, [router, isPublicShellPage, loginPathForArea])

  // Contrôle d'accès : un chemin présent dans l'arborescence n'est ouvert
  // que si l'un de ses droits est accordé (cf. isPathAllowed : /clients
  // existe sous « Mes clients » ET sous « Admin »).
  useEffect(() => {
    if (!sessionChecked) return
    if (accessLoading) return
    if (!hasSession) return
    if (isLoginPage || isUnauthorizedPage || isPdfPrintPage) return

    if (!isPathAllowed(pathname, rights)) {
      router.replace('/unauthorized')
    }
  }, [sessionChecked, hasSession, accessLoading, pathname, rights, router, isLoginPage, isUnauthorizedPage, isPdfPrintPage])

  // Le volet Arborescence se referme à chaque changement de page.
  useEffect(() => {
    setTreeOpen(false)
    setAlertCenterOpen(false)
  }, [pathname])

  useEffect(() => {
    if (!alertCenterOpen) return
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') setAlertCenterOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [alertCenterOpen])

  useEffect(() => {
    if (!sessionChecked || !hasSession) return
    if (accessLoading) return
    if (isLoginPage || isUnauthorizedPage || isPdfPrintPage) return
    if (!isMobile) return
    if (mobileLandingRedirectedRef.current) return
    mobileLandingRedirectedRef.current = true
    const mobileHome = isFinancementOnly ? FINANCEMENT_HOME : ACCUEIL_PATH
    if (pathname !== mobileHome) {
      router.replace(mobileHome)
    }
  }, [sessionChecked, hasSession, accessLoading, isFinancementOnly, isMobile, pathname, isLoginPage, isUnauthorizedPage, isPdfPrintPage, router])

  useEffect(() => {
    if (!sessionChecked || !hasSession) return
    if (!email) return
    if (!pathname) return
    if (isLoginPage || pathname === '/unauthorized' || isPdfPrintPage) return
    if (lastLoggedPathRef.current === pathname) return

    lastLoggedPathRef.current = pathname

    void logUserEvent({
      user_email: email,
      event_type: 'page_view',
      pathname,
    })
  }, [sessionChecked, hasSession, email, pathname, isLoginPage, isPdfPrintPage])


  useEffect(() => {
    if (typeof window === 'undefined') return
    let lastY = window.scrollY

    function onScroll() {
      const y = window.scrollY
      if (y < 80) setHeaderHiddenForScroll(false)
      else if (y > lastY + 4) setHeaderHiddenForScroll(true)
      else if (y < lastY - 4) setHeaderHiddenForScroll(false)
      lastY = y
    }

    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return

    let animationFrame = 0

    const candidateSelector = [
      '[role="dialog"]',
      '[aria-modal="true"]',
      '[class~="fixed"]',
      '[class*="modal"]',
      '[class*="Modal"]',
      '[class*="overlay"]',
      '[class*="Overlay"]',
      '[style*="position: fixed"]',
      '[style*="position:fixed"]',
    ].join(',')

    function isLargeVisibleFixedLayer(element: Element) {
      if (!(element instanceof HTMLElement)) return false
      if (element.closest('[data-cegeclim-header="true"]')) return false
      // Le volet Arborescence et le panneau de bloc de l'accueil ne doivent
      // pas masquer le bandeau (on veut garder MENU visible).
      if (element.closest('[data-cegeclim-nav-layer="true"]')) return false

      const computed = window.getComputedStyle(element)
      if (computed.position !== 'fixed') return false
      if (computed.display === 'none' || computed.visibility === 'hidden') return false
      if (Number.parseFloat(computed.opacity || '1') <= 0.01) return false

      const rect = element.getBoundingClientRect()
      const viewportWidth = Math.max(window.innerWidth, 1)
      const viewportHeight = Math.max(window.innerHeight, 1)
      const visibleWidth = Math.max(0, Math.min(rect.right, viewportWidth) - Math.max(rect.left, 0))
      const visibleHeight = Math.max(0, Math.min(rect.bottom, viewportHeight) - Math.max(rect.top, 0))
      const coverage = (visibleWidth * visibleHeight) / (viewportWidth * viewportHeight)

      return (
        coverage >= 0.35 &&
        visibleWidth >= viewportWidth * 0.55 &&
        visibleHeight >= viewportHeight * 0.45
      )
    }

    function refreshFloatingLayerState() {
      animationFrame = 0
      const candidates = Array.from(document.body.querySelectorAll(candidateSelector))
      const nextOpen = candidates.some(isLargeVisibleFixedLayer)
      setPageFloatingLayerOpen((current) => (current === nextOpen ? current : nextOpen))
      document.documentElement.toggleAttribute('data-cegeclim-floating-layer-open', nextOpen)
    }

    function scheduleRefresh() {
      if (animationFrame) return
      animationFrame = window.requestAnimationFrame(refreshFloatingLayerState)
    }

    const observer = new MutationObserver(scheduleRefresh)
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['class', 'style', 'hidden', 'aria-hidden', 'aria-modal'],
    })

    window.addEventListener('resize', scheduleRefresh)
    window.addEventListener('cegeclim:floating-layer-change', scheduleRefresh as EventListener)
    scheduleRefresh()

    return () => {
      observer.disconnect()
      window.removeEventListener('resize', scheduleRefresh)
      window.removeEventListener('cegeclim:floating-layer-change', scheduleRefresh as EventListener)
      if (animationFrame) window.cancelAnimationFrame(animationFrame)
      document.documentElement.removeAttribute('data-cegeclim-floating-layer-open')
    }
  }, [pathname])


  useEffect(() => {
    function handleStatusScopeChange(event: Event) {
      const detail = (event as CustomEvent<Partial<StatusScopeOverride>>).detail || {}

      if (!detail.active) {
        setStatusScopeOverride(null)
        return
      }

      setStatusScopeOverride({
        active: true,
        agences: parseAllowedAgences(detail.agences),
        collaborateurs: parseAllowedCollaborateurs(detail.collaborateurs),
      })
    }

    window.addEventListener('cegeclim:status-scope-change', handleStatusScopeChange)

    return () => {
      window.removeEventListener('cegeclim:status-scope-change', handleStatusScopeChange)
    }
  }, [])

  useEffect(() => {
function handleOpenCerfaKo() {
  void openCerfaModal();
}

window.addEventListener('cegeclim:open-cerfa-ko', handleOpenCerfaKo);

return () => {
  window.removeEventListener('cegeclim:open-cerfa-ko', handleOpenCerfaKo);
};
}, [])
const lastAppliedScopeSignatureRef = useRef<string | null>(null)
  useEffect(() => {
    if (!sessionChecked || accessLoading || !hasSession || !email) return
    if (isLoginPage || isUnauthorizedPage || isPdfPrintPage) return
    if (access.loading) return

    const scopeSignature = [
      email,
      access.allowedAgences.join('|'),
      access.allowedCollaborateurs.join('|'),
      statusScopeOverride?.agences && Array.isArray(statusScopeOverride.agences) ? statusScopeOverride.agences.join('|') : String(statusScopeOverride?.agences || ''),
      statusScopeOverride?.collaborateurs && Array.isArray(statusScopeOverride.collaborateurs) ? statusScopeOverride.collaborateurs.join('|') : String(statusScopeOverride?.collaborateurs || ''),
    ].join('::')

    if (lastAppliedScopeSignatureRef.current === scopeSignature) return
    lastAppliedScopeSignatureRef.current = scopeSignature

    const timer = setTimeout(() => {
      void refreshStatusIndicators({ force: true })
    }, 150)

    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    sessionChecked,
    accessLoading,
    hasSession,
    email,
    isLoginPage,
    isUnauthorizedPage,
    isPdfPrintPage,
    access.loading,
    access.allowedAgences.join('|'),
    access.allowedCollaborateurs.join('|'),
    statusScopeOverride?.agences && Array.isArray(statusScopeOverride.agences) ? statusScopeOverride.agences.join('|') : String(statusScopeOverride?.agences || ''),
    statusScopeOverride?.collaborateurs && Array.isArray(statusScopeOverride.collaborateurs) ? statusScopeOverride.collaborateurs.join('|') : String(statusScopeOverride?.collaborateurs || ''),
  ])


  useEffect(() => {
    if (!sessionChecked || accessLoading || !hasSession || !email) return
    if (isLoginPage || isUnauthorizedPage || isPdfPrintPage) return

    const initialTimer = setTimeout(() => {
      void refreshStatusIndicators({ force: true })
    }, 250)

    const interval = setInterval(() => {
      void refreshStatusIndicators()
    }, 5 * 60 * 1000)

    // Retour sur l'onglet : rafraîchit si les compteurs ont plus de 60 s
    // (le garde-fou de refreshStatusIndicators s'en charge).
    const onVisibility = () => {
      if (document.visibilityState === 'visible') void refreshStatusIndicators()
    }
    document.addEventListener('visibilitychange', onVisibility)

    return () => {
      clearTimeout(initialTimer)
      clearInterval(interval)
      document.removeEventListener('visibilitychange', onVisibility)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionChecked, accessLoading, hasSession, email, isLoginPage, isUnauthorizedPage])

  useEffect(() => {
    if (!sessionChecked || accessLoading || !hasSession || !email) return
    if (!pathname || isLoginPage || isUnauthorizedPage) return

    // 09/11/2026 (audit Supabase) : changer de page ne force plus le
    // rechargement des 6 à 8 compteurs d'alerte ; ils ne sont relus que s'ils
    // ont plus de 60 s. Les actions qui modifient une alerte (validation CERFA,
    // bouton Actualiser, changement de périmètre) forcent toujours.
    const routeTimer = setTimeout(() => {
      void refreshStatusIndicators()
    }, 250)

    return () => clearTimeout(routeTimer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname, sessionChecked, accessLoading, hasSession, email, isLoginPage, isUnauthorizedPage])

  if (isPdfPrintPage) {
    return (
      <>
        {children}
        <Analytics />
      </>
    )
  }

  if (isLoginPage) {
    return (
      <div style={{ margin: 0 }}>
        {children}
        <Analytics />
      </div>
    )
  }

  const handleLogout = async () => {
    // Décidé avant la déconnexion : après signOut les droits sont vidés et on
    // ne saurait plus vers quelle porte renvoyer.
    const destination = isFinancementOnly || isFinancementArea ? FINANCEMENT_LOGIN_PATH : LOGIN_PATH
    localStorage.removeItem('cegeclim_last_activity_at')
    await supabase.auth.signOut()
    router.replace(destination)
  }

  async function getUserAccessProfile(): Promise<UserAccessProfile | null> {
    if (!email) return null

    const { data, error } = await supabase
      .from('user_page_access')
      .select('*')
      .ilike('email', email.trim())
      .maybeSingle()

    if (error) {
      console.error('user_page_access status indicators', error)
      return null
    }

    return (data || { email }) as UserAccessProfile
  }

  async function refreshTodoSignal(accessProfile?: UserAccessProfile | null) {
    if (!email) return

    const profile = accessProfile || await getUserAccessProfile()
    const assigneeEmail = (cleanText(profile?.email) || email).toLowerCase()
    const legacyDisplayName = cleanText(profile?.display_name) || email.split('@')[0]
    const assigneeValues = Array.from(new Set([assigneeEmail, legacyDisplayName].map(cleanText).filter(Boolean)))

    if (!assigneeValues.length) {
      setTodoSignal({ status: 'green', count: 0 })
      return
    }

    try {
      const today = todayIso()

      // ÉVOLUTION (2026-10-15) : même règle que le mobile (RPC), qui compte
      // aussi les tâches d'un de mes groupes pas encore prises.
      const { data: rpcRows, error: rpcError } = await supabase.rpc('get_mes_taches_a_faire')
      if (!rpcError && Array.isArray(rpcRows)) {
        const open = rpcRows as Array<{ due_date: string | null }>
        const overdue = open.filter((r) => r.due_date && r.due_date < today).length
        setTodoSignal(
          open.length === 0
            ? { status: 'green', count: 0 }
            : { status: overdue > 0 ? 'red' : 'orange', count: open.length }
        )
        return
      }

      const assignedFilter = assigneeValues
        .map((value) => `assigned_to.eq.${String(value).replace(/,/g, '\\,')}`)
        .join(',')

      const openBase = () => supabase
        .from('todo_actions')
        .select('id', { count: 'exact', head: true })
        .or(assignedFilter)
        .not('status', 'in', '("Terminé","Annulé")')

      const { count: openCount, error: openError } = await openBase()
      if (openError) throw openError

      if (!(openCount || 0)) {
        setTodoSignal({ status: 'green', count: 0 })
        return
      }

      const { count: overdueCount, error: overdueError } = await openBase()
        .not('due_date', 'is', null)
        .lt('due_date', today)

      if (overdueError) throw overdueError

      setTodoSignal({
        status: (overdueCount || 0) > 0 ? 'red' : 'orange',
        count: openCount || 0,
      })
    } catch (error) {
      console.error('todo_actions status indicator', error)
      setTodoSignal({ status: 'green', count: 0 })
    }
  }

  function openTodoList() {
    window.open('/todo', '_blank', 'noopener,noreferrer')
  }

  function mapCerfaRows(rows: Record<string, any>[], tierAgencyByCode: Map<string, string>, allowedAgences: string[]) {
    return rows
      .filter((row) => cleanText(rawValue(row, ['projet', 'Projet'])))
      .filter((row) => {
        if (!allowedAgences.length) return true
        const tierCode = extractLeadingCode(rawValue(row, ['numero_tiers', 'numero_tiers_entete', 'code_tiers', 'tiers', 'client_code']))
        const agence = tierAgencyByCode.get(normalizeLoose(tierCode)) || ''
        return agenceMatchesAllowed(agence, allowedAgences)
      })
      .map((row, index) => {
        const numeroTiers = extractLeadingCode(rawValue(row, ['numero_tiers', 'numero_tiers_entete', 'code_tiers', 'tiers', 'client_code']))
        return {
          key: buildCerfaKey(row, index),
          raw: row,
          idValue: rawValue(row, ['id', 'ligne_id', 'uuid']) as string | number | null,
          dateFacture: formatDateFr(rawValue(row, ['date_facture', 'date_piece', 'date_document', 'date'])),
          numeroFacture: cleanText(rawValue(row, ['numero_piece', 'num_piece', 'numero_facture', 'facture', 'piece', 'document', 'document_no', 'no_document'])),
          lienFacture: cleanText(rawValue(row, ['lien_blg_doc', 'Lien_BLG_doc', 'url', 'lien', 'lien_doc'])),
          lienTiers: cleanText(rawValue(row, ['lien_blg_tiers', 'Lien_BLG_Tiers', 'url_tiers', 'lien_tiers'])),
          numeroTiers,
          intituleTiers: cleanText(rawValue(row, ['intitule_tiers', 'intitule_tiers_entete', 'nom_tiers', 'libelle_tiers', 'tiers_libelle', 'client', 'raison_sociale'])),
          reference: cleanText(rawValue(row, ['reference_article', 'reference', 'code_article', 'article', 'ref_article'])),
          projet: cleanText(rawValue(row, ['projet', 'Projet'])),
          collaborateur: cleanText(rawValue(row, ['collaborateur', 'collaborateur_tiers', 'collaborateur_facture', 'representant', 'commercial'])),
          agence: cleanText(rawValue(row, ['agence_collaborateur', 'agence', 'depot', 'agence_document'])),
          affaireDraft: cleanText(rawValue(row, ['affaire', 'Affaire'])),
          checked: false,
          saving: false,
        }
      })
  }

  async function refreshCerfaKo(accessProfile?: UserAccessProfile | null, options?: { detail?: boolean }) {
    const profile = accessProfile || await getUserAccessProfile()
    const allowedAgences = parseAllowedAgences((profile as any)?.allowed_agence ?? (profile as any)?.allowed_agences)
    const detail = Boolean(options?.detail)

    if (detail) {
      setCerfaLoading(true)
      setCerfaError(null)
    }

    try {
      const rpcName = detail ? 'get_cerfa_ko_rows_for_user' : 'get_cerfa_ko_count_for_user'
      const rpcAllowedAgences = allowedAgences.length ? allowedAgences : null
      const rpcArgs = detail
        ? { p_email: email, p_allowed_agences: rpcAllowedAgences, p_limit: 1000 }
        : { p_email: email, p_allowed_agences: rpcAllowedAgences }
      const { data: rpcData, error: rpcError } = await supabase.rpc(rpcName, rpcArgs)

      if (!rpcError) {
        if (!detail) {
          const countValue = Array.isArray(rpcData)
            ? Number((rpcData[0] as any)?.count ?? (rpcData[0] as any)?.nb_lignes ?? 0)
            : Number(rpcData ?? 0)
          setCerfaKoCount(Number.isFinite(countValue) ? countValue : 0)
          return
        }

        const rows = ((rpcData || []) as Record<string, any>[]).map((row, index) => ({
          key: buildCerfaKey(row, index),
          raw: row,
          idValue: rawValue(row, ['id', 'ligne_id', 'uuid']) as string | number | null,
          dateFacture: formatDateFr(rawValue(row, ['date_facture', 'date_piece', 'date_document', 'date'])),
          numeroFacture: cleanText(rawValue(row, ['numero_piece', 'num_piece', 'numero_facture', 'facture', 'piece', 'document', 'document_no', 'no_document'])),
          lienFacture: cleanText(rawValue(row, ['lien_blg_doc', 'Lien_BLG_doc', 'url', 'lien', 'lien_doc'])),
          lienTiers: cleanText(rawValue(row, ['lien_blg_tiers', 'Lien_BLG_Tiers', 'url_tiers', 'lien_tiers'])),
          numeroTiers: extractLeadingCode(rawValue(row, ['numero_tiers', 'numero_tiers_entete', 'code_tiers', 'tiers', 'client_code'])),
          intituleTiers: cleanText(rawValue(row, ['intitule_tiers', 'intitule_tiers_entete', 'nom_tiers', 'libelle_tiers', 'tiers_libelle', 'client', 'raison_sociale'])),
          reference: cleanText(rawValue(row, ['reference_article', 'reference', 'code_article', 'article', 'ref_article'])),
          projet: cleanText(rawValue(row, ['projet', 'Projet'])),
          collaborateur: cleanText(rawValue(row, ['collaborateur', 'collaborateur_tiers', 'collaborateur_facture', 'representant', 'commercial'])),
          agence: cleanText(rawValue(row, ['agence_collaborateur', 'agence', 'depot', 'agence_document'])),
          affaireDraft: cleanText(rawValue(row, ['affaire', 'Affaire'])),
          checked: false,
          saving: false,
        }))

        setCerfaRows(rows)
        setCerfaKoCount(rows.length)
        return
      }

      console.warn(`${rpcName} indisponible, fallback limité côté client`, rpcError)

      const selectColumns = [
        'id',
        'date_facture',
        'numero_piece',
        'numero_tiers_entete',
        'intitule_tiers_entete',
        'reference_article',
        'projet',
        'affaire',
      ].join(',')

      const { data: factureRows, error: factureError, count } = await supabase
        .from('facture_lignes')
        .select(detail ? selectColumns : 'id', { count: 'exact', head: !detail })
        .not('projet', 'is', null)
        .neq('projet', '')
        .limit(detail ? 1000 : 1)

      if (factureError) throw factureError

      if (!detail) {
        setCerfaKoCount(count || 0)
        return
      }

      const projetRows = ((factureRows || []) as Record<string, any>[]).filter((row) => cleanText(rawValue(row, ['projet', 'Projet'])))
      const mapped = mapCerfaRows(projetRows, new Map<string, string>(), allowedAgences)
      setCerfaRows(mapped)
      setCerfaKoCount(mapped.length)
    } catch (exception: any) {
      console.error('CERFA KO status indicator', exception)
      if (detail) setCerfaError(exception?.message || String(exception))
      if (detail) setCerfaRows([])
      setCerfaKoCount(0)
    } finally {
      if (detail) setCerfaLoading(false)
    }
  }

  async function refreshCertificationSignals(accessProfile?: UserAccessProfile | null) {
    const allowedAgences = getAllowedAgencesForStatus(accessProfile)
    const allowedCollaborateurs = getAllowedCollaborateursForStatus(accessProfile)

    try {
      const { data, error } = await supabase.rpc('get_client_certification_alert_rows', {
        p_kind: 'capacite',
        p_limit: 10000,
      })

      if (error) throw error

      const enrichedRows = await enrichCertificationRowsWithAgence((data || []) as Record<string, any>[])
      const rows = filterCertificationRowsForAccess(
        enrichedRows,
        allowedAgences,
        allowedCollaborateurs
      )

      const expiredCount = rows.filter((row) => String(row.alert_status || '').toLowerCase() === 'expired').length
      const soonCount = rows.filter((row) => String(row.alert_status || '').toLowerCase() !== 'expired').length
      const count = rows.length

      setCertificationSignals({
        capacite: {
          status: expiredCount > 0 ? 'red' : count > 0 ? 'orange' : 'green',
          count,
          expiredCount,
          soonCount,
        },
      })
    } catch (error) {
      console.error('Alertes certifications clients', error)

      if (allowedAgences.length > 0 || allowedCollaborateurs.length > 0) {
        setCertificationSignals({
          capacite: { status: 'green', count: 0, expiredCount: 0, soonCount: 0 },
        })
        return
      }

      try {
        const { data, error: summaryError } = await supabase.rpc('get_client_certification_alert_summary')
        if (summaryError) throw summaryError

        const next: Record<CertificationAlertKind, CertificationSignal> = {
          capacite: { status: 'green', count: 0, expiredCount: 0, soonCount: 0 },
        }

        ;((data || []) as any[]).forEach((row) => {
          const kind = String(row.kind || '').toLowerCase() as CertificationAlertKind
          if (kind !== 'capacite') return

          next[kind] = {
            status: (row.status || 'green') as StatusLevel,
            count: Number(row.total_count || 0),
            expiredCount: Number(row.expired_count || 0),
            soonCount: Number(row.soon_count || 0),
          }
        })

        setCertificationSignals(next)
      } catch (summaryException) {
        console.error('Résumé alertes certifications clients', summaryException)
        setCertificationSignals({
          capacite: { status: 'green', count: 0, expiredCount: 0, soonCount: 0 },
        })
      }
    }
  }


  async function refreshControleFraisPortSignal(accessProfile?: UserAccessProfile | null) {
    const allowedAgences = getAllowedAgencesForStatus(accessProfile)
    const allowedCollaborateurs = getAllowedCollaborateursForStatus(accessProfile)

    try {
      const { data, error } = await supabase
        .from('v_controle_frais_port_groupes')
        .select('agences,representants,statut_groupe,nb_bl_a_supprimer,nb_actions')
        .neq('statut_groupe', 'OK')
        .limit(20000)

      if (error) throw error

      const rows = ((data || []) as Record<string, any>[]).filter((row) => {
        const agenceOk = allowedAgences.length === 0 || agenceMatchesAllowed(cleanText(row.agences), allowedAgences)
        const collaborateurOk = allowedCollaborateurs.length === 0 || collaborateurMatchesAllowed(cleanText(row.representants), allowedCollaborateurs)
        return agenceOk && collaborateurOk
      })

      const missingGroups = rows.filter((row) => cleanText(row.statut_groupe) === 'FRAIS_PORT_MANQUANT').length
      const blToRemove = rows.reduce((sum, row) => sum + Number(row.nb_bl_a_supprimer || 0), 0)
      const otherGroups = rows.filter((row) => {
        const status = cleanText(row.statut_groupe)
        return status !== 'FRAIS_PORT_MANQUANT' && Number(row.nb_bl_a_supprimer || 0) <= 0
      }).length
      const count = missingGroups + blToRemove + otherGroups

      setControleFraisPortSignal({
        status: missingGroups > 0 || blToRemove > 0 ? 'red' : otherGroups > 0 ? 'orange' : 'green',
        count,
        missingGroups,
        blToRemove,
        otherGroups,
      })
    } catch (error) {
      console.error('Contrôle frais de port status indicator', error)
      setControleFraisPortSignal({
        status: 'green',
        count: 0,
        missingGroups: 0,
        blToRemove: 0,
        otherGroups: 0,
      })
    }
  }

  function openControleFraisPort() {
    const target = `/portefeuille-livraison?controle=controle-frais-port&open=${Date.now()}`
    router.push(target)
    window.dispatchEvent(new CustomEvent('cegeclim:open-controle-frais-port'))
  }

  /** Pastille "CDC liv < M-2" : CDC dont la livraison est antérieure au 1er
   * jour du mois M-2 (règle glissante, cf. lib/cdcRetard.ts). Le fallback
   * mois_livraison = AVANT_2026 couvre les pièces sans date exploitable. */
  async function refreshCdcLivAvant2026Signal(accessProfile?: UserAccessProfile | null) {
    const allowedAgences = getAllowedAgencesForStatus(accessProfile)
    const allowedCollaborateurs = getAllowedCollaborateursForStatus(accessProfile)

    try {
      const threshold = getCdcRetardThresholdIso()
      let query = supabase
        .from('v_portefeuille_livraison_lignes')
        .select('type_document,numero_document,numero_tiers,agence,representant,mois_livraison,date_livraison')
        .eq('type_document', 'CDC')
        .or(`mois_livraison.eq.AVANT_2026,date_livraison.lt.${threshold}`)

      if (allowedAgences.length > 0) {
        query = query.in('agence', allowedAgences)
      }

      if (allowedCollaborateurs.length > 0) {
        query = query.in('representant', allowedCollaborateurs)
      }

      const { data, error } = await query.limit(50000)
      if (error) throw error

      const distinctDocuments = new Set(
        ((data || []) as Record<string, any>[]).map((row) => [
          cleanText(row.type_document),
          cleanText(row.numero_document),
          cleanText(row.numero_tiers),
        ].join('::'))
      )

      const countValue = distinctDocuments.size

      setCdcLivAvant2026Signal({
        status: countValue > 0 ? 'red' : 'green',
        count: countValue,
      })
    } catch (error) {
      console.error('CDC liv < M-2 status indicator', error)
      setCdcLivAvant2026Signal({ status: 'green', count: 0 })
    }
  }

  /** Ouvre le portefeuille directement filtré sur les CDC en retard
   * (paramètre ?cdc=retard lu au montage + événement pour le cas où la
   * page est déjà affichée). */
  function openCdcLivAvant2026() {
    router.push(`/portefeuille-livraison?cdc=retard&open=${Date.now()}`)
    window.dispatchEvent(new CustomEvent('cegeclim:open-cdc-retard'))
  }

  /** Pastille « Commande non complète à la date de livraison client » :
   * statuts RUPTURE + RECEPTION_TARDIVE, livraison <= aujourd'hui
   * + COUVERTURE_HORIZON_MOIS, périmètre agences / collaborateurs de
   * l'utilisateur. Compte les CDC distincts (et, pour le Centre d'alertes,
   * les lignes et les clients).
   *
   * ÉVOLUTION (2026-10-01) : lit alerte_couverture_stock_cache au lieu de
   * v_portefeuille_couverture_stock. La vue recalculait toute la couverture
   * stock à chaque page ouverte (~1 000 appels/jour à ~1,8 s) ; le cache
   * contient les mêmes lignes (mêmes colonnes, mêmes statuts), recalculées
   * toutes les 10 minutes côté base, et applique le même périmètre
   * utilisateur (RLS via interne.v_activite_lignes_visibles). L'écran
   * Portefeuille livraison continue de lire la vue en direct. */
  async function refreshCouvertureStockSignal(accessProfile?: UserAccessProfile | null) {
    const allowedAgences = getAllowedAgencesForStatus(accessProfile)
    const allowedCollaborateurs = getAllowedCollaborateursForStatus(accessProfile)

    try {
      const horizon = new Date()
      horizon.setMonth(horizon.getMonth() + COUVERTURE_HORIZON_MOIS)
      const horizonIso = `${horizon.getFullYear()}-${String(horizon.getMonth() + 1).padStart(2, '0')}-${String(horizon.getDate()).padStart(2, '0')}`

      let query = supabase
        .from('alerte_couverture_stock_cache')
        .select('numero_document,numero_tiers,date_livraison,statut_couverture,agence,representant')
        .in('statut_couverture', ['RUPTURE', 'RECEPTION_TARDIVE'])
        .lte('date_livraison', horizonIso)

      if (allowedAgences.length > 0) query = query.in('agence', allowedAgences)
      if (allowedCollaborateurs.length > 0) query = query.in('representant', allowedCollaborateurs)

      const { data, error } = await query.limit(50000)
      if (error) throw error

      const rows = (data || []) as Record<string, any>[]
      const documents = new Set(rows.map((row) => cleanText(row.numero_document)).filter(Boolean))
      const clients = new Set(rows.map((row) => cleanText(row.numero_tiers)).filter(Boolean))

      setCouvertureStockSignal({
        status: documents.size > 0 ? 'red' : 'green',
        count: documents.size,
        nbLignes: rows.length,
        nbClients: clients.size,
      })
    } catch (error) {
      console.error('Couverture stock status indicator', error)
      setCouvertureStockSignal({ status: 'green', count: 0, nbLignes: 0, nbClients: 0 })
    }
  }

  /** Alerte « Date de livraison interdite » : CDC à traiter (sans action ou
   * action non confirmée après synchro), périmètre via RLS. Si le contrôle
   * n'est pas encore installé en base, l'alerte reste à 0. */
  async function refreshPromessesSignal() {
    const a = await fetchPromessesAlerte()
    setPromessesSignal({ count: a.aTraiter, enAttente: a.enAttente, nonConfirmee: a.nonConfirmee, indisponible: a.indisponible })
  }

  /** Alerte « Valeurs BLG ≠ Sage » (30/12/2026) : commandes dont le prix, la remise ou la quantité
   * s'est écarté de la photo Sage. Masquée si le contrôle n'est pas installé en base. */
  async function refreshPhotoSageSignal() {
    const { data, error } = await supabase.rpc('compter_alertes_photo')
    if (error || !data) { setPhotoSageSignal(null); return }
    const d = data as { commandes: number; remises: number; impact: number }
    setPhotoSageSignal({ commandes: Number(d.commandes), remises: Number(d.remises), impact: Number(d.impact) })
  }

  function openPromessesInterdites() {
    router.push(`${PROMESSES_URL}&open=${Date.now()}`)
    window.dispatchEvent(new CustomEvent(PROMESSES_OPEN_EVENT))
  }

  /** Ouvre le portefeuille filtré sur les commandes non complètes à la date
   * de livraison : l'écran lit ?couverture=non-servable au montage (types
   * CDC, filtre couverture, horizon 2 mois) et l'événement couvre le cas où
   * il est déjà affiché. */
  function openCouvertureStock() {
    router.push(`/portefeuille-livraison?couverture=non-servable&open=${Date.now()}`)
    window.dispatchEvent(new CustomEvent('cegeclim:open-couverture-stock'))
  }

  // ── Cohérence données : lecture du statut + détail à la demande ───────
  // Le statut lui-même (status/koMonths/maxAbsEcart) vient d'une simple
  // lecture de la table singleton data_coherence_alert_status, déjà tenue
  // à jour par un cron horaire + un hook en fin de synchro Sage (cf.
  // refresh_data_coherence_alert_status() côté base) -- aucun recalcul au
  // chargement de la page, donc aucun impact sur les temps de réponse.
  async function refreshDataCoherenceSignal() {
    try {
      const { data, error } = await supabase
        .from('data_coherence_alert_status')
        .select('status,ko_months,checked_months,max_abs_ecart,last_checked_at')
        .eq('singleton', true)
        .maybeSingle()

      if (error) throw error

      const status = String(data?.status || 'ok').toLowerCase() === 'ko' ? 'red' : 'green'
      setDataCoherenceSignal({
        status,
        koMonths: Number(data?.ko_months || 0),
        checkedMonths: Number(data?.checked_months || 0),
        maxAbsEcart: Number(data?.max_abs_ecart || 0),
        lastCheckedAt: data?.last_checked_at || null,
      })
    } catch (error) {
      console.error('data_coherence_alert_status status indicator', error)
      setDataCoherenceSignal({ status: 'green', koMonths: 0, checkedMonths: 0, maxAbsEcart: 0, lastCheckedAt: null })
    }
  }

  /** Détail au clic : relit get_monthly_data_reconciliation() sur la même
   * fenêtre (M-3 -> M, stockée dans data_coherence_alert_status) et ne
   * garde que les mois en écart -- mêmes règles exactes que l'écran
   * "Contrôle des agrégats" (/Import, onglet Contrôles). */
  async function openDataCoherenceModal() {
    setDataCoherenceModalOpen(true)
    setDataCoherenceLoading(true)
    setDataCoherenceError(null)

    try {
      const { data: statusRow, error: statusError } = await supabase
        .from('data_coherence_alert_status')
        .select('date_debut,date_fin')
        .eq('singleton', true)
        .maybeSingle()
      if (statusError) throw statusError

      const dateDebut = statusRow?.date_debut || null
      const dateFin = statusRow?.date_fin || null
      if (!dateDebut || !dateFin) throw new Error('Aucune période de contrôle enregistrée pour le moment.')

      const { data, error } = await supabase.rpc('get_monthly_data_reconciliation', {
        p_date_debut: dateDebut,
        p_date_fin: dateFin,
      })
      if (error) throw error

      const tolerance = 0.01
      const rows = ((data || []) as Record<string, any>[])
        .map((row) => {
          const facturesLignes = Number(row.factures_lignes || 0)
          const devisLignes = Number(row.devis_lignes || 0)
          const issues: string[] = []
          if (Math.abs(Number(row.factures_cache || 0) - facturesLignes) > tolerance) issues.push('Factures cache')
          if (Math.abs(Number(row.factures_indicateur || 0) - facturesLignes) > tolerance) issues.push('Factures indicateur')
          if (Math.abs(Number(row.factures_flux || 0) - facturesLignes) > tolerance) issues.push('Factures flux')
          if (Math.abs(Number(row.devis_cache || 0) - devisLignes) > tolerance) issues.push('Devis cache')
          if (Math.abs(Number(row.devis_indicateur || 0) - devisLignes) > tolerance) issues.push('Devis indicateur')
          if (Math.abs(Number(row.devis_flux || 0) - devisLignes) > tolerance) issues.push('Devis flux')
          if (Math.abs(Number(row.ecart_cdc_source_vs_flux || 0)) > tolerance) issues.push('CDC flux')
          if (Math.abs(Number(row.ecart_bl_source_vs_flux || 0)) > tolerance) issues.push('BL flux')

          const ecartMax = Math.max(
            Math.abs(Number(row.factures_cache || 0) - facturesLignes),
            Math.abs(Number(row.factures_indicateur || 0) - facturesLignes),
            Math.abs(Number(row.factures_flux || 0) - facturesLignes),
            Math.abs(Number(row.devis_cache || 0) - devisLignes),
            Math.abs(Number(row.devis_indicateur || 0) - devisLignes),
            Math.abs(Number(row.devis_flux || 0) - devisLignes),
            Math.abs(Number(row.ecart_cdc_source_vs_flux || 0)),
            Math.abs(Number(row.ecart_bl_source_vs_flux || 0))
          )

          return { annee: Number(row.annee), mois: Number(row.mois), issues, ecartMax }
        })
        .filter((row) => row.issues.length > 0)
        .sort((a, b) => (a.annee - b.annee) || (a.mois - b.mois))

      setDataCoherenceRows(rows)
    } catch (error: any) {
      console.error('Détail cohérence données', error)
      setDataCoherenceRows([])
      setDataCoherenceError(error?.message || String(error))
    } finally {
      setDataCoherenceLoading(false)
    }
  }

  /** Relance immédiate du calcul de statut (sans attendre le prochain cron
   * horaire ni la prochaine synchro Sage), déclenchée depuis la modale. */
  async function triggerDataCoherenceRefresh() {
    setDataCoherenceRefreshing(true)
    try {
      const { error } = await supabase.rpc('refresh_data_coherence_alert_status')
      if (error) throw error
      await refreshDataCoherenceSignal()
      await openDataCoherenceModal()
    } catch (error: any) {
      console.error('Relance cohérence données', error)
      setDataCoherenceError(error?.message || String(error))
    } finally {
      setDataCoherenceRefreshing(false)
    }
  }

  function openDataCoherenceControlScreen() {
    router.push('/Import')
    setDataCoherenceModalOpen(false)
  }

  async function openCertificationModal(kind: CertificationAlertKind) {
    setCertificationModalKind(kind)
    setCertificationModalOpen(true)
    setCertificationLoading(true)
    setCertificationError(null)

    try {
      const profile = await getUserAccessProfile()
      const allowedAgences = getAllowedAgencesForStatus(profile)
      const allowedCollaborateurs = getAllowedCollaborateursForStatus(profile)

      const { data, error } = await supabase.rpc('get_client_certification_alert_rows', {
        p_kind: kind,
        p_limit: 10000,
      })

      if (error) throw error

      const enrichedRows = await enrichCertificationRowsWithAgence((data || []) as Record<string, any>[])
      const rows = filterCertificationRowsForAccess(
        enrichedRows,
        allowedAgences,
        allowedCollaborateurs
      ) as CertificationAlertRow[]

      setCertificationRows(rows)

      const expiredCount = rows.filter((row) => String(row.alert_status || '').toLowerCase() === 'expired').length
      const soonCount = rows.length - expiredCount
      setCertificationSignals((current) => ({
        ...current,
        [kind]: {
          status: expiredCount > 0 ? 'red' : rows.length > 0 ? 'orange' : 'green',
          count: rows.length,
          expiredCount,
          soonCount,
        },
      }))
    } catch (error: any) {
      console.error('Détail alertes certifications clients', error)
      setCertificationRows([])
      setCertificationError(error?.message || String(error))
    } finally {
      setCertificationLoading(false)
    }
  }

  async function refreshStatusIndicators(options?: { force?: boolean }) {
    if (!email || isLoginPage || isUnauthorizedPage) return
    if (!hasVisibleStatusLights) return

    const now = Date.now()
    // 09/11/2026 (audit Supabase) : onglet masqué = aucun rafraîchissement
    // automatique ; il reprend au retour sur l'onglet (écouteur visibilitychange).
    if (!options?.force && typeof document !== 'undefined' && document.visibilityState === 'hidden') return
    if (!options?.force && now - lastStatusRefreshRef.current < 60_000) return
    if (options?.force && now - lastStatusRefreshRef.current < 800) return
    lastStatusRefreshRef.current = now

    const profile = await getUserAccessProfile()
    const tasks: Promise<unknown>[] = []

    if (rights.show_alert_todo) {
      tasks.push(refreshTodoSignal(profile))
    } else {
      setTodoSignal({ status: 'green', count: 0 })
    }

    if (rights.show_alert_cerfa_ko) {
      tasks.push(refreshCerfaKo(profile, { detail: false }))
    } else {
      setCerfaKoCount(0)
      setCerfaRows([])
      setCerfaModalOpen(false)
    }

    if (rights.show_alert_capacite_gaz) {
      tasks.push(refreshCertificationSignals(profile))
    } else {
      setCertificationSignals({
        capacite: { status: 'green', count: 0, expiredCount: 0, soonCount: 0 },
      })
      setCertificationModalOpen(false)
    }

    if (rights.show_alert_cdc_liv_avant_2026) {
      tasks.push(refreshCdcLivAvant2026Signal(profile))
      // La pastille « Commande non complète… » suit le droit de la pastille
      // CDC (même écran cible, même périmètre). Pour la découpler : ajouter un
      // droit show_alert_couverture_stock dans access_profiles /
      // user_page_access / AccessContext et remplacer le test ici et dans
      // le bandeau.
      tasks.push(refreshCouvertureStockSignal(profile))
    } else {
      setCdcLivAvant2026Signal({ status: 'green', count: 0 })
      setCouvertureStockSignal({ status: 'green', count: 0, nbLignes: 0, nbClients: 0 })
    }

    // (2026-10-20) Droit dédié, indépendant de l'alerte CDC.
    if (rights.show_alert_dates_interdites) {
      tasks.push(refreshPromessesSignal())
    } else {
      setPromessesSignal({ count: 0, enAttente: 0, nonConfirmee: 0, indisponible: true })
    }

    if (rights.can_projetblg) tasks.push(refreshPhotoSageSignal())
    else setPhotoSageSignal(null)

    if (rights.show_alert_controle_frais_port) {
      tasks.push(refreshControleFraisPortSignal(profile))
    } else {
      setControleFraisPortSignal({
        status: 'green',
        count: 0,
        missingGroups: 0,
        blToRemove: 0,
        otherGroups: 0,
      })
    }

    if (showDataCoherence) {
      tasks.push(refreshDataCoherenceSignal())
    } else {
      setDataCoherenceSignal({ status: 'green', koMonths: 0, checkedMonths: 0, maxAbsEcart: 0, lastCheckedAt: null })
      setDataCoherenceModalOpen(false)
    }

    await Promise.all(tasks)
  }

  async function openCerfaModal() {
    setCerfaModalOpen(true)
    await refreshCerfaKo(undefined, { detail: true })
  }

  function updateCerfaRow(key: string, patch: Partial<CerfaKoRow>) {
    setCerfaRows((current) => current.map((row) => row.key === key ? { ...row, ...patch } : row))
  }

  async function validateCerfaRow(row: CerfaKoRow) {
    const affaire = cleanText(row.affaireDraft)
    if (!row.checked) {
      alert('Coche la ligne à régulariser avant de valider.')
      return
    }
    if (!affaire) {
      alert('Renseigne le champ Affaire avant de valider.')
      return
    }

    updateCerfaRow(row.key, { saving: true })

    try {
      const { data, error } = await supabase.rpc('validate_cerfa_ko_line', {
        p_row_locator: cleanText(row.idValue),
        p_numero_piece: row.numeroFacture || null,
        p_numero_tiers: row.numeroTiers || null,
        p_reference_article: row.reference || null,
        p_projet: row.projet || null,
        p_affaire: affaire,
      })

      if (error) throw error
      if (!Number(data || 0)) throw new Error('Aucune ligne CERFA n’a été mise à jour. Actualise la liste puis réessaie.')

      setCerfaRows((current) => current.filter((item) => item.key !== row.key))
      setCerfaKoCount((count) => Math.max(0, count - 1))
      void refreshStatusIndicators({ force: true })
    } catch (exception: any) {
      console.error('Validation CERFA KO', exception)
      alert(`Impossible d'enregistrer la régularisation CERFA : ${exception?.message || exception}`)
      updateCerfaRow(row.key, { saving: false })
    }
  }

  // ── Centre d'alertes : mêmes pastilles, mêmes actions, exposées au reste
  // de l'app (bloc « Mes alertes » de l'accueil) via AlertsContext. Chaque
  // alerte porte son objectif et l'action attendue (validés par Arnaud le
  // 2026-09-16). ────────────────────────────────────────────────────────────
  const alertItems: AlertItem[] = []
  if (rights.show_alert_cerfa_ko) {
    alertItems.push({
      key: 'cerfa',
      label: 'CERFA',
      description: 'Lignes de facture avec projet sans affaire : CERFA KO en attente de régularisation.',
      status: cerfaKoCount > 0 ? 'red' : 'green',
      count: cerfaKoCount,
      unit: 'ligne(s)',
      objective: '0',
      objectiveLabel: 'ligne sans CERFA',
      expected: 'Relancer le client pour obtenir le CERFA, puis renseigner l’affaire sur la ligne de facture.',
      clickable: cerfaKoCount > 0,
      onOpen: () => void openCerfaModal(),
    })
  }
  if (rights.show_alert_cdc_liv_avant_2026) {
    alertItems.push({
      key: 'cdc-retard',
      label: CDC_RETARD_LABEL,
      description: `Commandes clients dont la date de livraison est dans le passé (${getCdcRetardDescription()}).`,
      status: cdcLivAvant2026Signal.status,
      count: cdcLivAvant2026Signal.count,
      unit: 'commande(s)',
      objective: '0',
      objectiveLabel: 'commande avec une date de livraison passée',
      expected: 'Appeler le client et recaler la date de livraison de la commande dans SAGE / BLG.',
      clickable: cdcLivAvant2026Signal.count > 0,
      onOpen: openCdcLivAvant2026,
    })
    alertItems.push({
      key: 'couverture-stock',
      label: COUVERTURE_ALERT_LABEL,
      description: `Commandes clients à livrer dans les ${COUVERTURE_HORIZON_MOIS} mois dont au moins une ligne n'est pas disponible à la date de livraison saisie dans SAGE / BLG (rupture ou réception fournisseur tardive) — ${couvertureStockSignal.nbLignes} ligne(s), ${couvertureStockSignal.nbClients} client(s).`,
      status: couvertureStockSignal.status,
      count: couvertureStockSignal.count,
      unit: 'commande(s)',
      objective: '0',
      objectiveLabel: 'commande incomplète à sa date de livraison',
      expected: 'La liste donne le ou les articles non disponibles et la date à laquelle la commande client sera complète. Une fois ces informations connues :',
      expectedSteps: [
        'Voir si une substitution est possible (autre référence).',
        'Voir si une autre commande client peut être dépriorisée.',
        'Contacter le client pour valider la solution envisagée, puis modifier ou recaler la date de livraison de la commande dans SAGE / BLG.',
      ],
      clickable: couvertureStockSignal.count > 0,
      onOpen: openCouvertureStock,
    })
  }
  // Masquée tant que le contrôle n'est pas installé en base.
  if (rights.show_alert_dates_interdites && !promessesSignal.indisponible) alertItems.push({
    key: 'promesses-interdites',
    label: PROMESSES_ALERT_LABEL,
    description: `Commandes clients créées depuis ${PROMESSES_FENETRE_JOURS} jours avec une date de livraison promise sans tenir compte du stock : intenable, ou prise sur le stock d'une commande plus ancienne qu'aucun arrivage ne recouvre à temps${promessesSignal.nonConfirmee > 0 ? ` — dont ${promessesSignal.nonConfirmee} action(s) non confirmée(s) après synchro` : ''}${promessesSignal.enAttente > 0 ? ` · ${promessesSignal.enAttente} en attente de synchro` : ''}.`,
    status: promessesSignal.count > 0 ? 'red' : 'green',
    count: promessesSignal.count,
    unit: 'commande(s)',
    objective: '0',
    objectiveLabel: 'commande avec une date de livraison interdite',
    expected: 'Pour chaque commande de la liste (Portefeuille livraison), dès sa saisie :',
    expectedSteps: [
      'Décaler la date de livraison dans SAGE / BLG — au plus tôt la « date proposée » (si elle suppose un appro, le faire lancer le jour même) — après accord du client ;',
      'ou déprioriser une autre commande de votre portefeuille (liste d’aide) en lui donnant une date de livraison tenable dans SAGE / BLG ;',
      'Saisir l’action et un commentaire : la vérification se fait à la synchro suivante.',
    ],
    clickable: true,
    onOpen: openPromessesInterdites,
  })
  if (rights.can_projetblg && photoSageSignal) alertItems.push({
    key: 'photo-sage',
    label: 'Prix ou remises modifiés dans BLG',
    description: `Commandes dont une ligne n'a plus la valeur de Sage dans BLG${photoSageSignal.remises > 0 ? `, dont ${photoSageSignal.remises} avec une remise perdue` : ''} (effet sur les prix : ${photoSageSignal.impact.toLocaleString('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 })} HT).`,
    status: photoSageSignal.commandes > 0 ? 'red' : 'green',
    count: photoSageSignal.commandes,
    unit: 'commande(s)',
    objective: '0',
    objectiveLabel: 'commande avec une valeur différente de Sage',
    expected: 'Pour chaque commande de la liste :',
    expectedSteps: [
      'Remettre dans BLG le prix ou la remise de Sage, indiqués ligne par ligne ;',
      'ou choisir « Changement voulu » si la modification est normale.',
    ],
    clickable: true,
    onOpen: () => router.push('/controle-sage-blg/portefeuille-blg-sage?vue=alertes'),
  })
  if (rights.show_alert_controle_frais_port) {
    alertItems.push({
      key: 'frais-port',
      label: 'Frais de port',
      description: `${controleFraisPortSignal.missingGroups} groupe(s) sans port, ${controleFraisPortSignal.blToRemove} BL à supprimer, ${controleFraisPortSignal.otherGroups} groupe(s) à vérifier.`,
      status: controleFraisPortSignal.status,
      count: controleFraisPortSignal.count,
      unit: 'action(s)',
      objective: '0',
      objectiveLabel: 'BL avec des frais de port à corriger',
      expected: 'Corriger les frais de port (en trop ou manquants) sur les BL concernés, avant facturation.',
      clickable: true,
      onOpen: openControleFraisPort,
    })
  }
  if (rights.show_alert_capacite_gaz) {
    alertItems.push({
      key: 'capacite-gaz',
      label: 'Capacité gaz',
      description: `Clients dont la capacité gaz expire dans moins d'un mois (${certificationSignals.capacite.expiredCount} expirée(s), ${certificationSignals.capacite.soonCount} à échéance).`,
      status: certificationSignals.capacite.status,
      count: certificationSignals.capacite.count,
      unit: 'client(s)',
      objective: 'Vigilance',
      objectiveLabel: 'pas d’objectif chiffré',
      expected: 'Pour information : anticiper avec le client le renouvellement de son attestation de capacité avant l’échéance.',
      clickable: certificationSignals.capacite.count > 0,
      onOpen: () => void openCertificationModal('capacite'),
    })
  }
  if (rights.show_alert_todo) {
    alertItems.push({
      key: 'todo',
      label: 'À faire',
      description: todoSignal.status === 'red' ? 'Tâches ouvertes qui vous sont assignées, dont au moins une en retard.' : 'Tâches ouvertes qui vous sont assignées.',
      status: todoSignal.status,
      count: todoSignal.count,
      unit: 'tâche(s)',
      objective: '0',
      objectiveLabel: 'tâche en retard',
      expected: 'Traiter ou replanifier les tâches qui vous sont assignées dans la Todo List.',
      clickable: true,
      onOpen: openTodoList,
    })
  }
  if (showDataCoherence) {
    alertItems.push({
      key: 'coherence',
      label: 'Cohérence',
      description: `Mois en écart entre lignes sources, caches, indicateurs et flux (${dataCoherenceSignal.koMonths}/${dataCoherenceSignal.checkedMonths} mois contrôlés).`,
      status: dataCoherenceSignal.status,
      count: dataCoherenceSignal.koMonths,
      unit: 'mois',
      objective: '0',
      objectiveLabel: 'mois en écart',
      expected: 'Contrôle technique des données : signaler à l’administrateur tout mois en écart. Aucune action commerciale attendue.',
      clickable: true,
      onOpen: () => void openDataCoherenceModal(),
    })
  }

  const alertsContextValue = {
    items: alertItems,
    activeCount: alertItems.filter((item) => item.count > 0).length,
    totalCount: alertItems.reduce((sum, item) => sum + item.count, 0),
    alertCenterOpen,
    openAlertCenter: () => setAlertCenterOpen(true),
    closeAlertCenter: () => setAlertCenterOpen(false),
    refresh: () => void refreshStatusIndicators({ force: true }),
  }

  // Bandeau (13/10/2026) : fil d'actualité à la place des pastilles d'alerte.
  const showNewsTicker = hasSession && !isFinancementOnly
  const alertsActiveCount = alertsContextValue.activeCount

  return (
    <AlertsContext.Provider value={alertsContextValue}>
    <div
      data-theme={contentTheme}
      style={{
        ...styles.app,
        backgroundImage: `var(--cg-app-veil), url("${backgroundImageUrl}")`,
      }}
    >
      <AutoLogout />

      <style>{tc(`
        .cgcAlerte:hover { border-color: rgba(255,255,255,0.24); filter: brightness(1.12); }
        .cgcLogout:hover { color: #fff; border-color: rgba(255,255,255,0.4); background: rgba(255,255,255,0.05); }
        .cgcMenuBtn:hover { background: rgba(166,161,129,0.22); color: #fff; border-color: rgba(166,161,129,0.7); }
        .cgcTreeBtn:hover { background: rgba(255,255,255,0.08); color: #fff; border-color: rgba(255,255,255,0.3); }
        .cgcTreeGhost:hover { background: rgba(255,255,255,0.10); color: #fff; }
        .cgcTreeHome:hover { background: rgba(166,161,129,0.18); }
        .cgcTreeBloc:hover { background: rgba(255,255,255,0.07); }
        .cgcTreePage:hover { background: rgba(255,255,255,0.08); color: #fff; }
        .cgcAlertsHeading:hover { background: rgba(255,255,255,0.08); }
        .cgcAlertCard:not(:disabled):hover { background: rgba(255,255,255,0.10); border-color: rgba(255,255,255,0.3); transform: translateY(-1px); }
        .cgcAlertCard:focus-visible, .cgcAlertsHeading:focus-visible { outline: 2px solid #F5F3EC; outline-offset: 2px; }
        .cgcMenuBtn:focus-visible, .cgcTreeBtn:focus-visible, .cgcTreePage:focus-visible, .cgcTreeBloc:focus-visible { outline: 2px solid #F5F3EC; outline-offset: 2px; }
      `)}</style>

      <div style={styles.overlay}>
        {isMobile ? (
          <MobileBrandBar
            onLogout={handleLogout}
            showNouveautes={hasSession && !isFinancementOnly}
            showTaskAlerts={hasSession && !isFinancementOnly}
            salutation={hasSession && !isFinancementOnly ? nomSalutation : ''}
          />
        ) : (
          <header
            data-cegeclim-header="true"
            data-theme={theme}
            style={{
              ...styles.header,
              ...((pageFloatingLayerOpen || headerHiddenForScroll) ? styles.headerHiddenForFloatingLayer : {}),
            }}
          >
            <div style={styles.top}>
              <div style={styles.left}>
                <img
                  src="https://gchwihltydsplarhveyv.supabase.co/storage/v1/object/sign/Agences/cegecilm%20officiel.jpg?token=eyJraWQiOiJzdG9yYWdlLXVybC1zaWduaW5nLWtleV8yZWU1N2MxYS05ZjJjLTQ1OTItYjE0Ny03ZGE2YzlmOTRmMDIiLCJhbGciOiJIUzI1NiJ9.eyJ1cmwiOiJBZ2VuY2VzL2NlZ2VjaWxtIG9mZmljaWVsLmpwZyIsImlhdCI6MTc3NDY1MTM3OSwiZXhwIjo0ODk2NzE1Mzc5fQ.ePcMFHir7RsvdR-cR7nwh83H03S8oihNKwVgK2eCmy0"
                  style={styles.logo}
                  alt="CEGECLIM"
                />
                <div>
                  <div style={styles.subtitle}>
                    {isFinancementOnly ? 'Primes CEE et dossiers de financement' : 'Concessionnaire agréé de Bosch Home Comfort Group'}
                  </div>
                  <div style={styles.title}>
                    {isFinancementOnly ? 'Aides financières CEGECLIM' : <>Hitachi Cooling &amp; Heating</>}
                  </div>
                </div>
              </div>

              {isAccueilPage && !isFinancementOnly ? (
                <div
                  style={styles.centerAccueil}
                  title="Choisissez un bloc ; le bouton MENU du bandeau vous ramène ici."
                >
                  <div style={styles.center}>Bonjour{nomSalutation ? `, ${nomSalutation}` : ''}</div>
                  <div style={styles.centerSousTitre}>
                    {nbEcransVisibles} écran{nbEcransVisibles > 1 ? 's' : ''} · {visibleBlocs.length} bloc{visibleBlocs.length > 1 ? 's' : ''}
                  </div>
                </div>
              ) : (
                <div style={{ ...styles.center, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10 }}>
                  {getCurrentPageTitle()}
                  {hasSession && activeEntry?.page.domaines && (
                    <SourceBlgBadge key={pathname} domaines={activeEntry.page.domaines} />
                  )}
                </div>
              )}

              <div style={styles.right}>
                {!isFinancementOnly && hasSession && <BlgLinkButton />}
                <ThemeToggle />
                {email && <div style={styles.userEmail}>{email}</div>}
                <span style={styles.userProfile}>
                  {rights.profile_name || 'Aucun profil'}
                </span>
                <button onClick={handleLogout} className="cgcLogout" style={styles.logout}>
                  Se déconnecter
                </button>
              </div>
            </div>

            {(hasAnyMenuAccess || hasVisibleStatusLights || showNewsTicker) && (
              <div style={styles.nav}>
                {hasAnyMenuAccess && (
                  <div style={styles.navSection}>
                    {/* MENU : retour à la grille de blocs */}
                    <button
                      type="button"
                      className="cgcMenuBtn"
                      onClick={() => router.push(ACCUEIL_PATH)}
                      aria-current={isAccueilPage ? 'page' : undefined}
                      style={{
                        ...styles.menuBtn,
                        ...(isAccueilPage ? styles.menuBtnActive : {}),
                      }}
                      title="Revenir à l’accueil (tous les blocs)"
                    >
                      <span style={styles.menuBtnIcon}>☰</span>
                      <span style={styles.menuBtnText}>Menu</span>
                    </button>

                    {/* Arborescence : volet vertical bloc → écrans */}
                    <button
                      type="button"
                      className="cgcTreeBtn"
                      onClick={() => setTreeOpen(true)}
                      aria-expanded={treeOpen}
                      style={styles.treeBtn}
                      title="Ouvrir l’arborescence des écrans"
                    >
                      <span style={styles.treeBtnIcon}>⋮</span>
                      <span style={styles.treeBtnText}>Arborescence</span>
                    </button>

                    {/* Fil d'Ariane : Bloc › Écran */}
                    {activeEntry && !isAccueilPage && (
                      <div style={styles.breadcrumb}>
                        <span style={styles.breadcrumbBlocIcon}>{activeEntry.bloc.icon}</span>
                        <span style={styles.breadcrumbBloc}>{activeEntry.bloc.label}</span>
                        <span style={styles.breadcrumbSep}>›</span>
                        <span style={styles.breadcrumbPage}>{activeEntry.page.label}</span>
                      </div>
                    )}
                  </div>
                )}

                {showNewsTicker && <NewsTicker />}

                {hasVisibleStatusLights && (
                  <button
                    type="button"
                    className="cgcAlertsHeading"
                    onClick={() => setAlertCenterOpen(true)}
                    style={{
                      ...styles.alertsCompact,
                      ...(alertsActiveCount > 0 ? styles.alertsCompactActive : {}),
                    }}
                    title={
                      alertsActiveCount > 0
                        ? `${alertsActiveCount} alerte${alertsActiveCount > 1 ? 's' : ''} à traiter sur ${visibleAlertCount} suivie${visibleAlertCount > 1 ? 's' : ''} — ouvrir le Centre d'alertes`
                        : `Aucune alerte à traiter (${visibleAlertCount} suivie${visibleAlertCount > 1 ? 's' : ''}) — ouvrir le Centre d'alertes`
                    }
                  >
                    <span aria-hidden="true" style={styles.alertsPanelIcon}>🔔</span>
                    <span style={styles.alertsCompactText}>Mes alertes</span>
                    {alertsActiveCount > 0 ? (
                      <span style={styles.alertsCompactBadge}>{alertsActiveCount}</span>
                    ) : (
                      <span style={styles.alertsCompactOk}>OK</span>
                    )}
                  </button>
                )}
              </div>
            )}

            {/* ÉVOLUTION (2026-10-15) : alerte « une tâche vous a été affectée ». */}
            {hasSession && !isFinancementOnly && <TaskAssignmentBanner variant="desktop" />}
            {hasSession && !isFinancementOnly && <HotlineAssignmentBanner variant="desktop" />}
          </header>
        )}

        {!isMobile && (
          <div data-cegeclim-nav-layer="true" data-theme={theme}>
            <NavigationTree
              open={treeOpen}
              blocs={visibleBlocs}
              pathname={pathname}
              onNavigate={navigateFromTree}
              onClose={() => setTreeOpen(false)}
            />
          </div>
        )}

        {alertCenterOpen && (
          <div data-cegeclim-nav-layer="true" data-theme={theme}>
            <div style={styles.alertCenterBackdrop} onClick={() => setAlertCenterOpen(false)} role="presentation">
              <div
                role="dialog"
                aria-modal="true"
                aria-label="Centre d'alertes"
                style={styles.alertCenter}
                onClick={(event) => event.stopPropagation()}
              >
                <div style={styles.alertCenterHeader}>
                  <span style={styles.alertCenterIcon}>🔔</span>
                  <div style={{ minWidth: 0 }}>
                    <div style={styles.alertCenterTitle}>Mes alertes</div>
                    <div style={styles.alertCenterSubtitle}>
                      {alertsContextValue.activeCount} alerte{alertsContextValue.activeCount > 1 ? 's' : ''} à traiter sur {alertItems.length} suivie{alertItems.length > 1 ? 's' : ''}. Pour chaque alerte : le compteur (cliquer ouvre le détail), l'objectif à atteindre et ce qui est attendu de vous.
                    </div>
                  </div>
                  <div style={styles.alertCenterActions}>
                    <button
                      type="button"
                      className="cgcTreeGhost"
                      style={styles.treeGhostBtn}
                      onClick={() => void refreshStatusIndicators({ force: true })}
                    >
                      Actualiser
                    </button>
                    <button type="button" className="cgcTreeGhost" style={styles.treeCloseBtn} onClick={() => setAlertCenterOpen(false)} aria-label="Fermer">
                      ✕
                    </button>
                  </div>
                </div>

                <div style={styles.alertCenterBody}>
                  <div style={styles.alertCenterNote}>
                    <span style={styles.alertCenterNoteIcon}>↻</span>
                    <span>
                      Les corrections se font dans <strong>SAGE / BLG</strong>. Une fois l'action réalisée, l'alerte disparaît de cet écran
                      à la synchronisation suivante — il n'y a rien à « clôturer » ici.
                    </span>
                  </div>

                  <div style={styles.alertCenterColumnsHead} aria-hidden="true">
                    <span style={styles.alertCenterColumnHead}>Alerte</span>
                    <span style={styles.alertCenterColumnHead}>Objectif</span>
                    <span style={styles.alertCenterColumnHead}>Ce qui est attendu de vous</span>
                  </div>

                  <div style={styles.alertCenterList}>
                    {alertItems.map((item) => {
                      const tone = item.status === 'red' ? styles.alertCardRed : item.status === 'orange' ? styles.alertCardOrange : styles.alertCardGreen
                      const numberTone = tc(item.status === 'red' ? '#E07A4E' : item.status === 'orange' ? '#E0A961' : '#7FB7CB')
                      const isVigilance = item.objective !== '0'
                      const objectiveReached = !isVigilance && item.count <= 0
                      return (
                        <div key={item.key} style={styles.alertRow}>
                          <button
                            type="button"
                            className="cgcAlertCard"
                            disabled={!item.clickable}
                            onClick={() => {
                              setAlertCenterOpen(false)
                              item.onOpen()
                            }}
                            style={{ ...styles.alertCard, ...tone, ...(item.clickable ? {} : styles.alertCardIdle) }}
                          >
                            <span style={styles.alertCardTop}>
                              <span
                                style={{
                                  ...styles.statusLightDot,
                                  ...(item.status === 'red' ? styles.statusLightDotRed : item.status === 'orange' ? styles.statusLightDotOrange : styles.statusLightDotGreen),
                                }}
                              />
                              <span style={styles.alertCardLabel}>{item.label}</span>
                            </span>
                            <span style={styles.alertCardCountRow}>
                              <span style={{ ...styles.alertCardCount, color: item.count > 0 ? numberTone : tc('rgba(255,255,255,0.45)') }}>
                                {item.count > 0 ? item.count.toLocaleString('fr-FR') : 'OK'}
                              </span>
                              {item.count > 0 ? <span style={styles.alertCardUnit}>{item.unit}</span> : null}
                            </span>
                            <span style={styles.alertCardDescription}>{item.description}</span>
                            <span style={styles.alertCardCta}>{item.clickable ? 'Ouvrir la liste ›' : 'Rien à traiter'}</span>
                          </button>

                          <div style={{ ...styles.objectiveCard, ...(objectiveReached ? styles.objectiveCardReached : {}) }}>
                            <span style={styles.objectiveKicker}>Objectif</span>
                            <span style={{ ...styles.objectiveValue, ...(isVigilance ? styles.objectiveValueText : {}) }}>{item.objective}</span>
                            <span style={styles.objectiveLabel}>{item.objectiveLabel}</span>
                            {objectiveReached && <span style={styles.objectiveReachedTag}>Atteint</span>}
                          </div>

                          <div style={styles.expectedCard}>
                            <span style={styles.expectedKicker}>Ce qui est attendu</span>
                            <p style={styles.expectedText}>{item.expected}</p>
                            {item.expectedSteps && item.expectedSteps.length > 0 && (
                              <ol style={styles.expectedSteps}>
                                {item.expectedSteps.map((step, index) => (
                                  <li key={index} style={styles.expectedStep}>
                                    <span style={styles.expectedStepIndex}>{index + 1}</span>
                                    <span>{step}</span>
                                  </li>
                                ))}
                              </ol>
                            )}
                          </div>
                        </div>
                      )
                    })}
                    {alertItems.length === 0 && (
                      <div style={styles.alertCardEmpty}>Aucune alerte n'est activée sur votre profil.</div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {cerfaModalOpen && (
          <div style={styles.modalBackdrop} data-theme={theme}>
            <div style={styles.cerfaModal}>
              <div style={styles.modalHeader}>
                <div>
                  <div style={styles.modalTitle}>Liste des CERFA KO en attente de régularisation</div>
                  <div style={styles.modalSubtitle}>{cerfaRows.length} ligne(s) à traiter</div>
                </div>
                <div style={styles.modalActions}>
                  <button type="button" onClick={() => refreshCerfaKo(undefined, { detail: true })} style={styles.modalSecondaryButton}>Actualiser</button>
                  <button type="button" onClick={() => setCerfaModalOpen(false)} style={styles.modalCloseButton}>Fermer</button>
                </div>
              </div>

              {cerfaLoading && <div style={styles.modalInfo}>Chargement des lignes CERFA…</div>}
              {cerfaError && <div style={styles.modalError}>Erreur CERFA : {cerfaError}</div>}

              <div style={styles.modalTableWrapper}>
                <table style={styles.cerfaTable}>
                  <thead>
                    <tr>
                      <th style={styles.cerfaTh}>Date facture</th>
                      <th style={styles.cerfaTh}>N° facture</th>
                      <th style={styles.cerfaTh}>N° Tiers</th>
                      <th style={styles.cerfaTh}>Désignation du Tiers</th>
                      <th style={styles.cerfaTh}>Référence</th>
                      <th style={styles.cerfaTh}>Agence</th>
                      <th style={styles.cerfaTh}>Collaborateur</th>
                      <th style={styles.cerfaTh}>Projet</th>
                      <th style={styles.cerfaTh}>Affaire</th>
                      <th style={styles.cerfaTh}>OK</th>
                      <th style={styles.cerfaTh}>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {cerfaRows.length === 0 && !cerfaLoading ? (
                      <tr>
                        <td colSpan={11} style={styles.cerfaEmptyCell}>Aucune ligne CERFA KO à régulariser.</td>
                      </tr>
                    ) : cerfaRows.map((row) => (
                      <tr key={row.key}>
                        <td style={styles.cerfaTd}>{row.dateFacture}</td>
                        <td style={styles.cerfaTdStrong}>
                          {row.lienFacture ? (
                            <a href={row.lienFacture} target="_blank" rel="noopener noreferrer" style={styles.cerfaLink}>
                              {row.numeroFacture || '—'}
                            </a>
                          ) : (
                            row.numeroFacture || '—'
                          )}
                        </td>
                        <td style={styles.cerfaTdStrong}>
                          {row.lienTiers ? (
                            <a href={row.lienTiers} target="_blank" rel="noopener noreferrer" style={styles.cerfaLink}>
                              {row.numeroTiers || '—'}
                            </a>
                          ) : (
                            row.numeroTiers || '—'
                          )}
                        </td>
                        <td style={styles.cerfaTd}>{row.intituleTiers || '—'}</td>
                        <td style={styles.cerfaTd}>{row.reference || '—'}</td>
                        <td style={styles.cerfaTd}>{row.agence || '—'}</td>
                        <td style={styles.cerfaTd}>{row.collaborateur || '—'}</td>
                        <td style={styles.cerfaTd}>{row.projet}</td>
                        <td style={styles.cerfaTd}>
                          <input
                            value={row.affaireDraft}
                            onChange={(event) => updateCerfaRow(row.key, { affaireDraft: event.target.value })}
                            placeholder="Commentaire / affaire"
                            style={styles.cerfaInput}
                          />
                        </td>
                        <td style={styles.cerfaTdCenter}>
                          <input
                            type="checkbox"
                            checked={row.checked}
                            onChange={(event) => updateCerfaRow(row.key, { checked: event.target.checked })}
                          />
                        </td>
                        <td style={styles.cerfaTdCenter}>
                          <button
                            type="button"
                            onClick={() => validateCerfaRow(row)}
                            disabled={row.saving}
                            style={styles.cerfaOkButton}
                          >
                            {row.saving ? '...' : 'OK'}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {certificationModalOpen && (
          <div style={styles.modalBackdrop} data-theme={theme}>
            <div style={styles.cerfaModal}>
              <div style={styles.modalHeader}>
                <div>
                  <div style={styles.modalTitle}>
                    Clients CEGECLIM capacité gaz à surveiller
                  </div>
                  <div style={styles.modalSubtitle}>
                    {certificationRows.length} client(s) actif(s) avec une fin de validité dans moins d'un mois
                  </div>
                </div>
                <div style={styles.modalActions}>
                  <button
                    type="button"
                    onClick={() => openCertificationModal(certificationModalKind)}
                    style={styles.modalSecondaryButton}
                  >
                    Actualiser
                  </button>
                  <button
                    type="button"
                    onClick={() => setCertificationModalOpen(false)}
                    style={styles.modalCloseButton}
                  >
                    Fermer
                  </button>
                </div>
              </div>

              {certificationLoading && <div style={styles.modalInfo}>Chargement des alertes…</div>}
              {certificationError && <div style={styles.modalError}>Erreur : {certificationError}</div>}

              <div style={styles.modalTableWrapper}>
                <table style={{ ...styles.cerfaTable, minWidth: 1680 }}>
                  <thead>
                    <tr>
                      <th style={styles.cerfaTh}>Date validité clients</th>
                      <th style={styles.cerfaTh}>Date validité ref_tiers</th>
                      <th style={styles.cerfaTh}>Statut</th>
                      <th style={styles.cerfaTh}>N° tiers</th>
                      <th style={styles.cerfaTh}>Désignation</th>
                      <th style={styles.cerfaTh}>Département</th>
                      <th style={styles.cerfaTh}>Agence</th>
                      <th style={styles.cerfaTh}>Représentant</th>
                      <th style={styles.cerfaTh}>SIRET</th>
                    </tr>
                  </thead>
                  <tbody>
                    {certificationRows.length === 0 && !certificationLoading ? (
                      <tr>
                        <td colSpan={9} style={styles.cerfaEmptyCell}>
                          Aucune alerte.
                        </td>
                      </tr>
                    ) : certificationRows.map((row) => (
                      <tr key={`${row.kind}-${row.siret}-${row.date_validite_client || row.date_validite || 'na'}`}>
                        <td style={styles.cerfaTdStrong}>{formatDateFr(row.date_validite_client || row.date_validite)}</td>
                        <td style={styles.cerfaTdStrong}>{formatDateFr(row.date_validite_ref_tiers) || '—'}</td>
                        <td
                          style={{
                            ...styles.cerfaTdStrong,
                            color: '#9C4A24',
                          }}
                        >
                          {`Expire dans ${Number(row.jours_ecart || 0)} j`}
                        </td>
                        <td style={styles.cerfaTdStrong}>{row.numero_tiers || '—'}</td>
                        <td style={styles.cerfaTd}>{row.designation || '—'}</td>
                        <td style={styles.cerfaTd}>{row.departement || '—'}</td>
                        <td style={styles.cerfaTdStrong}>{row.agence || row.agence_rattachement || row.agence_collaborateur || '—'}</td>
                        <td style={styles.cerfaTd}>{row.representant || '—'}</td>
                        <td style={styles.cerfaTd}>{row.siret || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {dataCoherenceModalOpen && (
          <div style={styles.modalBackdrop} data-theme={theme}>
            <div style={styles.cerfaModal}>
              <div style={styles.modalHeader}>
                <div>
                  <div style={styles.modalTitle}>Cohérence des données</div>
                  <div style={styles.modalSubtitle}>
                    {dataCoherenceSignal.koMonths}/{dataCoherenceSignal.checkedMonths} mois en écart · écart max {dataCoherenceSignal.maxAbsEcart.toLocaleString('fr-FR')} € ·
                    {' '}dernier calcul {dataCoherenceSignal.lastCheckedAt ? new Date(dataCoherenceSignal.lastCheckedAt).toLocaleString('fr-FR') : '—'}
                  </div>
                </div>
                <div style={styles.modalActions}>
                  <button
                    type="button"
                    onClick={() => void triggerDataCoherenceRefresh()}
                    disabled={dataCoherenceRefreshing}
                    style={styles.modalSecondaryButton}
                  >
                    {dataCoherenceRefreshing ? 'Recalcul…' : 'Recalculer maintenant'}
                  </button>
                  <button type="button" onClick={openDataCoherenceControlScreen} style={styles.modalSecondaryButton}>
                    Ouvrir Contrôle des agrégats
                  </button>
                  <button type="button" onClick={() => setDataCoherenceModalOpen(false)} style={styles.modalCloseButton}>Fermer</button>
                </div>
              </div>

              {dataCoherenceLoading && <div style={styles.modalInfo}>Chargement du détail…</div>}
              {dataCoherenceError && <div style={styles.modalError}>Erreur : {dataCoherenceError}</div>}
              {!dataCoherenceLoading && !dataCoherenceError && (
                <div style={styles.modalInfo}>
                  La synthèse multi-clients (SMC) n'est pas incluse : elle se lit en année / YTD et se contrôle à part.
                </div>
              )}

              <div style={styles.modalTableWrapper}>
                <table style={styles.cerfaTable}>
                  <thead>
                    <tr>
                      <th style={styles.cerfaTh}>Période</th>
                      <th style={styles.cerfaTh}>Anomalies</th>
                      <th style={styles.cerfaTh}>Écart max</th>
                    </tr>
                  </thead>
                  <tbody>
                    {dataCoherenceRows.length === 0 && !dataCoherenceLoading ? (
                      <tr>
                        <td colSpan={3} style={styles.cerfaEmptyCell}>Aucun mois en écart sur la période contrôlée.</td>
                      </tr>
                    ) : dataCoherenceRows.map((row) => (
                      <tr key={`${row.annee}-${row.mois}`}>
                        <td style={styles.cerfaTdStrong}>{String(row.mois).padStart(2, '0')}/{row.annee}</td>
                        <td style={styles.cerfaTd}>{row.issues.join(', ')}</td>
                        <td style={styles.cerfaTdStrong}>
                          {row.ecartMax.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        <main
          style={{
            ...styles.content,
            ...(isPortefeuilleLivraisonPage ? styles.contentFullWidth : {}),
          }}
        >
          {children}
        </main>
      </div>

      {/* Comp’ (28/12/2026) : au premier plan de tous les écrans, pour les comptes de lib/assistant/acces.ts */}
      {hasSession && !accessLoading && !isUnauthorizedPage && <AssistantCompagnon email={email} compact={isMobile || !isAccueilPage} />}

      <Analytics />
    </div>
    </AlertsContext.Provider>
  )
}

// Tout le reste de l'app (auth, menu, alertes...) est ici plutôt que dans
// app/layout.tsx car il dépend de hooks client (usePathname, useState...).
// app/layout.tsx reste un composant SERVEUR (obligatoire pour pouvoir y
// exporter `metadata`/`viewport`) et se contente de poser <html>/<body> +
// les polices, puis délègue tout le reste ici.
export default function ClientRootShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname()
  const isPdfPrintPage =
    pathname === '/focus_mensuel_print' ||
    pathname.startsWith('/focus_mensuel_print/')

  if (isPdfPrintPage) {
    return (
      <>
        {children}
        <Analytics />
      </>
    )
  }

  return (
    <AccessProvider>
      <SocieteFilterProvider>
        <ThemeProvider>
          <AppShell>{children}</AppShell>
        </ThemeProvider>
      </SocieteFilterProvider>
    </AccessProvider>
  )
}

const styles: Record<string, React.CSSProperties> = themed({
  app: {
    minHeight: '100vh',
    backgroundColor: '#0B1220',
    backgroundSize: 'cover',
    backgroundRepeat: 'no-repeat',
    backgroundPosition: 'center center',
    backgroundAttachment: 'fixed',
    fontFamily: 'var(--font-body)',
  },

  overlay: {
    minHeight: '100vh',
  },

  header: {
    position: 'sticky',
    top: 0,
    zIndex: 30,
    width: '100%',
    color: '#ffffff',
    background: 'rgba(11,18,32,0.94)',
    backdropFilter: 'blur(14px)',
    WebkitBackdropFilter: 'blur(14px)',
    borderBottom: '1px solid rgba(255,255,255,0.10)',
    pointerEvents: 'auto',
  },

  headerHiddenForFloatingLayer: {
    opacity: 0,
    visibility: 'hidden',
    pointerEvents: 'none',
    transform: 'translateY(-100%)',
    transition: 'none',
  },

  top: {
    position: 'relative',
    zIndex: 3,
    display: 'flex',
    alignItems: 'center',
    gap: 20,
    padding: '10px 22px',
    borderBottom: '1px solid rgba(255,255,255,0.07)',
    pointerEvents: 'auto',
  },

  left: {
    display: 'flex',
    gap: 14,
    alignItems: 'center',
    minWidth: 0,
  },

  logo: {
    width: 112,
    background: '#fff',
    borderRadius: 5,
    padding: '3px 6px',
    flexShrink: 0,
  },

  subtitle: {
    fontSize: 11,
    lineHeight: 1.2,
    color: 'rgba(255,255,255,0.42)',
  },

  title: {
    fontFamily: 'var(--font-display)',
    fontSize: 16,
    fontWeight: 700,
    letterSpacing: '-0.01em',
    lineHeight: 1.2,
    marginTop: 1,
    color: '#ffffff',
  },

  centerAccueil: {
    marginLeft: 'auto',
    marginRight: 'auto',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    lineHeight: 1.1,
    cursor: 'default',
  },

  centerSousTitre: {
    marginTop: 3,
    fontFamily: 'var(--font-mono)',
    fontSize: 10.5,
    letterSpacing: '0.08em',
    color: 'rgba(255,255,255,0.5)',
    whiteSpace: 'nowrap',
  },

  center: {
    marginLeft: 'auto',
    marginRight: 'auto',
    fontFamily: 'var(--font-display)',
    fontSize: 21,
    fontWeight: 800,
    letterSpacing: '0.01em',
    textTransform: 'none',
    color: '#ffffff',
    whiteSpace: 'nowrap',
  },

  right: {
    position: 'relative',
    zIndex: 5,
    display: 'flex',
    alignItems: 'center',
    gap: 12,
    pointerEvents: 'auto',
  },

  userEmail: {
    fontFamily: 'var(--font-mono)',
    fontSize: 11.5,
    color: 'rgba(255,255,255,0.55)',
    whiteSpace: 'nowrap',
  },

  userProfile: {
    fontSize: 10,
    fontWeight: 600,
    letterSpacing: '0.1em',
    textTransform: 'uppercase',
    color: '#A6A181',
    background: 'rgba(166,161,129,0.10)',
    border: '1px solid rgba(166,161,129,0.35)',
    borderRadius: 999,
    padding: '3px 9px',
    whiteSpace: 'nowrap',
  },

  logout: {
    fontFamily: 'var(--font-body)',
    fontSize: 12,
    fontWeight: 600,
    color: 'rgba(255,255,255,0.65)',
    background: 'transparent',
    border: '1px solid rgba(255,255,255,0.16)',
    borderRadius: 9,
    padding: '6px 12px',
    cursor: 'pointer',
    whiteSpace: 'nowrap',
    transition: 'color 0.16s ease, border-color 0.16s ease, background 0.16s ease',
    pointerEvents: 'auto',
  },

  nav: {
    position: 'relative',
    zIndex: 2,
    display: 'flex',
    alignItems: 'center',
    gap: 24,
    padding: '7px 22px',
    overflow: 'visible',
    pointerEvents: 'none',
  },

  navSection: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    minWidth: 0,
    pointerEvents: 'auto',
  },

  // ── Bouton MENU (retour accueil) ─────────────────────────────────────
  menuBtn: {
    display: 'flex',
    alignItems: 'center',
    gap: 7,
    padding: '7px 13px',
    borderRadius: 9,
    border: '1px solid rgba(166,161,129,0.45)',
    background: 'rgba(166,161,129,0.12)',
    color: '#E9E5D6',
    cursor: 'pointer',
    fontFamily: 'var(--font-body)',
    transition: 'background 0.16s ease, border-color 0.16s ease, color 0.16s ease',
    whiteSpace: 'nowrap',
  },

  menuBtnActive: {
    background: 'rgba(166,161,129,0.28)',
    borderColor: '#A6A181',
    color: '#ffffff',
  },

  menuBtnIcon: {
    fontSize: 14,
    lineHeight: 1,
  },

  menuBtnText: {
    fontFamily: 'var(--font-mono)',
    fontSize: 11,
    fontWeight: 700,
    letterSpacing: '0.14em',
    textTransform: 'uppercase',
  },

  // ── Bouton Arborescence (volet vertical) ─────────────────────────────
  treeBtn: {
    display: 'flex',
    alignItems: 'center',
    gap: 7,
    padding: '7px 12px',
    borderRadius: 9,
    border: '1px solid rgba(255,255,255,0.16)',
    background: 'rgba(255,255,255,0.04)',
    color: 'rgba(255,255,255,0.78)',
    cursor: 'pointer',
    fontFamily: 'var(--font-body)',
    transition: 'background 0.16s ease, border-color 0.16s ease, color 0.16s ease',
    whiteSpace: 'nowrap',
  },

  treeBtnIcon: {
    fontSize: 15,
    lineHeight: 1,
    fontWeight: 700,
  },

  treeBtnText: {
    fontSize: 12.5,
    fontWeight: 600,
  },

  // ── Fil d'Ariane ─────────────────────────────────────────────────────
  breadcrumb: {
    display: 'flex',
    alignItems: 'center',
    gap: 7,
    marginLeft: 6,
    minWidth: 0,
    color: 'rgba(255,255,255,0.55)',
    fontSize: 12.5,
    whiteSpace: 'nowrap',
  },

  breadcrumbBlocIcon: {
    fontSize: 13,
    lineHeight: 1,
  },

  breadcrumbBloc: {
    fontWeight: 600,
    color: 'rgba(255,255,255,0.7)',
  },

  breadcrumbSep: {
    color: 'rgba(255,255,255,0.35)',
    fontSize: 15,
    lineHeight: 1,
  },

  breadcrumbPage: {
    fontWeight: 700,
    color: '#ffffff',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
  },

  // ── Volet Arborescence ───────────────────────────────────────────────
  treeBackdrop: {
    position: 'fixed',
    inset: 0,
    zIndex: 950,
    background: 'rgba(6,10,18,0.55)',
    backdropFilter: 'blur(2px)',
    WebkitBackdropFilter: 'blur(2px)',
    display: 'flex',
    justifyContent: 'flex-start',
  },

  treePanel: {
    width: 'min(400px, 92vw)',
    height: '100vh',
    display: 'flex',
    flexDirection: 'column',
    background: '#101A2E',
    borderRight: '1px solid rgba(255,255,255,0.12)',
    boxShadow: '18px 0 50px rgba(0,0,0,0.5)',
    color: '#F5F3EC',
  },

  treeHeader: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    padding: '16px 16px 12px',
    borderBottom: '1px solid rgba(255,255,255,0.08)',
  },

  treeTitle: {
    fontFamily: 'var(--font-display)',
    fontSize: 19,
    fontWeight: 800,
    color: '#ffffff',
  },

  treeSubtitle: {
    marginTop: 3,
    fontFamily: 'var(--font-mono)',
    fontSize: 10.5,
    letterSpacing: '0.1em',
    textTransform: 'uppercase',
    color: 'rgba(255,255,255,0.4)',
  },

  treeHeaderActions: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
  },

  treeGhostBtn: {
    padding: '6px 10px',
    borderRadius: 8,
    border: '1px solid rgba(255,255,255,0.16)',
    background: 'transparent',
    color: 'rgba(255,255,255,0.7)',
    fontFamily: 'var(--font-body)',
    fontSize: 12,
    fontWeight: 600,
    cursor: 'pointer',
    whiteSpace: 'nowrap',
  },

  treeCloseBtn: {
    width: 32,
    height: 32,
    borderRadius: 8,
    border: '1px solid rgba(255,255,255,0.16)',
    background: 'transparent',
    color: 'rgba(255,255,255,0.7)',
    fontSize: 14,
    cursor: 'pointer',
  },

  treeHome: {
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    margin: '10px 12px 4px',
    padding: '10px 12px',
    borderRadius: 12,
    border: '1px solid rgba(166,161,129,0.4)',
    background: 'rgba(166,161,129,0.10)',
    color: '#E9E5D6',
    fontFamily: 'var(--font-body)',
    fontSize: 13.5,
    fontWeight: 700,
    cursor: 'pointer',
    textAlign: 'left',
  },

  treeHomeActive: {
    background: 'rgba(166,161,129,0.26)',
    borderColor: '#A6A181',
    color: '#ffffff',
  },

  treeHomeIcon: {
    fontSize: 15,
    lineHeight: 1,
  },

  treeBody: {
    flex: 1,
    overflowY: 'auto',
    padding: '6px 12px 20px',
    display: 'flex',
    flexDirection: 'column',
    gap: 4,
  },

  treeBloc: {
    display: 'flex',
    flexDirection: 'column',
  },

  treeBlocBtn: {
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    width: '100%',
    padding: '9px 10px',
    borderRadius: 12,
    border: '1px solid transparent',
    background: 'transparent',
    color: '#F5F3EC',
    cursor: 'pointer',
    textAlign: 'left',
    fontFamily: 'var(--font-body)',
    transition: 'background 0.14s ease',
  },

  treeBlocBtnActive: {
    background: 'rgba(255,255,255,0.05)',
    borderColor: 'rgba(255,255,255,0.10)',
  },

  treeBlocIcon: {
    width: 34,
    height: 34,
    borderRadius: 10,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    fontSize: 17,
    flexShrink: 0,
  },

  treeBlocLabel: {
    display: 'block',
    fontSize: 14.5,
    fontWeight: 700,
    lineHeight: 1.15,
    color: '#ffffff',
  },

  treeBlocMeta: {
    display: 'block',
    marginTop: 2,
    fontFamily: 'var(--font-mono)',
    fontSize: 9.5,
    letterSpacing: '0.1em',
    textTransform: 'uppercase',
    color: 'rgba(255,255,255,0.38)',
  },

  treeCaret: {
    fontSize: 20,
    lineHeight: 1,
    color: 'rgba(255,255,255,0.45)',
    transition: 'transform 0.16s ease',
    flexShrink: 0,
  },

  treePages: {
    display: 'flex',
    flexDirection: 'column',
    gap: 2,
    margin: '2px 0 6px 26px',
    paddingLeft: 12,
    borderLeft: '1px solid rgba(255,255,255,0.12)',
  },

  treePageBtn: {
    display: 'flex',
    alignItems: 'center',
    gap: 9,
    width: '100%',
    padding: '7px 9px',
    borderRadius: 9,
    border: 'none',
    background: 'transparent',
    color: 'rgba(255,255,255,0.72)',
    cursor: 'pointer',
    textAlign: 'left',
    fontFamily: 'var(--font-body)',
    fontSize: 13,
    transition: 'background 0.14s ease, color 0.14s ease',
  },

  treePageBtnActive: {
    background: 'rgba(166,161,129,0.16)',
    color: '#ffffff',
    fontWeight: 700,
  },

  treeSection: {
    fontFamily: 'var(--font-mono)',
    fontSize: 9.5,
    fontWeight: 700,
    letterSpacing: '0.12em',
    textTransform: 'uppercase',
    color: '#C9B98B',
    padding: '8px 10px 3px',
  },
  treePageIndex: {
    fontFamily: 'var(--font-mono)',
    fontSize: 10.5,
    fontWeight: 700,
    color: '#A6A181',
    minWidth: 14,
    textAlign: 'right',
  },

  treePageLabel: {
    flex: 1,
    minWidth: 0,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },

  // ── Centre d'alertes (fenêtre flottante) ─────────────────────────────
  alertCenterBackdrop: {
    position: 'fixed',
    inset: 0,
    zIndex: 960,
    background: 'rgba(6,10,18,0.72)',
    backdropFilter: 'blur(4px)',
    WebkitBackdropFilter: 'blur(4px)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },

  alertCenter: {
    width: 'min(1240px, 96vw)',
    maxHeight: '90vh',
    display: 'flex',
    flexDirection: 'column',
    borderRadius: 24,
    overflow: 'hidden',
    background: '#101A2E',
    border: '1px solid rgba(193,104,60,0.35)',
    boxShadow: '0 30px 80px rgba(0,0,0,0.6)',
    color: '#F5F3EC',
  },

  alertCenterHeader: {
    display: 'flex',
    alignItems: 'center',
    gap: 14,
    padding: '18px 20px',
    borderBottom: '1px solid rgba(255,255,255,0.08)',
    background: 'linear-gradient(180deg, rgba(193,104,60,0.18), rgba(193,104,60,0.06))',
  },

  alertCenterIcon: {
    width: 48,
    height: 48,
    borderRadius: 14,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    fontSize: 24,
    background: 'rgba(193,104,60,0.22)',
    flexShrink: 0,
  },

  alertCenterTitle: {
    fontFamily: 'var(--font-display)',
    fontSize: 22,
    fontWeight: 800,
    lineHeight: 1.1,
    color: '#ffffff',
  },

  alertCenterSubtitle: {
    marginTop: 3,
    fontSize: 13,
    lineHeight: 1.4,
    color: 'rgba(255,255,255,0.7)',
  },

  alertCenterActions: {
    marginLeft: 'auto',
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },

  alertCenterBody: {
    padding: '14px 16px 18px',
    overflowY: 'auto',
    display: 'flex',
    flexDirection: 'column',
    gap: 10,
  },

  // Rappel en tête : les corrections se font dans SAGE / BLG.
  alertCenterNote: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: 10,
    padding: '10px 14px',
    borderRadius: 12,
    border: '1px solid rgba(166,161,129,0.45)',
    background: 'rgba(166,161,129,0.12)',
    color: '#E9E5D6',
    fontSize: 13,
    lineHeight: 1.45,
  },

  alertCenterNoteIcon: {
    fontSize: 16,
    lineHeight: 1.2,
    color: '#A6A181',
    flexShrink: 0,
  },

  alertCenterColumnsHead: {
    display: 'grid',
    gridTemplateColumns: 'minmax(260px, 300px) 170px minmax(0, 1fr)',
    gap: 10,
    padding: '2px 4px 0',
  },

  alertCenterColumnHead: {
    fontFamily: 'var(--font-mono)',
    fontSize: 10,
    letterSpacing: '0.14em',
    textTransform: 'uppercase',
    color: 'rgba(255,255,255,0.4)',
  },

  alertCenterList: {
    display: 'flex',
    flexDirection: 'column',
    gap: 10,
  },

  // Une ligne = pavé alerte · pavé objectif · pavé attendu.
  alertRow: {
    display: 'grid',
    gridTemplateColumns: 'minmax(260px, 300px) 170px minmax(0, 1fr)',
    gap: 10,
    alignItems: 'stretch',
  },

  alertCard: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'flex-start',
    gap: 6,
    padding: '14px 16px',
    borderRadius: 16,
    border: '1px solid rgba(255,255,255,0.10)',
    background: 'rgba(255,255,255,0.045)',
    color: '#F5F3EC',
    cursor: 'pointer',
    textAlign: 'left',
    fontFamily: 'inherit',
    transition: 'background 0.14s ease, border-color 0.14s ease, transform 0.14s ease',
  },

  alertCardRed: {
    border: '1px solid rgba(193,104,60,0.45)',
    background: 'rgba(193,104,60,0.12)',
  },

  alertCardOrange: {
    border: '1px solid rgba(214,154,74,0.40)',
    background: 'rgba(214,154,74,0.10)',
  },

  alertCardGreen: {
    border: '1px solid rgba(255,255,255,0.10)',
    background: 'rgba(255,255,255,0.04)',
  },

  alertCardIdle: {
    cursor: 'default',
    opacity: 0.75,
  },

  alertCardTop: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: 8,
  },

  alertCardLabel: {
    fontFamily: 'var(--font-mono)',
    fontSize: 11.5,
    fontWeight: 700,
    letterSpacing: '0.10em',
    textTransform: 'uppercase',
    lineHeight: 1.3,
    color: 'rgba(255,255,255,0.8)',
  },

  alertCardCountRow: {
    display: 'flex',
    alignItems: 'baseline',
    gap: 8,
  },

  alertCardCount: {
    fontFamily: 'var(--font-display)',
    fontSize: 36,
    fontWeight: 800,
    lineHeight: 1,
    letterSpacing: '-0.02em',
  },

  alertCardUnit: {
    fontSize: 13,
    fontWeight: 600,
    color: 'rgba(255,255,255,0.6)',
  },

  alertCardDescription: {
    fontSize: 12.5,
    lineHeight: 1.45,
    color: 'rgba(245,243,236,0.7)',
  },

  alertCardCta: {
    marginTop: 'auto',
    fontSize: 12.5,
    fontWeight: 700,
    color: '#E9E5D6',
  },

  alertCardEmpty: {
    padding: 28,
    borderRadius: 16,
    border: '1px dashed rgba(255,255,255,0.22)',
    color: 'rgba(245,243,236,0.7)',
    textAlign: 'center',
  },

  // Pavé « Objectif » (sauge, pour se distinguer de l'orange des compteurs).
  objectiveCard: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'flex-start',
    justifyContent: 'center',
    gap: 4,
    padding: '14px 16px',
    borderRadius: 16,
    border: '1px solid rgba(166,161,129,0.5)',
    background: 'rgba(166,161,129,0.16)',
    color: '#E9E5D6',
  },

  objectiveCardReached: {
    border: '1px solid rgba(75,146,172,0.5)',
    background: 'rgba(75,146,172,0.14)',
  },

  objectiveKicker: {
    fontFamily: 'var(--font-mono)',
    fontSize: 10.5,
    fontWeight: 700,
    letterSpacing: '0.14em',
    textTransform: 'uppercase',
    color: '#A6A181',
  },

  objectiveValue: {
    fontFamily: 'var(--font-display)',
    fontSize: 36,
    fontWeight: 800,
    lineHeight: 1,
    letterSpacing: '-0.02em',
    color: '#ffffff',
  },

  objectiveValueText: {
    fontSize: 20,
    lineHeight: 1.1,
  },

  objectiveLabel: {
    fontSize: 12,
    lineHeight: 1.35,
    color: 'rgba(245,243,236,0.75)',
  },

  objectiveReachedTag: {
    marginTop: 4,
    fontFamily: 'var(--font-mono)',
    fontSize: 10,
    fontWeight: 700,
    letterSpacing: '0.1em',
    textTransform: 'uppercase',
    color: '#8FC7DA',
  },

  // Pavé « Ce qui est attendu ».
  expectedCard: {
    display: 'flex',
    flexDirection: 'column',
    gap: 6,
    padding: '14px 16px',
    borderRadius: 16,
    border: '1px solid rgba(245,243,236,0.16)',
    background: 'rgba(245,243,236,0.05)',
    color: '#F5F3EC',
    minWidth: 0,
  },

  expectedKicker: {
    fontFamily: 'var(--font-mono)',
    fontSize: 10.5,
    fontWeight: 700,
    letterSpacing: '0.14em',
    textTransform: 'uppercase',
    color: 'rgba(255,255,255,0.5)',
  },

  expectedText: {
    margin: 0,
    fontSize: 14,
    lineHeight: 1.5,
    fontWeight: 600,
    color: '#ffffff',
  },

  expectedSteps: {
    margin: '2px 0 0',
    padding: 0,
    listStyle: 'none',
    display: 'flex',
    flexDirection: 'column',
    gap: 5,
  },

  expectedStep: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: 8,
    fontSize: 13,
    lineHeight: 1.45,
    color: 'rgba(245,243,236,0.85)',
  },

  expectedStepIndex: {
    flexShrink: 0,
    width: 20,
    height: 20,
    borderRadius: '50%',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    fontFamily: 'var(--font-mono)',
    fontSize: 11,
    fontWeight: 700,
    background: 'rgba(166,161,129,0.28)',
    color: '#E9E5D6',
    marginTop: 1,
  },

  // FIX (2026-08) : panneau "Mes alertes" mieux identifié -- cadre teinté
  // (ambre/rouge, cohérent avec les couleurs d'alerte déjà utilisées dans
  // StatusLight), icône 🔔 devant le titre, titre agrandi.
  // Bouton compact « Mes alertes » (13/10/2026) : remplace les pastilles ;
  // les compteurs détaillés sont sur l'accueil et dans le Centre d'alertes.
  alertsCompact: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    height: 40,
    padding: '0 12px',
    borderRadius: 10,
    border: '1px solid rgba(255,255,255,0.16)',
    background: 'rgba(255,255,255,0.04)',
    color: 'rgba(255,255,255,0.85)',
    cursor: 'pointer',
    fontFamily: 'var(--font-body)',
    whiteSpace: 'nowrap',
    flexShrink: 0,
    pointerEvents: 'auto',
  },

  alertsCompactActive: {
    border: '1px solid rgba(193,104,60,0.55)',
    background: 'rgba(193,104,60,0.12)',
  },

  alertsCompactText: {
    fontFamily: 'var(--font-mono)',
    fontSize: 11,
    fontWeight: 700,
    letterSpacing: '0.14em',
    textTransform: 'uppercase',
  },

  alertsCompactBadge: {
    minWidth: 22,
    height: 22,
    padding: '0 7px',
    borderRadius: 999,
    background: '#A9542C',
    color: '#FFFFFE', // blanc conservé dans les deux thèmes (themed ne convertit que #fff / #ffffff)
    fontSize: 12,
    fontWeight: 700,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
  },

  alertsCompactOk: {
    fontFamily: 'var(--font-mono)',
    fontSize: 11,
    fontWeight: 700,
    color: '#7FB7CB',
  },

  alertsPanel: {
    marginLeft: 'auto',
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    padding: '7px 14px',
    borderRadius: 10,
    border: '1px solid rgba(193,104,60,0.32)',
    background: 'rgba(193,104,60,0.07)',
    pointerEvents: 'auto',
  },

  alertsPanelHeading: {
    display: 'flex',
    alignItems: 'center',
    gap: 7,
    justifyContent: 'center',
    padding: '2px 6px',
    margin: '-2px -6px',
    borderRadius: 8,
    border: 'none',
    background: 'transparent',
    cursor: 'pointer',
    fontFamily: 'inherit',
  },

  alertsPanelIcon: {
    fontSize: 15,
    lineHeight: 1,
  },

  alertsPanelTitle: {
    display: 'block',
    fontFamily: 'var(--font-mono)',
    fontSize: 11.5,
    fontWeight: 700,
    letterSpacing: '0.1em',
    textTransform: 'uppercase',
    color: '#E0A961',
    whiteSpace: 'nowrap',
  },

  alertsPanelSubtitle: {
    display: 'block',
    marginTop: 2,
    fontFamily: 'var(--font-mono)',
    fontSize: 9.5,
    letterSpacing: '0.1em',
    textTransform: 'uppercase',
    color: 'rgba(255,255,255,0.40)',
    whiteSpace: 'nowrap',
  },

  alertsPanelDivider: {
    width: 1,
    alignSelf: 'stretch',
    background: 'linear-gradient(180deg, transparent, rgba(255,255,255,0.20), transparent)',
  },

  alertsGrid: {
    display: 'flex',
    alignItems: 'stretch',
    gap: 6,
  },

  statusCard: {
    display: 'flex',
    alignItems: 'center',
    gap: 7,
    padding: '6px 10px 6px 8px',
    borderRadius: 9,
    border: '1px solid rgba(255,255,255,0.09)',
    background: 'rgba(255,255,255,0.045)',
    transition: 'filter 0.16s ease, border-color 0.16s ease, opacity 0.4s ease',
  },

  statusCardCompact: {},

  statusCardRed: {
    border: '1px solid rgba(193,104,60,0.30)',
    background: 'rgba(193,104,60,0.09)',
  },

  statusCardOrange: {
    border: '1px solid rgba(214,154,74,0.26)',
    background: 'rgba(214,154,74,0.07)',
  },

  statusCardGreen: {
    border: '1px solid rgba(255,255,255,0.09)',
    background: 'rgba(255,255,255,0.045)',
  },

  statusCardBlink: {
    opacity: 0.55,
  },

  statusCardLabel: {
    fontSize: 10.5,
    fontWeight: 500,
    letterSpacing: '0.04em',
    textTransform: 'uppercase',
    lineHeight: 1,
    color: 'rgba(255,255,255,0.6)',
    whiteSpace: 'nowrap',
  },

  // Libellé long dans le bandeau : sur deux lignes, largeur bornée.
  statusCardLabelMultiline: {
    whiteSpace: 'normal',
    lineHeight: 1.15,
    maxWidth: 150,
    textAlign: 'left',
  },

  statusLightDot: {
    width: 7,
    height: 7,
    borderRadius: '50%',
    display: 'inline-block',
    flexShrink: 0,
  },

  statusLightDotRed: {
    background: '#C1683C',
    boxShadow: '0 0 0 3px rgba(193,104,60,0.16)',
  },

  statusLightDotOrange: {
    background: '#D69A4A',
    boxShadow: '0 0 0 3px rgba(214,154,74,0.16)',
  },

  statusLightDotGreen: {
    background: '#4B92AC',
    boxShadow: '0 0 0 3px rgba(75,146,172,0.14)',
  },

  statusLightDotBlink: {
    boxShadow: '0 0 0 4px rgba(193,104,60,0.24)',
  },

  statusBadge: {
    fontFamily: 'var(--font-mono)',
    fontSize: 13,
    fontWeight: 600,
    lineHeight: 1,
  },

  statusBadgeRed: { color: '#C1683C' },
  statusBadgeOrange: { color: '#D69A4A' },
  statusBadgeGreen: { color: 'rgba(255,255,255,0.5)' },

  statusOkText: {
    fontFamily: 'var(--font-mono)',
    fontSize: 10,
    letterSpacing: '0.08em',
    color: 'rgba(255,255,255,0.35)',
  },

  modalBackdrop: {
    position: 'fixed',
    inset: 0,
    zIndex: 1000,
    background: 'rgba(6,10,18,0.62)',
    display: 'flex',
    alignItems: 'flex-start',
    justifyContent: 'center',
    padding: '96px 12px 18px',
  },

  cerfaModal: {
    width: 'min(1960px, 99vw)',
    maxHeight: '86vh',
    overflow: 'hidden',
    borderRadius: 18,
    background: 'var(--cg-card)',
    color: '#141A26',
    boxShadow: '0 30px 80px rgba(0,0,0,0.5)',
    border: '1px solid rgba(20,26,38,0.12)',
  },

  modalHeader: {
    display: 'flex',
    justifyContent: 'space-between',
    gap: 16,
    alignItems: 'center',
    padding: '18px 20px',
    borderBottom: '1px solid rgba(20,26,38,0.10)',
  },

  modalTitle: {
    fontFamily: 'var(--font-display)',
    fontSize: 20,
    fontWeight: 700,
    letterSpacing: '-0.01em',
    color: '#141A26',
  },

  modalSubtitle: {
    marginTop: 4,
    fontSize: 13,
    color: 'rgba(20,26,38,0.55)',
  },

  modalActions: {
    display: 'flex',
    gap: 8,
    alignItems: 'center',
  },

  modalSecondaryButton: {
    border: '1px solid rgba(20,26,38,0.18)',
    background: '#fff',
    color: '#141A26',
    borderRadius: 10,
    padding: '8px 12px',
    fontFamily: 'var(--font-body)',
    fontSize: 13,
    fontWeight: 600,
    cursor: 'pointer',
  },

  modalCloseButton: {
    border: '1px solid #141A26',
    background: '#141A26',
    color: '#fff',
    borderRadius: 10,
    padding: '8px 12px',
    fontFamily: 'var(--font-body)',
    fontSize: 13,
    fontWeight: 600,
    cursor: 'pointer',
  },

  modalInfo: {
    margin: '12px 20px',
    padding: 12,
    borderRadius: 12,
    background: 'rgba(75,146,172,0.12)',
    border: '1px solid rgba(75,146,172,0.28)',
    color: '#2C6F88',
    fontSize: 13,
    fontWeight: 500,
  },

  modalError: {
    margin: '12px 20px',
    padding: 12,
    borderRadius: 12,
    background: 'rgba(193,104,60,0.12)',
    border: '1px solid rgba(193,104,60,0.28)',
    color: '#9C4A24',
    fontSize: 13,
    fontWeight: 500,
  },

  modalTableWrapper: {
    maxHeight: 'calc(86vh - 88px)',
    overflow: 'auto',
    padding: '0 20px 20px',
  },

  cerfaTable: {
    width: '100%',
    minWidth: 1800,
    borderCollapse: 'collapse',
    fontSize: 13,
  },

  cerfaTh: {
    position: 'sticky',
    top: 0,
    background: 'var(--cg-card-2)',
    border: '1px solid rgba(20,26,38,0.10)',
    padding: '10px 8px',
    textAlign: 'left',
    fontSize: 11,
    fontWeight: 600,
    letterSpacing: '0.06em',
    textTransform: 'uppercase',
    color: 'rgba(20,26,38,0.6)',
    zIndex: 1,
  },

  cerfaTd: {
    border: '1px solid rgba(20,26,38,0.08)',
    padding: 8,
    verticalAlign: 'middle',
    color: '#141A26',
  },

  cerfaTdStrong: {
    border: '1px solid rgba(20,26,38,0.08)',
    padding: 8,
    verticalAlign: 'middle',
    color: '#141A26',
    fontFamily: 'var(--font-mono)',
    fontWeight: 600,
  },

  cerfaTdCenter: {
    border: '1px solid rgba(20,26,38,0.08)',
    padding: 8,
    textAlign: 'center',
    verticalAlign: 'middle',
  },

  cerfaLink: {
    color: '#35708A',
    textDecoration: 'underline',
    fontWeight: 600,
  },

  cerfaEmptyCell: {
    border: '1px solid rgba(20,26,38,0.08)',
    padding: 24,
    textAlign: 'center',
    color: 'rgba(20,26,38,0.45)',
  },

  cerfaInput: {
    width: '100%',
    minWidth: 220,
    border: '1px solid rgba(20,26,38,0.18)',
    borderRadius: 8,
    padding: '7px 9px',
    fontFamily: 'var(--font-body)',
    fontSize: 13,
    color: '#141A26',
    background: '#fff',
    outline: 'none',
  },

  cerfaOkButton: {
    border: 'none',
    background: '#A6A181',
    color: '#141A26',
    borderRadius: 8,
    padding: '7px 12px',
    fontFamily: 'var(--font-body)',
    fontSize: 12.5,
    fontWeight: 600,
    cursor: 'pointer',
  },

  content: {
    position: 'relative',
    zIndex: 'auto',
    width: '100%',
    minWidth: 0,
    padding: 20,
    color: '#141A26',
  },

  contentFullWidth: {
    padding: '4px 2px 16px',
    maxWidth: 'none',
    overflowX: 'hidden',
  },
}, [
  'logo',
  // Fenêtres « papier » (CERFA KO, Capacité gaz, Cohérence des données) :
  // fond carte clair et encre marine dans les deux thèmes, donc exclues de la
  // conversion themed() (sinon, en mode clair, le fond crème devenait marine
  // alors que le texte restait foncé). Le fond suit --cg-card / --cg-card-2.
  'cerfaModal',
  'modalHeader',
  'modalTitle',
  'modalSubtitle',
  'modalSecondaryButton',
  'modalCloseButton',
  'modalInfo',
  'modalError',
  'cerfaTable',
  'cerfaTh',
  'cerfaTd',
  'cerfaTdStrong',
  'cerfaTdCenter',
  'cerfaEmptyCell',
  'cerfaLink',
  'cerfaInput',
  'cerfaOkButton',
])
