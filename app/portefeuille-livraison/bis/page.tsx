'use client'

// ============================================================================
// app/portefeuille-livraison/bis/page.tsx — Portefeuille de livraison alimenté par BLG (24/12/2026)
// ----------------------------------------------------------------------------
// Même écran que /portefeuille-livraison, avec les commandes clients et le stock
// de BLG (lib/sourcesBlg.ts). Sert à comparer avant la bascule, puis à supprimer.
// Migration 20261224c_portefeuille_cdc_source_blg.sql.
// ============================================================================

import PageBis from '@/components/PageBis'
import PortefeuilleLivraison from '@/components/portefeuille/PortefeuilleLivraison'

export default function PortefeuilleLivraisonBisPage() {
  return (
    <PageBis
      ecranActuel="/portefeuille-livraison"
      domaines={['cdc_bl', 'stock']}
      precision="« BL » regroupe ici ce qui est livré et pas encore facturé, sous le numéro de la commande ; il n’y a ni PL ni BR. Les arrivages fournisseurs, le contrôle des frais de port et celui des dates promises viennent encore de SAGE."
    >
      <PortefeuilleLivraison />
    </PageBis>
  )
}
