'use client'

// ============================================================================
// app/guides-blg/documents/page.tsx — Guides BLG › Anti-sèches / Quiz — 21/12/2026
// ----------------------------------------------------------------------------
// Bibliothèque de documents synchronisée depuis un dossier OneDrive par la tâche du
// Mac (scripts/guides-blg-sync.ts, même tâche que les chapitres et la Formation) :
//  - ?espace=antiseches | quiz (table guides_blg_espaces) ;
//  - l'arborescence OneDrive est reprise (dossiers → sous-dossiers → documents),
//    navigation par fil d'Ariane, URL &dossier=<chemin relatif>, &doc=<chemin> ;
//  - tous les documents sont publiés : PDF et images s'affichent dans la page, une page
//    HTML (quiz interactif…) s'ouvre dans un cadre isolé, Word / Excel / PowerPoint via
//    la visionneuse Office en ligne (lien signé temporaire), le reste se télécharge ;
//  - recherche sur les noms de documents et de dossiers, tous niveaux confondus.
// Droits : lecture can_guides_blg (peut_lire_guides_blg) ; administration
//   (peut_gerer_guides_blg) : masquer / afficher le bloc, état de la synchronisation.
// 21/12/2026 (b) : espace Quiz — chaque quiz terminé est enregistré (score, réponses,
//   durée) et le bouton « 📊 Résultats » ouvre le panneau des résultats
//   (components/guides/QuizResultats.tsx, migration 20261221b_guides_blg_quiz_resultats.sql).
// Migration : 20261221a_guides_blg_espaces_documents.sql
// ============================================================================

