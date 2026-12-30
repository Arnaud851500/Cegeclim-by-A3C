'use client'

// ============================================================================
// components/assistant/AssistantCompagnon.tsx — Assistant virtuel (18/12/2026)
// ----------------------------------------------------------------------------
// Bouton flottant au premier plan de TOUS les écrans (28/12/2026, demande d'Arnaud ;
// monté une seule fois dans app/ClientRootShell.tsx, la conversation suit donc
// l'utilisateur d'un écran à l'autre). Hors accueil, le bouton est réduit à la
// mascotte ; il se déplace à la souris ou au doigt et garde sa place. Il ouvre une
// fenêtre de discussion branchée sur /api/assistant (API Claude) :
//   - suggestions de questions au démarrage ;
//   - réponse en direct (flux), étapes visibles : lecture de la mémoire,
//     tables consultées, requêtes SQL (dépliables) ;
//   - aperçu des résultats en tableau, plein écran avec tri / filtre,
//     export Excel et copie ;
//   - historique des conversations, nouvelle conversation, arrêt ;
//   - VOIX (18/12/2026) : micro avec arrêt au silence, réponse lue au fil de
//     l'eau, conversation orale continue (le micro se rouvre après la réponse,
//     se coupe si personne ne parle), bouton 🔊 de lecture automatique.
//   - CAPTURES D'ÉCRAN (28/12/2026) : coller (Ctrl/Cmd+V), glisser ou choisir
//     jusqu'à 4 images ; Comp’ les lit et les vérifie dans les données.
// Affiché uniquement pour les comptes de lib/assistant/acces.ts.
// ============================================================================

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { supabase } from '@/lib/supabaseClient'
import { peutUtiliserAssistant } from '@/lib/assistant/acces'
import Markdown from '@/components/assistant/Markdown'
import GraphiqueAssistant from '@/components/assistant/GraphiqueAssistant'
import type { Graphique } from '@/lib/assistant/serveur'
import { CAPTURES_MAX, preparerCapture, type CaptureLocale } from '@/lib/assistant/capturesCommun'
import { useVoixAssistant } from '@/components/assistant/useVoixAssistant'

type Tableau = { colonnes: string[]; lignes: Record<string, unknown>[]; nb_lignes: number; tronque: boolean; duree_ms: number }

type Etape = {
  id: string
  nom: string
  titre: string
  sql?: string
  resume?: string
  erreur?: boolean
  enCours: boolean
  tableau?: Tableau
  final?: boolean
  graphique?: Graphique
}

type Message = {
  role: 'user' | 'assistant'
  contenu: string
  captures?: string[] // images affichées avec la question
  etapes: Etape[]
  enCours?: boolean
  erreur?: string
  duree_ms?: number
  modele?: string
  cout_usd?: number
}

type Etat = {
  configure: boolean
  modele: string
  fiches: number
  fiches_compagnon: number
  erreur_synchro: string | null
  conversations: { id: string; titre: string | null; updated_at: string }[]
}

const SUGGESTIONS = [
  'Quelles CDC à livrer dans les 15 prochains jours ne sont pas couvertes par le stock ?',
  'CA facturé du mois en cours par agence, comparé au même mois l’an dernier',
  'Quelles références sont en rupture avec des commandes clients ouvertes ?',
  'Où en sont les containers CONT Hitachi attendus ?',
  'Évolution de nos ventes R/R en 2026 par rapport à 2025, comparée au marché français',
  'Liste des devis de plus de 10 000 € créés cette semaine non transformés',
  'Explique-moi la règle de calcul de l’encours client',
]


async function jeton() {
  const { data } = await supabase.auth.getSession()
  return data.session?.access_token || ''
}

function formatValeur(v: unknown): string {
  if (v === null || v === undefined) return ''
  if (typeof v === 'number') return Number.isInteger(v) ? v.toLocaleString('fr-FR') : v.toLocaleString('fr-FR', { maximumFractionDigits: 2 })
  if (typeof v === 'boolean') return v ? 'oui' : 'non'
  if (typeof v === 'object') return JSON.stringify(v)
  const s = String(v)
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s.split('-').reverse().join('/')
  if (/^\d{4}-\d{2}-\d{2}T/.test(s)) {
    const d = new Date(s)
    if (!Number.isNaN(d.getTime())) return d.toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })
  }
  return s
}

function estNumerique(v: unknown) {
  return typeof v === 'number' || (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v))
}

async function exporterExcel(titre: string, t: Tableau) {
  const XLSX = await import('xlsx')
  const donnees = t.lignes.map((l) => {
    const o: Record<string, unknown> = {}
    for (const c of t.colonnes) {
      const v = l[c]
      o[c] = typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : v !== null && typeof v === 'object' ? JSON.stringify(v) : v
    }
    return o
  })
  const ws = XLSX.utils.json_to_sheet(donnees, { header: t.colonnes })
  ws['!cols'] = t.colonnes.map((c) => ({ wch: Math.min(40, Math.max(10, c.length + 2)) }))
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, ws, 'Résultat')
  const nom = (titre || 'resultat').replace(/[^\p{L}\p{N} _-]+/gu, ' ').trim().slice(0, 80) || 'resultat'
  XLSX.writeFile(wb, `${nom}.xlsx`)
}

function copierTableau(t: Tableau) {
  const tsv = [t.colonnes.join('\t'), ...t.lignes.map((l) => t.colonnes.map((c) => formatValeur(l[c]).replace(/\t|\n/g, ' ')).join('\t'))].join('\n')
  void navigator.clipboard?.writeText(tsv)
}

// ── Tableau (aperçu et plein écran) ────────────────────────────────────────

