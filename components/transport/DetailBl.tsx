'use client'

/**
 * Fenêtre flottante « Détail du BL » (Organisation du transport, 23/12/2026).
 * Non bloquante : la liste reste utilisable derrière, cliquer un autre BL remplace
 * le contenu. Déplaçable par son bandeau, fermée par ✕ ou Échap.
 * SQL : supabase/migrations/20261223_transport_detail_bl.sql
 */

import React, { useEffect, useRef, useState } from 'react'
import { supabase } from '@/lib/supabaseClient'
import { BLG_URL_PROD } from '@/components/BlgLinkButton'
import { STATUTS_TOURNEE, chargement, fmtDate, fmtHeure, fmtNb, lireCommentaire, type BlTransport, type ParamsTransport } from '@/lib/transport'

type LigneBl = {
  id: number; reference: string | null; designation: string | null; cdc: string | null; depot: string | null
  quantite: number; qte_commandee: number | null; poids_kg: number; volume_m3: number
  longueur_m: number | null; largeur_m: number | null; hauteur_m: number | null
}
type Detail = { document_id: string | null; cdc: { reference: string; document_id: string | null }[]; lignes: LigneBl[] }

/** Liens directs vers BLG Prod : les données de l'écran viennent toujours de la production. */
export const lienBlProd = (documentId: string) => `${BLG_URL_PROD}?app/logistics/order/edit/${documentId}#`
const lienCdcProd = (documentId: string) => `${BLG_URL_PROD}?app/sale/quote/edit/${documentId}#`

function Info({ label, children }: { label: string; children: React.ReactNode }) {
  return <div><div className="text-[10.5px] text-[#6B6656]">{label}</div><div className="text-[12px]">{children || '—'}</div></div>
}

