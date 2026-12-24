'use client'

// ============================================================================
// app/stock/penurie/bis/page.tsx — Écran « Références en pénurie » alimenté par BLG (24/12/2026)
// ----------------------------------------------------------------------------
// Même écran que /stock/penurie, avec le stock de BLG (lib/sourcesBlg.ts).
// Sert à comparer avant de basculer l'écran actuel, puis à supprimer.
// ============================================================================

import PageBis from '@/components/PageBis'
import ReferencesPenurie from '@/components/stock/ReferencesPenurie'

export default function ReferencesPenurieBisPage() {
  return (
    <PageBis
      ecranActuel="/stock/penurie"
      precision="Là où l’écran indique « Stock SAGE », lire « Stock BLG ». Les commandes clients, commandes fournisseurs et blocages appro viennent encore de SAGE. La vue mensuelle reste entièrement sur SAGE."
    >
      <ReferencesPenurie />
    </PageBis>
  )
}
