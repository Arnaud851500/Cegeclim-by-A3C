'use client'

/**
 * Monitoring du démarrage BLG — activité par utilisateur (27/12/2026).
 * Agence → utilisateurs → détail d'une métrique (documents, mouvements, encaissements…).
 * Données : RPC demarrage_activite_utilisateurs / demarrage_activite_detail (migration 20261227c).
 */

import { Fragment, useEffect, useMemo, useState } from 'react'
import {
  ACTIVITES,
  chargerActivite,
  chargerDetailActivite,
  messageErreur,
  type ActiviteUtilisateurs as Donnees,
  type DetailActivite,
  type MesureActivite,
  type TypeActivite,
  type UtilisateurActivite,
} from '@/lib/demarrageBlg'

type Periode = 'jour' | '7j' | '30j' | 'demarrage'
const DEMARRAGE = '2027-01-04'
const PERIODES: Array<{ code: Periode; libelle: string }> = [
  { code: 'jour', libelle: 'Jour affiché' },
  { code: '7j', libelle: '7 jours' },
  { code: '30j', libelle: '30 jours' },
  { code: 'demarrage', libelle: 'Depuis le 4 janvier' },
]
const HORS_AGENCES = ['FMS', 'CTechnique', 'Siège', 'Autres']

const nombre = (v: number) => v.toLocaleString('fr-FR')
const euros = (v: number) => (Math.abs(v) >= 10000 ? `${Math.round(v / 1000).toLocaleString('fr-FR')} k€` : `${Math.round(v).toLocaleString('fr-FR')} €`)
const dateHeure = (iso: string) =>
  new Date(iso).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' })

