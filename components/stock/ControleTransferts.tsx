'use client'

// ============================================================================
// components/stock/ControleTransferts.tsx — « Contrôle des transferts agence » (07/12/2026)
// Déplacé de app/stock/controle-transferts/page.tsx le 24/12/2026 : partagé avec la page bis.
// ----------------------------------------------------------------------------
// Demandé par Arnaud : écran d'aide à la décision sur les transferts de stock FMS → agence
// demandés par les agences (pour leur stock ou pour servir leurs commandes clients).
// Entrée : PDF SAGE « Mouvement de transfert » (lu en texte dans le navigateur), PDF scanné,
// capture d'écran ou photo (lecture IA, /api/stock/transferts/lire), ou liste collée
// « REF QTE ». SAGE imprime chaque article deux fois (−Q sortie FMS, +Q entrée transit) :
// seule la ligne positive est gardée (lib/transfertsImport.ts).
// Pour chaque référence (RPC get_controle_transfert, migration
// 20261207d_controle_transferts_agence.sql) :
//   - quantité demandée ;
//   - FMS : dispo immédiate ou date de première dispo (stock − PL, projeté avec les CDC FMS
//     à leur date de livraison et les CDF FMS à leur date de réception ; point bas à partir
//     de la date), stock / PL, prochaine réception, CDC à livrer depuis FMS (horizon / total) ;
//   - agence : stock dispo (stock − PL), transit, MIN / MAX, CDC à livrer depuis le dépôt de
//     l'agence (horizon / total, détail des commandes), besoin commandes = CDC à l'horizon
//     non couvertes par le stock agence ;
//   - décision proposée : À servir / Servir partiellement / À arbitrer / À reporter.
// (07/12, suite) Côté agence, entre parenthèses : commandes clients de l'agence au départ de FMS
// (agence du représentant du client). Sans dispo immédiate (référence en allocation), la quantité
// proposée est limitée au besoin des commandes de l'agence : le réassort n'est pas servi.
// « Transfert déjà saisi dans SAGE » (coché par défaut) : la quantité a déjà quitté FMS pour
// le dépôt de transit ; elle est réintégrée au stock FMS pour juger la dispo (dans la limite du
// stock transit de l'agence) et affichée « réservée par le transfert » : côté FMS comme
// potentiellement dispo pour couvrir le transfert, côté agence comme partie du transit.
// Droit : can_appro (bloc Stocks & logistique, lib/navigation.ts).
// (10/12/2026) Clic sur une référence : fiche article de l'écran Stock dans une fenêtre
// flottante (components/stock/StockArticles.tsx), ← → pour passer aux références affichées.
// ============================================================================

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import ExcelJS from 'exceljs'
import { supabase } from '@/lib/supabaseClient'
import { themed, tc } from '@/lib/theme'
import {
  depotAgenceDepuisLibelle,
  imageVersDataUrl,
  lireImagesTransfert,
  lirePdfTransfert,
  pdfEnImages,
  texteVersLignes,
  type EnteteTransfert,
  type LigneTransfert,
  type TransfertLu,
} from '@/lib/transfertsImport'
import { ArticleDetail, FenetreArticle } from '@/components/stock/StockArticles'

// ── Types ────────────────────────────────────────────────────────────────────
type Depot = { code: string; depot: string; transit_code: string | null; transit_depot: string | null }
type Verdict = 'VALIDER' | 'PARTIEL' | 'ARBITRER' | 'REPORTER' | 'INCONNUE'
type Motif = 'CDC' | 'MIXTE' | 'MIN' | 'REASSORT'

type Ligne = {
  ref: string
  ordre: number
  connue: boolean
  designation: string | null
  famille: string | null
  famille_macro: string | null
  sommeil: boolean
  arret_appro: boolean
  ref_remplacante: string | null
  qte: number
  stock_fms: number
  pl_fms: number
  /** Quantité réservée par le transfert : déjà sortie de FMS vers le transit de l'agence. */
  qte_reservee: number
  dispo_fms: number | null
  dispo_immediate: boolean
  qte_livrable_maintenant: number
  qte_proposee: number
  qte_non_servie: number
  cdc_agence_fms_mois: number
  cdc_agence_fms_total: number
  nb_cdc_agence_fms: number
  date_dispo: string | null
  prochaine_reception: string | null
  prochaine_reception_qte: number | null
  cdf_fms_total: number
  cdc_fms_mois: number
  cdc_fms_total: number
  stock_agence: number
  pl_agence: number
  stock_agence_dispo: number
  min_agence: number
  max_agence: number
  stock_transit: number
  cdc_agence_mois: number
  cdc_agence_total: number
  nb_cdc_agence: number
  besoin_cdc_mois: number
  verdict: Verdict
  motif: Motif
}

type CdcAgence = { ref: string; piece: string; tiers: string | null; client: string | null; date_livraison: string | null; qte: number; dans_horizon: boolean; depart_fms: boolean }

type Resultat = {
  depot_code: string
  depot: string
  transit_code: string | null
  transit_depot: string | null
  reintegrer: boolean
  horizon_jours: number
  date_calcul: string
  stock_maj: string | null
  lignes: Ligne[]
  cdc_agence: CdcAgence[]
}

// ── Constantes ───────────────────────────────────────────────────────────────
const VERDICTS: Record<Verdict, { label: string; color: string; bg: string; hint: string }> = {
  VALIDER: { label: 'À servir', color: '#7FC79A', bg: 'rgba(127,199,154,0.18)', hint: 'FMS peut fournir toute la quantité aujourd’hui sans mettre en retard ses propres commandes clients ni compter sur une réception future.' },
  PARTIEL: { label: 'Servir partiellement', color: '#E0A961', bg: 'rgba(224,169,97,0.22)', hint: 'Pas de dispo immédiate pour toute la demande (référence en allocation) : seul le besoin des commandes clients de l’agence est servi, dans la limite de la dispo du jour ; le réassort n’est pas servi.' },
  ARBITRER: { label: 'À arbitrer', color: '#E07A4E', bg: 'rgba(224,122,78,0.28)', hint: 'L’agence a des commandes clients à livrer dans l’horizon, mais FMS n’a pas de dispo aujourd’hui : la servir retarderait des commandes FMS. Arbitrer entre clients, chercher une substitution ou attendre la réception.' },
  REPORTER: { label: 'À reporter', color: '#C1683C', bg: 'rgba(193,104,60,0.30)', hint: 'Réassort de stock agence sans commande client à l’horizon, alors que FMS n’a pas de dispo immédiate pour la demande (référence en allocation) : reporter à la date de première dispo.' },
  INCONNUE: { label: 'Réf. inconnue', color: '#9AA3B5', bg: 'rgba(154,163,181,0.16)', hint: 'Référence absente du catalogue : vérifier la lecture.' },
}
const VERDICT_ORDRE: Verdict[] = ['ARBITRER', 'REPORTER', 'PARTIEL', 'VALIDER', 'INCONNUE']

