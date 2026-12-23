'use client'

import React, { createContext, useCallback, useContext, useEffect, useState } from 'react'
import { supabase } from '@/lib/supabaseClient'
import { peutVoirAllocationRo } from '@/lib/allocationRo'

export type AccessRights = {
  can_dashboard: boolean
  can_territoire: boolean
  can_cartographie: boolean
  can_clients: boolean
  can_carte: boolean
  can_todo: boolean
  can_clients_cegeclim: boolean
  can_suivi_prospects: boolean
  can_agences: boolean
  can_autorisation: boolean
  can_documents: boolean
  can_stocks: boolean
  can_activites: boolean
  can_financement: boolean
  can_objectifs: boolean
  can_suivi_agences: boolean
  /** (2026-10-27) Refonte des droits : appro, super-utilisateur, Projet BLG, retards de paiement. */
  can_appro: boolean
  can_superuser: boolean
  can_projetblg: boolean
  /** (2026-12-08) Bloc « Démarrage BLG » : récap, fiche « Qui appeler ? », monitoring, support des tickets. */
  can_demarrage_blg: boolean
  /** (2026-12-23) Écran « Organisation du transport » (contrôlé aussi côté base : transport_peut_organiser). */
  can_transport: boolean
  can_paiement: boolean
  /** (2026-11-02) Hotline technique : console + tickets ; expert = niveaux 2/3, éditeur, statistiques. */
  can_hotline: boolean
  can_hotline_expert: boolean
  can_hotline_editeur: boolean
  /** (2026-11-03) Bloc « Guides BLG » : modes opératoires BLG Cloud (HTML déposés). */
  can_guides_blg: boolean
  can_contrats_objectifs: boolean
  /** (2026-11-26) Écran « Analyse des ventes & devis » et affichage des mesures de marge. */
  can_analyse_ventes: boolean
  can_voir_marge: boolean
  can_change_scope: boolean
  allowed_scopes: string[]
  allowed_agences: string[]
  allowed_collaborateurs: string[]
  allowed_departements: string[]
  allowed_codes_postaux: string[]
  display_name: string
  default_landing_page: string
  /** Profil principal : page d'accueil, disposition One Page, nom affiché. */
  profile_id: string | null
  profile_code: string
  /** Nom affiché : profil principal, suivi des profils complémentaires (« A + B »). */
  profile_name: string
  /** (2026-10-22) Tous les profils actifs appliqués : principal puis complémentaires. */
  profile_ids: string[]
  profile_names: string[]
  show_alert_cerfa_ko: boolean
  show_alert_cdc_liv_avant_2026: boolean
  show_alert_controle_frais_port: boolean
  show_alert_capacite_gaz: boolean
  show_alert_todo: boolean
  show_alert_data_coherence: boolean
  /** (2026-10-20) Alerte « Date de livraison interdite », indépendante de l'alerte CDC. */
  show_alert_dates_interdites: boolean
  /** (2026-10-24) Écran « Allocation AirH2O 600 / 800 » : liste nominative (lib/allocationRo.ts),
   * contrôlée aussi côté base (stock_alloc_ro_acces). */
  can_allocation_ro: boolean
  /** (2026-10-26) Droit de profil : écran Allocation limité aux agences du périmètre, en lecture. */
  can_allocation_airh2o: boolean
  /** (2026-11-19) Rubrique « Réunion Piliers / Feuille de route » : membre actif de
   * piliers_membres (rpc piliers_suis_membre), contrôlé aussi par RLS. */
  can_piliers: boolean
  /** (2026-11-20) Écran « Engagement Hitachi » : profil Direction, profil « Piliers et visu large »,
   * membres des Piliers et Arnaud (rpc hitachi_engagement_autorise, même règle côté base). */
  can_engagement_hitachi: boolean
  /** (2026-12-11) Écran « Construction du budget » : droit Contrats d'objectifs, administrateur
   * ou liste nominative budget_acces (rpc budget_peut_acceder, même règle côté base). */
  can_budget: boolean
  /** (2026-12-15) Écran « Bridge CA hors stat » : liste nominative ecrans_reserves, écran
   * 'bridge_ca' (Laetitia C. et Arnaud) — rpc bridge_ca_autorise, même règle côté base. */
  can_bridge_ca: boolean
}

