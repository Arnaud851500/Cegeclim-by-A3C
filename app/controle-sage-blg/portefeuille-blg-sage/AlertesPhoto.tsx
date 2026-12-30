'use client'

/**
 * Onglet « Alertes de valeur » de l'écran Portefeuille BLG ↔ SAGE (30/12/2026)
 * ---------------------------------------------------------------------------
 * La situation Sage est figée dans une « photo ». Une alerte s'ouvre quand le prix, la
 * remise ou la quantité d'une ligne BLG n'est plus celle de Sage, et se ferme seule quand
 * la valeur est rétablie. « Normal » = changement voulu (se rouvre si la valeur rebouge).
 *
 * Base : migration 20261230d_photo_sage_alertes_blg.sql (calcul toutes les 2 minutes)
 * Adresse directe : /controle-sage-blg/portefeuille-blg-sage?vue=alertes
 */

import { Fragment, useCallback, useEffect, useMemo, useState } from 'react'
import ExcelJS from 'exceljs'
import { supabase } from '@/lib/supabaseClient'
import { tc } from '@/lib/theme'
import { lienBlg, type Correction } from '@/lib/correctionsBlg'

type Objet = 'VENTE' | 'ACHAT' | 'ARTICLE'
type Nature = 'REMISE_PERDUE' | 'REMISE' | 'PRIX' | 'QUANTITE' | 'SUPPRIMEE' | 'PRIX_VENTE' | 'PRIX_ACHAT' | 'PUMP'
type Alerte = {
  objet: Objet; cle: string; controle: string; nature: Nature
  piece: string | null; document_id: string | null; tiers: string | null; article: string | null; designation: string | null
  qte: number | null; facture: number | null
  valeur_sage: number | null; valeur_photo: number | null; valeur_blg: number | null
  remise_sage: number | null; remise_photo: number | null; remise_blg: number | null
  impact: number | null; avant_photo: boolean; entete_modifie: string | null
  modifie_le: string | null; modifie_par: string | null; premiere_vue: string; resolu_le: string | null
  suivi: 'en_cours' | 'normal' | null; suivi_par: string | null
}
type Reponse = {
  photo: { prise_le: string; libelle: string | null; import_sage_le: string | null; nb_ventes: number; nb_achats: number; nb_articles: number } | null
  calcule_le: string | null; synchro_blg: string | null; lignes: Alerte[]
}
type Etat = 'ouvertes' | 'normales' | 'resolues'

const C = {
  texte: tc('#F5F3EC'), texte2: tc('rgba(245,243,236,0.7)'), ligne: tc('rgba(255,255,255,0.12)'), carte: tc('rgba(255,255,255,0.04)'),
  entete: tc('#101A2E'), champ: tc('rgba(11,18,32,0.9)'), actif: tc('rgba(166,161,129,0.28)'), sauge: tc('#A6A181'),
  ok: tc('#7FC79A'), alerte: tc('#E07A4E'), lien: tc('#8FC7DA'),
}
const OBJETS: Record<Objet, string> = { VENTE: 'Commandes clients', ACHAT: 'Commandes fournisseurs', ARTICLE: 'Articles' }
const NATURES: Record<Nature, string> = {
  REMISE_PERDUE: 'Remise perdue', REMISE: 'Remise changée', PRIX: 'Prix changé', QUANTITE: 'Quantité changée', SUPPRIMEE: 'Ligne supprimée',
  PRIX_VENTE: 'Prix de vente', PRIX_ACHAT: 'Prix d’achat', PUMP: 'PUMP',
}
const PAS = 100

const num = (v: number | null | undefined) => Number(v ?? 0)
const dateHeure = (v: string | null | undefined) =>
  v ? new Date(v).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—'
