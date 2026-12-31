'use client'

// ============================================================================
// app/controle-sage-blg/portefeuille-blg-sage/SyntheseDirection.tsx
// Bandeau « Synthèse direction » de l'écran Portefeuille BLG ↔ SAGE — 27/12/2026
// ----------------------------------------------------------------------------
// Une ligne par rubrique (commandes clients, commandes fournisseurs, stock) :
// nombre, valeur SAGE, valeur BLG, écart, puis ce qui reste à corriger. Chaque
// compteur ouvre la liste exacte des documents. Toujours « toutes agences ».
//   get_synthese_direction_portefeuilles()  cache de l'écran (rapide)
//   get_synthese_direction_stock()          photo SAGE de 23h20 ↔ stock BLG
// Migration 20261227a_portefeuille_synthese_direction.sql.
// ============================================================================

import React, { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { supabase } from '@/lib/supabaseClient'
import { themed, tc } from '@/lib/theme'

type Portefeuille = {
  sage_nb: number; sage_ht: number; blg_nb: number; blg_ht: number
  ecart_nb: number; ecart_ht: number
  blg_seul_nb: number; blg_seul_ht: number
  absent_nb: number; absent_ht: number
  statut_nb: number; statut_ht: number
  a_facturer_nb: number; a_facturer_ht: number
  divbet_nb: number; divbet_ht: number
  sans_cdc_nb: number; sans_cdc_ht: number
  reliquat_nb: number; reliquat_ht: number
  deee_ht: number; a_corriger_nb: number
}
export type SynthesePortefeuilles = { refreshed_at: string | null; vente: Portefeuille | null; achat: Portefeuille | null }
export type SyntheseStock = {
  photo_sage_le: string | null; blg_synchro_le: string | null; lignes: number
  sage_qte: number; blg_qte: number; sage_ht: number; blg_ht: number
  qte_nb: number; sans_pump_nb: number; sans_pump_ht: number
  valeur_totale_nb: number; valeur_totale_ht: number; pump_nb: number
}

type LigneFiltrable = {
  statut_code: string; situation_code: string; numero_tiers: string | null
  blg_reste_ht: number | null; ecart_valeur_ht?: number | null; ecart_deee_ht?: number | null
  blg_id: number | null; archivee: boolean
}
export type SyntheseCible = {
  domaine: 'VENTE' | 'ACHAT'
  label: string
  statut?: string
  situation?: string
  verdict?: 'A_CORRIGER' | 'A_ANALYSER' | 'ECART_VALEUR'
  reliquats?: 'inclus' | 'masques' | 'seuls'
  test: (r: LigneFiltrable) => boolean
}

type Point = { label: string; nb: number; ht?: number; signe?: boolean; info?: boolean; hint?: string; cible?: SyntheseCible }
type LigneSynthese = { cle: string; titre: string; perimetre: string; sageNb: number; blgNb: number; sageHt: number; blgHt: number; aCorriger: string; points: Point[] }

const n = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0)
const estDivbet = (r: LigneFiltrable) => (r.numero_tiers ?? '').trim().toUpperCase() === 'DIVBET'
const HORS_SAGE_VENTE = ['FACTUREE', 'SOLDEE', 'ABSENTE']
const DANS_SAGE_VENTE = ['A_LIVRER', 'PL', 'BL']
const oui = () => true

const nf0 = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 })
const nfEur = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 })
const nfEurSigne = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0, signDisplay: 'exceptZero' })

