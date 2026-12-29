'use client'

/**
 * Onglet « DEEE par commande » de l'écran Portefeuille BLG ↔ SAGE (29/12/2026)
 * Pour une commande BLG : DEEE totale, déjà facturée, restante, par article et par facture.
 * BLG ne rattache pas la ligne DEEE des factures aux commandes : la part de la commande est recalculée
 * (quantité facturée × éco-contribution de l'article).
 * Base : get_deee_commande(), migration 20261229g. Adresse directe : ?vue=deee&cdc=CDC175329
 */

import { useCallback, useEffect, useState } from 'react'
import { supabase } from '@/lib/supabaseClient'
import { tc } from '@/lib/theme'

type Article = { ref: string | null; eco: number; q: number; liv: number; fac: number }
type Facture = { reference: string | null; le: string; pieces: number; deee: number }
type Deee = {
  commande: string; client: string | null; etablissement: string | null; statut: string; archivee: boolean; lien: string | null
  ligne_blg: number | null; nb_lignes: number; articles: Article[]; factures: Facture[]; reste_sage: number | null; synchro: string | null
}

const C = {
  texte: tc('#F5F3EC'), texte2: tc('rgba(245,243,236,0.7)'), ligne: tc('rgba(255,255,255,0.12)'), carte: tc('rgba(255,255,255,0.04)'),
  champ: tc('rgba(11,18,32,0.9)'), actif: tc('rgba(166,161,129,0.28)'), ok: tc('#7FC79A'), alerte: tc('#E07A4E'), lien: tc('#8FC7DA'),
}
const eur = (v: number) => v.toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' })
const nb = (v: number) => v.toLocaleString('fr-FR', { maximumFractionDigits: 2 })
const td = { padding: '8px 10px', borderTop: `1px solid ${C.ligne}` } as const
const tdn = { ...td, textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' } as const
const cadre = { background: C.carte, border: `1px solid ${C.ligne}`, borderRadius: 10, overflowX: 'auto' } as const

function Tableau({ titre, colonnes, children }: { titre: string; colonnes: string[]; children: React.ReactNode }) {
  return (
    <div style={cadre}>
      <h3 style={{ fontSize: 15, fontWeight: 600, margin: 0, padding: '10px 12px' }}>{titre}</h3>
      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}>
        <thead><tr>{colonnes.map((c, i) => <th key={c} style={{ ...(i ? tdn : td), fontSize: 12, color: C.texte2, textAlign: i ? 'right' : 'left' }}>{c}</th>)}</tr></thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  )
}

