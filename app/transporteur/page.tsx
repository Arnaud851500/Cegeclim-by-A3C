'use client'

/**
 * Portail transporteur (/transporteur) — créé le 03/12/2026.
 * ---------------------------------------------------------------------------
 * Page publique (sans compte compagnon) : le transporteur saisit le code
 * d'accès que CEGECLIM lui a remis (écran Organisation du transport ›
 * Réglages). Il voit toutes ses tournées à valider, peut les accepter ou les
 * refuser, et saisit pour chaque client la date et l'heure de RDV négociées.
 * Tout passe par les fonctions SQL transport_portail_* (rôle anon, code
 * vérifié par empreinte SHA-256) : aucune autre donnée n'est accessible.
 * ?code=XXXX-XXXX-XXXX pré-remplit le code.
 */

import React, { Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { supabase } from '@/lib/supabaseClient'
import { STATUTS_TOURNEE, exporterExcel, exporterPdf, fmtDate, fmtDuree, fmtHeure, fmtNb, type FicheBl, type SaisieRdv } from '@/lib/transport'

type Arret = {
  id: string; ordre: number; type_arret: string; movement_id: number | null; enlevement_libelle: string | null; enlevement_adresse: string | null
  bl_reference: string | null; cdc_references: string | null; numero_client: string | null; adresse_differente: boolean | null; client_nom: string | null; adresse: string | null; code_postal: string | null; ville: string | null
  poids_kg: number | null; volume_m3: number | null; palettes: number | null; metrage: number | null; consigne_livraison: string | null; dimensionnement: string | null
  contact_nom: string | null; contact_tel: string | null; date_demandee: string | null; rdv_date: string | null; rdv_heure_debut: string | null; rdv_heure_fin: string | null; rdv_commentaire: string | null
}
type Tournee = {
  id: string; code: string; type: string; date_livraison: string; statut: string; km: number | null; duree_route_min: number | null; metrage: number | null; poids_kg: number | null
  volume_m3: number | null; palettes: number | null; nb_arrets: number | null; commentaire: string | null; commentaire_transporteur: string | null; depart_libelle: string | null; depart_adresse: string | null; arrets: Arret[] | null
}
type Reponse = { ok: boolean; erreur?: string; transporteur?: { nom: string; code: string }; tournees?: Tournee[] }

const CLE_STOCKAGE = 'cegeclim-transporteur-code'

function Portail() {
  const sp = useSearchParams()
  const [code, setCode] = useState('')
  const [donnees, setDonnees] = useState<Reponse | null>(null)
  const [chargement, setChargement] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [commentaires, setCommentaires] = useState<Record<string, string>>({})

  const charger = useCallback(async (c: string) => {
    if (!c.trim()) return
    setChargement(true)
    setMessage(null)
    const { data, error } = await supabase.rpc('transport_portail_tournees', { p_code: c.trim() })
    setChargement(false)
    if (error) { setMessage(error.message); return }
    const r = data as Reponse
    setDonnees(r)
    if (r.ok) { try { window.sessionStorage.setItem(CLE_STOCKAGE, c.trim()) } catch { /* stockage indisponible */ } }
  }, [])

  useEffect(() => {
    let c = sp.get('code') || ''
    if (!c) { try { c = window.sessionStorage.getItem(CLE_STOCKAGE) || '' } catch { c = '' } }
    if (!c) return
    const minuterie = setTimeout(() => { setCode(c); void charger(c) }, 0)
    return () => clearTimeout(minuterie)
  }, [sp, charger])

  // Saisies en cours par arrêt et file d'envoi : date puis heures tapées à la suite,
  // sans attendre le serveur, ne doivent pas s'écraser (23/12/2026).
  const brouillons = useRef(new Map<string, SaisieRdv>())
  const fileRdv = useRef<Promise<void>>(Promise.resolve())

  function rdv(a: Arret, champ: keyof SaisieRdv, valeur: string) {
    const v: SaisieRdv = { ...(brouillons.current.get(a.id) ?? { rdv_date: a.rdv_date, rdv_heure_debut: a.rdv_heure_debut, rdv_heure_fin: a.rdv_heure_fin, rdv_commentaire: a.rdv_commentaire }), [champ]: valeur || null }
    brouillons.current.set(a.id, v)
    fileRdv.current = fileRdv.current.then(async () => {
      const { data, error } = await supabase.rpc('transport_portail_saisir_rdv', { p_code: code.trim(), p_arret_id: a.id, p_date: v.rdv_date, p_debut: v.rdv_heure_debut, p_fin: v.rdv_heure_fin, p_commentaire: v.rdv_commentaire })
      const r = data as { ok: boolean; erreur?: string } | null
      if (error || !r?.ok) { setMessage(error?.message || r?.erreur || 'Enregistrement impossible'); return }
      if (brouillons.current.get(a.id) !== v) return // une saisie plus récente suit
      await charger(code)
      if (brouillons.current.get(a.id) === v) brouillons.current.delete(a.id)
      setMessage('RDV enregistré.')
    }).catch((e) => setMessage(e instanceof Error ? e.message : String(e)))
  }

  async function repondre(t: Tournee, accepte: boolean) {
    const { data, error } = await supabase.rpc('transport_portail_repondre', { p_code: code.trim(), p_tournee_id: t.id, p_accepte: accepte, p_commentaire: commentaires[t.id] || null })
    const r = data as { ok: boolean; erreur?: string } | null
    if (error || !r?.ok) { setMessage(error?.message || r?.erreur || 'Enregistrement impossible'); return }
    await charger(code)
    setMessage(accepte ? `Tournée ${t.code} acceptée.` : `Tournée ${t.code} refusée.`)
  }

  async function exporter(t: Tournee, format: 'pdf' | 'xlsx') {
    const exp = {
      code: t.code, type: t.type, date_livraison: t.date_livraison, tag: null, transporteur: donnees?.transporteur?.nom || null, km: t.km, duree_route_min: t.duree_route_min,
      metrage: t.metrage, poids_kg: t.poids_kg, volume_m3: t.volume_m3, palettes: t.palettes, commentaire: t.commentaire, depot_libelle: t.depart_libelle || 'FMS', depot_adresse: t.depart_adresse || '',
      arrets: t.arrets || [],
    }
    if (format === 'xlsx') { await exporterExcel(exp); return }
    const { data, error } = await supabase.rpc('transport_portail_fiches', { p_code: code.trim(), p_tournee_id: t.id })
    const r = data as { ok: boolean; erreur?: string; fiches?: Record<string, FicheBl> } | null
    if (error || !r?.ok) setMessage(`Articles des BL indisponibles, fiches éditées sans leur détail : ${error?.message || r?.erreur || ''}`)
    await exporterPdf(exp, r?.fiches || {})
  }

  const connecte = donnees?.ok

  return (
    <main className="min-h-screen bg-[#F5F3EC] text-[13px] text-[#111820]" style={{ fontFamily: 'IBM Plex Sans, system-ui, sans-serif' }}>
      <header className="bg-[#0B1220] px-5 py-4 text-[#F5F3EC]">
        <div className="text-[20px] font-bold" style={{ fontFamily: 'Space Grotesk, system-ui, sans-serif' }}>CEGECLIM — Portail transporteur</div>
        <div className="text-[12px] text-[#A6A181]">Tournées à valider et prise de rendez-vous avec les clients</div>
      </header>

      <div className="mx-auto max-w-6xl p-4">
        {!connecte && (
          <form onSubmit={(e) => { e.preventDefault(); void charger(code) }} className="mx-auto mt-8 max-w-md rounded-lg bg-white p-5 shadow-sm">
            <label className="block text-[12px] font-semibold text-[#3E3B2E]">Code d’accès transporteur</label>
            <input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="XXXX-XXXX-XXXX" autoComplete="off" className="mt-1 w-full rounded border border-[#D6D1C3] px-3 py-2 text-[16px] tracking-wider" />
            <button type="submit" disabled={chargement} className="mt-3 w-full rounded bg-[#0B1220] py-2 font-semibold text-white disabled:opacity-50">{chargement ? 'Vérification…' : 'Accéder à mes tournées'}</button>
            {donnees && !donnees.ok && <p className="mt-2 text-[12px] text-[#C1683C]">{donnees.erreur}</p>}
            {message && <p className="mt-2 text-[12px] text-[#C1683C]">{message}</p>}
          </form>
        )}

        {connecte && (
          <>
            <div className="mb-3 flex flex-wrap items-center gap-3">
              <h1 className="text-[18px] font-bold">{donnees?.transporteur?.nom}</h1>
              <span className="text-[12px] text-[#6B6656]">{donnees?.tournees?.length || 0} tournée(s) à traiter</span>
              <button onClick={() => void charger(code)} className="rounded border border-[#D6D1C3] bg-white px-2 py-1 text-[12px]">↻ Actualiser</button>
              <button onClick={() => { try { window.sessionStorage.removeItem(CLE_STOCKAGE) } catch { /* */ } setDonnees(null); setCode('') }} className="ml-auto text-[12px] underline">Se déconnecter</button>
            </div>
            {message && <div className="mb-2 rounded bg-[#EEF4E8] px-3 py-1.5 text-[12px] text-[#3D6B21]">{message}</div>}
            {!donnees?.tournees?.length && <div className="rounded-lg bg-white p-6 text-center text-[#8A8474]">Aucune tournée en attente.</div>}
            {(donnees?.tournees || []).map((t) => {
              const st = STATUTS_TOURNEE[t.statut] || STATUTS_TOURNEE.validee
              const arrets = t.arrets || []
              const livs = arrets.filter((a) => a.type_arret !== 'enlevement')
              return (
                <div key={t.id} className="mb-4 rounded-lg bg-white p-3 shadow-sm">
                  <div className="flex flex-wrap items-center gap-3">
                    <h2 className="text-[16px] font-bold">{t.type === 'affretement' ? 'Affrètement' : 'Tournée'} {t.code}</h2>
                    <span style={{ background: st.bg, color: st.fg }} className="rounded px-2 py-0.5 text-[11px] font-semibold">{st.label}</span>
                    <span>Livraison prévue le <b>{fmtDate(t.date_livraison)}</b></span>
                    <span className="text-[12px] text-[#6B6656]">{livs.length} BL{arrets.length > livs.length ? ` · ${arrets.length - livs.length} enlèvement(s)` : ''} · {fmtNb(t.km)} km · {fmtDuree(t.duree_route_min)} · {fmtNb(t.metrage, 2)} m · {fmtNb(t.palettes, 2)} pal. · {fmtNb(t.poids_kg)} kg</span>
                    <div className="ml-auto flex gap-1">
                      <button onClick={() => void exporter(t, 'pdf')} className="rounded border border-[#D6D1C3] px-2 py-0.5 text-[11.5px]">PDF (synthèse + 1 page par BL)</button>
                      <button onClick={() => void exporter(t, 'xlsx')} className="rounded border border-[#D6D1C3] px-2 py-0.5 text-[11.5px]">Excel</button>
                    </div>
                  </div>
                  {t.commentaire && <div className="mt-1 text-[12px] text-[#5E5A44]">CEGECLIM : {t.commentaire}</div>}
                  <div className="mt-2 overflow-x-auto">
                    <table className="w-full min-w-[900px] text-[12px]">
                      <thead><tr className="bg-[#F7F5EF] text-left text-[11px] text-[#6B6656]"><th className="px-2 py-1">#</th><th>Client / BL</th><th>Adresse</th><th>Contact</th><th>Chargement</th><th>Consigne</th><th>Souhaitée</th><th>RDV date</th><th>De</th><th>À</th><th>Commentaire</th></tr></thead>
                      <tbody>
                        {arrets.map((a) => a.type_arret === 'enlevement' ? (
                          <tr key={a.id} className="border-t border-[#F0EDE4] bg-[#EAF1FA] align-top">
                            <td className="px-2 py-1 font-bold">{a.ordre}</td>
                            <td><span className="rounded bg-[#1D4E89] px-1.5 py-0.5 text-[10.5px] font-semibold text-white">Enlèvement</span><div className="font-semibold">{a.client_nom}</div></td>
                            <td className="max-w-[220px]">{a.adresse}</td>
                            <td colSpan={8}>{a.consigne_livraison}</td>
                          </tr>
                        ) : (
                          <tr key={a.id} className={`border-t border-[#F0EDE4] align-top ${a.rdv_date ? 'bg-[#F3F9EF]' : ''}`}>
                            <td className="px-2 py-1 font-bold">{a.ordre}</td>
                            <td>{a.client_nom}<div className="text-[10.5px] text-[#8A8474]">{a.bl_reference}</div>{a.enlevement_libelle && <div className="text-[10.5px] text-[#1D4E89]">chargé à {a.enlevement_libelle}</div>}</td>
                            <td className="max-w-[220px]">{a.adresse}</td>
                            <td className="whitespace-nowrap">{a.contact_nom}<div><a className="text-[#2F6FB0] underline" href={`tel:${(a.contact_tel || '').split('/')[0].trim()}`}>{a.contact_tel}</a></div></td>
                            <td className="whitespace-nowrap">{fmtNb(a.palettes, 2)} pal. · {fmtNb(a.metrage, 2)} m<div className="text-[10.5px] text-[#8A8474]">{fmtNb(a.poids_kg)} kg{a.dimensionnement ? ` · ${a.dimensionnement}` : ''}</div></td>
                            <td className="max-w-[200px]">{a.consigne_livraison}</td>
                            <td>{fmtDate(a.date_demandee)}</td>
                            <td><input type="date" defaultValue={a.rdv_date || ''} onBlur={(e) => { if (e.target.value !== (a.rdv_date || '')) rdv(a, 'rdv_date', e.target.value) }} className="rounded border border-[#D6D1C3] px-1" /></td>
                            <td><input type="time" defaultValue={fmtHeure(a.rdv_heure_debut)} onBlur={(e) => { if (e.target.value !== fmtHeure(a.rdv_heure_debut)) rdv(a, 'rdv_heure_debut', e.target.value) }} className="rounded border border-[#D6D1C3] px-1" /></td>
                            <td><input type="time" defaultValue={fmtHeure(a.rdv_heure_fin)} onBlur={(e) => { if (e.target.value !== fmtHeure(a.rdv_heure_fin)) rdv(a, 'rdv_heure_fin', e.target.value) }} className="rounded border border-[#D6D1C3] px-1" /></td>
                            <td><input defaultValue={a.rdv_commentaire || ''} onBlur={(e) => { if (e.target.value !== (a.rdv_commentaire || '')) rdv(a, 'rdv_commentaire', e.target.value) }} className="w-40 rounded border border-[#D6D1C3] px-1" /></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-[#EDEAE1] pt-2">
                    <input value={commentaires[t.id] ?? t.commentaire_transporteur ?? ''} onChange={(e) => setCommentaires((c) => ({ ...c, [t.id]: e.target.value }))} placeholder="Votre commentaire pour CEGECLIM" className="min-w-[260px] flex-1 rounded border border-[#D6D1C3] px-2 py-1" />
                    <button onClick={() => void repondre(t, true)} className="rounded bg-[#3D8B5F] px-3 py-1.5 font-semibold text-white">✓ Accepter la tournée</button>
                    <button onClick={() => void repondre(t, false)} className="rounded border border-[#C1683C] px-3 py-1.5 font-semibold text-[#C1683C]">Refuser</button>
                  </div>
                </div>
              )
            })}
          </>
        )}
      </div>
    </main>
  )
}

export default function PortailTransporteurPage() {
  return (
    <Suspense fallback={<main className="min-h-screen bg-[#F5F3EC] p-6">Chargement…</main>}>
      <Portail />
    </Suspense>
  )
}