/** Lignes du bandeau, réutilisées par l'export Excel de l'écran. */
export function lignesSynthese(p: SynthesePortefeuilles | null, stock: SyntheseStock | null): LigneSynthese[] {
  const out: LigneSynthese[] = []
  if (p?.vente) {
    const v = p.vente
    out.push({
      cle: 'vente', titre: 'Commandes clients', perimetre: 'À livrer, en préparation et livré non facturé — HT, hors éco-contribution et surtaxe transport',
      sageNb: n(v.sage_nb), blgNb: n(v.blg_nb), sageHt: n(v.sage_ht), blgHt: n(v.blg_ht), aCorriger: `${nf0.format(n(v.a_corriger_nb))} commandes`,
      points: [
        { label: 'valeur différente', nb: n(v.ecart_nb), ht: n(v.ecart_ht), signe: true, hint: 'Montant = écart total BLG − SAGE des commandes présentes des deux côtés, hors éco-contribution et surtaxe transport.', cible: { domaine: 'VENTE', label: 'Synthèse · Commandes clients de valeur différente (hors éco-contribution et surtaxe transport)', verdict: 'ECART_VALEUR', test: (r) => Math.abs(n(r.ecart_valeur_ht) - n(r.ecart_deee_ht)) > 1 } },
        { label: '« à facturer » dans BLG, marchandise encore à livrer dans SAGE', nb: n(v.a_facturer_nb), ht: n(v.a_facturer_ht), cible: { domaine: 'VENTE', label: 'Synthèse · « À facturer » dans BLG, encore à livrer dans SAGE', statut: 'S45', situation: 'A_LIVRER', verdict: 'A_ANALYSER', test: oui } },
        { label: 'ouvertes dans BLG, sorties de SAGE', nb: n(v.blg_seul_nb), ht: n(v.blg_seul_ht), cible: { domaine: 'VENTE', label: 'Synthèse · Commandes clients ouvertes dans BLG, sorties de SAGE', verdict: 'A_CORRIGER', test: (r) => HORS_SAGE_VENTE.includes(r.situation_code) && !estDivbet(r) && Math.abs(n(r.blg_reste_ht)) > 1 } },
        { label: 'absentes de BLG', nb: n(v.absent_nb), ht: n(v.absent_ht), cible: { domaine: 'VENTE', label: 'Synthèse · Commandes clients absentes de BLG', statut: 'ABSENT_BLG', test: oui } },
        { label: 'terminées ou archivées à tort dans BLG', nb: n(v.statut_nb), ht: n(v.statut_ht), cible: { domaine: 'VENTE', label: 'Synthèse · Terminées ou archivées dans BLG, en cours dans SAGE', verdict: 'A_CORRIGER', test: (r) => DANS_SAGE_VENTE.includes(r.situation_code) && r.blg_id != null && r.statut_code !== 'SANS_CDC' } },
        { label: 'commandes DIVBET encore ouvertes dans BLG', nb: n(v.divbet_nb), ht: n(v.divbet_ht), info: true, hint: 'Devis de préconisation passés en commandes pour BLG : non comptés dans les totaux.', cible: { domaine: 'VENTE', label: 'Synthèse · Commandes DIVBET ouvertes dans BLG', verdict: 'A_CORRIGER', test: (r) => estDivbet(r) && HORS_SAGE_VENTE.includes(r.situation_code) } },
        { label: 'PL, BL et retours SAGE sans commande', nb: n(v.sans_cdc_nb), ht: n(v.sans_cdc_ht), info: true, hint: 'Pièces SAGE non rattachées à une commande (souvent du stock bloqué) : non comptées dans les totaux.', cible: { domaine: 'VENTE', label: 'Synthèse · PL, BL et retours SAGE sans commande', statut: 'SANS_CDC', test: oui } },
      ],
    })
  }
  if (p?.achat) {
    const a = p.achat
    out.push({
      cle: 'achat', titre: 'Commandes fournisseurs', perimetre: 'Reste à réceptionner — HT',
      sageNb: n(a.sage_nb), blgNb: n(a.blg_nb), sageHt: n(a.sage_ht), blgHt: n(a.blg_ht), aCorriger: `${nf0.format(n(a.a_corriger_nb))} commandes`,
      points: [
        { label: 'terminées ou archivées dans BLG, encore à recevoir dans SAGE', nb: n(a.statut_nb), ht: n(a.statut_ht), cible: { domaine: 'ACHAT', label: 'Synthèse · Terminées ou archivées dans BLG, encore à recevoir dans SAGE', situation: 'A_RECEVOIR', verdict: 'A_CORRIGER', test: (r) => r.blg_id != null } },
        { label: 'valeur différente', nb: n(a.ecart_nb), ht: n(a.ecart_ht), signe: true, hint: 'Montant = écart total BLG − SAGE des commandes présentes des deux côtés.', cible: { domaine: 'ACHAT', label: 'Synthèse · Commandes fournisseurs de valeur différente', verdict: 'ECART_VALEUR', test: oui } },
        { label: 'ouvertes dans BLG, sorties de SAGE', nb: n(a.blg_seul_nb), ht: n(a.blg_seul_ht), cible: { domaine: 'ACHAT', label: 'Synthèse · Commandes fournisseurs ouvertes dans BLG, sorties de SAGE', reliquats: 'masques', test: (r) => !r.archivee && ['S20', 'S50', 'S51'].includes(r.statut_code) && r.situation_code !== 'A_RECEVOIR' && Math.abs(n(r.blg_reste_ht)) > 1 } },
        { label: 'absentes de BLG', nb: n(a.absent_nb), ht: n(a.absent_ht), cible: { domaine: 'ACHAT', label: 'Synthèse · Commandes fournisseurs absentes de BLG', statut: 'ABSENT_BLG', situation: 'A_RECEVOIR', test: oui } },
        { label: 'anciennes commandes terminées avec un reliquat dans BLG', nb: n(a.reliquat_nb), ht: n(a.reliquat_ht), info: true, hint: 'Commandes terminées dans BLG et sorties de SAGE, dont des lignes BLG portent encore une quantité non reçue : non comptées dans les totaux.', cible: { domaine: 'ACHAT', label: 'Synthèse · Terminées avec un reliquat dans BLG', statut: 'S30_RELIQUAT', reliquats: 'inclus', test: oui } },
      ],
    })
  }
  if (stock) {
    const nb = n(stock.qte_nb) + n(stock.sans_pump_nb) + n(stock.valeur_totale_nb) + n(stock.pump_nb)
    out.push({
      cle: 'stock', titre: 'Stock', perimetre: 'Tous dépôts — quantités en pièces, valeur au PUMP',
      sageNb: n(stock.sage_qte), blgNb: n(stock.blg_qte), sageHt: n(stock.sage_ht), blgHt: n(stock.blg_ht), aCorriger: `${nf0.format(nb)} lignes sur ${nf0.format(n(stock.lignes))}`,
      points: [
        { label: 'lignes en écart de quantité', nb: n(stock.qte_nb) },
        { label: 'lignes sans PUMP dans BLG', nb: n(stock.sans_pump_nb), ht: n(stock.sans_pump_ht) },
        { label: 'lignes dont le PUMP BLG contient la valeur totale du stock', nb: n(stock.valeur_totale_nb), ht: n(stock.valeur_totale_ht), hint: 'La valeur BLG affichée est corrigée de cette anomalie.' },
        { label: 'lignes de PUMP différent', nb: n(stock.pump_nb) },
      ],
    })
  }
  return out
}

