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
 * ÉVOLUTION (11/12/2026) : section « Stock et couverture » (stock 01/01 importé par
 * référence ou saisi par famille, stock actuel SAGE, couvertures, couverture cible
 * fin N+1 qui fixe la variation de stock des achats). Migration 20261211d.
 * ÉVOLUTION (24/12/2026) : évolution du marché modifiable par agence (vue agence).
 * Vue entreprise : agences à valeur propre signalées sous le champ ; changer la valeur
 * de l'entreprise demande alors si elle s'applique à toutes les agences ou non.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import * as XLSX from 'xlsx'
import { supabase } from '@/lib/supabaseClient'
import {
  calculerBudget,
  calculerParAgence,
  chargerBase,
  chargerClients,
  chargerScenarios,
  chargerStock,
  completerHypotheses,
  couvertureMois,
  importerStockOuverture,
  lireFichierStock,
  saisirStockOuverture,
  stockOuverture,
  enregistrerScenario,
  evolutionDe,
  exceptionsEvolution,
  fixerEvolutionAgence,
  fixerEvolutionEntreprise,
  hypothesesParDefaut,
  mixAtterrissage,
  supprimerScenario,
  type BaseBudget,
  type ClientData,
  type Hypotheses,
  type Scenario,
  type StockBudget,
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

const pct = (v: number) => `${v > 0 ? '+' : ''}${v.toLocaleString('fr-FR', { maximumFractionDigits: 2 })} %`

/**
 * Champ d'évolution du marché. immediat : chaque frappe est appliquée. Sinon la valeur
 * n'est transmise qu'à la validation (Entrée ou sortie du champ), car elle ouvre une question.
 */
function ChampEvolution({ value, onChange, immediat, label, accent = false, title }: { value: number; onChange: (v: number) => void; immediat: boolean; label: string; accent?: boolean; title?: string }) {
  const [saisie, setSaisie] = useState<string | null>(null)
  const lire = (s: string) => {
    const x = parseFloat(s.replace(',', '.'))
    return Number.isFinite(x) ? x : null
  }
  return (
    <input
      type="number"
      aria-label={label}
      title={title}
      step={0.5}
      value={saisie ?? String(value)}
      onChange={(e) => {
        setSaisie(e.target.value)
        const v = lire(e.target.value)
        if (immediat && v != null) onChange(v)
      }}
      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur() } }}
      onBlur={() => {
        const v = saisie == null ? null : lire(saisie)
        setSaisie(null)
        if (!immediat && v != null && v !== value) onChange(v)
      }}
      className={`w-[5.2em] rounded-md border px-2 py-1 text-right text-[15px] tabular-nums focus:outline-none focus:ring-2 focus:ring-[#00725F] ${accent ? 'border-2 border-[#C7782C] bg-[#FFF4DC] font-semibold' : 'border-[#CFCAC0]'}`}
    />
  )
}