const MOTIFS: Record<Motif, { label: string; hint: string }> = {
  CDC: { label: 'Commandes clients', hint: 'Toute la quantité demandée sert des commandes clients de l’agence à livrer dans l’horizon, non couvertes par son stock.' },
  MIXTE: { label: 'Commandes + réassort', hint: 'Une partie sert des commandes clients de l’agence à l’horizon, le reste regarnit son stock.' },
  MIN: { label: 'Réassort sous MIN', hint: 'Pas de commande client non couverte à l’horizon, mais le stock agence après commandes passe sous son MIN.' },
  REASSORT: { label: 'Réassort stock', hint: 'Pas de commande client non couverte à l’horizon : réassort du stock agence.' },
}

const HORIZONS = [15, 30, 45, 60]

// ── Utilitaires ──────────────────────────────────────────────────────────────
const nf0 = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 })

function num(v: unknown): number {
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) ? n : 0
}

function fmtDate(v: string | null | undefined, annee = true): string {
  if (!v) return '—'
  const d = new Date(v.length <= 10 ? `${v}T00:00:00` : v)
  if (Number.isNaN(d.getTime()) || d.getFullYear() < 1900) return '—'
  return d.toLocaleDateString('fr-FR', annee ? undefined : { day: '2-digit', month: '2-digit' })
}

function fmtDateTime(v: string | null | undefined): string {
  if (!v) return '—'
  const d = new Date(v)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
}

function estAujourdhui(v: string | null): boolean {
  if (!v) return false
  const d = new Date(`${v.slice(0, 10)}T00:00:00`)
  const t = new Date()
  return d.getFullYear() === t.getFullYear() && d.getMonth() === t.getMonth() && d.getDate() === t.getDate()
}

function lignesVersTexte(lignes: LigneTransfert[]): string {
  return lignes.map((l) => `${l.ref}\t${nf0.format(l.qte).replace(/\s/g, '')}`).join('\n')
}

// ── Styles ───────────────────────────────────────────────────────────────────
const s = themed({
  page: { padding: '20px 24px 48px', color: '#F5F3EC', fontFamily: '"IBM Plex Sans", system-ui, sans-serif', minHeight: '100vh', background: '#0B1220' },
  header: { display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', justifyContent: 'space-between', gap: 16, marginBottom: 18 },
  title: { margin: 0, fontFamily: '"Space Grotesk", system-ui, sans-serif', fontSize: 26, fontWeight: 700, letterSpacing: -0.3, color: '#ffffff' },
  subtitle: { margin: '6px 0 0', fontSize: 13, color: 'rgba(245,243,236,0.62)', maxWidth: 920, lineHeight: 1.5 },
  fresh: { fontSize: 12, color: 'rgba(245,243,236,0.55)', fontFamily: '"IBM Plex Mono", monospace', textAlign: 'right', lineHeight: 1.6 },
  grid: { display: 'grid', gridTemplateColumns: 'minmax(320px, 420px) 1fr', gap: 16, alignItems: 'start' },
  card: { borderRadius: 14, background: 'rgba(255,255,255,0.035)', border: '1px solid rgba(255,255,255,0.08)', overflow: 'hidden' },
  cardHead: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '12px 16px', borderBottom: '1px solid rgba(255,255,255,0.08)' },
  cardTitle: { margin: 0, fontSize: 15, fontWeight: 600, color: '#ffffff', fontFamily: '"Space Grotesk", system-ui, sans-serif' },
  cardBody: { padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 12 },
  drop: { border: '2px dashed rgba(166,161,129,0.55)', borderRadius: 12, padding: '18px 14px', textAlign: 'center', cursor: 'pointer', fontSize: 13, color: 'rgba(245,243,236,0.75)', lineHeight: 1.5 },
  dropOn: { border: '2px dashed #A6A181', borderRadius: 12, padding: '18px 14px', textAlign: 'center', cursor: 'pointer', fontSize: 13, color: '#ffffff', background: 'rgba(166,161,129,0.16)', lineHeight: 1.5 },
  label: { fontSize: 11, textTransform: 'uppercase', letterSpacing: 0.6, color: 'rgba(245,243,236,0.55)' },
  input: { background: 'rgba(11,18,32,0.9)', color: '#F5F3EC', border: '1px solid rgba(255,255,255,0.16)', borderRadius: 8, padding: '7px 10px', fontSize: 13 },
  textarea: { background: 'rgba(11,18,32,0.9)', color: '#F5F3EC', border: '1px solid rgba(255,255,255,0.16)', borderRadius: 8, padding: '8px 10px', fontSize: 12, fontFamily: '"IBM Plex Mono", monospace', minHeight: 180, resize: 'vertical', width: '100%', boxSizing: 'border-box' },
  btn: { background: 'rgba(255,255,255,0.08)', color: '#F5F3EC', border: '1px solid rgba(255,255,255,0.16)', borderRadius: 8, padding: '7px 12px', fontSize: 13, cursor: 'pointer' },
  btnPrimary: { background: '#A6A181', color: '#0B1220', border: '1px solid #A6A181', borderRadius: 8, padding: '8px 14px', fontSize: 13, fontWeight: 600, cursor: 'pointer' },
  seg: { display: 'inline-flex', borderRadius: 8, overflow: 'hidden', border: '1px solid rgba(255,255,255,0.16)' },
  segBtn: { background: 'transparent', color: 'rgba(245,243,236,0.75)', border: 'none', padding: '6px 10px', fontSize: 12, cursor: 'pointer' },
  segBtnOn: { background: 'rgba(166,161,129,0.28)', color: '#ffffff', border: 'none', padding: '6px 10px', fontSize: 12, cursor: 'pointer', fontWeight: 600 },
  entete: { display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '4px 12px', fontSize: 12, padding: '10px 12px', borderRadius: 10, background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.08)' },
  kpis: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10, padding: '12px 16px 4px' },
  kpi: { padding: '10px 12px', borderRadius: 12, background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.08)', cursor: 'pointer' },
  kpiLabel: { fontSize: 11, textTransform: 'uppercase', letterSpacing: 0.5, fontWeight: 600 },
  kpiValue: { fontSize: 22, fontWeight: 700, color: '#ffffff', fontFamily: '"Space Grotesk", system-ui, sans-serif', marginTop: 2 },
  kpiSub: { fontSize: 12, color: 'rgba(245,243,236,0.55)', marginTop: 2 },
  scroll: { overflowX: 'auto' },
  table: { width: '100%', borderCollapse: 'collapse', fontSize: 13 },
  th: { position: 'sticky', top: 0, background: '#101A2E', color: 'rgba(245,243,236,0.7)', fontWeight: 600, fontSize: 11, textTransform: 'uppercase', letterSpacing: 0.4, padding: '8px 10px', textAlign: 'left', borderBottom: '1px solid rgba(255,255,255,0.1)', whiteSpace: 'nowrap' },
  thNum: { position: 'sticky', top: 0, background: '#101A2E', color: 'rgba(245,243,236,0.7)', fontWeight: 600, fontSize: 11, textTransform: 'uppercase', letterSpacing: 0.4, padding: '8px 10px', textAlign: 'right', borderBottom: '1px solid rgba(255,255,255,0.1)', whiteSpace: 'nowrap' },
  thGroup: { background: '#0E1729', color: 'rgba(245,243,236,0.85)', fontWeight: 700, fontSize: 11, textTransform: 'uppercase', letterSpacing: 0.6, padding: '6px 10px', textAlign: 'center', borderBottom: '1px solid rgba(255,255,255,0.1)' },
  td: { padding: '8px 10px', borderBottom: '1px solid rgba(255,255,255,0.06)', verticalAlign: 'top' },
  tdNum: { padding: '8px 10px', borderBottom: '1px solid rgba(255,255,255,0.06)', textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', verticalAlign: 'top' },
  big: { fontSize: 15, fontWeight: 700, color: '#ffffff' },
  small: { display: 'block', fontSize: 11, color: 'rgba(245,243,236,0.55)', marginTop: 2 },
  mono: { fontFamily: '"IBM Plex Mono", monospace', fontSize: 12 },
  muted: { color: 'rgba(245,243,236,0.5)', fontSize: 12 },
  badge: { display: 'inline-block', padding: '2px 8px', borderRadius: 999, fontSize: 11, fontWeight: 700, whiteSpace: 'nowrap' },
  tag: { display: 'inline-block', padding: '1px 6px', borderRadius: 6, fontSize: 10, fontWeight: 600, marginLeft: 6, background: 'rgba(224,169,97,0.22)', color: '#E0A961' },
  link: { color: '#8FC7DA', textDecoration: 'none', cursor: 'pointer', background: 'none', border: 'none', padding: 0, font: 'inherit' },
  error: { padding: '12px 14px', borderRadius: 10, background: 'rgba(193,104,60,0.15)', border: '1px solid rgba(193,104,60,0.5)', color: '#E07A4E', fontSize: 13 },
  info: { padding: '10px 14px', borderRadius: 10, background: 'rgba(143,199,218,0.10)', border: '1px solid rgba(143,199,218,0.35)', color: '#8FC7DA', fontSize: 13 },
  warn: { padding: '10px 14px', borderRadius: 10, background: 'rgba(224,169,97,0.12)', border: '1px solid rgba(224,169,97,0.45)', color: '#E0A961', fontSize: 13 },
  note: { fontSize: 12, color: 'rgba(245,243,236,0.55)', padding: '10px 16px 14px', lineHeight: 1.55 },
  empty: { padding: '40px 20px', textAlign: 'center', color: 'rgba(245,243,236,0.5)', fontSize: 14, lineHeight: 1.6 },
})