const s = themed({
  card: { borderRadius: 14, background: 'rgba(255,255,255,0.035)', border: '1px solid rgba(255,255,255,0.08)', overflow: 'hidden', marginBottom: 16 },
  head: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '12px 16px', borderBottom: '1px solid rgba(255,255,255,0.08)' },
  title: { margin: 0, fontSize: 15, fontWeight: 600, color: '#ffffff', fontFamily: '"Space Grotesk", system-ui, sans-serif' },
  table: { width: '100%', borderCollapse: 'collapse', fontSize: 13 },
  th: { color: 'rgba(245,243,236,0.7)', fontWeight: 600, fontSize: 11, textTransform: 'uppercase', letterSpacing: 0.5, padding: '9px 12px', textAlign: 'left', borderBottom: '1px solid rgba(255,255,255,0.1)', whiteSpace: 'nowrap' },
  thNum: { color: 'rgba(245,243,236,0.7)', fontWeight: 600, fontSize: 11, textTransform: 'uppercase', letterSpacing: 0.5, padding: '9px 12px', textAlign: 'right', borderBottom: '1px solid rgba(255,255,255,0.1)', whiteSpace: 'nowrap' },
  td: { padding: '10px 12px', borderBottom: '1px solid rgba(255,255,255,0.06)', verticalAlign: 'top' },
  tdNum: { padding: '10px 12px', borderBottom: '1px solid rgba(255,255,255,0.06)', textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', verticalAlign: 'top' },
  big: { fontSize: 16, fontWeight: 600, color: '#ffffff' },
  small: { display: 'block', fontSize: 11, color: 'rgba(245,243,236,0.55)', marginTop: 2 },
  muted: { color: 'rgba(245,243,236,0.5)', fontSize: 12 },
  btn: { background: 'rgba(255,255,255,0.08)', color: '#F5F3EC', border: '1px solid rgba(255,255,255,0.16)', borderRadius: 8, padding: '5px 10px', fontSize: 12, cursor: 'pointer' },
  point: { display: 'block', width: '100%', textAlign: 'left', background: 'transparent', border: 'none', padding: '2px 0', fontSize: 12, lineHeight: 1.45, color: '#F5F3EC', fontFamily: 'inherit' },
  link: { color: '#8FC7DA', textDecoration: 'none', fontSize: 12 },
  error: { padding: '10px 16px', color: '#E07A4E', fontSize: 13 },
})

function fmtDateTime(v: string | null | undefined): string {
  if (!v) return '—'
  const d = new Date(v)
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
}

