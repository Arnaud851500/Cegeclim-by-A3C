// ============================================================================
// lib/sourcesBlg.ts — Source SAGE ou BLG des données, par domaine (23/12/2026)
// ----------------------------------------------------------------------------
// La source de chaque domaine est réglée en base (public.domaines_source).
// Une page « bis » lit BLG pour les domaines listés ici, sans toucher aux
// autres écrans (voir lib/supabaseClient.ts).
// ============================================================================

export type DomaineDonnees = 'stock' | 'cdc_bl' | 'cdf' | 'referentiels' | 'factures' | 'devis'

export type SourceDomaine = {
  domaine: DomaineDonnees
  libelle: string
  source: 'SAGE' | 'BLG'
  donnees_du: string | null
}

/** Pages bis : domaines lus dans BLG quel que soit le réglage général. */
const PAGES_BIS: Record<string, DomaineDonnees[]> = {
  '/stock/bis': ['stock', 'cdc_bl', 'cdf'],
  '/quand-livrer/bis': ['stock', 'cdc_bl', 'cdf'],
  '/stock/penurie/bis': ['stock', 'cdc_bl', 'cdf'],
  '/stock/controle-transferts/bis': ['stock', 'cdc_bl', 'cdf'],
  '/stock/analyse-agence/bis': ['stock', 'cdc_bl', 'cdf'],
  '/portefeuille-livraison/bis': ['stock', 'cdc_bl', 'cdf'],
  '/stock/calcul-besoin/bis': ['stock', 'cdc_bl', 'cdf'],
}

export function domainesBis(pathname: string): DomaineDonnees[] {
  return PAGES_BIS[pathname.replace(/\/+$/, '')] ?? []
}

/** Origine d'une photo de stock : BLG depuis la bascule du 30/12/2026, SAGE avant. */
export const BASCULE_STOCK_BLG = '2026-12-30'
export function sourceStock(le: string | null | undefined): 'BLG' | 'SAGE' {
  return le && le.slice(0, 10) < BASCULE_STOCK_BLG ? 'SAGE' : 'BLG'
}