type AccessContextType = {
  loading: boolean
  email: string | null
  rights: AccessRights
  refreshAccess: () => Promise<void>
}

type UserAccessRow = {
  email?: string | null
  display_name?: string | null
  allowed_scopes?: unknown
  allowed_agences?: unknown
  allowed_collaborateurs?: unknown
  allowed_departements?: unknown
  allowed_codes_postaux?: unknown
  access_profile_id?: string | null
  profils_complementaires?: unknown
  can_financement?: boolean | null
}

type AccessProfileRow = {
  id?: string | null
  code?: string | null
  name?: string | null
  is_active?: boolean | null
  can_dashboard?: boolean | null
  can_territoire?: boolean | null
  can_cartographie?: boolean | null
  can_clients?: boolean | null
  can_carte?: boolean | null
  can_todo?: boolean | null
  can_clients_cegeclim?: boolean | null
  can_suivi_prospects?: boolean | null
  can_agences?: boolean | null
  can_autorisation?: boolean | null
  can_documents?: boolean | null
  can_stocks?: boolean | null
  can_activites?: boolean | null
  can_financement?: boolean | null
  can_objectifs?: boolean | null
  can_suivi_agences?: boolean | null
  can_appro?: boolean | null
  can_superuser?: boolean | null
  can_projetblg?: boolean | null
  can_demarrage_blg?: boolean | null
  can_transport?: boolean | null
  can_paiement?: boolean | null
  can_hotline?: boolean | null
  can_hotline_expert?: boolean | null
  can_hotline_editeur?: boolean | null
  can_guides_blg?: boolean | null
  can_contrats_objectifs?: boolean | null
  can_analyse_ventes?: boolean | null
  can_voir_marge?: boolean | null
  can_change_scope?: boolean | null
  default_landing_page?: string | null
  show_alert_cerfa_ko?: boolean | null
  show_alert_cdc_liv_avant_2026?: boolean | null
  show_alert_controle_frais_port?: boolean | null
  show_alert_capacite_gaz?: boolean | null
  show_alert_todo?: boolean | null
  show_alert_data_coherence?: boolean | null
  show_alert_dates_interdites?: boolean | null
  can_allocation_airh2o?: boolean | null
}

function normalizeList(value: unknown, fallback: string[] = []): string[] {
  if (value === null || value === undefined) return fallback

  if (Array.isArray(value)) {
    const values = value
      .flatMap((item) => normalizeList(item, []))
      .map((item) => String(item || '').trim())
      .filter(Boolean)

    return values.length ? Array.from(new Set(values)) : fallback
  }

  if (typeof value === 'object') {
    return normalizeList(Object.values(value as Record<string, unknown>), fallback)
  }

  const text = String(value || '').trim()
  if (!text) return fallback

  if (text.startsWith('[') && text.endsWith(']')) {
    try {
      return normalizeList(JSON.parse(text), fallback)
    } catch {
      // On poursuit avec le découpage texte.
    }
  }

  const values = text
    .split(/[;,|\n]/)
    .map((item) => item.trim())
    .filter(Boolean)

  return values.length ? Array.from(new Set(values)) : fallback
}

export const defaultRights: AccessRights = {
  can_dashboard: false,
  can_territoire: false,
  can_cartographie: false,
  can_clients: false,
  can_carte: false,
  can_todo: false,
  can_clients_cegeclim: false,
  can_suivi_prospects: false,
  can_agences: false,
  can_autorisation: false,
  can_documents: false,
  can_stocks: false,
  can_activites: false,
  can_financement: false,
  can_objectifs: false,
  can_suivi_agences: false,
  can_appro: false,
  can_superuser: false,
  can_projetblg: false,
  can_demarrage_blg: false,
  can_transport: false,
  can_paiement: false,
  can_hotline: false,
  can_hotline_expert: false,
  can_hotline_editeur: false,
  can_guides_blg: false,
  can_contrats_objectifs: false,
  can_analyse_ventes: false,
  can_voir_marge: false,
  can_change_scope: false,
  allowed_scopes: ['Global'],
  allowed_agences: [],
  allowed_collaborateurs: [],
  allowed_departements: [],
  allowed_codes_postaux: [],
  display_name: '',
  default_landing_page: '/accueil',
  profile_id: null,
  profile_code: '',
  profile_name: 'Aucun profil',
  profile_ids: [],
  profile_names: [],
  show_alert_cerfa_ko: false,
  show_alert_cdc_liv_avant_2026: false,
  show_alert_controle_frais_port: false,
  show_alert_capacite_gaz: false,
  show_alert_todo: false,
  show_alert_data_coherence: false,
  show_alert_dates_interdites: false,
  can_allocation_ro: false,
  can_allocation_airh2o: false,
  can_piliers: false,
  can_engagement_hitachi: false,
  can_budget: false,
  can_bridge_ca: false,
}