import React, { Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { supabase } from '@/lib/supabaseClient'
import { themed, tc } from '@/lib/theme'
import { GUIDES_BUCKET, GUIDES_URL_TTL, formatTaille } from '@/lib/guidesBlg'
import { ResultatsQuiz, enregistrerResultatQuiz, injecterPontQuiz, lireMessageQuiz } from '@/components/guides/QuizResultats'

type EspaceRow = {
  espace: string
  titre: string
  sous_titre: string | null
  icone: string
  actif: boolean
  verifie_at: string | null
  message: string | null
  nb_fichiers: number
  nb_dossiers: number
}

type DocRow = {
  chemin: string
  dossier: string
  nom: string
  extension: string
  mime: string
  taille: number | null
  storage_path: string
  modifie_le: string | null
}

type SousDossier = { chemin: string; nom: string; nb: number; maj: string | null }

/** Couleurs de chaque bloc (alignées sur les pavés de /guides-blg). */
const ESPACE_COULEURS: Record<string, [string, string]> = {
  antiseches: ['#C1683C', '#7A3D1E'],
  quiz: ['#7A5EA8', '#4B3870'],
}

const DEGRADES: [string, string][] = [
  ['#2E6E66', '#173C3A'],
  ['#245A9E', '#173B6C'],
  ['#B08A3E', '#6E5420'],
  ['#3B7D4F', '#1F4A2C'],
  ['#7A5EA8', '#4B3870'],
  ['#B5643A', '#7A3D1E'],
]

const s = themed({
  page: { padding: '20px 24px 40px', color: '#F5F3EC', fontFamily: '"IBM Plex Sans", system-ui, sans-serif', minHeight: '100vh', background: '#0B1220' },
  header: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 16, marginBottom: 14 },
  headIcon: { fontSize: 36, width: 60, height: 60, borderRadius: 16, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  title: { margin: 0, fontFamily: '"Space Grotesk", system-ui, sans-serif', fontSize: 26, fontWeight: 700, letterSpacing: -0.3, color: '#ffffff' },
  subtitle: { margin: '4px 0 0', fontSize: 13, color: 'rgba(245,243,236,0.62)', lineHeight: 1.5 },
  crumbs: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6, marginBottom: 16, fontSize: 14 },
  crumb: { background: 'transparent', border: 'none', color: '#8FC7DA', cursor: 'pointer', padding: '2px 4px', fontSize: 14 },
  crumbCurrent: { color: '#ffffff', fontWeight: 600, padding: '2px 4px' },
  sep: { color: 'rgba(245,243,236,0.35)' },
  search: { flex: 1, minWidth: 220, maxWidth: 520, background: 'rgba(11,18,32,0.9)', color: '#F5F3EC', border: '1px solid rgba(166,161,129,0.55)', borderRadius: 12, padding: '11px 14px', fontSize: 15 },
  sectionTitle: { fontSize: 12, textTransform: 'uppercase', letterSpacing: 0.6, color: 'rgba(245,243,236,0.6)', fontWeight: 600, margin: '18px 0 10px' },
  folders: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 14 },
  folder: { position: 'relative', borderRadius: 16, padding: '16px 16px 14px', minHeight: 110, display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 6, cursor: 'pointer', color: '#ffffff', border: '1px solid rgba(255,255,255,0.10)', boxShadow: '0 6px 18px rgba(0,0,0,0.25)', textAlign: 'left' },
  folderIcon: { fontSize: 28, lineHeight: 1 },
  folderTitle: { fontFamily: '"Space Grotesk", system-ui, sans-serif', fontSize: 16, fontWeight: 700, color: '#ffffff', margin: 0, lineHeight: 1.3 },
  folderSub: { fontSize: 12, color: 'rgba(255,255,255,0.78)' },
  docs: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: 8 },
  doc: { display: 'flex', alignItems: 'center', gap: 12, padding: '11px 14px', borderRadius: 12, background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.08)', cursor: 'pointer', textAlign: 'left', color: '#F5F3EC' },
  docIcon: { fontSize: 24, width: 34, textAlign: 'center', flexShrink: 0 },
  docName: { fontSize: 14.5, fontWeight: 600, color: '#ffffff', wordBreak: 'break-word', lineHeight: 1.3 },
  docMeta: { fontSize: 12, color: 'rgba(245,243,236,0.55)', marginTop: 2 },
  muted: { fontSize: 12, color: 'rgba(245,243,236,0.5)' },
  btn: { background: 'rgba(255,255,255,0.08)', color: '#F5F3EC', border: '1px solid rgba(255,255,255,0.16)', borderRadius: 8, padding: '7px 12px', fontSize: 13, cursor: 'pointer', whiteSpace: 'nowrap' },
  btnPrimary: { background: '#A6A181', color: '#0B1220', border: '1px solid #A6A181', borderRadius: 8, padding: '8px 14px', fontSize: 13, fontWeight: 600, cursor: 'pointer', whiteSpace: 'nowrap' },
  error: { padding: '12px 14px', borderRadius: 10, background: 'rgba(193,104,60,0.15)', border: '1px solid rgba(193,104,60,0.5)', color: '#E07A4E', marginBottom: 16, fontSize: 13 },
  info: { padding: '10px 14px', borderRadius: 10, background: 'rgba(143,199,218,0.10)', border: '1px solid rgba(143,199,218,0.35)', color: '#8FC7DA', marginBottom: 16, fontSize: 13 },
  admin: { padding: '10px 14px', borderRadius: 10, background: 'rgba(166,161,129,0.10)', border: '1px solid rgba(166,161,129,0.35)', color: '#E8E4D2', marginBottom: 16, fontSize: 12.5, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 },
  readerBar: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, marginBottom: 10 },
  frameWrap: { borderRadius: 12, overflow: 'hidden', border: '1px solid rgba(255,255,255,0.12)', background: '#525659' },
  loading: { padding: 40, textAlign: 'center', color: '#C9CCCF', fontSize: 14 },
})

const trier = (a: string, b: string) => a.localeCompare(b, 'fr', { numeric: true, sensitivity: 'base' })
const sansExt = (nom: string) => nom.replace(/\.[^.]+$/, '')
const normaliser = (v: string) => v.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
const dansDossier = (d: string, dossier: string) => !dossier || d === dossier || d.startsWith(`${dossier}/`)
const dateCourte = (v: string | null) => (v ? new Date(v).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '—')

type Rendu = 'pdf' | 'image' | 'video' | 'html' | 'office' | 'texte' | 'telecharger'

