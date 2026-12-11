'use client'

/**
 * Construction du budget (/budget). Créé le 10/12/2026.
 * Bloc « Mes agences / Mes commerciaux », droit can_contrats_objectifs (direction)
 * ou administrateur ; verrouillé aussi en base (budget_peut_acceder).
 *
 * Part de l'atterrissage de l'année N par famille (facturé + expédié non facturé
 * + reste à sortir au 31/12), puis ajoute levier par levier : évolution à ISO
 * périmètre, développement d'agences, résorption du carnet de commandes accumulé,
 * nouveaux départements, transferts grands comptes Hitachi. Contrôle de cohérence : commandes
 * implicites N+1 vs N. Puis budget achats à ISO stock et part Hitachi.
 * Hypothèses partagées par scénario nommé (table budget_hypotheses).
 *
 * Calculs : lib/budget.ts. Données : migration 20261210_budget_construction.sql.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import * as XLSX from 'xlsx'
import { supabase } from '@/lib/supabaseClient'
import {
  calculerBudget,
  chargerBase,
  chargerScenarios,
  completerHypotheses,
  enregistrerScenario,
  hypothesesParDefaut,
  mixAtterrissage,
  supprimerScenario,
  type BaseBudget,
  type Hypotheses,
  type Scenario,
} from '@/lib/budget'


/** Palettes du bandeau (pont + chiffres clés), au choix de l'utilisateur, mémorisées dans le navigateur. */
type Palette = { nom: string; fond: string; titre: string; doux: string; trait: string; total: string; pas: string; chiffre: string; bouton: string }
const PALETTES: Record<string, Palette> = {
  marine: { nom: 'Bleu nuit', fond: '#0F2A4A', titre: '#FFFFFF', doux: '#B8CBE0', trait: '#4E6F94', total: '#E8EEF6', pas: '#5DB2F0', chiffre: '#FFFFFF', bouton: '#0F2A4A' },
  ardoise: { nom: 'Ardoise', fond: '#1F2730', titre: '#FFFFFF', doux: '#C3CCD6', trait: '#56626F', total: '#E9EDF1', pas: '#F2B84B', chiffre: '#F2B84B', bouton: '#1F2730' },
  clair: { nom: 'Clair', fond: '#FFFFFF', titre: '#13233A', doux: '#5A6878', trait: '#CBD3DC', total: '#1F3A5F', pas: '#3B8FD9', chiffre: '#1F3A5F', bouton: '#1F3A5F' },
  sable: { nom: 'Sable', fond: '#F3EEE4', titre: '#1E2B38', doux: '#5E6670', trait: '#CFC6B5', total: '#2E4A62', pas: '#C7782C', chiffre: '#2E4A62', bouton: '#2E4A62' },
  vert: { nom: 'Vert', fond: '#00463C', titre: '#FFFFFF', doux: '#CFE3DA', trait: '#4F8A7D', total: '#E6F5C8', pas: '#7FD8B9', chiffre: '#E6F5C8', bouton: '#00463C' },
}
const CLE_PALETTE = 'budget-palette'
const CORAIL = '#E5533D'
const carte = 'rounded-2xl border border-[#E2DFD8] bg-white p-5'

const k = (v: number) => Math.round(v / 1000).toLocaleString('fr-FR')
const sk = (v: number) => (Math.round(v / 1000) > 0 ? '+' : '') + k(v)
const M = (v: number) => `${(v / 1e6).toLocaleString('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} M€`
const pc = (v: number) => (!Number.isFinite(v) ? '—' : `${v > 0 ? '+' : ''}${(v * 100).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} %`)
const num = (s: string) => {
  const x = parseFloat(s.replace(',', '.'))
  return Number.isFinite(x) ? x : 0
}
/** % de résorption réellement appliqué (dérivé du montant quand le boni est saisi en k€). */
const resorptionEffective = (l: { boni: number; exces: number; boniSaisi: boolean }, pctSaisi: number) =>
  l.boniSaisi ? (l.exces > 0 ? Math.round((l.boni / l.exces) * 100) : 0) : pctSaisi
const MOIS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.']
const fmtDate = (iso: string | null) => (iso ? new Date(`${iso.slice(0, 10)}T12:00:00`).toLocaleDateString('fr-FR') : '—')

function Champ({ value, onChange, step = 1, width = '5.2em', label, accent = false, title }: { value: number; onChange: (v: number) => void; step?: number; width?: string; label: string; accent?: boolean; title?: string }) {
  return (
    <input
      type="number"
      aria-label={label}
      value={Number.isFinite(value) ? value : 0}
      step={step}
      onChange={(e) => onChange(num(e.target.value))}
      title={title}
      className={`rounded-md border px-2 py-1 text-right text-[15px] tabular-nums focus:outline-none focus:ring-2 focus:ring-[#00725F] ${accent ? 'border-2 border-[#00725F] bg-[#F1F8F4] font-semibold' : 'border-[#CFCAC0]'}`}
      style={{ width }}
    />
  )
}