export default function SyntheseDirection({ refreshTick, onData, onSelect }: {
  refreshTick: number
  onData: (d: { portefeuilles: SynthesePortefeuilles | null; stock: SyntheseStock | null }) => void
  onSelect: (c: SyntheseCible) => void
}) {
  const [portefeuilles, setPortefeuilles] = useState<SynthesePortefeuilles | null>(null)
  const [stock, setStock] = useState<SyntheseStock | null>(null)
  const [erreurs, setErreurs] = useState<{ portefeuilles?: string; stock?: string }>({})
  const [replie, setReplie] = useState(false)
  const onDataRef = useRef(onData)
  useEffect(() => { onDataRef.current = onData }, [onData])
  useEffect(() => { onDataRef.current({ portefeuilles, stock }) }, [portefeuilles, stock])

  useEffect(() => {
    let active = true
    supabase.rpc('get_synthese_direction_portefeuilles').then(({ data, error }) => {
      if (!active) return
      setErreurs((e) => ({ ...e, portefeuilles: error?.message }))
      if (!error) setPortefeuilles(data as SynthesePortefeuilles)
    })
    supabase.rpc('get_synthese_direction_stock').then(({ data, error }) => {
      if (!active) return
      setErreurs((e) => ({ ...e, stock: error?.message }))
      if (!error) setStock(data as SyntheseStock)
    })
    return () => { active = false }
  }, [refreshTick])

  const lignes = lignesSynthese(portefeuilles, stock)

  return (
    <section style={s.card} aria-label="Synthèse direction">
      <div style={s.head}>
        <div>
          <h2 style={s.title}>Synthèse direction — SAGE et BLG, toutes agences</h2>
          <span style={s.small}>
            Commandes : SAGE figé au dernier import du 28/12/2026, calcul du {fmtDateTime(portefeuilles?.refreshed_at)} · Stock : photo SAGE du {fmtDateTime(stock?.photo_sage_le)}, synchro BLG du {fmtDateTime(stock?.blg_synchro_le)}
          </span>
        </div>
        <button type="button" style={s.btn} aria-expanded={!replie} onClick={() => setReplie((v) => !v)}>{replie ? 'Afficher' : 'Replier'}</button>
      </div>
      {erreurs.portefeuilles && <div style={s.error}>Synthèse des commandes : {erreurs.portefeuilles}</div>}
      {erreurs.stock && <div style={s.error}>Synthèse du stock : {erreurs.stock}</div>}
      {!replie && (
        <div style={{ overflowX: 'auto' }}>
          <table style={s.table}>
            <thead>
              <tr>
                <th style={s.th}>Rubrique</th>
                <th style={s.thNum}>SAGE</th>
                <th style={s.thNum}>BLG</th>
                <th style={s.thNum}>Écart BLG − SAGE</th>
                <th style={s.th}>Reste à corriger</th>
              </tr>
            </thead>
            <tbody>
              {lignes.map((l) => {
                const ecart = l.blgHt - l.sageHt
                const unite = l.cle === 'stock' ? 'pièces' : 'commandes'
                const dNb = l.blgNb - l.sageNb
                return (
                  <tr key={l.cle}>
                    <td style={{ ...s.td, minWidth: 190 }}>
                      <span style={s.big}>{l.titre}</span>
                      <span style={s.small}>{l.perimetre}</span>
                    </td>
                    <td style={s.tdNum}><span style={s.big}>{nfEur.format(l.sageHt)}</span><span style={s.small}>{nf0.format(l.sageNb)} {unite}</span></td>
                    <td style={s.tdNum}><span style={s.big}>{nfEur.format(l.blgHt)}</span><span style={s.small}>{nf0.format(l.blgNb)} {unite}</span></td>
                    <td style={s.tdNum}>
                      <span style={{ ...s.big, color: tc(Math.abs(ecart) > 1 ? '#E07A4E' : '#7FC79A') }}>{nfEurSigne.format(ecart)}</span>
                      <span style={s.small}>
                        {l.sageHt ? `${(100 * ecart / l.sageHt).toLocaleString('fr-FR', { maximumFractionDigits: 1, signDisplay: 'exceptZero' })} % · ` : ''}
                        {dNb > 0 ? '+' : ''}{nf0.format(dNb)} {unite}
                      </span>
                    </td>
                    <td style={{ ...s.td, minWidth: 340 }}>
                      <div style={{ fontWeight: 600, marginBottom: 2 }}>{l.aCorriger}</div>
                      {l.points.filter((p) => p.nb > 0).map((p) => {
                        const texte = (
                          <>
                            {p.info && <span style={s.muted}>Pour info, </span>}
                            <strong>{nf0.format(p.nb)}</strong> {p.label}
                            {p.ht !== undefined && <span style={s.muted}> · {(p.signe ? nfEurSigne : nfEur).format(p.ht)}</span>}
                          </>
                        )
                        return p.cible ? (
                          <button key={p.label} type="button" title={p.hint ?? 'Ouvrir la liste'} style={{ ...s.point, cursor: 'pointer' }} onClick={() => p.cible && onSelect(p.cible)}>
                            {texte} <span style={s.link}>voir la liste</span>
                          </button>
                        ) : (
                          <div key={p.label} title={p.hint} style={s.point}>{texte}</div>
                        )
                      })}
                      {l.cle === 'stock' && <Link href="/controle-sage-blg/stock-pump-sage-blg" style={s.link}>Ouvrir Stock & PUMP</Link>}
                    </td>
                  </tr>
                )
              })}
              {lignes.length === 0 && !erreurs.portefeuilles && (
                <tr><td style={s.td} colSpan={5}>Chargement de la synthèse…</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
