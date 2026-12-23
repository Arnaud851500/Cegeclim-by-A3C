'use client'

// ============================================================================
// app/quand-livrer/bis/page.tsx — « Quand puis-je livrer ? » alimenté par BLG (23/12/2026)
// ----------------------------------------------------------------------------
// Même écran que /quand-livrer, avec le stock de BLG (lib/sourcesBlg.ts).
// Sert à comparer avant de basculer /quand-livrer, puis à supprimer.
// ============================================================================

import PageBis from '@/components/PageBis'
import QuandLivrerEcran from '@/components/QuandLivrerEcran'

export default function QuandLivrerBisPage() {
  return (
    <PageBis
      ecranActuel="/quand-livrer"
      precision="Les devis, commandes clients et commandes fournisseurs viennent encore de SAGE."
    >
      <QuandLivrerEcran bis />
    </PageBis>
  )
}