export default function DetailBl({ bl, params, onClose }: { bl: BlTransport; params: ParamsTransport; onClose: () => void }) {
  const [charge, setCharge] = useState<{ id: number; detail: Detail | null; erreur: string | null } | null>(null)
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null)
  const cadre = useRef<HTMLDivElement>(null)
  const prise = useRef<{ dx: number; dy: number } | null>(null)
  const id = bl.movement_id

  useEffect(() => {
    let annule = false
    void supabase.rpc('get_transport_bl_detail', { p_movement_id: id }).then(({ data, error }) => {
      if (!annule) setCharge({ id, detail: error ? null : (data as Detail), erreur: error ? error.message : null })
    })
    return () => { annule = true }
  }, [id])

  useEffect(() => {
    const f = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', f)
    return () => window.removeEventListener('keydown', f)
  }, [onClose])

  // Réponse d'un BL précédent : ignorée tant que celle du BL affiché n'est pas arrivée.
  const courant = charge?.id === id ? charge : null
  const detail = courant?.detail
  const lu = lireCommentaire(bl.commentaire_interne)
  const ch = chargement(bl, params)
  const statutTournee = bl.tournee_statut ? STATUTS_TOURNEE[bl.tournee_statut]?.label : null

  function deplacer(e: React.PointerEvent) {
    if (!prise.current) return
    setPos({
      x: Math.min(Math.max(e.clientX - prise.current.dx, 0), window.innerWidth - 120),
      y: Math.min(Math.max(e.clientY - prise.current.dy, 0), window.innerHeight - 48),
    })
  }

  return (
    <div
      ref={cadre} role="dialog" aria-label={`Détail du BL ${bl.bl_reference}`}
      className="fixed z-40 flex max-h-[80vh] w-[860px] max-w-[calc(100vw-16px)] flex-col overflow-hidden rounded-lg border border-[#D6D1C3] bg-white text-[12px] text-[#111820] shadow-2xl"
      style={pos ? { left: pos.x, top: pos.y } : { right: 8, top: 90 }}
    >
      <div
        className="flex cursor-move touch-none select-none flex-wrap items-center gap-2 bg-[#0B1220] px-3 py-2 text-white"
        onPointerDown={(e) => {
          if ((e.target as HTMLElement).closest('a,button') || !cadre.current) return
          const r = cadre.current.getBoundingClientRect()
          prise.current = { dx: e.clientX - r.left, dy: e.clientY - r.top }
          e.currentTarget.setPointerCapture(e.pointerId)
        }}
        onPointerMove={deplacer}
        onPointerUp={() => { prise.current = null }}
        onPointerCancel={() => { prise.current = null }}
      >
        <b className="text-[15px]">{bl.bl_reference}</b>
        <span className="rounded bg-white/15 px-1.5 py-0.5 text-[11px]">{bl.statut_libelle}</span>
        <span className="min-w-0 flex-1 truncate">{bl.numero_client} {bl.client_nom}</span>
        {detail?.document_id && (
          <a href={lienBlProd(detail.document_id)} target="_blank" rel="noopener noreferrer" className="rounded bg-white px-2.5 py-1 font-semibold text-[#0B1220]">Ouvrir dans BLG Prod ↗</a>
        )}
        <button onClick={onClose} aria-label="Fermer" className="px-2 py-1 text-[14px]">✕</button>
      </div>

      <div className="overflow-auto p-3">
        <div className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-4">
          <Info label={bl.date_planifiee_saisie ? 'Livraison planifiée (saisie compagnon)' : 'Livraison planifiée'}><b>{bl.date_planifiee ? fmtDate(bl.date_planifiee) : 'à planifier'}</b></Info>
          <Info label="Livraison demandée">{fmtDate(bl.date_demandee)}</Info>
          <Info label="Créé le">{fmtDate(bl.created_at)}</Info>
          <Info label="Enlèvement">{[fmtDate(bl.date_enlevement), bl.depot_libelle].filter(Boolean).join(' · ')}</Info>
          <div className="col-span-2">
            <Info label={`Adresse de livraison${bl.adresse_differente ? ' (≠ adresse client)' : ''}`}>
              {bl.livraison_nom && bl.livraison_nom !== bl.client_nom ? <b>{bl.livraison_nom}<br /></b> : null}{bl.adresse}
            </Info>
          </div>
          <Info label="Contact">{[bl.contact_nom, bl.contact_tel].filter(Boolean).join(' · ')}</Info>
          <Info label="Agence">{[bl.agence, bl.representant].filter(Boolean).join(' · ')}</Info>
          <Info label="Poids / volume">{fmtNb(bl.poids_kg)} kg · {fmtNb(bl.volume_m3, 2)} m³</Info>
          <Info label={ch.source === 'declare' ? 'Métrage (palettes déclarées)' : 'Métrage (estimation)'}>{fmtNb(ch.metrage, 2)} m · {fmtNb(ch.palettes, 2)} pal.</Info>
          <Info label="Transporteur">{bl.transporteur_blg}</Info>
          <Info label="Tags">{`${(bl.tags || []).join(', ')}${bl.tag_manuel ? ' (saisi)' : ''}`}</Info>
          <div className="col-span-2">
            <Info label="Commandes (CDC)">
              {detail?.cdc.length
                ? detail.cdc.map((c) => c.document_id
                  ? <a key={c.reference} href={lienCdcProd(c.document_id)} target="_blank" rel="noopener noreferrer" title="Ouvrir la commande dans BLG Prod" className="mr-2 text-[#2F6FB0] underline">{c.reference} ↗</a>
                  : <span key={c.reference} className="mr-2">{c.reference}</span>)
                : bl.cdc_refs}
            </Info>
          </div>
          <div className="col-span-2">
            <Info label="Tournée / RDV">{bl.tournee_code ? [bl.tournee_code, statutTournee, bl.rdv_date ? `RDV ${fmtDate(bl.rdv_date)} ${fmtHeure(bl.rdv_heure_debut)}` : null].filter(Boolean).join(' · ') : 'Non organisé'}</Info>
          </div>
        </div>

        {(lu.consigne || bl.contrainte || lu.dimensionnement || bl.commentaire_public) && (
          <div className="mt-3 space-y-1 whitespace-pre-line rounded bg-[#FAF9F5] p-2">
            {lu.consigne && <div><b>Consigne de livraison :</b> {lu.consigne}</div>}
            {bl.contrainte && <div><b>Contrainte de livraison (client) :</b> {bl.contrainte}</div>}
            {lu.dimensionnement && <div><b>Dimensionnement palettes :</b> {lu.dimensionnement}</div>}
            {bl.commentaire_public && <div><b>Commentaire du BL :</b> {bl.commentaire_public}</div>}
          </div>
        )}

        <h3 className="mb-1 mt-3 text-[13px] font-bold">Articles{detail ? ` (${detail.lignes.length} lignes)` : ''}</h3>
        {!courant && <div className="py-4 text-[#6B6656]">Chargement des lignes…</div>}
        {courant?.erreur && <div className="rounded border border-[#E8B9A3] bg-[#FBEDE6] px-3 py-2 text-[#8B3A1C]">Lignes du BL indisponibles : {courant.erreur}</div>}
        {detail && (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-[11.5px]">
              <thead>
                <tr className="bg-[#F4F3F0] text-left">
                  <th className="px-2 py-1.5">Référence</th><th className="px-2">Désignation</th><th className="px-2 text-right">Qté</th><th className="px-2 text-right">Qté CDC</th>
                  <th className="px-2 text-right">Poids</th><th className="px-2 text-right">Volume</th><th className="px-2">L × l × h (m)</th><th className="px-2">Dépôt</th>
                  {detail.cdc.length > 1 && <th className="px-2">CDC</th>}
                </tr>
              </thead>
              <tbody>
                {detail.lignes.map((l) => (
                  <tr key={l.id} className="border-t border-[#F0EDE4] align-top">
                    <td className="whitespace-nowrap px-2 py-1 font-semibold">{l.reference || '—'}</td>
                    <td className="px-2 py-1">{l.designation}</td>
                    <td className="px-2 py-1 text-right font-semibold">{Number(l.quantite).toLocaleString('fr-FR')}</td>
                    <td className="px-2 py-1 text-right text-[#6B6656]">{l.qte_commandee == null ? '' : Number(l.qte_commandee).toLocaleString('fr-FR')}</td>
                    <td className="whitespace-nowrap px-2 py-1 text-right">{fmtNb(l.poids_kg, 1)} kg</td>
                    <td className="whitespace-nowrap px-2 py-1 text-right">{fmtNb(l.volume_m3, 2)} m³</td>
                    <td className="whitespace-nowrap px-2 py-1 text-[#6B6656]">{l.longueur_m && l.largeur_m && l.hauteur_m ? [l.longueur_m, l.largeur_m, l.hauteur_m].map((x) => fmtNb(x, 2)).join(' × ') : ''}</td>
                    <td className="px-2 py-1">{l.depot}</td>
                    {detail.cdc.length > 1 && <td className="whitespace-nowrap px-2 py-1">{l.cdc}</td>}
                  </tr>
                ))}
                {!detail.lignes.length && <tr><td colSpan={9} className="px-2 py-4 text-center text-[#6B6656]">Aucune ligne sur ce BL.</td></tr>}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
