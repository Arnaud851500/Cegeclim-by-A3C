'use client'

/**
 * Monitoring du démarrage BLG — vue par objet (29/12/2026).
 * On choisit un objet (devis, commandes, BL, achats, réceptions) et on lit toutes les agences,
 * puis les collaborateurs, puis les documents. Contient aussi le mouchard des BL FMS qui ne sont
 * pas passés par « À préparer ». Données : migration 20261229a (demarrage_objet, _detail).
 */

import { Fragment, useEffect, useMemo, useState } from 'react'
import {
  OBJETS, STATUTS_BL, chargerDetailObjet, chargerObjet, messageErreur, nommerStatutBl,
  type ColonneObjet, type DetailObjet, type LigneObjet, type MesureObjet, type Objet, type VueObjet,
} from '@/lib/demarrageBlg'
import { DEMARRAGE, HORS_AGENCES, PERIODES, dateHeure, debutPeriode, euros, nombre, type Periode } from './periodes'

type Choix = { colonne: ColonneObjet; agence?: string; utilisateur?: LigneObjet }
const bouton = 'rounded-lg border border-[#D8D4CA] bg-white px-3 py-1.5'

const taux = (m?: MesureObjet | null) =>
  m?.base ? `${(((m.marge || 0) / m.base) * 100).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} %` : null

function cumul(lignes: LigneObjet[], marque: string): MesureObjet {
  return lignes.reduce<MesureObjet>((s, l) => {
    const m = l.m[marque]
    return { nb: s.nb + (m?.nb || 0), ht: (s.ht || 0) + (m?.ht || 0), marge: (s.marge || 0) + (m?.marge || 0), base: (s.base || 0) + (m?.base || 0) }
  }, { nb: 0, ht: 0, marge: 0, base: 0 })
}

