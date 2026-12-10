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
//                      + nouveaux départements + grands comptes
//   Commandes N+1 implicites = budget − boni portefeuille
//   Achats N+1 à ISO stock = budget × (1 − taux de marge N) + variation de stock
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
}

export type Hypotheses = {
  tauxPl: number
  tauxCdc: number
  evolution: Record<string, number>
  resorption: Record<string, number>
  /** Boni portefeuille saisi en k€ : prioritaire sur le % de résorption quand il est renseigné. */
  boniK: Record<string, number>
  agences: { agence: string; pct: number }[]
  depts: { montantK: number; mois: number; mix: Record<string, number> }
  grandsComptes: { montantK: number; mix: Record<string, number> }
  stockK: Record<string, number>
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
  evolution: number
  effetIso: number
  agences: number
  carnetNormal: number
  exces: number
  boni: number
  boniSaisi: boolean
  depts: number
  grandsComptes: number
  budget: number
  commandesN1: number
  tauxMarge: number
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
    resorption: Object.fromEntries(fams.map((f) => [f, f === 'DIV' ? 0 : 100])),
    boniK: {},
    agences: base.agences.some((a) => a.agence === 'LAROCHELLE') ? [{ agence: 'LAROCHELLE', pct: 30 }] : [],
    depts: { montantK: 1000, mois: 12, mix: {} },
    grandsComptes: { montantK: 0, mix: Object.fromEntries(fams.map((f) => [f, 0])) },
    stockK: {},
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
  }
}

export function calculerBudget(base: BaseBudget, h: Hypotheses) {
  const caAgence = new Map<string, number>()
  base.agences.forEach((a) => caAgence.set(`${a.agence}|${a.famille}`, n(a.ca)))

  const lignes: LigneBudget[] = trierFamilles(base.familles).map((f) => {
    const g = n(h.evolution[f.famille]) / 100
    const sortie = (f.pl * n(h.tauxPl)) / 100 + (f.cdc_fin * n(h.tauxCdc)) / 100
    const atterrissage = f.facture + f.expedie + sortie
    const carnetFin = f.carnet - sortie
    const varCarnet = carnetFin - f.carnet_debut
    const echelle = f.facture ? atterrissage / f.facture : 1
    const agences = h.agences.reduce((a, x) => a + (caAgence.get(`${x.agence}|${f.famille}`) ?? 0) * echelle * (n(x.pct) / 100), 0)
    const carnetNormal = f.carnet_debut * (1 + g)
    const exces = Math.max(0, carnetFin - carnetNormal)
    const boniSaisi = h.boniK?.[f.famille] != null && Number.isFinite(h.boniK[f.famille])
    const boni = boniSaisi ? n(h.boniK[f.famille]) * 1000 : (exces * n(h.resorption[f.famille])) / 100
    const depts = (n(h.depts.montantK) * 1000 * (n(h.depts.mois) / 12) * n(h.depts.mix[f.famille])) / 100
    const grandsComptes = (n(h.grandsComptes.montantK) * 1000 * n(h.grandsComptes.mix[f.famille])) / 100
    const effetIso = atterrissage * g
    const budget = atterrissage + effetIso + agences + boni + depts + grandsComptes
    const tauxMarge = f.facture ? f.marge / f.facture : 0
    return {
      famille: f.famille,
      facture: f.facture,
      expedie: f.expedie,
      sortie,
      atterrissage,
      carnetDebut: f.carnet_debut,
      carnetFin,
      varCarnet,
      commandesN: atterrissage + varCarnet,
      evolution: g,
      effetIso,
      agences,
      carnetNormal,
      exces,
      boni,
      boniSaisi,
      depts,
      grandsComptes,
      budget,
      commandesN1: budget - boni,
      tauxMarge,
      achatsN: atterrissage * (1 - tauxMarge),
      achats: budget * (1 - tauxMarge) + n(h.stockK[f.famille]) * 1000,
      partHitachi: n(f.part_hitachi),
      historique: f.historique ?? {},
      evolPeriode: f.n1_periode ? f.n_periode / f.n1_periode - 1 : NaN,
      evolAtterrissage: n(f.historique?.[String(base.annee - 1)]) ? atterrissage / n(f.historique[String(base.annee - 1)]) - 1 : NaN,
    }
  })

  const somme = (k: keyof LigneBudget) => lignes.reduce((a, l) => a + (l[k] as number), 0)
  const totaux = {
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
    nPeriode: base.familles.reduce((a, f) => a + f.n_periode, 0),
    n1Periode: base.familles.reduce((a, f) => a + f.n1_periode, 0),
  }
  return { lignes, totaux }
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
