'use client'

// ============================================================================
// components/PageBis.tsx — Enveloppe des pages bis alimentées par BLG (23/12/2026)
// ----------------------------------------------------------------------------
// Bandeau (heure des données BLG, ce qui vient encore de SAGE, lien vers l'écran
// actuel). Si la base ne lit pas BLG, l'écran n'est pas affiché : on ne montre
// jamais des chiffres SAGE sous l'étiquette BLG.
// ============================================================================

import React from 'react'
import { heureParis, useSourcesDomaines } from '@/components/SourceBlgBadge'
import type { DomaineDonnees } from '@/lib/sourcesBlg'

/** Domaines lus dans BLG par la page, tels qu'annoncés dans le bandeau. */
const LIBELLES: Partial<Record<DomaineDonnees, string>> = {
  stock: 'quantités en stock',
  cdc_bl: 'commandes clients',
  cdf: 'commandes fournisseurs',
}

const bandeau: React.CSSProperties = {
  margin: '12px 16px 0', padding: '10px 14px', borderRadius: 10, fontSize: 13, lineHeight: 1.45,
  background: '#FFF6E5', border: '1px solid #E9C58A', color: '#5A3A00',
}

export default function PageBis({ ecranActuel, precision, domaines = ['stock'], children }: {
  ecranActuel: string
  precision: string
  domaines?: DomaineDonnees[]
  children: React.ReactNode
}) {
  const { sources, erreur } = useSourcesDomaines()
  if (!sources && !erreur) return <div style={{ padding: 24, opacity: 0.6 }}>Chargement…</div>

  const lus = domaines.map((d) => sources?.find((s) => s.domaine === d))
  if (lus.some((s) => s?.source !== 'BLG')) {
    return <div style={bandeau}>Les données BLG de cet écran ne sont pas disponibles pour le moment. L’écran habituel reste utilisable.</div>
  }
  const annonce = lus.map((s) => `${LIBELLES[s!.domaine] ?? s!.libelle} de BLG du ${heureParis(s!.donnees_du)}`).join(', ')

  return (
    <>
      <div style={bandeau}>
        <strong>Version bis : {annonce}.</strong> {precision}{' '}
        <a href={ecranActuel} target="_blank" rel="noopener noreferrer" style={{ color: 'inherit', textDecoration: 'underline' }}>Ouvrir l’écran actuel</a>
      </div>
      {children}
    </>
  )
}