function TableauResultat({ t, maxLignes, triable }: { t: Tableau; maxLignes?: number; triable?: boolean }) {
  const [tri, setTri] = useState<{ col: string; sens: 1 | -1 } | null>(null)
  const [filtre, setFiltre] = useState('')
  const lignes = useMemo(() => {
    let l = t.lignes
    if (filtre.trim()) {
      const f = filtre.toLowerCase()
      l = l.filter((r) => t.colonnes.some((c) => formatValeur(r[c]).toLowerCase().includes(f)))
    }
    if (tri) {
      l = [...l].sort((a, b) => {
        const va = a[tri.col]
        const vb = b[tri.col]
        if (estNumerique(va) && estNumerique(vb)) return (Number(va) - Number(vb)) * tri.sens
        return String(va ?? '').localeCompare(String(vb ?? ''), 'fr') * tri.sens
      })
    }
    return maxLignes ? l.slice(0, maxLignes) : l
  }, [t, tri, filtre, maxLignes])

  return (
    <>
      {triable && (
        <input className="ast-filtre" placeholder="Filtrer les lignes…" value={filtre} onChange={(e) => setFiltre(e.target.value)} />
      )}
      <div className="ast-table-wrap">
        <table className="ast-table">
          <thead>
            <tr>
              {t.colonnes.map((c) => (
                <th
                  key={c}
                  onClick={triable ? () => setTri((p) => (p?.col === c ? { col: c, sens: p.sens === 1 ? -1 : 1 } : { col: c, sens: 1 })) : undefined}
                  style={{ cursor: triable ? 'pointer' : 'default', textAlign: estNumerique(t.lignes[0]?.[c]) ? 'right' : 'left' }}
                >
                  {c}
                  {tri?.col === c ? (tri.sens === 1 ? ' ▲' : ' ▼') : ''}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {lignes.map((r, i) => (
              <tr key={i}>
                {t.colonnes.map((c) => (
                  <td key={c} style={{ textAlign: estNumerique(r[c]) ? 'right' : 'left' }}>
                    {formatValeur(r[c])}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}

function CarteResultat({ etape, onAgrandir }: { etape: Etape; onAgrandir: () => void }) {
  const t = etape.tableau!
  return (
    <div className="ast-carte">
      <div className="ast-carte-tete">
        <span className="ast-carte-titre">{etape.titre}</span>
        <span className="ast-carte-meta">
          {t.nb_lignes.toLocaleString('fr-FR')} ligne{t.nb_lignes > 1 ? 's' : ''}
          {t.tronque ? '+' : ''} · {t.colonnes.length} col.
        </span>
      </div>
      {t.nb_lignes > 0 ? (
        <TableauResultat t={t} maxLignes={6} />
      ) : (
        <div className="ast-vide">Aucune ligne.</div>
      )}
      <div className="ast-carte-actions">
        {t.nb_lignes > 0 && (
          <>
            <button onClick={onAgrandir}>⤢ Voir tout</button>
            <button onClick={() => void exporterExcel(etape.titre, t)}>⬇ Excel</button>
            <button onClick={() => copierTableau(t)}>⧉ Copier</button>
          </>
        )}
      </div>
    </div>
  )
}

/** « Comp' », la mascotte de l'assistant (choix d'Arnaud du 21/12/2026) : petit robot violet qui cligne des yeux. */
function Mascotte({ taille = 34, pense = false }: { taille?: number; pense?: boolean }) {
  return (
    <svg width={taille} height={taille} viewBox="0 0 120 120" aria-hidden="true" className={`ast-mascotte${pense ? ' pense' : ''}`}>
      <line x1="60" y1="26" x2="60" y2="12" stroke="#F5F3EC" strokeWidth="5" strokeLinecap="round" />
      <circle className="ast-m-antenne" cx="60" cy="10" r="7" fill="#F2B84B" />
      <circle cx="60" cy="67" r="44" fill="#7A5EA8" />
      <rect x="28" y="47" width="64" height="36" rx="18" fill="#0B1220" />
      <g className="ast-m-yeux">
        <ellipse cx="46" cy="65" rx="6.5" ry="8.5" fill="#7FE0C4" />
        <ellipse cx="74" cy="65" rx="6.5" ry="8.5" fill="#7FE0C4" />
      </g>
      <path d="M46 94 Q60 103 74 94" stroke="#F5F3EC" strokeWidth="5" fill="none" strokeLinecap="round" />
    </svg>
  )
}

function groupeDate(iso: string) {
  const d = new Date(iso)
  const auj = new Date()
  auj.setHours(0, 0, 0, 0)
  const jours = Math.floor((auj.getTime() - new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()) / 86400000)
  if (jours <= 0) return 'Aujourd’hui'
  if (jours === 1) return 'Hier'
  if (jours < 7) return 'Cette semaine'
  return 'Plus ancien'
}

// ── Bouton flottant déplaçable ─────────────────────────────────────────────

const CLE_POSITION = 'assistantPosition'
type Position = { droite: number; bas: number }

/** Garde le bouton entièrement visible, quelle que soit la taille de la fenêtre. */
function borner(p: Position, largeur: number, hauteur: number): Position {
  return {
    droite: Math.min(Math.max(p.droite, 6), Math.max(6, window.innerWidth - largeur - 6)),
    bas: Math.min(Math.max(p.bas, 6), Math.max(6, window.innerHeight - hauteur - 6)),
  }
}

function Lanceur({ compact, onOuvrir }: { compact: boolean; onOuvrir: () => void }) {
  const ref = useRef<HTMLButtonElement | null>(null)
  const geste = useRef<{ x: number; y: number; depart: Position; bouge: boolean } | null>(null)
  const ignorerClic = useRef(false)
  const [position, setPosition] = useState<Position | null>(() => {
    try {
      const p = JSON.parse(window.localStorage.getItem(CLE_POSITION) || 'null')
      return p && Number.isFinite(p.droite) && Number.isFinite(p.bas) ? borner(p, 60, 60) : null
    } catch {
      return null
    }
  })

  useEffect(() => {
    const recaler = () => {
      const r = ref.current?.getBoundingClientRect()
      if (r) setPosition((p) => (p ? borner(p, r.width, r.height) : p))
    }
    recaler()
    window.addEventListener('resize', recaler)
    return () => window.removeEventListener('resize', recaler)
  }, [compact])

  return (
    <button
      ref={ref}
      type="button"
      className={`ast-lanceur ${compact ? 'compact' : ''}`}
      style={position ? { right: position.droite, bottom: position.bas } : undefined}
      title="Comp’, l’assistant du compagnon (glissez pour le déplacer)"
      aria-label="Ouvrir Comp’, l’assistant du compagnon"
      onPointerDown={(e) => {
        if (e.button !== 0) return
        ignorerClic.current = false
        const r = e.currentTarget.getBoundingClientRect()
        geste.current = { x: e.clientX, y: e.clientY, bouge: false, depart: { droite: window.innerWidth - r.right, bas: window.innerHeight - r.bottom } }
        e.currentTarget.setPointerCapture(e.pointerId)
      }}
      onPointerMove={(e) => {
        const g = geste.current
        if (!g) return
        const dx = e.clientX - g.x
        const dy = e.clientY - g.y
        if (!g.bouge && Math.hypot(dx, dy) < 6) return
        g.bouge = true
        const r = e.currentTarget.getBoundingClientRect()
        setPosition(borner({ droite: g.depart.droite - dx, bas: g.depart.bas - dy }, r.width, r.height))
      }}
      onPointerUp={(e) => {
        const g = geste.current
        geste.current = null
        if (!g?.bouge) return
        ignorerClic.current = true
        const r = e.currentTarget.getBoundingClientRect()
        try {
          window.localStorage.setItem(CLE_POSITION, JSON.stringify({ droite: Math.round(window.innerWidth - r.right), bas: Math.round(window.innerHeight - r.bottom) }))
        } catch {
          /* stockage indisponible */
        }
      }}
      onPointerCancel={() => { geste.current = null }}
      onClick={() => {
        if (ignorerClic.current) {
          ignorerClic.current = false
          return
        }
        onOuvrir()
      }}
    >
      <span className="ast-lanceur-mascotte">
        <Mascotte taille={40} />
      </span>
      {!compact && (
        <span className="ast-lanceur-texte">
          <strong>Comp’</strong>
          <small>Je t’aide ?</small>
        </span>
      )}
    </button>
  )
}

// ── Composant principal ────────────────────────────────────────────────────

export default function AssistantCompagnon({ email, compact = false }: { email: string | null; compact?: boolean }) {
  const autorise = peutUtiliserAssistant(email)
  const [ouvert, setOuvert] = useState(false)
  const [grand, setGrand] = useState(false)
  const [etat, setEtat] = useState<Etat | null>(null)
  const [erreurEtat, setErreurEtat] = useState<string | null>(null)
  const [messages, setMessages] = useState<Message[]>([])
  const [saisie, setSaisie] = useState('')
  const [conversationId, setConversationId] = useState<string | null>(null)
  const [enCours, setEnCours] = useState(false)
  const [captures, setCaptures] = useState<CaptureLocale[]>([])
  const [preparation, setPreparation] = useState(false)
  const [erreurCapture, setErreurCapture] = useState<string | null>(null)
  const [captureEcran, setCaptureEcran] = useState<string | null>(null)
  const [survol, setSurvol] = useState(false)
  const fichierRef = useRef<HTMLInputElement | null>(null)
  const [vueHistorique, setVueHistorique] = useState(false)
  const [pleinEcran, setPleinEcran] = useState<Etape | null>(null)
  const [grapheEcran, setGrapheEcran] = useState<Graphique | null>(null)
  // grande fenêtre : tableau affiché dans la colonne de droite (par défaut le dernier de la conversation)
  const [selectionId, setSelectionId] = useState<string | null>(null)
  // Léger = Claude Haiku (défaut depuis le 19/12/2026, très économique) ; Rapide = Sonnet ; Approfondi = Opus
  const [mode, setModeEtat] = useState<'leger' | 'rapide' | 'approfondi'>(() => {
    try {
      const m = typeof window !== 'undefined' ? window.localStorage.getItem('assistantModeV3') : null
      return m === 'rapide' || m === 'approfondi' ? m : 'leger'
    } catch {
      return 'leger'
    }
  })
  const voix = useVoixAssistant(email)
  const [erreurVoix, setErreurVoix] = useState<string | null>(null)
  const conversationOraleRef = useRef(false)
  const [lectureAuto, setLectureAutoEtat] = useState<boolean>(() => {
    try {
      return typeof window !== 'undefined' && window.localStorage.getItem('assistantLecture') === '1'
    } catch {
      return false
    }
  })
  const basculerLecture = () => {
    const v = !lectureAuto
    setLectureAutoEtat(v)
    if (!v) {
      voix.arreterLecture()
      conversationOraleRef.current = false
    } else voix.debloquer()
    try {
      window.localStorage.setItem('assistantLecture', v ? '1' : '0')
    } catch {
      /* stockage indisponible */
    }
  }
  const setMode = (m: 'leger' | 'rapide' | 'approfondi') => {
    setModeEtat(m)
    try {
      window.localStorage.setItem('assistantModeV3', m)
    } catch {
      /* stockage indisponible */
    }
  }
  /** Ouvre l'assistant : grande fenêtre par défaut sur un écran large, sauf si l'utilisateur a choisi la petite. */
  function ouvrir() {
    let pref: string | null = null
    try {
      pref = window.localStorage.getItem('assistantGrand')
    } catch {
      /* stockage indisponible */
    }
    setGrand(window.innerWidth >= 1100 && pref !== '0')
    setOuvert(true)
  }
  function basculerGrand() {
    const g = !grand
    setGrand(g)
    try {
      window.localStorage.setItem('assistantGrand', g ? '1' : '0')
    } catch {
      /* stockage indisponible */
    }
  }
  const tableauxFinals = useMemo(() => messages.flatMap((m) => m.etapes.filter((e) => e.tableau && e.final)), [messages])
  const tableauDroite = tableauxFinals.find((e) => e.id === selectionId) ?? tableauxFinals[tableauxFinals.length - 1] ?? null
  const conversationsGroupees = useMemo(() => {
    const groupes: { titre: string; items: Etat['conversations'] }[] = []
    for (const c of etat?.conversations || []) {
      const g = groupeDate(c.updated_at)
      const dernier = groupes[groupes.length - 1]
      if (dernier && dernier.titre === g) dernier.items.push(c)
      else groupes.push({ titre: g, items: [c] })
    }
    return groupes
  }, [etat])

  const abort = useRef<AbortController | null>(null)
  const finRef = useRef<HTMLDivElement | null>(null)
  const saisieRef = useRef<HTMLTextAreaElement | null>(null)
  const suivreRef = useRef(true)
  const listeRef = useRef<HTMLDivElement | null>(null)

  const chargerEtat = useCallback(async (conversation?: string) => {
    try {
      const url = conversation ? `/api/assistant?conversation=${encodeURIComponent(conversation)}` : '/api/assistant'
      const res = await fetch(url, { headers: { Authorization: `Bearer ${await jeton()}` } })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || `Erreur ${res.status}`)
      setEtat(json)
      setErreurEtat(null)
      return json as Etat & { messages: { role: 'user' | 'assistant'; contenu: string; outils: Omit<Etape, 'id' | 'enCours'>[]; captures?: string[] }[] }
    } catch (e) {
      setErreurEtat(e instanceof Error ? e.message : String(e))
      return null
    }
  }, [])

  useEffect(() => {
    if (ouvert && !etat) void chargerEtat()
  }, [ouvert, etat, chargerEtat])

  useEffect(() => {
    if (ouvert) setTimeout(() => saisieRef.current?.focus(), 60)
  }, [ouvert, vueHistorique])

  useEffect(() => {
    if (suivreRef.current) finRef.current?.scrollIntoView({ block: 'end' })
  }, [messages])

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        if (captureEcran) setCaptureEcran(null)
        else if (grapheEcran) setGrapheEcran(null)
        else if (pleinEcran) setPleinEcran(null)
        else if (ouvert && !enCours) setOuvert(false)
        else return
        // Échap ferme Comp’ seulement, pas la fenêtre de l'écran en dessous
        e.stopImmediatePropagation()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [ouvert, enCours, pleinEcran, grapheEcran, captureEcran])

  const majDernier = (f: (m: Message) => Message) =>
    setMessages((prev) => {
      const copie = [...prev]
      copie[copie.length - 1] = f(copie[copie.length - 1])
      return copie
    })

  async function lancerMicro() {
    voix.debloquer()
    voix.arreterLecture()
    setErreurVoix(null)
    try {
      const texte = await voix.ecouter()
      if (texte) {
        conversationOraleRef.current = true
        await envoyer(texte, true)
      } else conversationOraleRef.current = false
    } catch (e) {
      conversationOraleRef.current = false
      setErreurVoix(e instanceof Error ? e.message : String(e))
    }
  }

  function couperVoix() {
    conversationOraleRef.current = false
    voix.annulerEcoute()
    voix.arreterLecture()
  }

  async function ajouterCaptures(fichiers: File[]) {
    const images = fichiers.filter((f) => f.type.startsWith('image/'))
    if (!images.length) {
      if (fichiers.length) setErreurCapture('Seules les images sont acceptées (PNG, JPEG…).')
      return
    }
    const place = CAPTURES_MAX - captures.length
    setErreurCapture(images.length > place ? `${CAPTURES_MAX} captures au maximum par question.` : null)
    if (place <= 0) return
    setPreparation(true)
    try {
      const pretes: CaptureLocale[] = []
      for (const f of images.slice(0, place)) pretes.push(await preparerCapture(f))
      setCaptures((p) => [...p, ...pretes].slice(0, CAPTURES_MAX))
      setVueHistorique(false)
      saisieRef.current?.focus()
    } catch (e) {
      setErreurCapture(e instanceof Error ? e.message : String(e))
    }
    setPreparation(false)
  }

  async function envoyer(texte?: string, oral = false) {
    if (enCours || preparation) return
    const jointes = captures
    const question = (texte ?? saisie).trim() || (jointes.length ? 'Explique-moi cette capture d’écran.' : '')
    if (!question) return
    setCaptures([])
    setErreurCapture(null)
    const lire = oral || lectureAuto
    if (lire) {
      voix.debloquer()
      voix.commencerLecture()
    } else conversationOraleRef.current = false
    let interrompu = false
    let convLocale: string | null = conversationId
    setSaisie('')
    setVueHistorique(false)
    suivreRef.current = true
    const historique = messages
      .filter((m) => !m.erreur && m.contenu.trim())
      .map((m) => ({
        role: m.role,
        contenu:
          m.role === 'assistant' && m.etapes.some((e) => e.sql)
            ? `${m.contenu}\n\n[Requêtes lancées : ${m.etapes
                .filter((e) => e.sql)
                .map((e) => `${e.titre} → ${e.sql}`)
                .join(' | ')}]`
            : m.contenu,
      }))
    setMessages((prev) => [...prev, { role: 'user', contenu: question, captures: jointes.map((c) => c.apercu), etapes: [] }, { role: 'assistant', contenu: '', etapes: [], enCours: true }])
    setEnCours(true)
    const ctrl = new AbortController()
    abort.current = ctrl
    const debut = Date.now()
    try {
      const res = await fetch('/api/assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await jeton()}` },
        body: JSON.stringify({ question, historique, conversation_id: conversationId, mode, oral: lire, captures: jointes.map((c) => c.data) }),
        signal: ctrl.signal,
      })
      if (!res.ok || !res.body) {
        const j = await res.json().catch(() => ({}))
        throw new Error(j.error || `Erreur ${res.status}`)
      }
      const lecteur = res.body.getReader()
      const decodeur = new TextDecoder()
      let tampon = ''
      for (;;) {
        const { value, done } = await lecteur.read()
        if (done) break
        tampon += decodeur.decode(value, { stream: true })
        let idx: number
        while ((idx = tampon.indexOf('\n')) >= 0) {
          const ligne = tampon.slice(0, idx).trim()
          tampon = tampon.slice(idx + 1)
          if (!ligne) continue
          let evt: Record<string, unknown>
          try {
            evt = JSON.parse(ligne)
          } catch {
            continue
          }
          switch (evt.t) {
            case 'conv':
              if (evt.id) {
                convLocale = String(evt.id)
                setConversationId(convLocale)
              }
              break
            case 'tour':
              // nouveau tour : un texte provisoire écrit avant des recherches est effacé
              majDernier((m) => (m.contenu ? { ...m, contenu: '' } : m))
              if (lire) voix.commencerLecture()
              break
            case 'texte':
              majDernier((m) => ({ ...m, contenu: m.contenu + String(evt.d || '') }))
              if (lire) voix.ajouterTexte(String(evt.d || ''))
              break
            case 'sources':
              // liens des pages internet utilisées : affichés, pas lus à voix haute
              majDernier((m) => ({ ...m, contenu: m.contenu + String(evt.d || '') }))
              break
            case 'outil_debut':
              majDernier((m) => ({
                ...m,
                etapes: [...m.etapes, { id: String(evt.id), nom: String(evt.nom), titre: String(evt.titre), sql: evt.sql ? String(evt.sql) : undefined, enCours: true }],
              }))
              break
            case 'outil_fin':
              majDernier((m) => ({
                ...m,
                etapes: m.etapes.map((e) =>
                  e.id === evt.id ? { ...e, enCours: false, resume: String(evt.resume || ''), erreur: Boolean(evt.erreur), final: Boolean(evt.final), tableau: evt.tableau as Tableau | undefined, graphique: evt.graphique as Graphique | undefined } : e
                ),
              }))
              break
            case 'fin':
              majDernier((m) => ({
                ...m,
                enCours: false,
                duree_ms: Number(evt.duree_ms) || Date.now() - debut,
                modele: evt.modele ? String(evt.modele) : undefined,
                cout_usd: evt.cout_usd !== undefined ? Number(evt.cout_usd) : undefined,
              }))
              break
            case 'erreur':
              majDernier((m) => ({ ...m, enCours: false, erreur: String(evt.message || 'Erreur') }))
              interrompu = true
              break
          }
        }
      }
      majDernier((m) => ({ ...m, enCours: false, etapes: m.etapes.map((e) => ({ ...e, enCours: false })) }))
    } catch (e) {
      const arrete = e instanceof DOMException && e.name === 'AbortError'
      interrompu = true
      // 21/12/2026 : coupure réseau pendant le flux (« network error ») — la réponse continue côté serveur
      // et y est enregistrée : on la récupère dans l'historique au lieu d'afficher l'erreur.
      const recuperee = !arrete && convLocale ? await recupererReponse(convLocale) : null
      if (recuperee !== null) {
        majDernier((m) => ({ ...m, enCours: false, etapes: m.etapes.map((x) => ({ ...x, enCours: false })), contenu: recuperee, erreur: undefined }))
        return
      }
      majDernier((m) => ({
        ...m,
        enCours: false,
        etapes: m.etapes.map((x) => ({ ...x, enCours: false })),
        erreur: arrete ? undefined : e instanceof Error ? e.message : String(e),
        contenu: arrete ? m.contenu + (m.contenu ? '\n\n' : '') + '_(arrêté)_' : m.contenu,
      }))
    } finally {
      setEnCours(false)
      abort.current = null
      setSelectionId(null)
      // nouvelle conversation : on rafraîchit la liste de gauche
      if (!conversationId) void chargerEtat()
    }
    if (lire) {
      if (interrompu) {
        voix.arreterLecture()
        conversationOraleRef.current = false
        return
      }
      await voix.terminerLecture()
      // conversation orale : le micro se rouvre après la réponse (il se coupe seul si personne ne parle)
      if (oral && conversationOraleRef.current) void lancerMicro()
    }
  }

  /** Relit la dernière réponse enregistrée d'une conversation (jusqu'à ~90 s si elle est encore en cours). */
  async function recupererReponse(id: string): Promise<string | null> {
    majDernier((m) => ({ ...m, enCours: true }))
    for (let i = 0; i < 30; i++) {
      try {
        const res = await fetch(`/api/assistant?conversation=${encodeURIComponent(id)}`, { headers: { Authorization: `Bearer ${await jeton()}` } })
        const j = await res.json()
        const liste = (j.messages || []) as { role: string; contenu: string }[]
        const dernier = liste[liste.length - 1]
        if (dernier?.role === 'assistant') return dernier.contenu.replace(/\n\n\[Erreur : [^\]]*\]$/, '')
      } catch {
        /* nouvel essai */
      }
      await new Promise((r) => setTimeout(r, 3000))
    }
    return null
  }

  function nouvelleConversation() {
    if (enCours) abort.current?.abort()
    setCaptures([])
    setErreurCapture(null)
    setMessages([])
    setConversationId(null)
    setSelectionId(null)
    setVueHistorique(false)
    void chargerEtat()
  }

  async function ouvrirConversation(id: string) {
    const r = await chargerEtat(id)
    if (!r) return
    setConversationId(id)
    setSelectionId(null)
    setMessages(
      (r.messages || []).map((m, i) => ({
        role: m.role,
        contenu: m.contenu,
        captures: m.captures,
        etapes: (m.outils || []).map((o, j) => ({ ...o, id: `h${i}-${j}`, enCours: false })),
      }))
    )
    setVueHistorique(false)
  }

  if (!autorise) return null

  // Rendu directement dans <body> : aucun écran ne peut passer devant.
  return createPortal(
    <div className="ast-racine">
      <style>{CSS}</style>

      {!ouvert && <Lanceur compact={compact} onOuvrir={ouvrir} />}

      {ouvert && grand && <div className="ast-fond" onClick={() => !enCours && setOuvert(false)} />}

      {ouvert && (
        <div className={`ast-panneau ${grand ? 'grand' : ''}`} role="dialog" aria-label="Assistant du compagnon"
          onPaste={(e) => {
            const images = Array.from(e.clipboardData.files).filter((f) => f.type.startsWith('image/'))
            if (!images.length) return
            e.preventDefault()
            void ajouterCaptures(images)
          }}
          onDragOver={(e) => {
            if (!Array.from(e.dataTransfer.types).includes('Files')) return
            e.preventDefault()
            setSurvol(true)
          }}
          onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setSurvol(false) }}
          onDrop={(e) => {
            e.preventDefault()
            setSurvol(false)
            void ajouterCaptures(Array.from(e.dataTransfer.files))
          }}
        >
          {survol && <div className="ast-depot">Déposez votre capture ici</div>}
          <div className="ast-tete">
            <div className="ast-tete-gauche">
              <span className="ast-avatar">
                <Mascotte taille={grand ? 40 : 34} pense={enCours} />
              </span>
              <div>
                <div className="ast-titre">Comp’ · l’assistant du compagnon</div>
                <div className="ast-sous-titre">
                  {etat
                    ? `${etat.fiches} fiches mémoire · données Supabase en lecture`
                    : erreurEtat
                      ? erreurEtat
                      : 'Connexion…'}
                </div>
              </div>
            </div>
            <div className="ast-tete-actions">
              <button onClick={basculerLecture} title={lectureAuto ? 'Lecture vocale des réponses : activée' : 'Lecture vocale des réponses : désactivée'} className={lectureAuto ? 'actif' : ''}>
                {lectureAuto ? '🔊' : '🔇'}
              </button>
              <button className="ast-masque-large" onClick={nouvelleConversation} title="Nouvelle conversation">＋</button>
              <button className={`ast-masque-large ${vueHistorique ? 'actif' : ''}`} onClick={() => setVueHistorique((v) => !v)} title="Historique">☰</button>
              <button onClick={basculerGrand} title={grand ? 'Réduire' : 'Agrandir'}>{grand ? '⤡' : '⤢'}</button>
              <button onClick={() => { couperVoix(); setOuvert(false) }} title="Fermer (Échap)">✕</button>
            </div>
          </div>

          {etat && !etat.configure && (
            <div className="ast-alerte">
              La clé de l’API Claude n’est pas encore configurée sur Vercel (variable <code>ANTHROPIC_API_KEY</code>). L’écran et la mémoire sont prêts ; les réponses fonctionneront dès qu’elle sera ajoutée.
            </div>
          )}

          <div className="ast-corps">
            {grand && (
              <aside className="ast-cote">
                <button className="ast-nouvelle" onClick={nouvelleConversation}>＋ Nouvelle conversation</button>
                <div className="ast-cote-liste">
                  {conversationsGroupees.length === 0 && <div className="ast-vide">Aucune conversation pour l’instant.</div>}
                  {conversationsGroupees.map((g) => (
                    <div key={g.titre} className="ast-cote-groupe">
                      <div className="ast-cote-titre">{g.titre}</div>
                      {g.items.map((c) => (
                        <button
                          key={c.id}
                          className={`ast-cote-item ${c.id === conversationId ? 'actif' : ''}`}
                          onClick={() => void ouvrirConversation(c.id)}
                          title={new Date(c.updated_at).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}
                        >
                          {c.titre || 'Sans titre'}
                        </button>
                      ))}
                    </div>
                  ))}
                </div>
              </aside>
            )}

            <div className="ast-centre">
            {vueHistorique ? (
              <div className="ast-liste">
                <div className="ast-histo-titre">Conversations récentes</div>
                {(etat?.conversations || []).length === 0 && <div className="ast-vide">Aucune conversation pour l’instant.</div>}
                {(etat?.conversations || []).map((c) => (
                  <button key={c.id} className={`ast-histo ${c.id === conversationId ? 'actif' : ''}`} onClick={() => void ouvrirConversation(c.id)}>
                    <span>{c.titre || 'Sans titre'}</span>
                    <small>{new Date(c.updated_at).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}</small>
                  </button>
                ))}
              </div>
            ) : (
              <div
                className="ast-liste"
                ref={listeRef}
                onScroll={(e) => {
                  const el = e.currentTarget
                  suivreRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80
                }}
              >
                {messages.length === 0 && (
                  <div className="ast-accueil">
                    <div className="ast-accueil-titre">Bonjour, que voulez-vous savoir ?</div>
                    <div className="ast-accueil-texte">
                      Je lis les données du compagnon (SAGE, BLG, stocks, commandes, CA…) et la mémoire des règles CEGECLIM, et je cherche sur internet les données du marché. Je vous montre les requêtes que je lance et vous pouvez exporter chaque résultat en Excel.
                    </div>
                    <div className="ast-suggestions">
                      {SUGGESTIONS.map((s) => (
                        <button key={s} onClick={() => void envoyer(s)} disabled={enCours}>
                          {s}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {messages.map((m, i) =>
                  m.role === 'user' ? (
                    <div key={i} className="ast-msg-user">
                      {!!m.captures?.length && (
                        <div className="ast-msg-captures">
                          {m.captures.map((c, j) => (
                            <button key={j} type="button" onClick={() => setCaptureEcran(c)} title="Agrandir la capture">
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img src={c} alt={`Capture ${j + 1}`} />
                            </button>
                          ))}
                        </div>
                      )}
                      {m.contenu}
                    </div>
                  ) : (
                    <div key={i} className="ast-msg-assistant">
                      {/* 20/12/2026 (Arnaud) : ni réflexions ni requêtes d'exploration à l'écran ; seulement la réponse et les tableaux des requêtes finales */}
                      {m.etapes
                        .filter((e) => e.tableau && e.final)
                        .map((e) =>
                          grand ? (
                            <button
                              key={`c-${e.id}`}
                              className={`ast-puce ${tableauDroite?.id === e.id ? 'actif' : ''}`}
                              onClick={() => setSelectionId(e.id)}
                              title="Afficher ce tableau dans la colonne de droite"
                            >
                              <span>▦</span> {e.titre} · {e.tableau!.nb_lignes.toLocaleString('fr-FR')} ligne{e.tableau!.nb_lignes > 1 ? 's' : ''}
                            </button>
                          ) : (
                            <CarteResultat key={`c-${e.id}`} etape={e} onAgrandir={() => setPleinEcran(e)} />
                          )
                        )}
                      {m.etapes
                        .filter((e) => e.graphique)
                        .map((e) => (
                          <GraphiqueAssistant key={`g-${e.id}`} g={e.graphique!} hauteur={grand ? 360 : 260} onAgrandir={() => setGrapheEcran(e.graphique!)} />
                        ))}
                      {m.contenu ? (
                        <Markdown texte={m.contenu} />
                      ) : m.enCours ? (
                        <div className="ast-attente">
                          <div className="ast-points"><span /><span /><span /></div>
                          <span>{m.etapes.some((e) => e.enCours && e.nom.startsWith('web_')) ? 'Je cherche sur internet…' : m.etapes.length ? 'Je consulte les données…' : 'Je réfléchis…'}</span>
                        </div>
                      ) : null}
                      {m.erreur && <div className="ast-erreur">⚠ {m.erreur}</div>}
                      {!m.enCours && m.duree_ms ? (
                        <div className="ast-pied-msg">
                          {(m.duree_ms / 1000).toFixed(1)} s{m.modele ? ` · ${m.modele.replace('claude-', '').replace(/-\d.*$/, '')}` : ''}
                          {m.cout_usd !== undefined ? ` · ${m.cout_usd < 0.01 ? '< 0,01' : m.cout_usd.toLocaleString('fr-FR', { maximumFractionDigits: 2 })} $` : ''}
                        </div>
                      ) : null}
                    </div>
                  )
                )}
                <div ref={finRef} />
              </div>
            )}

            <div className="ast-mode">
              <span>Mode</span>
              <button className={mode === 'leger' ? 'actif' : ''} onClick={() => setMode('leger')} disabled={enCours} title="Claude Haiku : questions simples, réponses courtes, coût minime">
                ● Léger
              </button>
              <button className={mode === 'rapide' ? 'actif' : ''} onClick={() => setMode('rapide')} disabled={enCours} title="Claude Sonnet : questions courantes qui croisent plusieurs données">
                ⚡ Rapide
              </button>
              <button className={mode === 'approfondi' ? 'actif' : ''} onClick={() => setMode('approfondi')} disabled={enCours} title="Claude Opus : analyses plus poussées, un peu plus lent">
                ◆ Approfondi
              </button>
            </div>
            {(voix.enEcoute || voix.enTranscription || voix.enLecture || erreurVoix) && (
              <div className={`ast-voix-etat ${erreurVoix ? 'err' : ''}`}>
                {erreurVoix ? (
                  <span>⚠ {erreurVoix}</span>
                ) : voix.enEcoute ? (
                  <>
                    <span className="ast-onde" style={{ transform: `scaleX(${0.15 + voix.niveau * 0.85})` }} />
                    <span>Je vous écoute… (je m’arrête quand vous vous taisez)</span>
                    <button onClick={() => voix.finirEcoute()}>Envoyer</button>
                    <button onClick={couperVoix}>Annuler</button>
                  </>
                ) : voix.enTranscription ? (
                  <span>Transcription…</span>
                ) : (
                  <>
                    <span>🔊 Lecture de la réponse</span>
                    <button onClick={couperVoix}>Couper la voix</button>
                  </>
                )}
              </div>
            )}
            {(captures.length > 0 || preparation || erreurCapture) && (
              <div className="ast-captures">
                {captures.map((c, j) => (
                  <span key={c.id}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={c.apercu} alt={`Capture ${j + 1}`} onClick={() => setCaptureEcran(c.apercu)} />
                    <button type="button" onClick={() => setCaptures((p) => p.filter((x) => x.id !== c.id))} aria-label={`Retirer la capture ${j + 1}`} title="Retirer">✕</button>
                  </span>
                ))}
                {preparation && <small>Préparation…</small>}
                {erreurCapture && <small className="err">{erreurCapture}</small>}
              </div>
            )}
            <div className="ast-saisie">
              <input
                ref={fichierRef}
                type="file"
                accept="image/*"
                multiple
                hidden
                onChange={(e) => {
                  void ajouterCaptures(Array.from(e.target.files || []))
                  e.target.value = ''
                }}
              />
              <button type="button" className="ast-micro" onClick={() => fichierRef.current?.click()} disabled={enCours || captures.length >= CAPTURES_MAX} title="Joindre une capture d’écran (ou la coller avec Ctrl+V / Cmd+V)" aria-label="Joindre une capture d’écran">
                🖼
              </button>
              <button
                className={`ast-micro ${voix.enEcoute ? 'actif' : ''}`}
                onClick={() => (voix.enEcoute ? voix.finirEcoute() : void lancerMicro())}
                disabled={enCours || voix.enTranscription}
                title={voix.enEcoute ? 'Terminer et envoyer' : 'Poser la question à voix haute'}
              >
                🎙
              </button>
              <textarea
                ref={saisieRef}
                value={saisie}
                rows={1}
                placeholder={captures.length ? 'Que voulez-vous savoir sur cette capture ?' : 'Posez votre question ou collez une capture d’écran…'}
                onChange={(e) => {
                  setSaisie(e.target.value)
                  e.target.style.height = 'auto'
                  e.target.style.height = Math.min(e.target.scrollHeight, 160) + 'px'
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault()
                    void envoyer()
                  }
                }}
              />
              {enCours ? (
                <button className="ast-envoyer stop" onClick={() => abort.current?.abort()} title="Arrêter">■</button>
              ) : (
                <button className="ast-envoyer" onClick={() => void envoyer()} disabled={preparation || (!saisie.trim() && !captures.length)} title="Envoyer">➤</button>
              )}
            </div>
          </div>

            {grand && (
              <aside className="ast-droite">
                {tableauDroite?.tableau ? (
                  <>
                    <div className="ast-droite-tete">
                      <span className="ast-carte-titre">{tableauDroite.titre}</span>
                      <span className="ast-carte-meta">
                        {tableauDroite.tableau.nb_lignes.toLocaleString('fr-FR')} ligne{tableauDroite.tableau.nb_lignes > 1 ? 's' : ''}
                        {tableauDroite.tableau.tronque ? '+' : ''}
                      </span>
                    </div>
                    {tableauxFinals.length > 1 && (
                      <div className="ast-droite-onglets">
                        {tableauxFinals.slice(-8).map((e) => (
                          <button key={e.id} className={e.id === tableauDroite.id ? 'actif' : ''} onClick={() => setSelectionId(e.id)} title={e.titre}>
                            {e.titre}
                          </button>
                        ))}
                      </div>
                    )}
                    <div className="ast-carte-actions">
                      <button onClick={() => void exporterExcel(tableauDroite.titre, tableauDroite.tableau!)}>⬇ Excel</button>
                      <button onClick={() => copierTableau(tableauDroite.tableau!)}>⧉ Copier</button>
                      <button onClick={() => setPleinEcran(tableauDroite)}>⤢ Plein écran</button>
                    </div>
                    {tableauDroite.tableau.nb_lignes > 0 ? (
                      <TableauResultat key={tableauDroite.id} t={tableauDroite.tableau} triable />
                    ) : (
                      <div className="ast-vide">Aucune ligne.</div>
                    )}
                  </>
                ) : (
                  <div className="ast-droite-vide">
                    <Mascotte taille={56} />
                    <div>Les tableaux de mes réponses s’afficheront ici, en grand, avec l’export Excel.</div>
                  </div>
                )}
              </aside>
            )}
          </div>
        </div>
      )}

      {captureEcran && (
        <div className="ast-modal-fond" onClick={() => setCaptureEcran(null)} title="Cliquer pour fermer">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="ast-capture-ecran" src={captureEcran} alt="Capture agrandie" />
        </div>
      )}

      {grapheEcran && (
        <div className="ast-modal-fond" onClick={() => setGrapheEcran(null)}>
          <div className="ast-modal" onClick={(e) => e.stopPropagation()}>
            <div className="ast-modal-tete">
              <div className="ast-titre">{grapheEcran.titre}</div>
              <div className="ast-tete-actions">
                <button onClick={() => setGrapheEcran(null)}>✕</button>
              </div>
            </div>
            <GraphiqueAssistant g={grapheEcran} hauteur={Math.max(360, Math.round((typeof window !== 'undefined' ? window.innerHeight : 800) * 0.68))} />
          </div>
        </div>
      )}

      {pleinEcran?.tableau && (
        <div className="ast-modal-fond" onClick={() => setPleinEcran(null)}>
          <div className="ast-modal" onClick={(e) => e.stopPropagation()}>
            <div className="ast-modal-tete">
              <div>
                <div className="ast-titre">{pleinEcran.titre}</div>
                <div className="ast-sous-titre">
                  {pleinEcran.tableau.nb_lignes.toLocaleString('fr-FR')} lignes{pleinEcran.tableau.tronque ? ' (plafonnées)' : ''} · {pleinEcran.tableau.duree_ms} ms · clic sur une colonne pour trier
                </div>
              </div>
              <div className="ast-tete-actions">
                <button onClick={() => void exporterExcel(pleinEcran.titre, pleinEcran.tableau!)}>⬇ Excel</button>
                <button onClick={() => copierTableau(pleinEcran.tableau!)}>⧉ Copier</button>
                <button onClick={() => setPleinEcran(null)}>✕</button>
              </div>
            </div>
            <TableauResultat t={pleinEcran.tableau} triable />
            {pleinEcran.sql && (
              <details className="ast-modal-sql">
                <summary>Requête SQL</summary>
                <pre className="ast-sql">{pleinEcran.sql}</pre>
              </details>
            )}
          </div>
        </div>
      )}
    </div>,
    document.body
  )
}

const CSS = `
.ast-lanceur{position:fixed;right:24px;bottom:24px;z-index:30000;touch-action:none;user-select:none;-webkit-user-select:none;display:flex;align-items:center;gap:10px;padding:7px 18px 7px 9px;border-radius:999px;border:1px solid rgba(166,161,129,.55);background:linear-gradient(135deg,#7A5EA8,#3B2E5C);color:#F5F3EC;cursor:pointer;box-shadow:0 12px 32px rgba(11,18,32,.45);font-family:'Space Grotesk',system-ui,sans-serif;transition:transform .15s ease, box-shadow .15s ease}
.ast-lanceur.compact{padding:5px}
@media print{.ast-racine{display:none}}
.ast-lanceur:hover{transform:translateY(-2px);box-shadow:0 16px 40px rgba(11,18,32,.55)}
.ast-lanceur-mascotte{width:44px;height:44px;border-radius:50%;display:grid;place-items:center;background:rgba(245,243,236,.14);animation:astFlotte 3.2s ease-in-out infinite}
.ast-lanceur:hover .ast-lanceur-mascotte{animation:astCoucou .6s ease-in-out 2}
@keyframes astFlotte{0%,100%{transform:translateY(0)}50%{transform:translateY(-3px)}}
@keyframes astCoucou{0%,100%{transform:rotate(0)}30%{transform:rotate(-12deg)}70%{transform:rotate(10deg)}}
.ast-mascotte{display:block;overflow:visible}
.ast-m-yeux{transform-box:fill-box;transform-origin:center;animation:astCligne 4.8s infinite}
@keyframes astCligne{0%,91%,97%,100%{transform:scaleY(1)}94%{transform:scaleY(.12)}}
.ast-mascotte.pense .ast-m-antenne{animation:astAntenne .7s ease-in-out infinite alternate}
@keyframes astAntenne{from{fill:#F2B84B}to{fill:#7FE0C4}}
@media (prefers-reduced-motion:reduce){.ast-lanceur-mascotte,.ast-m-yeux,.ast-mascotte.pense .ast-m-antenne{animation:none}}
.ast-lanceur-texte{display:flex;flex-direction:column;line-height:1.1;text-align:left}
.ast-lanceur-texte strong{font-size:15px;font-weight:600}
.ast-lanceur-texte small{font-size:11.5px;opacity:.8}
@keyframes astPulse{0%,100%{box-shadow:0 0 0 0 rgba(245,243,236,.35)}50%{box-shadow:0 0 0 7px rgba(245,243,236,0)}}
.ast-panneau{position:fixed;right:20px;bottom:20px;z-index:30020;width:min(520px,calc(100vw - 40px));height:min(780px,calc(100vh - 100px));display:flex;flex-direction:column;background:#0F1626;color:#F5F3EC;border:1px solid rgba(166,161,129,.35);border-radius:18px;box-shadow:0 24px 64px rgba(0,0,0,.5);font-family:'IBM Plex Sans',system-ui,sans-serif;overflow:hidden}
.ast-panneau.grand{width:min(1480px,calc(100vw - 48px));height:calc(100vh - 48px);right:24px;bottom:24px;border-radius:22px}
.ast-fond{position:fixed;inset:0;z-index:30010;background:rgba(5,8,15,.55)}
.ast-corps{flex:1;min-height:0;display:flex}
.ast-centre{flex:1;min-width:0;min-height:0;display:flex;flex-direction:column}
.ast-panneau.grand .ast-corps{display:grid;grid-template-columns:250px minmax(0,1fr) minmax(380px,40%);grid-template-rows:minmax(0,1fr)}
.ast-panneau.grand .ast-liste{padding:20px 26px;gap:16px}
.ast-panneau.grand .ast-msg-assistant,.ast-panneau.grand .ast-msg-user{font-size:14px}
.ast-cote{border-right:1px solid rgba(166,161,129,.18);padding:14px;display:flex;flex-direction:column;gap:10px;min-height:0}
.ast-nouvelle{height:40px;border-radius:10px;border:none;background:#7A5EA8;color:#fff;font-weight:600;font-size:13px;cursor:pointer;flex:none}
.ast-nouvelle:hover{background:#8B70BA}
.ast-cote-liste{flex:1;min-height:0;overflow-y:auto;overscroll-behavior:contain;display:flex;flex-direction:column;gap:12px}
.ast-cote-groupe{display:flex;flex-direction:column;gap:2px}
.ast-cote-titre{font-size:10.5px;letter-spacing:.1em;text-transform:uppercase;color:#A6A181;margin:2px 0 4px}
.ast-cote-item{text-align:left;padding:8px 10px;border-radius:9px;border:none;background:transparent;color:#D9D4BC;font-size:13px;cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ast-cote-item:hover{background:rgba(245,243,236,.06)}
.ast-cote-item.actif{background:rgba(122,94,168,.28);color:#F5F3EC}
.ast-droite{border-left:1px solid rgba(166,161,129,.18);background:#0C1220;padding:14px;display:flex;flex-direction:column;gap:10px;min-height:0;min-width:0}
.ast-droite-tete{display:flex;justify-content:space-between;align-items:baseline;gap:10px}
.ast-droite .ast-carte-titre{font-size:14px}
.ast-droite .ast-carte-actions{padding:0;border:none}
.ast-droite .ast-table-wrap{flex:1;min-height:0;border:1px solid rgba(166,161,129,.22);border-radius:10px}
.ast-droite-onglets{display:flex;gap:6px;flex-wrap:wrap}
.ast-droite-onglets button{max-width:200px;padding:4px 10px;border-radius:999px;border:1px solid rgba(245,243,236,.16);background:transparent;color:rgba(245,243,236,.75);font-size:11.5px;cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ast-droite-onglets button.actif{background:rgba(122,94,168,.35);border-color:#7A5EA8;color:#fff}
.ast-droite-vide{margin:auto;max-width:260px;display:flex;flex-direction:column;align-items:center;gap:12px;text-align:center;font-size:13px;line-height:1.5;color:rgba(245,243,236,.55)}
.ast-puce{align-self:flex-start;display:inline-flex;align-items:center;gap:7px;padding:6px 12px;border-radius:999px;border:1px solid rgba(166,161,129,.35);background:rgba(245,243,236,.04);color:#F5F3EC;font-size:12.5px;cursor:pointer}
.ast-puce span{color:#7FE0C4}
.ast-puce:hover,.ast-puce.actif{background:rgba(122,94,168,.3);border-color:#7A5EA8}
@media (min-width:1181px){.ast-panneau.grand .ast-masque-large{display:none}}
@media (max-width:1180px){.ast-panneau.grand .ast-corps{grid-template-columns:minmax(0,1fr) minmax(340px,42%)}.ast-panneau.grand .ast-cote{display:none}}
.ast-tete{display:flex;justify-content:space-between;align-items:center;gap:8px;padding:12px 14px;background:linear-gradient(135deg,rgba(122,94,168,.35),rgba(11,18,32,.2));border-bottom:1px solid rgba(166,161,129,.2)}
.ast-tete-gauche{display:flex;gap:10px;align-items:center;min-width:0}
.ast-avatar{flex:none;display:grid;place-items:center}
.ast-titre{font-family:'Space Grotesk',system-ui,sans-serif;font-weight:600;font-size:15px}
.ast-sous-titre{font-size:11.5px;color:rgba(245,243,236,.62);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ast-tete-actions{display:flex;gap:4px;flex:none}
.ast-tete-actions button{min-width:32px;height:32px;padding:0 9px;border-radius:8px;border:1px solid rgba(245,243,236,.14);background:rgba(245,243,236,.06);color:#F5F3EC;cursor:pointer;font-size:13.5px}
.ast-tete-actions button:hover,.ast-tete-actions button.actif{background:rgba(245,243,236,.16)}
.ast-alerte{margin:10px 14px 0;padding:9px 12px;border-radius:10px;background:rgba(193,104,60,.18);border:1px solid rgba(193,104,60,.45);font-size:12.5px;line-height:1.45}
.ast-alerte code{font-family:'IBM Plex Mono',monospace;font-size:11.5px}
.ast-liste{flex:1;min-height:0;overflow-y:auto;overscroll-behavior:contain;padding:14px;display:flex;flex-direction:column;gap:12px}
.ast-accueil{margin:auto 0;display:flex;flex-direction:column;gap:10px}
.ast-accueil-titre{font-family:'Space Grotesk',system-ui,sans-serif;font-size:20px;font-weight:600}
.ast-accueil-texte{font-size:13px;line-height:1.5;color:rgba(245,243,236,.72)}
.ast-suggestions{display:grid;grid-template-columns:1fr;gap:7px;margin-top:6px}
.ast-panneau.grand .ast-suggestions{grid-template-columns:1fr 1fr}
.ast-suggestions button{text-align:left;padding:10px 12px;border-radius:11px;border:1px solid rgba(166,161,129,.3);background:rgba(245,243,236,.04);color:#F5F3EC;font-size:13px;line-height:1.35;cursor:pointer}
.ast-suggestions button:hover{background:rgba(122,94,168,.22);border-color:rgba(122,94,168,.7)}
.ast-msg-user{align-self:flex-end;max-width:85%;padding:9px 13px;border-radius:14px 14px 4px 14px;background:#7A5EA8;font-size:13.5px;line-height:1.45;white-space:pre-wrap}
.ast-msg-assistant{align-self:stretch;display:flex;flex-direction:column;gap:9px;font-size:13.5px;line-height:1.55}
.ast-etapes{border:1px solid rgba(166,161,129,.22);border-radius:11px;background:rgba(245,243,236,.03);overflow:hidden}
.ast-etapes-tete{width:100%;text-align:left;padding:7px 11px;background:none;border:none;color:rgba(245,243,236,.7);font-size:12px;cursor:pointer;font-family:'IBM Plex Sans',system-ui,sans-serif}
.ast-etape{border-top:1px solid rgba(166,161,129,.12)}
.ast-etape-tete{width:100%;display:flex;align-items:center;gap:8px;padding:6px 11px;background:none;border:none;color:#F5F3EC;font-size:12.5px;text-align:left;cursor:pointer}
.ast-etape-tete:disabled{cursor:default}
.ast-etape-icone{width:18px;flex:none;text-align:center;color:#A6A181;font-family:'IBM Plex Mono',monospace}
.ast-etape-icone.tourne{animation:astTourne 1s linear infinite;display:inline-block}
@keyframes astTourne{to{transform:rotate(360deg)}}
.ast-etape-titre{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ast-etape-resume{flex:none;color:rgba(245,243,236,.55);font-size:11.5px;max-width:45%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ast-etape.err .ast-etape-resume{color:#E39A74}
.ast-etape-chevron{flex:none;font-size:11px;color:#A6A181;font-family:'IBM Plex Mono',monospace}
.ast-sql{margin:0;padding:9px 12px;background:#0A0F1A;color:#CFE3C1;font-family:'IBM Plex Mono',monospace;font-size:11.5px;line-height:1.5;white-space:pre-wrap;word-break:break-word;max-height:260px;overflow:auto}
.ast-graphique{border:1px solid rgba(166,161,129,.3);border-radius:12px;background:rgba(245,243,236,.03);padding:10px 10px 8px;margin:4px 0 10px;min-width:0}
.ast-graphique-tete{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:6px}
.ast-graphique-titre{font-size:13.5px;font-weight:600;color:#F5F3EC}
.ast-graphique .ast-carte-actions{padding:0;border:none}
.ast-graphique-axes{font-size:11px;color:#A6A181;margin:0 0 4px 4px}
.ast-graphique-legende{display:flex;gap:14px;justify-content:center;font-size:11.5px;color:#A6A181;margin-top:4px}
.ast-graphique-legende i{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:5px;vertical-align:-1px}
.ast-graphique .recharts-wrapper:focus,.ast-graphique svg:focus{outline:none}
.ast-carte{border:1px solid rgba(166,161,129,.3);border-radius:12px;background:rgba(245,243,236,.04);overflow:hidden}
.ast-carte-tete{display:flex;justify-content:space-between;gap:8px;padding:8px 11px;border-bottom:1px solid rgba(166,161,129,.18)}
.ast-carte-titre{font-weight:600;font-size:12.5px}
.ast-carte-meta{font-size:11.5px;color:rgba(245,243,236,.55);white-space:nowrap}
.ast-carte-actions{display:flex;gap:6px;padding:7px 10px;border-top:1px solid rgba(166,161,129,.18)}
.ast-carte-actions button{padding:5px 10px;border-radius:7px;border:1px solid rgba(245,243,236,.16);background:rgba(245,243,236,.06);color:#F5F3EC;font-size:12px;cursor:pointer}
.ast-carte-actions button:hover{background:rgba(122,94,168,.3)}
.ast-table-wrap{overflow:auto;max-height:100%}
.ast-carte .ast-table-wrap{max-height:230px}
.ast-table{border-collapse:collapse;width:100%;font-size:12px;font-variant-numeric:tabular-nums}
.ast-table th{position:sticky;top:0;background:#1A2236;color:rgba(245,243,236,.8);font-weight:600;padding:6px 9px;border-bottom:1px solid rgba(166,161,129,.3);white-space:nowrap;user-select:none}
.ast-table td{padding:5px 9px;border-bottom:1px solid rgba(245,243,236,.06);white-space:nowrap;max-width:320px;overflow:hidden;text-overflow:ellipsis}
.ast-table tbody tr:hover td{background:rgba(122,94,168,.12)}
.ast-vide{padding:10px 12px;font-size:12.5px;color:rgba(245,243,236,.55)}
.ast-erreur{padding:8px 11px;border-radius:9px;background:rgba(193,104,60,.18);border:1px solid rgba(193,104,60,.45);font-size:12.5px}
.ast-pied-msg{font-size:11px;color:rgba(245,243,236,.4)}
.ast-attente{display:flex;align-items:center;gap:10px;font-size:12.5px;color:rgba(245,243,236,.6)}
.ast-points{display:flex;gap:5px;padding:4px 0}
.ast-points span{width:7px;height:7px;border-radius:50%;background:#A6A181;animation:astPoint 1.2s infinite ease-in-out}
.ast-points span:nth-child(2){animation-delay:.15s}.ast-points span:nth-child(3){animation-delay:.3s}
@keyframes astPoint{0%,80%,100%{opacity:.25;transform:scale(.8)}40%{opacity:1;transform:scale(1)}}
.ast-mode{border-top:1px solid rgba(166,161,129,.2);background:rgba(11,18,32,.5);display:flex;align-items:center;gap:6px;padding:8px 12px 0;font-size:11.5px;color:rgba(245,243,236,.55)}
.ast-mode button{padding:4px 10px;border-radius:999px;border:1px solid rgba(245,243,236,.16);background:transparent;color:rgba(245,243,236,.75);font-size:11.5px;cursor:pointer}
.ast-mode button.actif{background:#7A5EA8;border-color:#7A5EA8;color:#fff}
.ast-mode button:disabled{opacity:.6;cursor:default}
.ast-captures{display:flex;flex-wrap:wrap;align-items:center;gap:10px;padding:10px 14px 2px;background:rgba(11,18,32,.5)}
.ast-captures span{position:relative;display:block}
.ast-captures img{display:block;height:64px;max-width:130px;object-fit:cover;border-radius:8px;border:1px solid rgba(166,161,129,.45);cursor:zoom-in}
.ast-captures button{position:absolute;top:-7px;right:-7px;width:22px;height:22px;border-radius:50%;border:none;background:#B0442E;color:#fff;font-size:12px;line-height:1;cursor:pointer}
.ast-captures small{font-size:12.5px}.ast-captures .err{color:#F0A58F}
.ast-msg-captures{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:7px}
.ast-msg-captures button{padding:0;border:none;background:none;cursor:zoom-in}
.ast-msg-captures img{display:block;max-width:220px;max-height:140px;border-radius:9px}
.ast-capture-ecran{max-width:94vw;max-height:92vh;border-radius:10px;object-fit:contain;cursor:zoom-out}
.ast-depot{position:absolute;inset:8px;z-index:5;display:grid;place-items:center;border:2px dashed #7FE0C4;border-radius:14px;background:rgba(11,18,32,.88);font-size:17px;pointer-events:none}
.ast-saisie{display:flex;gap:8px;align-items:flex-end;padding:8px 12px 10px;background:rgba(11,18,32,.5)}
.ast-saisie textarea{flex:1;resize:none;min-height:42px;max-height:160px;padding:11px 13px;border-radius:12px;border:1px solid rgba(166,161,129,.35);background:#141C2E;color:#F5F3EC;font-family:'IBM Plex Sans',system-ui,sans-serif;font-size:13.5px;line-height:1.4;outline:none}
.ast-saisie textarea:focus{border-color:#7A5EA8}
.ast-micro{width:42px;height:42px;flex:none;border-radius:12px;border:1px solid rgba(166,161,129,.4);background:#141C2E;color:#F5F3EC;font-size:17px;cursor:pointer}
.ast-micro:hover{background:rgba(122,94,168,.25)}
.ast-micro.actif{background:#C1683C;border-color:#C1683C;animation:astPulse 1.4s ease-in-out infinite}
.ast-micro:disabled{opacity:.45;cursor:default}
.ast-voix-etat{display:flex;align-items:center;gap:8px;padding:7px 12px;font-size:12px;color:rgba(245,243,236,.8);background:rgba(122,94,168,.16);border-top:1px solid rgba(166,161,129,.2)}
.ast-voix-etat.err{background:rgba(193,104,60,.18)}
.ast-voix-etat button{margin-left:auto;padding:4px 10px;border-radius:7px;border:1px solid rgba(245,243,236,.2);background:rgba(245,243,236,.08);color:#F5F3EC;font-size:11.5px;cursor:pointer}
.ast-voix-etat button + button{margin-left:0}
.ast-onde{width:46px;height:8px;border-radius:4px;background:#C1683C;transform-origin:left center;transition:transform .08s linear}
.ast-envoyer{width:42px;height:42px;flex:none;border-radius:12px;border:none;background:#7A5EA8;color:#fff;font-size:16px;cursor:pointer}
.ast-envoyer:disabled{opacity:.4;cursor:default}
.ast-envoyer.stop{background:#C1683C}
.ast-histo-titre{font-family:'Space Grotesk',system-ui,sans-serif;font-weight:600;font-size:14px}
.ast-histo{display:flex;justify-content:space-between;gap:10px;text-align:left;padding:9px 11px;border-radius:10px;border:1px solid rgba(166,161,129,.22);background:rgba(245,243,236,.03);color:#F5F3EC;font-size:13px;cursor:pointer}
.ast-histo small{color:rgba(245,243,236,.5);white-space:nowrap}
.ast-histo:hover,.ast-histo.actif{background:rgba(122,94,168,.22)}
.ast-modal-fond{position:fixed;inset:0;z-index:30030;background:rgba(5,8,15,.7);display:grid;place-items:center;padding:24px}
.ast-modal{width:min(1400px,100%);height:min(900px,100%);display:flex;flex-direction:column;gap:10px;padding:16px;border-radius:16px;background:#0F1626;color:#F5F3EC;border:1px solid rgba(166,161,129,.35);font-family:'IBM Plex Sans',system-ui,sans-serif}
.ast-modal-tete{display:flex;justify-content:space-between;gap:12px;align-items:flex-start}
.ast-modal .ast-table-wrap{flex:1;border:1px solid rgba(166,161,129,.2);border-radius:10px}
.ast-modal .ast-table{font-size:12.5px}
.ast-filtre{padding:8px 11px;border-radius:9px;border:1px solid rgba(166,161,129,.35);background:#141C2E;color:#F5F3EC;font-size:13px;outline:none;max-width:360px}
.ast-modal-sql summary{cursor:pointer;font-size:12px;color:rgba(245,243,236,.6)}
.amd{display:flex;flex-direction:column;gap:7px}
.amd-p{margin:0}
.amd-h{font-family:'Space Grotesk',system-ui,sans-serif;font-weight:600;margin-top:4px}
.amd-h1{font-size:17px}.amd-h2{font-size:15.5px}.amd-h3,.amd-h4{font-size:14px;color:#D9D4BC}
.amd-liste{margin:0;padding-left:20px;display:flex;flex-direction:column;gap:3px}
.amd-code{font-family:'IBM Plex Mono',monospace;font-size:12px;background:rgba(245,243,236,.09);padding:1px 5px;border-radius:5px}
.amd-pre{margin:0;padding:10px 12px;border-radius:9px;background:#0A0F1A;font-family:'IBM Plex Mono',monospace;font-size:12px;overflow:auto}
.amd-lien{color:#C9B6EC;text-decoration:underline}
.amd-hr{border:none;border-top:1px solid rgba(166,161,129,.25);margin:4px 0}
.amd-table-wrap{overflow:auto;border:1px solid rgba(166,161,129,.25);border-radius:10px}
.amd-table{border-collapse:collapse;width:100%;font-size:12.5px;font-variant-numeric:tabular-nums}
.amd-table th{background:#1A2236;padding:6px 9px;border-bottom:1px solid rgba(166,161,129,.3);font-weight:600;white-space:nowrap}
.amd-table td{padding:5px 9px;border-bottom:1px solid rgba(245,243,236,.06)}
@media (max-width:640px){.ast-panneau,.ast-panneau.grand{right:0;bottom:0;width:100vw;height:100dvh;border-radius:0;padding-top:env(safe-area-inset-top)}.ast-saisie{padding-bottom:calc(10px + env(safe-area-inset-bottom))}.ast-lanceur{right:14px;bottom:calc(98px + env(safe-area-inset-bottom));padding:5px;gap:0}.ast-lanceur-texte{display:none}.ast-fond,.ast-cote,.ast-droite{display:none}.ast-saisie textarea{font-size:16px}.ast-tete-actions button[title^="Agrandir"],.ast-tete-actions button[title^="Réduire"]{display:none}}
`
