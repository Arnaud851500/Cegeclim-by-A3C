'use client'

/**
 * Onglet « Corrections à faire » de l'écran Portefeuille BLG ↔ SAGE (28/12/2026)
 * ---------------------------------------------------------------------------
 * Le classeur Corrections_BLG_avant_bascule.xlsx, tenu à jour dans le compagnon :
 * recalcul toutes les 15 minutes, bouton Recalculer, export Excel identique.
 * Une anomalie corrigée dans BLG passe seule en « Corrigé » après la synchro.
 *
 * Base : migration 20261228b_corrections_blg.sql
 *   get_corrections_blg(), recalculer_corrections_blg(), suivre_correction_blg()
 * Colonnes et export : lib/correctionsBlg.ts
 * Adresse directe : /controle-sage-blg/portefeuille-blg-sage?vue=corrections
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '@/lib/supabaseClient'
import { tc } from '@/lib/theme'
import {
  THEMES, aCorriger, genererClasseurCorrections, libelleSuivi, lienBlg, trier, volume,
  type Colonne, type Correction, type ReponseCorrections, type Theme,
} from '@/lib/correctionsBlg'

const C = {
  texte: tc('#F5F3EC'), texte2: tc('rgba(245,243,236,0.7)'), ligne: tc('rgba(255,255,255,0.12)'), carte: tc('rgba(255,255,255,0.04)'),
  entete: tc('#101A2E'), champ: tc('rgba(11,18,32,0.9)'), actif: tc('rgba(166,161,129,0.28)'), sauge: tc('#A6A181'),
  ok: tc('#7FC79A'), alerte: tc('#E07A4E'), lien: tc('#8FC7DA'), fort: tc('rgba(224,169,97,0.18)'),
}
const PAS = 200

const dateHeure = (v: string | null | undefined) =>
  v ? new Date(v).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—'

function afficher(c: Colonne, l: Correction): string {
  const v = c.valeur(l)
  if (v === null || v === '') return '—'
  switch (c.format) {
    case 'nombre': return Number(v).toLocaleString('fr-FR', { maximumFractionDigits: 2 })
    case 'eur': return Number(v).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' })
    case 'pct': return `${(Number(v) * 100).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} %`
    case 'date': return new Date(`${String(v).slice(0, 10)}T00:00:00`).toLocaleDateString('fr-FR')
    default: return String(v)
  }
}

type Etat = 'ouvertes' | 'corrigees' | 'ecartees'

export default function CorrectionsBlg() {
  const [data, setData] = useState<ReponseCorrections | null>(null)
  const [erreur, setErreur] = useState('')
  const [occupe, setOccupe] = useState<'' | 'chargement' | 'calcul' | 'export'>('chargement')
  const [theme, setTheme] = useState<Theme>('VENTES')
  const [etat, setEtat] = useState<Etat>('ouvertes')
  const [recherche, setRecherche] = useState('')
  const [limite, setLimite] = useState(PAS)

  const charger = useCallback(async () => {
    const { data: r, error } = await supabase.rpc('get_corrections_blg')
    if (error) setErreur(error.message)
    else { setErreur(''); setData(r as ReponseCorrections) }
    setOccupe('')
  }, [])
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void charger() }, [charger])

  const recalculer = async () => {
    setOccupe('calcul')
    const { data: r, error } = await supabase.rpc('recalculer_corrections_blg')
    if (error) { setErreur(error.message); setOccupe(''); return }
    await charger()
    if ((r as { statut?: string } | null)?.statut === 'deja_en_cours') setErreur('Un calcul est déjà en cours : réessayez dans quelques secondes.')
  }

  const exporter = async () => {
    if (!data) return
    setOccupe('export')
    try {
      const buf = await genererClasseurCorrections(data)
      const url = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }))
      const a = document.createElement('a')
      a.href = url
      a.download = 'Corrections_BLG_avant_bascule.xlsx'
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 10000)
    } catch (e) {
      setErreur(e instanceof Error ? e.message : 'Export impossible')
    }
    setOccupe('')
  }

  const suivre = async (l: Correction, valeur: string) => {
    const { error } = await supabase.rpc('suivre_correction_blg', { p_theme: l.theme, p_cles: [l.cle], p_suivi: valeur })
    if (error) { setErreur(error.message); return }
    setData((p) => p && ({ ...p, lignes: p.lignes.map((x) => (x.theme === l.theme && x.cle === l.cle ? { ...x, suivi: (valeur || null) as Correction['suivi'] } : x)) }))
  }

  const def = THEMES.find((t) => t.code === theme)!
  const duTheme = useMemo(() => (data?.lignes || []).filter((l) => l.theme === theme), [data, theme])
  const visibles = useMemo(() => {
    const q = recherche.trim().toLowerCase()
    const l = duTheme.filter((x) => (etat === 'ouvertes' ? aCorriger(x) : etat === 'corrigees' ? !!x.corrige_le : !x.corrige_le && x.suivi === 'non_concerne'))
      .filter((x) => !q || [x.piece, x.tiers, x.article, x.designation, x.detail?.commande, x.detail?.reference].some((v) => String(v ?? '').toLowerCase().includes(q)))
    return trier(l)
  }, [duTheme, etat, recherche])

  const bouton = (actif: boolean): React.CSSProperties => ({
    padding: '7px 13px', borderRadius: 8, border: `1px solid ${actif ? C.sauge : C.ligne}`, background: actif ? C.actif : C.carte,
    color: C.texte, fontWeight: actif ? 600 : 400, fontSize: 14, cursor: 'pointer', whiteSpace: 'nowrap',
  })

  return (
    <div style={{ color: C.texte }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', marginBottom: 14 }}>
        <div style={{ flex: '1 1 340px' }}>
          <h2 style={{ fontSize: 18, fontWeight: 600, margin: 0 }}>Corrections à faire dans BLG avant le 4 janvier</h2>
          <div style={{ fontSize: 14, color: C.texte2 }}>
            Calculé le {dateHeure(data?.etat?.calcule_le)} · BLG lu le {dateHeure(data?.synchro_blg)} · hors commandes DIVBET
          </div>
        </div>
        <button type="button" style={bouton(false)} disabled={!!occupe} onClick={recalculer}>{occupe === 'calcul' ? 'Calcul en cours…' : 'Recalculer'}</button>
        <button type="button" style={bouton(true)} disabled={!!occupe || !data} onClick={exporter}>{occupe === 'export' ? 'Export en cours…' : 'Exporter en Excel'}</button>
      </div>

      {erreur && <div role="alert" style={{ border: `1px solid ${C.alerte}`, color: C.alerte, borderRadius: 8, padding: '10px 14px', marginBottom: 12 }}>{erreur}</div>}
      {data?.etat?.arrete && <div style={{ background: C.fort, borderRadius: 8, padding: '10px 14px', marginBottom: 12 }}>Les commandes sont passées en source BLG : la comparaison avec Sage est arrêtée, la liste reste celle du dernier calcul.</div>}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 10, marginBottom: 16 }}>
        {THEMES.map((t) => {
          const l = (data?.lignes || []).filter((x) => x.theme === t.code)
          const o = l.filter(aCorriger)
          const f = l.filter((x) => x.corrige_le).length
          const actif = t.code === theme
          return (
            <button key={t.code} type="button" aria-pressed={actif} onClick={() => { setTheme(t.code); setLimite(PAS) }}
              style={{ display: 'flex', flexDirection: 'column', justifyContent: 'flex-start', gap: 2, textAlign: 'left', padding: '11px 13px', borderRadius: 10, cursor: 'pointer', background: actif ? C.actif : C.carte, color: C.texte, border: `2px solid ${actif ? C.sauge : C.ligne}` }}>
              <div style={{ fontWeight: 600, fontSize: 14 }}>{t.onglet}</div>
              <div style={{ fontSize: 24, fontWeight: 700, color: o.length ? C.alerte : C.ok }}>{data ? o.length.toLocaleString('fr-FR') : '…'}</div>
              <div style={{ fontSize: 13, color: C.texte2 }}>{data ? (o.length ? volume(t.code, o) : 'Rien à corriger') : ''}</div>
              {f > 0 && <div style={{ fontSize: 13, color: C.ok }}>{f.toLocaleString('fr-FR')} déjà corrigée{f > 1 ? 's' : ''}</div>}
            </button>
          )
        })}
      </div>

      <p style={{ fontSize: 15, margin: '0 0 12px', maxWidth: 1000 }}>{def.explication}</p>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginBottom: 10 }}>
        {([['ouvertes', 'À corriger'], ['corrigees', 'Corrigées'], ['ecartees', 'Non concernées']] as [Etat, string][]).map(([k, lib]) => (
          <button key={k} type="button" aria-pressed={etat === k} style={bouton(etat === k)} onClick={() => { setEtat(k); setLimite(PAS) }}>{lib}</button>
        ))}
        <input value={recherche} onChange={(e) => { setRecherche(e.target.value); setLimite(PAS) }} placeholder="Commande, client, fournisseur, article…" aria-label="Rechercher"
          style={{ flex: '0 1 320px', padding: '8px 12px', borderRadius: 8, border: `1px solid ${C.ligne}`, background: C.champ, color: C.texte, fontSize: 14 }} />
        <span style={{ fontSize: 14, color: C.texte2 }}>{visibles.length.toLocaleString('fr-FR')} ligne{visibles.length > 1 ? 's' : ''}</span>
      </div>

      <div style={{ overflow: 'auto', maxHeight: '70vh', background: C.carte, border: `1px solid ${C.ligne}`, borderRadius: 10 }}>
        <table style={{ borderCollapse: 'collapse', width: '100%', fontSize: 14, color: C.texte }}>
          <thead>
            <tr>
              {def.colonnes.map((c) => (
                <th key={c.titre} style={{ position: 'sticky', top: 0, background: C.entete, color: C.texte, padding: '8px 10px', fontWeight: 600, verticalAlign: 'bottom', textAlign: ['nombre', 'eur', 'pct'].includes(c.format || '') ? 'right' : 'left' }}>{c.titre}</th>
              ))}
              <th style={{ position: 'sticky', top: 0, background: C.entete, color: C.texte, padding: '8px 10px', textAlign: 'left', fontWeight: 600, verticalAlign: 'bottom' }}>Suivi</th>
            </tr>
          </thead>
          <tbody>
            {visibles.slice(0, limite).map((l) => {
              const url = lienBlg(l)
              return (
                <tr key={l.cle} style={{ borderTop: `1px solid ${C.ligne}` }}>
                  {def.colonnes.map((c, i) => (
                    <td key={c.titre} style={{ padding: '7px 10px', minWidth: c.titre === 'À faire' ? 220 : undefined, verticalAlign: 'top', whiteSpace: c.largeur < 24 ? 'nowrap' : 'normal', fontWeight: c.fort ? 700 : 400, background: c.fort ? C.fort : undefined, fontVariantNumeric: 'tabular-nums', textAlign: ['nombre', 'eur', 'pct'].includes(c.format || '') ? 'right' : 'left' }}>
                      {i === 0 && url ? <a href={url} target="_blank" rel="noreferrer" style={{ color: C.lien, textDecoration: 'underline' }}>{l.piece}</a> : afficher(c, l)}
                    </td>
                  ))}
                  <td style={{ padding: '5px 10px', whiteSpace: 'nowrap' }}>
                    {l.corrige_le ? <span style={{ color: C.ok }}>{libelleSuivi(l)} le {dateHeure(l.corrige_le)}</span> : (
                      <select value={l.suivi || ''} aria-label={`Suivi ${l.piece}`} onChange={(e) => void suivre(l, e.target.value)}
                        style={{ padding: '4px 6px', borderRadius: 6, border: `1px solid ${C.ligne}`, background: C.champ, color: C.texte, fontSize: 14 }}>
                        <option value="">À corriger</option>
                        <option value="en_cours">En cours</option>
                        <option value="non_concerne">Non concerné</option>
                      </select>
                    )}
                  </td>
                </tr>
              )
            })}
            {!visibles.length && (
              <tr><td colSpan={def.colonnes.length + 1} style={{ padding: 22, textAlign: 'center', color: C.texte2 }}>{occupe === 'chargement' ? 'Chargement…' : 'Aucune ligne.'}</td></tr>
            )}
          </tbody>
        </table>
      </div>
      {visibles.length > limite && (
        <button type="button" style={{ ...bouton(false), marginTop: 10 }} onClick={() => setLimite((n) => n + PAS)}>
          Afficher {Math.min(PAS, visibles.length - limite)} lignes de plus
        </button>
      )}
    </div>
  )
}
