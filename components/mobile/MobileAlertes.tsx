'use client'

import { useEffect, useState } from 'react'
import { supabase } from '@/lib/supabaseClient'
import { formatMoney } from '@/components/focus-mensuel/focusMensuelV1'
import MobileListSheet, { type ListSheetItem } from './MobileListSheet'
import MobileTaskListSheet, { type TaskListItem } from './MobileTaskListSheet'
import MobileDetailSheet, { type DetailField } from './MobileDetailSheet'
import MobileTaskDetailSheet, { type TaskRow } from './MobileTaskDetailSheet'
import VoiceReportButtons from './VoiceReportButtons'
import { CommandeModificationSheet } from './MobileClients'
import AssigneeSelect, { useAssignmentOptions } from './AssigneeSelect'
import { assignmentPatch, finDeSemaineIso } from '@/lib/taskAssignment'
// ÉVOLUTION (2026-09-09) : règle "CDC liv < M-2" partagée avec le bandeau
// desktop et /portefeuille-livraison -- voir lib/cdcRetard.ts. Le libellé
// de l'alerte est fourni par le parent (useMobileAlertsCount) : on accepte
// l'ancien ("CDC < 2026") comme le nouveau (CDC_RETARD_LABEL) pour ne rien
// casser pendant la transition.
import {
  CDC_RETARD_LABEL,
  CDC_RETARD_LEGACY_LABEL,
  getCdcRetardDescription,
  isCdcEnRetard,
} from '@/lib/cdcRetard'
// ÉVOLUTION (2026-10-20) : alertes « Date de livraison interdite » (avec
// saisie action / commentaire) et « Cde non complète à la date liv client »
// (CDC à livrer dans les 2 mois avec une ligne en rupture / réception
// tardive) -- voir lib/cdcPromesses.ts et useMobileAlertsCount.ts.
import {
  ACTION_INFO,
  PROMESSES_ALERT_LABEL,
  PROMESSES_FENETRE_JOURS,
  STATUT_INFO,
  VERDICT_INFO,
  formatDateCourte,
  formatSigne,
  grouperParCommande,
  joursEntre,
  type PromesseCommande,
  type PromesseLigne,
} from '@/lib/cdcPromesses'
import MobilePromesseActionSheet from './MobilePromesseActionSheet'
import { NON_COMPLETE_ALERT_LABEL } from './useMobileAlertsCount'

export interface AlertDetailItem {
  label: string
  count: number
  status: 'red' | 'orange' | 'green'
  onOpen?: () => void
  /** ÉVOLUTION (2026-09-02) : sous-compteur optionnel affiché entre
   * parenthèses à côté du total (ex. "12 (dont 3 en retard)") -- utilisé
   * pour "À faire" (nombre de tâches en retard parmi les non terminées),
   * mais générique pour tout futur besoin similaire. */
  subCount?: number
  subLabel?: string
}

// NOTE : assigned_to ajouté -- si fetchTodoList() (défini côté parent, ex.
// MobileShell.tsx) ne sélectionne pas encore cette colonne dans sa requête
// Supabase, elle arrivera à `undefined`/`null` ici sans planter, mais il
// faut ajouter `assigned_to` au .select() côté parent pour qu'elle
// s'affiche réellement. Même chose pour `numero_tiers`, utilisé ci-dessous
// pour l'afficher juste après la date d'échéance.
type TodoRow = {
  id: string
  description_action: string | null
  status: string
  due_date: string | null
  numero_tiers: string | null
  assigned_to: string | null
}

/** Un mois en écart de "Cohérence données" (voir useMobileAlertsCount ->
 * fetchDataCoherenceList), tel que renvoyé après filtrage des anomalies
 * côté hook. */
type DataCoherenceMonthRow = {
  annee: number
  mois: number
  issues: string[]
}

/** Un CDC agrégé (une ligne par pièce), avec le détail article ligne à
 * ligne conservé pour la fiche détail -- même principe que
 * aggregateByDocument dans MobileClients.tsx, appliqué ici à
 * v_portefeuille_livraison_lignes (une ligne source par article de la
 * pièce, à regrouper par numero_document avant affichage). */
type CdcDocAgrege = {
  numeroDocument: string
  numeroTiers: string
  nomTiers: string
  agence: string
  representant: string
  dateLivraison: any
  moisLivraison: string
  reference: string
  montantHt: number
  lignes: { reference_article: string; designation: string; quantite: number; montant_ht: number }[]
}

/** Document "à traiter" (devis_transformations) en cours pour une
 * commande -- même table que MobileClients.tsx, ici uniquement
 * type_document = 'commande'. Voir chargerTransformationsCommandeEnCours. */
type TransformationCommande = {
  id: string
  statut: string
  motif: string | null
  dateLivraisonSouhaitee: string | null
  referenceChantierDemandee: string | null
  createdByName: string | null
  createdAt: string
}

function safeText(value: any) {
  return String(value ?? '').trim()
}
function pick(row: Record<string, any>, keys: string[]) {
  for (const key of keys) {
    const v = row?.[key]
    if (v !== null && v !== undefined && String(v).trim() !== '') return v
  }
  return null
}
function normalizeDateIso(value: any) {
  const text = safeText(value)
  const iso = text.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/)
  if (iso) return `${iso[1]}-${iso[2].padStart(2, '0')}-${iso[3].padStart(2, '0')}`
  const fr = text.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/)
  if (fr) return `${fr[3]}-${fr[2].padStart(2, '0')}-${fr[1].padStart(2, '0')}`
  return ''
}
function formatDateFr(value: any) {
  const iso = normalizeDateIso(value)
  if (!iso) return safeText(value)
  const [y, m, d] = iso.split('-')
  return `${d}/${m}/${y}`
}

/** Regroupe les lignes brutes de v_portefeuille_livraison_lignes (une ligne
 * par article) par numero_document -- une seule pièce affichée dans la
 * liste, montant total sommé, détail ligne à ligne conservé pour la fiche
 * (ouverte au tap), exactement comme les sections Commandes/BL/Devis de la
 * fiche client. Triées par date de livraison croissante (pièces sans date
 * exploitable repoussées en fin de liste plutôt qu'en tête).
 *
 * ÉVOLUTION (2026-09-09) : filtre de sécurité sur la règle "CDC liv < M-2"
 * appliqué ici aussi -- si fetchCdcAvant2026List() côté hook n'a pas
 * encore été mis à jour (ancien seuil 2026-01-01), la liste reste
 * cohérente avec la nouvelle règle (au pire elle contient moins de lignes
 * que le compteur, jamais plus). */
