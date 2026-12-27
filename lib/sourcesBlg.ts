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