// ── Page ─────────────────────────────────────────────────────────────────────
export default function ControleTransfertsPage() {
  return (
    <Suspense fallback={<div style={s.page}>Chargement…</div>}>
      <ControleTransferts />
    </Suspense>
  )
}

function ControleTransferts() {
  const [depots, setDepots] = useState<Depot[]>([])
  const [depotCode, setDepotCode] = useState('')
  const [reintegrer, setReintegrer] = useState(true)
  const [horizon, setHorizon] = useState(30)
  const [texte, setTexte] = useState('')
  const [entete, setEntete] = useState<EnteteTransfert | null>(null)
  const [source, setSource] = useState<string | null>(null)
  const [lecture, setLecture] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [alerte, setAlerte] = useState<string | null>(null)
  const [erreur, setErreur] = useState<string | null>(null)
  const [calcul, setCalcul] = useState(false)
  const [resultat, setResultat] = useState<Resultat | null>(null)
  const [filtre, setFiltre] = useState<Verdict | null>(null)
  const [ouvertes, setOuvertes] = useState<Set<string>>(new Set())
  const [survol, setSurvol] = useState(false)
  // Fiche article (même fenêtre flottante que l'écran Stock)
  const [ficheRef, setFicheRef] = useState<string | null>(null)
  const [ficheHorizon, setFicheHorizon] = useState(6)
  const [ficheQte, setFicheQte] = useState('1')
  const fichierRef = useRef<HTMLInputElement | null>(null)

  // Dépôts agence
  useEffect(() => {
    let actif = true
    supabase.rpc('get_controle_transfert_depots').then(({ data, error }) => {
      if (!actif) return
      if (error) setErreur(`Dépôts : ${error.message}`)
      else setDepots((data ?? []) as Depot[])
    })
    return () => {
      actif = false
    }
  }, [])

  const depot = depots.find((d) => d.code === depotCode) ?? null

  // ── Contrôle ──────────────────────────────────────────────────────────────
  const controler = useCallback(
    async (opts?: { texte?: string; depotCode?: string; reintegrer?: boolean; horizon?: number }) => {
      const t = opts?.texte ?? texte
      const code = opts?.depotCode ?? depotCode
      const lignes = texteVersLignes(t)
      setErreur(null)
      if (!lignes.length) {
        setResultat(null)
        setErreur('Aucune ligne à contrôler : importer un transfert ou coller une liste « RÉFÉRENCE QUANTITÉ ».')
        return
      }
      if (!code) {
        setResultat(null)
        setErreur('Choisir le dépôt de l’agence qui demande le transfert.')
        return
      }
      setCalcul(true)
      const { data, error } = await supabase.rpc('get_controle_transfert', {
        p_depot_code: code,
        p_lignes: lignes.map((l, i) => ({ ref: l.ref, qte: l.qte, ordre: i + 1, designation: l.designation || null })),
        p_reintegrer: opts?.reintegrer ?? reintegrer,
        p_horizon_jours: opts?.horizon ?? horizon,
      })
      setCalcul(false)
      if (error) {
        setErreur(`Contrôle impossible : ${error.message}`)
        return
      }
      const r = data as Resultat
      r.lignes = (r.lignes ?? []).map((l) => ({
        ...l,
        qte: num(l.qte),
        stock_fms: num(l.stock_fms),
        pl_fms: num(l.pl_fms),
        qte_reservee: num(l.qte_reservee),
        dispo_fms: l.dispo_fms === null ? null : num(l.dispo_fms),
        qte_livrable_maintenant: num(l.qte_livrable_maintenant),
        qte_proposee: num(l.qte_proposee),
        qte_non_servie: num(l.qte_non_servie),
        cdc_agence_fms_mois: num(l.cdc_agence_fms_mois),
        cdc_agence_fms_total: num(l.cdc_agence_fms_total),
        nb_cdc_agence_fms: num(l.nb_cdc_agence_fms),
        prochaine_reception_qte: l.prochaine_reception_qte === null ? null : num(l.prochaine_reception_qte),
        cdf_fms_total: num(l.cdf_fms_total),
        cdc_fms_mois: num(l.cdc_fms_mois),
        cdc_fms_total: num(l.cdc_fms_total),
        stock_agence: num(l.stock_agence),
        pl_agence: num(l.pl_agence),
        stock_agence_dispo: num(l.stock_agence_dispo),
        min_agence: num(l.min_agence),
        max_agence: num(l.max_agence),
        stock_transit: num(l.stock_transit),
        cdc_agence_mois: num(l.cdc_agence_mois),
        cdc_agence_total: num(l.cdc_agence_total),
        nb_cdc_agence: num(l.nb_cdc_agence),
        besoin_cdc_mois: num(l.besoin_cdc_mois),
      }))
      r.cdc_agence = (r.cdc_agence ?? []).map((c) => ({ ...c, qte: num(c.qte), depart_fms: Boolean(c.depart_fms) }))
      setResultat(r)
      setFiltre(null)
      setOuvertes(new Set())
    },
    [texte, depotCode, reintegrer, horizon],
  )

  // ── Import : PDF SAGE, PDF scanné, captures / photos ─────────────────────
  const importer = useCallback(
    async (fichiers: File[]) => {
      const liste = fichiers.filter((f) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name) || f.type.startsWith('image/'))
      if (!liste.length) {
        setErreur('Fichier non pris en charge : déposer un PDF ou une image (capture d’écran, photo).')
        return
      }
      setErreur(null)
      setMessage(null)
      setAlerte(null)
      try {
        const lus: TransfertLu[] = []
        const images: string[] = []
        const nomsImages: string[] = []
        for (const f of liste) {
          const estPdf = f.type === 'application/pdf' || /\.pdf$/i.test(f.name)
          if (estPdf) {
            setLecture(`Lecture de ${f.name}…`)
            const t = await lirePdfTransfert(f)
            if (t) {
              lus.push(t)
              continue
            }
            setLecture(`${f.name} : PDF sans texte, préparation des pages pour la lecture IA…`)
            images.push(...(await pdfEnImages(f)))
            nomsImages.push(f.name)
          } else {
            images.push(await imageVersDataUrl(f, f.name))
            nomsImages.push(f.name || 'capture')
          }
        }
        let corrections: string[] = []
        if (images.length) {
          setLecture(`Lecture IA de ${images.length} image${images.length > 1 ? 's' : ''}… (quelques secondes par image)`)
          const t = await lireImagesTransfert(images, nomsImages.join(', '))
          // Rapprochement du catalogue (fautes de lecture), comme « Quand puis-je livrer ? ».
          const { data: resolu } = await supabase.rpc('ql_resoudre_references', {
            p_lignes: t.lignes.map((x) => ({ ref: x.ref, designation: x.designation || null, tronquee: false })),
          })
          if (Array.isArray(resolu)) {
            const r = resolu as { i: number; lu: string; ref: string; methode: string }[]
            t.lignes = t.lignes.map((x, k) => (r[k]?.ref ? { ...x, ref: r[k].ref } : x))
            corrections = r.filter((x) => x.methode !== 'EXACTE' && x.methode !== 'NON_TROUVEE' && x.lu !== x.ref).map((x) => `${x.lu} → ${x.ref}`)
          }
          lus.push(t)
        }
        setLecture(null)

        // Assemblage (plusieurs fichiers = quantités additionnées par référence).
        const m = new Map<string, LigneTransfert>()
        for (const t of lus) for (const l of t.lignes) {
          const cur = m.get(l.ref)
          if (cur) cur.qte += l.qte
          else m.set(l.ref, { ...l })
        }
        const lignes = Array.from(m.values())
        if (!lignes.length) {
          setErreur('Aucune ligne d’article positive trouvée dans le document.')
          return
        }
        const ent = lus.find((t) => t.entete.numero || t.entete.depot_destination)?.entete ?? null
        const nouveauTexte = lignesVersTexte(lignes)
        setTexte(nouveauTexte)
        setEntete(ent)
        setSource(lus.map((t) => t.source).join(', '))

        let code = depotCode
        const avert: string[] = []
        if (ent?.depot_destination) {
          const d = depotAgenceDepuisLibelle(ent.depot_destination, depots)
          if (d) code = d.code
          else avert.push(`dépôt destination « ${ent.depot_destination} » non reconnu : choisir le dépôt de l’agence`)
        }
        if (ent?.depot_origine && !/^FMS\b/i.test(ent.depot_origine.trim())) avert.push(`dépôt d’origine « ${ent.depot_origine} » : l’écran juge la dispo de FMS`)
        if (lus.length > 1) avert.push(`${lus.length} documents additionnés`)
        setDepotCode(code)
        const nbNeg = lus.reduce((a, t) => a + t.nbNegatives, 0)
        setMessage(
          [
            `${lignes.length} référence${lignes.length > 1 ? 's' : ''} lue${lignes.length > 1 ? 's' : ''}`,
            nbNeg ? `${nbNeg} ligne${nbNeg > 1 ? 's' : ''} négative${nbNeg > 1 ? 's' : ''} (sortie du dépôt d’origine) ignorée${nbNeg > 1 ? 's' : ''}` : null,
            corrections.length ? `références rapprochées du catalogue : ${corrections.join(', ')}` : null,
            images.length ? 'lecture IA : vérifier la liste' : null,
          ]
            .filter(Boolean)
            .join(' · '),
        )
        setAlerte(avert.length ? avert.join(' · ') : null)
        await controler({ texte: nouveauTexte, depotCode: code })
      } catch (e) {
        setLecture(null)
        setErreur(e instanceof Error ? e.message : 'Lecture du document impossible.')
      } finally {
        if (fichierRef.current) fichierRef.current.value = ''
      }
    },
    [depotCode, depots, controler],
  )

  // Capture collée n'importe où sur l'écran (hors zone de texte).
  useEffect(() => {
    function onPaste(e: ClipboardEvent) {
      const t = e.target as HTMLElement | null
      if (t && t.tagName === 'TEXTAREA') return
      if (ficheRef) return // fiche article ouverte : pas d'import du collage
      const fichiers = Array.from(e.clipboardData?.files || []).filter((f) => f.type.startsWith('image/') || f.type === 'application/pdf')
      if (fichiers.length) {
        e.preventDefault()
        void importer(fichiers)
      }
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [importer, ficheRef])

  // ── Agrégats ──────────────────────────────────────────────────────────────
  const lignes = useMemo(() => resultat?.lignes ?? [], [resultat])
  const parVerdict = useMemo(() => {
    const m = new Map<Verdict, { nb: number; qte: number }>()
    for (const l of lignes) {
      const c = m.get(l.verdict) ?? { nb: 0, qte: 0 }
      c.nb++
      c.qte += l.qte
      m.set(l.verdict, c)
    }
    return m
  }, [lignes])
  const affichees = useMemo(() => (filtre ? lignes.filter((l) => l.verdict === filtre) : lignes), [lignes, filtre])
  // Navigation ← → de la fiche article parmi les références affichées (connues de SAGE)
  const ficheListe = useMemo(() => affichees.filter((l) => l.connue), [affichees])
  const fichePos = ficheRef ? ficheListe.findIndex((l) => l.ref === ficheRef) : -1
  const ficheLigne = fichePos >= 0 ? ficheListe[fichePos] : null
  const ouvrirFiche = (l: Ligne | undefined) => { if (l) { setFicheRef(l.ref); setFicheQte(String(l.qte || 1)) } }
  const cdcParRef = useMemo(() => {
    const m = new Map<string, CdcAgence[]>()
    for (const c of resultat?.cdc_agence ?? []) {
      const a = m.get(c.ref) ?? []
      a.push(c)
      m.set(c.ref, a)
    }
    return m
  }, [resultat])
  const totalQte = lignes.reduce((a, l) => a + l.qte, 0)
  const totalLivrable = lignes.reduce((a, l) => a + l.qte_proposee, 0)

  const basculer = (ref: string) =>
    setOuvertes((prev) => {
      const n = new Set(prev)
      if (n.has(ref)) n.delete(ref)
      else n.add(ref)
      return n
    })

  // ── Export Excel ──────────────────────────────────────────────────────────
  const exporter = async () => {
    if (!resultat) return
    const wb = new ExcelJS.Workbook()
    wb.creator = 'CEGECLIM by A3C'
    const ws = wb.addWorksheet('Contrôle transfert')
    ws.addRow([
      'Contrôle des transferts agence',
      entete?.numero ? `Mouvement n° ${entete.numero}` : '',
      entete?.date ? `du ${entete.date}` : '',
      `Agence : ${resultat.depot}`,
      `Horizon : ${resultat.horizon_jours} j`,
      resultat.reintegrer ? 'Transfert déjà saisi dans SAGE (quantité réintégrée au stock FMS)' : 'Transfert non saisi dans SAGE',
      `Calcul : ${fmtDateTime(resultat.date_calcul)}`,
    ])
    const cols: [string, (l: Ligne) => unknown][] = [
      ['Référence', (l) => l.ref],
      ['Désignation', (l) => l.designation ?? ''],
      ['Famille macro', (l) => l.famille_macro ?? ''],
      ['Qté demandée', (l) => l.qte],
      ['Décision proposée', (l) => VERDICTS[l.verdict].label],
      ['Motif agence', (l) => MOTIFS[l.motif]?.label ?? ''],
      ['Dispo FMS immédiate', (l) => (l.dispo_immediate ? 'Oui' : 'Non')],
      ['Qté proposée', (l) => l.qte_proposee],
      ['Qté non servie', (l) => l.qte_non_servie],
      ['Qté dispo FMS maintenant', (l) => l.qte_livrable_maintenant],
      ['Date de première dispo FMS', (l) => (l.dispo_immediate ? 'Immédiate' : l.date_dispo ? fmtDate(l.date_dispo) : 'Aucune date')],
      ['Dispo FMS aujourd’hui (point bas)', (l) => l.dispo_fms ?? ''],
      ['Stock FMS', (l) => l.stock_fms],
      ['Réservé par le transfert (en transit)', (l) => l.qte_reservee],
      ['PL FMS', (l) => l.pl_fms],
      ['Prochaine réception FMS', (l) => fmtDate(l.prochaine_reception)],
      ['Qté prochaine réception', (l) => l.prochaine_reception_qte ?? ''],
      ['CDF FMS à recevoir', (l) => l.cdf_fms_total],
      [`CDC FMS à livrer ${resultat.horizon_jours} j`, (l) => l.cdc_fms_mois],
      ['CDC FMS à livrer total', (l) => l.cdc_fms_total],
      ['Stock agence', (l) => l.stock_agence],
      ['PL agence', (l) => l.pl_agence],
      ['Stock transit agence', (l) => l.stock_transit],
      ['MIN agence', (l) => l.min_agence],
      ['MAX agence', (l) => l.max_agence],
      [`CDC agence à livrer ${resultat.horizon_jours} j`, (l) => l.cdc_agence_mois],
      ['CDC agence à livrer total', (l) => l.cdc_agence_total],
      [`CDC agence départ FMS ${resultat.horizon_jours} j`, (l) => l.cdc_agence_fms_mois],
      ['CDC agence départ FMS total', (l) => l.cdc_agence_fms_total],
      ['Besoin commandes agence non couvert', (l) => l.besoin_cdc_mois],
      ['En sommeil', (l) => (l.sommeil ? 'Oui' : '')],
      ['Arrêt appro', (l) => (l.arret_appro ? 'Oui' : '')],
      ['Remplacée par', (l) => l.ref_remplacante ?? ''],
    ]
    const h = ws.addRow(cols.map((c) => c[0]))
    h.font = { bold: true }
    for (const l of lignes) ws.addRow(cols.map((c) => c[1](l)))
    ws.columns.forEach((c, i) => { c.width = i === 1 ? 46 : 16 })
    ws.views = [{ state: 'frozen', ySplit: 2, xSplit: 1 }]

    if (resultat.cdc_agence.length) {
      const wc = wb.addWorksheet('CDC agence')
      const hc = wc.addRow(['Référence', 'Départ', 'CDC', 'N° client', 'Client', 'Date de livraison', 'Qté à livrer', `Dans les ${resultat.horizon_jours} j`])
      hc.font = { bold: true }
      for (const c of resultat.cdc_agence) wc.addRow([c.ref, c.depart_fms ? 'FMS' : 'Agence', c.piece, c.tiers ?? '', c.client ?? '', fmtDate(c.date_livraison), c.qte, c.dans_horizon ? 'Oui' : ''])
      wc.columns.forEach((c, i) => { c.width = i === 4 ? 36 : 16 })
    }
    const buf = await wb.xlsx.writeBuffer()
    const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `controle_transfert_${entete?.numero || 'liste'}_${new Date().toISOString().slice(0, 10)}.xlsx`
    a.click()
    URL.revokeObjectURL(url)
  }

  // ── Rendu ─────────────────────────────────────────────────────────────────
  const nbLignesTexte = useMemo(() => texteVersLignes(texte).length, [texte])

  return (
    <div style={s.page}>
      <div style={s.header}>
        <div>
          <h1 style={s.title}>Contrôle des transferts agence</h1>
          <p style={s.subtitle}>
            Demande de transfert FMS → agence (PDF SAGE « Mouvement de transfert », capture d’écran ou liste) confrontée à la dispo de FMS et
            aux commandes clients à livrer depuis l’agence et depuis FMS, pour décider ligne par ligne ce qui part maintenant.
          </p>
        </div>
        {resultat && (
          <div style={s.fresh}>
            Calcul : {fmtDateTime(resultat.date_calcul)}
            <br />
            Stock SAGE : {fmtDateTime(resultat.stock_maj)}
          </div>
        )}
      </div>

      <div style={s.grid}>
        {/* ── Colonne gauche : import et paramètres ── */}
        <div style={s.card}>
          <div style={s.cardHead}>
            <h2 style={s.cardTitle}>Demande de transfert</h2>
          </div>
          <div style={s.cardBody}>
            <div
              style={survol ? s.dropOn : s.drop}
              onClick={() => fichierRef.current?.click()}
              onDragOver={(e) => {
                e.preventDefault()
                setSurvol(true)
              }}
              onDragLeave={() => setSurvol(false)}
              onDrop={(e) => {
                e.preventDefault()
                setSurvol(false)
                void importer(Array.from(e.dataTransfer.files || []))
              }}
            >
              <div style={{ fontSize: 22, marginBottom: 4 }}>⇪</div>
              <strong>Déposer le PDF du mouvement de transfert</strong>
              <br />
              ou une capture d’écran / photo — ou <strong>Ctrl+V</strong> pour coller une capture
              <br />
              <span style={s.muted}>PDF SAGE lu directement ; capture, photo et PDF scanné lus par l’IA</span>
              <input
                ref={fichierRef}
                type="file"
                accept="application/pdf,image/*"
                multiple
                style={{ display: 'none' }}
                onChange={(e) => void importer(Array.from(e.target.files || []))}
              />
            </div>

            {lecture && <div style={s.info}>{lecture}</div>}
            {message && <div style={s.info}>{message}</div>}
            {alerte && <div style={s.warn}>{alerte}</div>}

            {entete && (entete.numero || entete.depot_destination) && (
              <div style={s.entete}>
                <span style={s.muted}>Mouvement</span>
                <span>
                  <strong>{entete.numero || '—'}</strong>
                  {entete.reference ? ` · ${entete.reference}` : ''}
                  {entete.date ? ` · ${entete.date}` : ''}
                </span>
                <span style={s.muted}>Origine</span>
                <span>{entete.depot_origine || '—'}</span>
                <span style={s.muted}>Destination</span>
                <span>{entete.depot_destination || '—'}</span>
                {source && (
                  <>
                    <span style={s.muted}>Fichier</span>
                    <span style={{ wordBreak: 'break-all' }}>{source}</span>
                  </>
                )}
              </div>
            )}

            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <span style={s.label}>Agence (dépôt destinataire)</span>
              <select
                style={s.input}
                value={depotCode}
                onChange={(e) => {
                  setDepotCode(e.target.value)
                  if (resultat) void controler({ depotCode: e.target.value })
                }}
              >
                <option value="">— Choisir —</option>
                {depots.map((d) => (
                  <option key={d.code} value={d.code}>
                    {d.depot}
                  </option>
                ))}
              </select>
              {depot?.transit_depot && <span style={s.muted}>Transit : {depot.transit_depot}</span>}
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <span style={s.label}>Horizon des commandes clients</span>
              <div style={s.seg}>
                {HORIZONS.map((h) => (
                  <button
                    key={h}
                    type="button"
                    style={horizon === h ? s.segBtnOn : s.segBtn}
                    onClick={() => {
                      setHorizon(h)
                      if (resultat) void controler({ horizon: h })
                    }}
                  >
                    {h} j
                  </button>
                ))}
              </div>
            </div>

            <label style={{ fontSize: 13, display: 'flex', gap: 8, alignItems: 'flex-start', cursor: 'pointer', lineHeight: 1.4 }}>
              <input
                type="checkbox"
                checked={reintegrer}
                onChange={(e) => {
                  setReintegrer(e.target.checked)
                  if (resultat) void controler({ reintegrer: e.target.checked })
                }}
                style={{ marginTop: 3 }}
              />
              <span>
                Transfert déjà saisi dans SAGE
                <span style={s.small}>La quantité a déjà quitté le stock FMS pour le dépôt de transit : elle est réintégrée au stock FMS pour juger la dispo.</span>
              </span>
            </label>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <span style={s.label}>Lignes à contrôler ({nbLignesTexte}) — « RÉFÉRENCE QUANTITÉ »</span>
              <textarea
                style={s.textarea}
                value={texte}
                placeholder={'RAK-DJ35RHAE\t6\nHMS-1000\t24\n…\n(ou coller des lignes depuis SAGE / Excel)'}
                onChange={(e) => setTexte(e.target.value)}
              />
            </div>

            {erreur && <div style={s.error}>{erreur}</div>}

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button type="button" style={s.btnPrimary} onClick={() => void controler()} disabled={calcul || Boolean(lecture)}>
                {calcul ? 'Contrôle…' : 'Contrôler'}
              </button>
              <button
                type="button"
                style={s.btn}
                onClick={() => {
                  setTexte('')
                  setEntete(null)
                  setSource(null)
                  setMessage(null)
                  setAlerte(null)
                  setErreur(null)
                  setResultat(null)
                }}
              >
                Effacer
              </button>
            </div>
          </div>
        </div>

        {/* ── Colonne droite : résultat ── */}
        <div style={s.card}>
          <div style={s.cardHead}>
            <div>
              <h2 style={s.cardTitle}>
                {resultat ? `Aide à la décision — ${resultat.depot}` : 'Aide à la décision'}
                {entete?.numero ? ` · mouvement ${entete.numero}` : ''}
              </h2>
              {resultat && (
                <div style={{ ...s.muted, marginTop: 4 }}>
                  {nf0.format(lignes.length)} référence{lignes.length > 1 ? 's' : ''} · {nf0.format(totalQte)} pièces demandées · {nf0.format(totalLivrable)} à transférer
                  maintenant · commandes clients à {resultat.horizon_jours} j
                </div>
              )}
            </div>
            {resultat && (
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                {filtre && (
                  <button type="button" style={s.btn} onClick={() => setFiltre(null)}>
                    Tout afficher
                  </button>
                )}
                <button type="button" style={s.btnPrimary} onClick={() => void exporter()}>
                  Export Excel
                </button>
              </div>
            )}
          </div>

          {!resultat ? (
            <div style={s.empty}>
              {calcul || lecture ? 'Contrôle en cours…' : 'Déposer un transfert (PDF ou capture) ou coller une liste, choisir l’agence, puis « Contrôler ».'}
            </div>
          ) : (
            <>
              <div style={s.kpis}>
                {VERDICT_ORDRE.filter((v) => v !== 'INCONNUE' || parVerdict.has('INCONNUE')).map((v) => {
                  const c = parVerdict.get(v)
                  const meta = VERDICTS[v]
                  const on = filtre === v
                  return (
                    <div
                      key={v}
                      title={meta.hint}
                      style={{ ...s.kpi, borderLeft: `4px solid ${tc(meta.color)}`, ...(on ? { background: tc(meta.bg), borderColor: tc(meta.color) } : {}), opacity: c ? 1 : 0.5 }}
                      onClick={() => c && setFiltre(on ? null : v)}
                    >
                      <div style={{ ...s.kpiLabel, color: tc(meta.color) }}>{meta.label}</div>
                      <div style={s.kpiValue}>{nf0.format(c?.nb ?? 0)}</div>
                      <div style={s.kpiSub}>{nf0.format(c?.qte ?? 0)} pièces</div>
                    </div>
                  )
                })}
              </div>

              <div style={{ ...s.scroll, maxHeight: '72vh', overflowY: 'auto', marginTop: 8 }}>
                <table style={s.table}>
                  <thead>
                    <tr>
                      <th style={s.thGroup} colSpan={2} />
                      <th style={{ ...s.thGroup, borderLeft: '2px solid rgba(166,161,129,0.5)' }} colSpan={3}>
                        FMS
                      </th>
                      <th style={{ ...s.thGroup, borderLeft: '2px solid rgba(166,161,129,0.5)' }} colSpan={3}>
                        Agence — {resultat.depot}
                      </th>
                      <th style={{ ...s.thGroup, borderLeft: '2px solid rgba(166,161,129,0.5)' }} />
                    </tr>
                    <tr>
                      <th style={s.th}>Référence</th>
                      <th style={s.thNum}>Qté dem.</th>
                      <th style={{ ...s.th, borderLeft: '2px solid rgba(166,161,129,0.5)' }} title="Dispo immédiate ou date de première dispo pour la quantité demandée">
                        Dispo
                      </th>
                      <th style={s.thNum} title="Stock FMS, préparations (PL) et prochaine réception fournisseur">
                        Stock FMS
                      </th>
                      <th style={s.thNum} title={`Commandes clients à livrer depuis FMS : dans les ${resultat.horizon_jours} jours (échues comprises) / total`}>
                        À livrer FMS {resultat.horizon_jours} j / total
                      </th>
                      <th style={{ ...s.thNum, borderLeft: '2px solid rgba(166,161,129,0.5)' }} title="Stock agence − PL ; transit ; MIN / MAX du dépôt">
                        Stock agence
                      </th>
                      <th style={s.thNum} title={`Commandes clients à livrer depuis le dépôt de l’agence : dans les ${resultat.horizon_jours} jours (échues comprises) / total — entre parenthèses, commandes de l’agence au départ de FMS`}>
                        À livrer agence {resultat.horizon_jours} j / total
                      </th>
                      <th style={s.thNum} title={`Commandes à livrer dans les ${resultat.horizon_jours} jours non couvertes par le stock dispo de l’agence`}>
                        Besoin cdes
                      </th>
                      <th style={{ ...s.th, borderLeft: '2px solid rgba(166,161,129,0.5)' }}>Décision proposée</th>
                    </tr>
                  </thead>
                  <tbody>
                    {affichees.map((l) => {
                      const v = VERDICTS[l.verdict]
                      const cdcs = cdcParRef.get(l.ref) ?? []
                      const ouverte = ouvertes.has(l.ref)
                      return (
                        <React.Fragment key={l.ref}>
                          <tr>
                            <td style={{ ...s.td, borderLeft: `3px solid ${tc(v.color)}`, minWidth: 220 }}>
                              {l.connue ? (
                                <button
                                  type="button"
                                  onClick={() => ouvrirFiche(l)}
                                  style={{ ...s.mono, fontWeight: 600, background: 'none', border: 0, padding: 0, color: 'inherit', cursor: 'pointer', textDecoration: 'underline', textDecorationStyle: 'dotted', textUnderlineOffset: 3 }}
                                  title="Voir le stock de l’article (fiche de l’écran Stock)"
                                >
                                  {l.ref} ↗
                                </button>
                              ) : (
                                <span style={{ ...s.mono, fontWeight: 600 }}>{l.ref}</span>
                              )}
                              {l.sommeil && <span style={s.tag}>sommeil</span>}
                              {l.arret_appro && <span style={s.tag}>arrêt appro</span>}
                              <span style={s.small}>{l.designation ?? '—'}</span>
                              {l.ref_remplacante && <span style={{ ...s.small, color: tc('#E0A961') }}>Remplacée par {l.ref_remplacante}</span>}
                            </td>
                            <td style={s.tdNum}>
                              <span style={s.big}>{nf0.format(l.qte)}</span>
                            </td>
                            <td style={{ ...s.td, borderLeft: '2px solid rgba(166,161,129,0.35)', whiteSpace: 'nowrap' }}>
                              {!l.connue ? (
                                <span style={s.muted}>—</span>
                              ) : l.dispo_immediate ? (
                                <span style={{ ...s.badge, background: tc('rgba(127,199,154,0.2)'), color: tc('#7FC79A') }}>Immédiate</span>
                              ) : l.date_dispo ? (
                                <span style={{ ...s.badge, background: tc('rgba(224,169,97,0.22)'), color: tc('#E0A961') }}>
                                  {estAujourdhui(l.date_dispo) ? 'Immédiate' : `Le ${fmtDate(l.date_dispo)}`}
                                </span>
                              ) : (
                                <span style={{ ...s.badge, background: tc('rgba(193,104,60,0.25)'), color: tc('#E07A4E') }}>Pas de date</span>
                              )}
                              {l.connue && !l.dispo_immediate && (
                                <span style={s.small}>
                                  {l.qte_livrable_maintenant > 0 ? `${nf0.format(l.qte_livrable_maintenant)} dispo maintenant` : 'rien de dispo maintenant'}
                                </span>
                              )}
                              {l.connue && !l.dispo_immediate && l.qte_reservee > 0 && (
                                <span style={s.small} title="La quantité réservée par le transfert est reprise par des commandes clients à livrer depuis FMS">
                                  {nf0.format(l.qte_reservee)} réservé{l.qte_reservee > 1 ? 's' : ''} par le transfert, repris par les CDC FMS
                                </span>
                              )}
                              {l.connue && l.dispo_fms !== null && (
                                <span style={s.small} title="Point bas du stock FMS projeté à partir d’aujourd’hui (après CDC FMS et réceptions)">
                                  dispo projetée {nf0.format(l.dispo_fms)}
                                </span>
                              )}
                            </td>
                            <td style={s.tdNum}>
                              {nf0.format(l.stock_fms)}
                              {l.qte_reservee > 0 && (
                                <span
                                  style={{ ...s.badge, marginLeft: 6, background: tc('rgba(143,199,218,0.16)'), color: tc('#8FC7DA') }}
                                  title={`Déjà sorti de FMS vers ${resultat.transit_depot ?? 'le transit de l’agence'} par ce transfert (en attente de validation) : potentiellement dispo pour couvrir le transfert`}
                                >
                                  +{nf0.format(l.qte_reservee)} réservé
                                </span>
                              )}
                              {l.qte_reservee > 0 && <span style={{ ...s.small, color: tc('#8FC7DA') }}>potentiellement dispo pour le transfert</span>}
                              {l.pl_fms > 0 && <span style={s.small}>dont PL {nf0.format(l.pl_fms)}</span>}
                              {l.prochaine_reception ? (
                                <span style={s.small} title={`CDF FMS à recevoir au total : ${nf0.format(l.cdf_fms_total)}`}>
                                  récept. {fmtDate(l.prochaine_reception, false)} : {nf0.format(num(l.prochaine_reception_qte))}
                                </span>
                              ) : (
                                <span style={s.small}>{l.cdf_fms_total > 0 ? `CDF ${nf0.format(l.cdf_fms_total)}, date inconnue` : 'aucune CDF'}</span>
                              )}
                            </td>
                            <td style={s.tdNum}>
                              <span style={l.cdc_fms_mois > 0 ? s.big : s.muted}>{nf0.format(l.cdc_fms_mois)}</span>
                              <span style={s.small}>total {nf0.format(l.cdc_fms_total)}</span>
                            </td>
                            <td style={{ ...s.tdNum, borderLeft: '2px solid rgba(166,161,129,0.35)' }}>
                              {nf0.format(l.stock_agence_dispo)}
                              {l.pl_agence > 0 && <span style={s.small}>stock {nf0.format(l.stock_agence)} − PL {nf0.format(l.pl_agence)}</span>}
                              {l.stock_transit > 0 && (
                                <span style={s.small} title="Stock du dépôt de transit de l’agence ; la part réservée par ce transfert est encore physiquement à FMS">
                                  {l.qte_reservee <= 0
                                    ? `transit ${nf0.format(l.stock_transit)}`
                                    : l.qte_reservee >= l.stock_transit
                                      ? `transit ${nf0.format(l.stock_transit)} = ce transfert`
                                      : `transit ${nf0.format(l.stock_transit)} dont ${nf0.format(l.qte_reservee)} ce transfert`}
                                </span>
                              )}
                              {(l.min_agence > 0 || l.max_agence > 0) && (
                                <span style={s.small}>
                                  MIN {nf0.format(l.min_agence)} / MAX {nf0.format(l.max_agence)}
                                </span>
                              )}
                            </td>
                            <td style={s.tdNum}>
                              <span style={l.cdc_agence_mois > 0 ? s.big : s.muted}>{nf0.format(l.cdc_agence_mois)}</span>
                              {l.cdc_agence_fms_total > 0 && (
                                <span style={{ ...s.muted, marginLeft: 4 }} title={`Commandes de l’agence au départ de FMS à ${resultat.horizon_jours} j`}>
                                  ({nf0.format(l.cdc_agence_fms_mois)})
                                </span>
                              )}
                              <span style={s.small}>
                                total {nf0.format(l.cdc_agence_total)}
                                {l.cdc_agence_fms_total > 0 && <span title="Commandes de l’agence au départ de FMS, total"> ({nf0.format(l.cdc_agence_fms_total)})</span>}
                              </span>
                              {cdcs.length > 0 && (
                                <button type="button" style={{ ...s.link, fontSize: 11, marginTop: 2 }} onClick={() => basculer(l.ref)}>
                                  {ouverte ? '▾' : '▸'} {l.nb_cdc_agence} cde{l.nb_cdc_agence > 1 ? 's' : ''}
                                  {l.nb_cdc_agence_fms > 0 ? ` (+${l.nb_cdc_agence_fms} FMS)` : ''}
                                </button>
                              )}
                            </td>
                            <td style={s.tdNum}>
                              {l.besoin_cdc_mois > 0 ? (
                                <span style={{ ...s.big, color: tc('#E0A961') }}>{nf0.format(l.besoin_cdc_mois)}</span>
                              ) : (
                                <span style={s.muted}>0</span>
                              )}
                            </td>
                            <td style={{ ...s.td, borderLeft: '2px solid rgba(166,161,129,0.35)', minWidth: 170 }}>
                              <span style={{ ...s.badge, background: tc(v.bg), color: tc(v.color) }} title={v.hint}>
                                {v.label}
                              </span>
                              {l.connue && (
                                <span style={s.small} title={MOTIFS[l.motif]?.hint}>
                                  {MOTIFS[l.motif]?.label}
                                </span>
                              )}
                              {l.verdict === 'PARTIEL' && (
                                <span style={s.small}>
                                  {nf0.format(l.qte_proposee)} pour les commandes · {nf0.format(l.qte_non_servie)} non servi
                                  {l.qte_proposee < l.besoin_cdc_mois ? ' (dispo du jour insuffisante)' : ' (réassort en allocation)'}
                                </span>
                              )}
                              {(l.verdict === 'ARBITRER' || l.verdict === 'REPORTER') && (
                                <span style={s.small}>{l.date_dispo ? `dispo FMS le ${fmtDate(l.date_dispo, false)}` : 'pas de dispo FMS prévue'}</span>
                              )}
                            </td>
                          </tr>
                          {ouverte && cdcs.length > 0 && (
                            <tr>
                              <td colSpan={9} style={{ ...s.td, background: tc('rgba(255,255,255,0.03)'), padding: '8px 16px 12px 28px' }}>
                                <table style={{ ...s.table, fontSize: 12 }}>
                                  <thead>
                                    <tr>
                                      <th style={s.th}>Départ</th>
                                      <th style={s.th}>CDC</th>
                                      <th style={s.th}>Client</th>
                                      <th style={s.th}>Livraison</th>
                                      <th style={s.thNum}>Qté à livrer</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {cdcs.map((c, i) => (
                                      <tr key={`${c.piece}-${i}`} style={c.dans_horizon ? undefined : { opacity: 0.55 }}>
                                        <td style={s.td}>{c.depart_fms ? 'FMS' : 'Agence'}</td>
                                        <td style={{ ...s.td, ...s.mono }}>{c.piece}</td>
                                        <td style={s.td}>
                                          {c.client ?? '—'}
                                          <span style={s.small}>{c.tiers ?? ''}</span>
                                        </td>
                                        <td style={s.td}>
                                          {fmtDate(c.date_livraison)}
                                          {!c.dans_horizon && <span style={s.small}>au-delà de l’horizon</span>}
                                        </td>
                                        <td style={s.tdNum}>{nf0.format(c.qte)}</td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      )
                    })}
                  </tbody>
                </table>
              </div>
              <div style={s.note}>
                <strong>Dispo FMS</strong> : stock FMS − préparations (PL)
                {resultat.reintegrer
                  ? ' + quantité « réservée » par le transfert (déjà saisi dans SAGE, la demande a sorti le stock de FMS vers le transit de l’agence : potentiellement dispo pour couvrir le transfert, dans la limite du stock transit)'
                  : ''}, projeté avec les commandes clients à livrer depuis FMS (à leur date de
                livraison, échues = aujourd’hui) et les commandes fournisseurs à recevoir à FMS (à leur date de réception, en retard ou sans date = demain). La quantité
                dispo à une date est le point bas du stock projeté à partir de cette date : « Immédiate » si elle couvre la demande aujourd’hui sans retarder une commande
                FMS ni compter sur une réception, sinon date de première dispo. <strong>À livrer</strong> : lignes de commandes clients SAGE encore à livrer (hors PL et
                BL), dont le dépôt est FMS ou le dépôt de l’agence, créées depuis moins de 180 jours ; « {resultat.horizon_jours} j » = livraison prévue dans les{' '}
                {resultat.horizon_jours} prochains jours, retards compris. <strong>Besoin cdes</strong> : commandes de l’agence à l’horizon non couvertes par son stock
                dispo (stock − PL, transit non compté) ; entre parenthèses, commandes de l’agence livrées au départ de FMS (agence du représentant du client),
                pour information : elles ne passent pas par le transfert. <strong>Décision proposée</strong> : À servir = dispo immédiate, toute la demande ; sinon
                (référence en allocation) seul le besoin des commandes de l’agence est servi, dans la limite de la dispo du jour — Servir partiellement = une
                partie transférée maintenant, le réassort n’est pas servi ; À arbitrer = pas de dispo FMS alors que l’agence a des commandes à servir ; À reporter =
                réassort sans dispo immédiate. Les commandes clients SAGE
                sans dépôt renseigné ne sont pas comptées.
              </div>
            </>
          )}
        </div>
      </div>
      {ficheRef && (
        <FenetreArticle
          onClose={() => setFicheRef(null)}
          onPrev={fichePos > 0 ? () => ouvrirFiche(ficheListe[fichePos - 1]) : null}
          onNext={fichePos >= 0 && fichePos < ficheListe.length - 1 ? () => ouvrirFiche(ficheListe[fichePos + 1]) : null}
          position={fichePos >= 0 ? `${fichePos + 1} / ${ficheListe.length}` : null}
        >
          <ArticleDetail
            key={ficheRef}
            reference={ficheRef}
            designation={ficheLigne?.designation ?? ''}
            horizonMois={ficheHorizon}
            onHorizonChange={setFicheHorizon}
            quantiteSimulee={ficheQte}
            onQuantiteSimuleeChange={setFicheQte}
          />
        </FenetreArticle>
      )}
    </div>
  )
}
