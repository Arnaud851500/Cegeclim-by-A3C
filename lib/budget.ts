// ============================================================================
// lib/budget.ts — Construction du budget de CA N+1 par famille (écran /budget)
// ----------------------------------------------------------------------------
// Créé le 10/12/2026. Données : RPC get_budget_base (migration
// 20261210_budget_construction.sql), hypothèses : table budget_hypotheses.
//
// Construction, par famille macro :
//   Atterrissage N   = facturé + expédié non facturé + reste à sortir au 31/12
//                      (PL × taux PL + CDC dues au 31/12 × taux CDC)
//   Carnet 31/12 est = carnet du jour − reste à sortir
//   Variation carnet = carnet 31/12 − carnet 01/01 (reconstitué)
//   Commandes N      = atterrissage + variation carnet
//   Budget N+1       = atterrissage × (1 + évolution ISO)
//                      + agences (croissance en plus du marché, sur leur CA N)
//                      + boni portefeuille (excès de carnet × % résorption ;
//                        carnet normal = carnet 01/01 × (1 + évolution) ;
//                        ou montant saisi en k€ par famille, prioritaire sur le %)
//                      + nouveaux départements + transferts grands comptes Hitachi
//                      − clients sortants (CA N du client × % de perte ; l'évolution
//                        ISO s'applique à l'atterrissage hors CA perdu)
//   Commandes N+1 implicites = budget − boni portefeuille
//   Achats N+1 à ISO stock = budget × (1 − taux de marge N hors clients sortants)
//                      (le CA conservé d'un client sortant garde sa propre marge)
//                      + variation de stock
//
// ÉVOLUTION (11/12/2026) : clients sortants (RPC get_budget_clients, migration
// 20261211_budget_clients_sortants.sql) et détail par agence (familles_agence,
// migration 20261211b_budget_detail_agence.sql). En vue agence : même calcul sur
// les chiffres de l'agence ; le boni portefeuille de chaque famille est réparti au
// prorata de l'excès de carnet des agences ; nouveaux départements et transferts
// grands comptes restent « non répartis ». La somme des agences + non réparti
// redonne le budget entreprise.
//
// ÉVOLUTION (24/12/2026) : évolution du marché propre à une agence (evolutionAgence).
// Une agence sans valeur propre suit celle de l'entreprise. L'effet ISO de l'entreprise
// est la somme des effets par agence. Une valeur propre ne déplace jamais les chiffres
// des autres agences : la clé de répartition du boni portefeuille reste calculée avec
// l'évolution de l'entreprise, et un boni saisi en k€ garde son montant et sa répartition.
// ============================================================================

import { supabase } from '@/lib/supabaseClient'

export type BaseFamille = {
  famille: string
  facture: number
  marge: number
  expedie: number
  pl: number
  cdc_fin: number
  carnet: number
  carnet_debut: number
  part_hitachi: number
  /** CA facturé des années précédentes (clé = année). */
  historique: Record<string, number>
  /** CA facturé N et N-1 de janvier au dernier mois complet de N. */
  n_periode: number
  n1_periode: number
}

export type BaseBudget = {
  annee: number
  photo: string
  derniere_facture: string | null
  mois_clos: number
  familles: BaseFamille[]
  agences: { agence: string; famille: string; ca: number }[]
  /** Mêmes grandeurs par agence × famille ; la somme redonne « familles ». */
  familles_agence: (BaseFamille & { agence: string })[]
}

/** Client dont le CA ne sera plus fait en N+1 (CA / marge N par agence × famille). */
export type ClientData = {
  code: string
  nom: string
  ca: number
  marge: number
  lignes: { agence: string; famille: string; ca: number; marge: number }[]
}

