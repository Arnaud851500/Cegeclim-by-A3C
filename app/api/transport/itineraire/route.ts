// ============================================================================
// POST /api/transport/itineraire — itinéraire d'une tournée (03/12/2026)
// ----------------------------------------------------------------------------
// Corps : { origine: {lat,lng}, arrets: [{lat,lng}], optimiser?: boolean }
// Circuit dépôt → arrêts → dépôt, ordre de passage optimisé par Google.
//   1. Google Routes API (directions/v2:computeRoutes, optimizeWaypointOrder) ;
//   2. à défaut, ancienne API Directions (waypoints=optimize:true) ;
//   3. à défaut, OSRM (OpenStreetMap, service /trip, sans clé) — ajouté le
//      03/12/2026 car la clé Google du compagnon est refusée (REQUEST_DENIED) ;
//   4. sinon { success:false } : l'écran garde son estimation.
// Réponse : { success, source, ordre: number[], legs: [{km, min}], km, min, polyline }
// legs[i] = trajet vers le i-ème arrêt de l'ordre retenu ; le dernier leg est
// le retour au dépôt. Profil voiture (Google ne propose pas le poids lourd) :
// le temps est majoré du coefficient poids lourd envoyé par l'écran.
// ============================================================================

import { NextResponse } from 'next/server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 30

type Pt = { lat: number; lng: number }

function valide(p: unknown): p is Pt {
  const x = p as Pt
  return !!x && Number.isFinite(Number(x.lat)) && Number.isFinite(Number(x.lng))
}

function secondes(d: string | undefined) {
  return d ? Number(String(d).replace('s', '')) || 0 : 0
}

async function viaRoutes(origine: Pt, arrets: Pt[], optimiser: boolean, cle: string) {
  const wp = (p: Pt) => ({ location: { latLng: { latitude: p.lat, longitude: p.lng } } })
  const res = await fetch('https://routes.googleapis.com/directions/v2:computeRoutes', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': cle,
      'X-Goog-FieldMask': 'routes.distanceMeters,routes.duration,routes.optimizedIntermediateWaypointIndex,routes.legs.distanceMeters,routes.legs.duration,routes.polyline.encodedPolyline',
    },
    body: JSON.stringify({
      origin: wp(origine),
      destination: wp(origine),
      intermediates: arrets.map(wp),
      travelMode: 'DRIVE',
      routingPreference: 'TRAFFIC_UNAWARE',
      optimizeWaypointOrder: optimiser && arrets.length > 1,
      languageCode: 'fr-FR',
      units: 'METRIC',
    }),
    cache: 'no-store',
  })
  const json = (await res.json().catch(() => null)) as {
    error?: { message?: string }
    routes?: {
      distanceMeters?: number
      duration?: string
      optimizedIntermediateWaypointIndex?: number[]
      legs?: { distanceMeters?: number; duration?: string }[]
      polyline?: { encodedPolyline?: string }
    }[]
  } | null
  const r = json?.routes?.[0]
  if (!res.ok || !r) throw new Error(json?.error?.message || `Routes API HTTP ${res.status}`)
  const ordre = r.optimizedIntermediateWaypointIndex && r.optimizedIntermediateWaypointIndex.length === arrets.length && r.optimizedIntermediateWaypointIndex[0] !== -1
    ? r.optimizedIntermediateWaypointIndex
    : arrets.map((_, i) => i)
  return {
    source: 'google-routes',
    ordre,
    legs: (r.legs || []).map((l) => ({ km: (l.distanceMeters || 0) / 1000, min: secondes(l.duration) / 60 })),
    km: (r.distanceMeters || 0) / 1000,
    min: secondes(r.duration) / 60,
    polyline: r.polyline?.encodedPolyline || null,
  }
}

