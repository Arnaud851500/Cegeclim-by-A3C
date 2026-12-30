'use client'

// ============================================================================
// app/controle-sage-blg/portefeuille-blg-sage/LignesAchats.tsx — 30/12/2026
// Lignes d'une CDF comparées article par article : reste à recevoir SAGE ↔ BLG,
// cause de l'écart, constat en clair et détail des lignes de chaque côté
// (lignes archivées dans BLG comprises).
//   lignes en écart : portefeuille_blg_sage_cache.lignes_ecart (servies par la liste)
//   toutes les lignes : get_portefeuille_blg_sage_lignes_achats(p_reference)
// Article non géré en stock (suivi SAGE « Aucun », ex. DIVERS) : reste = quantité non facturée.
// Migration 20261230c_portefeuille_achats_lignes_en_ecart.sql.
// ============================================================================

import React from 'react'
import { themed, tc } from '@/lib/theme'

type DetailSage = { qte: number; pu: number | null; montant: number; date: string | null }
type DetailBlg = DetailSage & { qte_commandee: number; qte_recue: number; qte_facturee: number; archivee: boolean; modifiee_le: string | null }
export type LigneAchat = {
  cdf: string
  reference_article: string | null
  designation: string | null
  sage_nb: number
  sage_qte: number
  sage_montant: number
  blg_nb: number
  blg_qte: number
  blg_qte_recue: number
  blg_qte_facturee: number
  blg_qte_reste: number
  blg_montant: number
  blg_non_livrable: boolean
  /** Suivi de stock SAGE « Aucun » : jamais réceptionné, le reste est la quantité non facturée */
  blg_hors_stock: boolean
  ecart: number
  ecart_quantite: number
  ecart_prix: number
  cause: 'QUANTITE' | 'PRIX' | 'MANQUANT' | 'EN_TROP' | null
  detail_sage: DetailSage[] | null
  detail_blg: DetailBlg[] | null
}

const CAUSES: Record<NonNullable<LigneAchat['cause']>, string> = {
  QUANTITE: 'Quantité', PRIX: 'Prix', MANQUANT: 'Manquant dans BLG', EN_TROP: 'En trop dans BLG',
}

const n = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0)
const nfQ = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 })
const nfEur = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', minimumFractionDigits: 2, maximumFractionDigits: 2 })
const nfPu = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', minimumFractionDigits: 2, maximumFractionDigits: 4 })
const nfSigne = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: 'exceptZero' })
const lignesTxt = (nb: number) => `${nb} ligne${nb > 1 ? 's' : ''}`

function jour(v: string | null | undefined): string {
  if (!v) return ''
  const d = new Date(v)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' })
}
const puMoyen = (montant: number, qte: number) => (n(qte) ? n(montant) / n(qte) : null)