export default function VueParObjet({ jour }: { jour: string }) {
  const [objet, setObjet] = useState<Objet | 'TRANSFERT'>('DEVIS')
  const [periode, setPeriode] = useState<Periode>('7j')
  const [vues, setVues] = useState<Partial<Record<Objet, VueObjet>>>({})
  const [erreur, setErreur] = useState<string | null>(null)
  const [ouvertes, setOuvertes] = useState<Set<string>>(new Set())
  const [choix, setChoix] = useState<Choix | null>(null)
  const [version, setVersion] = useState(0)

  const de = debutPeriode(jour, periode)
  const def = OBJETS.find((o) => o.code === objet)
  const aJour = (v?: VueObjet) => (v && v.de === de && v.a === jour ? v : null)
  const vue = objet === 'TRANSFERT' ? null : vues[objet]
  const chargement = objet !== 'TRANSFERT' && !erreur && !aJour(vue || undefined)

  useEffect(() => {
    let annule = false
    // les BL sont toujours lus : le mouchard reste visible quel que soit l'objet choisi
    const aLire = [...new Set<Objet>(objet === 'TRANSFERT' ? ['BL'] : [objet, 'BL'])]
    Promise.all(aLire.map((o) => chargerObjet(o, de, jour)))
      .then((rs) => {
        if (annule) return
        setVues((p) => ({ ...p, ...Object.fromEntries(rs.map((r) => [r.objet, r])) }))
        setErreur(null)
      })
      .catch((e) => { if (!annule) setErreur(messageErreur(e)) })
    return () => { annule = true }
  }, [objet, de, jour, version])

  const agences = useMemo(() => {
    const m = new Map<string, LigneObjet[]>()
    for (const l of vue?.lignes || []) m.set(l.agence, [...(m.get(l.agence) || []), l])
    return [...m.entries()]
      .map(([agence, lignes]) => ({ agence, lignes: lignes.slice().sort((a, b) => (b.m.TOTAL?.nb || 0) - (a.m.TOTAL?.nb || 0) || a.nom.localeCompare(b.nom, 'fr')), total: cumul(lignes, 'TOTAL').nb }))
      .sort((a, b) => HORS_AGENCES.indexOf(a.agence) - HORS_AGENCES.indexOf(b.agence) || b.total - a.total || a.agence.localeCompare(b.agence, 'fr'))
  }, [vue])
  const colonnes = (def?.colonnes || []).filter((c) => !c.facultative || (vue?.lignes || []).some((l) => l.m[c.marque]))
  const toutOuvert = agences.length > 0 && agences.every((a) => ouvertes.has(a.agence))

  const bl = aJour(vues.BL)
  const mouchard = bl ? cumul(bl.lignes, 'MOUCHARD').nb : 0
  const departFms = bl ? cumul(bl.lignes, 'FMS').nb : 0
  const colonneMouchard = OBJETS.find((o) => o.code === 'BL')!.colonnes.find((c) => c.marque === 'MOUCHARD')!

  return (
    <section className="overflow-hidden rounded-2xl border border-[#E2DFD8] bg-white">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2DFD8] px-4 py-3">
        <div>
          <div className="text-sm font-semibold">Vue par objet, toutes agences</div>
          <div className="text-xs text-[#5B5A55]">Choisir un objet, déplier une agence, cliquer sur un chiffre pour voir les documents.{chargement && vue ? ' Mise à jour…' : ''}</div>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm print:hidden">
          <button type="button" className={bouton} onClick={() => setOuvertes(toutOuvert ? new Set() : new Set(agences.map((a) => a.agence)))}>{toutOuvert ? 'Tout replier' : 'Tout déplier'}</button>
          <div className="flex overflow-hidden rounded-lg border border-[#D8D4CA]">
            {PERIODES.filter((p) => p.code !== 'demarrage' || jour >= DEMARRAGE).map((p) => (
              <button key={p.code} type="button" aria-pressed={periode === p.code} onClick={() => setPeriode(p.code)} className="px-3 py-1.5"
                style={periode === p.code ? { background: '#54459F', color: '#fff' } : { background: '#fff' }}>{p.libelle}</button>
            ))}
          </div>
        </div>
      </div>

      <div role="group" aria-label="Objet suivi" className="flex flex-wrap gap-2 border-b border-[#E2DFD8] px-4 py-3 text-sm">
        {[...OBJETS.map((o) => ({ code: o.code as Objet | 'TRANSFERT', titre: o.titre })), { code: 'TRANSFERT' as const, titre: 'Demandes de transfert' }].map((o) => (
          <button key={o.code} type="button" aria-pressed={objet === o.code} onClick={() => { setObjet(o.code); setErreur(null) }} className="rounded-full border px-4 py-1.5 font-medium"
            style={objet === o.code ? { background: '#0B1220', borderColor: '#0B1220', color: '#fff' } : { background: '#fff', borderColor: '#D8D4CA' }}>{o.titre}</button>
        ))}
      </div>

      {erreur && <div className="border-b border-[#E8B9A0] bg-[#FCE9DF] px-4 py-3 text-sm text-[#A04A22]">{erreur}</div>}

      {bl && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3 text-sm" style={mouchard ? { background: '#FCE9DF', borderColor: '#E8B9A0', color: '#8A3D1A' } : { background: '#F1F6EC', borderColor: '#D3E2C5', color: '#3B5E27' }}>
          <span>
            <b>Mouchard FMS : </b>
            {mouchard
              ? `${nombre(mouchard)} BL au départ de FMS sur ${nombre(departFms)} n’${mouchard > 1 ? 'ont' : 'a'} pas commencé par « À préparer ».`
              : departFms && bl.statuts_inconnus?.length ? `${nombre(departFms)} BL au départ de FMS, à vérifier une fois le nouveau statut ci-dessous nommé.`
              : departFms ? `les ${nombre(departFms)} BL au départ de FMS ont bien commencé par « À préparer ».` : 'aucun BL créé par un utilisateur au départ de FMS sur la période.'}
          </span>
          {mouchard > 0 && <button type="button" className="rounded-lg bg-[#A04A22] px-3 py-1.5 font-medium text-white" onClick={() => setChoix({ colonne: colonneMouchard })}>Voir les BL</button>}
        </div>
      )}
      {bl?.statuts_inconnus?.map((s) => (
        <NommerStatut key={s.status_fk} {...s} onFait={() => setVersion((v) => v + 1)} onErreur={setErreur} />
      ))}

      {objet === 'TRANSFERT' ? (
        <div className="space-y-2 px-4 py-6 text-sm">
          <p className="font-semibold">Les demandes de transfert n’arrivent pas encore dans le compagnon.</p>
          <p>La synchronisation BLG ne contient pas la table des demandes (TR0001, TR0002…) ni celle de leurs lignes. Dès qu’elles seront ajoutées, cet onglet affichera les paniers, les demandes en attente, validées, refusées, en livraison et livrées, par agence et par collaborateur.</p>
        </div>
      ) : vue && (
        <div className="overflow-x-auto" style={{ opacity: chargement ? 0.55 : 1 }}>
          <table className="w-full min-w-[1000px] text-sm">
            <thead>
              <tr className="bg-[#FAF9F5] text-left text-[11px] uppercase tracking-wide text-[#6B685F]">
                <th className="sticky left-0 z-10 bg-[#FAF9F5] px-3 py-2">Agence / collaborateur</th>
                {colonnes.map((c) => <th key={c.marque} className="px-2 py-2 text-right" title={c.aide}>{c.titre}</th>)}
              </tr>
            </thead>
            <tbody>
              {agences.length > 0 && (
                <tr className="border-t border-[#E2DFD8] font-semibold">
                  <td className="sticky left-0 z-10 bg-white px-3 py-2">Toutes agences</td>
                  {colonnes.map((c) => <Cellule key={c.marque} colonne={c} mesure={cumul(vue.lignes, c.marque)} titre={`Toutes agences : ${c.titre}`} onOuvrir={() => setChoix({ colonne: c })} />)}
                </tr>
              )}
              {agences.map(({ agence, lignes }) => {
                const ouverte = ouvertes.has(agence)
                return (
                  <Fragment key={agence}>
                    <tr className="border-t border-[#E2DFD8] bg-[#F7F5EF] font-semibold">
                      <td className="sticky left-0 z-10 bg-[#F7F5EF] px-3 py-2">
                        <button type="button" aria-expanded={ouverte} className="flex items-center gap-2 text-left"
                          onClick={() => setOuvertes((s) => { const n = new Set(s); if (n.has(agence)) n.delete(agence); else n.add(agence); return n })}>
                          <span className="inline-block w-3 text-[#54459F]">{ouverte ? '▾' : '▸'}</span>{agence}
                          <span className="text-xs font-normal text-[#5B5A55]">{lignes.length} collaborateur{lignes.length > 1 ? 's' : ''}</span>
                        </button>
                      </td>
                      {colonnes.map((c) => <Cellule key={c.marque} colonne={c} mesure={cumul(lignes, c.marque)} titre={`${agence} : ${c.titre}`} onOuvrir={() => setChoix({ colonne: c, agence })} />)}
                    </tr>
                    {ouverte && lignes.map((l) => (
                      <tr key={l.user_id} className="border-t border-[#F0EDE6]">
                        <td className="sticky left-0 z-10 bg-white py-1.5 pl-9 pr-3">{l.nom}</td>
                        {colonnes.map((c) => <Cellule key={c.marque} colonne={c} mesure={l.m[c.marque]} titre={`${l.nom} : ${c.titre}`} onOuvrir={() => setChoix({ colonne: c, agence, utilisateur: l })} />)}
                      </tr>
                    ))}
                  </Fragment>
                )
              })}
              {agences.length === 0 && <tr><td colSpan={colonnes.length + 1} className="px-4 py-6 text-center text-[#5B5A55]">Rien n’a été créé par un utilisateur dans BLG sur cette période.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
      {!vue && chargement && <div className="px-4 py-6 text-sm text-[#5B5A55]">Chargement…</div>}

      <p className="border-t border-[#E2DFD8] px-4 py-3 text-xs text-[#5B5A55]">
        Agence = établissement émetteur du document ; collaborateur = créateur dans BLG. L’import automatique depuis Sage n’est pas compté.
        Le taux de marge ne porte que sur les documents qui ont un prix d’achat dans BLG.
        Les statuts des BL sont lus toutes les 5 minutes : un BL qui change deux fois de statut entre deux lectures n’en montre qu’un.
      </p>

      {choix && (
        <Detail
          key={`${choix.colonne.marque}-${choix.agence}-${choix.utilisateur?.user_id}`}
          objet={choix.colonne === colonneMouchard ? 'BL' : (objet as Objet)} de={de} a={jour} choix={choix} onFermer={() => setChoix(null)}
        />
      )}
    </section>
  )
}

function Cellule({ mesure, colonne, titre, onOuvrir }: { mesure?: MesureObjet; colonne: ColonneObjet; titre: string; onOuvrir: () => void }) {
  if (!mesure?.nb) return <td className="px-2 py-1.5 text-right text-[#B9B5AA]">–</td>
  const m = colonne.marge ? taux(mesure) : null
  return (
    <td className="px-2 py-1.5 text-right align-top">
      <button type="button" onClick={onOuvrir} aria-label={`${titre}, ${mesure.nb}, voir le détail`} className="rounded px-1 text-right hover:underline" style={{ color: colonne.alerte ? '#A04A22' : '#54459F' }}>
        <span className="tabular-nums">{nombre(mesure.nb)}</span>
        {colonne.montant && mesure.ht ? <span className="block text-[11px] font-normal tabular-nums text-[#5B5A55]">{euros(mesure.ht)}</span> : null}
        {m && <span className="block text-[11px] font-normal tabular-nums text-[#5B5A55]">marge {m}</span>}
      </button>
    </td>
  )
}

function NommerStatut({ status_fk, nb, onFait, onErreur }: { status_fk: number; nb: number; onFait: () => void; onErreur: (m: string) => void }) {
  const [cle, setCle] = useState('')
  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-[#EAD9A8] bg-[#FFF8E3] px-4 py-3 text-sm">
      <span>BLG a envoyé un nouveau statut de BL, code <b>{status_fk}</b> ({nombre(nb)} BL). À quoi correspond-il ?</span>
      <select value={cle} onChange={(e) => setCle(e.target.value)} aria-label={`Statut du code ${status_fk}`} className="rounded-lg border border-[#D8D4CA] bg-white px-2 py-1.5">
        <option value="">Choisir…</option>
        {STATUTS_BL.map((s) => <option key={s.cle} value={s.cle}>{s.libelle}</option>)}
      </select>
      <button type="button" disabled={!cle} className={`${bouton} disabled:opacity-50`} onClick={() => nommerStatutBl(status_fk, cle).then(onFait).catch((e) => onErreur(messageErreur(e)))}>Enregistrer</button>
    </div>
  )
}

function Detail({ objet, de, a, choix, onFermer }: { objet: Objet; de: string; a: string; choix: Choix; onFermer: () => void }) {
  const [lignes, setLignes] = useState<DetailObjet[] | null>(null)
  const [erreur, setErreur] = useState<string | null>(null)
  const { colonne, agence, utilisateur } = choix
  const def = OBJETS.find((o) => o.code === objet)!
  const vente = objet === 'DEVIS' || objet === 'COMMANDE'

  useEffect(() => {
    let annule = false
    chargerDetailObjet(objet, de, a, colonne.marque, agence, utilisateur?.user_id)
      .then((l) => { if (!annule) setLignes(l) })
      .catch((e) => { if (!annule) setErreur(messageErreur(e)) })
    return () => { annule = true }
  }, [objet, de, a, colonne.marque, agence, utilisateur?.user_id])

  useEffect(() => {
    const touche = (e: KeyboardEvent) => { if (e.key === 'Escape') onFermer() }
    window.addEventListener('keydown', touche)
    return () => window.removeEventListener('keydown', touche)
  }, [onFermer])

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/40 print:hidden" onClick={onFermer}>
      <div role="dialog" aria-modal="true" aria-label={`${def.titre}, ${colonne.titre}`} className="flex h-full w-full max-w-[980px] flex-col bg-white" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3 border-b border-[#E2DFD8] px-5 py-4">
          <div>
            <div className="text-xs text-[#5B5A55]">{agence || 'Toutes agences'}{utilisateur ? ` · ${utilisateur.nom}` : ''}</div>
            <div className="text-lg font-semibold">{def.titre} · {colonne.titre}</div>
            <div className="text-sm text-[#5B5A55]">{colonne.aide}{lignes?.length === 500 ? ' (500 plus récents affichés)' : ''}</div>
          </div>
          <button type="button" autoFocus onClick={onFermer} className={bouton}>Fermer</button>
        </div>
        <div className="flex-1 overflow-auto px-5 py-3">
          {erreur && <div className="text-sm text-[#A04A22]">{erreur}</div>}
          {!erreur && !lignes && <div className="py-6 text-sm text-[#5B5A55]">Chargement…</div>}
          {lignes?.length === 0 && <div className="py-6 text-sm text-[#5B5A55]">Aucun document.</div>}
          {!!lignes?.length && (
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-[11px] uppercase tracking-wide text-[#6B685F]">
                  {['Date', 'Référence', 'Agence', 'Collaborateur', objet === 'ACHAT' || objet === 'RECEPTION' ? 'Fournisseur' : 'Client', 'État'].map((t) => <th key={t} className="py-1.5 pr-2">{t}</th>)}
                  {objet !== 'RECEPTION' && <th className="py-1.5 text-right">Montant HT</th>}
                  {vente && <th className="py-1.5 pl-2 text-right">Marge</th>}
                  {vente && <th className="py-1.5 pl-2">Mail</th>}
                </tr>
              </thead>
              <tbody>
                {lignes.map((l, i) => (
                  <tr key={`${l.ref}-${i}`} className="border-t border-[#F0EDE6] align-top">
                    <td className="whitespace-nowrap py-1.5 pr-2 tabular-nums">{objet === 'COMMANDE' ? dateHeure(l.le).slice(0, 8) : dateHeure(l.le)}</td>
                    <td className="whitespace-nowrap py-1.5 pr-2 font-medium">{l.lien ? <a href={l.lien} target="_blank" rel="noopener noreferrer" className="text-[#54459F] underline">{l.ref || 'Ouvrir'}</a> : l.ref || '—'}</td>
                    <td className="py-1.5 pr-2">{l.agence}</td>
                    <td className="py-1.5 pr-2">{l.auteur || '—'}</td>
                    <td className="py-1.5 pr-2">{l.tiers || '—'}</td>
                    <td className="py-1.5 pr-2">{l.etat || '—'}</td>
                    {objet !== 'RECEPTION' && <td className="whitespace-nowrap py-1.5 text-right tabular-nums">{l.ht == null ? '—' : `${l.ht.toLocaleString('fr-FR', { maximumFractionDigits: 0 })} €`}</td>}
                    {vente && <td className="whitespace-nowrap py-1.5 pl-2 text-right tabular-nums">{l.marge_base ? `${(((l.marge || 0) / l.marge_base) * 100).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} %` : '—'}</td>}
                    {vente && <td className="whitespace-nowrap py-1.5 pl-2" style={{ color: l.sans_mail ? '#A04A22' : '#3B5E27' }}>{l.sans_mail ? 'non envoyé' : 'envoyé'}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  )
}