export type Hypotheses = {
  tauxPl: number
  tauxCdc: number
  /** Évolution ISO du marché par famille (%), valeur de l'entreprise. */
  evolution: Record<string, number>
  /** Évolutions propres à une agence (agence → famille → %) ; absente : valeur de l'entreprise. */
  evolutionAgence: Record<string, Record<string, number>>
  resorption: Record<string, number>
  /** Boni portefeuille saisi en k€ : prioritaire sur le % de résorption quand il est renseigné. */
  boniK: Record<string, number>
  agences: { agence: string; pct: number }[]
  depts: { montantK: number; mois: number; mix: Record<string, number> }
  grandsComptes: { montantK: number; mix: Record<string, number> }
  stockK: Record<string, number>
  /** Couverture de stock visée fin N+1 (mois de coût des ventes N+1) ; > 0 : remplace stockK
   * (variation = stock cible − stock actuel). */
  couvCible: Record<string, number>
  /** Clients sortants : % du CA N perdu en N+1. */
  clientsSortants: { code: string; nom: string; pct: number }[]
}

export type LigneBudget = {
  famille: string
  facture: number
  expedie: number
  sortie: number
  atterrissage: number
  carnetDebut: number
  carnetFin: number
  varCarnet: number
  commandesN: number
  /** Hypothèse du périmètre : valeur de l'entreprise, ou celle de l'agence en vue agence. */
  evolution: number
  /** Évolution réellement obtenue : moyenne pondérée quand des agences ont leur propre valeur. */
  evolutionReelle: number
  effetIso: number
  agences: number
  /** CA perdu sur les clients sortants (positif = perte). */
  perte: number
  carnetNormal: number
  exces: number
  boni: number
  boniSaisi: boolean
  depts: number
  grandsComptes: number
  budget: number
  commandesN1: number
  tauxMarge: number
  /** Taux de marge N de la famille hors clients sortants (celui des achats N+1). */
  tauxMargeHors: number
  achatsN: number
  achats: number
  partHitachi: number
  historique: Record<string, number>
  /** Évolution N/N-1 à période égale (janvier → dernier mois complet). */
  evolPeriode: number
  /** Atterrissage N vs facturé N-1. */
  evolAtterrissage: number
}

export const ORDRE_FAMILLES = ['R/R', 'R/O', 'PV', 'ECS', 'DRV', 'R_ZONE', 'ACC', 'SAV', 'TECH', 'DIV']

export function trierFamilles<T extends { famille: string }>(rows: T[]): T[] {
  const rang = (f: string) => {
    const i = ORDRE_FAMILLES.indexOf(f)
    return i < 0 ? 100 : i
  }
  return [...rows].sort((a, b) => rang(a.famille) - rang(b.famille) || a.famille.localeCompare(b.famille, 'fr'))
}

const n = (v: unknown) => {
  const x = typeof v === 'number' ? v : parseFloat(String(v ?? '').replace(',', '.'))
  return Number.isFinite(x) ? x : 0
}

/** Mix des familles au prorata de l'atterrissage (familles à atterrissage positif). */
export function mixAtterrissage(base: BaseBudget, h: Pick<Hypotheses, 'tauxPl' | 'tauxCdc'>): Record<string, number> {
  const att = base.familles.map((f) => ({ f: f.famille, v: Math.max(0, f.facture + f.expedie + (f.pl * h.tauxPl) / 100 + (f.cdc_fin * h.tauxCdc) / 100) }))
  const tot = att.reduce((a, x) => a + x.v, 0) || 1
  return Object.fromEntries(att.map((x) => [x.f, Math.round((x.v / tot) * 100)]))
}

/** Hypothèses de départ : neutres sur le marché, carnet ramené au normal, leviers évoqués en réunion. */
export function hypothesesParDefaut(base: BaseBudget): Hypotheses {
  const fams = base.familles.map((f) => f.famille)
  const h: Hypotheses = {
    tauxPl: 90,
    tauxCdc: 50,
    evolution: Object.fromEntries(fams.map((f) => [f, 0])),
    evolutionAgence: {},
    resorption: Object.fromEntries(fams.map((f) => [f, f === 'DIV' ? 0 : 100])),
    boniK: {},
    agences: base.agences.some((a) => a.agence === 'LAROCHELLE') ? [{ agence: 'LAROCHELLE', pct: 30 }] : [],
    depts: { montantK: 1000, mois: 12, mix: {} },
    grandsComptes: { montantK: 0, mix: Object.fromEntries(fams.map((f) => [f, 0])) },
    stockK: {},
    couvCible: {},
    clientsSortants: [{ code: 'C0129', nom: 'LE COMPTOIR CVC', pct: 100 }],
  }
  h.depts.mix = mixAtterrissage(base, h)
  return h
}