function rendu(ext: string): Rendu {
  if (ext === 'pdf') return 'pdf'
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'].includes(ext)) return 'image'
  if (['mp4', 'm4v', 'mov', 'webm'].includes(ext)) return 'video'
  if (['html', 'htm'].includes(ext)) return 'html'
  if (['doc', 'docx', 'xls', 'xlsx', 'xlsm', 'ppt', 'pptx'].includes(ext)) return 'office'
  if (['txt', 'csv'].includes(ext)) return 'texte'
  return 'telecharger'
}

function iconeDoc(ext: string): string {
  if (ext === 'pdf') return '📕'
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'].includes(ext)) return '🖼️'
  if (['mp4', 'm4v', 'mov', 'webm'].includes(ext)) return '🎬'
  if (['html', 'htm'].includes(ext)) return '🧩'
  if (['doc', 'docx'].includes(ext)) return '📘'
  if (['xls', 'xlsx', 'xlsm', 'csv'].includes(ext)) return '📗'
  if (['ppt', 'pptx'].includes(ext)) return '📙'
  return '📄'
}

function libelleType(ext: string): string {
  const m: Record<string, string> = { pdf: 'PDF', docx: 'Word', doc: 'Word', xlsx: 'Excel', xls: 'Excel', xlsm: 'Excel', pptx: 'PowerPoint', ppt: 'PowerPoint', html: 'Page interactive', htm: 'Page interactive', mp4: 'Vidéo', mov: 'Vidéo', webm: 'Vidéo', m4v: 'Vidéo' }
  return m[ext] ?? (ext ? ext.toUpperCase() : 'Fichier')
}

export default function GuidesBlgDocumentsPage() {
  return (
    <Suspense fallback={<div style={s.page}><div style={s.muted}>Chargement…</div></div>}>
      <DocumentsContenu />
    </Suspense>
  )
}

