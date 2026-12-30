'use client'

// ============================================================================
// app/stock/analyse-agence/bis/page.tsx — Écran « Analyse stock agence » alimenté par BLG (24/12/2026)
// ----------------------------------------------------------------------------
// Même écran que /stock/analyse-agence, avec le stock de BLG (lib/sourcesBlg.ts).
// Sert à comparer avant de basculer l'écran actuel, puis à supprimer.
// ============================================================================

import PageBis from '@/components/PageBis'
import AnalyseStockAgence from '@/components/stock/AnalyseStockAgence'

export default function AnalyseStockAgenceBisPage() {
  return (
    <PageBis
      ecranActuel="/stock/analyse-agence"
      precision="Là où l’écran indique « SAGE », lire « BLG » (stock, commandes, MIN / MAX actuels). L’historique des ventes et les prix de revient viennent encore de SAGE. Attention : les paramètres, décisions et MIN / MAX enregistrés ici sont réels et valent aussi pour l’écran actuel."
    >
      <AnalyseStockAgence />
    </PageBis>
  )
}