/** Ce qui diffère sur la ligne, en une phrase (écran et export Excel). */
export function constatAchat(l: LigneAchat): string {
  if (!l.cause) return ''
  const out: string[] = []
  const reste = l.blg_non_livrable || l.blg_hors_stock ? 'à facturer' : 'à recevoir'
  const puS = puMoyen(l.sage_montant, l.sage_qte)
  const puB = puMoyen(l.blg_montant, l.blg_qte_reste)
  if (l.cause === 'QUANTITE') {
    const d = n(l.blg_qte_reste) - n(l.sage_qte)
    out.push(`${nfQ.format(Math.abs(d))} de ${d > 0 ? 'plus' : 'moins'} dans BLG : SAGE ${nfQ.format(n(l.sage_qte))} (${lignesTxt(n(l.sage_nb))}), BLG ${nfQ.format(n(l.blg_qte_reste))} ${reste} (${lignesTxt(n(l.blg_nb))})`)
  }
  if (l.cause === 'EN_TROP') {
    out.push(`${nfQ.format(n(l.blg_qte_reste))} encore ${reste} dans BLG, plus rien à recevoir dans SAGE`)
  }
  if (l.cause === 'MANQUANT') {
    out.push(`${nfQ.format(n(l.sage_qte))} à recevoir dans SAGE, ${n(l.blg_nb) > 0 ? `plus rien ${reste} dans BLG` : 'aucune ligne active dans BLG'}`)
  }
  if ((l.cause === 'PRIX' || Math.abs(n(l.ecart_prix)) > 0.05) && puS != null && puB != null && l.cause !== 'EN_TROP' && l.cause !== 'MANQUANT') {
    const arrondi = Math.abs(puS - puB) <= 0.00501
    out.push(`prix unitaire SAGE ${nfPu.format(puS)}, BLG ${nfPu.format(puB)}${arrondi ? ' (arrondi au centime)' : ''}`)
  }
  if (!l.blg_non_livrable && !l.blg_hors_stock && n(l.blg_qte_reste) > 0 && n(l.blg_qte_facturee) > n(l.blg_qte_recue)) {
    out.push(`${nfQ.format(n(l.blg_qte_facturee))} déjà facturé dans BLG mais ${n(l.blg_qte_recue) ? `${nfQ.format(n(l.blg_qte_recue))} reçu` : 'pas réceptionné'}`)
  }
  const archivees = (l.detail_blg ?? []).filter((d) => d.archivee)
  if (archivees.length) {
    const dates = [...new Set(archivees.map((d) => jour(d.modifiee_le)).filter(Boolean))]
    out.push(`${lignesTxt(archivees.length)} archivée${archivees.length > 1 ? 's' : ''} dans BLG${dates.length ? ` (modif. ${dates.join(', ')})` : ''}`)
  }
  const txt = out.join(' ; ')
  return txt.charAt(0).toUpperCase() + txt.slice(1)
}

