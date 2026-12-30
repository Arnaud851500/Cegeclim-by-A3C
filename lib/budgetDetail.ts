// ============================================================================
// lib/budgetDetail.ts — Construction du budget : détail par famille de produits
// ----------------------------------------------------------------------------
// Créé le 27/12/2026. Données : RPC get_budget_detail (migration
// 20261227d_budget_detail_familles.sql), calculs macro : lib/budget.ts.
//
// Deux découpages, au choix :
//   'sage' : famille macro → famille Sage
//   'blg'  : famille BLG → sous-famille BLG
//
// Les hypothèses restent saisies par famille macro (écran /budget). Chaque ligne de détail
// garde la famille macro de ses articles et reçoit donc ses hypothèses :
//   - réel par ligne : facturé, expédié, carnet, historique, clients sortants, stocks, marges ;
//   - évolution du marché et développement d'agence : % appliqués à la ligne, agence par agence ;
//   - boni portefeuille : réparti selon l'excès de carnet de la ligne ;
//   - nouveaux départements et grands comptes : répartis selon l'atterrissage de la ligne ;
//   - coût des ventes N+1 : marge propre de la ligne, recalé sur le total de la famille macro ;
//   - stock cible : couverture visée × coût des ventes N+1 de la ligne.
// Le total du détail redonne donc l'écran /budget, famille macro par famille macro.
// Seule exception : la part Hitachi, mesurée sur chaque ligne (l'écran applique une part moyenne
// par famille macro) ; l'écart est affiché dans les contrôles de l'export.
// ============================================================================

import { supabase } from '@/lib/supabaseClient'
import {
  calculerBudget,
  couvertureMois,
  evolutionDe,
  ORDRE_FAMILLES,
  type BaseBudget,
  type ClientData,
  type Hypotheses,
  type LigneBudget,
  type StockBudget,
} from '@/lib/budget'

export type Decoupage = 'sage' | 'blg'

const COLONNES = ['facture', 'marge', 'expedie', 'pl', 'cdc_fin', 'carnet', 'carnet_debut', 'cout', 'cout_hitachi', 'n_periode', 'n1_periode', 'h3', 'h2', 'h1', 'stock', 'ouverture', 'cogs_n1', 'cogs_12m'] as const
type Mesures = Record<(typeof COLONNES)[number], number>

type LigneSource = { agence: string; macro: string; sage: string; blg: string; blgSous: string; m: Mesures }
type ClientSource = { code: string; agence: string; macro: string; sage: string; blg: string; blgSous: string; ca: number; marge: number }

export type DetailBudget = { lignes: LigneSource[]; clients: ClientSource[]; libelles: Record<string, string> }

const nb = (v: unknown) => {
  const x = Number(v)
  return Number.isFinite(x) ? x : 0
}

export async function chargerDetail(annee: number, codesClients: string[]): Promise<DetailBudget> {
  const { data, error } = await supabase.rpc('get_budget_detail', { p_annee: annee, p_clients: codesClients.length ? codesClients : null })
  if (error) throw error
  const d = data as { colonnes: string[]; lignes: [string, string, string, string, string, number[]][]; clients: [string, string, string, string, string, string, number, number][]; libelles: Record<string, string> }
  const rang = COLONNES.map((c) => d.colonnes.indexOf(c))
  return {
    lignes: d.lignes.map(([agence, macro, sage, blg, blgSous, v]) => ({
      agence, macro, sage, blg, blgSous,
      m: Object.fromEntries(COLONNES.map((c, i) => [c, nb(v[rang[i]])])) as Mesures,
    })),
    clients: d.clients.map(([code, agence, macro, sage, blg, blgSous, ca, marge]) => ({ code, agence, macro, sage, blg, blgSous, ca: nb(ca), marge: nb(marge) })),
    libelles: d.libelles ?? {},
  }
}

