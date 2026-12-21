'use client'

// Carte Leaflet des tournées proposées (écran Organisation du transport).
// Chargée côté client uniquement (next/dynamic ssr:false depuis la page).

import * as RL from 'react-leaflet'
import { decoderPolyline } from '@/lib/transport'

// Typage react-leaflet incompatible avec la version de @types/react du projet
// (même contournement que app/carte/page.tsx).
/* eslint-disable @typescript-eslint/no-explicit-any */
const MapContainer = RL.MapContainer as any
const TileLayer = RL.TileLayer as any
const CircleMarker = RL.CircleMarker as any
const Polyline = RL.Polyline as any
const Tooltip = RL.Tooltip as any
/* eslint-enable @typescript-eslint/no-explicit-any */

export type CoucheCarte = {
  cle: string
  couleur: string
  libelle: string
  points: { lat: number; lng: number; label: string; detail?: string; affretement?: boolean }[]
  polyline?: string | null
}

export default function CarteTournees({ depot, couches, hauteur = 420 }: { depot: { lat: number; lng: number } | null; couches: CoucheCarte[]; hauteur?: number }) {
  const tous = couches.flatMap((c) => c.points)
  const centre: [number, number] = depot ? [depot.lat, depot.lng] : tous.length ? [tous[0].lat, tous[0].lng] : [43.7, -1.2]
  const lats = [...tous.map((p) => p.lat), ...(depot ? [depot.lat] : [])]
  const lngs = [...tous.map((p) => p.lng), ...(depot ? [depot.lng] : [])]
  const bounds: [[number, number], [number, number]] | undefined = lats.length > 1
    ? [[Math.min(...lats) - 0.05, Math.min(...lngs) - 0.05], [Math.max(...lats) + 0.05, Math.max(...lngs) + 0.05]]
    : undefined
  return (
    <div style={{ height: hauteur }} className="overflow-hidden rounded-lg border border-[#DDD8CB]">
      <MapContainer key={couches.map((c) => c.cle).join('|')} center={centre} zoom={8} bounds={bounds} style={{ height: '100%', width: '100%' }} scrollWheelZoom>
        <TileLayer attribution="&copy; OpenStreetMap" url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
        {couches.map((c) => {
          const ligne = c.polyline
            ? decoderPolyline(c.polyline)
            : depot
              ? ([[depot.lat, depot.lng], ...c.points.filter((p) => !p.affretement).map((p) => [p.lat, p.lng]), [depot.lat, depot.lng]] as [number, number][])
              : []
          return (
            <span key={c.cle}>
              {ligne.length > 1 && <Polyline positions={ligne} pathOptions={{ color: c.couleur, weight: 3, opacity: 0.75, dashArray: c.polyline ? undefined : '6 6' }} />}
              {c.points.map((p, i) => (
                <CircleMarker key={`${c.cle}-${i}`} center={[p.lat, p.lng]} radius={p.affretement ? 6 : 8} pathOptions={{ color: p.affretement ? '#C1683C' : c.couleur, fillColor: p.affretement ? '#fff' : c.couleur, fillOpacity: 0.9, weight: 2 }}>
                  <Tooltip direction="top">
                    <div className="text-[11px]"><b>{p.label}</b>{p.detail ? <div>{p.detail}</div> : null}<div className="text-[#777]">{c.libelle}</div></div>
                  </Tooltip>
                </CircleMarker>
              ))}
            </span>
          )
        })}
        {depot && (
          <CircleMarker center={[depot.lat, depot.lng]} radius={10} pathOptions={{ color: '#0B1220', fillColor: '#0B1220', fillOpacity: 1 }}>
            <Tooltip permanent direction="right"><b>Dépôt</b></Tooltip>
          </CircleMarker>
        )}
      </MapContainer>
    </div>
  )
}