/** Question posée quand on change la valeur de l'entreprise alors que des agences ont la leur. */
function DialogueEvolution({ famille, ancienne, nouvelle, exceptions, onChoix, onAnnuler }: { famille: string; ancienne: number; nouvelle: number; exceptions: { agence: string; pct: number }[]; onChoix: (toutes: boolean) => void; onAnnuler: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = ref.current
    if (d && !d.open) {
      d.showModal()
      // Pas de bouton actif d'office : la touche Entrée qui valide la saisie ne doit pas répondre à la question.
      d.focus()
    }
  }, [])
  return (
    <dialog ref={ref} tabIndex={-1} aria-labelledby="titre-evolution" onCancel={(e) => { e.preventDefault(); onAnnuler() }} className="m-auto w-[min(34rem,calc(100vw-2rem))] rounded-2xl border border-[#E2DFD8] bg-white p-6 text-[#0D1F1A] shadow-xl outline-none backdrop:bg-black/50">
      <h2 id="titre-evolution" className="text-[20px] font-bold">Évolution {famille} : {pct(ancienne)} → {pct(nouvelle)}</h2>
      <p className="mt-2 text-[15px]">{exceptions.length > 1 ? 'Ces agences ont leur propre valeur' : 'Cette agence a sa propre valeur'} pour {famille} :</p>
      <ul className="mt-1 max-h-48 list-disc overflow-y-auto pl-5 text-[15px]">
        {exceptions.map((x) => <li key={x.agence}><b>{x.agence}</b> : {pct(x.pct)}</li>)}
      </ul>
      <p className="mt-3 text-[15px]">À quelles agences appliquer {pct(nouvelle)} ?</p>
      <div className="mt-4 flex flex-col gap-2">
        <button type="button" onClick={() => onChoix(false)} className="rounded-md bg-[#00725F] px-3 py-2 text-[15px] font-semibold text-white">Uniquement aux agences à {pct(ancienne)}</button>
        <button type="button" onClick={() => onChoix(true)} className="rounded-md border border-[#00725F] px-3 py-2 text-[15px] font-semibold text-[#00725F]">À toutes les agences</button>
        <button type="button" onClick={onAnnuler} className="rounded-md px-3 py-2 text-[15px] text-[#53665F]">Annuler, garder {pct(ancienne)}</button>
      </div>
    </dialog>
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
  /** Périmètre affiché dans les tableaux : '' = entreprise, sinon une agence. */
  const [perimetre, setPerimetre] = useState('')
  /** Changement de l'évolution entreprise en attente de réponse (des agences ont leur propre valeur). */
  const [evolEnAttente, setEvolEnAttente] = useState<{ famille: string; nouvelle: number } | null>(null)
  const [clients, setClients] = useState<ClientData[]>([])
  const [recherche, setRecherche] = useState('')
  const [trouves, setTrouves] = useState<ClientData[]>([])
  const [stock, setStock] = useState<StockBudget | null>(null)
  const [stockErreur, setStockErreur] = useState<string | null>(null)
  const [importEnCours, setImportEnCours] = useState(false)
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

  const rechargerStock = useCallback(async () => {
    try {
      setStock(await chargerStock(anneeBase))
      setStockErreur(null)
    } catch (e) {
      setStockErreur((e as { message?: string })?.message ?? 'Stock indisponible')
    }
  }, [anneeBase])
  useEffect(() => { void rechargerStock() }, [rechargerStock])

  const importerFichier = async (fichier: File) => {
    setImportEnCours(true)
    setStockErreur(null)
    try {
      const wb = XLSX.read(await fichier.arrayBuffer())
      // Plusieurs onglets (ex. inventaire Sage + versions retravaillées) : le dernier onglet lisible, avec valeur de préférence.
      const lus = wb.SheetNames.map((nomF) => ({ nomF, ...lireFichierStock(XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[nomF], { header: 1, raw: true })) }))
      const ok = lus.filter((x) => !x.erreur)
      const choisi = [...ok].reverse().find((x) => x.avecValeur) ?? ok[ok.length - 1]
      if (!choisi) throw new Error(lus[0]?.erreur ?? 'Fichier illisible')
      const { lignes } = choisi
      const total = lignes.reduce((a, l) => a + (l.valeur ?? 0), 0)
      const resume = `Onglet « ${choisi.nomF} » : ${lignes.length} lignes${choisi.avecValeur ? `, valeur ${M(total)}` : ' (sans valeur : PUMP actuel)'}.`
      if (!window.confirm(`${resume}\n${stock?.import.lignes ? `Remplacer l’import existant (${stock.import.lignes} lignes) ?` : 'Importer ?'}`)) return
      const nb = await importerStockOuverture(anneeBase, lignes)
      await rechargerStock()
      setMessage(`Stock au 01/01/${anneeBase} importé : ${nb} lignes`)
      setTimeout(() => setMessage(null), 4000)
    } catch (e) {
      setStockErreur(e instanceof Error ? e.message : (e as { message?: string })?.message ?? 'Import impossible')
    } finally {
      setImportEnCours(false)
    }
  }

  const saisirOuverture = async (famille: string, valeurK: number | null) => {
    try {
      await saisirStockOuverture(anneeBase, famille, valeurK)
      await rechargerStock()
    } catch (e) {
      setStockErreur((e as { message?: string })?.message ?? 'Saisie impossible')
    }
  }

  // Données (CA / marge par agence × famille) des clients sortants retenus dans les hypothèses.
  const codesSortants = (h?.clientsSortants ?? []).map((c) => c.code).sort().join('|')
  useEffect(() => {
    let annule = false
    const codes = codesSortants ? codesSortants.split('|') : []
    chargerClients(anneeBase, codes)
      .then((c) => { if (!annule) setClients(c) })
      .catch((e) => { if (!annule) setErreur((e as { message?: string })?.message ?? 'Clients sortants indisponibles') })
    return () => { annule = true }
  }, [anneeBase, codesSortants])

  const chercherClient = async () => {
    const q = recherche.trim()
    if (q.length < 2) return
    try {
      setTrouves(await chargerClients(anneeBase, null, q))
    } catch (e) {
      setErreur((e as { message?: string })?.message ?? 'Recherche impossible')
    }
  }

  const maj = (f: (x: Hypotheses) => Hypotheses) => {
    setH((x) => (x ? f(x) : x))
    setModifie(true)
  }

  const changerEvolution = (famille: string, v: number) => {
    if (!h) return
    if (perimetre) maj((x) => fixerEvolutionAgence(x, perimetre, famille, v))
    else if (exceptionsEvolution(h, famille).some((x) => x.pct !== v)) setEvolEnAttente({ famille, nouvelle: v })
    else maj((x) => fixerEvolutionEntreprise(x, famille, v, false))
  }

  // Couverture cible fin N+1 : variation de stock = stock cible (mois × coût des ventes N+1) − stock actuel.
  const achatsSansStock = useMemo(() => {
    if (!base || !h) return {} as Record<string, number>
    const r = calculerBudget(base, { ...h, stockK: {} }, clients, null)
    return Object.fromEntries(r.lignes.map((l) => [l.famille, l.achats]))
  }, [base, h, clients])
  const stockActuel = useMemo(() => Object.fromEntries((stock?.familles ?? []).map((f) => [f.famille, f.stockActuel])), [stock])
  const hCalc = useMemo(() => {
    if (!h) return h
    const derive = Object.entries(h.couvCible ?? {}).filter(([, m]) => m > 0)
    if (!derive.length || !stock) return h
    const stockK = { ...h.stockK }
    derive.forEach(([f, m]) => { stockK[f] = Math.round(((m * (achatsSansStock[f] ?? 0)) / 12 - (stockActuel[f] ?? 0)) / 1000) })
    return { ...h, stockK }
  }, [h, stock, achatsSansStock, stockActuel])

  const resEnt = useMemo(() => (base && hCalc ? calculerBudget(base, hCalc, clients, null) : null), [base, hCalc, clients])
  const res = useMemo(
    () => (base && hCalc ? (perimetre ? calculerBudget(base, hCalc, clients, perimetre) : resEnt) : null),
    [base, hCalc, clients, perimetre, resEnt],
  )
  const parAgence = useMemo(() => (base && hCalc ? calculerParAgence(base, hCalc, clients) : null), [base, hCalc, clients])
  const agencesDispo = useMemo(() => (base ? Array.from(new Set(base.agences.map((a) => a.agence))).sort((a, b) => a.localeCompare(b, 'fr')) : []), [base])
  const caAgence = useCallback(
    (agence: string, pct: number) =>
      base && h ? calculerBudget(base, { ...h, agences: [{ agence, pct }] }, clients, agence).totaux.agences : 0,
    [base, h, clients],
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
      [perimetre ? `Agence ${perimetre}` : 'Entreprise'],
      ['Famille', `Atterrissage ${anneeBase}`, 'Clients sortants', 'Évolution ISO %', 'Évolution ISO moyenne %', 'Effet ISO', 'Développement agence', 'Excès de carnet', 'Résorption %', 'Boni portefeuille', 'Nouveaux départements', 'Transferts grands comptes Hitachi', `Budget ${anneeBudget}`, `Commandes ${anneeBudget} implicites`, 'Taux de marge', 'Taux de marge hors clients sortants', `Achats ${anneeBudget}`, 'Part Hitachi', `Achats Hitachi ${anneeBudget}`],
      ...res.lignes.map((l) => [l.famille, r(l.atterrissage), r(-l.perte), evolutionDe(h, perimetre || null, l.famille), Math.round(l.evolutionReelle * 10000) / 100, r(l.effetIso), r(l.agences), r(l.exces), resorptionEffective(l, h.resorption[l.famille] ?? 0), r(l.boni), r(l.depts), r(l.grandsComptes), r(l.budget), r(l.commandesN1), Math.round(l.tauxMarge * 1000) / 10, Math.round(l.tauxMargeHors * 1000) / 10, r(l.achats), Math.round(l.partHitachi * 100), r(l.achats * l.partHitachi)]),
    ]
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(t2), `Budget ${anneeBudget}`)
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(t1), `Atterrissage ${anneeBase}`)
    const ans = [3, 2, 1].map((d) => String(anneeBase - d))
    const t0 = [
      ['Famille', ...ans, `Atterrissage ${anneeBase}`, `Évolution ${anneeBase}/${anneeBase - 1} à période égale`, `Évolution ISO ${anneeBudget} retenue %`],
      ...res.lignes.map((l) => [l.famille, ...ans.map((a) => r(l.historique[a] ?? 0)), r(l.atterrissage), Number.isFinite(l.evolPeriode) ? Math.round(l.evolPeriode * 1000) / 10 : '', Math.round(l.evolutionReelle * 10000) / 100]),
    ]
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(t0), 'Historique')
    if (parAgence) {
      const t3 = [
        ['Agence', `Atterrissage ${anneeBase}`, 'Variation carnet', 'Clients sortants', 'Effet ISO', 'Développement agence', 'Boni portefeuille', `Budget ${anneeBudget}`, 'Évolution %'],
        ...parAgence.lignes.map((a) => [a.agence, r(a.atterrissage), r(a.varCarnet), r(-a.perte), r(a.effetIso), r(a.agences), r(a.boni), r(a.budget), a.atterrissage ? Math.round((a.budget / a.atterrissage - 1) * 1000) / 10 : '']),
        ['Non réparti (nouveaux départements, transferts grands comptes Hitachi)', '', '', '', '', '', '', r(parAgence.nonReparti), ''],
        ['Entreprise', r(parAgence.entreprise.atterrissage), r(parAgence.entreprise.varCarnet), r(-parAgence.entreprise.perte), r(parAgence.entreprise.effetIso), r(parAgence.entreprise.agences), r(parAgence.entreprise.boni), r(parAgence.entreprise.budget), ''],
      ]
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(t3), 'Par agence')
      if (resEnt) {
        const fams = resEnt.lignes.map((l) => l.famille)
        const t5 = [
          ['Évolution ISO %', ...fams],
          ['Entreprise', ...fams.map((f) => evolutionDe(h, null, f))],
          ...parAgence.lignes.map((a) => [a.agence, ...fams.map((f) => evolutionDe(h, a.agence, f))]),
        ]
        XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(t5), 'Évolution par agence')
      }
    }
    if (stock) {
      const c = (v: number) => (Number.isFinite(v) ? Math.round(v * 10) / 10 : '')
      const t4 = [
        ['Famille', `Stock 01/01/${anneeBase}`, `Coût des ventes ${anneeBase - 1}`, 'Couverture 01/01 (mois)', 'Stock actuel', 'Coût des ventes 12 mois', 'Couverture actuelle (mois)', `Coût des ventes ${anneeBudget}`, `Couverture cible fin ${anneeBudget} (mois)`, `Variation de stock ${anneeBudget}`],
        ...stock.familles.map((f) => {
          const o = stockOuverture(f)
          return [f.famille, o == null ? '' : r(o), r(f.cogsN1), o == null ? '' : c(couvertureMois(o, f.cogsN1)), r(f.stockActuel), r(f.cogs12m), c(couvertureMois(f.stockActuel, f.cogs12m)), r(achatsSansStock[f.famille] ?? 0), h.couvCible?.[f.famille] || '', r((hCalc?.stockK[f.famille] ?? 0) * 1000)]
        }),
      ]
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(t4), 'Stock et couverture')
    }
    XLSX.writeFile(wb, `budget_${anneeBudget}_${nom.replace(/[^\w-]+/g, '_')}.xlsx`)
  }

  if (chargement && !base) return <div className="p-8 text-[#53665F]">Calcul de l’atterrissage {anneeBase} (facturé, BL, carnet)…</div>
  if (erreur && !base) return <div className="m-8 rounded-xl border border-[#E5533D] bg-[#FDF1EE] p-5 text-[#7A2A1C]">{erreur}</div>
  if (!base || !h || !res || !resEnt) return null

  const { lignes, totaux: T } = res
  const TE = resEnt.totaux
  const vueAgence = perimetre !== ''
  const rr = resEnt.lignes.find((l) => l.famille === 'R/R')
  const etapes = [
    { label: `Atterrissage ${anneeBase}`, court: String(anneeBase), v: TE.atterrissage, total: true },
    { label: 'Clients\nsortants', court: 'Sortants', v: -TE.perte },
    { label: 'Marché ISO', court: 'Marché', v: TE.effetIso },
    { label: 'Développement\nagence', court: 'Agences', v: TE.agences },
    { label: 'Portefeuille', court: 'Carnet', v: TE.boni },
    { label: 'Nouveaux\ndépartements', court: 'Dépts', v: TE.depts },
    { label: 'Transferts grands\ncomptes Hitachi', court: 'GC Hitachi', v: TE.grandsComptes },
    { label: `Budget ${anneeBudget}`, court: String(anneeBudget), v: TE.budget, total: true },
  ]
  const titrePerimetre = vueAgence ? `Agence ${perimetre}` : 'Entreprise'
  const bandeauVue = vueAgence ? (
    <div className="mt-2 flex flex-wrap items-center gap-2 rounded-md bg-[#FFF4DC] px-3 py-1.5 text-[13px] text-[#6B4E12]">
      Vue <b>{titrePerimetre}</b> · l’évolution ISO modifiée ici ne vaut que pour cette agence ; les autres hypothèses sont communes à l’entreprise ; boni portefeuille réparti au prorata de l’excès de carnet de l’agence ; nouveaux départements et transferts grands comptes non répartis.
      <button onClick={() => setPerimetre('')} className="ml-auto rounded border border-[#D9B25A] px-2 py-0.5">Revenir à l’entreprise</button>
    </div>
  ) : null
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
      {evolEnAttente && (
        <DialogueEvolution
          famille={evolEnAttente.famille}
          ancienne={evolutionDe(h, null, evolEnAttente.famille)}
          nouvelle={evolEnAttente.nouvelle}
          exceptions={exceptionsEvolution(h, evolEnAttente.famille)}
          onAnnuler={() => setEvolEnAttente(null)}
          onChoix={(toutes) => {
            const { famille, nouvelle } = evolEnAttente
            maj((x) => fixerEvolutionEntreprise(x, famille, nouvelle, toutes))
            setEvolEnAttente(null)
          }}
        />
      )}
      {/* En-tête : finding + pont */}
      <section className="rounded-2xl border p-5 md:p-7" style={{ background: pal.fond, color: pal.titre, borderColor: pal.fond === '#FFFFFF' ? '#E2DFD8' : pal.fond }}>
        <div className="mb-4 flex flex-wrap items-end justify-between gap-4">
          <div className="max-w-5xl">
            <h1 className="text-[28px] font-bold leading-tight tracking-tight md:text-[38px]">
              Budget {anneeBudget} à {M(TE.budget)} ({pc(TE.budget / TE.atterrissage - 1)}), dont {M(TE.boni)} tirés du carnet accumulé en {anneeBase}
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
        <div className="mt-2 grid grid-cols-2 gap-y-3 border-t pt-3 sm:grid-cols-3 lg:grid-cols-6" style={{ borderColor: pal.trait }}>
          {[[M(TE.atterrissage), `Atterrissage ${anneeBase}`], [M(TE.budget), `Budget ${anneeBudget}`], [pc(TE.budget / TE.atterrissage - 1), 'Évolution totale'], [`${sk(-TE.perte)} k€`, 'clients sortants'], [`${sk(TE.boni)} k€`, 'dont boni portefeuille'], [M(TE.achatsHitachi), `Achats Hitachi ${anneeBudget}`]].map(([v, l]) => (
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
        <span className="mx-1 h-6 border-l border-[#E2DFD8]" />
        <label htmlFor="perimetre" className="text-[14px] font-semibold">Périmètre</label>
        <select id="perimetre" value={perimetre} onChange={(e) => setPerimetre(e.target.value)} className="rounded-md border border-[#CFCAC0] bg-white px-2 py-1.5">
          <option value="">Entreprise</option>
          {(parAgence?.lignes ?? []).map((a) => <option key={a.agence} value={a.agence}>{a.agence}</option>)}
        </select>
        <span className="text-[13px] text-[#53665F]">
          {message ?? (modifie ? 'Modifications non enregistrées' : (() => { const s = scenarios.find((x) => x.nom === nom); return s ? `Enregistré le ${new Date(s.updated_at).toLocaleString('fr-FR')}${s.updated_by ? ` par ${s.updated_by}` : ''}` : 'Hypothèses de départ' })())}
        </span>
        {erreur && <span className="text-[13px] text-[#B23A26]">{erreur}</span>}
      </section>

      {/* 1. Atterrissage */}
      <section className={carte}>
        <h2 className="text-[22px] font-bold tracking-tight">1. Atterrissage {anneeBase} et évolution du carnet de commandes · {titrePerimetre}</h2>
        {bandeauVue}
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
            <p className="mt-2">Avec {pc(rr.evolutionReelle)} sur le CA et {rr.boniSaisi ? `${k(rr.boni)} k€ récupérés sur le carnet` : `${h.resorption['R/R'] ?? 0} % de résorption`}, le budget R/R est de {M(rr.budget)} : il suppose <b>{M(rr.commandesN1)} de commandes en {anneeBudget} ({pc(rr.commandesN1 / rr.commandesN - 1)})</b>.</p>
            <p className="mt-2">{rr.commandesN1 / rr.commandesN - 1 < -0.03 ? `Ce recul n’est cohérent que si une partie du carnet ${anneeBase} est de l’anticipation. Sinon, le budget R/R est prudent.` : `Le budget suppose des commandes au moins stables : vérifier que la demande ${anneeBase} n’était pas tirée par de l’anticipation.`}</p>
          </div>
        )}
      </section>

      {/* Historique */}
      <section className={carte}>
        <h2 className="text-[22px] font-bold tracking-tight">Historique du CA facturé par famille · {titrePerimetre}</h2>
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
                  <td className={`${td} bg-[#F1F8F4] font-bold`} title={l.evolutionReelle !== l.evolution ? `Moyenne : entreprise ${pc(l.evolution)}, certaines agences ont leur propre valeur` : undefined}>{pc(l.evolutionReelle)}</td>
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
        <h2 className="text-[22px] font-bold tracking-tight">3. Construction {anneeBudget} par famille · {titrePerimetre}</h2>
        {bandeauVue}
        <p className="mt-1 max-w-4xl text-[15px] text-[#3A4A44]">Évolution % : hypothèse à ISO périmètre et ISO marché, sur l’atterrissage ; saisie en vue entreprise, elle vaut pour toutes les agences ; saisie en vue agence, pour cette agence seule. Résorption : part de l’excès de carnet facturée en {anneeBudget} ; carnet normal = carnet au 01/01 × (1 + évolution). Le boni peut aussi se saisir directement en k€ (cadre vert) : il prime alors sur le %, qui s’affiche en conséquence ; ↺ revient au calcul par le %.</p>
        <div className="mt-3 overflow-x-auto rounded-lg border border-[#E2DFD8]">
          <table className="w-full border-collapse text-[14px]">
            <thead><tr>
              <th className={`${th} sticky left-0 text-left`}>Famille</th><th className={th}>Atterrissage {anneeBase}</th><th className={th}>Clients sortants</th><th className={th}>Repère {String(anneeBase).slice(2)}/{String(anneeBase - 1).slice(2)} {periode}</th><th className={th}>Évolution ISO %</th><th className={th}>Effet ISO</th><th className={th}>Développement agence</th><th className={th}>Variation carnet {anneeBase}</th><th className={th}>Excès de carnet</th><th className={th}>Résorption %</th><th className={th}>Boni portefeuille (k€)</th><th className={th}>Nouveaux dépts</th><th className={th}>Transferts GC Hitachi</th><th className={`${th} bg-[#E3F1EA]`}>Budget {anneeBudget}</th><th className={th}>vs {anneeBase}</th><th className={th}>Commandes {anneeBudget} vs {anneeBase}</th>
            </tr></thead>
            <tbody>
              {lignes.map((l) => {
                const evolEnt = evolutionDe(h, null, l.famille)
                const exceptions = exceptionsEvolution(h, l.famille)
                const propre = vueAgence && exceptions.some((x) => x.agence === perimetre)
                const oc = l.commandesN ? l.commandesN1 / l.commandesN - 1 : NaN
                return (
                  <tr key={l.famille}>
                    <td className={td0}>{l.famille}</td><td className={td}>{k(l.atterrissage)}</td>
                    <td className={td} style={{ color: l.perte > 0 ? CORAIL : undefined }}>{l.perte ? sk(-l.perte) : '—'}</td>
                    <td className={td} style={{ color: couleurEvol(l.evolPeriode) }}>{pc(l.evolPeriode)}</td>
                    <td className={td}>
                      <span className="inline-flex items-center gap-1">
                        {propre && (
                          <button
                            onClick={() => maj((x) => fixerEvolutionAgence(x, perimetre, l.famille, null))}
                            title={`Revenir à la valeur de l’entreprise (${pct(evolEnt)})`}
                            aria-label={`Revenir à la valeur de l’entreprise pour ${l.famille}`}
                            className="rounded px-1 text-[15px] text-[#00725F] hover:bg-[#E3F1EA]"
                          >↺</button>
                        )}
                        <ChampEvolution
                          key={perimetre}
                          label={`Évolution ${l.famille}${vueAgence ? ` ${perimetre}` : ''}`}
                          value={evolutionDe(h, perimetre || null, l.famille)}
                          immediat={vueAgence || exceptions.length === 0}
                          accent={propre}
                          title={!vueAgence && exceptions.length ? 'Entrée pour valider' : undefined}
                          onChange={(v) => changerEvolution(l.famille, v)}
                        />
                      </span>
                      {propre && <div className="text-[11px] text-[#8A5A12]">entreprise : {pct(evolEnt)}</div>}
                      {!vueAgence && exceptions.length > 0 && (
                        <div className="text-[11px] leading-snug text-[#8A5A12]" title={exceptions.map((x) => `${x.agence} : ${pct(x.pct)}`).join('\n')}>
                          {exceptions.slice(0, 2).map((x) => <div key={x.agence}>⚠ {x.agence} : {pct(x.pct)}</div>)}
                          {exceptions.length > 2 && <div>+ {exceptions.length - 2} autre{exceptions.length > 3 ? 's' : ''} agence{exceptions.length > 3 ? 's' : ''}</div>}
                          <div>moyenne : {pc(l.evolutionReelle)}</div>
                        </div>
                      )}
                    </td>
                    <td className={td} style={{ color: l.effetIso < 0 ? CORAIL : undefined }}>{sk(l.effetIso)}</td><td className={td}>{sk(l.agences)}</td><td className={td} style={{ color: l.varCarnet < 0 ? CORAIL : undefined }}>{sk(l.varCarnet)}</td><td className={td}>{k(l.exces)}</td>
                    <td className={td}>
                      {vueAgence ? (l.exces > 0 ? `${Math.round((l.boni / l.exces) * 100)} %` : '—') : <Champ
                        label={`Résorption ${l.famille}`}
                        value={resorptionEffective(l, h.resorption[l.famille] ?? 0)}
                        step={5}
                        onChange={(v) => maj((x) => {
                          const boniK = { ...x.boniK }
                          delete boniK[l.famille]
                          return { ...x, resorption: { ...x.resorption, [l.famille]: v }, boniK }
                        })}
                      />}
                    </td>
                    <td className={td}>
                      {vueAgence ? sk(l.boni) : <><span className="inline-flex items-center gap-1">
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
                      {l.boni > Math.max(0, l.carnetFin) && <div className="text-[11px]" style={{ color: CORAIL }}>&gt; carnet 31/12</div>}</>}
                    </td><td className={td}>{sk(l.depts)}</td><td className={td}>{sk(l.grandsComptes)}</td>
                    <td className={`${td} bg-[#F1F8F4] font-bold`}>{k(l.budget)}</td><td className={td}>{l.atterrissage > 0 ? pc(l.budget / l.atterrissage - 1) : '—'}</td>
                    <td className={td} style={{ color: oc < -0.03 ? CORAIL : undefined }}>{l.commandesN > 0 ? pc(oc) : '—'}</td>
                  </tr>
                )
              })}
            </tbody>
            <tfoot><tr>
              <td className={`${tf} sticky left-0 bg-white text-left`}>Total k€</td><td className={tf}>{k(T.atterrissage)}</td><td className={tf}>{T.perte ? sk(-T.perte) : '—'}</td><td className={tf}>{pc(evol(T.nPeriode, T.n1Periode))}</td><td className={tf}>{pc(T.effetIso / (T.atterrissage - T.perte))}</td><td className={tf}>{sk(T.effetIso)}</td><td className={tf}>{sk(T.agences)}</td><td className={tf}>{sk(T.varCarnet)}</td><td className={tf}>{k(T.exces)}</td><td className={tf}></td><td className={tf}>{sk(T.boni)}</td><td className={tf}>{sk(T.depts)}</td><td className={tf}>{sk(T.grandsComptes)}</td><td className={`${tf} bg-[#F1F8F4]`}>{k(T.budget)}</td><td className={tf}>{pc(T.budget / T.atterrissage - 1)}</td><td className={tf}>{pc(T.commandesN1 / T.commandesN - 1)}</td>
            </tr></tfoot>
          </table>
        </div>
      </section>

      {/* Budget par agence */}
      {parAgence && (
        <section className={carte}>
          <h2 className="text-[22px] font-bold tracking-tight">Budget {anneeBudget} par agence</h2>
          <p className="mt-1 max-w-4xl text-[15px] text-[#3A4A44]">Hypothèses de l’entreprise appliquées aux chiffres de chaque agence, sauf évolution de marché propre à l’agence, signalée sous son nom (facturé et marge par agence du collaborateur, expédié et carnet par agence du document). Cliquer une agence pour voir son détail par famille dans les tableaux.</p>
          <div className="mt-3 overflow-x-auto rounded-lg border border-[#E2DFD8]">
            <table className="w-full border-collapse text-[14px]">
              <thead><tr>
                <th className={`${th} sticky left-0 text-left`}>Agence</th><th className={th}>Atterrissage {anneeBase}</th><th className={th}>Variation carnet</th><th className={th}>Clients sortants</th><th className={th}>Effet ISO</th><th className={th}>Développement agence</th><th className={th}>Boni portefeuille</th><th className={`${th} bg-[#E3F1EA]`}>Budget {anneeBudget}</th><th className={th}>vs {anneeBase}</th><th className={th}>Achats {anneeBudget}</th>
              </tr></thead>
              <tbody>
                {parAgence.lignes.map((a) => (
                  <tr key={a.agence} onClick={() => setPerimetre(a.agence === perimetre ? '' : a.agence)} className={`cursor-pointer hover:bg-[#F2F6F3] ${a.agence === perimetre ? 'bg-[#FFF4DC]' : ''}`}>
                    <td className={`${td0} ${a.agence === perimetre ? 'bg-[#FFF4DC]' : ''} underline decoration-dotted underline-offset-2`}>
                      {a.agence}
                      {(() => {
                        const propres = resEnt.lignes.flatMap((l) => exceptionsEvolution(h, l.famille).filter((x) => x.agence === a.agence).map((x) => `${l.famille} ${pct(x.pct)}`))
                        return propres.length ? <span className="mt-0.5 block text-[11px] font-normal text-[#8A5A12]">Marché propre : {propres.join(' · ')}</span> : null
                      })()}
                    </td>
                    <td className={td}>{k(a.atterrissage)}</td>
                    <td className={td} style={{ color: a.varCarnet < 0 ? CORAIL : undefined }}>{sk(a.varCarnet)}</td>
                    <td className={td} style={{ color: a.perte > 0 ? CORAIL : undefined }}>{a.perte ? sk(-a.perte) : '—'}</td>
                    <td className={td}>{sk(a.effetIso)}</td><td className={td}>{a.agences ? sk(a.agences) : '—'}</td><td className={td}>{sk(a.boni)}</td>
                    <td className={`${td} bg-[#F1F8F4] font-bold`}>{k(a.budget)}</td>
                    <td className={td} style={{ color: couleurEvol(evol(a.budget, a.atterrissage)) }}>{pc(evol(a.budget, a.atterrissage))}</td>
                    <td className={td}>{k(a.achats)}</td>
                  </tr>
                ))}
                <tr>
                  <td className={`${td0} italic text-[#53665F]`}>Non réparti</td>
                  <td className={`${td} text-left italic text-[#53665F]`} colSpan={6}>Nouveaux départements et transferts grands comptes Hitachi</td>
                  <td className={`${td} bg-[#F1F8F4] font-bold`}>{sk(parAgence.nonReparti)}</td><td className={td}></td><td className={td}></td>
                </tr>
              </tbody>
              <tfoot><tr>
                <td className={`${tf} sticky left-0 bg-white text-left`}>Entreprise k€</td>
                <td className={tf}>{k(parAgence.entreprise.atterrissage)}</td><td className={tf}>{sk(parAgence.entreprise.varCarnet)}</td><td className={tf}>{sk(-parAgence.entreprise.perte)}</td>
                <td className={tf}>{sk(parAgence.entreprise.effetIso)}</td><td className={tf}>{sk(parAgence.entreprise.agences)}</td><td className={tf}>{sk(parAgence.entreprise.boni)}</td>
                <td className={`${tf} bg-[#F1F8F4]`}>{k(parAgence.entreprise.budget)}</td><td className={tf}>{pc(evol(parAgence.entreprise.budget, parAgence.entreprise.atterrissage))}</td><td className={tf}>{k(parAgence.entreprise.achats)}</td>
              </tr></tfoot>
            </table>
          </div>
        </section>
      )}

      {/* 4. Leviers */}
      <section className="grid gap-6 md:grid-cols-2 2xl:grid-cols-4">
        <div className={`${carte} md:col-span-2 2xl:col-span-4`}>
          <h3 className="text-[18px] font-bold">Clients sortants</h3>
          <p className="mb-2 text-[13px] text-[#53665F]">Clients servis en {anneeBase} qui ne le seront plus en {anneeBudget} : leur CA est retiré de la base (avant l’évolution marché) et leur marge est exclue du taux de marge qui sert au budget achats. % de perte = part de leur CA {anneeBase} qui disparaît.</p>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-[14px]">
              <thead><tr>
                <th className={`${th} text-left`}>Client</th><th className={th}>CA {anneeBase}</th><th className={th}>Taux de marge</th><th className={th}>Familles principales</th><th className={th}>Perte en {anneeBudget}</th><th className={th}>CA retiré</th><th className={th}></th>
              </tr></thead>
              <tbody>
                {h.clientsSortants.length === 0 && <tr><td className={`${td} text-left text-[#53665F]`} colSpan={7}>Aucun client sortant.</td></tr>}
                {h.clientsSortants.map((c, i) => {
                  const d = clients.find((x) => x.code === c.code)
                  const fams = d
                    ? Object.entries(d.lignes.reduce<Record<string, number>>((a, l) => ({ ...a, [l.famille]: (a[l.famille] ?? 0) + l.ca }), {}))
                        .sort((a, b) => b[1] - a[1]).slice(0, 3).map(([f, v]) => `${f} ${k(v)}`).join(' · ')
                    : '…'
                  return (
                    <tr key={c.code}>
                      <td className={`${td} text-left`}><b>{c.nom}</b> <span className="text-[#53665F]">{c.code}</span></td>
                      <td className={td}>{d ? k(d.ca) : '…'}</td>
                      <td className={td} style={{ color: d && d.ca && d.marge / d.ca < 0.2 ? CORAIL : undefined }}>{d && d.ca ? `${((d.marge / d.ca) * 100).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} %` : '…'}</td>
                      <td className={`${td} text-[#53665F]`}>{fams}</td>
                      <td className={td}><Champ label={`Perte ${c.nom}`} value={c.pct} step={10} onChange={(v) => maj((x) => ({ ...x, clientsSortants: x.clientsSortants.map((y, j) => (j === i ? { ...y, pct: Math.min(100, Math.max(0, v)) } : y)) }))} /> %</td>
                      <td className={td} style={{ color: CORAIL }}>{d ? sk((-d.ca * c.pct) / 100) : '…'}</td>
                      <td className={td}><button onClick={() => maj((x) => ({ ...x, clientsSortants: x.clientsSortants.filter((_, j) => j !== i) }))} className="rounded-md border border-[#CFCAC0] px-2 py-0.5 text-[13px] text-[#53665F]">Retirer</button></td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <form className="mt-3 flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); void chercherClient() }}>
            <input value={recherche} onChange={(e) => setRecherche(e.target.value)} placeholder="Code ou nom du client" aria-label="Rechercher un client" className="w-64 rounded-md border border-[#CFCAC0] px-2 py-1.5 text-[15px]" />
            <button type="submit" className="rounded-md border border-[#00725F] px-3 py-1.5 text-[14px] font-semibold text-[#00725F]">Rechercher</button>
            {trouves.length > 0 && <button type="button" onClick={() => setTrouves([])} className="text-[13px] text-[#53665F] underline">Fermer</button>}
          </form>
          {trouves.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-2">
              {trouves.filter((t) => !h.clientsSortants.some((c) => c.code === t.code)).map((t) => (
                <button
                  key={t.code}
                  onClick={() => { maj((x) => ({ ...x, clientsSortants: [...x.clientsSortants, { code: t.code, nom: t.nom, pct: 100 }] })); setTrouves([]); setRecherche('') }}
                  className="rounded-full border border-[#CFCAC0] px-3 py-1 text-[13px] hover:bg-[#F2F6F3]"
                >
                  + {t.nom} ({t.code}) · {k(t.ca)} k€ · {t.ca ? `${((t.marge / t.ca) * 100).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} %` : '—'}
                </button>
              ))}
            </div>
          )}
        </div>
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

      {/* 4 bis. Stock et couverture */}
      {!vueAgence && (
        <section className={carte}>
          <div className="flex flex-wrap items-baseline justify-between gap-3">
            <h2 className="text-[22px] font-bold tracking-tight">Stock et couverture · Entreprise</h2>
            <label className={`cursor-pointer rounded-md border border-[#CFCAC0] px-3 py-1.5 text-[14px] text-[#53665F] ${importEnCours ? 'opacity-60' : ''}`}>
              {importEnCours ? 'Import…' : `Importer le stock au 01/01/${anneeBase} (xlsx, csv)`}
              <input type="file" accept=".xlsx,.xls,.csv" className="hidden" disabled={importEnCours} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void importerFichier(f) }} />
            </label>
          </div>
          <p className="mt-1 max-w-5xl text-[15px] text-[#3A4A44]">
            Couverture = stock ÷ coût des ventes (CA − marge) × 12, en mois. Stock au 01/01/{anneeBase} : import par référence (valeur du fichier, à défaut quantité × PUMP actuel) ou saisie en k€ par famille, qui prime. Stock actuel : SAGE ({fmtDate(stock?.photoStock ?? null)}).
            Une <b>couverture cible fin {anneeBudget}</b> fixe la variation de stock du budget achats : stock cible (mois × coût des ventes {anneeBudget}) − stock actuel.
          </p>
          {stock?.import.lignes ? (
            <p className="mt-1 text-[13px] text-[#53665F]">
              Import : {stock.import.refs.toLocaleString('fr-FR')} références, {stock.import.valoriseFichier === stock.import.lignes ? 'valeur du fichier' : `${stock.import.valoriseFichier} valorisées par le fichier, le reste au PUMP actuel`} · {fmtDate(stock.import.le)}
              {(() => { const inc = stock.familles.reduce((a, f) => a + f.refsInconnues, 0); const sp = stock.familles.reduce((a, f) => a + f.refsSansPrix, 0); return inc || sp ? ` · ${inc} références inconnues de SAGE, ${sp} sans prix` : '' })()}
            </p>
          ) : null}
          {stockErreur && <p className="mt-2 rounded-md bg-[#FDF1EE] px-3 py-1.5 text-[13px] text-[#7A2A1C]">{stockErreur}</p>}
          {stock && (
            <div className="mt-3 overflow-x-auto rounded-lg border border-[#E2DFD8]">
              <table className="w-full border-collapse text-[14px]">
                <thead><tr>
                  <th className={`${th} sticky left-0 text-left`}>Famille</th>
                  <th className={th}>Stock 01/01/{anneeBase} (k€)</th><th className={th}>Saisie (k€)</th><th className={th}>Coût des ventes {anneeBase - 1}</th><th className={th}>Couverture 01/01 (mois)</th>
                  <th className={th}>Stock actuel (k€)</th><th className={th}>Variation depuis 01/01</th><th className={th}>Coût des ventes 12 mois</th><th className={th}>Couverture actuelle (mois)</th>
                  <th className={th}>Coût des ventes {anneeBudget}</th><th className={`${th} bg-[#E3F1EA]`}>Couverture cible fin {anneeBudget} (mois)</th><th className={th}>Stock cible (k€)</th><th className={th}>Variation de stock {anneeBudget} (k€)</th>
                </tr></thead>
                <tbody>
                  {stock.familles.filter((f) => f.famille !== 'Inconnue' || f.refs > 0).map((f) => {
                    const ouv = stockOuverture(f)
                    const cv = achatsSansStock[f.famille] ?? 0
                    const cible = h.couvCible?.[f.famille] ?? 0
                    const stockCible = cible > 0 ? (cible * cv) / 12 : null
                    const fmtM = (v: number) => (Number.isFinite(v) ? v.toLocaleString('fr-FR', { maximumFractionDigits: 1 }) : '—')
                    return (
                      <tr key={f.famille}>
                        <td className={td0}>{f.famille}</td>
                        <td className={td} title={f.ouvertureImport != null ? `Import : ${k(f.ouvertureImport)} k€` : undefined}>{ouv == null ? '—' : k(ouv)}</td>
                        <td className={td}>
                          <input
                            key={`${f.famille}-${f.ouvertureSaisie ?? ''}`}
                            type="number"
                            aria-label={`Stock au 01/01 saisi ${f.famille}`}
                            defaultValue={f.ouvertureSaisie == null ? '' : Math.round(f.ouvertureSaisie / 1000)}
                            placeholder={f.ouvertureImport == null ? '' : 'import'}
                            onBlur={(e) => { const v = e.target.value.trim(); const ancien = f.ouvertureSaisie == null ? '' : String(Math.round(f.ouvertureSaisie / 1000)); if (v !== ancien) void saisirOuverture(f.famille, v === '' ? null : num(v)) }}
                            className="w-[5.2em] rounded-md border border-[#CFCAC0] px-2 py-1 text-right text-[15px] tabular-nums focus:outline-none focus:ring-2 focus:ring-[#00725F]"
                          />
                        </td>
                        <td className={td}>{k(f.cogsN1)}</td>
                        <td className={`${td} font-semibold`}>{ouv == null ? '—' : fmtM(couvertureMois(ouv, f.cogsN1))}</td>
                        <td className={td}>{k(f.stockActuel)}</td>
                        <td className={td} style={{ color: ouv != null ? couleurEvol(-(f.stockActuel - ouv) / Math.max(1, ouv)) : undefined }}>{ouv == null ? '—' : sk(f.stockActuel - ouv)}</td>
                        <td className={td}>{k(f.cogs12m)}</td>
                        <td className={`${td} font-semibold`}>{fmtM(couvertureMois(f.stockActuel, f.cogs12m))}</td>
                        <td className={td}>{k(cv)}</td>
                        <td className={`${td} bg-[#F1F8F4]`}>
                          <Champ label={`Couverture cible ${f.famille}`} value={cible} step={0.5} width="4.6em" accent={cible > 0} title="0 = pas de cible : variation de stock saisie dans le budget achats" onChange={(v) => maj((x) => ({ ...x, couvCible: { ...x.couvCible, [f.famille]: Math.max(0, v) } }))} />
                        </td>
                        <td className={td}>{stockCible == null ? '—' : k(stockCible)}</td>
                        <td className={`${td} font-semibold`}>{stockCible == null ? <span className="text-[#8A958F]">{sk((h.stockK[f.famille] ?? 0) * 1000)} saisie</span> : sk(stockCible - f.stockActuel)}</td>
                      </tr>
                    )
                  })}
                </tbody>
                <tfoot>{(() => {
                  const F = stock.familles
                  const ouvT = F.reduce((a, f) => a + (stockOuverture(f) ?? 0), 0)
                  const avecOuv = F.some((f) => stockOuverture(f) != null)
                  const n1 = F.reduce((a, f) => a + f.cogsN1, 0), c12 = F.reduce((a, f) => a + f.cogs12m, 0), act = F.reduce((a, f) => a + f.stockActuel, 0)
                  const cvT = F.reduce((a, f) => a + (achatsSansStock[f.famille] ?? 0), 0)
                  const varT = F.reduce((a, f) => a + (hCalc?.stockK[f.famille] ?? 0) * 1000, 0)
                  const fm = (v: number) => (Number.isFinite(v) ? v.toLocaleString('fr-FR', { maximumFractionDigits: 1 }) : '—')
                  return (
                    <tr>
                      <td className={`${tf} sticky left-0 bg-white text-left`}>Total k€</td>
                      <td className={tf}>{avecOuv ? k(ouvT) : '—'}</td><td className={tf}></td><td className={tf}>{k(n1)}</td><td className={tf}>{avecOuv ? fm(couvertureMois(ouvT, n1)) : '—'}</td>
                      <td className={tf}>{k(act)}</td><td className={tf}>{avecOuv ? sk(act - ouvT) : '—'}</td><td className={tf}>{k(c12)}</td><td className={tf}>{fm(couvertureMois(act, c12))}</td>
                      <td className={tf}>{k(cvT)}</td><td className={`${tf} bg-[#F1F8F4]`}>{fm(couvertureMois(act + varT, cvT))}</td><td className={tf}>{k(act + varT)}</td><td className={tf}>{sk(varT)}</td>
                    </tr>
                  )
                })()}</tfoot>
              </table>
            </div>
          )}
        </section>
      )}

      {/* 5. Achats */}
      <section className={carte}>
        <h2 className="text-[22px] font-bold tracking-tight">5. Budget achats à ISO stock · {titrePerimetre}</h2>
        {bandeauVue}
        <p className="mt-1 max-w-4xl text-[15px] text-[#3A4A44]">Achats = budget CA × (1 − taux de marge {anneeBase} de la famille <b>hors clients sortants</b>) ± variation de stock voulue (saisie, ou fixée par la couverture cible) : la faible marge d’un client qui ne sera plus servi n’est pas reportée sur {anneeBudget}. Part Hitachi = part du coût des ventes {anneeBase} de la famille sur des articles de marque Hitachi.</p>
        <div className="mt-3 overflow-x-auto rounded-lg border border-[#E2DFD8]">
          <table className="w-full border-collapse text-[14px]">
            <thead><tr>
              <th className={`${th} sticky left-0 text-left`}>Famille</th><th className={th}>Taux de marge {anneeBase}</th><th className={th}>Taux de marge hors clients sortants</th><th className={th}>Achats équivalents {anneeBase}</th><th className={th}>Variation de stock voulue (k€)</th><th className={`${th} bg-[#E3F1EA]`}>Achats {anneeBudget}</th><th className={th}>Part Hitachi</th><th className={th}>Achats Hitachi {anneeBase}</th><th className={`${th} bg-[#E3F1EA]`}>Achats Hitachi {anneeBudget}</th><th className={th}>Évolution</th>
            </tr></thead>
            <tbody>
              {lignes.map((l) => (
                <tr key={l.famille}>
                  <td className={td0}>{l.famille}</td><td className={td}>{(l.tauxMarge * 100).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} %</td>
                  <td className={td} style={{ fontWeight: Math.abs(l.tauxMargeHors - l.tauxMarge) > 0.0005 ? 700 : undefined }}>{(l.tauxMargeHors * 100).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} %</td><td className={td}>{k(l.achatsN)}</td>
                  <td className={td}>{vueAgence ? '—' : (h.couvCible?.[l.famille] ?? 0) > 0 ? <span title="Fixée par la couverture cible (section Stock et couverture)">{sk((hCalc?.stockK[l.famille] ?? 0) * 1000)} <span className="text-[12px] text-[#53665F]">cible {h.couvCible[l.famille]} mois</span></span> : <Champ label={`Variation de stock ${l.famille}`} value={h.stockK[l.famille] ?? 0} step={10} onChange={(v) => maj((x) => ({ ...x, stockK: { ...x.stockK, [l.famille]: v } }))} />}</td>
                  <td className={`${td} bg-[#F1F8F4] font-bold`}>{k(l.achats)}</td><td className={td}>{Math.round(l.partHitachi * 100)} %</td><td className={td}>{k(l.achatsN * l.partHitachi)}</td>
                  <td className={`${td} bg-[#F1F8F4] font-bold`}>{k(l.achats * l.partHitachi)}</td><td className={td}>{l.partHitachi > 0 && l.achatsN > 0 ? pc(l.achats / l.achatsN - 1) : ''}</td>
                </tr>
              ))}
            </tbody>
            <tfoot><tr>
              <td className={`${tf} sticky left-0 bg-white text-left`}>Total k€</td><td className={tf}>{((1 - T.achatsN / T.atterrissage) * 100).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} %</td><td className={tf}>{T.budget ? ((1 - (T.achats - lignes.reduce((a, l) => a + (vueAgence ? 0 : (hCalc?.stockK[l.famille] ?? 0) * 1000), 0)) / T.budget) * 100).toLocaleString('fr-FR', { maximumFractionDigits: 1 }) : '—'} %</td><td className={tf}>{k(T.achatsN)}</td><td className={tf}></td><td className={`${tf} bg-[#F1F8F4]`}>{k(T.achats)}</td><td className={tf}>{T.achats ? Math.round((T.achatsHitachi / T.achats) * 100) : 0} %</td><td className={tf}>{k(T.achatsHitachiN)}</td><td className={`${tf} bg-[#F1F8F4]`}>{k(T.achatsHitachi)}</td><td className={tf}>{pc(T.achatsHitachi / T.achatsHitachiN - 1)}</td>
            </tr></tfoot>
          </table>
        </div>
      </section>

      <section className={`${carte} space-y-2 text-[14px] leading-relaxed text-[#3A4A44]`}>
        <h2 className="text-[18px] font-bold text-[#0D1F1A]">Méthode et limites</h2>
        <p>Facturé : indicateur factures mensuel {anneeBase} (hors statistique exclu). Expédié non facturé : BL ouverts nets des BR. Reste à sortir : PL et CDC à date de livraison ≤ 31/12, pondérés par les taux saisis.</p>
        <p>Le carnet au 01/01 ne voit pas les commandes annulées depuis : il est sans doute un peu sous-estimé, donc la hausse du carnet un peu surestimée. Les BL de fin {anneeBase - 1} facturés en janvier sont dans le CA {anneeBase}, comme les BL de fin {anneeBase} le sont ici : l’effet se compense à peu près.</p>
        <p>Développement agence : % appliqué à l’atterrissage {anneeBase} de l’agence (facturé par agence du collaborateur, expédié et carnet par agence du document), hors clients sortants. Vue agence : carnet au 01/01 réparti selon l’agence des lignes de facture, qui peut différer de celle du collaborateur. Les scénarios sont partagés entre les personnes qui ont accès à cet écran.</p>
        <p>Évolution propre à une agence : elle ne modifie que cette agence et le total de l’entreprise. Le boni portefeuille des autres agences ne bouge pas ; un boni saisi en k€ garde son montant et sa répartition.</p>
        <p>Clients sortants : CA et marge facturés {anneeBase} du client par agence et famille. Le CA conservé (perte &lt; 100 %) garde sa propre marge dans le calcul des achats.</p>
      </section>
    </div>
  )
}