function debutPeriode(fin: string, periode: Periode) {
  if (periode === 'demarrage') return fin < DEMARRAGE ? fin : DEMARRAGE
  const d = new Date(`${fin}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() - (periode === '7j' ? 6 : periode === '30j' ? 29 : 0))
  return d.toISOString().slice(0, 10)
}

function cumul(utilisateurs: UtilisateurActivite[], type: TypeActivite): MesureActivite {
  return utilisateurs.reduce<MesureActivite>(
    (s, u) => ({ nb: s.nb + (u.m[type]?.nb || 0), ht: (s.ht || 0) + (u.m[type]?.ht || 0) }),
    { nb: 0, ht: 0 },
  )
}
const aAgi = (u: UtilisateurActivite) => Object.keys(u.m).length > 0

export default function ActiviteUtilisateurs({ jour }: { jour: string }) {
  const [periode, setPeriode] = useState<Periode>('jour')
  const [donnees, setDonnees] = useState<Donnees | null>(null)
  const [erreur, setErreur] = useState<string | null>(null)
  const [ouvertes, setOuvertes] = useState<Set<string>>(new Set())
  const [actifsSeuls, setActifsSeuls] = useState(false)
  const [recherche, setRecherche] = useState('')
  const [choix, setChoix] = useState<{ utilisateur: UtilisateurActivite; type: TypeActivite } | null>(null)

  const de = debutPeriode(jour, periode)
  const chargement = !erreur && (!donnees || donnees.de !== de || donnees.a !== jour)

  useEffect(() => {
    let annule = false
    chargerActivite(de, jour)
      .then((d) => { if (!annule) { setDonnees(d); setErreur(null) } })
      .catch((e) => { if (!annule) setErreur(messageErreur(e)) })
    return () => { annule = true }
  }, [de, jour])

  const filtre = recherche.trim().toLowerCase()
  const agences = useMemo(() => {
    const parAgence = new Map<string, UtilisateurActivite[]>()
    for (const u of donnees?.utilisateurs || []) parAgence.set(u.agence, [...(parAgence.get(u.agence) || []), u])
    const total = (us: UtilisateurActivite[]) => us.reduce((s, u) => s + Object.values(u.m).reduce((t, m) => t + (m?.nb || 0), 0), 0)
    return [...parAgence.entries()]
      .map(([agence, tous]) => ({
        agence,
        tous,
        visibles: tous
          .filter((u) => (!actifsSeuls || aAgi(u)) && (!filtre || `${u.nom} ${u.compte}`.toLowerCase().includes(filtre)))
          .sort((a, b) => total([b]) - total([a]) || a.nom.localeCompare(b.nom, 'fr')),
      }))
      .filter((a) => a.visibles.length > 0 || (!filtre && !actifsSeuls))
      .sort((a, b) => HORS_AGENCES.indexOf(a.agence) - HORS_AGENCES.indexOf(b.agence) || total(b.tous) - total(a.tous) || a.agence.localeCompare(b.agence, 'fr'))
  }, [donnees, actifsSeuls, filtre])

  const colonnes = useMemo(
    () => ACTIVITES.filter((a) => a.principale || (donnees?.utilisateurs || []).some((u) => u.m[a.type])),
    [donnees],
  )
  const tous = donnees?.utilisateurs || []
  const nbActifs = tous.filter(aAgi).length

  const basculer = (agence: string) =>
    setOuvertes((s) => {
      const n = new Set(s)
      if (n.has(agence)) n.delete(agence)
      else n.add(agence)
      return n
    })
  const toutOuvert = agences.length > 0 && agences.every((a) => ouvertes.has(a.agence))

  return (
    <section className="overflow-hidden rounded-2xl border border-[#E2DFD8] bg-white">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2DFD8] px-4 py-3">
        <div>
          <div className="text-sm font-semibold">Activité par utilisateur</div>
          <div className="text-xs text-[#5B5A55]">
            {donnees ? `${nbActifs} utilisateur(s) sur ${tous.length} ont agi dans BLG` : 'Chargement…'}
            {chargement && donnees ? ' · mise à jour…' : ''}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm print:hidden">
          <input
            value={recherche}
            onChange={(e) => setRecherche(e.target.value)}
            placeholder="Chercher un utilisateur"
            aria-label="Chercher un utilisateur"
            className="w-44 rounded-lg border border-[#D8D4CA] bg-white px-2 py-1.5"
          />
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={actifsSeuls} onChange={(e) => setActifsSeuls(e.target.checked)} /> Actifs seulement
          </label>
          <button type="button" className="rounded-lg border border-[#D8D4CA] bg-white px-3 py-1.5" onClick={() => setOuvertes(toutOuvert ? new Set() : new Set(agences.map((a) => a.agence)))}>
            {toutOuvert ? 'Tout replier' : 'Tout déplier'}
          </button>
          <div className="flex overflow-hidden rounded-lg border border-[#D8D4CA]">
            {PERIODES.filter((p) => p.code !== 'demarrage' || jour >= DEMARRAGE).map((p) => (
              <button
                key={p.code}
                type="button"
                aria-pressed={periode === p.code}
                onClick={() => setPeriode(p.code)}
                className="px-3 py-1.5"
                style={periode === p.code ? { background: '#54459F', color: '#fff' } : { background: '#fff' }}
              >
                {p.libelle}
              </button>
            ))}
          </div>
        </div>
      </div>

      {erreur && <div className="border-b border-[#E8B9A0] bg-[#FCE9DF] px-4 py-3 text-sm text-[#A04A22]">{erreur}</div>}

      {donnees && (
        <div className="overflow-x-auto" style={{ opacity: chargement ? 0.55 : 1 }}>
          <table className="w-full min-w-[1250px] text-sm">
            <thead>
              <tr className="bg-[#FAF9F5] text-left text-[11px] uppercase tracking-wide text-[#6B685F]">
                <th className="sticky left-0 z-10 bg-[#FAF9F5] px-3 py-2">Agence / utilisateur</th>
                <th className="px-2 py-2 text-right" title="Dernier accès à BLG">Dernier accès</th>
                {colonnes.map((c) => (
                  <th key={c.type} className="px-2 py-2 text-right" title={c.aide}>{c.titre}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {agences.map(({ agence, tous: us, visibles }) => {
                const ouverte = ouvertes.has(agence) || Boolean(filtre)
                return (
                  <Fragment key={agence}>
                    <tr className="border-t border-[#E2DFD8] bg-[#F7F5EF] font-semibold">
                      <td className="sticky left-0 z-10 bg-[#F7F5EF] px-3 py-2">
                        <button type="button" aria-expanded={ouverte} onClick={() => basculer(agence)} className="flex items-center gap-2 text-left">
                          <span className="inline-block w-3 text-[#54459F]">{ouverte ? '▾' : '▸'}</span>
                          {agence}
                          <span className="text-xs font-normal text-[#5B5A55]">{us.filter(aAgi).length} / {us.length} actifs</span>
                        </button>
                      </td>
                      <td className="px-2 py-2 text-right text-xs font-normal text-[#5B5A55]">{us.filter((u) => u.connecte).length} connecté(s)</td>
                      {colonnes.map((c) => <Cellule key={c.type} mesure={cumul(us, c.type)} montant={c.montant} />)}
                    </tr>
                    {ouverte && visibles.map((u) => (
                      <tr key={u.id} className="border-t border-[#F0EDE6]">
                        <td className="sticky left-0 z-10 bg-white py-1.5 pl-9 pr-3" title={`${u.compte}${u.societe ? ` · ${u.societe}` : ''}`}>
                          <span style={{ color: aAgi(u) ? '#0B1220' : '#6B685F' }}>{u.nom}</span>
                        </td>
                        <td className="whitespace-nowrap px-2 py-1.5 text-right text-xs" style={{ color: u.dernier_acces ? '#5B5A55' : '#A04A22' }}>
                          {u.dernier_acces ? dateHeure(u.dernier_acces) : 'jamais'}
                        </td>
                        {colonnes.map((c) => (
                          <Cellule key={c.type} mesure={u.m[c.type]} montant={c.montant} titre={`${u.nom} : ${c.titre}`} onOuvrir={() => setChoix({ utilisateur: u, type: c.type })} />
                        ))}
                      </tr>
                    ))}
                  </Fragment>
                )
              })}
              {agences.length === 0 && (
                <tr><td colSpan={colonnes.length + 2} className="px-4 py-6 text-center text-[#5B5A55]">Aucun utilisateur ne correspond.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {donnees && (
        <div className="space-y-1 border-t border-[#E2DFD8] px-4 py-3 text-xs text-[#5B5A55]">
          <p>
            Hors utilisateurs, sur la période : import automatique Sage vers BLG {nombre(donnees.import.commandes)} commande(s) et {nombre(donnees.import.bl)} BL ;
            {' '}{nombre(donnees.clients_crees)} fiche(s) client ou fournisseur créée(s), sans auteur connu (BLG ne nous le transmet pas encore).
          </p>
          <p>
            L’agence est celle du compte utilisateur BLG. Cliquer sur un chiffre ouvre le détail. Les changements de statut sont enregistrés
            {donnees.journal_depuis ? ` depuis le ${dateHeure(donnees.journal_depuis)}` : ' à partir de la prochaine synchronisation BLG'}.
            Les demandes de transfert ne figurent pas dans les données reçues de BLG : seuls les transferts réalisés sont comptés.
          </p>
        </div>
      )}

      {choix && <Detail key={`${choix.utilisateur.id}-${choix.type}`} de={de} a={jour} {...choix} onFermer={() => setChoix(null)} />}
    </section>
  )
}

function Cellule({ mesure, montant, titre, onOuvrir }: { mesure?: MesureActivite; montant?: boolean; titre?: string; onOuvrir?: () => void }) {
  if (!mesure?.nb) return <td className="px-2 py-1.5 text-right text-[#B9B5AA]">–</td>
  const contenu = (
    <>
      <span className="tabular-nums">{nombre(mesure.nb)}</span>
      {montant && mesure.ht ? <span className="block text-[11px] font-normal tabular-nums text-[#5B5A55]">{euros(mesure.ht)}</span> : null}
    </>
  )
  return (
    <td className="px-2 py-1.5 text-right align-top">
      {onOuvrir ? (
        <button type="button" onClick={onOuvrir} title={titre} aria-label={`${titre} : ${mesure.nb}, voir le détail`} className="rounded px-1 text-right text-[#54459F] hover:underline">
          {contenu}
        </button>
      ) : contenu}
    </td>
  )
}

function Detail({ de, a, utilisateur, type, onFermer }: { de: string; a: string; utilisateur: UtilisateurActivite; type: TypeActivite; onFermer: () => void }) {
  const [lignes, setLignes] = useState<DetailActivite[] | null>(null)
  const [erreur, setErreur] = useState<string | null>(null)
  const activite = ACTIVITES.find((x) => x.type === type)
  const total = utilisateur.m[type]?.nb || 0

  useEffect(() => {
    let annule = false
    chargerDetailActivite(de, a, utilisateur.id, type)
      .then((l) => { if (!annule) setLignes(l) })
      .catch((e) => { if (!annule) setErreur(messageErreur(e)) })
    return () => { annule = true }
  }, [de, a, utilisateur.id, type])

  useEffect(() => {
    const touche = (e: KeyboardEvent) => { if (e.key === 'Escape') onFermer() }
    window.addEventListener('keydown', touche)
    return () => window.removeEventListener('keydown', touche)
  }, [onFermer])

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/40 print:hidden" onClick={onFermer}>
      <div role="dialog" aria-modal="true" aria-label={`${utilisateur.nom}, ${activite?.titre}`} className="flex h-full w-full max-w-[720px] flex-col bg-white" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3 border-b border-[#E2DFD8] px-5 py-4">
          <div>
            <div className="text-xs text-[#5B5A55]">{utilisateur.agence} · {utilisateur.compte}</div>
            <div className="text-lg font-semibold">{utilisateur.nom}</div>
            <div className="text-sm text-[#5B5A55]">{activite?.titre} : {nombre(total)}{total > 500 ? ' (500 plus récents affichés)' : ''}</div>
          </div>
          <button type="button" autoFocus onClick={onFermer} className="rounded-lg border border-[#D8D4CA] px-3 py-1.5 text-sm">Fermer</button>
        </div>
        <div className="flex-1 overflow-auto px-5 py-3">
          {erreur && <div className="text-sm text-[#A04A22]">{erreur}</div>}
          {!erreur && !lignes && <div className="py-6 text-sm text-[#5B5A55]">Chargement…</div>}
          {lignes && lignes.length === 0 && <div className="py-6 text-sm text-[#5B5A55]">Aucune ligne.</div>}
          {lignes && lignes.length > 0 && (
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-[11px] uppercase tracking-wide text-[#6B685F]">
                  <th className="py-1.5 pr-2">Date</th><th className="py-1.5 pr-2">Référence</th><th className="py-1.5 pr-2">Détail</th><th className="py-1.5 text-right">Montant HT</th>
                </tr>
              </thead>
              <tbody>
                {lignes.map((l, i) => (
                  <tr key={`${l.ref}-${l.le}-${i}`} className="border-t border-[#F0EDE6] align-top">
                    <td className="whitespace-nowrap py-1.5 pr-2 tabular-nums">{dateHeure(l.le)}</td>
                    <td className="whitespace-nowrap py-1.5 pr-2 font-medium">
                      {l.lien ? <a href={l.lien} target="_blank" rel="noopener noreferrer" className="text-[#54459F] underline">{l.ref || 'Ouvrir'}</a> : l.ref || '—'}
                    </td>
                    <td className="py-1.5 pr-2">{l.libelle || '—'}</td>
                    <td className="whitespace-nowrap py-1.5 text-right tabular-nums">{l.montant == null ? '—' : `${l.montant.toLocaleString('fr-FR', { maximumFractionDigits: 0 })} €`}</td>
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
