'use client'

// ============================================================================
// app/guides-blg/page.tsx — Bloc « Guides BLG » (modes opératoires BLG Cloud) — 03/11/2026
// ----------------------------------------------------------------------------
// Bibliothèque des chapitres HTML autonomes (CHAPITRE-Clients.html…) :
//  - zone de question en tête : texte libre → modes opératoires pertinents (recherche
//    dans les titres, résumés et étapes de tous les chapitres), ouverts sur la bonne étape ;
//  - un pavé par chapitre (grande icône) ; un clic ouvre une fenêtre flottante large
//    avec la liste des modes opératoires du chapitre ;
//  - les administrateurs déposent / remplacent / masquent / suppriment un chapitre par
//    glisser-déposer, sans conversion, et choisissent titre, ordre et icône ;
//  - lecture dans le compagnon : la page d'origine (sommaire, navigation, impression,
//    PDF) s'affiche dans une iframe isolée (srcdoc + sandbox).
// Au dépôt, les captures et PDF intégrés sont extraits en fichiers séparés (bucket
// privé « guides-blg ») : la page passe de ~20 Mo à ~160 Ko (lib/guidesBlg.ts).
// Droits : lecture can_guides_blg (ou administration), dépôt réservé aux
// administrateurs — contrôlés en base (peut_lire_guides_blg / peut_gerer_guides_blg).
// URL : ?chapitre=clients&ancre=comprendre-fiche-04 (ouvre le chapitre sur une étape).
// 09/11/2026 : chaque chapitre peut être rattaché à son lien Teams / SharePoint (partage
//   « Toute personne disposant du lien ») ; « Mettre à jour » (par chapitre ou pour tous)
//   relit le fichier côté serveur (/api/admin/guides-blg/source) et ne republie que les
//   chapitres modifiés. Ouverture sur une étape fiabilisée (lib/guidesBlg.ts).
// 10/11/2026 : pavé à part « Formation » sous les chapitres → /guides-blg/formation
//   (supports PDF du dossier Teams « z - Formation », arborescence reprise, publiés par
//   la synchronisation OneDrive du Mac — scripts/guides-blg-sync.ts).
// 21/12/2026 : la page est organisée en 4 blocs distincts — 1 Anti-sèches (dossier
//   OneDrive « Anti-sèches », tous documents) · 2 Modop (question libre + chapitres, icônes
//   réduites) · 3 Formation · 4 Quiz (dossier OneDrive « Quiz ») — avec un sommaire en tête.
//   Anti-sèches et Quiz s'ouvrent sur /guides-blg/documents?espace=… (même synchro Mac).
// Migrations : 20261103g_guides_blg.sql, 20261103h_guides_blg_icone.sql,
//   20261109c_guides_blg_source_teams.sql, 20261110a_guides_blg_formation.sql,
//   20261221a_guides_blg_espaces_documents.sql
// ============================================================================

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { supabase } from '@/lib/supabaseClient'
import { themed, tc } from '@/lib/theme'
import {
  GUIDES_BUCKET,
  GUIDES_URL_TTL,
  assetsReferences,
  construireGuide,
  degradeGuide,
  formatTaille,
  iconeGuide,
  indexerGuide,
  preparerGuide,
  rechercherModops,
  type GuideModopIndex,
  type GuideSommaireItem,
  type ResultatRecherche,
} from '@/lib/guidesBlg'

type GuideRow = {
  slug: string
  titre: string
  sous_titre: string | null
  fichier_origine: string | null
  ordre: number
  version: number
  prefixe: string
  sommaire: GuideSommaireItem[] | null
  nb_modop: number
  nb_etapes: number
  nb_images: number
  nb_pdf: number
  taille_origine: number | null
  taille_page: number | null
  actif: boolean
  icone: string | null
  source_url: string | null
  source_hash: string | null
  source_verifie_at: string | null
  source_message: string | null
  updated_at: string
  updated_by: string | null
}

type IndexGuide = { prefixe: string; modops: GuideModopIndex[] }

type FormationEtat = { titre: string; icone: string; actif: boolean; nb_fichiers: number; nb_dossiers: number; verifie_at: string | null }
type EspaceEtat = { espace: string; titre: string; sous_titre: string | null; icone: string; actif: boolean; nb_fichiers: number; nb_dossiers: number; verifie_at: string | null }

/** Couleurs des 4 blocs de la partie BLG (21/12/2026). */
const BLOCS_COULEURS: Record<string, [string, string]> = {
  antiseches: ['#C1683C', '#7A3D1E'],
  modop: ['#245A9E', '#173B6C'],
  formation: ['#B08A3E', '#6E5420'],
  quiz: ['#7A5EA8', '#4B3870'],
}

type OptionsPublication = { slug?: string; sourceHash?: string; ordreMax: number; auteur: string | null }
type ReponseSource = { statut: 'INCHANGE' | 'A_PUBLIER' | 'SANS_LIEN' | 'ERREUR'; message?: string; path?: string; hash?: string; taille?: number }

const EXEMPLES = ['bloquer un client', 'créer une adresse de livraison', 'livraison partielle', 'réserver un article', 'devis Préco']

