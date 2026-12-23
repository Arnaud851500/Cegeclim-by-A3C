'use client'

// ============================================================================
// app/stock/bis/page.tsx — Écran « Stocks » alimenté par BLG (23/12/2026)
// ----------------------------------------------------------------------------
// Même écran que /stock (components/stock/StockArticles) : seule la source du
// stock change (lib/sourcesBlg.ts). Sert à comparer avant de basculer /stock,
// puis à supprimer. Si la base ne lit pas BLG, l'écran n'est pas affiché : on ne
// montre jamais des chiffres SAGE sous l'étiquette BLG.
// ============================================================================

import StockArticles from '@/components/stock/StockArticles'
import { heureParis, useSourcesDomaines } from '@/components/SourceBlgBadge'

const bandeau: React.CSSProperties = {
  margin: '12px 16px 0', padding: '10px 14px', borderRadius: 10, fontSize: 13, lineHeight: 1.45,
  background: '#FFF6E5', border: '1px solid #E9C58A', color: '#5A3A00',
}

export default function StockBisPage() {
  const { sources, erreur } = useSourcesDomaines()
  if (!sources && !erreur) return <div style={{ padding: 24, opacity: 0.6 }}>Chargement…</div>

  const stock = sources?.find((s) => s.domaine === 'stock')
  if (stock?.source !== 'BLG') {
    return <div style={bandeau}>Le stock BLG n’est pas disponible pour le moment. L’écran Stocks habituel reste utilisable.</div>
  }

  return (
    <>
      <div style={bandeau}>
        <strong>Version bis, quantités en stock BLG du {heureParis(stock.donnees_du)}.</strong>{' '}
        Là où l’écran indique « Stock Sage », lire « Stock BLG ». Les préparations de livraison, commandes clients et
        commandes fournisseurs viennent encore de SAGE. <a href="/stock" target="_blank" rel="noopener noreferrer" style={{ color: 'inherit', textDecoration: 'underline' }}>Ouvrir l’écran actuel</a>
      </div>
      <StockArticles />
    </>
  )
}
