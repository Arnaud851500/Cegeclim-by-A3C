'use client'

// ============================================================================
// components/QuandLivrerEcran.tsx — Écran PC « Quand puis-je livrer ? » (23/12/2026)
// ----------------------------------------------------------------------------
// Contenu commun à /quand-livrer et à sa version bis alimentée par BLG
// (/quand-livrer/bis) : lecture de l'URL et liens vers la fiche article.
// ============================================================================

import { Suspense, useCallback } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import QuandLivrer from '@/components/QuandLivrer'

function Contenu({ bis }: { bis: boolean }) {
  const chemin = bis ? '/quand-livrer/bis' : '/quand-livrer'
  const params = useSearchParams()
  const router = useRouter()
  const devis = params.get('devis')
  const liste = params.get('liste')

  const onDevisChange = useCallback(
    (numero: string | null) => {
      const url = numero ? `${chemin}?devis=${encodeURIComponent(numero)}` : chemin
      router.replace(url, { scroll: false })
    },
    [router, chemin]
  )

  const onOuvrirArticle = useCallback(
    (ref: string) => {
      const retour = `${window.location.pathname}${window.location.search}`
      router.push(`${bis ? '/stock/bis' : '/stock'}?ref=${encodeURIComponent(ref)}&retour=${encodeURIComponent(retour)}`)
    },
    [router, bis]
  )

  return (
    <QuandLivrer
      initialDevis={devis}
      initialListe={liste}
      initialMode={params.has('liste') ? 'liste' : 'devis'}
      onDevisChange={onDevisChange}
      onOuvrirArticle={onOuvrirArticle}
      bis={bis}
    />
  )
}

export default function QuandLivrerEcran({ bis = false }: { bis?: boolean }) {
  return (
    <Suspense fallback={<div style={{ padding: 24, opacity: 0.6 }}>Chargement…</div>}>
      <Contenu bis={bis} />
    </Suspense>
  )
}