function DocumentsContenu() {
  const router = useRouter()
  const params = useSearchParams()
  const espaceId = (params.get('espace') ?? 'antiseches').toLowerCase()
  const dossier = params.get('dossier') ?? ''
  const docChemin = params.get('doc')

  const [espace, setEspace] = useState<EspaceRow | null>(null)
  const [docs, setDocs] = useState<DocRow[]>([])
  const [gestion, setGestion] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [recherche, setRecherche] = useState('')
  const [voirResultats, setVoirResultats] = useState(false)
  const [versionRes, setVersionRes] = useState(0)

  useEffect(() => {
    let active = true
    void (async () => {
      const [esp, lignes, droit] = await Promise.all([
        supabase.from('guides_blg_espaces').select('espace, titre, sous_titre, icone, actif, verifie_at, message, nb_fichiers, nb_dossiers').eq('espace', espaceId).maybeSingle(),
        supabase.from('guides_blg_espaces_fichiers').select('chemin, dossier, nom, extension, mime, taille, storage_path, modifie_le').eq('espace', espaceId),
        supabase.rpc('peut_gerer_guides_blg'),
      ])
      if (!active) return
      if (esp.error) setError(`Lecture du bloc : ${esp.error.message}`)
      else if (lignes.error) setError(`Lecture des documents : ${lignes.error.message}`)
      else setError(null)
      setEspace((esp.data as EspaceRow | null) ?? null)
      setDocs(((lignes.data ?? []) as DocRow[]).sort((a, b) => trier(a.chemin, b.chemin)))
      setGestion(Boolean(droit.data))
      setLoading(false)
    })()
    return () => {
      active = false
    }
  }, [espaceId])

  const aller = (champs: { dossier?: string; doc?: string | null }) => {
    const p = new URLSearchParams()
    p.set('espace', espaceId)
    const d = champs.dossier ?? dossier
    if (d) p.set('dossier', d)
    if (champs.doc) p.set('doc', champs.doc)
    router.push(`/guides-blg/documents?${p.toString()}`)
  }

  const [c1, c2] = ESPACE_COULEURS[espaceId] ?? ['#245A9E', '#173B6C']
  const titre = espace?.titre ?? (espaceId === 'quiz' ? 'Quiz' : 'Anti-sèches')
  const icone = espace?.icone ?? (espaceId === 'quiz' ? '❓' : '📌')

  const q = normaliser(recherche.trim())
  const docOuvert = docChemin ? docs.find((d) => d.chemin === docChemin) ?? null : null

  const sousDossiers = useMemo<SousDossier[]>(() => {
    const map = new Map<string, SousDossier>()
    for (const d of docs) {
      if (!dansDossier(d.dossier, dossier) || d.dossier === dossier) continue
      const reste = dossier ? d.dossier.slice(dossier.length + 1) : d.dossier
      const nom = reste.split('/')[0]
      const chemin = dossier ? `${dossier}/${nom}` : nom
      const sd = map.get(chemin) ?? { chemin, nom, nb: 0, maj: null }
      sd.nb++
      if (d.modifie_le && (!sd.maj || d.modifie_le > sd.maj)) sd.maj = d.modifie_le
      map.set(chemin, sd)
    }
    return Array.from(map.values()).sort((a, b) => trier(a.nom, b.nom))
  }, [docs, dossier])

  const docsDossier = useMemo(() => docs.filter((d) => d.dossier === dossier), [docs, dossier])
  const trouves = useMemo(
    () => (q.length >= 2 ? docs.filter((d) => normaliser(d.chemin).includes(q)).slice(0, 200) : []),
    [docs, q],
  )

  const basculerActif = async () => {
    if (!espace) return
    const { error: e } = await supabase.from('guides_blg_espaces').update({ actif: !espace.actif }).eq('espace', espaceId)
    if (e) setError(`Mise à jour : ${e.message}`)
    else setEspace({ ...espace, actif: !espace.actif })
  }

  const morceaux = dossier ? dossier.split('/') : []

  return (
    <div style={s.page}>
      <div style={s.header}>
        {espaceId === 'antiseches' ? (
          // Logo « Antisèche BLG » (dossier OneDrive Antisèche, 21/12/2026)
          // eslint-disable-next-line @next/next/no-img-element
          <img src="/antiseches-logo.svg" alt="Antisèche BLG" style={{ height: 64, width: 'auto', background: '#ffffff', borderRadius: 14, padding: '4px 10px', flexShrink: 0 }} />
        ) : (
          <div style={{ ...s.headIcon, background: `linear-gradient(160deg, ${c1}, ${c2})` }}>{icone}</div>
        )}
        <div style={{ flex: 1, minWidth: 220 }}>
          <h1 style={s.title}>{titre}</h1>
          <p style={s.subtitle}>
            {espace?.sous_titre ?? 'Documents BLG'} — synchronisés depuis le dossier OneDrive « {titre} », arborescence comprise.
          </p>
        </div>
        {espaceId === 'quiz' && (
          <button type="button" style={voirResultats ? s.btnPrimary : s.btn} onClick={() => setVoirResultats((v) => !v)}>
            📊 {voirResultats ? 'Masquer les résultats' : 'Résultats'}
          </button>
        )}
        <button type="button" style={s.btn} onClick={() => router.push('/guides-blg')}>← Guide utilisateur BLG</button>
      </div>

      {espaceId === 'quiz' && voirResultats && <ResultatsQuiz quizChemin={null} version={versionRes} />}

      {error && <div style={s.error}>{error}</div>}

      {gestion && espace && (
        <div style={s.admin}>
          <span>
            <b>Synchronisation :</b> {espace.verifie_at ? `dernier passage le ${new Date(espace.verifie_at).toLocaleString('fr-FR')}` : 'jamais passée (mettre à jour le script sur le Mac)'}
            {espace.message ? ` — ${espace.message}` : ''}
          </span>
          <span style={{ flex: 1 }} />
          <button type="button" style={s.btn} onClick={() => void basculerActif()}>
            {espace.actif ? 'Masquer ce bloc aux utilisateurs' : 'Afficher ce bloc aux utilisateurs'}
          </button>
        </div>
      )}

      {docOuvert ? (
        <Lecteur
          doc={docOuvert}
          quiz={espaceId === 'quiz'}
          onResultat={() => setVersionRes((v) => v + 1)}
          onRetour={() => (docs.length === 1 ? router.push('/guides-blg') : aller({ doc: null }))}
        />
      ) : (
        <>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', marginBottom: 12 }}>
            <input
              style={s.search}
              value={recherche}
              placeholder={`Rechercher dans ${titre.toLowerCase()} (nom de document ou de dossier)`}
              onChange={(e) => setRecherche(e.target.value)}
              aria-label="Rechercher un document"
            />
            {recherche && <button type="button" style={s.btn} onClick={() => setRecherche('')}>Effacer</button>}
            <span style={s.muted}>
              {docs.length} document{docs.length > 1 ? 's' : ''}
              {espace?.verifie_at ? ` · synchro ${dateCourte(espace.verifie_at)}` : ''}
            </span>
          </div>

          {!q && (
            <div style={s.crumbs}>
              <button type="button" style={dossier ? s.crumb : s.crumbCurrent} onClick={() => aller({ dossier: '' })}>{espaceId === 'antiseches' ? '📌' : icone} {titre}</button>
              {morceaux.map((m, i) => {
                const chemin = morceaux.slice(0, i + 1).join('/')
                const dernier = i === morceaux.length - 1
                return (
                  <React.Fragment key={chemin}>
                    <span style={s.sep}>›</span>
                    {dernier ? <span style={s.crumbCurrent}>{m}</span> : <button type="button" style={s.crumb} onClick={() => aller({ dossier: chemin })}>{m}</button>}
                  </React.Fragment>
                )
              })}
            </div>
          )}

          {loading ? (
            <div style={s.muted}>Chargement…</div>
          ) : q.length >= 2 ? (
            trouves.length ? (
              <div style={s.docs}>
                {trouves.map((d) => <CarteDoc key={d.chemin} doc={d} avecDossier onOpen={() => aller({ dossier: d.dossier, doc: d.chemin })} />)}
              </div>
            ) : (
              <div style={s.muted}>Aucun document ne correspond.</div>
            )
          ) : !docs.length ? (
            <div style={s.info}>
              Aucun document publié pour le moment.{' '}
              {espace?.message && gestion ? '' : 'Les documents déposés dans le dossier OneDrive apparaîtront ici après la prochaine synchronisation.'}
            </div>
          ) : (
            <>
              {sousDossiers.length > 0 && (
                <>
                  <div style={s.sectionTitle}>Dossiers</div>
                  <div style={s.folders}>
                    {sousDossiers.map((sd, i) => {
                      const [d1, d2] = DEGRADES[i % DEGRADES.length]
                      return (
                        <button
                          key={sd.chemin}
                          type="button"
                          style={{ ...s.folder, background: `linear-gradient(160deg, ${d1}, ${d2})` }}
                          onClick={() => aller({ dossier: sd.chemin })}
                          onMouseEnter={(e) => (e.currentTarget.style.transform = 'translateY(-2px)')}
                          onMouseLeave={(e) => (e.currentTarget.style.transform = 'none')}
                        >
                          <div style={s.folderIcon}>📂</div>
                          <h2 style={s.folderTitle}>{sd.nom}</h2>
                          <div style={s.folderSub}>{sd.nb} document{sd.nb > 1 ? 's' : ''}{sd.maj ? ` · maj ${dateCourte(sd.maj)}` : ''}</div>
                        </button>
                      )
                    })}
                  </div>
                </>
              )}
              {docsDossier.length > 0 && (
                <>
                  <div style={s.sectionTitle}>Documents</div>
                  <div style={s.docs}>
                    {docsDossier.map((d) => <CarteDoc key={d.chemin} doc={d} onOpen={() => aller({ doc: d.chemin })} />)}
                  </div>
                </>
              )}
            </>
          )}
        </>
      )}
    </div>
  )
}

