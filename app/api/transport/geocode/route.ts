// ============================================================================
// POST /api/transport/geocode — géocodage des adresses de livraison (03/12/2026)
// ----------------------------------------------------------------------------
// Corps : { adresses: [{ cle: string, adresse: string, code_postal?: string }] }
// (100 max par appel).
// Les BL BLG n'ont pas de coordonnées. Ordre des sources :
//   1. cache public.transport_geocodes (clé = adresse normalisée) ;
//   2. Base Adresse Nationale (IGN Géoplateforme, gratuite, sans clé),
//      filtrée sur le code postal quand il est connu ;
//   3. Google Geocoding (clé serveur GOOGLE_MAPS_API_KEY) si la BAN ne trouve
//      pas — ignoré si Google refuse la clé (REQUEST_DENIED, 03/12/2026).
// Seuls les résultats trouvés sont mis en cache. Session obligatoire (proxy.ts).
// ============================================================================

import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabaseAdmin'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

type Demande = { cle?: string; adresse?: string; code_postal?: string | null }
type Resultat = { lat: number | null; lng: number | null; formatted: string | null; statut: string }

function normaliserAdresse(a: string) {
  return a
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

/** Retire de l'adresse les mentions qui gênent le géocodage (téléphones, horaires, RDV, pays). */
function nettoyer(a: string) {
  return a
    .replace(/(\+33\s?|0)[1-9](?:[\s.-]?\d{2}){4}/g, ' ')
    .replace(/\b\d{1,2}\s?h\s?\d{0,2}\s*(?:[-/à]|et)\s*\d{1,2}\s?h\s?\d{0,2}\b/gi, ' ')
    .replace(/\bRDV\s+OBLIGATOIRE\b/gi, ' ')
    .replace(/,?\s*France\s*$/i, '')
    .replace(/\s*-\s*,/g, ',')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+,/g, ',')
    .trim()
}

const BAN_URLS = ['https://data.geopf.fr/geocodage/search', 'https://api-adresse.data.gouv.fr/search/']

async function viaBan(adresse: string, cp: string | null): Promise<Resultat | null> {
  const q = nettoyer(adresse).slice(0, 200)
  for (const base of BAN_URLS) {
    try {
      const url = new URL(base)
      url.searchParams.set('q', q)
      url.searchParams.set('limit', '1')
      if (cp && /^\d{5}$/.test(cp)) url.searchParams.set('postcode', cp)
      const res = await fetch(url.toString(), { cache: 'no-store', signal: AbortSignal.timeout(8000) })
      if (!res.ok) continue
      const json = (await res.json().catch(() => null)) as {
        features?: { geometry?: { coordinates?: [number, number] }; properties?: { label?: string; score?: number } }[]
      } | null
      const f = json?.features?.[0]
      const c = f?.geometry?.coordinates
      if (!f || !c) {
        // Sans résultat avec le code postal : nouvel essai sans filtre.
        if (cp) return viaBan(adresse, null)
        return { lat: null, lng: null, formatted: null, statut: 'BAN_ZERO_RESULTS' }
      }
      return { lat: c[1], lng: c[0], formatted: f.properties?.label || null, statut: `BAN ${Math.round((f.properties?.score || 0) * 100)}%` }
    } catch {
      // URL suivante
    }
  }
  return null
}

async function viaGoogle(adresse: string, cle: string): Promise<Resultat> {
  const url = new URL('https://maps.googleapis.com/maps/api/geocode/json')
  url.searchParams.set('address', nettoyer(adresse))
  url.searchParams.set('region', 'fr')
  url.searchParams.set('language', 'fr')
  url.searchParams.set('key', cle)
  const res = await fetch(url.toString(), { cache: 'no-store', signal: AbortSignal.timeout(8000) })
  const json = (await res.json().catch(() => null)) as {
    status?: string
    results?: { formatted_address?: string; geometry?: { location?: { lat: number; lng: number } } }[]
  } | null
  const r = json?.results?.[0]
  return {
    statut: `GOOGLE ${json?.status || `HTTP ${res.status}`}`,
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
    .map((d) => ({
      cle: String(d.cle ?? d.adresse),
      adresse: String(d.adresse).trim(),
      cp: d.code_postal ? String(d.code_postal).trim() : null,
      norm: normaliserAdresse(String(d.adresse)),
    }))
  if (!demandes.length) return NextResponse.json({ success: true, resultats: [] })

  const normes = Array.from(new Set(demandes.map((d) => d.norm)))
  const { data: caches } = await supabaseAdmin.from('transport_geocodes').select('cle, lat, lng, formatted, statut').in('cle', normes)
  const cache = new Map<string, Resultat>(
    (caches || []).filter((c) => c.lat != null && c.lng != null).map((c) => [c.cle as string, c as Resultat]),
  )

  const cleGoogle = process.env.GOOGLE_MAPS_API_KEY
  let googleActif = !!cleGoogle
  const erreurs = new Set<string>()
  const nouveaux: { cle: string; adresse: string; lat: number; lng: number; formatted: string | null; statut: string; updated_at: string }[] = []
  const nonTrouves = new Map<string, Resultat>()

  const aGeocoder = normes.filter((n) => !cache.has(n))
  // Petits lots parallèles (la BAN accepte ~50 requêtes / s).
  for (let i = 0; i < aGeocoder.length; i += 8) {
    await Promise.all(aGeocoder.slice(i, i + 8).map(async (n) => {
      const d = demandes.find((x) => x.norm === n)!
      let r = await viaBan(d.adresse, d.cp)
      if ((!r || r.lat == null) && googleActif && cleGoogle) {
        try {
          const g = await viaGoogle(d.adresse, cleGoogle)
          if (/REQUEST_DENIED|OVER_QUERY_LIMIT/.test(g.statut)) {
            googleActif = false
            erreurs.add(`Google Geocoding indisponible (${g.statut.replace('GOOGLE ', '')}) — Base Adresse Nationale seule`)
          } else {
            r = g
          }
        } catch (e) {
          erreurs.add(e instanceof Error ? e.message : String(e))
        }
      }
      if (r && r.lat != null && r.lng != null) {
        cache.set(n, r)
        nouveaux.push({ cle: n, adresse: d.adresse, lat: r.lat, lng: r.lng, formatted: r.formatted, statut: r.statut, updated_at: new Date().toISOString() })
      } else {
        nonTrouves.set(n, r || { lat: null, lng: null, formatted: null, statut: 'NON_GEOCODE' })
      }
    }))
  }
  if (nouveaux.length) await supabaseAdmin.from('transport_geocodes').upsert(nouveaux, { onConflict: 'cle' })

  return NextResponse.json({
    success: true,
    erreurs: Array.from(erreurs),
    resultats: demandes.map((d) => {
      const c = cache.get(d.norm) || nonTrouves.get(d.norm)
      return { cle: d.cle, lat: c?.lat ?? null, lng: c?.lng ?? null, formatted: c?.formatted ?? null, statut: c?.statut ?? 'NON_GEOCODE' }
    }),
  })
}