const s = themed({
  page: { padding: '20px 24px 40px', color: '#F5F3EC', fontFamily: '"IBM Plex Sans", system-ui, sans-serif', minHeight: '100vh', background: '#0B1220' },
  header: { display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', justifyContent: 'space-between', gap: 16, marginBottom: 16 },
  title: { margin: 0, fontFamily: '"Space Grotesk", system-ui, sans-serif', fontSize: 26, fontWeight: 700, letterSpacing: -0.3, color: '#ffffff' },
  subtitle: { margin: '6px 0 0', fontSize: 13, color: 'rgba(245,243,236,0.62)', maxWidth: 860, lineHeight: 1.5 },
  // Recherche
  askBox: { borderRadius: 16, background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.12)', padding: '16px 18px', marginBottom: 20 },
  askLabel: { fontSize: 12, textTransform: 'uppercase', letterSpacing: 0.6, color: 'rgba(245,243,236,0.6)', fontWeight: 600, marginBottom: 8 },
  askRow: { display: 'flex', gap: 10, alignItems: 'center' },
  askInput: { flex: 1, minWidth: 0, background: 'rgba(11,18,32,0.9)', color: '#F5F3EC', border: '1px solid rgba(166,161,129,0.55)', borderRadius: 12, padding: '13px 16px', fontSize: 16 },
  examples: { display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 10, alignItems: 'center' },
  example: { fontSize: 12, padding: '4px 10px', borderRadius: 999, background: 'rgba(166,161,129,0.16)', color: '#E8E4D2', border: 'none', cursor: 'pointer' },
  results: { display: 'flex', flexDirection: 'column', gap: 6, marginTop: 14 },
  result: { display: 'flex', gap: 14, alignItems: 'center', padding: '10px 14px', borderRadius: 12, background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.08)', cursor: 'pointer' },
  resultIcon: { fontSize: 28, width: 40, textAlign: 'center', flexShrink: 0 },
  resultTitle: { fontSize: 15, fontWeight: 600, color: '#ffffff' },
  resultMeta: { fontSize: 12, color: 'rgba(245,243,236,0.6)', marginTop: 2 },
  resultStep: { fontSize: 12, color: '#8FC7DA', marginTop: 3 },
  // Pavés
  tiles: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))', gap: 14 },
  tile: { position: 'relative', borderRadius: 16, padding: '16px 16px 14px', minHeight: 140, display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 8, cursor: 'pointer', color: '#ffffff', border: '1px solid rgba(255,255,255,0.10)', boxShadow: '0 6px 18px rgba(0,0,0,0.25)', textAlign: 'left' },
  tileIcon: { fontSize: 30, lineHeight: 1, width: 50, height: 50, borderRadius: 14, background: 'rgba(255,255,255,0.18)', display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: 4 },
  tileTitle: { fontFamily: '"Space Grotesk", system-ui, sans-serif', fontSize: 18, fontWeight: 700, color: '#ffffff', margin: 0 },
  tileSub: { fontSize: 12, color: 'rgba(255,255,255,0.78)' },
  sectionTitle: { fontSize: 12, textTransform: 'uppercase', letterSpacing: 0.6, color: 'rgba(245,243,236,0.6)', fontWeight: 600, margin: '26px 0 12px' },
  tileBadge: { position: 'absolute', top: 12, right: 12, fontSize: 11, padding: '3px 9px', borderRadius: 999, background: 'rgba(224,122,78,0.85)', color: '#ffffff', fontWeight: 600 },
  // Blocs de la partie BLG (21/12/2026) : 1 Anti-sèches · 2 Modop · 3 Formation · 4 Quiz
  blocNav: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12, marginBottom: 8 },
  blocNavItem: { display: 'flex', alignItems: 'center', gap: 12, padding: '12px 14px', borderRadius: 14, color: '#ffffff', border: '1px solid rgba(255,255,255,0.12)', cursor: 'pointer', textAlign: 'left', boxShadow: '0 4px 14px rgba(0,0,0,0.22)' },
  blocNavNum: { width: 30, height: 30, borderRadius: 999, background: 'rgba(255,255,255,0.22)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, fontSize: 14, flexShrink: 0 },
  blocNavTitre: { fontFamily: '"Space Grotesk", system-ui, sans-serif', fontSize: 16, fontWeight: 700, color: '#ffffff', lineHeight: 1.2 },
  blocNavSub: { fontSize: 11.5, color: 'rgba(255,255,255,0.78)', marginTop: 2 },
  bloc: { borderRadius: 18, border: '1px solid rgba(255,255,255,0.10)', background: 'rgba(255,255,255,0.025)', padding: '0 0 18px', marginTop: 22, overflow: 'hidden', scrollMarginTop: 120 },
  blocHead: { display: 'flex', alignItems: 'center', gap: 14, padding: '14px 18px', color: '#ffffff', marginBottom: 16 },
  blocNum: { width: 34, height: 34, borderRadius: 999, background: 'rgba(255,255,255,0.22)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, fontSize: 16, flexShrink: 0 },
  blocTitre: { margin: 0, fontFamily: '"Space Grotesk", system-ui, sans-serif', fontSize: 20, fontWeight: 700, color: '#ffffff' },
  blocSub: { fontSize: 12.5, color: 'rgba(255,255,255,0.8)', marginTop: 2 },
  blocBody: { padding: '0 18px' },
  carteBloc: { display: 'flex', alignItems: 'center', gap: 16, width: '100%', padding: '14px 16px', borderRadius: 14, background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.10)', cursor: 'pointer', textAlign: 'left', color: '#F5F3EC' },
  carteBlocIcon: { fontSize: 30, width: 54, height: 54, borderRadius: 14, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  // Fenêtre flottante
  overlay: { position: 'fixed', inset: 0, zIndex: 900, background: 'rgba(5,9,18,0.72)', display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: '5vh 2vw', overflowY: 'auto' },
  modal: { width: 'min(1180px, 96vw)', borderRadius: 18, background: '#101A2E', border: '1px solid rgba(255,255,255,0.14)', boxShadow: '0 20px 60px rgba(0,0,0,0.5)', overflow: 'hidden' },
  modalHead: { display: 'flex', alignItems: 'center', gap: 16, padding: '18px 22px', color: '#ffffff' },
  modalIcon: { fontSize: 44, width: 68, height: 68, borderRadius: 16, background: 'rgba(255,255,255,0.18)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  modalTitle: { margin: 0, fontFamily: '"Space Grotesk", system-ui, sans-serif', fontSize: 24, fontWeight: 700, color: '#ffffff' },
  modalBody: { padding: '16px 22px 20px', display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(460px, 1fr))', gap: 10 },
  modop: { display: 'flex', gap: 14, alignItems: 'flex-start', padding: '12px 14px', borderRadius: 12, background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.08)', cursor: 'pointer' },
  modopNum: { fontSize: 11, color: '#A6A181', fontWeight: 700, letterSpacing: 0.4, minWidth: 82, paddingTop: 3, whiteSpace: 'nowrap' },
  modopTitle: { fontSize: 15, fontWeight: 600, color: '#ffffff', lineHeight: 1.35 },
  modopResume: { fontSize: 12.5, color: 'rgba(245,243,236,0.62)', marginTop: 4, lineHeight: 1.45 },
  modopCount: { marginLeft: 'auto', fontSize: 12, color: 'rgba(245,243,236,0.55)', whiteSpace: 'nowrap', paddingTop: 2 },
  modalFoot: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', padding: '12px 22px 16px', borderTop: '1px solid rgba(255,255,255,0.08)' },
  // Divers
  muted: { fontSize: 12, color: 'rgba(245,243,236,0.5)' },
  btn: { background: 'rgba(255,255,255,0.08)', color: '#F5F3EC', border: '1px solid rgba(255,255,255,0.16)', borderRadius: 8, padding: '7px 12px', fontSize: 13, cursor: 'pointer' },
  btnPrimary: { background: '#A6A181', color: '#0B1220', border: '1px solid #A6A181', borderRadius: 8, padding: '8px 14px', fontSize: 13, fontWeight: 600, cursor: 'pointer' },
  btnClose: { marginLeft: 'auto', background: 'rgba(255,255,255,0.14)', color: '#ffffff', border: 'none', borderRadius: 10, width: 38, height: 38, fontSize: 20, cursor: 'pointer', flexShrink: 0 },
  btnDanger: { background: 'transparent', color: '#E07A4E', border: '1px solid rgba(224,122,78,0.5)', borderRadius: 8, padding: '7px 12px', fontSize: 13, cursor: 'pointer' },
  drop: { borderRadius: 14, border: '2px dashed rgba(166,161,129,0.55)', padding: '14px 18px', marginTop: 22, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 14, background: 'rgba(166,161,129,0.06)' },
  dropOn: { borderRadius: 14, border: '2px dashed #A6A181', padding: '14px 18px', marginTop: 22, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 14, background: 'rgba(166,161,129,0.20)' },
  error: { padding: '12px 14px', borderRadius: 10, background: 'rgba(193,104,60,0.15)', border: '1px solid rgba(193,104,60,0.5)', color: '#E07A4E', marginBottom: 16, fontSize: 13 },
  info: { padding: '10px 14px', borderRadius: 10, background: 'rgba(143,199,218,0.10)', border: '1px solid rgba(143,199,218,0.35)', color: '#8FC7DA', marginBottom: 16, fontSize: 13 },
  readerBar: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, marginBottom: 10 },
  select: { background: 'rgba(11,18,32,0.9)', color: '#F5F3EC', border: '1px solid rgba(255,255,255,0.16)', borderRadius: 8, padding: '7px 10px', fontSize: 13, maxWidth: 420 },
  frameWrap: { borderRadius: 12, overflow: 'hidden', border: '1px solid rgba(255,255,255,0.12)', background: '#EFEFEA' },
  loading: { padding: 40, textAlign: 'center', color: '#78817D', fontSize: 14 },
})

/** Logo des anti-sèches (fichier « Logo Antiseche BLG final.svg » du dossier Antisèche, 21/12/2026). */
const ANTISECHES_ICONE = '/antiseches-icone.svg'

const BLOCS: { id: 'antiseches' | 'modop' | 'formation' | 'quiz'; titre: string; icone: string; resume: string }[] = [
  { id: 'antiseches', titre: 'Anti-sèches', icone: '📌', resume: 'Fiches mémo' },
  { id: 'modop', titre: 'Modop', icone: '📘', resume: 'Modes opératoires pas à pas' },
  { id: 'formation', titre: 'Formation', icone: '🎓', resume: 'Supports et vidéos des sessions' },
  { id: 'quiz', titre: 'Quiz', icone: '❓', resume: 'Testez vos connaissances' },
]

function BlocEntete({ id, numero, titre, sousTitre, children }: { id: string; numero: number; titre: string; sousTitre?: string | null; children: React.ReactNode }) {
  const [c1, c2] = BLOCS_COULEURS[id] ?? ['#245A9E', '#173B6C']
  return (
    <section id={`bloc-${id}`} style={s.bloc}>
      <div style={{ ...s.blocHead, background: `linear-gradient(110deg, ${c1}, ${c2})` }}>
        <span style={s.blocNum}>{numero}</span>
        <div style={{ minWidth: 0 }}>
          <h2 style={s.blocTitre}>{titre}</h2>
          {sousTitre && <div style={s.blocSub}>{sousTitre}</div>}
        </div>
      </div>
      <div style={s.blocBody}>{children}</div>
    </section>
  )
}

function CarteEspace({ etat, id, iconeDefaut, gestion, loading, onOpen }: { etat: EspaceEtat | null; id: string; iconeDefaut: string; gestion: boolean; loading: boolean; onOpen: () => void }) {
  const [c1, c2] = BLOCS_COULEURS[id] ?? ['#245A9E', '#173B6C']
  if (loading) return <div style={s.muted}>Chargement…</div>
  if (etat && !etat.actif && !gestion) return <div style={s.muted}>Bientôt disponible.</div>
  const nb = etat?.nb_fichiers ?? 0
  const vide = nb === 0
  return (
    <button
      type="button"
      style={{ ...s.carteBloc, opacity: etat && !etat.actif ? 0.55 : 1, cursor: vide && !gestion ? 'default' : 'pointer' }}
      onClick={() => {
        if (!vide || gestion) onOpen()
      }}
      onMouseEnter={(e) => (e.currentTarget.style.borderColor = tc('#A6A181'))}
      onMouseLeave={(e) => (e.currentTarget.style.borderColor = tc('rgba(255,255,255,0.10)'))}
    >
      <span style={{ ...s.carteBlocIcon, background: `linear-gradient(160deg, ${c1}, ${c2})` }}>
        {id === 'antiseches' ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={ANTISECHES_ICONE} alt="" style={{ width: 46, height: 46, display: 'block' }} />
        ) : (
          etat?.icone || iconeDefaut
        )}
      </span>
      <span style={{ minWidth: 0, flex: 1 }}>
        <span style={{ ...s.resultTitle, display: 'block' }}>{etat?.titre ?? id}{etat && !etat.actif ? ' — masqué' : ''}</span>
        <span style={{ ...s.resultMeta, display: 'block' }}>
          {vide
            ? 'Bientôt disponible — les documents du dossier OneDrive apparaîtront ici dès la prochaine synchronisation.'
            : `${nb} document${nb > 1 ? 's' : ''} · ${etat?.nb_dossiers ?? 0} dossier${(etat?.nb_dossiers ?? 0) > 1 ? 's' : ''}${etat?.verifie_at ? ` · synchro ${new Date(etat.verifie_at).toLocaleDateString('fr-FR')}` : ''}`}
        </span>
      </span>
      {(!vide || gestion) && <span style={{ ...s.muted, whiteSpace: 'nowrap' }}>Ouvrir ›</span>}
    </button>
  )
}