function aggregateCdcByDocument(rows: Record<string, any>[]): CdcDocAgrege[] {
  const byDoc = new Map<string, CdcDocAgrege>()
  for (const r of rows) {
    const numeroDocument = safeText(pick(r, ['numero_document']))
    if (!numeroDocument) continue
    if (!isCdcEnRetard({
      type_document: safeText(pick(r, ['type_document'])) || 'CDC',
      date_livraison: pick(r, ['date_livraison']),
      mois_livraison: safeText(pick(r, ['mois_livraison'])),
    })) continue
    const ligne = {
      reference_article: safeText(pick(r, ['reference_article'])),
      designation: safeText(pick(r, ['designation_article'])),
      quantite: Number(r.quantite || 0),
      montant_ht: Number(r.montant_ht || 0),
    }
    const existing = byDoc.get(numeroDocument)
    if (existing) {
      existing.montantHt += ligne.montant_ht
      existing.lignes.push(ligne)
    } else {
      byDoc.set(numeroDocument, {
        numeroDocument,
        numeroTiers: safeText(pick(r, ['numero_tiers'])),
        nomTiers: safeText(pick(r, ['nom_tiers'])),
        agence: safeText(pick(r, ['agence'])),
        representant: safeText(pick(r, ['representant'])),
        dateLivraison: pick(r, ['date_livraison']),
        moisLivraison: safeText(pick(r, ['mois_livraison'])),
        reference: safeText(pick(r, ['reference'])),
        montantHt: ligne.montant_ht,
        lignes: [ligne],
      })
    }
  }
  return Array.from(byDoc.values()).sort((a, b) => {
    const da = normalizeDateIso(a.dateLivraison) || '9999-99-99'
    const db = normalizeDateIso(b.dateLivraison) || '9999-99-99'
    return da.localeCompare(db)
  })
}