const AccessContext = createContext<AccessContextType>({
  loading: true,
  email: null,
  rights: defaultRights,
  refreshAccess: async () => {},
})

// (2026-10-27) Aligné sur lib/navigation.ts (refonte des droits). Sert au
// choix de la page d'atterrissage ; le contrôle des écrans est fait par
// isPathAllowed de lib/navigation.ts (ClientRootShell).
const PAGE_ACCESS_CHECKS: Array<[string, keyof AccessRights]> = [
  ['/indicateurs', 'can_superuser'],
  ['/Indicateurs', 'can_superuser'],
  ['/atelier-analyse/assistant', 'can_superuser'],
  ['/atelier-analyse', 'can_autorisation'],
  ['/approvisionnements', 'can_dashboard'],
  ['/portefeuille-livraison', 'can_stocks'],
  ['/quand-livrer', 'can_stocks'],
  ['/synthese_multi_clients', 'can_dashboard'],
  ['/focus_mensuel', 'can_dashboard'],
  ['/tableaux-de-bord/vision-tci', 'can_dashboard'],
  ['/vision-client', 'can_dashboard'],
  ['/cycle-documents', 'can_dashboard'],
  ['/agenda', 'can_dashboard'],
  ['/territoire', 'can_territoire'],
  ['/cartographie', 'can_cartographie'],
  ['/clients', 'can_autorisation'],
  ['/carte', 'can_carte'],
  ['/todo', 'can_todo'],
  ['/clients_cegeclim', 'can_clients_cegeclim'],
  ['/suivi_prospects', 'can_suivi_prospects'],
  ['/agences', 'can_agences'],
  ['/autorisation', 'can_autorisation'],
  ['/admin/planification', 'can_autorisation'],
  ['/admin/requeteur', 'can_autorisation'],
  ['/admin/performance-extraction', 'can_superuser'],
  ['/admin/statistiques-usage', 'can_superuser'],
  ['/cycle-synchronisation', 'can_superuser'],
  ['/retards-paiement', 'can_paiement'],
  ['/controle-sage-blg', 'can_projetblg'],
  // 08/12/2026 : écrans de démarrage BLG (droit dédié) ; /demarrage-blg (tickets) reste ouvert à tous
  ['/demarrage-blg/monitoring', 'can_demarrage_blg'],
  // 23/12/2026 : organisation du transport (droit dédié)
  ['/logistique/transport', 'can_transport'],
  ['/Import', 'can_autorisation'],
  ['/documents', 'can_documents'],
  ['/stock/penurie', 'can_appro'],
  ['/stock/calcul-besoin', 'can_appro'],
  ['/stock/portefeuille-cdf', 'can_appro'],
  ['/stock/controle-mystock', 'can_appro'],
  ['/stock/plan-expedition-fms/agences', 'can_stocks'],
  ['/stock/plan-expedition-fms', 'can_superuser'],
  ['/stock/engagement-hitachi', 'can_engagement_hitachi'],
  ['/stock/reconstruction', 'can_appro'],
  ['/stock/groupes', 'can_appro'],
  ['/stocks-disponibilites2', 'can_appro'],
  ['/stock', 'can_stocks'],
  ['/activites', 'can_activites'],
  ['/financement', 'can_financement'],
  ['/suivi-agences', 'can_suivi_agences'],
  // 25/11/2026 : contrats d'objectifs réservés à la direction (droit dédié)
  ['/objectifs/contrats', 'can_contrats_objectifs'],
  // 10/12/2026 : construction du budget, réservée à la direction ; 11/12/2026 : droit
  // calculé can_budget (direction, administrateur ou liste nominative budget_acces)
  ['/budget', 'can_budget'],
  // 15/12/2026 : bridge CA hors stat (liste nominative ecrans_reserves 'bridge_ca')
  ['/bridge-ca', 'can_bridge_ca'],
  // 26/11/2026 : analyse des ventes & devis (droit dédié)
  ['/analyse-ventes', 'can_analyse_ventes'],
  ['/objectifs', 'can_objectifs'],
  ['/hotline/diagnostic', 'can_hotline_editeur'],
  ['/hotline/stats', 'can_hotline_expert'],
  ['/hotline/escalades', 'can_hotline_expert'],
  ['/hotline/import', 'can_hotline_expert'],
  ['/hotline', 'can_hotline'],
  ['/guides-blg', 'can_guides_blg'],
  ['/guides-compagnon', 'can_guides_blg'],
  ['/piliers', 'can_piliers'],
]

