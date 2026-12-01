'use client'

/**
 * Pastille « Obsolète → remplacée par XXX » (01/12/2026). Données : lib/articlesRemplaces.ts.
 * À afficher à côté de la référence ; indispensable quand il n'y a pas de stock dispo.
 */

import React from 'react'
import { libelleRemplacee, titreRemplacee, type ArticleRemplace } from '@/lib/articlesRemplaces'

export default function BadgeRemplacee({ article, compact = false, className = '' }: { article: ArticleRemplace | undefined | null; compact?: boolean; className?: string }) {
  if (!article) return null
  return (
    <span title={titreRemplacee(article)}
      className={`inline-flex items-center whitespace-nowrap rounded border border-[#CFC3E6] bg-[#EFEAF7] px-1.5 py-0.5 text-[10.5px] font-bold leading-4 text-[#7A5EA8] ${className}`}>
      {compact ? `→ ${article.reference_remplacante}` : libelleRemplacee(article)}
    </span>
  )
}
