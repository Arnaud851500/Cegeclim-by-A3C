// ============================================================================
// POST /api/transport/geocode — géocodage des adresses de livraison (03/12/2026)
// ----------------------------------------------------------------------------
// Corps : { adresses: [{ cle: string, adresse: string }] } (100 max par appel).
// Les BL BLG n'ont pas de coordonnées : on géocode l'adresse de livraison avec
// l'API Google Geocoding (clé serveur GOOGLE_MAPS_API_KEY) et on garde le
// résultat dans public.transport_geocodes (clé = adresse normalisée), pour ne
// payer qu'une fois par adresse. Session obligatoire (proxy.ts).
// ============================================================================

import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabaseAdmin'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

type Demande = { cle?: string; adresse?: string }

function normaliserAdresse(a: string) {
  return a
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

/** Retire de l'adresse les mentions qui gênent le géocodage (téléphones, horaires, RDV). */
function nettoyer(a: string) {
  return a
    .replace(/(\+33|0)[1-9](?:[\s.-]?\d{2}){4}/g, ' ')
    .replace(/\b\d{1,2}h\d{0,2}\s*[-/à]\s*\d{1,2}h\d{0,2}\b/gi, ' ')
    .replace(/\bRDV\s+OBLIGATOIRE\b/gi, ' ')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+,/g, ',')
    .trim()
}

async function geocoder(adresse: string, cle: string) {
  const url = new URL('https://maps.googleapis.com/maps/api/geocode/json')
  url.searchParams.set('address', nettoyer(adresse))
  url.searchParams.set('region', 'fr')
  url.searchParams.set('language', 'fr')
  url.searchParams.set('key', cle)
  const res = await fetch(url.toString(), { cache: 'no-store' })
  const json = (await res.json().catch(() => null)) as {
    status?: string
    results?: { formatted_address?: string; geometry?: { location?: { lat: number; lng: number } } }[]
  } | null
  const r = json?.results?.[0]
  return {
    statut: json?.status || `HTTP ${res.status}`,
    lat: r?.geometry?.location?.lat ?? null,
    lng: r?.geometry?.location?.lng ?? null,
    formatted: r?.formatted_address ?? null,
  }
}

export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as { adresses?: Demande[] } | null
  const demandes = (body?.adresses || [])
    .filter((d) => d && d.adresse && String(d.adresse).trim())
    .slice(0, 100)
    .map((d) => ({ cle: String(d.cle ?? d.adresse), adresse: String(d.adresse).trim(), norm: normaliserAdresse(String(d.adresse)) }))
  if (!demandes.length) return NextResponse.json({ success: true, resultats: [] })

  const normes = Array.from(new Set(demandes.map((d) => d.norm)))
  const { data: caches } = await supabaseAdmin.from('transport_geocodes').select('cle, lat, lng, formatted, statut').in('cle', normes)
  const cache = new Map((caches || []).map((c) => [c.cle as string, c]))

  const cleGoogle = process.env.GOOGLE_MAPS_API_KEY
  const aGeocoder = normes.filter((n) => !cache.has(n))
  const erreurs: string[] = []
  if (aGeocoder.length && !cleGoogle) erreurs.push('Variable GOOGLE_MAPS_API_KEY manquante.')

  if (cleGoogle) {
    const nouveaux: { cle: string; adresse: string; lat: number | null; lng: number | null; formatted: string | null; statut: string; updated_at: string }[] = []
    for (const n of aGeocoder) {
      const adresse = demandes.find((d) => d.norm === n)!.adresse
      try {
        const g = await geocoder(adresse, cleGoogle)
        if (g.statut === 'REQUEST_DENIED' || g.statut === 'OVER_QUERY_LIMIT') {
          erreurs.push(`Google Geocoding : ${g.statut}`)
          break
        }
        const ligne = { cle: n, adresse, lat: g.lat, lng: g.lng, formatted: g.formatted, statut: g.statut, updated_at: new Date().toISOString() }
        nouveaux.push(ligne)
        cache.set(n, ligne)
      } catch (e) {
        erreurs.push(e instanceof Error ? e.message : String(e))
      }
    }
    if (nouveaux.length) await supabaseAdmin.from('transport_geocodes').upsert(nouveaux, { onConflict: 'cle' })
  }

  return NextResponse.json({
    success: true,
    erreurs,
    resultats: demandes.map((d) => {
      const c = cache.get(d.norm)
      return { cle: d.cle, lat: c?.lat ?? null, lng: c?.lng ?? null, formatted: c?.formatted ?? null, statut: c?.statut ?? 'NON_GEOCODE' }
    }),
  })
}