/** Complète des hypothèses enregistrées avec les familles apparues depuis. */
export function completerHypotheses(base: BaseBudget, saved: Partial<Hypotheses> | null | undefined): Hypotheses {
  const d = hypothesesParDefaut(base)
  if (!saved) return d
  return {
    tauxPl: saved.tauxPl ?? d.tauxPl,
    tauxCdc: saved.tauxCdc ?? d.tauxCdc,
    evolution: { ...d.evolution, ...(saved.evolution ?? {}) },
    evolutionAgence: { ...(saved.evolutionAgence ?? {}) },
    resorption: { ...d.resorption, ...(saved.resorption ?? {}) },
    boniK: { ...(saved.boniK ?? {}) },
    agences: saved.agences ?? d.agences,
    depts: { ...d.depts, ...(saved.depts ?? {}), mix: { ...d.depts.mix, ...(saved.depts?.mix ?? {}) } },
    grandsComptes: {
      ...d.grandsComptes,
      ...(saved.grandsComptes ?? {}),
      mix: { ...d.grandsComptes.mix, ...(saved.grandsComptes?.mix ?? {}) },
    },
    stockK: { ...(saved.stockK ?? {}) },
    couvCible: { ...(saved.couvCible ?? {}) },
    clientsSortants: saved.clientsSortants ?? d.clientsSortants,
  }
}

const sortie = (f: BaseFamille, h: Hypotheses) => (f.pl * n(h.tauxPl)) / 100 + (f.cdc_fin * n(h.tauxCdc)) / 100
const atterrissageDe = (f: BaseFamille, h: Hypotheses) => f.facture + f.expedie + sortie(f, h)
/** Excès de carnet au 31/12 pour une évolution donnée (en %). */
const excesDe = (f: BaseFamille, h: Hypotheses, evolution: number) =>
  Math.max(0, f.carnet - sortie(f, h) - f.carnet_debut * (1 + evolution / 100))

/** Évolution du marché (%) d'une famille pour l'entreprise (agence = null) ou pour une agence. */
export function evolutionDe(h: Hypotheses, agence: string | null, famille: string): number {
  const propre = agence == null ? undefined : h.evolutionAgence?.[agence]?.[famille]
  return n(propre ?? h.evolution[famille])
}

/** Agences dont l'évolution diffère de celle de l'entreprise pour cette famille. */
export function exceptionsEvolution(h: Hypotheses, famille: string): { agence: string; pct: number }[] {
  return Object.entries(h.evolutionAgence ?? {})
    .filter(([, m]) => m[famille] != null && n(m[famille]) !== n(h.evolution[famille]))
    .map(([agence, m]) => ({ agence, pct: n(m[famille]) }))
    .sort((a, b) => a.agence.localeCompare(b.agence, 'fr'))
}

/** Retire les valeurs d'agence de la famille qui répondent au critère (et les agences devenues vides). */
function retirerExceptions(h: Hypotheses, famille: string, retirer: (agence: string, pct: number) => boolean) {
  return Object.fromEntries(
    Object.entries(h.evolutionAgence ?? {})
      .map(([ag, m]) => [ag, Object.fromEntries(Object.entries(m).filter(([f, v]) => f !== famille || !retirer(ag, n(v))))] as const)
      .filter(([, m]) => Object.keys(m).length > 0),
  )
}

/** Évolution propre à une agence ; null, ou la valeur de l'entreprise : l'agence suit à nouveau l'entreprise. */
export function fixerEvolutionAgence(h: Hypotheses, agence: string, famille: string, pct: number | null): Hypotheses {
  const evolutionAgence = retirerExceptions(h, famille, (ag) => ag === agence)
  if (pct != null && pct !== n(h.evolution[famille])) evolutionAgence[agence] = { ...evolutionAgence[agence], [famille]: pct }
  return { ...h, evolutionAgence }
}

