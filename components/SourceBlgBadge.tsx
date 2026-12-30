'use client'

// ============================================================================
// components/SourceBlgBadge.tsx — Logo BLG des écrans alimentés par BLG (23/12/2026)
// ----------------------------------------------------------------------------
// Logo seul : toutes les données de l'écran viennent de BLG.
// Flèches de bascule + logo + « + SAGE » : bascule en cours, une partie des données
// vient encore de SAGE (détail au survol) (30/12/2026).
// Rien : aucun domaine de l'écran n'est lu dans BLG.
// La source affichée est celle réellement lue par la base (get_sources_domaines).
// ============================================================================

import React, { useEffect, useState } from 'react'
import { supabase } from '@/lib/supabaseClient'
import type { DomaineDonnees, SourceDomaine } from '@/lib/sourcesBlg'

/** Sources lues par l'écran ; null pendant le chargement, erreur si la base ne répond pas. */
export function useSourcesDomaines(): { sources: SourceDomaine[] | null; erreur: boolean } {
  const [sources, setSources] = useState<SourceDomaine[] | null>(null)
  const [erreur, setErreur] = useState(false)
  useEffect(() => {
    let annule = false
    void supabase.rpc('get_sources_domaines').then(({ data, error }) => {
      if (annule) return
      if (error) setErreur(true)
      else setSources((data || []) as SourceDomaine[])
    })
    return () => { annule = true }
  }, [])
  return { sources, erreur }
}

export function heureParis(iso: string | null): string {
  if (!iso) return '—'
  return new Intl.DateTimeFormat('fr-FR', {
    timeZone: 'Europe/Paris', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
  }).format(new Date(iso))
}

export default function SourceBlgBadge({ domaines }: { domaines: DomaineDonnees[] }) {
  const { sources } = useSourcesDomaines()
  const lus = (sources || []).filter((s) => domaines.includes(s.domaine))
  const blg = lus.filter((s) => s.source === 'BLG')
  if (blg.length === 0) return null
  const sage = lus.filter((s) => s.source === 'SAGE')
  const mixte = sage.length > 0

  const titre = [
    mixte ? 'Bascule vers BLG en cours' : 'Écran alimenté uniquement par BLG',
    `BLG : ${blg.map((s) => (s.donnees_du ? `${s.libelle} (${heureParis(s.donnees_du)})` : s.libelle)).join(', ')}`,
    mixte ? `Encore SAGE : ${sage.map((s) => s.libelle).join(', ')}` : '',
  ].filter(Boolean).join('\n')

  return (
    <span
      title={titre}
      style={{ display: 'inline-flex', alignItems: 'center', flexShrink: 0, gap: 6, padding: '3px 8px', borderRadius: 999, background: '#ffffff', border: `1px solid ${mixte ? '#E9C58A' : 'rgba(27,33,80,0.18)'}` }}
    >
      {mixte && (
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="#C1683C" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flexShrink: 0 }}>
          <path d="M2 5.5h11M10 2.5l3 3-3 3M14 10.5H3M6 7.5l-3 3 3 3" />
        </svg>
      )}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/blg-logo.png" alt={mixte ? 'Bascule en cours, données BLG' : 'Données BLG'} style={{ height: 16, width: 'auto', display: 'block' }} />
      {mixte && <span style={{ fontSize: 11, fontWeight: 700, whiteSpace: 'nowrap', color: '#8A4B00' }}>+ SAGE</span>}
    </span>
  )
}