/** Pont 2026 → 2027 en cascade, axe tronqué pour rendre les étapes lisibles. */
function Pont({ etapes, p }: { etapes: { label: string; court: string; v: number; total?: boolean }[]; p: Palette }) {
  const ref = useRef<HTMLDivElement>(null)
  const [taille, setTaille] = useState({ w: 1200, h: 360 })
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(() => setTaille({ w: el.clientWidth, h: el.clientHeight }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const { w: W, h: H } = taille
  const petit = W < 560
  const mT = 28, mB = petit ? 46 : 64, mL = 8, mR = 8
  const barres = etapes.reduce<(typeof etapes[number] & { a: number; b: number })[]>((acc, e) => {
    const prec = acc.length ? acc[acc.length - 1].b : 0
    acc.push(e.total ? { ...e, a: 0, b: e.v } : { ...e, a: prec, b: prec + e.v })
    return acc
  }, [])
  const haut = Math.max(...barres.map((x) => Math.max(x.a, x.b)), 1)
  const pas = barres.filter((x) => !x.total)
  const bas = pas.length ? Math.min(...pas.map((x) => Math.min(x.a, x.b))) : 0
  const y0 = Math.max(0, Math.floor((bas - (haut - bas) * 0.9) / 1e6) * 1e6)
  const y = (v: number) => mT + (H - mT - mB) * (1 - (Math.max(v, y0) - y0) / Math.max(1, haut - y0))
  const bw = (W - mL - mR) / barres.length
  const gap = bw * 0.22
  return (
    <div ref={ref} className="relative h-[320px] w-full xl:h-[380px]">
      <svg width={W} height={H} className="absolute inset-0" role="img" aria-label="Pont du chiffre d'affaires">
        {barres.map((b, i) => {
          const x = mL + i * bw + gap / 2
          const w = bw - gap
          const top = y(Math.max(b.a, b.b))
          const bot = b.total ? H - mB : y(Math.min(b.a, b.b))
          return (
            <g key={b.label}>
              <rect x={x} y={top} width={w} height={Math.max(2, bot - top)} rx={2} fill={b.total ? p.total : b.v < 0 ? CORAIL : p.pas} />
              {i < barres.length - 1 && <line x1={x + w} x2={x + bw} y1={y(b.b)} y2={y(b.b)} stroke={p.trait} strokeDasharray="3 3" />}
              <text x={x + w / 2} y={top - 8} textAnchor="middle" fill={p.titre} fontWeight={600} fontSize={petit ? 12 : 14}>
                {b.total ? M(b.v) : sk(b.v)}
              </text>
              <text x={x + w / 2} y={H - mB + 20} textAnchor="middle" fill={p.doux} fontSize={petit ? 11 : 13}>
                {(petit ? [b.court] : b.label.split('\n')).map((ligne, j) => (
                  <tspan key={j} x={x + w / 2} dy={j === 0 ? 0 : 16}>{ligne}</tspan>
                ))}
              </text>
            </g>
          )
        })}
        <line x1={mL} x2={W - mR} y1={H - mB} y2={H - mB} stroke={p.trait} />
        <text x={W - mR} y={H - 6} textAnchor="end" fill={p.doux} fontSize={12}>
          Axe tronqué à {M(y0)} · étapes en k€
        </text>
      </svg>
    </div>
  )
}

export default function BudgetPage() {
  const anneeCourante = new Date().getFullYear()
  // Base = l'année qui se termine (jusqu'en juin, l'année précédente). Pas de choix d'une année passée :
  // l'expédié et le carnet sont ceux du jour, ils n'ont de sens que pour l'année en cours de clôture.
  const anneeBase = new Date().getMonth() >= 6 ? anneeCourante : anneeCourante - 1
  const anneeBudget = anneeBase + 1
  const [base, setBase] = useState<BaseBudget | null>(null)
  const [h, setH] = useState<Hypotheses | null>(null)
  const [scenarios, setScenarios] = useState<Scenario[]>([])
  const [nom, setNom] = useState('Principal')
  const [modifie, setModifie] = useState(false)
  const [chargement, setChargement] = useState(true)
  const [erreur, setErreur] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [agenceAjout, setAgenceAjout] = useState('')
  const [cleP, setCleP] = useState<string>(() => {
    try {
      const v = typeof window !== 'undefined' ? window.localStorage.getItem(CLE_PALETTE) : null
      return v && PALETTES[v] ? v : 'marine'
    } catch {
      return 'marine'
    }
  })
  const pal = PALETTES[cleP] ?? PALETTES.marine
  const choisirPalette = (cle: string) => {
    setCleP(cle)
    try { window.localStorage.setItem(CLE_PALETTE, cle) } catch { /* navigateur sans stockage */ }
  }

  const charger = useCallback(async () => {
    setChargement(true)
    setErreur(null)
    try {
      const [b, sc] = await Promise.all([chargerBase(anneeBase), chargerScenarios(anneeBase + 1)])
      setBase(b)
      setScenarios(sc)
      const choisi = sc.find((s) => s.nom === 'Principal') ?? sc[0]
      setNom(choisi?.nom ?? 'Principal')
      setH(completerHypotheses(b, choisi?.data))
      setModifie(false)
    } catch (e) {
      setErreur(e instanceof Error ? e.message : (e as { message?: string })?.message ?? 'Erreur de chargement')
    } finally {
      setChargement(false)
    }
  }, [anneeBase])

  useEffect(() => { void charger() }, [charger])

  const maj = (f: (x: Hypotheses) => Hypotheses) => {
    setH((x) => (x ? f(x) : x))
    setModifie(true)
  }

  const res = useMemo(() => (base && h ? calculerBudget(base, h) : null), [base, h])
  const agencesDispo = useMemo(() => (base ? Array.from(new Set(base.agences.map((a) => a.agence))).sort((a, b) => a.localeCompare(b, 'fr')) : []), [base])
  const caAgence = useCallback(
    (agence: string, pct: number) => {
      if (!res || !base) return 0
      return res.lignes.reduce((a, l) => {
        const ca = base.agences.find((x) => x.agence === agence && x.famille === l.famille)?.ca ?? 0
        return a + ca * (l.facture ? l.atterrissage / l.facture : 1) * (pct / 100)
      }, 0)
    },
    [res, base],
  )

  const choisirScenario = (n: string) => {
    if (!base) return
    const s = scenarios.find((x) => x.nom === n)
    setNom(n)
    setH(completerHypotheses(base, s?.data))
    setModifie(false)
  }

  const enregistrer = async (nomCible: string) => {
    if (!h) return
    const cible = nomCible.trim()
    if (!cible) return
    try {
      const { data } = await supabase.auth.getUser()
      await enregistrerScenario(anneeBudget, cible, h, data.user?.email ?? null)
      setScenarios(await chargerScenarios(anneeBudget))
      setNom(cible)
      setModifie(false)
      setMessage(`Scénario « ${cible} » enregistré`)
      setTimeout(() => setMessage(null), 3000)
    } catch (e) {
      setErreur((e as { message?: string })?.message ?? 'Enregistrement impossible')
    }
  }

  const supprimer = async () => {
    const s = scenarios.find((x) => x.nom === nom)
    if (!s || !window.confirm(`Supprimer le scénario « ${s.nom} » ?`)) return
    try {
      await supprimerScenario(s.id)
      await charger()
    } catch (e) {
      setErreur((e as { message?: string })?.message ?? 'Suppression impossible')
    }
  }

  const exporter = () => {
    if (!res || !h) return
    const r = (v: number) => Math.round(v)
    const t1 = [
      ['Famille', `Facturé ${anneeBase}`, 'Expédié non facturé', 'Reste à sortir au 31/12', `Atterrissage ${anneeBase}`, `Carnet 01/01`, 'Carnet 31/12 estimé', 'Variation carnet', `Commandes ${anneeBase} implicites`],
      ...res.lignes.map((l) => [l.famille, r(l.facture), r(l.expedie), r(l.sortie), r(l.atterrissage), r(l.carnetDebut), r(l.carnetFin), r(l.varCarnet), r(l.commandesN)]),
    ]
    const t2 = [
      ['Famille', `Atterrissage ${anneeBase}`, 'Évolution ISO %', 'Effet ISO', 'Développement agence', 'Excès de carnet', 'Résorption %', 'Boni portefeuille', 'Nouveaux départements', 'Transferts grands comptes Hitachi', `Budget ${anneeBudget}`, `Commandes ${anneeBudget} implicites`, 'Taux de marge', `Achats ${anneeBudget}`, 'Part Hitachi', `Achats Hitachi ${anneeBudget}`],
      ...res.lignes.map((l) => [l.famille, r(l.atterrissage), h.evolution[l.famille] ?? 0, r(l.effetIso), r(l.agences), r(l.exces), resorptionEffective(l, h.resorption[l.famille] ?? 0), r(l.boni), r(l.depts), r(l.grandsComptes), r(l.budget), r(l.commandesN1), Math.round(l.tauxMarge * 1000) / 10, r(l.achats), Math.round(l.partHitachi * 100), r(l.achats * l.partHitachi)]),
    ]
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(t2), `Budget ${anneeBudget}`)
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(t1), `Atterrissage ${anneeBase}`)
    const ans = [3, 2, 1].map((d) => String(anneeBase - d))
    const t0 = [
      ['Famille', ...ans, `Atterrissage ${anneeBase}`, `Évolution ${anneeBase}/${anneeBase - 1} à période égale`, `Évolution ISO ${anneeBudget} retenue %`],
      ...res.lignes.map((l) => [l.famille, ...ans.map((a) => r(l.historique[a] ?? 0)), r(l.atterrissage), Number.isFinite(l.evolPeriode) ? Math.round(l.evolPeriode * 1000) / 10 : '', h.evolution[l.famille] ?? 0]),
    ]
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(t0), 'Historique')
    XLSX.writeFile(wb, `budget_${anneeBudget}_${nom.replace(/[^\w-]+/g, '_')}.xlsx`)
  }

  if (chargement && !base) return <div className="p-8 text-[#53665F]">Calcul de l’atterrissage {anneeBase} (facturé, BL, carnet)…</div>
  if (erreur && !base) return <div className="m-8 rounded-xl border border-[#E5533D] bg-[#FDF1EE] p-5 text-[#7A2A1C]">{erreur}</div>
  if (!base || !h || !res) return null

  const { lignes, totaux: T } = res
  const rr = lignes.find((l) => l.famille === 'R/R')
  const etapes = [
    { label: `Atterrissage ${anneeBase}`, court: String(anneeBase), v: T.atterrissage, total: true },
    { label: 'Marché ISO', court: 'Marché', v: T.effetIso },
    { label: 'Développement\nagence', court: 'Agences', v: T.agences },
    { label: 'Portefeuille', court: 'Carnet', v: T.boni },
    { label: 'Nouveaux\ndépartements', court: 'Dépts', v: T.depts },
    { label: 'Transferts grands\ncomptes Hitachi', court: 'GC Hitachi', v: T.grandsComptes },
    { label: `Budget ${anneeBudget}`, court: String(anneeBudget), v: T.budget, total: true },
  ]
  const annees = [3, 2, 1].map((d) => String(anneeBase - d))
  const periode = base.mois_clos >= 12 ? 'année' : `janv.–${MOIS[base.mois_clos - 1]}`
  const evol = (a: number, b: number) => (b ? a / b - 1 : NaN)
  const couleurEvol = (v: number) => (v < -0.03 ? CORAIL : v > 0.03 ? '#00725F' : undefined)
  const th = 'px-2.5 py-2 text-right align-bottom text-[13px] font-semibold text-[#53665F] bg-[#F2F6F3]'
  const td = 'px-2.5 py-1.5 text-right tabular-nums whitespace-nowrap border-b border-[#E6ECE8]'
  const td0 = 'px-2.5 py-1.5 text-left font-medium whitespace-nowrap border-b border-[#E6ECE8] sticky left-0 bg-white'
  const tf = 'px-2.5 py-2 text-right tabular-nums whitespace-nowrap font-bold border-t-2 border-[#0D1F1A]'
  const mixTotal = (m: Record<string, number>) => lignes.reduce((a, l) => a + (m[l.famille] ?? 0), 0)

  return (
    <div className="mx-auto w-full max-w-[1920px] space-y-6 p-4 text-[#0D1F1A] md:p-6 xl:px-10">
      {/* En-tête : finding + pont */}
      <section className="rounded-2xl border p-5 md:p-7" style={{ background: pal.fond, color: pal.titre, borderColor: pal.fond === '#FFFFFF' ? '#E2DFD8' : pal.fond }}>
        <div className="mb-4 flex flex-wrap items-end justify-between gap-4">
          <div className="max-w-5xl">
            <h1 className="text-[28px] font-bold leading-tight tracking-tight md:text-[38px]">
              Budget {anneeBudget} à {M(T.budget)} ({pc(T.budget / T.atterrissage - 1)}), dont {M(T.boni)} tirés du carnet accumulé en {anneeBase}
            </h1>
            <p className="mt-2 text-[15px]" style={{ color: pal.doux }}>
              Atterrissage {anneeBase} = facturé + expédié non facturé + reste à sortir d’ici le 31/12, par famille. Dernière facture : {fmtDate(base.derniere_facture)} · photo du portefeuille : {fmtDate(base.photo)}.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-[14px]" role="radiogroup" aria-label="Couleurs du bandeau">
            <span style={{ color: pal.doux }}>Couleurs</span>
            {Object.entries(PALETTES).map(([cle, x]) => (
              <button
                key={cle}
                role="radio"
                aria-checked={cle === cleP}
                title={x.nom}
                onClick={() => choisirPalette(cle)}
                className="flex h-8 items-center gap-1.5 rounded-full border px-2.5 text-[13px]"
                style={{ borderColor: cle === cleP ? pal.titre : pal.trait, color: pal.titre, background: cle === cleP ? `${pal.trait}55` : 'transparent' }}
              >
                <span className="inline-block h-3.5 w-3.5 rounded-full border" style={{ background: x.fond, borderColor: x.trait }} />
                {x.nom}
              </button>
            ))}
          </div>
        </div>
        <Pont etapes={etapes} p={pal} />
        <div className="mt-2 grid grid-cols-2 gap-y-3 border-t pt-3 sm:grid-cols-5" style={{ borderColor: pal.trait }}>
          {[[M(T.atterrissage), `Atterrissage ${anneeBase}`], [M(T.budget), `Budget ${anneeBudget}`], [pc(T.budget / T.atterrissage - 1), 'Évolution totale'], [`${sk(T.boni)} k€`, 'dont boni portefeuille'], [M(T.achatsHitachi), `Achats Hitachi ${anneeBudget}`]].map(([v, l]) => (
            <div key={l}>
              <div className="text-[26px] font-bold leading-tight whitespace-nowrap" style={{ color: pal.chiffre }}>{v}</div>
              <div className="text-[13px]" style={{ color: pal.doux }}>{l}</div>
            </div>
          ))}
        </div>
      </section>

      {/* Scénario */}
      <section className={`${carte} flex flex-wrap items-center gap-3`}>
        <label htmlFor="scenario" className="text-[14px] font-semibold">Scénario</label>
        <select id="scenario" value={scenarios.some((s) => s.nom === nom) ? nom : ''} onChange={(e) => choisirScenario(e.target.value)} className="rounded-md border border-[#CFCAC0] px-2 py-1.5">
          {!scenarios.some((s) => s.nom === nom) && <option value="">{nom} (non enregistré)</option>}
          {scenarios.map((s) => <option key={s.id} value={s.nom}>{s.nom}</option>)}
        </select>
        <button onClick={() => enregistrer(nom)} className="rounded-md px-3 py-1.5 font-semibold text-white" style={{ background: pal.bouton }}>Enregistrer</button>
        <button onClick={() => { const n = window.prompt('Nom du nouveau scénario', `${nom} bis`); if (n) void enregistrer(n) }} className="rounded-md border border-[#00725F] px-3 py-1.5 font-semibold text-[#00725F]">Enregistrer sous…</button>
        {scenarios.some((s) => s.nom === nom) && <button onClick={supprimer} className="rounded-md border border-[#CFCAC0] px-3 py-1.5 text-[#53665F]">Supprimer</button>}
        <button onClick={() => { setH(hypothesesParDefaut(base)); setModifie(true) }} className="rounded-md border border-[#CFCAC0] px-3 py-1.5 text-[#53665F]">Hypothèses de départ</button>
        <button onClick={exporter} className="rounded-md border border-[#00725F] px-3 py-1.5 font-semibold text-[#00725F]">Export Excel</button>
        <span className="text-[13px] text-[#53665F]">
          {message ?? (modifie ? 'Modifications non enregistrées' : (() => { const s = scenarios.find((x) => x.nom === nom); return s ? `Enregistré le ${new Date(s.updated_at).toLocaleString('fr-FR')}${s.updated_by ? ` par ${s.updated_by}` : ''}` : 'Hypothèses de départ' })())}
        </span>
        {erreur && <span className="text-[13px] text-[#B23A26]">{erreur}</span>}
      </section>

      {/* 1. Atterrissage */}
      <section className={carte}>
        <h2 className="text-[22px] font-bold tracking-tight">1. Atterrissage {anneeBase} et évolution du carnet de commandes</h2>
        <p className="mt-1 max-w-4xl text-[15px] text-[#3A4A44]">Carnet au 01/01 reconstitué (commandes antérieures facturées depuis + encore ouvertes). Carnet au 31/12 estimé = carnet du jour − ce qui sortira d’ici fin d’année.</p>
        <div className="my-3 flex flex-wrap items-center gap-3 text-[14px] text-[#53665F]">
          <span>Sortie des préparations (PL) avant le 31/12</span>
          <Champ label="Taux de sortie des PL" value={h.tauxPl} step={5} onChange={(v) => maj((x) => ({ ...x, tauxPl: v }))} /> %
          <span className="ml-3">Sortie des commandes dues au plus tard le 31/12</span>
          <Champ label="Taux de sortie des CDC" value={h.tauxCdc} step={5} onChange={(v) => maj((x) => ({ ...x, tauxCdc: v }))} /> %
        </div>
        <div className="overflow-x-auto rounded-lg border border-[#E2DFD8]">
          <table className="w-full border-collapse text-[14px]">
            <thead><tr>
              <th className={`${th} sticky left-0 text-left`}>Famille</th><th className={th}>Facturé {anneeBase}</th><th className={th}>Expédié non facturé</th><th className={th}>Reste à sortir au 31/12</th><th className={`${th} bg-[#E3F1EA]`}>Atterrissage {anneeBase}</th><th className={th}>Carnet 01/01</th><th className={th}>Carnet 31/12 estimé</th><th className={th}>Variation carnet</th><th className={th}>Commandes {anneeBase} implicites</th>
            </tr></thead>
            <tbody>
              {lignes.map((l) => (
                <tr key={l.famille}>
                  <td className={td0}>{l.famille}</td><td className={td}>{k(l.facture)}</td><td className={td}>{k(l.expedie)}</td><td className={td}>{k(l.sortie)}</td>
                  <td className={`${td} bg-[#F1F8F4] font-bold`}>{k(l.atterrissage)}</td><td className={td}>{k(l.carnetDebut)}</td><td className={td}>{k(l.carnetFin)}</td>
                  <td className={td} style={{ color: l.varCarnet > 0 ? '#00725F' : CORAIL }}>{sk(l.varCarnet)}</td><td className={td}>{k(l.commandesN)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot><tr>
              <td className={`${tf} sticky left-0 bg-white text-left`}>Total k€</td><td className={tf}>{k(T.facture)}</td><td className={tf}>{k(T.expedie)}</td><td className={tf}>{k(T.sortie)}</td><td className={`${tf} bg-[#F1F8F4]`}>{k(T.atterrissage)}</td><td className={tf}>{k(T.carnetDebut)}</td><td className={tf}>{k(T.carnetFin)}</td><td className={tf}>{sk(T.varCarnet)}</td><td className={tf}>{k(T.commandesN)}</td>
            </tr></tfoot>
          </table>
        </div>
      </section>

      {/* 2. Effet portefeuille */}
      <section className={`${carte} grid gap-6 md:grid-cols-2`}>
        <div className="space-y-2 text-[15px] leading-relaxed">
          <h2 className="text-[22px] font-bold tracking-tight">2. L’effet portefeuille est-il déjà dans l’évolution ?</h2>
          <p><b>Mécaniquement non</b> : le CA {anneeBase} est net du carnet accumulé. Une famille dont le carnet a gonflé a facturé moins qu’elle n’a vendu ; appliquer +x % sur ce CA ne restitue pas ce stock de commandes. Le boni portefeuille s’ajoute sans double compte.</p>
          <p><b>Le risque est ailleurs</b> : si le surplus de carnet vient de clients qui ont commandé tôt des besoins {anneeBudget}, ces commandes ne se reproduiront pas. Le « marché » {anneeBudget} doit alors être pris net de cette anticipation.</p>
          <p>D’où le contrôle : <b>commandes implicites</b> = CA − variation du carnet, celles que suppose le budget {anneeBudget} comparées à {anneeBase}.</p>
        </div>
        {rr && (
          <div className="rounded-r-lg border-l-4 bg-[#F2F6F3] p-4 text-[15px] leading-relaxed" style={{ borderColor: CORAIL }}>
            <h3 className="mb-1 text-[18px] font-bold">Le cas R/R</h3>
            <p>Carnet : <b>{M(rr.carnetDebut)}</b> au 01/01, <b>{M(rr.carnetFin)}</b> estimé au 31/12, soit <b>{sk(rr.varCarnet)} k€</b>. R/R a reçu {M(rr.commandesN)} de commandes pour {M(rr.atterrissage)} facturés.</p>
            <p className="mt-2">Avec {pc(rr.evolution)} sur le CA et {rr.boniSaisi ? `${k(rr.boni)} k€ récupérés sur le carnet` : `${h.resorption['R/R'] ?? 0} % de résorption`}, le budget R/R est de {M(rr.budget)} : il suppose <b>{M(rr.commandesN1)} de commandes en {anneeBudget} ({pc(rr.commandesN1 / rr.commandesN - 1)})</b>.</p>
            <p className="mt-2">{rr.commandesN1 / rr.commandesN - 1 < -0.03 ? `Ce recul n’est cohérent que si une partie du carnet ${anneeBase} est de l’anticipation. Sinon, le budget R/R est prudent.` : `Le budget suppose des commandes au moins stables : vérifier que la demande ${anneeBase} n’était pas tirée par de l’anticipation.`}</p>
          </div>
        )}
      </section>

      {/* Historique */}
      <section className={carte}>
        <h2 className="text-[22px] font-bold tracking-tight">Historique du CA facturé par famille</h2>
        <p className="mt-1 max-w-4xl text-[15px] text-[#3A4A44]">Repère pour caler l’évolution à ISO périmètre : CA facturé des trois années précédentes, atterrissage {anneeBase}, et évolution {anneeBase}/{anneeBase - 1} à période égale ({periode}), qui ne dépend pas des hypothèses de fin d’année.</p>
        <div className="mt-3 overflow-x-auto rounded-lg border border-[#E2DFD8]">
          <table className="w-full border-collapse text-[14px]">
            <thead><tr>
              <th className={`${th} sticky left-0 text-left`}>Famille</th>
              {annees.map((a) => <th key={a} className={th}>{a}</th>)}
              <th className={`${th} bg-[#E3F1EA]`}>Atterrissage {anneeBase}</th>
              {annees.slice(1).map((a, i) => <th key={a} className={th}>{a.slice(2)}/{annees[i].slice(2)}</th>)}
              <th className={th}>{String(anneeBase).slice(2)}/{annees[2].slice(2)} atterrissage</th>
              <th className={th}>{String(anneeBase).slice(2)}/{annees[2].slice(2)} {periode}</th>
              <th className={`${th} bg-[#E3F1EA]`}>Évolution ISO {anneeBudget} retenue</th>
            </tr></thead>
            <tbody>
              {lignes.map((l) => (
                <tr key={l.famille}>
                  <td className={td0}>{l.famille}</td>
                  {annees.map((a) => <td key={a} className={td}>{k(l.historique[a] ?? 0)}</td>)}
                  <td className={`${td} bg-[#F1F8F4] font-bold`}>{k(l.atterrissage)}</td>
                  {annees.slice(1).map((a, i) => { const v = evol(l.historique[a] ?? 0, l.historique[annees[i]] ?? 0); return <td key={a} className={td} style={{ color: couleurEvol(v) }}>{pc(v)}</td> })}
                  <td className={td} style={{ color: couleurEvol(l.evolAtterrissage) }}>{pc(l.evolAtterrissage)}</td>
                  <td className={`${td} font-semibold`} style={{ color: couleurEvol(l.evolPeriode) }}>{pc(l.evolPeriode)}</td>
                  <td className={`${td} bg-[#F1F8F4] font-bold`}>{pc(l.evolution)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot><tr>
              <td className={`${tf} sticky left-0 bg-white text-left`}>Total k€</td>
              {annees.map((a) => <td key={a} className={tf}>{k(T.historique[a] ?? 0)}</td>)}
              <td className={`${tf} bg-[#F1F8F4]`}>{k(T.atterrissage)}</td>
              {annees.slice(1).map((a, i) => <td key={a} className={tf}>{pc(evol(T.historique[a] ?? 0, T.historique[annees[i]] ?? 0))}</td>)}
              <td className={tf}>{pc(evol(T.atterrissage, T.historique[annees[2]] ?? 0))}</td>
              <td className={tf}>{pc(evol(T.nPeriode, T.n1Periode))}</td>
              <td className={`${tf} bg-[#F1F8F4]`}>{pc(T.effetIso / T.atterrissage)}</td>
            </tr></tfoot>
          </table>
        </div>
      </section>

      {/* 3. Construction */}
      <section className={carte}>
        <h2 className="text-[22px] font-bold tracking-tight">3. Construction {anneeBudget} par famille</h2>
        <p className="mt-1 max-w-4xl text-[15px] text-[#3A4A44]">Évolution % : hypothèse à ISO périmètre et ISO marché, sur l’atterrissage. Résorption : part de l’excès de carnet facturée en {anneeBudget} ; carnet normal = carnet au 01/01 × (1 + évolution). Le boni peut aussi se saisir directement en k€ (cadre vert) : il prime alors sur le %, qui s’affiche en conséquence ; ↺ revient au calcul par le %.</p>
        <div className="mt-3 overflow-x-auto rounded-lg border border-[#E2DFD8]">
          <table className="w-full border-collapse text-[14px]">
            <thead><tr>
              <th className={`${th} sticky left-0 text-left`}>Famille</th><th className={th}>Atterrissage {anneeBase}</th><th className={th}>Repère {String(anneeBase).slice(2)}/{String(anneeBase - 1).slice(2)} {periode}</th><th className={th}>Évolution ISO %</th><th className={th}>Effet ISO</th><th className={th}>Développement agence</th><th className={th}>Variation carnet {anneeBase}</th><th className={th}>Excès de carnet</th><th className={th}>Résorption %</th><th className={th}>Boni portefeuille (k€)</th><th className={th}>Nouveaux dépts</th><th className={th}>Transferts GC Hitachi</th><th className={`${th} bg-[#E3F1EA]`}>Budget {anneeBudget}</th><th className={th}>vs {anneeBase}</th><th className={th}>Commandes {anneeBudget} vs {anneeBase}</th>
            </tr></thead>
            <tbody>
              {lignes.map((l) => {
                const oc = l.commandesN ? l.commandesN1 / l.commandesN - 1 : NaN
                return (
                  <tr key={l.famille}>
                    <td className={td0}>{l.famille}</td><td className={td}>{k(l.atterrissage)}</td>
                    <td className={td} style={{ color: couleurEvol(l.evolPeriode) }}>{pc(l.evolPeriode)}</td>
                    <td className={td}><Champ label={`Évolution ${l.famille}`} value={h.evolution[l.famille] ?? 0} step={0.5} onChange={(v) => maj((x) => ({ ...x, evolution: { ...x.evolution, [l.famille]: v } }))} /></td>
                    <td className={td} style={{ color: l.effetIso < 0 ? CORAIL : undefined }}>{sk(l.effetIso)}</td><td className={td}>{sk(l.agences)}</td><td className={td} style={{ color: l.varCarnet < 0 ? CORAIL : undefined }}>{sk(l.varCarnet)}</td><td className={td}>{k(l.exces)}</td>
                    <td className={td}>
                      <Champ
                        label={`Résorption ${l.famille}`}
                        value={resorptionEffective(l, h.resorption[l.famille] ?? 0)}
                        step={5}
                        onChange={(v) => maj((x) => {
                          const boniK = { ...x.boniK }
                          delete boniK[l.famille]
                          return { ...x, resorption: { ...x.resorption, [l.famille]: v }, boniK }
                        })}
                      />
                    </td>
                    <td className={td}>
                      <span className="inline-flex items-center gap-1">
                        <Champ
                          label={`Boni portefeuille ${l.famille} en k€`}
                          title={l.boni > Math.max(0, l.carnetFin) ? `Supérieur au carnet estimé au 31/12 (${k(l.carnetFin)} k€)` : 'Montant récupéré sur le carnet en k€'}
                          value={Math.round(l.boni / 1000)}
                          step={50}
                          width="6em"
                          accent={l.boniSaisi}
                          onChange={(v) => maj((x) => ({ ...x, boniK: { ...x.boniK, [l.famille]: v } }))}
                        />
                        {l.boniSaisi && (
                          <button
                            onClick={() => maj((x) => { const boniK = { ...x.boniK }; delete boniK[l.famille]; return { ...x, boniK } })}
                            title="Revenir au calcul par le % de résorption"
                            aria-label={`Revenir au % pour ${l.famille}`}
                            className="rounded px-1 text-[15px] text-[#00725F] hover:bg-[#E3F1EA]"
                          >↺</button>
                        )}
                      </span>
                      {l.boni > Math.max(0, l.carnetFin) && <div className="text-[11px]" style={{ color: CORAIL }}>&gt; carnet 31/12</div>}
                    </td><td className={td}>{sk(l.depts)}</td><td className={td}>{sk(l.grandsComptes)}</td>
                    <td className={`${td} bg-[#F1F8F4] font-bold`}>{k(l.budget)}</td><td className={td}>{l.atterrissage > 0 ? pc(l.budget / l.atterrissage - 1) : '—'}</td>
                    <td className={td} style={{ color: oc < -0.03 ? CORAIL : undefined }}>{l.commandesN > 0 ? pc(oc) : '—'}</td>
                  </tr>
                )
              })}
            </tbody>
            <tfoot><tr>
              <td className={`${tf} sticky left-0 bg-white text-left`}>Total k€</td><td className={tf}>{k(T.atterrissage)}</td><td className={tf}>{pc(evol(T.nPeriode, T.n1Periode))}</td><td className={tf}>{pc(T.effetIso / T.atterrissage)}</td><td className={tf}>{sk(T.effetIso)}</td><td className={tf}>{sk(T.agences)}</td><td className={tf}>{sk(T.varCarnet)}</td><td className={tf}>{k(T.exces)}</td><td className={tf}></td><td className={tf}>{sk(T.boni)}</td><td className={tf}>{sk(T.depts)}</td><td className={tf}>{sk(T.grandsComptes)}</td><td className={`${tf} bg-[#F1F8F4]`}>{k(T.budget)}</td><td className={tf}>{pc(T.budget / T.atterrissage - 1)}</td><td className={tf}>{pc(T.commandesN1 / T.commandesN - 1)}</td>
            </tr></tfoot>
          </table>
        </div>
      </section>

      {/* 4. Leviers */}
      <section className="grid gap-6 md:grid-cols-2 2xl:grid-cols-4">
        <div className={carte}>
          <h3 className="text-[18px] font-bold">Développement d’agences</h3>
          <p className="mb-2 text-[13px] text-[#53665F]">Croissance <b>en plus</b> de l’hypothèse marché, appliquée au CA {anneeBase} de l’agence dans chaque famille.</p>
          {h.agences.length === 0 && <p className="text-[14px] text-[#53665F]">Aucune agence.</p>}
          {h.agences.map((a, i) => (
            <div key={a.agence} className="my-1.5 flex flex-wrap items-center gap-2 text-[14px]">
              <b className="min-w-[9em]">{a.agence}</b>
              <Champ label={`Croissance ${a.agence}`} value={a.pct} step={5} onChange={(v) => maj((x) => ({ ...x, agences: x.agences.map((y, j) => (j === i ? { ...y, pct: v } : y)) }))} /> %
              <span className="text-[#53665F]">{sk(caAgence(a.agence, a.pct))} k€</span>
              <button onClick={() => maj((x) => ({ ...x, agences: x.agences.filter((_, j) => j !== i) }))} className="ml-auto rounded-md border border-[#CFCAC0] px-2 py-0.5 text-[13px] text-[#53665F]">Retirer</button>
            </div>
          ))}
          <div className="mt-3 flex flex-wrap gap-2">
            <select aria-label="Agence à ajouter" value={agenceAjout} onChange={(e) => setAgenceAjout(e.target.value)} className="rounded-md border border-[#CFCAC0] px-2 py-1.5 text-[14px]">
              <option value="">Ajouter une agence…</option>
              {agencesDispo.filter((a) => !h.agences.some((x) => x.agence === a)).map((a) => <option key={a}>{a}</option>)}
            </select>
            <button disabled={!agenceAjout} onClick={() => { maj((x) => ({ ...x, agences: [...x.agences, { agence: agenceAjout, pct: 10 }] })); setAgenceAjout('') }} className="rounded-md border border-[#00725F] px-3 py-1.5 text-[14px] font-semibold text-[#00725F] disabled:opacity-40">Ajouter</button>
          </div>
        </div>

        <div className={carte}>
          <h3 className="text-[18px] font-bold">Nouveaux départements</h3>
          <div className="my-2 flex flex-wrap items-center gap-2 text-[14px] text-[#53665F]">
            CA en année pleine <Champ label="CA nouveaux départements" value={h.depts.montantK} step={50} width="6.5em" onChange={(v) => maj((x) => ({ ...x, depts: { ...x.depts, montantK: v } }))} /> k€
            <span className="ml-2">mois d’activité en {anneeBudget}</span>
            <Champ label="Mois d'activité" value={h.depts.mois} width="4em" onChange={(v) => maj((x) => ({ ...x, depts: { ...x.depts, mois: Math.min(12, Math.max(0, v)) } }))} />
          </div>
          <div className="flex items-center gap-2 text-[13px] text-[#53665F]">
            Répartition par famille (%) · total {mixTotal(h.depts.mix)} %
            <button onClick={() => maj((x) => ({ ...x, depts: { ...x.depts, mix: mixAtterrissage(base, x) } }))} className="rounded-md border border-[#CFCAC0] px-2 py-0.5">Mix {anneeBase}</button>
          </div>
          <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1.5 sm:grid-cols-3">
            {lignes.map((l) => (
              <label key={l.famille} className="flex items-center justify-between gap-2 text-[14px]">{l.famille}
                <Champ label={`Part ${l.famille} nouveaux départements`} value={h.depts.mix[l.famille] ?? 0} step={5} width="4.4em" onChange={(v) => maj((x) => ({ ...x, depts: { ...x.depts, mix: { ...x.depts.mix, [l.famille]: v } } }))} />
              </label>
            ))}
          </div>
        </div>

        <div className={carte}>
          <h3 className="text-[18px] font-bold">Transferts grands comptes Hitachi</h3>
          <div className="my-2 flex flex-wrap items-center gap-2 text-[14px] text-[#53665F]">
            CA transféré en {anneeBudget} <Champ label="CA transferts grands comptes Hitachi" value={h.grandsComptes.montantK} step={50} width="6.5em" onChange={(v) => maj((x) => ({ ...x, grandsComptes: { ...x.grandsComptes, montantK: v } }))} /> k€
          </div>
          <p className="text-[13px] text-[#53665F]">Familles concernées (%) · total {mixTotal(h.grandsComptes.mix)} %</p>
          <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1.5 sm:grid-cols-3">
            {lignes.map((l) => (
              <label key={l.famille} className="flex items-center justify-between gap-2 text-[14px]">{l.famille}
                <Champ label={`Part ${l.famille} transferts grands comptes Hitachi`} value={h.grandsComptes.mix[l.famille] ?? 0} step={5} width="4.4em" onChange={(v) => maj((x) => ({ ...x, grandsComptes: { ...x.grandsComptes, mix: { ...x.grandsComptes.mix, [l.famille]: v } } }))} />
              </label>
            ))}
          </div>
        </div>

        <div className={carte}>
          <h3 className="text-[18px] font-bold">Ce que le budget suppose en commandes</h3>
          <p className="mb-2 text-[13px] text-[#53665F]">Commandes implicites {anneeBudget} = budget − boni portefeuille, comparées à {anneeBase}. Une baisse n’est cohérente que si le surplus de carnet était de l’anticipation.</p>
          {(() => {
            const rows = lignes.filter((l) => l.commandesN > 200000).map((l) => ({ f: l.famille, v: l.commandesN1 / l.commandesN - 1 }))
            const mx = Math.max(0.15, ...rows.map((r) => Math.abs(r.v)))
            return rows.map((r) => (
              <div key={r.f} className="my-1 grid grid-cols-[5em_minmax(0,1fr)_4.5em] items-center gap-2 text-[14px]">
                <span>{r.f}</span>
                <div className="relative h-4 rounded bg-[#F2F6F3]">
                  <div className="absolute inset-y-0 left-1/2 border-l border-[#9DB0A8]" />
                  <div className="absolute inset-y-0.5 rounded-sm" style={{ [r.v < 0 ? 'right' : 'left']: '50%', width: `${(Math.abs(r.v) / mx) * 50}%`, background: r.v < 0 ? CORAIL : '#00725F' }} />
                </div>
                <span className="text-right tabular-nums">{pc(r.v)}</span>
              </div>
            ))
          })()}
        </div>
      </section>

      {/* 5. Achats */}
      <section className={carte}>
        <h2 className="text-[22px] font-bold tracking-tight">5. Budget achats à ISO stock</h2>
        <p className="mt-1 max-w-4xl text-[15px] text-[#3A4A44]">Achats = budget CA × (1 − taux de marge {anneeBase} de la famille) ± variation de stock voulue. Part Hitachi = part du coût des ventes {anneeBase} de la famille sur des articles de marque Hitachi.</p>
        <div className="mt-3 overflow-x-auto rounded-lg border border-[#E2DFD8]">
          <table className="w-full border-collapse text-[14px]">
            <thead><tr>
              <th className={`${th} sticky left-0 text-left`}>Famille</th><th className={th}>Taux de marge {anneeBase}</th><th className={th}>Achats équivalents {anneeBase}</th><th className={th}>Variation de stock voulue (k€)</th><th className={`${th} bg-[#E3F1EA]`}>Achats {anneeBudget}</th><th className={th}>Part Hitachi</th><th className={th}>Achats Hitachi {anneeBase}</th><th className={`${th} bg-[#E3F1EA]`}>Achats Hitachi {anneeBudget}</th><th className={th}>Évolution</th>
            </tr></thead>
            <tbody>
              {lignes.map((l) => (
                <tr key={l.famille}>
                  <td className={td0}>{l.famille}</td><td className={td}>{(l.tauxMarge * 100).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} %</td><td className={td}>{k(l.achatsN)}</td>
                  <td className={td}><Champ label={`Variation de stock ${l.famille}`} value={h.stockK[l.famille] ?? 0} step={10} onChange={(v) => maj((x) => ({ ...x, stockK: { ...x.stockK, [l.famille]: v } }))} /></td>
                  <td className={`${td} bg-[#F1F8F4] font-bold`}>{k(l.achats)}</td><td className={td}>{Math.round(l.partHitachi * 100)} %</td><td className={td}>{k(l.achatsN * l.partHitachi)}</td>
                  <td className={`${td} bg-[#F1F8F4] font-bold`}>{k(l.achats * l.partHitachi)}</td><td className={td}>{l.partHitachi > 0 && l.achatsN > 0 ? pc(l.achats / l.achatsN - 1) : ''}</td>
                </tr>
              ))}
            </tbody>
            <tfoot><tr>
              <td className={`${tf} sticky left-0 bg-white text-left`}>Total k€</td><td className={tf}>{((1 - T.achatsN / T.atterrissage) * 100).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} %</td><td className={tf}>{k(T.achatsN)}</td><td className={tf}></td><td className={`${tf} bg-[#F1F8F4]`}>{k(T.achats)}</td><td className={tf}>{T.achats ? Math.round((T.achatsHitachi / T.achats) * 100) : 0} %</td><td className={tf}>{k(T.achatsHitachiN)}</td><td className={`${tf} bg-[#F1F8F4]`}>{k(T.achatsHitachi)}</td><td className={tf}>{pc(T.achatsHitachi / T.achatsHitachiN - 1)}</td>
            </tr></tfoot>
          </table>
        </div>
      </section>

      <section className={`${carte} space-y-2 text-[14px] leading-relaxed text-[#3A4A44]`}>
        <h2 className="text-[18px] font-bold text-[#0D1F1A]">Méthode et limites</h2>
        <p>Facturé : indicateur factures mensuel {anneeBase} (hors statistique exclu). Expédié non facturé : BL ouverts nets des BR. Reste à sortir : PL et CDC à date de livraison ≤ 31/12, pondérés par les taux saisis.</p>
        <p>Le carnet au 01/01 ne voit pas les commandes annulées depuis : il est sans doute un peu sous-estimé, donc la hausse du carnet un peu surestimée. Les BL de fin {anneeBase - 1} facturés en janvier sont dans le CA {anneeBase}, comme les BL de fin {anneeBase} le sont ici : l’effet se compense à peu près.</p>
        <p>Le CA des agences est le facturé {anneeBase} par agence du collaborateur, mis à l’échelle de l’atterrissage de la famille. Les scénarios sont partagés entre les personnes qui ont accès à cet écran.</p>
      </section>
    </div>
  )
}