/** Hypothèses avec la variation de stock déduite de la couverture visée (même règle que l'écran /budget). */
export function appliquerCouverture(base: BaseBudget, h: Hypotheses, clients: ClientData[], stock: StockBudget | null) {
  const sansStock = calculerBudget(base, { ...h, stockK: {} }, clients, null)
  const achatsSansStock: Record<string, number> = Object.fromEntries(sansStock.lignes.map((l) => [l.famille, l.achats]))
  const cibles = Object.entries(h.couvCible ?? {}).filter(([, m]) => m > 0)
  if (!cibles.length || !stock) return { hCalc: h, achatsSansStock }
  const actuel = Object.fromEntries(stock.familles.map((f) => [f.famille, f.stockActuel]))
  const stockK = { ...h.stockK }
  cibles.forEach(([f, m]) => { stockK[f] = Math.round(((m * (achatsSansStock[f] ?? 0)) / 12 - (actuel[f] ?? 0)) / 1000) })
  return { hCalc: { ...h, stockK }, achatsSansStock }
}

/** Grandeurs additives d'une ligne de détail (tout s'additionne : les ratios se calculent ensuite). */
const ADDITIFS = [
  'h3', 'h2', 'h1', 'nPeriode', 'n1Periode',
  'facture', 'expedie', 'sortie', 'atterrissage', 'carnetDebut', 'carnetFin', 'varCarnet', 'commandesN',
  'perte', 'effetIso', 'agences', 'exces', 'boni', 'depts', 'grandsComptes', 'budget', 'commandesN1',
  'marge', 'achatsN', 'coutN1',
  'stockOuverture', 'cogsN1', 'stockActuel', 'cogs12m', 'varStock', 'stockCible',
  'achats', 'achatsHitachiN', 'achatsHitachi',
] as const
export type Valeurs = Record<(typeof ADDITIFS)[number], number>

export type Noeud = { cle: string; libelle: string; code: string; macros: string[]; v: Valeurs; enfants: Noeud[] }

export type ResultatDetail = {
  decoupage: Decoupage
  agence: string | null
  noeuds: Noeud[]
  total: Valeurs
  /** Lignes de l'écran /budget (famille macro) pour le même périmètre. */
  macro: LigneBudget[]
  controles: { libelle: string; ecran: number; detail: number; note?: string }[]
}

const vide = () => Object.fromEntries(ADDITIFS.map((k) => [k, 0])) as Valeurs
const ajouter = (a: Valeurs, b: Valeurs) => { ADDITIFS.forEach((k) => { a[k] += b[k] }) }

/** Répartit un montant selon des clés positives ; à défaut, selon la clé de secours, puis à parts égales. */
function repartir(montant: number, cles: number[], secours: number[]): number[] {
  if (!cles.length || !montant) return cles.map(() => 0)
  const pos = cles.map((x) => Math.max(0, x))
  const tot = pos.reduce((a, x) => a + x, 0)
  if (tot > 0) return pos.map((x) => (montant * x) / tot)
  const pos2 = secours.map((x) => Math.max(0, x))
  const tot2 = pos2.reduce((a, x) => a + x, 0)
  return pos2.map((x) => (tot2 > 0 ? (montant * x) / tot2 : montant / cles.length))
}

type Cellule = {
  macro: string; n1: string; n2: string
  m: Mesures
  perte: number; cliCa: number; cliMarge: number; retenuCa: number; retenuMarge: number
  parAgence: Map<string, { att: number; perte: number }>
}

/**
 * Détail du budget. h : hypothèses après appliquerCouverture (hCalc).
 * agence = null : entreprise ; sinon chiffres de l'agence (sans stock, comme à l'écran).
 */
