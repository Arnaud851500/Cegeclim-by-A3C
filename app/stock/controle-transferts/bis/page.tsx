'use client'

// ============================================================================
// app/stock/controle-transferts/bis/page.tsx — Écran « Contrôle des transferts agence » alimenté par BLG (24/12/2026)
// ----------------------------------------------------------------------------
// Même écran que /stock/controle-transferts, avec le stock de BLG (lib/sourcesBlg.ts).
// Sert à comparer avant de basculer l'écran actuel, puis à supprimer.
// ============================================================================

import PageBis from '@/components/PageBis'
import ControleTransferts from '@/components/stock/ControleTransferts'

export default function ControleTransfertsBisPage() {
  return (
    <PageBis
      ecranActuel="/stock/controle-transferts"
      precision="Là où l’écran indique « Stock SAGE », lire « Stock BLG ». Une ligne de commande fournisseur sans date de réception dans BLG prend sa date SAGE ; sans date dans les deux, elle est affichée « date inconnue » et n’est pas comptée dans les dates de disponibilité. Une ligne de commande sans dépôt dans BLG prend le dépôt qu’elle avait dans SAGE ; à défaut, l’agence qui a émis la commande. Décochez « Transfert déjà saisi » si le transfert n’est pas encore sorti du stock dans BLG."
    >
      <ControleTransferts />
    </PageBis>
  )
}