function isPathAllowed(path: string, rights: AccessRights) {
  if (!path || path === '/accueil') return true
  const match = PAGE_ACCESS_CHECKS.find(([prefix]) => path === prefix || path.startsWith(`${prefix}/`))
  if (!match) return true
  return Boolean(rights[match[1]])
}

export function getFirstAllowedPath(rights: AccessRights) {
  const requestedLandingPage = String(rights.default_landing_page || '').trim()
  if (requestedLandingPage && requestedLandingPage !== '/accueil' && isPathAllowed(requestedLandingPage, rights)) {
    return requestedLandingPage
  }

  if (rights.can_dashboard) return '/tableaux-de-bord/vision-tci'
  if (rights.can_territoire) return '/territoire'
  if (rights.can_cartographie) return '/cartographie'
  if (rights.can_clients) return '/accueil'
  if (rights.can_carte) return '/carte'
  if (rights.can_todo) return '/todo'
  if (rights.can_clients_cegeclim) return '/clients_cegeclim'
  if (rights.can_suivi_prospects) return '/suivi_prospects'
  if (rights.can_agences) return '/agences'
  if (rights.can_autorisation) return '/autorisation'
  if (rights.can_activites) return '/activites'
  if (rights.can_documents) return '/documents'
  if (rights.can_stocks) return '/stock'
  if (rights.can_appro) return '/stock/calcul-besoin'
  if (rights.can_projetblg) return '/controle-sage-blg/rapprochement-sage-blg'
  if (rights.can_demarrage_blg) return '/demarrage-blg/monitoring'
  if (rights.can_transport) return '/logistique/transport'
  if (rights.can_paiement) return '/retards-paiement'
  if (rights.can_financement) return '/financement'
  if (rights.can_suivi_agences) return '/suivi-agences'
  if (rights.can_hotline) return '/hotline'
  if (rights.can_guides_blg) return '/guides-blg'

  return '/unauthorized'
}

// (2026-10-22) Droits « écrans » et « pastilles » cumulables entre profils :
// un droit est accordé dès qu'UN des profils actifs de la personne l'accorde.
const PROFILE_FLAG_KEYS = [
  'can_dashboard',
  'can_territoire',
  'can_cartographie',
  'can_clients',
  'can_carte',
  'can_todo',
  'can_clients_cegeclim',
  'can_suivi_prospects',
  'can_agences',
  'can_autorisation',
  'can_documents',
  'can_stocks',
  'can_activites',
  'can_financement',
  'can_objectifs',
  'can_suivi_agences',
  'can_appro',
  'can_superuser',
  'can_projetblg',
  'can_demarrage_blg',
  'can_transport',
  'can_paiement',
  'can_hotline',
  'can_hotline_expert',
  'can_hotline_editeur',
  'can_guides_blg',
  'can_contrats_objectifs',
  'can_analyse_ventes',
  'can_voir_marge',
  'can_change_scope',
  'show_alert_cerfa_ko',
  'show_alert_cdc_liv_avant_2026',
  'show_alert_controle_frais_port',
  'show_alert_capacite_gaz',
  'show_alert_todo',
  'show_alert_data_coherence',
  'show_alert_dates_interdites',
  'can_allocation_airh2o',
] as const satisfies ReadonlyArray<keyof AccessRights & keyof AccessProfileRow>

