'use client'

// ============================================================================
// app/stock/calcul-besoin/bis/page.tsx — Écran « Calcul de besoin - Appro » alimenté par BLG (24/12/2026)
// ----------------------------------------------------------------------------
// Même écran que /stock/calcul-besoin, avec le stock de BLG (lib/sourcesBlg.ts).
// Sert à comparer avant de basculer l'écran actuel, puis à supprimer.
// ============================================================================

import PageBis from '@/components/PageBis'
import CalculBesoinAppro from '@/components/appro/CalculBesoinAppro'

export default function CalculBesoinApproBisPage() {
  return (
    <PageBis
      ecranActuel="/stock/calcul-besoin"
      precision="Les articles sont recalculés toutes les 30 minutes (heure affichée au-dessus du tableau, ↻ pour relire en direct). Commandes clients, commandes fournisseurs, réservé et préparé viennent encore de SAGE. Attention : tout ce qui est enregistré ici est réel et vaut aussi pour l’écran actuel."
    >
      <CalculBesoinAppro />
    </PageBis>
  )
}