export default function DeeeCommande({ initiale, onChercher }: { initiale: string; onChercher: (ref: string) => void }) {
  const [saisie, setSaisie] = useState(initiale)
  const [data, setData] = useState<Deee | null>(null)
  const [message, setMessage] = useState('')
  const [occupe, setOccupe] = useState(false)

  const chercher = useCallback(async (brut: string) => {
    const propre = brut.trim().toUpperCase()
    const ref = /^\d+$/.test(propre) ? `CDC${propre}` : propre
    if (!ref) return
    setSaisie(ref); setOccupe(true); setMessage(''); onChercher(ref)
    const { data: r, error } = await supabase.rpc('get_deee_commande', { p_reference: ref })
    setOccupe(false)
    setData((r as Deee | null) ?? null)
    if (error) setMessage(error.message)
    else if (!r) setMessage(`${ref} est introuvable dans BLG.`)
  }, [onChercher])

  useEffect(() => {
    // une seule fois, à l'ouverture par un lien ?cdc=
    if (initiale) void chercher(initiale)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const total = data?.articles.reduce((s, a) => s + a.q * a.eco, 0) ?? 0
  const facture = data?.articles.reduce((s, a) => s + a.fac * a.eco, 0) ?? 0
  const reste = Math.round((total - facture) * 100) / 100
  const ligne = data?.ligne_blg ?? null
  const ecart = ligne === null ? null : Math.round((ligne - reste) * 100) / 100
  const conseil = !data ? '' : data.nb_lignes > 1 ? `La commande porte ${data.nb_lignes} lignes DEEE : n’en garder qu’une, à ${eur(reste)}.`
    : ligne === null ? (reste > 0 ? `Aucune ligne DEEE dans BLG : ${eur(reste)} ne seraient pas facturés.` : 'Aucune DEEE à facturer.')
    : ecart && Math.abs(ecart) > 0.015 ? `La ligne DEEE de BLG est à ${eur(ligne)} : la mettre à ${eur(reste)}, sinon ${eur(Math.abs(ecart))} ${ecart > 0 ? 'seraient facturés en trop' : 'manqueraient'}.`
    : 'La ligne DEEE de BLG correspond au reste à facturer.'
  const correct = !!data && data.nb_lignes < 2 && (ligne === null ? reste <= 0 : Math.abs(ecart || 0) <= 0.015)
  const ecartSage = data?.reste_sage != null && Math.abs(data.reste_sage - reste) > 1

  return (
    <div style={{ color: C.texte }}>
      <h2 style={{ fontSize: 18, fontWeight: 600, margin: '0 0 4px' }}>DEEE d’une commande : facturée et restante</h2>
      <p style={{ fontSize: 14, color: C.texte2, margin: '0 0 14px', maxWidth: 1000 }}>
        Une facture regroupe souvent plusieurs commandes avec une seule ligne DEEE. La part de chaque commande est recalculée : quantité facturée × éco-contribution de l’article. Montants HT.
      </p>
      <form onSubmit={(e) => { e.preventDefault(); void chercher(saisie) }} style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
        <input value={saisie} onChange={(e) => setSaisie(e.target.value)} placeholder="CDC175329" aria-label="N° de commande" autoFocus
          style={{ background: C.champ, color: C.texte, border: `1px solid ${C.ligne}`, borderRadius: 8, padding: '9px 12px', fontSize: 15, width: 220 }} />
        <button type="submit" disabled={occupe} style={{ background: C.actif, color: C.texte, border: `1px solid ${C.ligne}`, borderRadius: 8, padding: '9px 16px', fontSize: 15, cursor: 'pointer' }}>{occupe ? 'Recherche…' : 'Afficher'}</button>
      </form>
      {message && <div role="alert" style={{ border: `1px solid ${C.alerte}`, color: C.alerte, borderRadius: 8, padding: '10px 14px' }}>{message}</div>}

      {data && (
        <>
          <div style={{ marginBottom: 12, fontSize: 15 }}>
            {data.lien ? <a href={data.lien} target="_blank" rel="noopener noreferrer" style={{ color: C.lien, fontWeight: 700 }}>{data.commande}</a> : <b>{data.commande}</b>}
            {' · '}{[data.client, data.etablissement, data.statut, data.archivee ? 'archivée' : null].filter(Boolean).join(' · ')}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 10, marginBottom: 12 }}>
            {[['DEEE totale de la commande', eur(total)], ['Déjà facturée', eur(facture)], ['Reste à facturer', eur(reste)], ['Ligne DEEE dans BLG', ligne === null ? 'absente' : eur(ligne)]].map(([t, v], i) => (
              <div key={t} style={{ ...cadre, padding: '11px 13px', borderColor: i === 2 ? C.lien : C.ligne }}>
                <div style={{ fontSize: 13, color: C.texte2 }}>{t}</div>
                <div style={{ fontSize: 24, fontWeight: 700, color: i === 3 && !correct ? C.alerte : C.texte }}>{v}</div>
              </div>
            ))}
          </div>
          <div style={{ border: `1px solid ${correct ? C.ok : C.alerte}`, color: correct ? C.ok : C.alerte, borderRadius: 8, padding: '10px 14px', marginBottom: 14, fontSize: 15 }}>
            {conseil}
            {ecartSage && <div style={{ color: C.texte, marginTop: 4 }}>À vérifier : il reste {eur(data.reste_sage!)} de taxe dans le portefeuille SAGE.</div>}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(420px, 1fr))', gap: 14, alignItems: 'start' }}>
            <Tableau titre="Par article" colonnes={['Article', 'DEEE unitaire', 'Commandé', 'Facturé', 'DEEE facturée', 'Reste à facturer']}>
              {data.articles.map((a) => (
                <tr key={`${a.ref}-${a.eco}`}><td style={td}>{a.ref}</td><td style={tdn}>{eur(a.eco)}</td><td style={tdn}>{nb(a.q)}</td><td style={tdn}>{nb(a.fac)}</td><td style={tdn}>{eur(a.fac * a.eco)}</td><td style={{ ...tdn, fontWeight: 600 }}>{eur((a.q - a.fac) * a.eco)}</td></tr>
              ))}
              {!data.articles.length && <tr><td style={td} colSpan={6}>Aucun article soumis à la DEEE.</td></tr>}
            </Tableau>
            <Tableau titre="Par facture, part de cette commande" colonnes={['Facture', 'Date', 'Pièces soumises', 'DEEE de la commande']}>
              {data.factures.map((f) => (
                <tr key={`${f.reference}-${f.le}`}><td style={td}>{f.reference || '—'}</td><td style={tdn}>{new Date(`${f.le}T00:00:00`).toLocaleDateString('fr-FR')}</td><td style={tdn}>{nb(f.pieces)}</td><td style={tdn}>{eur(f.deee)}</td></tr>
              ))}
              {!data.factures.length && <tr><td style={td} colSpan={4}>Aucune DEEE facturée à ce jour.</td></tr>}
            </Tableau>
          </div>
        </>
      )}
    </div>
  )
}