/**
 * Évolution de l'entreprise. toutes = true : s'impose à toutes les agences ; sinon les agences
 * ayant une valeur différente la gardent (celles qui valaient déjà pct suivent l'entreprise).
 */
export function fixerEvolutionEntreprise(h: Hypotheses, famille: string, pct: number, toutes: boolean): Hypotheses {
  return {
    ...h,
    evolution: { ...h.evolution, [famille]: pct },
    evolutionAgence: retirerExceptions(h, famille, (_, v) => toutes || v === pct),
  }
}

type Sortants = { perte: number; ca: number; marge: number; retenuCa: number; retenuMarge: number }

/** Clients sortants cumulés par famille, pour une agence ou pour l'entreprise (agence = null). */
function sortantsParFamille(h: Hypotheses, clients: ClientData[], agence: string | null) {
  const pct = new Map(h.clientsSortants.map((c) => [c.code, Math.min(100, Math.max(0, n(c.pct))) / 100]))
  const m = new Map<string, Sortants>()
  clients.forEach((c) => {
    const p = pct.get(c.code)
    if (p == null) return
    c.lignes.forEach((l) => {
      if (agence != null && l.agence !== agence) return
      const x = m.get(l.famille) ?? { perte: 0, ca: 0, marge: 0, retenuCa: 0, retenuMarge: 0 }
      x.perte += n(l.ca) * p
      x.ca += n(l.ca)
      x.marge += n(l.marge)
      x.retenuCa += n(l.ca) * (1 - p)
      x.retenuMarge += n(l.marge) * (1 - p)
      m.set(l.famille, x)
    })
  })
  return m
}

