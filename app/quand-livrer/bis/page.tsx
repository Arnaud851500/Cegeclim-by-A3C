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
      precision="Une ligne de commande fournisseur sans date de réception dans BLG prend sa date SAGE ; sans date dans les deux, elle est affichée « date inconnue » et n’est pas comptée dans les dates de disponibilité. L’écran propose alors le délai d’appro. Les devis viennent encore de SAGE."
    >
      <QuandLivrerEcran bis />
    </PageBis>
  )
}