function personalScope(userRow: UserAccessRow) {
  return {
    display_name: String(userRow.display_name || '').trim(),
    allowed_scopes: normalizeList(userRow.allowed_scopes, ['Global']),
    allowed_agences: normalizeList(userRow.allowed_agences, []),
    allowed_collaborateurs: normalizeList(userRow.allowed_collaborateurs, []),
    allowed_departements: normalizeList(userRow.allowed_departements, []),
    allowed_codes_postaux: normalizeList(userRow.allowed_codes_postaux, []),
  }
}

async function fetchAccess(): Promise<{ email: string | null; rights: AccessRights }> {
  try {
    const {
      data: { session },
      error: sessionError,
    } = await supabase.auth.getSession()

    if (sessionError) {
      console.error('ACCESS - erreur getSession()', sessionError)
      return { email: null, rights: defaultRights }
    }

    if (!session?.user?.email) {
      return { email: null, rights: defaultRights }
    }

    const normalizedEmail = session.user.email.toLowerCase().trim()

    // select('*') : tolère l'absence de colonnes récentes (profils_complementaires
    // tant que la migration 20261022 n'est pas passée).
    const { data: userData, error: userError } = await supabase
      .from('user_page_access')
      .select('*')
      .eq('email', normalizedEmail)
      .maybeSingle()

    if (userError || !userData) {
      if (userError) console.error('ACCESS - lecture user_page_access', userError)
      return { email: normalizedEmail, rights: defaultRights }
    }

    const userRow = userData as UserAccessRow
    const scope = personalScope(userRow)
    const individualFinancement = !!userRow.can_financement

    const principalId = String(userRow.access_profile_id || '').trim()
    const complementaryIds = normalizeList(userRow.profils_complementaires, []).filter((id) => id !== principalId)
    const allIds = [principalId, ...complementaryIds].filter(Boolean)

    if (!allIds.length) {
      return {
        email: normalizedEmail,
        rights: { ...defaultRights, ...scope, can_financement: individualFinancement },
      }
    }

    const { data: profilesData, error: profilesError } = await supabase
      .from('access_profiles')
      .select('*')
      .in('id', allIds)

    if (profilesError) console.error('ACCESS - lecture access_profiles', profilesError)

    const profileById = new Map<string, AccessProfileRow>()
    ;((profilesData || []) as AccessProfileRow[]).forEach((row) => {
      if (row?.id) profileById.set(String(row.id), row)
    })

    const principal = principalId ? profileById.get(principalId) || null : null
    // Profils réellement appliqués : actifs, principal en tête.
    const applied = allIds
      .map((id) => profileById.get(id))
      .filter((row): row is AccessProfileRow => Boolean(row) && row!.is_active !== false)

    const merged: Partial<Record<(typeof PROFILE_FLAG_KEYS)[number], boolean>> = {}
    PROFILE_FLAG_KEYS.forEach((key) => {
      merged[key] = applied.some((row) => !!row[key])
    })

    const appliedNames = applied.map((row) => String(row.name || 'Profil sans nom').trim())

    let profileName: string
    if (!principalId) profileName = appliedNames.length ? appliedNames.join(' + ') : 'Aucun profil'
    else if (!principal) profileName = ['Profil introuvable', ...appliedNames].join(' + ')
    else if (principal.is_active === false) {
      profileName = [`${String(principal.name || 'Profil').trim()} (inactif)`, ...appliedNames].join(' + ')
    } else profileName = appliedNames.join(' + ')

    // Page d'accueil : celle du profil principal actif, sinon du premier profil
    // complémentaire qui en définit une autre que l'accueil.
    const landingSource =
      (principal && principal.is_active !== false ? principal : null) ||
      applied.find((row) => String(row.default_landing_page || '').trim() && row.default_landing_page !== '/accueil') ||
      null
    const landing = String(landingSource?.default_landing_page || '/accueil').trim() || '/accueil'

    return {
      email: normalizedEmail,
      rights: {
        ...defaultRights,
        ...merged,
        ...scope,
        can_financement: !!merged.can_financement || individualFinancement,
        // 26/11/2026 : écrans réservés à une liste nominative (ecrans_reserves) et exclusions
        // individuelles — on reprend le droit calculé en base dans user_page_access.
        can_suivi_agences: !!merged.can_suivi_agences && !!(userRow as Record<string, unknown>).can_suivi_agences,
        can_contrats_objectifs: !!merged.can_contrats_objectifs && !!(userRow as Record<string, unknown>).can_contrats_objectifs,
        default_landing_page: landing,
        profile_id: principalId || null,
        profile_code: String(principal?.code || '').trim(),
        profile_name: profileName,
        profile_ids: applied.map((row) => String(row.id)),
        profile_names: appliedNames,
      },
    }
  } catch (error) {
    console.error('ACCESS - erreur inattendue', error)
    return { email: null, rights: defaultRights }
  }
}

