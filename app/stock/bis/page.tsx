'use client'

// ============================================================================
// app/stock/bis/page.tsx — Écran « Stocks » alimenté par BLG (23/12/2026)
// ----------------------------------------------------------------------------
// Même écran que /stock (components/stock/StockArticles) : seule la source du
// stock change (lib/sourcesBlg.ts). Sert à comparer avant de basculer /stock,
// puis à supprimer.
// ============================================================================

import PageBis from '@/components/PageBis'
import StockArticles from '@/components/stock/StockArticles'

export default function StockBisPage() {
  return (
    <PageBis
      ecranActuel="/stock"
      precision="Là où l’écran indique « Stock Sage », lire « Stock BLG ». Une commande fournisseur sans date de réception dans BLG est affichée « date inconnue » : elle n’est pas comptée dans les dates de disponibilité. Les fiches articles, délais et blocages appro viennent encore de SAGE."
    >
      <StockArticles />
    </PageBis>
  )
}