export function calculerDetail(
  detail: DetailBudget, base: BaseBudget, h: Hypotheses, clients: ClientData[], stock: StockBudget | null,
  decoupage: Decoupage, agence: string | null = null,
): ResultatDetail {
  const ecran = calculerBudget(base, h, clients, agence)
  const cles = (l: { macro: string; sage: string; blg: string; blgSous: string }) =>
    decoupage === 'sage' ? [l.macro, l.sage] : [l.blg, l.blgSous]
  const attDe = (m: Mesures) => m.facture + m.expedie + (m.pl * h.tauxPl) / 100 + (m.cdc_fin * h.tauxCdc) / 100

  // 1. Regroupement par famille macro × ligne de détail (en gardant l'agence pour les évolutions propres).
  const cellules = new Map<string, Cellule>()
  const cellule = (l: { macro: string; sage: string; blg: string; blgSous: string }) => {
    const [n1, n2] = cles(l)
    const id = JSON.stringify([l.macro, n1, n2])
    let c = cellules.get(id)
    if (!c) {
      c = { macro: l.macro, n1, n2, m: Object.fromEntries(COLONNES.map((k) => [k, 0])) as Mesures, perte: 0, cliCa: 0, cliMarge: 0, retenuCa: 0, retenuMarge: 0, parAgence: new Map() }
      cellules.set(id, c)
    }
    return c
  }
  const surAgence = (c: Cellule, ag: string) => {
    let x = c.parAgence.get(ag)
    if (!x) { x = { att: 0, perte: 0 }; c.parAgence.set(ag, x) }
    return x
  }
  detail.lignes.forEach((l) => {
    if (agence != null && l.agence !== agence) return
    const c = cellule(l)
    COLONNES.forEach((k) => { c.m[k] += l.m[k] })
    surAgence(c, l.agence).att += attDe(l.m)
  })
  const pct = new Map(h.clientsSortants.map((c) => [c.code, Math.min(100, Math.max(0, nb(c.pct))) / 100]))
  detail.clients.forEach((l) => {
    const p = pct.get(l.code)
    if (p == null || (agence != null && l.agence !== agence)) return
    const c = cellule(l)
    c.perte += l.ca * p
    c.cliCa += l.ca
    c.cliMarge += l.marge
    c.retenuCa += l.ca * (1 - p)
    c.retenuMarge += l.marge * (1 - p)
    surAgence(c, l.agence).perte += l.ca * p
  })

  // 2. Calcul famille macro par famille macro, recalé sur la ligne de l'écran.
  const saisies = new Map((stock?.familles ?? []).filter((f) => f.ouvertureSaisie != null).map((f) => [f.famille, f.ouvertureSaisie as number]))
  const devPct = new Map<string, number>()
  h.agences.forEach((a) => devPct.set(a.agence, (devPct.get(a.agence) ?? 0) + nb(a.pct) / 100))
  const parMacro = new Map<string, Cellule[]>()
  cellules.forEach((c) => parMacro.set(c.macro, [...(parMacro.get(c.macro) ?? []), c]))

  const resultats: { c: Cellule; v: Valeurs }[] = []
  parMacro.forEach((cs, macro) => {
    const L = ecran.lignes.find((l) => l.famille === macro)
    const att = cs.map((c) => attDe(c.m))
    const effetIso = cs.map((c) => Array.from(c.parAgence).reduce((a, [ag, x]) => a + ((x.att - x.perte) * evolutionDe(h, ag, macro)) / 100, 0))
    const dev = cs.map((c) => Array.from(c.parAgence).reduce((a, [ag, x]) => a + (x.att - x.perte) * (devPct.get(ag) ?? 0), 0))
    const excesBrut = cs.map((c, i) => Math.max(0, c.m.carnet - (att[i] - c.m.facture - c.m.expedie) - c.m.carnet_debut * (1 + evolutionDe(h, agence, macro) / 100)))
    const exces = repartir(L?.exces ?? 0, excesBrut, att)
    const boni = repartir(L?.boni ?? 0, excesBrut, att)
    const depts = repartir(L?.depts ?? 0, att, att)
    const gc = repartir(L?.grandsComptes ?? 0, att, att)
    const budget = cs.map((c, i) => att[i] - c.perte + effetIso[i] + dev[i] + boni[i] + depts[i] + gc[i])

    // Coûts : marge propre de la ligne (si plausible), puis recalage sur le coût de la famille macro.
    const tauxCout = (ca: number, marge: number, secours: number) => {
      // Au-delà de 1 : normal pour les composants vendus en kit (le prix est porté par la ligne du kit).
      const t = ca !== 0 ? 1 - marge / ca : NaN
      return Number.isFinite(t) && t >= 0 && t <= 10 ? t : secours
    }
    const coutMacro = 1 - (L?.tauxMarge ?? 0)
    const coutMacroHors = 1 - (L?.tauxMargeHors ?? 0)
    const coutN = cs.map((c, i) => att[i] * tauxCout(c.m.facture, c.m.marge, coutMacro))
    const coutN1 = cs.map((c, i) => {
      const hors = tauxCout(c.m.facture - c.cliCa, c.m.marge - c.cliMarge, coutMacroHors)
      return (budget[i] - c.retenuCa) * hors + c.retenuCa * tauxCout(c.retenuCa, c.retenuMarge, hors)
    })
    const varTot = agence == null ? nb(h.stockK[macro]) * 1000 : 0
    // Écart réparti selon la taille de chaque ligne : reste juste quand ventes et avoirs se compensent.
    const recaler = (vals: number[], cible: number) => {
      const part = repartir(cible - vals.reduce((a, x) => a + x, 0), vals.map(Math.abs), att)
      return vals.map((x, i) => x + part[i])
    }
    const achatsN = recaler(coutN, L?.achatsN ?? 0)
    const coutVentes = recaler(coutN1, (L?.achats ?? 0) - varTot)

    // Stock : ouverture (la saisie par famille prime sur l'import), cible, variation.
    const saisie = saisies.get(macro)
    const ouverture = saisie == null || agence != null ? cs.map((c) => c.m.ouverture) : repartir(saisie, cs.map((c) => c.m.ouverture), cs.map((c) => c.m.stock))
    const mois = nb(h.couvCible?.[macro])
    let variation: number[]
    if (agence != null) variation = cs.map(() => 0)
    else if (mois > 0 && stock) {
      const brut = cs.map((c, i) => (mois * coutVentes[i]) / 12 - c.m.stock)
      const reste = repartir(varTot - brut.reduce((a, x) => a + x, 0), coutVentes, att) // arrondi au k€ de l'écran
      variation = brut.map((x, i) => x + reste[i])
    } else variation = repartir(varTot, cs.map((c) => c.m.stock), att)

    cs.forEach((c, i) => {
      const part = c.m.cout > 0 ? Math.min(1, Math.max(0, c.m.cout_hitachi / c.m.cout)) : 0
      const sortie = att[i] - c.m.facture - c.m.expedie
      const carnetFin = c.m.carnet - sortie
      const achats = coutVentes[i] + variation[i]
      resultats.push({
        c,
        v: {
          h3: c.m.h3, h2: c.m.h2, h1: c.m.h1, nPeriode: c.m.n_periode, n1Periode: c.m.n1_periode,
          facture: c.m.facture, expedie: c.m.expedie, sortie, atterrissage: att[i],
          carnetDebut: c.m.carnet_debut, carnetFin, varCarnet: carnetFin - c.m.carnet_debut, commandesN: att[i] + carnetFin - c.m.carnet_debut,
          perte: c.perte, effetIso: effetIso[i], agences: dev[i], exces: exces[i], boni: boni[i], depts: depts[i], grandsComptes: gc[i],
          budget: budget[i], commandesN1: budget[i] - boni[i],
          marge: c.m.marge, achatsN: achatsN[i], coutN1: coutVentes[i],
          stockOuverture: ouverture[i], cogsN1: c.m.cogs_n1, stockActuel: c.m.stock, cogs12m: c.m.cogs_12m,
          varStock: variation[i], stockCible: agence != null ? 0 : c.m.stock + variation[i],
          achats, achatsHitachiN: achatsN[i] * part, achatsHitachi: achats * part,
        },
      })
    })
  })

  // 3. Arbre à deux niveaux.
  const racines = new Map<string, Noeud>()
  const total = vide()
  const macroAjout = (n: Noeud, m: string) => { if (!n.macros.includes(m)) n.macros.push(m) }
  const rangMacro = (m: string) => { const i = ORDRE_FAMILLES.indexOf(m); return i < 0 ? 100 : i }
  resultats.forEach(({ c, v }) => {
    if (ADDITIFS.every((k) => Math.abs(v[k]) < 0.5)) return
    let r = racines.get(c.n1)
    if (!r) { r = { cle: c.n1, libelle: c.n1, code: '', macros: [], v: vide(), enfants: [] }; racines.set(c.n1, r) }
    let e = r.enfants.find((x) => x.cle === c.n2)
    if (!e) {
      e = { cle: c.n2, code: decoupage === 'sage' ? c.n2 : '', libelle: decoupage === 'sage' ? (detail.libelles[c.n2] ?? c.n2) : c.n2, macros: [], v: vide(), enfants: [] }
      r.enfants.push(e)
    }
    macroAjout(r, c.macro)
    macroAjout(e, c.macro)
    ajouter(r.v, v)
    ajouter(e.v, v)
    ajouter(total, v)
  })
  const noeuds = Array.from(racines.values())
  noeuds.forEach((r) => {
    r.macros.sort((a, b) => rangMacro(a) - rangMacro(b))
    r.enfants.forEach((e) => e.macros.sort((a, b) => rangMacro(a) - rangMacro(b)))
    r.enfants.sort((a, b) => b.v.budget - a.v.budget || b.v.stockActuel - a.v.stockActuel)
  })
  if (decoupage === 'sage') noeuds.sort((a, b) => rangMacro(a.cle) - rangMacro(b.cle) || a.cle.localeCompare(b.cle, 'fr'))
  else noeuds.sort((a, b) => b.v.budget - a.v.budget || b.v.stockActuel - a.v.stockActuel)

  const T = ecran.totaux
  const controles: ResultatDetail['controles'] = [
    { libelle: 'Atterrissage', ecran: T.atterrissage, detail: total.atterrissage },
    { libelle: 'Budget de ventes', ecran: T.budget, detail: total.budget },
    { libelle: 'Budget d’achats', ecran: T.achats, detail: total.achats },
  ]
  if (agence == null && stock) controles.push({ libelle: 'Stock actuel', ecran: stock.familles.reduce((a, f) => a + f.stockActuel, 0), detail: total.stockActuel })
  controles.push({ libelle: 'Achats Hitachi', ecran: T.achatsHitachi, detail: total.achatsHitachi, note: 'Écart normal : l’écran applique une part Hitachi moyenne par famille macro, le détail la part de chaque famille.' })
  return { decoupage, agence, noeuds, total, macro: ecran.lignes, controles }
}