export function AccessProvider({ children }: { children: React.ReactNode }) {
  const [loading, setLoading] = useState(true)
  const [email, setEmail] = useState<string | null>(null)
  const [rights, setRights] = useState<AccessRights>(defaultRights)

  const refreshAccess = useCallback(async () => {
    setLoading(true)
    const result = await fetchAccess()
    // Réunion Piliers (19/11/2026) : droit nominatif tenu dans piliers_membres.
    let canPiliers = false
    let canHitachi = false
    let canBudget = false
    let canBridgeCa = false
    if (result.email) {
      const { data: membre, error: piliersError } = await supabase.rpc('piliers_suis_membre')
      if (piliersError) console.error('ACCESS - piliers_suis_membre', piliersError)
      canPiliers = membre === true
      const { data: hitachi, error: hitachiError } = await supabase.rpc('hitachi_engagement_autorise')
      if (hitachiError) console.error('ACCESS - hitachi_engagement_autorise', hitachiError)
      canHitachi = hitachi === true
      const { data: budget, error: budgetError } = await supabase.rpc('budget_peut_acceder')
      if (budgetError) console.error('ACCESS - budget_peut_acceder', budgetError)
      canBudget = budget === true
      const { data: bridge, error: bridgeError } = await supabase.rpc('bridge_ca_autorise')
      if (bridgeError) console.error('ACCESS - bridge_ca_autorise', bridgeError)
      canBridgeCa = bridge === true
    }
    setEmail(result.email)
    // Allocation AirH2O : vue complète + saisie (liste nominative) ou vue agence en lecture
    // (droit can_dashboard ou droit de profil can_allocation_airh2o) — 26/10/2026.
    // Hotline (02/11/2026) : l'expert a aussi la console et les tickets.
    setRights({ ...result.rights, can_piliers: canPiliers, can_engagement_hitachi: canHitachi, can_budget: canBudget, can_bridge_ca: canBridgeCa, can_hotline: result.rights.can_hotline || result.rights.can_hotline_expert, can_allocation_ro: peutVoirAllocationRo(result.email) || result.rights.can_allocation_airh2o || result.rights.can_dashboard })
    setLoading(false)
  }, [])

  useEffect(() => {
    void refreshAccess()

    const { data } = supabase.auth.onAuthStateChange(() => {
      void refreshAccess()
    })

    const handleAccessChanged = () => void refreshAccess()
    const handleWindowFocus = () => void refreshAccess()

    window.addEventListener('cegeclim:access-changed', handleAccessChanged)
    window.addEventListener('focus', handleWindowFocus)

    return () => {
      data.subscription.unsubscribe()
      window.removeEventListener('cegeclim:access-changed', handleAccessChanged)
      window.removeEventListener('focus', handleWindowFocus)
    }
  }, [refreshAccess])

  return (
    <AccessContext.Provider value={{ loading, email, rights, refreshAccess }}>
      {children}
    </AccessContext.Provider>
  )
}

export function useAccess() {
  return useContext(AccessContext)
}