function calculerLignes(
  base: BaseBudget,
  familles: BaseFamille[],
  h: Hypotheses,
  clients: ClientData[],
  agence: string | null,
): LigneBudget[] {
  const sortants = sortantsParFamille(h, clients, agence)
  const sortantsAg = new Map<string, Map<string, Sortants>>()
  const sortantsDe = (ag: string) => {
    if (!sortantsAg.has(ag)) sortantsAg.set(ag, sortantsParFamille(h, clients, ag))
    return sortantsAg.get(ag)!
  }
  // Développement d'agence : % appliqué à l'atterrissage de l'agence hors clients sortants.
  const devAgence = (fam: string) =>
    h.agences.reduce((a, x) => {
      if (agence != null && x.agence !== agence) return a
      const r = base.familles_agence.find((y) => y.agence === x.agence && y.famille === fam)
      if (!r) return a
      return a + (atterrissageDe(r, h) - (sortantsDe(x.agence).get(fam)?.perte ?? 0)) * (n(x.pct) / 100)
    }, 0)
  return trierFamilles(familles).map((f) => {
    const evolEnt = evolutionDe(h, null, f.famille)
    const evol = evolutionDe(h, agence, f.famille)
    const g = evol / 100
    const parAg = base.familles_agence.filter((r) => r.famille === f.famille)
    // Vue entreprise : agences ayant leur propre évolution, et leur écart avec celle de l'entreprise.
    const ecarts = agence != null ? [] : parAg
      .map((r) => ({ r, dg: (evolutionDe(h, r.agence, f.famille) - evolEnt) / 100 }))
      .filter((x) => x.dg !== 0)
    const so = sortie(f, h)
    const atterrissage = f.facture + f.expedie + so
    const carnetFin = f.carnet - so
    const varCarnet = carnetFin - f.carnet_debut
    const carnetNormal = f.carnet_debut * (1 + g) + ecarts.reduce((a, x) => a + x.r.carnet_debut * x.dg, 0)
    // Clé de répartition entreprise → agences, à l'évolution de l'entreprise : elle ne bouge pas
    // quand une agence prend sa propre valeur, donc les autres agences non plus.
    const famEnt = base.familles.find((x) => x.famille === f.famille)
    const excesEnt = famEnt ? excesDe(famEnt, h, evolEnt) : 0
    const excesTotal = parAg.reduce((a, r) => a + excesDe(r, h, evolEnt), 0)
    const cle = excesTotal > 0 ? excesEnt / excesTotal : 1
    const exces = ecarts.length
      ? cle * parAg.reduce((a, r) => a + excesDe(r, h, evolutionDe(h, r.agence, f.famille)), 0)
      : excesDe(f, h, evol)
    const boniSaisi = h.boniK?.[f.famille] != null && Number.isFinite(h.boniK[f.famille])
    const boniMontant = boniSaisi ? n(h.boniK[f.famille]) * 1000 : 0
    let boni: number
    if (boniSaisi) boni = agence == null ? boniMontant : excesTotal > 0 ? (boniMontant * excesDe(f, h, evolEnt)) / excesTotal : 0
    else boni = ((agence == null ? exces : exces * cle) * n(h.resorption[f.famille])) / 100
    const cs = sortants.get(f.famille) ?? { perte: 0, ca: 0, marge: 0, retenuCa: 0, retenuMarge: 0 }
    const perte = cs.perte
    const effetIso =
      (atterrissage - perte) * g +
      ecarts.reduce((a, x) => a + (atterrissageDe(x.r, h) - (sortantsDe(x.r.agence).get(f.famille)?.perte ?? 0)) * x.dg, 0)
    const agences = devAgence(f.famille)
    const depts = agence != null ? 0 : (n(h.depts.montantK) * 1000 * (n(h.depts.mois) / 12) * n(h.depts.mix[f.famille])) / 100
    const grandsComptes = agence != null ? 0 : (n(h.grandsComptes.montantK) * 1000 * n(h.grandsComptes.mix[f.famille])) / 100
    const budget = atterrissage - perte + effetIso + agences + boni + depts + grandsComptes
    const tauxMarge = f.facture ? f.marge / f.facture : 0
    const caHors = f.facture - cs.ca
    const tauxMargeHors = caHors > 0 ? (f.marge - cs.marge) / caHors : tauxMarge
    const tauxRetenu = cs.retenuCa ? cs.retenuMarge / cs.retenuCa : tauxMarge
    const achats =
      (budget - cs.retenuCa) * (1 - tauxMargeHors) + cs.retenuCa * (1 - tauxRetenu) + (agence != null ? 0 : n(h.stockK[f.famille]) * 1000)
    const h1 = n(f.historique?.[String(base.annee - 1)])
    return {
      famille: f.famille,
      facture: f.facture,
      expedie: f.expedie,
      sortie: so,
      atterrissage,
      carnetDebut: f.carnet_debut,
      carnetFin,
      varCarnet,
      commandesN: atterrissage + varCarnet,
      evolution: g,
      evolutionReelle: ecarts.length && atterrissage - perte > 0 ? effetIso / (atterrissage - perte) : g,
      effetIso,
      agences,
      perte,
      carnetNormal,
      exces,
      boni,
      boniSaisi,
      depts,
      grandsComptes,
      budget,
      commandesN1: budget - boni,
      tauxMarge,
      tauxMargeHors,
      achatsN: atterrissage * (1 - tauxMarge),
      achats,
      partHitachi: n(f.part_hitachi),
      historique: f.historique ?? {},
      evolPeriode: f.n1_periode ? f.n_periode / f.n1_periode - 1 : NaN,
      evolAtterrissage: h1 ? atterrissage / h1 - 1 : NaN,
    }
  })
}

function totaliser(base: BaseBudget, lignes: LigneBudget[], familles: BaseFamille[]) {
  const somme = (k: keyof LigneBudget) => lignes.reduce((a, l) => a + (l[k] as number), 0)
  return {
    facture: somme('facture'),
    expedie: somme('expedie'),
    sortie: somme('sortie'),
    atterrissage: somme('atterrissage'),
    carnetDebut: somme('carnetDebut'),
    carnetFin: somme('carnetFin'),
    varCarnet: somme('varCarnet'),
    commandesN: somme('commandesN'),
    effetIso: somme('effetIso'),
    agences: somme('agences'),
    perte: somme('perte'),
    exces: somme('exces'),
    boni: somme('boni'),
    depts: somme('depts'),
    grandsComptes: somme('grandsComptes'),
    budget: somme('budget'),
    commandesN1: somme('commandesN1'),
    achatsN: somme('achatsN'),
    achats: somme('achats'),
    achatsHitachiN: lignes.reduce((a, l) => a + l.achatsN * l.partHitachi, 0),
    achatsHitachi: lignes.reduce((a, l) => a + l.achats * l.partHitachi, 0),
    historique: Object.fromEntries(
      [3, 2, 1].map((d) => String(base.annee - d)).map((a) => [a, lignes.reduce((s, l) => s + n(l.historique[a]), 0)]),
    ) as Record<string, number>,
    nPeriode: familles.reduce((a, f) => a + f.n_periode, 0),
    n1Periode: familles.reduce((a, f) => a + f.n1_periode, 0),
  }
}