export default function MobileAlertes({
  detail,
  loading,
  fetchTodoList,
  fetchCerfaList,
  fetchCdcAvant2026List,
  fetchFraisPortList,
  fetchCapaciteGazList,
  fetchDataCoherenceList,
  fetchPromessesList,
  fetchNonCompletesList,
  userEmail,
  userName,
}: {
  detail: AlertDetailItem[]
  loading: boolean
  fetchTodoList: () => Promise<TodoRow[]>
  fetchCerfaList: () => Promise<Record<string, any>[]>
  fetchCdcAvant2026List: () => Promise<Record<string, any>[]>
  fetchFraisPortList: () => Promise<Record<string, any>[]>
  fetchCapaciteGazList: () => Promise<Record<string, any>[]>
  // Optionnelle : tant que MobileShell.tsx (non fourni) ne la relaie pas
  // encore depuis useMobileAlertsCount(), on ne doit pas casser le build --
  // le tiroir "Cohérence données" reste simplement vide si absente.
  fetchDataCoherenceList?: () => Promise<DataCoherenceMonthRow[]>
  // (2026-10-20) Optionnelles pour la même raison : le tiroir reste vide si absentes.
  fetchPromessesList?: () => Promise<PromesseLigne[]>
  fetchNonCompletesList?: () => Promise<Record<string, any>[]>
  userEmail: string
  userName: string
}) {
  const active = detail.filter((d) => d.count > 0)

  // Tiroirs génériques (CERFA, CDC liv < M-2, Frais de port, Capacité gaz,
  // Cohérence données) -- inchangés, toujours via MobileListSheet.
  const [listOpen, setListOpen] = useState<{ title: string; items: ListSheetItem[] } | null>(null)
  const [listLoading, setListLoading] = useState(false)
  const [openDetail, setOpenDetail] = useState<{ title: string; subtitle?: string; fields: DetailField[]; footer?: React.ReactNode } | null>(null)
  const [openTask, setOpenTask] = useState<TaskRow | null>(null)

  // ÉVOLUTION (2026-09-02) : modification de la date de livraison
  // souhaitée / référence chantier directement depuis une commande de
  // l'alerte CDC -- réutilise CommandeModificationSheet (déjà utilisée
  // depuis la fiche client, voir MobileClients.tsx), et la même table
  // devis_transformations pour le suivi + le rattachement de la tâche
  // générée (flag automatique "traité" à la clôture de la tâche, via le
  // trigger DB -- rien à faire ici de ce côté).
  const [commandeAModifierCdc, setCommandeAModifierCdc] = useState<CdcDocAgrege | null>(null)
  // Documents "à traiter" (statut a_traiter, type_document='commande')
  // déjà en cours pour les commandes actuellement listées -- indexé par
  // numero_document, pour la pastille dans la liste et l'enrichissement
  // de la fiche détail. Rechargé à chaque ouverture du tiroir CDC.
  const [transformationsCommandeParPiece, setTransformationsCommandeParPiece] = useState<Record<string, TransformationCommande>>({})

  // ÉVOLUTION : "À faire" sort du tiroir générique (listOpen) et gagne son
  // propre état + son propre composant (MobileTaskListSheet) -- colonnes
  // n° client / pastille / désignation / échéance, avec case à cocher pour
  // terminer une tâche sans ouvrir sa fiche complète. todoRows reste la
  // source de vérité affichée, tenue à jour localement après ajout,
  // édition ou complétion, sans refaire un fetch complet à chaque fois.
  const [todoDrawerOpen, setTodoDrawerOpen] = useState(false)
  // (2026-10-20) Saisie d'action sur une CDC à date de livraison interdite.
  const [promesseAction, setPromesseAction] = useState<PromesseCommande | null>(null)
  const [todoRows, setTodoRows] = useState<TodoRow[]>([])

  const [ajoutMode, setAjoutMode] = useState<'menu' | 'manuel' | 'vocal' | null>(null)
  const [nouvelleDescription, setNouvelleDescription] = useState('')
  // ÉVOLUTION (2026-10-15) : échéance par défaut = fin de semaine.
  const [nouvelleEcheance, setNouvelleEcheance] = useState(() => finDeSemaineIso())
  const assignmentOptions = useAssignmentOptions()
  const [nouvelleCategorie, setNouvelleCategorie] = useState('')
  const [nouveauClientTexte, setNouveauClientTexte] = useState('')
  const [nouveauClientNumero, setNouveauClientNumero] = useState<string | null>(null)
  const [suggestionsClient, setSuggestionsClient] = useState<{ numero: string; nom: string }[]>([])
  const [nouvelAssigne, setNouvelAssigne] = useState('')
  const [ajoutEnCours, setAjoutEnCours] = useState(false)
  const [ajoutErreur, setAjoutErreur] = useState('')

  async function openTodoDrawer() {
    setTodoDrawerOpen(true)
    setListLoading(true)
    const rows = await fetchTodoList()
    setListLoading(false)
    setTodoRows(rows)
  }

  /** Recharge la liste après un ajout (manuel ou vocal), sans fermer le
   * tiroir "À faire" qui reste ouvert derrière le panneau d'ajout. */
  async function rafraichirApresAjout() {
    setListLoading(true)
    const rows = await fetchTodoList()
    setListLoading(false)
    setTodoRows(rows)
  }

  /** Retire localement une tâche cochée "Terminée" depuis la liste --
   * l'écriture en base est déjà faite par MobileTaskListSheet lui-même,
   * on ne fait ici que refléter le résultat sans refetch. */
  function handleTaskCompleted(id: string) {
    setTodoRows((prev) => prev.filter((r) => r.id !== id))
  }

  /** Suggestions client au fil de la saisie -- numéro ou nom, comme la
   * recherche du compte-rendu vocal (MobileHomeSummary). Champ optionnel :
   * pas de suggestion trouvée ou champ vide n'empêche jamais de créer la
   * tâche, numero_tiers part juste à null dans ce cas. */
  useEffect(() => {
    const q = nouveauClientTexte.trim()
    if (!q || nouveauClientNumero) { setSuggestionsClient([]); return }
    let cancelled = false
    const t = window.setTimeout(async () => {
      const { data } = await supabase
        .from('ref_tiers')
        .select('numero, intitule')
        .or(`numero.ilike.${q}%,intitule.ilike.%${q}%`)
        .limit(8)
      if (!cancelled) {
        setSuggestionsClient(((data || []) as any[]).map((r) => ({ numero: String(r.numero || ''), nom: String(r.intitule || '') })))
      }
    }, 250)
    return () => { cancelled = true; window.clearTimeout(t) }
  }, [nouveauClientTexte, nouveauClientNumero])

  /** Liste des collaborateurs à qui une tâche peut être affectée (même
   * source que la structuration IA côté vocal : user_page_access,
   * can_todo=true), chargée une fois. Par défaut, la tâche s'affecte à
   * soi-même -- initialisé dès que userEmail est connu. */
  useEffect(() => {
    if (userEmail && !nouvelAssigne) setNouvelAssigne(userEmail.toLowerCase())
  }, [userEmail, nouvelAssigne])

  async function creerTacheManuelle() {
    const description = nouvelleDescription.trim()
    if (!description) {
      setAjoutErreur('Décris la tâche avant de valider.')
      return
    }
    setAjoutEnCours(true)
    setAjoutErreur('')
    try {
      const { error } = await supabase.from('todo_actions').insert({
        // CORRECTIF : created_by_email/created_by_name sont NOT NULL en
        // base -- absents ici, ils faisaient échouer systématiquement la
        // création manuelle ("null value in column created_by_email").
        created_by_email: userEmail || null,
        created_by_name: userName || userEmail || 'Mobile',
        description_action: description,
        due_date: nouvelleEcheance || null,
        status: 'Non débuté',
        ...assignmentPatch(nouvelAssigne || userEmail || userName || ''),
        mission_project: nouvelleCategorie.trim() || null,
        numero_tiers: nouveauClientNumero || null,
      })
      if (error) throw error
      setNouvelleDescription('')
      setNouvelleEcheance(finDeSemaineIso())
      setNouvelleCategorie('')
      setNouveauClientTexte('')
      setNouveauClientNumero(null)
      setNouvelAssigne(userEmail ? userEmail.toLowerCase() : '')
      setAjoutMode(null)
      await rafraichirApresAjout()
    } catch (e: any) {
      setAjoutErreur(e?.message || "Erreur lors de la création de la tâche.")
    } finally {
      setAjoutEnCours(false)
    }
  }

  // Mise à jour optimiste : après édition d'une tâche (fiche complète), on
  // met à jour la ligne concernée dans la liste déjà affichée sans tout
  // recharger. Si l'édition a fait passer la tâche à Terminé/Annulé (ex.
  // changement du statut depuis la fiche plutôt que via la case à cocher),
  // elle sort de la liste -- même logique que le retrait par la case à
  // cocher, et cohérent avec le filtre appliqué par fetchTodoList().
  function handleTaskSaved(updated: TaskRow) {
    setTodoRows((prev) => {
      const isNowDone = updated.status === 'Terminé' || updated.status === 'Annulé'
      return isNowDone
        ? prev.filter((r) => r.id !== updated.id)
        : prev.map((r) => (r.id === updated.id ? { ...r, ...updated } : r))
    })
  }

  async function openCerfaDrawer() {
    setListOpen({ title: 'CERFA à régulariser', items: [] })
    setListLoading(true)
    const rows = await fetchCerfaList()
    setListLoading(false)
    setListOpen({
      title: 'CERFA à régulariser',
      items: rows.map((row, i) => {
        const numeroFacture = safeText(pick(row, ['numero_piece', 'num_piece', 'numero_facture', 'facture', 'piece']))
        const intituleTiers = safeText(pick(row, ['intitule_tiers', 'intitule_tiers_entete', 'nom_tiers', 'libelle_tiers', 'client', 'raison_sociale']))
        const numeroTiers = safeText(pick(row, ['numero_tiers', 'numero_tiers_entete', 'code_tiers', 'tiers']))
        const dateFacture = pick(row, ['date_facture', 'date_piece', 'date_document', 'date'])
        const reference = safeText(pick(row, ['reference_article', 'reference', 'code_article', 'article']))
        const projet = safeText(pick(row, ['projet', 'Projet']))
        const collaborateur = safeText(pick(row, ['collaborateur', 'collaborateur_tiers', 'collaborateur_facture', 'representant', 'commercial']))
        const agence = safeText(pick(row, ['agence_collaborateur', 'agence', 'depot', 'agence_document']))

        return {
          id: numeroFacture || String(i),
          primary: numeroFacture || '(sans numéro)',
          secondary: intituleTiers || numeroTiers,
          trailing: formatDateFr(dateFacture),
          onClick: () =>
            setOpenDetail({
              title: numeroFacture || '(sans numéro)',
              subtitle: 'CERFA à régulariser',
              fields: [
                { label: 'Client', value: `${intituleTiers}${numeroTiers ? ` (${numeroTiers})` : ''}` },
                { label: 'Date facture', value: formatDateFr(dateFacture) },
                { label: 'Référence', value: reference },
                { label: 'Projet', value: projet },
                { label: 'Collaborateur', value: collaborateur },
                { label: 'Agence', value: agence },
              ],
            }),
        }
      }),
    })
  }

  /** Charge les documents "à traiter" (devis_transformations,
   * type_document='commande', statut='a_traiter') pour un lot de numéros
   * de pièce donné -- indexé par numero_document pour un accès direct
   * depuis la liste et la fiche détail. Jamais bloquant : une erreur
   * laisse simplement la map vide (pas de pastille, comportement
   * identique à avant cette évolution). */
  async function chargerTransformationsCommandeEnCours(docs: CdcDocAgrege[]) {
    const numeros = Array.from(new Set(docs.map((d) => d.numeroDocument).filter(Boolean)))
    if (numeros.length === 0) {
      setTransformationsCommandeParPiece({})
      return {} as Record<string, TransformationCommande>
    }
    try {
      const { data, error } = await supabase
        .from('devis_transformations')
        .select('id, numero_piece_devis_origine, statut, motif, date_livraison_souhaitee, reference_chantier_demandee, created_by_name, created_at')
        .eq('type_document', 'commande')
        .eq('statut', 'a_traiter')
        .in('numero_piece_devis_origine', numeros)
      if (error) throw error
      const map: Record<string, TransformationCommande> = {}
      for (const r of (data || []) as any[]) {
        map[String(r.numero_piece_devis_origine || '')] = {
          id: String(r.id),
          statut: String(r.statut || ''),
          motif: r.motif || null,
          dateLivraisonSouhaitee: r.date_livraison_souhaitee || null,
          referenceChantierDemandee: r.reference_chantier_demandee || null,
          createdByName: r.created_by_name || null,
          createdAt: String(r.created_at || ''),
        }
      }
      setTransformationsCommandeParPiece(map)
      return map
    } catch (e) {
      console.error('[MobileAlertes] chargerTransformationsCommandeEnCours', e)
      setTransformationsCommandeParPiece({})
      return {} as Record<string, TransformationCommande>
    }
  }

  /** Marque un document "à traiter" comme traité manuellement -- en plus
   * du passage automatique par le trigger DB quand la tâche liée est
   * clôturée (voir migration côté MobileClients.tsx). */
  async function marquerCommandeTraitee(t: TransformationCommande, numeroDocument: string) {
    const { error } = await supabase
      .from('devis_transformations')
      .update({ statut: 'transforme', updated_at: new Date().toISOString() })
      .eq('id', t.id)
    if (error) {
      window.alert(error.message)
      return
    }
    setOpenDetail(null)
    setTransformationsCommandeParPiece((cur) => {
      const next = { ...cur }
      delete next[numeroDocument]
      return next
    })
  }

  function openCdcDetail(d: CdcDocAgrege) {
    const enCours = transformationsCommandeParPiece[d.numeroDocument]
    const champs: DetailField[] = [
      { label: 'Client', value: `${d.nomTiers}${d.numeroTiers ? ` (${d.numeroTiers})` : ''}` },
      { label: 'Date de livraison', value: `${d.dateLivraison ? formatDateFr(d.dateLivraison) : d.moisLivraison} ⚠ en retard` },
      { label: 'Référence chantier', value: d.reference || '—' },
      { label: 'Agence', value: d.agence },
      { label: 'Représentant', value: d.representant },
      { label: 'Montant total HT', value: formatMoney(d.montantHt) },
      // Lignes d'articles : référence, désignation, quantité × montant HT.
      ...d.lignes.map((l) => ({
        label: `${l.reference_article || '—'}${l.designation ? ` — ${l.designation}` : ''}`,
        value: `${l.quantite} × ${formatMoney(l.montant_ht)}`,
      })),
    ]

    let footer: React.ReactNode
    if (enCours) {
      champs.push(
        { label: 'Nouvelle date de livraison souhaitée', value: enCours.dateLivraisonSouhaitee ? formatDateFr(enCours.dateLivraisonSouhaitee) : '—' },
        { label: 'Nouvelle référence chantier demandée', value: enCours.referenceChantierDemandee || '—' },
        { label: 'Demandé par', value: [enCours.createdByName, formatDateFr(enCours.createdAt)].filter(Boolean).join(' · ') || '—' },
      )
      footer = (
        <button
          type="button"
          onClick={() => void marquerCommandeTraitee(enCours, d.numeroDocument)}
          style={{ padding: '13px', borderRadius: 12, border: 'none', background: '#A6A181', color: '#141A26', fontSize: 14, fontWeight: 700 }}
        >
          ✓ Marquer comme traité
        </button>
      )
    } else {
      footer = (
        <button
          type="button"
          onClick={() => { setOpenDetail(null); setCommandeAModifierCdc(d) }}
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

    setOpenDetail({
      title: d.numeroDocument || '(sans numéro)',
      subtitle: `${CDC_RETARD_LABEL} · ${getCdcRetardDescription()} · ${formatMoney(d.montantHt)}`,
      fields: champs,
      footer,
    })
  }

  async function openCdcDrawer() {
    setListOpen({ title: CDC_RETARD_LABEL, items: [] })
    setListLoading(true)
    const rows = await fetchCdcAvant2026List()
    setListLoading(false)

    // Regroupé par pièce (numero_document) -- une ligne par CDC dans la
    // liste, comme les sections Commandes/BL/Devis de la fiche client,
    // au lieu d'une ligne par article de la pièce.
    const docs = aggregateCdcByDocument(rows)
    // FIX : on utilise la map retournée directement -- l'état React
    // (transformationsCommandeParPiece) n'est pas encore à jour dans
    // cette même fonction, ce qui faisait manquer la pastille ⭐ à la
    // première ouverture.
    const enCoursParPiece = await chargerTransformationsCommandeEnCours(docs)

    setListOpen({
      title: CDC_RETARD_LABEL,
      items: docs.map((d) => ({
        id: d.numeroDocument,
        // ⭐ en préfixe si une demande de modification est déjà en cours
        // pour cette commande -- disparaît automatiquement une fois
        // traitée (voir marquerCommandeTraitee / trigger DB).
        primary: `${enCoursParPiece[d.numeroDocument] ? '⭐ ' : ''}${d.numeroDocument || '(sans numéro)'}`,
        // Référence chantier en avant, comme demandé -- puis le client.
        secondary: [d.reference, d.nomTiers || (d.numeroTiers && `Client ${d.numeroTiers}`)].filter(Boolean).join(' · '),
        trailing: `⚠ ${d.dateLivraison ? formatDateFr(d.dateLivraison) : d.moisLivraison}`,
        onClick: () => openCdcDetail(d),
      })),
    })
  }

  async function openFraisPortDrawer() {
    setListOpen({ title: 'Frais de port', items: [] })
    setListLoading(true)
    const rows = await fetchFraisPortList()
    setListLoading(false)
    setListOpen({
      title: 'Frais de port',
      items: rows.map((row, i) => {
        const agences = safeText(pick(row, ['agences']))
        const representants = safeText(pick(row, ['representants']))
        const statut = safeText(pick(row, ['statut_groupe']))
        const nbBlASupprimer = Number(row.nb_bl_a_supprimer || 0)
        const nbActions = Number(row.nb_actions || 0)

        const statutLabel = statut === 'FRAIS_PORT_MANQUANT' ? 'Frais de port manquant' : statut || 'À vérifier'

        return {
          id: String(i),
          primary: agences || '(agence non renseignée)',
          secondary: representants,
          trailing: statutLabel,
          onClick: () =>
            setOpenDetail({
              title: agences || '(agence non renseignée)',
              subtitle: 'Contrôle frais de port',
              fields: [
                { label: 'Représentant(s)', value: representants },
                { label: 'Statut', value: statutLabel },
                { label: 'BL à supprimer', value: String(nbBlASupprimer) },
                { label: "Nombre d'actions", value: String(nbActions) },
              ],
            }),
        }
      }),
    })
  }

  async function openCapaciteGazDrawer() {
    setListOpen({ title: 'Capacité gaz', items: [] })
    setListLoading(true)
    const rows = await fetchCapaciteGazList()
    setListLoading(false)
    setListOpen({
      title: 'Capacité gaz',
      items: rows.map((row, i) => {
        const numeroTiers = safeText(pick(row, ['numero_tiers']))
        const designation = safeText(pick(row, ['designation']))
        const agence = safeText(pick(row, ['agence', 'agence_rattachement', 'agence_collaborateur']))
        const representant = safeText(pick(row, ['representant']))
        const dateValidite = pick(row, ['date_validite_client', 'date_validite'])
        const alertStatus = safeText(pick(row, ['alert_status']))
        const joursEcart = Number(row.jours_ecart || 0)
        const siret = safeText(pick(row, ['siret']))

        const statutLabel = alertStatus.toLowerCase() === 'expired' ? 'Expirée' : `Expire dans ${joursEcart} j`

        return {
          id: numeroTiers || String(i),
          primary: designation || numeroTiers || '(client)',
          secondary: numeroTiers ? `Client ${numeroTiers}` : '',
          trailing: statutLabel,
          onClick: () =>
            setOpenDetail({
              title: designation || '(client)',
              subtitle: 'Capacité gaz',
              fields: [
                { label: 'Client', value: numeroTiers },
                { label: 'Date de validité', value: dateValidite ? formatDateFr(dateValidite) : '' },
                { label: 'Statut', value: statutLabel },
                { label: 'Agence', value: agence },
                { label: 'Représentant', value: representant },
                { label: 'SIRET', value: siret },
              ],
            }),
        }
      }),
    })
  }

  /** Tiroir "Cohérence données" -- une ligne par mois en écart, détail des
   * anomalies (Factures/Devis cache-indicateur-flux, CDC flux, BL flux)
   * dans la fiche ouverte au tap. Pas de lien externe : c'est un résumé
   * mobile, le détail chiffré complet reste sur /Import (desktop). */
  async function openDataCoherenceDrawer() {
    setListOpen({ title: 'Cohérence données', items: [] })
    if (!fetchDataCoherenceList) {
      setListLoading(false)
      return
    }
    setListLoading(true)
    const rows = await fetchDataCoherenceList()
    setListLoading(false)
    setListOpen({
      title: 'Cohérence données',
      items: rows.map((row) => {
        const periode = `${String(row.mois).padStart(2, '0')}/${row.annee}`
        return {
          id: `${row.annee}-${row.mois}`,
          primary: periode,
          secondary: row.issues.join(', '),
          trailing: `${row.issues.length} anomalie${row.issues.length > 1 ? 's' : ''}`,
          onClick: () =>
            setOpenDetail({
              title: periode,
              subtitle: 'Cohérence données',
              fields: row.issues.map((issue) => ({ label: issue, value: 'Écart détecté' })),
            }),
        }
      }),
    })
  }

  /** Tiroir « Date de livraison interdite » : une ligne par CDC (à traiter
   * et non confirmées d'abord), fiche avec le détail par référence et le
   * bouton de saisie de l'action. */
  async function openPromessesDrawer() {
    setListOpen({ title: PROMESSES_ALERT_LABEL, items: [] })
    if (!fetchPromessesList) return
    setListLoading(true)
    const rows = await fetchPromessesList()
    setListLoading(false)
    const ordre: Record<string, number> = { non_confirmee: 0, a_traiter: 1, en_attente: 2, resolue: 3 }
    const commandes = grouperParCommande(rows)
      .filter((c) => c.lignes.length > 0 || c.statut_traitement !== 'resolue')
      .sort((a, b) => (ordre[a.statut_traitement] - ordre[b.statut_traitement]) || b.date_creation.localeCompare(a.date_creation))
    setListOpen({
      title: PROMESSES_ALERT_LABEL,
      items: commandes.map((c) => {
        const icone = c.statut_traitement === 'a_traiter' ? '🔴 ' : c.statut_traitement === 'non_confirmee' ? '⚠️ ' : c.statut_traitement === 'en_attente' ? '⏳ ' : '✓ '
        return {
          id: c.numero_document,
          primary: `${icone}${c.numero_document}`,
          secondary: [c.nom_tiers || c.numero_tiers, c.lignes.map((l) => l.reference_article).join(', ')].filter(Boolean).join(' · '),
          trailing: `${formatDateCourte(c.echeance)} → ${c.date_proposee ? formatDateCourte(c.date_proposee) : 'aucune'}`,
          trailingColor: c.verdict === 'INTENABLE' ? '#e0a685' : '#E0A961',
          onClick: () => openPromesseDetail(c),
        }
      }),
    })
  }

  function openPromesseDetail(c: PromesseCommande) {
    const champs: DetailField[] = [
      { label: 'Client', value: `${c.nom_tiers || ''}${c.numero_tiers ? ` (${c.numero_tiers})` : ''}` },
      { label: 'Créée le / promise le', value: `${formatDateCourte(c.date_creation)} / ${formatDateCourte(c.echeance)}` },
      { label: 'Date exacte (stock et arrivages connus)', value: c.date_exacte ? formatDateCourte(c.date_exacte) : 'aucune (pas d’arrivage suffisant connu)' },
      { label: 'Date proposée', value: c.date_proposee ? `${formatDateCourte(c.date_proposee)}${c.via_appro ? ' — si un appro est lancé aujourd’hui (délai + sécurité)' : ''}` : c.arret_appro ? 'aucune (arrêt appro)' : 'aucune' },
      { label: 'Statut', value: `${STATUT_INFO[c.statut_traitement].label}${c.verification ? ` — ${c.verification}` : ''}` },
      ...c.lignes.map((l) => {
        const ecart = joursEntre(l.echeance, l.date_exacte)
        return {
          label: `${l.reference_article} · ${VERDICT_INFO[l.verdict].label}`,
          value: `${Math.round(l.quantite)} p. · solde ${formatSigne(l.solde_echeance)} · dispo réelle ${formatSigne(l.atp_echeance)}${ecart !== null ? ` · exacte ${ecart > 0 ? '+' : ''}${ecart} j` : ''}${l.nb_victimes > 0 ? ` · expose ${l.nb_victimes} CDC (${l.victimes || ''})` : ''}`,
        }
      }),
    ]
    if (c.action) {
      champs.push({
        label: 'Action saisie',
        value: `${ACTION_INFO[c.action].label}${c.action === 'decaler' && c.nouvelle_date ? ` → ${formatDateCourte(c.nouvelle_date)}` : ''}${c.action === 'deprioriser' && c.cdc_depriorisee ? ` : ${c.cdc_depriorisee}` : ''} — ${c.commentaire || ''}${c.saisi_par_nom ? ` (${c.saisi_par_nom})` : ''}`,
      })
    }
    setOpenDetail({
      title: c.numero_document,
      subtitle: `${PROMESSES_ALERT_LABEL} · ${VERDICT_INFO[c.verdict].label}`,
      fields: champs,
      footer: (
        <button
          type="button"
          onClick={() => { setOpenDetail(null); setPromesseAction(c) }}
          style={{ padding: '13px', borderRadius: 12, border: 'none', background: '#A6A181', color: '#141A26', fontSize: 14, fontWeight: 700 }}
        >
          {c.action ? '✎ Modifier l’action' : '✓ Traiter : action + commentaire'}
        </button>
      ),
    })
  }

  /** Tiroir « Cde non complète à la date liv client » (2 mois) : une ligne
   * par CDC, fiche avec les articles non disponibles à la date et la date
   * à laquelle la commande sera complète. */
  async function openNonCompletesDrawer() {
    setListOpen({ title: NON_COMPLETE_ALERT_LABEL, items: [] })
    if (!fetchNonCompletesList) return
    setListLoading(true)
    const rows = await fetchNonCompletesList()
    setListLoading(false)
    const parDoc = new Map<string, Record<string, any>[]>()
    for (const r of rows) {
      const doc = safeText(r.numero_document)
      if (!doc) continue
      if (!parDoc.has(doc)) parDoc.set(doc, [])
      parDoc.get(doc)!.push(r)
    }
    const docs = Array.from(parDoc.entries())
      .map(([doc, lignes]) => {
        const manquantes = lignes.filter((l) => ['RUPTURE', 'RECEPTION_TARDIVE'].includes(safeText(l.statut_couverture)))
        const dateComplete = manquantes.some((l) => !l.date_couverture_estimee)
          ? null
          : manquantes.reduce<string | null>((m, l) => { const d = normalizeDateIso(l.date_couverture_estimee); return !m || d > m ? d : m }, null)
        return { doc, lignes, manquantes, dateComplete, premiere: lignes[0] }
      })
      .filter((d) => d.manquantes.length > 0)
      .sort((a, b) => normalizeDateIso(a.premiere.date_livraison).localeCompare(normalizeDateIso(b.premiere.date_livraison)))
    setListOpen({
      title: NON_COMPLETE_ALERT_LABEL,
      items: docs.map((d) => ({
        id: d.doc,
        primary: `${transformationsCommandeParPiece[d.doc] ? '⭐ ' : ''}${d.doc}`,
        secondary: [safeText(d.premiere.nom_tiers) || safeText(d.premiere.numero_tiers), d.manquantes.map((l) => safeText(l.reference_article)).join(', ')].filter(Boolean).join(' · '),
        trailing: `liv. ${formatDateFr(d.premiere.date_livraison)} → ${d.dateComplete ? formatDateFr(d.dateComplete) : 'sans date'}`,
        trailingColor: '#e0a685',
        onClick: () => {
          const agrege: CdcDocAgrege = {
            numeroDocument: d.doc,
            numeroTiers: safeText(d.premiere.numero_tiers),
            nomTiers: safeText(d.premiere.nom_tiers),
            agence: safeText(d.premiere.agence),
            representant: safeText(d.premiere.representant),
            dateLivraison: d.premiere.date_livraison,
            moisLivraison: '',
            reference: '',
            montantHt: d.lignes.reduce((s, l) => s + Number(l.montant_ht || 0), 0),
            lignes: d.lignes.map((l) => ({ reference_article: safeText(l.reference_article), designation: safeText(l.designation_article), quantite: Number(l.quantite || 0), montant_ht: Number(l.montant_ht || 0) })),
          }
          setOpenDetail({
            title: d.doc,
            subtitle: `${NON_COMPLETE_ALERT_LABEL} · ${formatMoney(agrege.montantHt)}`,
            fields: [
              { label: 'Client', value: `${agrege.nomTiers}${agrege.numeroTiers ? ` (${agrege.numeroTiers})` : ''}` },
              { label: 'Date de livraison saisie', value: formatDateFr(d.premiere.date_livraison) },
              { label: 'Commande complète le', value: d.dateComplete ? formatDateFr(d.dateComplete) : 'pas de réception connue suffisante' },
              { label: 'Représentant · agence', value: [agrege.representant, agrege.agence].filter(Boolean).join(' · ') },
              ...d.manquantes.map((l) => ({
                label: `${safeText(l.reference_article)}${l.designation_article ? ` — ${safeText(l.designation_article)}` : ''}`,
                value: `${safeText(l.statut_couverture) === 'RUPTURE' ? 'Rupture' : 'Réception tardive'} · manque ${Math.round(Number(l.manque_a_date || 0))} / ${Math.round(Number(l.quantite || 0))} · dispo ${l.date_couverture_estimee ? formatDateFr(l.date_couverture_estimee) : 'inconnue'}${l.prochaine_reception_date ? ` · prochaine réception ${formatDateFr(l.prochaine_reception_date)} (${Math.round(Number(l.prochaine_reception_quantite || 0))})` : ''}`,
              })),
            ],
            footer: (
              <button
                type="button"
                onClick={() => { setOpenDetail(null); setCommandeAModifierCdc(agrege) }}
                style={{
                  display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
                  padding: '13px', borderRadius: 12, border: '1px solid rgba(75,146,172,0.4)',
                  background: 'rgba(75,146,172,0.14)', color: '#8FC7DA', fontSize: 14, fontWeight: 700,
                }}
              >
                📅 Modifier livraison / référence chantier
              </button>
            ),
          })
        },
      })),
    })
  }

  function handleOpen(label: string) {
    if (label === PROMESSES_ALERT_LABEL) { void openPromessesDrawer(); return }
    if (label === NON_COMPLETE_ALERT_LABEL) { void openNonCompletesDrawer(); return }
    if (label === 'À faire') void openTodoDrawer()
    else if (label === 'CERFA à régulariser') void openCerfaDrawer()
    else if (label === CDC_RETARD_LABEL || label === CDC_RETARD_LEGACY_LABEL) void openCdcDrawer()
    else if (label === 'Frais de port') void openFraisPortDrawer()
    else if (label === 'Capacité gaz') void openCapaciteGazDrawer()
    else if (label === 'Cohérence données') void openDataCoherenceDrawer()
  }

  /** Libellé affiché dans la liste des alertes : l'ancien "CDC < 2026"
   * remonté par un hook pas encore mis à jour est réaffiché sous son
   * nouveau nom, le routage (handleOpen) restant basé sur le label brut. */
  function displayLabel(label: string) {
    return label === CDC_RETARD_LEGACY_LABEL ? CDC_RETARD_LABEL : label
  }

  return (
    <div style={{ flex: 1, padding: '18px 3px 32px', display: 'flex', flexDirection: 'column', gap: 10 }}>
      {loading && <div style={{ color: 'rgba(255,255,255,0.5)', fontSize: 13 }}>Chargement…</div>}

      {!loading && active.length === 0 && (
        <div style={{ color: 'rgba(255,255,255,0.5)', fontSize: 13 }}>Aucune alerte en cours 🎉</div>
      )}

      {active.map((d) => (
        <button
          key={d.label}
          onClick={() => handleOpen(d.label)}
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            textAlign: 'left',
            border: '1px solid rgba(255,255,255,0.10)',
            borderRadius: 14,
            padding: '14px 16px',
            background: d.status === 'red' ? 'rgba(193,104,60,0.12)' : 'rgba(214,154,74,0.10)',
            color: '#fff',
          }}
        >
          <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <span style={{ fontSize: 15.5, fontWeight: 600 }}>{displayLabel(d.label)}</span>
            {(d.label === CDC_RETARD_LABEL || d.label === CDC_RETARD_LEGACY_LABEL) && (
              <span style={{ fontSize: 11.5, color: 'rgba(255,255,255,0.55)' }}>{getCdcRetardDescription()}</span>
            )}
            {d.label === PROMESSES_ALERT_LABEL && (
              <span style={{ fontSize: 11.5, color: 'rgba(255,255,255,0.55)' }}>CDC des {PROMESSES_FENETRE_JOURS} derniers jours promises sans tenir compte du stock · action + commentaire</span>
            )}
            {d.label === NON_COMPLETE_ALERT_LABEL && (
              <span style={{ fontSize: 11.5, color: 'rgba(255,255,255,0.55)' }}>À livrer dans les 2 mois · article(s) non disponible(s) à la date</span>
            )}
          </span>
          <span style={{ display: 'flex', alignItems: 'baseline', gap: 6 }}>
            <span
              style={{
                fontFamily: 'var(--font-mono)',
                fontSize: 17,
                fontWeight: 700,
                color: d.status === 'red' ? '#C1683C' : '#D69A4A',
              }}
            >
              {d.count}
            </span>
            {/* FIX (2026-09-02) : `!!d.subCount` masquait l'annotation dès
               que subCount valait 0 (aucune tâche en retard) -- 0 étant
               falsy en JS, ce cas était indiscernable de l'ancienne
               version sans sous-compteur du tout. Condition changée en
               "subCount défini" (quelle que soit sa valeur), avec une
               couleur neutre/verte pour 0 (bonne nouvelle) et rouge sinon
               -- l'annotation apparaît donc systématiquement dès que le
               sous-compteur existe, y compris quand il vaut 0. */}
            {d.subCount !== undefined && (
              <span style={{ fontFamily: 'var(--font-mono)', fontSize: 12.5, fontWeight: 700, color: d.subCount > 0 ? '#C1683C' : '#8fd4a8' }}>
                (dont {d.subCount} {d.subLabel || 'en retard'})
              </span>
            )}
          </span>
        </button>
      ))}

      {listOpen && (
        <MobileListSheet
          title={listOpen.title}
          items={listOpen.items}
          loading={listLoading}
          onClose={() => setListOpen(null)}
        />
      )}

      {todoDrawerOpen && (
        <MobileTaskListSheet
          title="À faire"
          tasks={todoRows}
          loading={listLoading}
          onClose={() => setTodoDrawerOpen(false)}
          onOpenTask={(task) => setOpenTask(task)}
          onTaskCompleted={handleTaskCompleted}
          // ÉVOLUTION (2026-09-24) : tâche créée depuis le tiroir (bouton
          // « + Nouvelle tâche » ou « + Tâche » d'un groupe) ajoutée à la
          // liste locale, sans refetch.
          onTaskCreated={(task) => setTodoRows((prev) => (prev.some((r) => r.id === task.id) ? prev : [task, ...prev]))}
        />
      )}

      {/* ---- Bouton flottant "Ajouter", visible au-dessus du tiroir "À faire" ---- */}
      {todoDrawerOpen && !ajoutMode && (
        <button
          type="button"
          onClick={() => { setAjoutErreur(''); setAjoutMode('menu') }}
          aria-label="Ajouter une tâche"
          style={{
            position: 'fixed', right: 20, bottom: 28, zIndex: 245,
            width: 56, height: 56, borderRadius: '50%', border: 'none',
            background: '#A6A181', color: '#141A26', fontSize: 28, fontWeight: 700,
            boxShadow: '0 4px 14px rgba(0,0,0,0.4)', lineHeight: 1,
          }}
        >
          +
        </button>
      )}

      {/* ---- Menu de choix : manuelle ou vocale ---- */}
      {ajoutMode === 'menu' && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 250, background: 'rgba(6,10,18,0.62)', display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }} onClick={() => setAjoutMode(null)}>
          <div style={{ width: '100%', maxWidth: 480, background: '#141A26', borderTopLeftRadius: 20, borderTopRightRadius: 20, border: '1px solid rgba(255,255,255,0.08)', padding: '12px 18px 26px', display: 'flex', flexDirection: 'column', gap: 10 }} onClick={(e) => e.stopPropagation()}>
            <div style={{ width: 36, height: 4, borderRadius: 2, background: 'rgba(255,255,255,0.2)', margin: '0 auto 6px' }} />
            <div style={{ fontSize: 16, fontWeight: 700, color: '#fff', marginBottom: 4 }}>Nouvelle tâche</div>
            <button type="button" onClick={() => setAjoutMode('manuel')} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '14px 12px', borderRadius: 12, border: '1px solid rgba(255,255,255,0.10)', background: 'rgba(255,255,255,0.04)', color: '#fff', fontSize: 15, fontWeight: 600, textAlign: 'left' }}>
              ✍️ Saisie manuelle
            </button>
            <button type="button" onClick={() => setAjoutMode('vocal')} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '14px 12px', borderRadius: 12, border: '1px solid rgba(166,161,129,0.35)', background: 'rgba(166,161,129,0.12)', color: '#fff', fontSize: 15, fontWeight: 600, textAlign: 'left' }}>
              🎙️ Dictée vocale
            </button>
            <button type="button" onClick={() => setAjoutMode(null)} style={{ marginTop: 4, padding: '11px', borderRadius: 12, border: '1px solid rgba(255,255,255,0.15)', background: 'transparent', color: 'rgba(255,255,255,0.7)', fontSize: 13, fontWeight: 600 }}>
              Annuler
            </button>
          </div>
        </div>
      )}

      {/* ---- Formulaire manuel ---- */}
      {ajoutMode === 'manuel' && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 250, background: 'rgba(6,10,18,0.62)', display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }} onClick={() => !ajoutEnCours && setAjoutMode(null)}>
          <div style={{ width: '100%', maxWidth: 480, background: '#141A26', borderTopLeftRadius: 20, borderTopRightRadius: 20, border: '1px solid rgba(255,255,255,0.08)', padding: '12px 18px 26px', display: 'flex', flexDirection: 'column', gap: 12 }} onClick={(e) => e.stopPropagation()}>
            <div style={{ width: 36, height: 4, borderRadius: 2, background: 'rgba(255,255,255,0.2)', margin: '0 auto 6px' }} />
            <div style={{ fontSize: 16, fontWeight: 700, color: '#fff' }}>Nouvelle tâche</div>

            <div>
              <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.55)', marginBottom: 6 }}>Description</div>
              <textarea
                value={nouvelleDescription}
                onChange={(e) => setNouvelleDescription(e.target.value)}
                rows={3}
                placeholder="Ex. : Relancer client pour devis PAC…"
                autoFocus
                style={{ width: '100%', borderRadius: 10, border: '1px solid rgba(255,255,255,0.15)', background: 'rgba(255,255,255,0.05)', color: '#fff', padding: '10px', fontSize: 14.5, resize: 'vertical' }}
              />
            </div>

            <div>
              <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.55)', marginBottom: 6 }}>Échéance</div>
              <input
                type="date"
                value={nouvelleEcheance}
                onChange={(e) => setNouvelleEcheance(e.target.value)}
                style={{ width: '100%', height: 42, borderRadius: 10, border: '1px solid rgba(255,255,255,0.15)', background: 'rgba(255,255,255,0.05)', color: '#fff', padding: '0 10px', fontSize: 14.5 }}
              />
            </div>

            <div>
              <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.55)', marginBottom: 6 }}>Affecter à</div>
              <AssigneeSelect value={nouvelAssigne} onChange={setNouvelAssigne} options={assignmentOptions} myEmail={userEmail} allowEmpty={false} />
            </div>

            <div>
              <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.55)', marginBottom: 6 }}>Catégorie (facultatif)</div>
              <input
                type="text"
                value={nouvelleCategorie}
                onChange={(e) => setNouvelleCategorie(e.target.value)}
                placeholder="Ex. : Relance, Devis, SAV…"
                style={{ width: '100%', height: 42, borderRadius: 10, border: '1px solid rgba(255,255,255,0.15)', background: 'rgba(255,255,255,0.05)', color: '#fff', padding: '0 10px', fontSize: 14.5 }}
              />
            </div>

            <div style={{ position: 'relative' }}>
              <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.55)', marginBottom: 6 }}>Client (facultatif)</div>
              <input
                type="text"
                value={nouveauClientTexte}
                onChange={(e) => { setNouveauClientTexte(e.target.value); setNouveauClientNumero(null) }}
                placeholder="Nom ou numéro du client…"
                style={{ width: '100%', height: 42, borderRadius: 10, border: '1px solid rgba(255,255,255,0.15)', background: 'rgba(255,255,255,0.05)', color: '#fff', padding: '0 10px', fontSize: 14.5 }}
              />
              {nouveauClientNumero && (
                <div style={{ fontSize: 11.5, color: '#8fd4a8', marginTop: 4 }}>✓ Client sélectionné : {nouveauClientNumero}</div>
              )}
              {suggestionsClient.length > 0 && !nouveauClientNumero && (
                <div style={{ marginTop: 6, borderRadius: 10, border: '1px solid rgba(255,255,255,0.12)', background: '#0B1220', overflow: 'hidden' }}>
                  {suggestionsClient.map((s) => (
                    <button
                      key={s.numero}
                      type="button"
                      onClick={() => { setNouveauClientNumero(s.numero); setNouveauClientTexte(`${s.nom} (${s.numero})`); setSuggestionsClient([]) }}
                      style={{ display: 'block', width: '100%', textAlign: 'left', padding: '9px 12px', border: 'none', borderBottom: '1px solid rgba(255,255,255,0.06)', background: 'transparent', color: '#fff', fontSize: 13.5 }}
                    >
                      <span style={{ color: '#E8A96A', fontWeight: 700 }}>{s.numero}</span> · {s.nom}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {ajoutErreur && <div style={{ fontSize: 13, color: '#e0a685' }}>{ajoutErreur}</div>}

            <button
              type="button"
              onClick={() => void creerTacheManuelle()}
              disabled={ajoutEnCours}
              style={{ padding: '13px', borderRadius: 12, border: 'none', background: '#A6A181', color: '#141A26', fontSize: 14.5, fontWeight: 700 }}
            >
              {ajoutEnCours ? 'Création…' : 'Créer la tâche'}
            </button>
            <button
              type="button"
              onClick={() => !ajoutEnCours && setAjoutMode(null)}
              style={{ padding: '11px', borderRadius: 12, border: '1px solid rgba(255,255,255,0.15)', background: 'transparent', color: 'rgba(255,255,255,0.7)', fontSize: 13, fontWeight: 600 }}
            >
              Annuler
            </button>
          </div>
        </div>
      )}

      {/* ---- Dictée vocale (plein écran, mêmes composants que l'accueil) ----
         FIX (2026-09-02) : ce calque n'avait pas de fond opaque -- l'en-tête
         de l'app (et le contenu en dessous) transparaissait derrière le
         bouton flottant de VoiceReportButtons ("Nouvelle tâche"), rendant
         la superposition illisible. Fond marine opaque ajouté pour isoler
         proprement l'écran de dictée, comme un vrai plein écran. */}
      {ajoutMode === 'vocal' && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 250, background: '#0B1220' }}>
          <VoiceReportButtons
            modeUnique="tache"
            labelBouton="Nouvelle tâche"
            pleinEcran
            demarrageAuto
            userEmail={userEmail}
            userName={userName}
            // ÉVOLUTION (2026-09-20) : fin du flux vocal -> retour au tiroir
            // "À faire", liste rechargée pour faire apparaître la tâche.
            onTermine={() => { setAjoutMode(null); void rafraichirApresAjout() }}
          />
          <button
            type="button"
            onClick={() => { setAjoutMode(null); void rafraichirApresAjout() }}
            aria-label="Fermer"
            style={{
              position: 'fixed', top: 18, right: 18, zIndex: 260,
              width: 40, height: 40, borderRadius: '50%', border: '1px solid rgba(255,255,255,0.25)',
              background: 'rgba(20,26,38,0.9)', color: '#fff', fontSize: 20, lineHeight: 1,
            }}
          >
            ✕
          </button>
        </div>
      )}

      {openDetail && (
        <MobileDetailSheet
          title={openDetail.title}
          subtitle={openDetail.subtitle}
          fields={openDetail.fields}
          footer={openDetail.footer}
          onClose={() => setOpenDetail(null)}
        />
      )}

      {promesseAction && (
        <MobilePromesseActionSheet
          commande={promesseAction}
          userEmail={userEmail}
          userName={userName}
          onClose={() => setPromesseAction(null)}
          onSaved={() => { setPromesseAction(null); void openPromessesDrawer() }}
        />
      )}

      {openTask && (
        <MobileTaskDetailSheet
          task={openTask}
          onClose={() => setOpenTask(null)}
          onSaved={handleTaskSaved}
        />
      )}

      {commandeAModifierCdc && (
        <CommandeModificationSheet
          numeroTiers={commandeAModifierCdc.numeroTiers}
          nomClient={commandeAModifierCdc.nomTiers}
          numeroPiece={commandeAModifierCdc.numeroDocument}
          referenceActuelle={commandeAModifierCdc.reference}
          currentEmail={userEmail}
          currentName={userName}
          onClose={() => setCommandeAModifierCdc(null)}
          onCreated={() => {
            // Fait réapparaître la pastille ⭐ sans réouvrir le tiroir --
            // au prochain openCdcDrawer(), le document sera de toute façon
            // rechargé depuis la base.
            if (commandeAModifierCdc) {
              setTransformationsCommandeParPiece((cur) => ({
                ...cur,
                [commandeAModifierCdc.numeroDocument]: {
                  id: '', statut: 'a_traiter', motif: null, dateLivraisonSouhaitee: null,
                  referenceChantierDemandee: null, createdByName: userName, createdAt: new Date().toISOString(),
                },
              }))
            }
          }}
        />
      )}
    </div>
  )
}