function CarteDoc({ doc, onOpen, avecDossier }: { doc: DocRow; onOpen: () => void; avecDossier?: boolean }) {
  return (
    <button
      type="button"
      style={s.doc}
      onClick={onOpen}
      onMouseEnter={(e) => (e.currentTarget.style.borderColor = tc('#A6A181'))}
      onMouseLeave={(e) => (e.currentTarget.style.borderColor = tc('rgba(255,255,255,0.08)'))}
    >
      <div style={s.docIcon}>{iconeDoc(doc.extension)}</div>
      <div style={{ minWidth: 0 }}>
        <div style={s.docName}>{sansExt(doc.nom)}</div>
        <div style={s.docMeta}>
          {libelleType(doc.extension)} · {formatTaille(doc.taille)} · {dateCourte(doc.modifie_le)}
          {avecDossier && doc.dossier ? ` · ${doc.dossier}` : ''}
        </div>
      </div>
    </button>
  )
}

// ── Lecteur ────────────────────────────────────────────────────────────────
function Lecteur({ doc, onRetour, quiz = false, onResultat }: { doc: DocRow; onRetour: () => void; quiz?: boolean; onResultat?: () => void }) {
  const cadreQuiz = useRef<HTMLIFrameElement | null>(null)
  const [enregistrement, setEnregistrement] = useState<{ ok: boolean; texte: string } | null>(null)
  const [urls, setUrls] = useState<{ key: string; voir: string | null; telecharger: string | null; html: string | null; texte: string | null; error: string | null } | null>(null)
  const [pleinEcran, setPleinEcran] = useState(false)
  const key = doc.storage_path
  const mode = rendu(doc.extension)

  useEffect(() => {
    let active = true
    void (async () => {
      const bucket = supabase.storage.from(GUIDES_BUCKET)
      const [voir, tel] = await Promise.all([
        bucket.createSignedUrl(doc.storage_path, GUIDES_URL_TTL),
        bucket.createSignedUrl(doc.storage_path, GUIDES_URL_TTL, { download: doc.nom }),
      ])
      let html: string | null = null
      let texte: string | null = null
      let err = voir.error ?? tel.error ? `Ouverture du document : ${(voir.error ?? tel.error)?.message}` : null
      if (!err && (mode === 'html' || mode === 'texte')) {
        const { data, error } = await bucket.download(doc.storage_path)
        if (error || !data) err = `Lecture du document : ${error?.message ?? 'vide'}`
        else if (mode === 'html') html = await data.text()
        else texte = await data.text()
      }
      if (!active) return
      setUrls({ key, voir: voir.data?.signedUrl ?? null, telecharger: tel.data?.signedUrl ?? null, html, texte, error: err })
    })()
    return () => {
      active = false
    }
  }, [doc.storage_path, doc.nom, key, mode])

  // Quiz : résultat transmis par le pont injecté dans la page (écran « Votre score »).
  useEffect(() => {
    if (!quiz || mode !== 'html') return
    const surMessage = (e: MessageEvent) => {
      if (!cadreQuiz.current || e.source !== cadreQuiz.current.contentWindow) return
      const r = lireMessageQuiz(e.data)
      if (!r) return
      const version = doc.storage_path.split('/').pop()?.replace(/\.[^.]+$/, '') ?? null
      void enregistrerResultatQuiz(doc.chemin, version, r).then((err) => {
        setEnregistrement(
          err
            ? { ok: false, texte: `Résultat non enregistré : ${err}` }
            : { ok: true, texte: `Résultat enregistré : ${r.score} / ${r.total}.` },
        )
        if (!err) onResultat?.()
      })
    }
    window.addEventListener('message', surMessage)
    return () => window.removeEventListener('message', surMessage)
  }, [quiz, mode, doc.chemin, doc.storage_path, onResultat])

  useEffect(() => {
    if (!pleinEcran) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPleinEcran(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [pleinEcran])

  const pret = urls?.key === key ? urls : null
  const hauteur = pleinEcran ? '100%' : 'calc(100vh - 190px)'
  const conteneur: React.CSSProperties = pleinEcran
    ? { position: 'fixed', inset: 0, zIndex: 1000, background: tc('#0B1220'), padding: 10, display: 'flex', flexDirection: 'column' }
    : { display: 'flex', flexDirection: 'column' }

  let contenu: React.ReactNode = null
  if (pret?.voir) {
    if (mode === 'pdf')
      contenu = <iframe key={pret.voir} title={doc.nom} src={pret.voir} style={{ width: '100%', height: hauteur, minHeight: 480, border: 0, display: 'block', background: '#525659' }} />
    else if (mode === 'image')
      contenu = (
        <div style={{ background: '#1B2333', display: 'flex', justifyContent: 'center', padding: 12, height: pleinEcran ? '100%' : undefined, overflow: 'auto' }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={pret.voir} alt={doc.nom} style={{ maxWidth: '100%', maxHeight: pleinEcran ? '100%' : 'calc(100vh - 220px)', objectFit: 'contain' }} />
        </div>
      )
    else if (mode === 'video')
      contenu = <video src={pret.voir} controls controlsList="nodownload" style={{ width: '100%', maxHeight: pleinEcran ? '100%' : 'calc(100vh - 200px)', background: '#000', display: 'block' }} />
    else if (mode === 'html' && pret.html !== null)
      contenu = (
        <iframe
          ref={cadreQuiz}
          title={doc.nom}
          srcDoc={quiz ? injecterPontQuiz(pret.html) : pret.html}
          sandbox="allow-scripts allow-forms allow-popups allow-modals"
          style={{ width: '100%', height: hauteur, minHeight: 480, border: 0, display: 'block', background: '#ffffff' }}
        />
      )
    else if (mode === 'office')
      contenu = (
        <iframe
          key={pret.voir}
          title={doc.nom}
          src={`https://view.officeapps.live.com/op/embed.aspx?src=${encodeURIComponent(pret.voir)}`}
          style={{ width: '100%', height: hauteur, minHeight: 480, border: 0, display: 'block', background: '#ffffff' }}
        />
      )
    else if (mode === 'texte' && pret.texte !== null)
      contenu = <pre style={{ margin: 0, padding: 16, background: '#ffffff', color: '#1B2333', maxHeight: hauteur, overflow: 'auto', whiteSpace: 'pre-wrap', fontSize: 13 }}>{pret.texte}</pre>
    else
      contenu = (
        <div style={{ ...s.loading, background: '#1B2333' }}>
          Ce type de document ({libelleType(doc.extension)}) ne s’affiche pas dans le compagnon.{' '}
          {pret.telecharger && <a href={pret.telecharger} style={{ color: '#8FC7DA' }}>Le télécharger</a>}
        </div>
      )
  } else if (!pret?.error) contenu = <div style={s.loading}>Chargement du document…</div>

  return (
    <div style={conteneur}>
      <div style={s.readerBar}>
        {!pleinEcran && <button type="button" style={s.btn} onClick={onRetour}>← Retour au dossier</button>}
        <div style={{ fontFamily: '"Space Grotesk", system-ui, sans-serif', fontSize: 18, fontWeight: 700, color: tc('#ffffff'), minWidth: 0 }}>
          {iconeDoc(doc.extension)} {sansExt(doc.nom)}
          <span style={{ ...s.muted, fontWeight: 400, marginLeft: 8 }}>{libelleType(doc.extension)} · {formatTaille(doc.taille)}</span>
        </div>
        <div style={{ flex: 1 }} />
        {pret?.voir && mode !== 'html' && (
          <a href={pret.voir} target="_blank" rel="noopener noreferrer" style={{ ...s.btn, textDecoration: 'none' }}>Nouvel onglet ↗</a>
        )}
        {pret?.telecharger && <a href={pret.telecharger} style={{ ...s.btnPrimary, textDecoration: 'none' }}>Télécharger</a>}
        <button type="button" style={s.btn} onClick={() => setPleinEcran((v) => !v)}>
          {pleinEcran ? 'Quitter le plein écran (Échap)' : 'Plein écran'}
        </button>
      </div>
      {pret?.error && <div style={s.error}>{pret.error}</div>}
      {quiz && mode === 'html' && (
        <div style={enregistrement && !enregistrement.ok ? s.error : s.info}>
          {enregistrement ? enregistrement.texte : 'Votre résultat sera enregistré à la fin du quiz (écran « Votre score »).'}
        </div>
      )}
      {mode === 'office' && pret?.voir && (
        <div style={{ ...s.muted, marginBottom: 6 }}>Aperçu par la visionneuse Office en ligne — en cas d’affichage vide, utilisez « Télécharger ».</div>
      )}
      <div style={{ ...s.frameWrap, ...(pleinEcran ? { flex: 1 } : {}) }}>{contenu}</div>
    </div>
  )
}