/**
 * Budget par famille, pour l'entreprise (agence = null) ou pour une agence.
 * En vue agence, la part Hitachi est celle de l'agence quand elle existe.
 */
export function calculerBudget(base: BaseBudget, h: Hypotheses, clients: ClientData[] = [], agence: string | null = null) {
  const fams = agence == null ? base.familles : base.familles_agence.filter((f) => f.agence === agence)
  const lignes = calculerLignes(base, fams, h, clients, agence)
  return { lignes, totaux: totaliser(base, lignes, fams) }
}

export type LigneAgence = {
  agence: string
  atterrissage: number
  varCarnet: number
  perte: number
  effetIso: number
  agences: number
  boni: number
  budget: number
  achats: number
}

/** Récapitulatif par agence (+ « non réparti » : nouveaux départements et transferts grands comptes). */
export function calculerParAgence(base: BaseBudget, h: Hypotheses, clients: ClientData[] = []) {
  const ent = calculerBudget(base, h, clients, null)
  const ags = Array.from(new Set(base.familles_agence.map((f) => f.agence))).sort((a, b) => a.localeCompare(b, 'fr'))
  const lignes: LigneAgence[] = ags
    .map((ag) => {
      const t = calculerBudget(base, h, clients, ag).totaux
      return { agence: ag, atterrissage: t.atterrissage, varCarnet: t.varCarnet, perte: t.perte, effetIso: t.effetIso, agences: t.agences, boni: t.boni, budget: t.budget, achats: t.achats }
    })
    .filter((l) => Math.abs(l.atterrissage) + Math.abs(l.budget) > 1000)
    .sort((a, b) => b.budget - a.budget)
  const nonReparti = ent.totaux.depts + ent.totaux.grandsComptes
  return { lignes, nonReparti, entreprise: ent.totaux }
}

export type Scenario = { id: number; nom: string; data: Partial<Hypotheses>; updated_by: string | null; updated_at: string }

export async function chargerBase(annee: number): Promise<BaseBudget> {
  const { data, error } = await supabase.rpc('get_budget_base', { p_annee: annee })
  if (error) throw error
  const b = data as BaseBudget
  return {
    ...b,
    familles: (b.familles ?? []).map((f) => ({
      famille: f.famille,
      facture: n(f.facture),
      marge: n(f.marge),
      expedie: n(f.expedie),
      pl: n(f.pl),
      cdc_fin: n(f.cdc_fin),
      carnet: n(f.carnet),
      carnet_debut: n(f.carnet_debut),
      part_hitachi: n(f.part_hitachi),
      historique: Object.fromEntries(Object.entries(f.historique ?? {}).map(([a, v]) => [a, n(v)])),
      n_periode: n(f.n_periode),
      n1_periode: n(f.n1_periode),
    })),
    familles_agence: (b.familles_agence ?? []).map((f) => ({
      agence: f.agence,
      famille: f.famille,
      facture: n(f.facture),
      marge: n(f.marge),
      expedie: n(f.expedie),
      pl: n(f.pl),
      cdc_fin: n(f.cdc_fin),
      carnet: n(f.carnet),
      carnet_debut: n(f.carnet_debut),
      part_hitachi: n(f.part_hitachi),
      historique: Object.fromEntries(Object.entries(f.historique ?? {}).map(([a, v]) => [a, n(v)])),
      n_periode: n(f.n_periode),
      n1_periode: n(f.n1_periode),
    })),
    mois_clos: n(b.mois_clos) || 12,
    agences: (b.agences ?? []).map((a) => ({ agence: a.agence, famille: a.famille, ca: n(a.ca) })),
  }
}