// ---------------------------------------------------------------------------
// Colonnes communes à l'écran BLG et à l'export Excel
// ---------------------------------------------------------------------------

export type Format = 'eur' | 'pct' | 'mois'
export type Colonne = { titre: string; val: (v: Valeurs) => number; f: Format; fort?: boolean; aide?: string }
export type Onglet = { id: string; titre: string; intro: string; colonnes: Colonne[]; entrepriseSeule?: boolean }

const ratio = (a: number, b: number) => (b > 0 ? a / b : NaN)

export function onglets(anneeBase: number): Onglet[] {
  const N = anneeBase
  const B = anneeBase + 1
  return [
    {
      id: 'ventes', titre: `Budget ventes ${B}`,
      intro: `Atterrissage ${N} − clients sortants + marché + agences + carnet + nouveaux départements + grands comptes Hitachi.`,
      colonnes: [
        { titre: `Atterrissage ${N}`, val: (v) => v.atterrissage, f: 'eur' },
        { titre: 'Clients sortants', val: (v) => -v.perte, f: 'eur' },
        { titre: 'Évolution du marché', val: (v) => v.effetIso, f: 'eur' },
        { titre: 'Développement agences', val: (v) => v.agences, f: 'eur' },
        { titre: 'Boni portefeuille', val: (v) => v.boni, f: 'eur', aide: 'Réparti selon l’excès de carnet de la famille' },
        { titre: 'Nouveaux départements', val: (v) => v.depts, f: 'eur', aide: 'Réparti selon l’atterrissage' },
        { titre: 'Grands comptes Hitachi', val: (v) => v.grandsComptes, f: 'eur', aide: 'Réparti selon l’atterrissage' },
        { titre: `Budget ventes ${B}`, val: (v) => v.budget, f: 'eur', fort: true },
        { titre: `Évolution ${B}/${N}`, val: (v) => ratio(v.budget, v.atterrissage) - 1, f: 'pct' },
        { titre: `Marge budget ${B}`, val: (v) => v.budget - v.coutN1, f: 'eur' },
        { titre: 'Taux de marge', val: (v) => ratio(v.budget - v.coutN1, v.budget), f: 'pct' },
        { titre: `Commandes ${B} implicites`, val: (v) => v.commandesN1, f: 'eur' },
      ],
    },
    {
      id: 'atterrissage', titre: `Atterrissage ${N}`,
      intro: 'Facturé + expédié non facturé + reste à sortir au 31/12 ; évolution du carnet de commandes.',
      colonnes: [
        { titre: `Facturé ${N}`, val: (v) => v.facture, f: 'eur' },
        { titre: 'Expédié non facturé', val: (v) => v.expedie, f: 'eur' },
        { titre: 'Reste à sortir au 31/12', val: (v) => v.sortie, f: 'eur' },
        { titre: `Atterrissage ${N}`, val: (v) => v.atterrissage, f: 'eur', fort: true },
        { titre: `Évolution ${N}/${N - 1}`, val: (v) => ratio(v.atterrissage, v.h1) - 1, f: 'pct' },
        { titre: `Taux de marge ${N}`, val: (v) => ratio(v.marge, v.facture), f: 'pct' },
        { titre: 'Carnet 01/01', val: (v) => v.carnetDebut, f: 'eur' },
        { titre: 'Carnet 31/12 estimé', val: (v) => v.carnetFin, f: 'eur' },
        { titre: 'Variation du carnet', val: (v) => v.varCarnet, f: 'eur' },
        { titre: `Commandes ${N} implicites`, val: (v) => v.commandesN, f: 'eur' },
      ],
    },
    {
      id: 'stock', titre: 'Stock', entrepriseSeule: true,
      intro: `Évolution du stock ${N}, puis stock visé fin ${B} selon la couverture cible (mois de coût des ventes).`,
      colonnes: [
        { titre: `Stock 01/01/${N}`, val: (v) => v.stockOuverture, f: 'eur' },
        { titre: 'Couverture 01/01 (mois)', val: (v) => couvertureMois(v.stockOuverture, v.cogsN1), f: 'mois' },
        { titre: 'Stock actuel', val: (v) => v.stockActuel, f: 'eur' },
        { titre: `Évolution du stock ${N}`, val: (v) => v.stockActuel - v.stockOuverture, f: 'eur' },
        { titre: 'Évolution %', val: (v) => ratio(v.stockActuel, v.stockOuverture) - 1, f: 'pct' },
        { titre: 'Coût des ventes 12 mois', val: (v) => v.cogs12m, f: 'eur' },
        { titre: 'Couverture actuelle (mois)', val: (v) => couvertureMois(v.stockActuel, v.cogs12m), f: 'mois' },
        { titre: `Coût des ventes ${B}`, val: (v) => v.coutN1, f: 'eur' },
        { titre: `Stock visé fin ${B}`, val: (v) => v.stockCible, f: 'eur', fort: true },
        { titre: 'Couverture visée (mois)', val: (v) => couvertureMois(v.stockCible, v.coutN1), f: 'mois' },
        { titre: `Variation de stock ${B}`, val: (v) => v.varStock, f: 'eur' },
      ],
    },
    {
      id: 'achats', titre: `Budget achats ${B}`,
      intro: `Coût des ventes ${B} + variation de stock. Un montant négatif signale un stock actuel supérieur au besoin de l’année.`,
      colonnes: [
        { titre: `Achats ${N} (coût de l’atterrissage)`, val: (v) => v.achatsN, f: 'eur' },
        { titre: `Coût des ventes ${B}`, val: (v) => v.coutN1, f: 'eur' },
        { titre: `Variation de stock ${B}`, val: (v) => v.varStock, f: 'eur' },
        { titre: `Budget achats ${B}`, val: (v) => v.achats, f: 'eur', fort: true },
        { titre: `Évolution ${B}/${N}`, val: (v) => ratio(v.achats, v.achatsN) - 1, f: 'pct' },
        { titre: 'Part Hitachi', val: (v) => ratio(v.achatsHitachi, v.achats), f: 'pct' },
        { titre: `Achats Hitachi ${N}`, val: (v) => v.achatsHitachiN, f: 'eur' },
        { titre: `Achats Hitachi ${B}`, val: (v) => v.achatsHitachi, f: 'eur' },
      ],
    },
    {
      id: 'historique', titre: 'Historique des ventes',
      intro: `Chiffre d’affaires facturé des trois années précédentes, atterrissage ${N} et budget ${B}.`,
      colonnes: [
        { titre: `Facturé ${N - 3}`, val: (v) => v.h3, f: 'eur' },
        { titre: `Facturé ${N - 2}`, val: (v) => v.h2, f: 'eur' },
        { titre: `Facturé ${N - 1}`, val: (v) => v.h1, f: 'eur' },
        { titre: `Atterrissage ${N}`, val: (v) => v.atterrissage, f: 'eur' },
        { titre: `Évolution ${N} à période égale`, val: (v) => ratio(v.nPeriode, v.n1Periode) - 1, f: 'pct' },
        { titre: `Budget ventes ${B}`, val: (v) => v.budget, f: 'eur', fort: true },
        { titre: `Budget ${B} / ${N - 1}`, val: (v) => ratio(v.budget, v.h1) - 1, f: 'pct' },
      ],
    },
  ]
}
