'use client'

/**
 * lib/articlesRemplaces.ts — Références obsolètes « remplacée par » (01/12/2026, demande d'Arnaud)
 * ---------------------------------------------------------------------------
 * Source : vue v_article_remplacee (migration 20261201c_articles_obsoletes.sql), une ligne par
 * référence obsolète : fichier Hitachi (table article_obsolete_remplacement) > remplaçante saisie
 * dans le compagnon > article de substitution SAGE > remplacement de la projection stock.
 *
 * Quelques centaines de lignes : chargées une seule fois par session (cache module) et partagées
 * par les écrans Stock articles, Portefeuille de commandes, Références en pénurie…
 */

import { useEffect, useState } from 'react'
import { supabase } from '@/lib/supabaseClient'

export type ArticleRemplace = {
  reference_article: string
  /** Remplaçante principale (celle à proposer au client). */
  reference_remplacante: string
  /** Toutes les remplaçantes, séparées par « ; ». */
  remplacantes: string
  source: 'Hitachi' | 'Compagnon' | 'SAGE' | 'Projection stock' | string
}

export type IndexRemplaces = Map<string, ArticleRemplace>

let cache: Promise<IndexRemplaces> | null = null

export const cleRef = (r: string | null | undefined) => (r || '').trim().toUpperCase()

export function chargerArticlesRemplaces(forcer = false): Promise<IndexRemplaces> {
  if (cache && !forcer) return cache
  cache = (async () => {
    const m: IndexRemplaces = new Map()
    for (let from = 0; ; from += 1000) {
      const { data, error } = await supabase.from('v_article_remplacee')
        .select('reference_article, reference_remplacante, remplacantes, source')
        .order('reference_article').range(from, from + 999)
      if (error) { cache = null; throw error }
      for (const r of (data || []) as ArticleRemplace[]) m.set(cleRef(r.reference_article), r)
      if (!data || data.length < 1000) break
    }
    return m
  })()
  return cache
}

/** Index des références remplacées (vide tant que le chargement n'est pas terminé). */
export function useArticlesRemplaces(): IndexRemplaces {
  const [index, setIndex] = useState<IndexRemplaces>(new Map())
  useEffect(() => {
    let actif = true
    chargerArticlesRemplaces()
      .then((m) => { if (actif) setIndex(m) })
      .catch((e) => console.warn('Références remplacées non chargées', e))
    return () => { actif = false }
  }, [])
  return index
}

export function libelleRemplacee(a: ArticleRemplace): string {
  return `Obsolète → remplacée par ${a.reference_remplacante}`
}

export function titreRemplacee(a: ArticleRemplace): string {
  const autres = a.remplacantes.split(' ; ').filter((x) => x !== a.reference_remplacante)
  return `Référence obsolète (source : ${a.source}). Remplaçante à proposer : ${a.reference_remplacante}` +
    (autres.length ? ` (autres : ${autres.join(', ')})` : '')
}