export async function chargerScenarios(anneeBudget: number): Promise<Scenario[]> {
  const { data, error } = await supabase
    .from('budget_hypotheses')
    .select('id, nom, data, updated_by, updated_at')
    .eq('annee', anneeBudget)
    .order('nom')
  if (error) throw error
  return (data ?? []) as Scenario[]
}

export async function enregistrerScenario(anneeBudget: number, nom: string, h: Hypotheses, email: string | null) {
  const { error } = await supabase
    .from('budget_hypotheses')
    .upsert(
      { annee: anneeBudget, nom, data: h, updated_by: email, updated_at: new Date().toISOString() },
      { onConflict: 'annee,nom' },
    )
  if (error) throw error
}

export async function supprimerScenario(id: number) {
  const { error } = await supabase.from('budget_hypotheses').delete().eq('id', id)
  if (error) throw error
}

/** CA / marge N par agence × famille des clients donnés (codes) ou trouvés (recherche). */
export async function chargerClients(annee: number, codes: string[] | null, recherche: string | null = null): Promise<ClientData[]> {
  if ((!codes || codes.length === 0) && !recherche) return []
  const { data, error } = await supabase.rpc('get_budget_clients', {
    p_annee: annee,
    p_codes: codes && codes.length ? codes : null,
    p_recherche: recherche,
  })
  if (error) throw error
  return ((data ?? []) as ClientData[]).map((c) => ({
    code: c.code,
    nom: c.nom,
    ca: n(c.ca),
    marge: n(c.marge),
    lignes: (c.lignes ?? []).map((l) => ({ agence: l.agence, famille: l.famille, ca: n(l.ca), marge: n(l.marge) })),
  }))
}

// ---------------------------------------------------------------------------
// Stock et couverture (11/12/2026) — migration 20261211d_budget_stock_couverture.sql
// Stock 01/01 N : import (référence [/ dépôt] / quantité / valeur du fichier, à défaut PUMP actuel)
// ou saisie manuelle en k€ par famille (prioritaire). Stock actuel : SAGE.
// Couverture (mois) = stock / coût des ventes (CA − marge) × 12.
// ---------------------------------------------------------------------------

export type StockFamille = {
  famille: string
  stockActuel: number
  ouvertureImport: number | null
  ouvertureSaisie: number | null
  refs: number
  refsInconnues: number
  refsSansPrix: number
  /** Coût des ventes N-1 (année civile). */
  cogsN1: number
  /** Coût des ventes des 12 derniers mois clos. */
  cogs12m: number
}

export type StockBudget = {
  moisClos: number
  photoStock: string | null
  import: { lignes: number; refs: number; le: string | null; par: string | null; valoriseFichier: number }
  familles: StockFamille[]
}

/** Stock 01/01 retenu : la saisie prime sur l'import. */
export const stockOuverture = (f: StockFamille) => f.ouvertureSaisie ?? f.ouvertureImport

/** Couverture en mois (NaN si pas de coût des ventes). */
export const couvertureMois = (stock: number, cogsAnnuel: number) => (cogsAnnuel > 0 ? (stock / cogsAnnuel) * 12 : NaN)

export async function chargerStock(annee: number): Promise<StockBudget> {
  const { data, error } = await supabase.rpc('get_budget_stock', { p_annee: annee })
  if (error) throw error
  const d = (data ?? {}) as Record<string, unknown>
  const imp = (d.import ?? {}) as Record<string, unknown>
  const nn = (v: unknown) => (v == null ? null : n(v))
  return {
    moisClos: n(d.mois_clos),
    photoStock: (d.photo_stock as string) ?? null,
    import: { lignes: n(imp.lignes), refs: n(imp.refs), le: (imp.le as string) ?? null, par: (imp.par as string) ?? null, valoriseFichier: n(imp.valorise_fichier) },
    familles: trierFamilles(
      ((d.familles ?? []) as Record<string, unknown>[]).map((f) => ({
        famille: String(f.famille),
        stockActuel: n(f.stock_actuel),
        ouvertureImport: nn(f.ouverture_import),
        ouvertureSaisie: nn(f.ouverture_saisie),
        refs: n(f.refs),
        refsInconnues: n(f.refs_inconnues),
        refsSansPrix: n(f.refs_sans_prix),
        cogsN1: n(f.cogs_n1),
        cogs12m: n(f.cogs_12m),
      })),
    ),
  }
}