const s = themed({
  table: { width: '100%', borderCollapse: 'collapse', fontSize: 12 },
  th: { color: 'rgba(245,243,236,0.7)', fontWeight: 600, fontSize: 11, padding: '6px 10px', textAlign: 'left', borderBottom: '1px solid rgba(255,255,255,0.1)', whiteSpace: 'nowrap' },
  thNum: { color: 'rgba(245,243,236,0.7)', fontWeight: 600, fontSize: 11, padding: '6px 10px', textAlign: 'right', borderBottom: '1px solid rgba(255,255,255,0.1)', whiteSpace: 'nowrap' },
  td: { padding: '7px 10px', borderBottom: '1px solid rgba(255,255,255,0.06)', verticalAlign: 'top' },
  tdNum: { padding: '7px 10px', borderBottom: '1px solid rgba(255,255,255,0.06)', textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', verticalAlign: 'top' },
  mono: { fontFamily: '"IBM Plex Mono", ui-monospace, monospace', fontSize: 12 },
  small: { display: 'block', fontSize: 11, color: 'rgba(245,243,236,0.55)', marginTop: 2 },
  muted: { color: 'rgba(245,243,236,0.55)', fontSize: 12 },
  sep: { borderLeft: '2px solid rgba(166,161,129,0.35)' },
})
const VIOLET = '#B89AE8'

export default function LignesAchats({ lignes, toutes = false, chargement = false, erreur }: {
  lignes: LigneAchat[]
  toutes?: boolean
  chargement?: boolean
  erreur?: string | null
}) {
  if (chargement) return <span style={s.muted}>Chargement des lignes…</span>
  if (erreur) return <span style={{ color: tc('#E07A4E'), fontSize: 12 }}>Lignes : {erreur}</span>
  if (!lignes.length) return <span style={s.muted}>Aucune ligne article.</span>
  const enEcart = lignes.filter((l) => l.cause)
  const total = enEcart.reduce((a, l) => a + n(l.ecart), 0)
  return (
    <div>
      <div style={{ ...s.muted, marginBottom: 6 }}>
        {toutes && `${lignes.length} article${lignes.length > 1 ? 's' : ''} · `}
        <span style={{ color: tc(enEcart.length ? VIOLET : '#7FC79A'), fontWeight: 600 }}>
          {enEcart.length ? `${enEcart.length} article${enEcart.length > 1 ? 's' : ''} en écart · ${nfSigne.format(total)}` : 'aucun écart'}
        </span>
      </div>
      <table style={s.table}>
        <thead>
          <tr>
            <th style={s.th}>Article</th>
            <th style={{ ...s.thNum, ...s.sep }}>Reste SAGE</th>
            <th style={s.thNum}>PU SAGE</th>
            <th style={s.thNum}>Montant SAGE</th>
            <th style={{ ...s.thNum, ...s.sep }}>Reste BLG</th>
            <th style={s.thNum}>PU BLG</th>
            <th style={s.thNum}>Montant BLG</th>
            <th style={{ ...s.thNum, ...s.sep }}>Écart BLG − SAGE</th>
            <th style={s.th}>Constat</th>
          </tr>
        </thead>
        <tbody>
          {lignes.map((l, i) => {
            const puS = puMoyen(l.sage_montant, l.sage_qte)
            const puB = puMoyen(l.blg_montant, l.blg_qte_reste)
            const quantite = l.cause && l.cause !== 'PRIX'
            const fort = { color: tc(VIOLET), fontWeight: 700 }
            const detaille = l.cause && ((l.detail_sage?.length ?? 0) > 1 || (l.detail_blg?.length ?? 0) > 1)
            return (
              <tr key={`${l.reference_article ?? ''}-${i}`}>
                <td style={{ ...s.td, maxWidth: 300 }}>
                  <span style={s.mono}>{l.reference_article || '—'}</span>
                  <span style={s.small}>{l.designation ?? ''}</span>
                  {l.blg_hors_stock && <span style={s.small} title="Pas de réception dans BLG : le reste est la quantité non facturée">Non géré en stock</span>}
                </td>
                <td style={{ ...s.tdNum, ...s.sep, ...(quantite ? fort : {}) }}>
                  {nfQ.format(n(l.sage_qte))}
                  <span style={s.small}>{lignesTxt(n(l.sage_nb))}</span>
                </td>
                <td style={{ ...s.tdNum, ...(l.cause === 'PRIX' ? fort : {}) }}>{puS == null ? '—' : nfPu.format(puS)}</td>
                <td style={s.tdNum}>{nfEur.format(n(l.sage_montant))}</td>
                <td style={{ ...s.tdNum, ...s.sep, ...(quantite ? fort : {}) }}>
                  {nfQ.format(n(l.blg_qte_reste))}
                  <span style={s.small}>{lignesTxt(n(l.blg_nb))}</span>
                  <span style={s.small}>cdé {nfQ.format(n(l.blg_qte))} · {l.blg_non_livrable || l.blg_hors_stock ? '' : `reçu ${nfQ.format(n(l.blg_qte_recue))} · `}fact. {nfQ.format(n(l.blg_qte_facturee))}</span>
                </td>
                <td style={{ ...s.tdNum, ...(l.cause === 'PRIX' ? fort : {}) }}>{puB == null ? '—' : nfPu.format(puB)}</td>
                <td style={s.tdNum}>{nfEur.format(n(l.blg_montant))}</td>
                <td style={{ ...s.tdNum, ...s.sep, ...(l.cause ? fort : s.muted) }}>
                  {l.cause ? nfSigne.format(n(l.ecart)) : '='}
                  {l.cause && <span style={s.small}>{CAUSES[l.cause]}</span>}
                </td>
                <td style={{ ...s.td, minWidth: 320, whiteSpace: 'normal' }}>
                  {constatAchat(l)}
                  {detaille && (
                    <>
                      {(l.detail_sage ?? []).map((d, k) => (
                        <span key={`s${k}`} style={s.small}>SAGE : {nfQ.format(n(d.qte))} × {d.pu == null ? '—' : nfPu.format(n(d.pu))}{d.date ? ` · livr. ${jour(d.date)}` : ''}</span>
                      ))}
                      {(l.detail_blg ?? []).map((d, k) => (
                        <span key={`b${k}`} style={{ ...s.small, ...(d.archivee ? { textDecoration: 'line-through' } : {}) }}>
                          BLG : {nfQ.format(n(d.qte))} × {nfPu.format(n(d.pu))}{d.date ? ` · livr. ${jour(d.date)}` : ''} (cdé {nfQ.format(n(d.qte_commandee))}, fact. {nfQ.format(n(d.qte_facturee))}){d.archivee ? ' — ligne archivée' : ''}
                        </span>
                      ))}
                    </>
                  )}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
