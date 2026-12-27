'use client'

// ============================================================================
// app/portefeuille-livraison/bis/page.tsx — Portefeuille de livraisons alimenté par BLG (27/12/2026)
// ----------------------------------------------------------------------------
// Même écran que /portefeuille-livraison : commandes clients, BL, stock,
// commandes fournisseurs et contrôle des dates interdites lus dans BLG
// (lib/sourcesBlg.ts, migration 20261227b). Sert à comparer avant la bascule.
// ============================================================================

import PageBis from '@/components/PageBis'
import PortefeuilleLivraisonPage from '../page'

export default function PortefeuilleLivraisonBisPage() {
  return (
    <PageBis
      ecranActuel="/portefeuille-livraison"
      precision="Dates interdites recalculées sur BLG. Une commande fournisseur sans date de réception dans BLG est affichée « date inconnue ». Le mode d’expédition n’est pas renseigné dans BLG : frais de port et enlèvements en agence ne sont pas contrôlables. Pas de bon de retour repris. Attention : une action saisie sur une date interdite est réelle et vaut aussi pour l’écran actuel."
    >
      <PortefeuilleLivraisonPage />
    </PageBis>
  )
}