/** Remplace l'import du stock au 01/01 de l'année (doublons additionnés en base). */
export async function importerStockOuverture(annee: number, lignes: LigneStockImport[]) {
  const { data, error } = await supabase.rpc('set_budget_stock_ouverture', { p_annee: annee, p_lignes: lignes })
  if (error) throw error
  return n(data)
}

/** Saisie manuelle du stock 01/01 d'une famille (k€) ; null efface la saisie (retour à l'import). */
export async function saisirStockOuverture(annee: number, famille: string, valeurK: number | null) {
  if (valeurK == null) {
    const { error } = await supabase.from('budget_stock_ouverture_famille').delete().eq('annee', annee).eq('famille', famille)
    if (error) throw error
    return
  }
  const { error } = await supabase
    .from('budget_stock_ouverture_famille')
    .upsert({ annee, famille, valeur_k: valeurK, saisi_le: new Date().toISOString() }, { onConflict: 'annee,famille' })
  if (error) throw error
}

export type LigneStockImport = { reference: string; depot: string; quantite: number; valeur: number | null }

/** Lit une feuille (xlsx / csv) : colonnes référence, dépôt (facultatif), quantité et/ou valeur
 * (ex. « Valeur brute globale 31.12.25 » de l'inventaire chiffré ; sans valeur : PUMP actuel). */
export function lireFichierStock(rows: unknown[][]): { lignes: LigneStockImport[]; avecValeur: boolean; erreur: string | null } {
  const norm = (v: unknown) =>
    String(v ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '')
  const estRef = (c: string) => /^(reference|references?articles?|ref|referencearticle|article|arref|codearticle)$/.test(c)
  const iEntete = rows.findIndex((r) => Array.from(r ?? [], norm).some(estRef))
  if (iEntete < 0) return { lignes: [], avecValeur: false, erreur: 'Colonne « Référence » introuvable (en-tête attendu : Référence, Dépôt, Quantité, Valeur).' }
  const ent = Array.from(rows[iEntete], norm)
  const iRef = ent.findIndex(estRef)
  const iDep = ent.findIndex((c) => /^(depot|dep|depotnum|codedepot)$/.test(c))
  const iQte = ent.findIndex((c) => /^(quantite|qte|qtes|qty|stock|stockreel|quantitestock|qtestock|qtesenstock|qteenstock)$/.test(c))
  // Valeur brute en priorité (pas la décote ni la valeur nette), puis toute colonne « valeur ».
  let iVal = ent.findIndex((c) => c.startsWith('valeurbrute'))
  if (iVal < 0) iVal = ent.findIndex((c) => /^(valeur|valeurstock|montant|valeurglobale)/.test(c) && !/decote|nette/.test(c))
  if (iQte < 0 && iVal < 0) return { lignes: [], avecValeur: false, erreur: 'Colonne « Quantité » ou « Valeur » introuvable.' }
  const lignes = rows
    .slice(iEntete + 1)
    .map((r) => ({
      reference: String(r[iRef] ?? '').trim(),
      depot: iDep >= 0 ? String(r[iDep] ?? '').trim() : '',
      quantite: iQte >= 0 ? n(r[iQte]) : 0,
      valeur: iVal >= 0 && r[iVal] != null && r[iVal] !== '' ? n(r[iVal]) : null,
    }))
    .filter((l) => l.reference && !/^total/i.test(l.reference) && (l.quantite !== 0 || (l.valeur ?? 0) !== 0))
  return { lignes, avecValeur: iVal >= 0, erreur: lignes.length ? null : 'Aucune ligne avec une quantité ou une valeur.' }
}