async function viaDirections(origine: Pt, arrets: Pt[], optimiser: boolean, cle: string) {
  const url = new URL('https://maps.googleapis.com/maps/api/directions/json')
  url.searchParams.set('origin', `${origine.lat},${origine.lng}`)
  url.searchParams.set('destination', `${origine.lat},${origine.lng}`)
  url.searchParams.set('waypoints', `${optimiser ? 'optimize:true|' : ''}${arrets.map((p) => `${p.lat},${p.lng}`).join('|')}`)
  url.searchParams.set('language', 'fr')
  url.searchParams.set('key', cle)
  const res = await fetch(url.toString(), { cache: 'no-store' })
  const json = (await res.json().catch(() => null)) as {
    status?: string
    error_message?: string
    routes?: { waypoint_order?: number[]; legs?: { distance?: { value: number }; duration?: { value: number } }[]; overview_polyline?: { points?: string } }[]
  } | null
  const r = json?.routes?.[0]
  if (!r || json?.status !== 'OK') throw new Error(json?.error_message || json?.status || `Directions HTTP ${res.status}`)
  const legs = (r.legs || []).map((l) => ({ km: (l.distance?.value || 0) / 1000, min: (l.duration?.value || 0) / 60 }))
  return {
    source: 'google-directions',
    ordre: r.waypoint_order && r.waypoint_order.length === arrets.length ? r.waypoint_order : arrets.map((_, i) => i),
    legs,
    km: legs.reduce((s, l) => s + l.km, 0),
    min: legs.reduce((s, l) => s + l.min, 0),
    polyline: r.overview_polyline?.points || null,
  }
}

async function viaOsrm(origine: Pt, arrets: Pt[], optimiser: boolean) {
  const pts = [origine, ...arrets].map((p) => `${p.lng.toFixed(6)},${p.lat.toFixed(6)}`).join(';')
  const service = optimiser && arrets.length > 1 ? 'trip' : 'route'
  const url = service === 'trip'
    ? `https://router.project-osrm.org/trip/v1/driving/${pts}?roundtrip=true&source=first&overview=simplified&geometries=polyline`
    : `https://router.project-osrm.org/route/v1/driving/${pts};${origine.lng.toFixed(6)},${origine.lat.toFixed(6)}?overview=simplified&geometries=polyline`
  const res = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(15000) })
  const json = (await res.json().catch(() => null)) as {
    code?: string
    message?: string
    trips?: { distance: number; duration: number; geometry?: string; legs?: { distance: number; duration: number }[] }[]
    routes?: { distance: number; duration: number; geometry?: string; legs?: { distance: number; duration: number }[] }[]
    waypoints?: { waypoint_index?: number }[]
  } | null
  const r = service === 'trip' ? json?.trips?.[0] : json?.routes?.[0]
  if (!r || json?.code !== 'Ok') throw new Error(json?.message || json?.code || `OSRM HTTP ${res.status}`)
  let ordre = arrets.map((_, i) => i)
  if (service === 'trip' && json?.waypoints) {
    // waypoints[k].waypoint_index = position du point d'entrée k dans le circuit (0 = dépôt)
    ordre = arrets.map((_, i) => i).sort((a, b) => (json.waypoints![a + 1].waypoint_index || 0) - (json.waypoints![b + 1].waypoint_index || 0))
  }
  const legs = (r.legs || []).map((l) => ({ km: l.distance / 1000, min: l.duration / 60 }))
  return { source: 'osrm', ordre, legs, km: r.distance / 1000, min: r.duration / 60, polyline: r.geometry || null }
}

export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as { origine?: Pt; arrets?: Pt[]; optimiser?: boolean } | null
  const origine = body?.origine
  const arrets = (body?.arrets || []).filter(valide).map((p) => ({ lat: Number(p.lat), lng: Number(p.lng) }))
  if (!valide(origine) || !arrets.length) {
    return NextResponse.json({ success: false, error: 'Origine et arrêts géocodés obligatoires.' }, { status: 400 })
  }
  if (arrets.length > 25) {
    return NextResponse.json({ success: false, error: 'Google limite l’optimisation à 25 arrêts par tournée.' }, { status: 400 })
  }
  const cle = process.env.GOOGLE_MAPS_API_KEY
  const optimiser = body?.optimiser !== false
  const erreurs: string[] = []
  if (cle) {
    try {
      return NextResponse.json({ success: true, ...(await viaRoutes(origine, arrets, optimiser, cle)) })
    } catch (e) {
      erreurs.push(`Routes API : ${e instanceof Error ? e.message : String(e)}`)
    }
    try {
      return NextResponse.json({ success: true, erreurs, ...(await viaDirections(origine, arrets, optimiser, cle)) })
    } catch (e) {
      erreurs.push(`Directions API : ${e instanceof Error ? e.message : String(e)}`)
    }
  } else {
    erreurs.push('Variable GOOGLE_MAPS_API_KEY manquante')
  }
  try {
    return NextResponse.json({ success: true, erreurs, ...(await viaOsrm(origine, arrets, optimiser)) })
  } catch (e) {
    erreurs.push(`OSRM : ${e instanceof Error ? e.message : String(e)}`)
  }
  return NextResponse.json({ success: false, error: erreurs.join(' · ') })
}