export default function GuidesBlgPage() {
  return (
    <Suspense fallback={<div style={s.page}>Chargement…</div>}>
      <GuidesBlgContent />
    </Suspense>
  )
}

async function chargerIndex(prefixe: string): Promise<GuideModopIndex[]> {
  const { data, error } = await supabase.storage.from(GUIDES_BUCKET).download(`${prefixe}/index.html`)
  if (error || !data) return []
  return indexerGuide(await data.text())
}

function GuidesBlgContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const chapitre = searchParams.get('chapitre')
  const ancre = searchParams.get('ancre')

  const [guides, setGuides] = useState<GuideRow[]>([])
  const [loading, setLoading] = useState(true)
  const [gestion, setGestion] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [dragOver, setDragOver] = useState(false)
  const [tick, setTick] = useState(0)
  const [ouvert, setOuvert] = useState<string | null>(null)
  const [question, setQuestion] = useState('')
  const [indexes, setIndexes] = useState<Map<string, IndexGuide>>(new Map())
  const [indexation, setIndexation] = useState(false)
  const [formation, setFormation] = useState<FormationEtat | null>(null)
  const [espaces, setEspaces] = useState<Map<string, EspaceEtat>>(new Map())
  const [quizUnique, setQuizUnique] = useState<string | null>(null)
  const fileInput = useRef<HTMLInputElement | null>(null)
  const enCours = useRef<Set<string>>(new Set())

  const naviguer = useCallback(
    (slug: string | null, a?: string | null) => {
      const p = new URLSearchParams()
      if (slug) p.set('chapitre', slug)
      if (slug && a) p.set('ancre', a)
      const qs = p.toString()
      router.push(qs ? `/guides-blg?${qs}` : '/guides-blg', { scroll: true })
    },
    [router],
  )

  // Catalogue + droit de gestion
  useEffect(() => {
    let active = true
    void (async () => {
      const [{ data, error: err }, droit, form, esp, quiz] = await Promise.all([
        supabase.from('guides_blg').select('*').order('ordre', { ascending: true }).order('titre', { ascending: true }),
        supabase.rpc('peut_gerer_guides_blg'),
        supabase.from('guides_blg_formation_etat').select('titre, icone, actif, nb_fichiers, nb_dossiers, verifie_at').eq('id', 1).maybeSingle(),
        supabase.from('guides_blg_espaces').select('espace, titre, sous_titre, icone, actif, nb_fichiers, nb_dossiers, verifie_at'),
        supabase.from('guides_blg_espaces_fichiers').select('chemin').eq('espace', 'quiz').limit(2),
      ])
      if (!active) return
      setFormation((form.data as FormationEtat | null) ?? null)
      setEspaces(new Map(((esp.data ?? []) as EspaceEtat[]).map((e) => [e.espace, e])))
      // Un seul quiz publié : le pavé l'ouvre directement.
      const qz = (quiz.data ?? []) as { chemin: string }[]
      setQuizUnique(qz.length === 1 ? qz[0].chemin : null)
      if (err) setError(`Lecture des guides : ${err.message}`)
      setGuides(((data ?? []) as GuideRow[]).map((g) => ({ ...g, sommaire: Array.isArray(g.sommaire) ? g.sommaire : [] })))
      setGestion(Boolean(droit.data))
      setLoading(false)
    })()
    return () => {
      active = false
    }
  }, [tick])

  const visibles = useMemo(() => guides.filter((g) => g.actif || gestion), [guides, gestion])
  const courant = useMemo(() => (chapitre ? guides.find((g) => g.slug === chapitre) ?? null : null), [guides, chapitre])
  const guideOuvert = useMemo(() => (ouvert ? guides.find((g) => g.slug === ouvert) ?? null : null), [guides, ouvert])
  const rang = useMemo(() => new Map(visibles.map((g, i) => [g.slug, i])), [visibles])

  // Index de recherche : page de chaque chapitre téléchargée à la demande, gardée en mémoire.
  const indexer = useCallback(
    async (liste: GuideRow[]) => {
      const manquants = liste.filter((g) => indexes.get(g.slug)?.prefixe !== g.prefixe && !enCours.current.has(g.prefixe))
      if (!manquants.length) return
      manquants.forEach((g) => enCours.current.add(g.prefixe))
      setIndexation(true)
      const faits = await Promise.all(manquants.map(async (g) => [g.slug, { prefixe: g.prefixe, modops: await chargerIndex(g.prefixe) }] as const))
      setIndexes((prev) => {
        const next = new Map(prev)
        faits.forEach(([slug, idx]) => next.set(slug, idx))
        return next
      })
      manquants.forEach((g) => enCours.current.delete(g.prefixe))
      setIndexation(false)
    },
    [indexes],
  )

  const lisibles = useMemo(() => guides.filter((g) => g.actif), [guides])
  useEffect(() => {
    if (question.trim().length >= 2) void indexer(lisibles)
  }, [question, lisibles, indexer])
  useEffect(() => {
    if (guideOuvert) void indexer([guideOuvert])
  }, [guideOuvert, indexer])

  const resultats: ResultatRecherche[] = useMemo(() => {
    if (question.trim().length < 2) return []
    const corpus = lisibles
      .map((g) => ({ slug: g.slug, titre: g.titre, icone: iconeGuide(g.slug, g.titre, g.icone), modops: indexes.get(g.slug)?.modops ?? [] }))
      .filter((g) => g.modops.length)
    return rechercherModops(question, corpus, 8)
  }, [question, lisibles, indexes])

  // Fenêtre flottante : Échap pour fermer.
  useEffect(() => {
    if (!ouvert) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOuvert(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [ouvert])

  // ── Dépôt ────────────────────────────────────────────────────────────────
  /** Publie un fichier chapitre (extraction des images / PDF, page légère, catalogue). */
  const publier = async (file: File, opts: OptionsPublication): Promise<{ resume: string; ordreMax: number }> => {
    let ordreMax = opts.ordreMax
    setBusy(`${file.name} : préparation…`)
    const prep = await preparerGuide(file)
    const slug = opts.slug ?? prep.slug
    const existant = guides.find((g) => g.slug === slug) ?? null
    const version = (existant?.version ?? 0) + 1
    const prefixe = `${slug}/v${version}`
    const bucket = supabase.storage.from(GUIDES_BUCKET)

    let envoyes = 0
    const queue = [...prep.assets]
    const worker = async () => {
      for (let a = queue.shift(); a; a = queue.shift()) {
        const { error: upErr } = await bucket.upload(`${prefixe}/${a.nom}`, a.blob, { contentType: a.mime, upsert: true, cacheControl: '31536000' })
        if (upErr) throw new Error(`${a.nom} : ${upErr.message}`)
        envoyes++
        setBusy(`${file.name} : envoi des images et PDF ${envoyes}/${prep.assets.length}…`)
      }
    }
    await Promise.all(Array.from({ length: 6 }, () => worker()))

    setBusy(`${file.name} : enregistrement de la page…`)
    const page = new Blob([prep.html], { type: 'text/plain;charset=utf-8' })
    const { error: pageErr } = await bucket.upload(`${prefixe}/index.html`, page, { contentType: 'text/plain;charset=utf-8', upsert: true, cacheControl: '60' })
    if (pageErr) throw new Error(`page : ${pageErr.message}`)

    if (!existant) ordreMax += 10
    const maintenant = new Date().toISOString()
    const { error: rowErr } = await supabase.from('guides_blg').upsert(
      {
        slug,
        titre: existant?.titre ?? prep.titre,
        sous_titre: prep.sous_titre || null,
        fichier_origine: existant?.fichier_origine && opts.sourceHash ? existant.fichier_origine : file.name,
        ordre: existant?.ordre ?? ordreMax,
        version,
        prefixe,
        sommaire: prep.sommaire,
        nb_modop: prep.nb_modop,
        nb_etapes: prep.nb_etapes,
        nb_images: prep.nb_images,
        nb_pdf: prep.nb_pdf,
        taille_origine: prep.taille_origine,
        taille_page: prep.taille_page,
        actif: existant?.actif ?? true,
        icone: existant?.icone ?? null,
        // Un dépôt manuel n'efface pas le lien Teams ; l'empreinte n'est connue que pour une mise à jour depuis le lien.
        source_hash: opts.sourceHash ?? null,
        ...(opts.sourceHash ? { source_verifie_at: maintenant, source_message: 'Nouvelle version publiée depuis Teams.' } : {}),
        updated_at: maintenant,
        updated_by: opts.auteur,
      },
      { onConflict: 'slug' },
    )
    if (rowErr) throw new Error(`catalogue : ${rowErr.message}`)

    if (existant?.prefixe && existant.prefixe !== prefixe) await viderDossier(existant.prefixe)

    return {
      ordreMax,
      resume: `${existant?.titre ?? prep.titre} (${prep.nb_modop} modes opératoires, ${prep.nb_etapes} étapes, ${formatTaille(prep.taille_origine)} → page ${formatTaille(prep.taille_page)})`,
    }
  }

  const deposer = async (files: FileList | File[] | null) => {
    const liste = Array.from(files ?? []).filter((f) => /\.html?$/i.test(f.name))
    if (!liste.length) {
      setError('Déposez un ou plusieurs fichiers .html (chapitres des modes opératoires).')
      return
    }
    setError(null)
    setMessage(null)
    const { data: userData } = await supabase.auth.getUser()
    const auteur = userData.user?.email ?? null
    const faits: string[] = []
    let ordreMax = guides.reduce((m, g) => Math.max(m, g.ordre ?? 0), 0)
    try {
      for (const file of liste) {
        const r = await publier(file, { ordreMax, auteur })
        ordreMax = r.ordreMax
        faits.push(r.resume)
      }
      setMessage(`Chapitre${faits.length > 1 ? 's' : ''} publié${faits.length > 1 ? 's' : ''} : ${faits.join(' · ')}.`)
    } catch (e) {
      setError(`Dépôt interrompu — ${e instanceof Error ? e.message : String(e)}`)
    } finally {
      setBusy(null)
      setTick((n) => n + 1)
    }
  }

  // ── Mise à jour depuis le lien Teams ─────────────────────────────────────
  /** Relit un chapitre depuis son lien ; renvoie une ligne de compte rendu. */
  const mettreAJourUn = async (g: GuideRow, auteur: string | null, force = false): Promise<{ ok: boolean; ligne: string }> => {
    setBusy(`${g.titre} : lecture du fichier sur Teams…`)
    let rep: ReponseSource
    try {
      const res = await fetch('/api/admin/guides-blg/source', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ slug: g.slug, force }),
      })
      rep = (await res.json()) as ReponseSource
      if (!res.ok && !rep?.statut) throw new Error(`HTTP ${res.status}`)
    } catch (e) {
      return { ok: false, ligne: `${g.titre} : ${e instanceof Error ? e.message : String(e)}` }
    }
    if (rep.statut === 'INCHANGE') return { ok: true, ligne: `${g.titre} : inchangé` }
    if (rep.statut === 'SANS_LIEN') return { ok: true, ligne: `${g.titre} : pas de lien Teams` }
    if (rep.statut !== 'A_PUBLIER' || !rep.path || !rep.hash) return { ok: false, ligne: `${g.titre} : ${rep.message ?? 'erreur inconnue'}` }

    const bucket = supabase.storage.from(GUIDES_BUCKET)
    try {
      setBusy(`${g.titre} : nouvelle version trouvée, récupération…`)
      const { data: blob, error: dlErr } = await bucket.download(rep.path)
      if (dlErr || !blob) throw new Error(dlErr?.message ?? 'fichier temporaire introuvable')
      const nom = g.fichier_origine || `CHAPITRE-${g.slug}.html`
      const file = new File([blob], nom, { type: 'text/html' })
      const ordreMax = guides.reduce((m, x) => Math.max(m, x.ordre ?? 0), 0)
      await publier(file, { slug: g.slug, sourceHash: rep.hash, ordreMax, auteur })
      return { ok: true, ligne: `${g.titre} : nouvelle version publiée` }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      await supabase.from('guides_blg').update({ source_verifie_at: new Date().toISOString(), source_message: `Publication interrompue : ${msg}` }).eq('slug', g.slug)
      return { ok: false, ligne: `${g.titre} : publication interrompue — ${msg}` }
    } finally {
      await bucket.remove([rep.path])
    }
  }

  const mettreAJour = async (liste: GuideRow[], force = false) => {
    const cibles = liste.filter((g) => g.source_url)
    if (!cibles.length) {
      setError('Aucun chapitre n’a de lien Teams : ouvrez un chapitre et utilisez « Lien Teams… ».')
      return
    }
    setError(null)
    setMessage(null)
    const { data: userData } = await supabase.auth.getUser()
    const auteur = userData.user?.email ?? null
    const lignes: string[] = []
    let erreurs = 0
    try {
      for (const g of cibles) {
        const r = await mettreAJourUn(g, auteur, force)
        lignes.push(r.ligne)
        if (!r.ok) erreurs++
      }
    } finally {
      setBusy(null)
      setTick((n) => n + 1)
    }
    if (erreurs) setError(`Mise à jour : ${lignes.join(' · ')}`)
    else setMessage(`Mise à jour terminée : ${lignes.join(' · ')}.`)
  }

  const definirLien = async (g: GuideRow) => {
    const saisie = window.prompt(
      'Lien Teams / SharePoint du fichier (partage « Toute personne disposant du lien »). Laisser vide pour retirer le lien.',
      g.source_url ?? '',
    )
    if (saisie === null) return
    const url = saisie.trim()
    if (url && !/^https:\/\/[^\s]+$/i.test(url)) {
      setError('Le lien doit commencer par https://')
      return
    }
    const { error: err } = await supabase
      .from('guides_blg')
      .update({ source_url: url || null, source_hash: null, source_message: url ? 'Lien enregistré, pas encore vérifié.' : null, source_verifie_at: null })
      .eq('slug', g.slug)
    if (err) {
      setError(err.message)
      return
    }
    if (url) await mettreAJour([{ ...g, source_url: url, source_hash: null }])
    else setTick((n) => n + 1)
  }

  const viderDossier = async (prefixe: string) => {
    const bucket = supabase.storage.from(GUIDES_BUCKET)
    for (;;) {
      const { data } = await bucket.list(prefixe, { limit: 1000 })
      const paths = (data ?? []).filter((o) => o.name).map((o) => `${prefixe}/${o.name}`)
      if (!paths.length) break
      const { error: rmErr } = await bucket.remove(paths)
      if (rmErr || paths.length < 1000) break
    }
  }

  const basculerActif = async (g: GuideRow) => {
    const { error: err } = await supabase.from('guides_blg').update({ actif: !g.actif }).eq('slug', g.slug)
    if (err) setError(err.message)
    setTick((n) => n + 1)
  }

  const modifier = async (g: GuideRow) => {
    const titre = window.prompt('Titre du chapitre', g.titre)
    if (titre === null || !titre.trim()) return
    const ordreTxt = window.prompt('Ordre d’affichage (nombre, du plus petit au plus grand)', String(g.ordre))
    if (ordreTxt === null) return
    const icone = window.prompt('Icône du pavé (un emoji, vide = icône automatique)', g.icone ?? iconeGuide(g.slug, g.titre))
    if (icone === null) return
    const ordre = Number(ordreTxt)
    const { error: err } = await supabase
      .from('guides_blg')
      .update({ titre: titre.trim(), ordre: Number.isFinite(ordre) ? ordre : g.ordre, icone: icone.trim() || null })
      .eq('slug', g.slug)
    if (err) setError(err.message)
    setTick((n) => n + 1)
  }

  /** Échange la place d'un chapitre avec son voisin (ordre renuméroté de 10 en 10). */
  const deplacer = async (slug: string, sens: -1 | 1) => {
    const liste = [...visibles]
    const i = liste.findIndex((g) => g.slug === slug)
    const j = i + sens
    if (i < 0 || j < 0 || j >= liste.length) return
    ;[liste[i], liste[j]] = [liste[j], liste[i]]
    const nouveaux = liste.map((g, k) => ({ slug: g.slug, ordre: (k + 1) * 10 }))
    setGuides((prev) => prev.map((g) => ({ ...g, ordre: nouveaux.find((n) => n.slug === g.slug)?.ordre ?? g.ordre })).sort((a, b) => a.ordre - b.ordre))
    const erreurs = (
      await Promise.all(nouveaux.map((n) => supabase.from('guides_blg').update({ ordre: n.ordre }).eq('slug', n.slug)))
    ).filter((r) => r.error)
    if (erreurs.length) setError(`Ordre des chapitres : ${erreurs[0].error?.message}`)
    setTick((n) => n + 1)
  }

  const supprimer = async (g: GuideRow) => {
    if (!window.confirm(`Supprimer le chapitre « ${g.titre} » et tous ses fichiers ?`)) return
    setBusy(`Suppression de ${g.titre}…`)
    await viderDossier(g.prefixe)
    const { error: err } = await supabase.from('guides_blg').delete().eq('slug', g.slug)
    if (err) setError(err.message)
    setBusy(null)
    setOuvert(null)
    setTick((n) => n + 1)
  }

  // ── Lecture ──────────────────────────────────────────────────────────────
  if (chapitre) {
    return (
      <div style={s.page}>
        {error && <div style={s.error}>{error}</div>}
        {loading ? (
          <div style={s.muted}>Chargement…</div>
        ) : courant ? (
          <Lecteur guide={courant} ancre={ancre} onRetour={() => naviguer(null)} onAncre={(a) => naviguer(courant.slug, a)} />
        ) : (
          <div style={s.info}>
            Ce chapitre n’existe pas ou n’est plus publié.{' '}
            <button type="button" style={s.btn} onClick={() => naviguer(null)}>Voir tous les guides</button>
          </div>
        )}
      </div>
    )
  }

  // ── Catalogue ────────────────────────────────────────────────────────────
  const q = question.trim()
  const modopsOuvert: Array<GuideSommaireItem & { resume?: string }> = guideOuvert
    ? (() => {
        const idx = indexes.get(guideOuvert.slug)
        if (idx?.prefixe === guideOuvert.prefixe && idx.modops.length) {
          return idx.modops.map((m) => ({ id: m.id, numero: m.numero, titre: m.titre, nb_etapes: m.etapes.length, resume: m.resume }))
        }
        return guideOuvert.sommaire ?? []
      })()
    : []
  const degradeOuvert = guideOuvert ? degradeGuide(rang.get(guideOuvert.slug) ?? 0) : null

  return (
    <div style={s.page}>
      <div style={s.header}>
        <div>
          <h1 style={s.title}>Guide utilisateur BLG</h1>
          <p style={s.subtitle}>Anti-sèches, modes opératoires, formation et quiz : tout pour bien utiliser BLG Cloud.</p>
        </div>
        {gestion && guides.some((g) => g.source_url) && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            {busy && <span style={{ ...s.muted, color: tc('#8FC7DA') }}>{busy}</span>}
            <button
              type="button"
              style={s.btnPrimary}
              disabled={Boolean(busy)}
              onClick={() => void mettreAJour(guides)}
              title="Relit chaque chapitre depuis son lien Teams et republie ceux qui ont changé"
            >
              ⟳ Mettre à jour depuis Teams ({guides.filter((g) => g.source_url).length}/{guides.length})
            </button>
          </div>
        )}
      </div>

      {error && <div style={s.error}>{error}</div>}
      {message && <div style={s.info}>{message}</div>}

      {/* Les 4 blocs de la partie BLG (21/12/2026) */}
      <div style={s.blocNav}>
        {BLOCS.map((b, i) => {
          const [c1, c2] = BLOCS_COULEURS[b.id]
          return (
            <button
              key={b.id}
              type="button"
              style={{ ...s.blocNavItem, background: `linear-gradient(150deg, ${c1}, ${c2})` }}
              onClick={() => document.getElementById(`bloc-${b.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
              onMouseEnter={(e) => (e.currentTarget.style.transform = 'translateY(-2px)')}
              onMouseLeave={(e) => (e.currentTarget.style.transform = 'none')}
            >
              <span style={s.blocNavNum}>{i + 1}</span>
              <span style={{ minWidth: 0 }}>
                <span style={{ ...s.blocNavTitre, display: 'flex', alignItems: 'center', gap: 6 }}>
                  {b.id === 'antiseches' ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={ANTISECHES_ICONE} alt="" style={{ width: 22, height: 22, display: 'block' }} />
                  ) : (
                    b.icone
                  )}{' '}
                  {b.titre}
                </span>
                <span style={{ ...s.blocNavSub, display: 'block' }}>{b.resume}</span>
              </span>
            </button>
          )
        })}
      </div>

      {/* 1 — Anti-sèches (dossier OneDrive « Anti-sèches », tous documents) */}
      <BlocEntete id="antiseches" numero={1} titre={espaces.get('antiseches')?.titre ?? 'Anti-sèches'} sousTitre={espaces.get('antiseches')?.sous_titre ?? 'Les fiches mémo BLG à garder sous la main'}>
        <CarteEspace etat={espaces.get('antiseches') ?? null} id="antiseches" iconeDefaut="📌" gestion={gestion} loading={loading} onOpen={() => router.push('/guides-blg/documents?espace=antiseches')} />
      </BlocEntete>

      {/* 2 — Modop : question libre + chapitres des modes opératoires */}
      <BlocEntete id="modop" numero={2} titre="Modop" sousTitre="Modes opératoires BLG Cloud : posez votre question, ou ouvrez un chapitre pour parcourir ses modes opératoires.">
          <div style={s.askBox}>
            <div style={s.askLabel}>Que voulez-vous faire dans BLG ?</div>
            <div style={s.askRow}>
              <input
                style={s.askInput}
                value={question}
                placeholder="Ex. : comment bloquer un client qui ne paie pas ? livrer une commande en partie ?"
                onChange={(e) => setQuestion(e.target.value)}
                onFocus={() => void indexer(lisibles)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && resultats[0]) naviguer(resultats[0].slug, resultats[0].ancre)
                  if (e.key === 'Escape') setQuestion('')
                }}
                aria-label="Question sur BLG"
              />
              {q && (
                <button type="button" style={s.btn} onClick={() => setQuestion('')}>Effacer</button>
              )}
            </div>
            {!q && (
              <div style={s.examples}>
                <span style={s.muted}>Exemples :</span>
                {EXEMPLES.map((ex) => (
                  <button key={ex} type="button" style={s.example} onClick={() => setQuestion(ex)}>{ex}</button>
                ))}
              </div>
            )}
            {q.length >= 2 && (
              <div style={s.results}>
                {resultats.length === 0 ? (
                  <div style={s.muted}>{indexation ? 'Lecture des guides…' : 'Aucun mode opératoire ne correspond. Essayez avec d’autres mots (ex. « livraison », « tag », « devis »).'}</div>
                ) : (
                  resultats.map((r) => (
                    <div
                      key={`${r.slug}|${r.modop.id}`}
                      style={s.result}
                      onClick={() => naviguer(r.slug, r.ancre)}
                      onMouseEnter={(e) => (e.currentTarget.style.borderColor = tc('#A6A181'))}
                      onMouseLeave={(e) => (e.currentTarget.style.borderColor = tc('rgba(255,255,255,0.08)'))}
                    >
                      <div style={s.resultIcon}>{r.icone}</div>
                      <div style={{ minWidth: 0 }}>
                        <div style={s.resultTitle}>{r.modop.titre}</div>
                        <div style={s.resultMeta}>{r.guideTitre} · {r.modop.numero} · {r.modop.etapes.length} étapes{r.modop.resume ? ` — ${r.modop.resume}` : ''}</div>
                        {r.etape && <div style={s.resultStep}>→ ouvre à l’étape {r.etape.numero} : {r.etape.titre}</div>}
                      </div>
                      <span style={{ ...s.muted, marginLeft: 'auto', whiteSpace: 'nowrap' }}>Ouvrir ›</span>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>

          {loading ? (
            <div style={s.muted}>Chargement…</div>
          ) : visibles.length === 0 ? (
            <div style={s.info}>Aucun guide publié pour le moment.</div>
          ) : (
            <div style={s.tiles}>
              {visibles.map((g, i) => {
                const [c1, c2] = degradeGuide(i)
                return (
                  <button
                    key={g.slug}
                    type="button"
                    style={{ ...s.tile, background: `linear-gradient(160deg, ${c1}, ${c2})`, opacity: g.actif ? 1 : 0.55 }}
                    onClick={() => setOuvert(g.slug)}
                    onMouseEnter={(e) => (e.currentTarget.style.transform = 'translateY(-3px)')}
                    onMouseLeave={(e) => (e.currentTarget.style.transform = 'none')}
                  >
                    {!g.actif && <span style={s.tileBadge}>Masqué</span>}
                    {gestion && (
                      <span style={{ position: 'absolute', bottom: 10, right: 10, display: 'flex', gap: 4 }}>
                        {(['◀', '▶'] as const).map((fl, k) => {
                          const sens = k === 0 ? -1 : 1
                          const bloque = (sens === -1 && i === 0) || (sens === 1 && i === visibles.length - 1)
                          return (
                            <span
                              key={fl}
                              role="button"
                              tabIndex={0}
                              title={sens === -1 ? 'Placer avant' : 'Placer après'}
                              aria-disabled={bloque}
                              onClick={(e) => {
                                e.stopPropagation()
                                if (!bloque) void deplacer(g.slug, sens)
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' && !bloque) {
                                  e.stopPropagation()
                                  void deplacer(g.slug, sens)
                                }
                              }}
                              style={{ width: 28, height: 28, borderRadius: 8, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 12, background: 'rgba(0,0,0,0.28)', color: '#ffffff', opacity: bloque ? 0.25 : 0.9, cursor: bloque ? 'default' : 'pointer' }}
                            >
                              {fl}
                            </span>
                          )
                        })}
                      </span>
                    )}
                    <div style={s.tileIcon}>{iconeGuide(g.slug, g.titre, g.icone)}</div>
                    <h2 style={s.tileTitle}>{g.titre}</h2>
                    <div style={s.tileSub}>
                      {g.nb_modop} mode{g.nb_modop > 1 ? 's' : ''} opératoire{g.nb_modop > 1 ? 's' : ''} · {g.nb_etapes} étapes
                      {g.nb_pdf > 0 ? ` · ${g.nb_pdf} PDF` : ''}
                    </div>
                  </button>
                )
              })}
            </div>
          )}

      </BlocEntete>

      {/* 3 — Formation (supports PDF du dossier Teams « z - Formation » + vidéos) */}
      <BlocEntete id="formation" numero={3} titre={formation?.titre || 'Formation'} sousTitre="Supports des sessions de formation BLG et enregistrements des séances.">
        {loading ? (
          <div style={s.muted}>Chargement…</div>
        ) : formation && (formation.actif || gestion) ? (
          <button
            type="button"
            style={{ ...s.carteBloc, opacity: formation.actif ? 1 : 0.55 }}
            onClick={() => router.push('/guides-blg/formation')}
            onMouseEnter={(e) => (e.currentTarget.style.borderColor = tc('#A6A181'))}
            onMouseLeave={(e) => (e.currentTarget.style.borderColor = tc('rgba(255,255,255,0.10)'))}
          >
            <span style={{ ...s.carteBlocIcon, background: 'linear-gradient(160deg, #B08A3E, #6E5420)' }}>{formation.icone || '🎓'}</span>
            <span style={{ minWidth: 0, flex: 1 }}>
              <span style={{ ...s.resultTitle, display: 'block' }}>{formation.titre || 'Formation'}{!formation.actif ? ' — masqué' : ''}</span>
              <span style={{ ...s.resultMeta, display: 'block' }}>
                {formation.nb_fichiers} support{formation.nb_fichiers > 1 ? 's' : ''} PDF · {formation.nb_dossiers} dossier{formation.nb_dossiers > 1 ? 's' : ''}
                {formation.verifie_at ? ` · synchro ${new Date(formation.verifie_at).toLocaleDateString('fr-FR')}` : ''}
              </span>
            </span>
            <span style={{ ...s.muted, whiteSpace: 'nowrap' }}>Ouvrir ›</span>
          </button>
        ) : (
          <div style={s.muted}>Aucun support de formation publié pour le moment.</div>
        )}
      </BlocEntete>

      {/* 4 — Quiz (dossier OneDrive « Quiz », tous documents) */}
      <BlocEntete id="quiz" numero={4} titre={espaces.get('quiz')?.titre ?? 'Quiz'} sousTitre={espaces.get('quiz')?.sous_titre ?? 'Testez vos connaissances BLG'}>
        <CarteEspace etat={espaces.get('quiz') ?? null} id="quiz" iconeDefaut="❓" gestion={gestion} loading={loading} onOpen={() => router.push(quizUnique ? `/guides-blg/documents?espace=quiz&doc=${encodeURIComponent(quizUnique)}` : '/guides-blg/documents?espace=quiz')} />
      </BlocEntete>

      {/* Dépôt (administrateurs) */}
      {gestion && (
        <div
          style={dragOver ? s.dropOn : s.drop}
          onDragOver={(e) => {
            e.preventDefault()
            setDragOver(true)
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault()
            setDragOver(false)
            if (!busy) void deposer(e.dataTransfer.files)
          }}
        >
          <div style={{ flex: 1, minWidth: 240 }}>
            <div style={{ fontWeight: 600, color: tc('#ffffff') }}>Déposer un chapitre</div>
            <div style={s.muted}>
              Glissez ici un ou plusieurs fichiers CHAPITRE-xxx.html, tels quels. Un chapitre déjà publié (même nom de fichier) est remplacé par la nouvelle version.
            </div>
            {busy && <div style={{ ...s.muted, color: tc('#8FC7DA'), marginTop: 6 }}>{busy}</div>}
          </div>
          <input
            ref={fileInput}
            type="file"
            accept=".html,.htm,text/html"
            multiple
            style={{ display: 'none' }}
            onChange={(e) => {
              void deposer(e.target.files)
              e.target.value = ''
            }}
          />
          <button type="button" style={s.btnPrimary} disabled={Boolean(busy)} onClick={() => fileInput.current?.click()}>
            {busy ? 'Dépôt en cours…' : 'Choisir un fichier'}
          </button>
        </div>
      )}

      {/* Fenêtre flottante : modes opératoires du chapitre */}
      {guideOuvert && degradeOuvert && (
        <div style={s.overlay} onClick={() => setOuvert(null)}>
          <div style={s.modal} onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={guideOuvert.titre}>
            <div style={{ ...s.modalHead, background: `linear-gradient(120deg, ${degradeOuvert[0]}, ${degradeOuvert[1]})` }}>
              <div style={s.modalIcon}>{iconeGuide(guideOuvert.slug, guideOuvert.titre, guideOuvert.icone)}</div>
              <div style={{ minWidth: 0 }}>
                <h2 style={s.modalTitle}>{guideOuvert.titre}</h2>
                <div style={{ fontSize: 13, color: 'rgba(255,255,255,0.8)' }}>
                  {guideOuvert.sous_titre ? `${guideOuvert.sous_titre} · ` : ''}
                  {guideOuvert.nb_modop} modes opératoires · {guideOuvert.nb_etapes} étapes · MAJ {new Date(guideOuvert.updated_at).toLocaleDateString('fr-FR')}
                </div>
              </div>
              <button type="button" style={{ ...s.btnPrimary, marginLeft: 'auto' }} onClick={() => naviguer(guideOuvert.slug)}>Ouvrir le guide complet</button>
              <button type="button" style={{ ...s.btnClose, marginLeft: 0 }} onClick={() => setOuvert(null)} aria-label="Fermer">×</button>
            </div>
            <div style={s.modalBody}>
              {modopsOuvert.length === 0 && <div style={s.muted}>Aucun mode opératoire détecté dans ce chapitre.</div>}
              {modopsOuvert.map((m) => (
                <div
                  key={m.id}
                  style={s.modop}
                  onClick={() => naviguer(guideOuvert.slug, m.id)}
                  onMouseEnter={(e) => (e.currentTarget.style.borderColor = tc('#A6A181'))}
                  onMouseLeave={(e) => (e.currentTarget.style.borderColor = tc('rgba(255,255,255,0.08)'))}
                >
                  <span style={s.modopNum}>{m.numero || '—'}</span>
                  <div style={{ minWidth: 0 }}>
                    <div style={s.modopTitle}>{m.titre}</div>
                    {m.resume && <div style={s.modopResume}>{m.resume}</div>}
                  </div>
                  <span style={s.modopCount}>{m.nb_etapes} étape{m.nb_etapes > 1 ? 's' : ''} ›</span>
                </div>
              ))}
            </div>
            {gestion && (
              <div style={s.modalFoot}>
                <button type="button" style={s.btn} disabled={Boolean(busy)} onClick={() => void definirLien(guideOuvert)}>
                  {guideOuvert.source_url ? 'Lien Teams…' : '+ Lien Teams'}
                </button>
                {guideOuvert.source_url && (
                  <button type="button" style={s.btnPrimary} disabled={Boolean(busy)} onClick={() => void mettreAJour([guideOuvert])}>
                    {busy ? 'Mise à jour…' : '⟳ Mettre à jour'}
                  </button>
                )}
                <button type="button" style={s.btn} onClick={() => void modifier(guideOuvert)}>Titre / ordre / icône</button>
                <button type="button" style={s.btn} onClick={() => void basculerActif(guideOuvert)}>{guideOuvert.actif ? 'Masquer' : 'Publier'}</button>
                <button type="button" style={s.btnDanger} disabled={Boolean(busy)} onClick={() => void supprimer(guideOuvert)}>Supprimer</button>
                <span style={{ ...s.muted, marginLeft: 'auto' }}>
                  {guideOuvert.fichier_origine ?? '—'} · v{guideOuvert.version} · {formatTaille(guideOuvert.taille_origine)} → {formatTaille(guideOuvert.taille_page)} · {guideOuvert.nb_images} images
                  {guideOuvert.updated_by ? ` · ${guideOuvert.updated_by}` : ''}
                </span>
                <div style={{ flexBasis: '100%', ...s.muted }}>
                  {busy ? (
                    <span style={{ color: tc('#8FC7DA') }}>{busy}</span>
                  ) : !guideOuvert.source_url && guideOuvert.source_verifie_at ? (
                    <>
                      {guideOuvert.source_message ?? 'Synchronisé'} · vérifié le{' '}
                      {new Date(guideOuvert.source_verifie_at).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
                    </>
                  ) : guideOuvert.source_url ? (
                    <>
                      Source Teams :{' '}
                      <a href={guideOuvert.source_url} target="_blank" rel="noreferrer" style={{ color: tc('#8FC7DA') }}>ouvrir le fichier ↗</a>
                      {guideOuvert.source_verifie_at
                        ? ` · vérifié le ${new Date(guideOuvert.source_verifie_at).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}`
                        : ''}
                      {guideOuvert.source_message ? ` — ${guideOuvert.source_message}` : ''}
                    </>
                  ) : (
                    'Pas encore synchronisé depuis le dossier OneDrive : le chapitre se met à jour par dépôt manuel.'
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

// ── Lecteur ────────────────────────────────────────────────────────────────
function Lecteur({
  guide,
  ancre,
  onRetour,
  onAncre,
}: {
  guide: GuideRow
  ancre: string | null
  onRetour: () => void
  onAncre: (ancre: string | null) => void
}) {
  const [source, setSource] = useState<{ key: string; html: string | null; urls: Map<string, string>; error: string | null } | null>(null)
  const [pleinEcran, setPleinEcran] = useState(false)
  const key = `${guide.prefixe}|${guide.version}`

  useEffect(() => {
    let active = true
    void (async () => {
      const bucket = supabase.storage.from(GUIDES_BUCKET)
      const { data: blob, error: dlErr } = await bucket.download(`${guide.prefixe}/index.html`)
      if (!active) return
      if (dlErr || !blob) {
        setSource({ key, html: null, urls: new Map(), error: `Chargement du guide : ${dlErr?.message ?? 'fichier introuvable'}` })
        return
      }
      const html = await blob.text()
      const noms = assetsReferences(html)
      const urls = new Map<string, string>()
      for (let i = 0; i < noms.length; i += 200) {
        const lot = noms.slice(i, i + 200)
        const { data: signes, error: sErr } = await bucket.createSignedUrls(lot.map((n) => `${guide.prefixe}/${n}`), GUIDES_URL_TTL)
        if (sErr) {
          if (active) setSource({ key, html: null, urls, error: `Images du guide : ${sErr.message}` })
          return
        }
        ;(signes ?? []).forEach((r, j) => {
          if (r.signedUrl) urls.set(lot[j], r.signedUrl)
        })
      }
      if (active) setSource({ key, html, urls, error: null })
    })()
    return () => {
      active = false
    }
  }, [guide.prefixe, key])

  const pret = source?.key === key ? source : null
  const srcDoc = useMemo(() => (pret?.html ? construireGuide(pret.html, pret.urls, ancre) : null), [pret, ancre])

  useEffect(() => {
    if (!pleinEcran) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPleinEcran(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [pleinEcran])

  const sommaire = guide.sommaire ?? []
  const modopCourant = ancre ? sommaire.find((m) => ancre === m.id || ancre.startsWith(`${m.id}-`))?.id ?? '' : ''

  const conteneur: React.CSSProperties = pleinEcran
    ? { position: 'fixed', inset: 0, zIndex: 1000, background: tc('#0B1220'), padding: 10, display: 'flex', flexDirection: 'column' }
    : { display: 'flex', flexDirection: 'column' }

  return (
    <div style={conteneur}>
      <div style={s.readerBar}>
        {!pleinEcran && (
          <button type="button" style={s.btn} onClick={onRetour}>← Tous les guides</button>
        )}
        <div style={{ fontFamily: '"Space Grotesk", system-ui, sans-serif', fontSize: 18, fontWeight: 700, color: tc('#ffffff') }}>
          {iconeGuide(guide.slug, guide.titre, guide.icone)} {guide.titre}
          {guide.sous_titre && <span style={{ ...s.muted, fontWeight: 400, marginLeft: 8 }}>{guide.sous_titre}</span>}
        </div>
        <div style={{ flex: 1 }} />
        {sommaire.length > 0 && (
          <select style={s.select} value={modopCourant} onChange={(e) => onAncre(e.target.value || null)} aria-label="Aller au mode opératoire">
            <option value="">Sommaire du chapitre</option>
            {sommaire.map((m) => (
              <option key={m.id} value={m.id}>{m.numero ? `${m.numero} — ` : ''}{m.titre}</option>
            ))}
          </select>
        )}
        <button type="button" style={s.btn} onClick={() => setPleinEcran((v) => !v)}>
          {pleinEcran ? 'Quitter le plein écran (Échap)' : 'Plein écran'}
        </button>
      </div>

      {pret?.error && <div style={s.error}>{pret.error}</div>}

      <div style={{ ...s.frameWrap, ...(pleinEcran ? { flex: 1 } : {}) }}>
        {srcDoc ? (
          <iframe
            key={`${key}|${ancre ?? ''}`}
            title={guide.titre}
            srcDoc={srcDoc}
            sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads"
            style={{ width: '100%', height: pleinEcran ? '100%' : 'calc(100vh - 190px)', minHeight: 480, border: 0, display: 'block', background: '#EFEFEA' }}
          />
        ) : !pret?.error ? (
          <div style={s.loading}>Chargement du guide…</div>
        ) : null}
      </div>
    </div>
  )
}