const eur = (v: number | null) => (v == null ? '—' : Number(v).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' }))
const eurSigne = (v: number | null) => (v == null ? '—' : Number(v).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR', signDisplay: 'exceptZero' }))
const pct = (v: number | null) => (v == null ? null : `${(Number(v) * 100).toLocaleString('fr-FR', { maximumFractionDigits: 2 })} %`)
const nb = (v: number | null) => (v == null ? '—' : Number(v).toLocaleString('fr-FR', { maximumFractionDigits: 2 }))
const valeur = (a: Alerte, v: number | null) => (a.controle === 'QUANTITE' ? nb(v) : eur(v))
const somme = (l: Alerte[]) => l.reduce((t, a) => t + num(a.impact), 0)
const etatDe = (a: Alerte): Etat => (a.resolu_le ? 'resolues' : a.suivi === 'normal' ? 'normales' : 'ouvertes')
const lien = (a: Alerte) => (a.objet === 'ARTICLE' ? null : lienBlg({ theme: a.objet === 'ACHAT' ? 'ACHATS' : 'VENTES', document_id: a.document_id } as Correction))

export default function AlertesPhoto() {
  const [data, setData] = useState<Reponse | null>(null)
  const [erreur, setErreur] = useState('')
  const [occupe, setOccupe] = useState<'' | 'chargement' | 'calcul' | 'photo' | 'export'>('chargement')
  const [objet, setObjet] = useState<Objet>('VENTE')
  const [etat, setEtat] = useState<Etat>('ouvertes')
  const [nature, setNature] = useState<Nature | ''>('')
  const [recherche, setRecherche] = useState('')
  const [ouvertes, setOuvertes] = useState<Set<string>>(new Set())
  const [limite, setLimite] = useState(PAS)

  const charger = useCallback(async () => {
    const { data: r, error } = await supabase.rpc('get_alertes_photo_sage')
    if (error) setErreur(error.message)
    else { setErreur(''); setData(r as Reponse) }
    setOccupe('')
  }, [])
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void charger()
    const t = window.setInterval(() => void charger(), 120000)
    return () => window.clearInterval(t)
  }, [charger])

  const recalculer = async () => {
    setOccupe('calcul')
    const { error } = await supabase.rpc('recalculer_alertes_photo')
    if (error) { setErreur(error.message); setOccupe(''); return }
    await charger()
  }

  const nouvellePhoto = async () => {
    if (!window.confirm('Enregistrer une nouvelle photo ? Les valeurs BLG actuelles deviennent la référence là où Sage n’a pas la ligne exacte, et les alertes résolues sont effacées.')) return
    setOccupe('photo')
    const { error } = await supabase.rpc('prendre_photo_sage', { p_libelle: null })
    if (error) { setErreur(error.message); setOccupe(''); return }
    await charger()
  }

  const suivre = async (l: Alerte[], suivi: string) => {
    for (const controle of new Set(l.map((a) => a.controle))) {
      const cles = l.filter((a) => a.controle === controle).map((a) => a.cle)
      const { error } = await supabase.rpc('suivre_alertes_photo', { p_objet: l[0].objet, p_controle: controle, p_cles: cles, p_suivi: suivi })
      if (error) { setErreur(error.message); return }
    }
    await charger()
  }

  const duObjet = useMemo(() => (data?.lignes ?? []).filter((a) => a.objet === objet && etatDe(a) === etat), [data, objet, etat])
  const visibles = useMemo(() => {
    const q = recherche.trim().toLowerCase()
    return duObjet.filter((a) => (!nature || a.nature === nature)
      && (!q || [a.piece, a.tiers, a.article, a.designation, a.modifie_par].some((v) => String(v ?? '').toLowerCase().includes(q))))
  }, [duObjet, nature, recherche])
  const groupes = useMemo(() => {
    const m = new Map<string, Alerte[]>()
    for (const a of visibles) {
      const k = a.piece ?? a.article ?? a.cle
      m.set(k, [...(m.get(k) ?? []), a])
    }
    return Array.from(m, ([k, l]) => ({ k, l, impact: somme(l), le: l.reduce((x, a) => (a.modifie_le && a.modifie_le > x ? a.modifie_le : x), '') }))
      .sort((a, b) => Math.abs(b.impact) - Math.abs(a.impact))
  }, [visibles])

  const exporter = async () => {
    setOccupe('export')
    try {
      const wb = new ExcelJS.Workbook()
      const ws = wb.addWorksheet(OBJETS[objet], { views: [{ state: 'frozen', ySplit: 1 }] })
      ws.columns = [
        ['Pièce', 13], ['Client / fournisseur', 32], ['Article', 22], ['Désignation', 44], ['Alerte', 18], ['Quantité BLG', 11], ['Déjà facturé', 11],
        ['Valeur Sage', 13], ['Valeur BLG à la photo', 13], ['Valeur BLG actuelle', 13], ['Remise Sage', 10], ['Remise BLG', 10], ['Effet HT', 13],
        ['En-tête modifié', 24], ['Modifié le', 16], ['Modifié par', 22], ['Lien BLG', 14],
      ].map(([header, width]) => ({ header: String(header), width: Number(width) }))
      for (const g of groupes) for (const a of g.l) {
        const url = lien(a)
        const r = ws.addRow([a.piece, a.tiers, a.article, a.designation, NATURES[a.nature], a.qte, a.facture, a.valeur_sage, a.valeur_photo, a.valeur_blg,
          a.remise_sage, a.remise_blg, a.impact, a.entete_modifie, a.modifie_le ? dateHeure(a.modifie_le) : '', a.modifie_par, url ? { text: 'Ouvrir', hyperlink: url } : ''])
        if (a.controle !== 'QUANTITE') [8, 9, 10].forEach((i) => { r.getCell(i).numFmt = '#,##0.00 €' })
        ;[11, 12].forEach((i) => { r.getCell(i).numFmt = '0.00%' })
        r.getCell(13).numFmt = '#,##0.00 €'
      }
      ws.getRow(1).font = { bold: true }
      ws.getRow(1).alignment = { wrapText: true, vertical: 'top' }
      ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: 17 } }
      const url = URL.createObjectURL(new Blob([await wb.xlsx.writeBuffer()], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }))
      const a = document.createElement('a')
      a.href = url
      a.download = 'Alertes_valeur_BLG.xlsx'
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 10000)
    } catch (e) {
      setErreur(e instanceof Error ? e.message : 'Export impossible')
    }
    setOccupe('')
  }

  const bouton = (actif: boolean): React.CSSProperties => ({
    padding: '7px 13px', borderRadius: 8, border: `1px solid ${actif ? C.sauge : C.ligne}`, background: actif ? C.actif : C.carte,
    color: C.texte, fontWeight: actif ? 600 : 400, fontSize: 14, cursor: 'pointer', whiteSpace: 'nowrap',
  })
  const th: React.CSSProperties = { position: 'sticky', top: 0, background: C.entete, color: C.texte, padding: '8px 10px', fontWeight: 600, textAlign: 'left', verticalAlign: 'bottom' }
  const td: React.CSSProperties = { padding: '7px 10px', verticalAlign: 'top' }
  const droite: React.CSSProperties = { textAlign: 'right', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }
  const petit: React.CSSProperties = { display: 'block', fontSize: 13, color: C.texte2 }

  const suiviGroupe = (l: Alerte[]) => (l.every((a) => a.suivi === l[0].suivi) ? l[0].suivi ?? '' : '')

  return (
    <div style={{ color: C.texte }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', marginBottom: 14 }}>
        <div style={{ flex: '1 1 340px' }}>
          <h2 style={{ fontSize: 18, fontWeight: 600, margin: 0 }}>Valeurs qui s’écartent de Sage dans BLG</h2>
          <div style={{ fontSize: 14, color: C.texte2 }}>
            {data?.photo
              ? <>Photo du {dateHeure(data.photo.prise_le)}, sur l’import Sage du {dateHeure(data.photo.import_sage_le)} : {nb(data.photo.nb_ventes)} commandes clients, {nb(data.photo.nb_achats)} commandes fournisseurs, {nb(data.photo.nb_articles)} articles</>
              : data ? 'Aucune photo enregistrée' : 'Chargement…'}
            <br />Contrôlé le {dateHeure(data?.calcule_le)} · BLG lu le {dateHeure(data?.synchro_blg)}
          </div>
        </div>
        <button type="button" style={bouton(false)} disabled={!!occupe} onClick={() => void nouvellePhoto()}>{occupe === 'photo' ? 'Enregistrement…' : 'Enregistrer une nouvelle photo'}</button>
        <button type="button" style={bouton(false)} disabled={!!occupe} onClick={() => void recalculer()}>{occupe === 'calcul' ? 'Contrôle en cours…' : 'Contrôler maintenant'}</button>
        <button type="button" style={bouton(true)} disabled={!!occupe || !groupes.length} onClick={() => void exporter()}>{occupe === 'export' ? 'Export en cours…' : 'Exporter en Excel'}</button>
      </div>

      {erreur && <div role="alert" style={{ border: `1px solid ${C.alerte}`, color: C.alerte, borderRadius: 8, padding: '10px 14px', marginBottom: 12 }}>{erreur}</div>}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10, marginBottom: 16 }}>
        {(Object.keys(OBJETS) as Objet[]).map((o) => {
          const l = (data?.lignes ?? []).filter((a) => a.objet === o && etatDe(a) === 'ouvertes')
          const n = new Set(l.map((a) => a.piece ?? a.cle)).size
          const actif = o === objet
          return (
            <button key={o} type="button" aria-pressed={actif} onClick={() => { setObjet(o); setNature(''); setLimite(PAS) }}
              style={{ textAlign: 'left', padding: '11px 13px', borderRadius: 10, cursor: 'pointer', background: actif ? C.actif : C.carte, color: C.texte, border: `2px solid ${actif ? C.sauge : C.ligne}` }}>
              <div style={{ fontWeight: 600, fontSize: 14 }}>{OBJETS[o]}</div>
              <div style={{ fontSize: 24, fontWeight: 700, color: n ? C.alerte : C.ok }}>{data ? nb(n) : '…'}</div>
              <div style={{ fontSize: 13, color: C.texte2 }}>
                {!data ? '' : !n ? 'Rien à signaler' : o === 'ARTICLE' ? `${nb(l.length)} valeurs changées` : `${nb(l.length)} lignes · prix ${eurSigne(somme(l.filter((a) => a.controle === 'PRIX')))}`}
              </div>
            </button>
          )
        })}
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginBottom: 10 }}>
        {([['ouvertes', 'À traiter'], ['normales', 'Changements voulus'], ['resolues', 'Rétablies']] as [Etat, string][]).map(([k, lib]) => (
          <button key={k} type="button" aria-pressed={etat === k} style={bouton(etat === k)} onClick={() => { setEtat(k); setNature(''); setLimite(PAS) }}>{lib}</button>
        ))}
        <select value={nature} aria-label="Type d’alerte" onChange={(e) => { setNature(e.target.value as Nature | ''); setLimite(PAS) }}
          style={{ padding: '8px 10px', borderRadius: 8, border: `1px solid ${C.ligne}`, background: C.champ, color: C.texte, fontSize: 14 }}>
          <option value="">Toutes les alertes</option>
          {Array.from(new Set(duObjet.map((a) => a.nature))).map((n) => <option key={n} value={n}>{NATURES[n]}</option>)}
        </select>
        <input value={recherche} onChange={(e) => { setRecherche(e.target.value); setLimite(PAS) }} placeholder="Commande, client, article, utilisateur…" aria-label="Rechercher"
          style={{ flex: '0 1 320px', padding: '8px 12px', borderRadius: 8, border: `1px solid ${C.ligne}`, background: C.champ, color: C.texte, fontSize: 14 }} />
        <span style={{ fontSize: 14, color: C.texte2 }}>{nb(groupes.length)} {objet === 'ARTICLE' ? 'article(s)' : 'commande(s)'}</span>
      </div>

      <div style={{ overflow: 'auto', maxHeight: '70vh', background: C.carte, border: `1px solid ${C.ligne}`, borderRadius: 10 }}>
        <table style={{ borderCollapse: 'collapse', width: '100%', fontSize: 14, color: C.texte }}>
          <thead>
            <tr>
              <th style={th}>{objet === 'ARTICLE' ? 'Article' : 'Commande'}</th>
              <th style={th}>Alerte</th>
              <th style={{ ...th, textAlign: 'right' }}>Effet HT</th>
              <th style={th}>Dernière modification</th>
              <th style={th}>Suivi</th>
            </tr>
          </thead>
          <tbody>
            {groupes.slice(0, limite).map((g) => {
              const a0 = g.l[0]
              const url = lien(a0)
              const deplie = ouvertes.has(g.k)
              const natures = Array.from(new Set(g.l.map((a) => a.nature)))
              return (
                <Fragment key={g.k}>
                  <tr style={{ borderTop: `1px solid ${C.ligne}` }}>
                    <td style={td}>
                      <button type="button" aria-expanded={deplie} onClick={() => setOuvertes((p) => { const n = new Set(p); if (!n.delete(g.k)) n.add(g.k); return n })}
                        style={{ background: 'none', border: 'none', color: C.texte, cursor: 'pointer', padding: '0 6px 0 0', fontSize: 14 }}>{deplie ? '▾' : '▸'}</button>
                      {url ? <a href={url} target="_blank" rel="noreferrer" style={{ color: C.lien, textDecoration: 'underline' }}>{a0.piece}</a> : <strong>{g.k}</strong>}
                      <span style={petit}>{a0.tiers ?? a0.designation}</span>
                    </td>
                    <td style={td}>
                      {natures.map((n) => (
                        <div key={n} style={{ color: n === 'REMISE_PERDUE' ? C.alerte : C.texte, fontWeight: n === 'REMISE_PERDUE' ? 700 : 400 }}>
                          {NATURES[n]} · {nb(g.l.filter((a) => a.nature === n).length)} ligne(s)
                        </div>
                      ))}
                      {a0.entete_modifie && <span style={petit}>En-tête modifié depuis la photo : {a0.entete_modifie}</span>}
                      {g.l.every((a) => a.avant_photo) && <span style={petit}>Déjà là au moment de la photo</span>}
                    </td>
                    <td style={{ ...td, ...droite, fontWeight: 700 }}>{objet === 'ARTICLE' && !g.l.some((a) => a.impact != null) ? '—' : eurSigne(g.impact)}</td>
                    <td style={td}>{dateHeure(g.le)}<span style={petit}>{Array.from(new Set(g.l.map((a) => a.modifie_par).filter(Boolean))).join(', ')}</span></td>
                    <td style={{ ...td, whiteSpace: 'nowrap' }}>
                      {a0.resolu_le ? <span style={{ color: C.ok }}>Rétablie le {dateHeure(a0.resolu_le)}</span> : (
                        <select value={suiviGroupe(g.l)} aria-label={`Suivi ${g.k}`} onChange={(e) => void suivre(g.l, e.target.value)}
                          style={{ padding: '4px 6px', borderRadius: 6, border: `1px solid ${C.ligne}`, background: C.champ, color: C.texte, fontSize: 14 }}>
                          <option value="">À traiter</option>
                          <option value="en_cours">En cours</option>
                          <option value="normal">Changement voulu</option>
                        </select>
                      )}
                    </td>
                  </tr>
                  {deplie && (
                    <tr>
                      <td colSpan={5} style={{ padding: '0 10px 12px 30px' }}>
                        <table style={{ borderCollapse: 'collapse', width: '100%', fontSize: 13 }}>
                          <thead>
                            <tr style={{ color: C.texte2, textAlign: 'left' }}>
                              {['Article', 'Alerte'].map((h) => <th key={h} style={{ padding: '4px 8px' }}>{h}</th>)}
                              {['Quantité', 'Déjà facturé', 'Sage', 'BLG à la photo', 'BLG maintenant', 'Effet HT'].map((h) => <th key={h} style={{ padding: '4px 8px', textAlign: 'right' }}>{h}</th>)}
                            </tr>
                          </thead>
                          <tbody>
                            {g.l.map((a) => (
                              <tr key={`${a.cle}-${a.controle}`} style={{ borderTop: `1px solid ${C.ligne}` }}>
                                <td style={{ padding: '4px 8px' }}>{a.article}<span style={petit}>{a.designation}</span></td>
                                <td style={{ padding: '4px 8px' }}>{NATURES[a.nature]}</td>
                                <td style={{ padding: '4px 8px', ...droite }}>{nb(a.qte)}</td>
                                <td style={{ padding: '4px 8px', ...droite }}>{nb(a.facture)}</td>
                                {([[a.valeur_sage, a.remise_sage], [a.valeur_photo, a.remise_photo], [a.valeur_blg, a.remise_blg]] as [number | null, number | null][]).map(([v, r], i) => (
                                  <td key={i} style={{ padding: '4px 8px', ...droite, color: i === 2 ? C.alerte : undefined }}>
                                    {i === 2 && a.nature === 'SUPPRIMEE' ? 'supprimée' : valeur(a, v)}
                                    {a.controle === 'PRIX' && pct(r) && <span style={petit}>remise {pct(r)}</span>}
                                  </td>
                                ))}
                                <td style={{ padding: '4px 8px', ...droite }}>{eurSigne(a.impact)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </td>
                    </tr>
                  )}
                </Fragment>
              )
            })}
            {!groupes.length && <tr><td colSpan={5} style={{ padding: 22, textAlign: 'center', color: C.texte2 }}>{occupe === 'chargement' ? 'Chargement…' : 'Aucune alerte.'}</td></tr>}
          </tbody>
        </table>
      </div>
      {groupes.length > limite && <button type="button" style={{ ...bouton(false), marginTop: 10 }} onClick={() => setLimite((n) => n + PAS)}>Afficher plus</button>}
    </div>
  )
}
