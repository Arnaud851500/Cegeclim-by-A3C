'use client'

/**
 * Démarrage BLG — monitoring quotidien (/demarrage-blg/monitoring). Créé le 04/12/2026.
 * Bloc Projet BLG, réservé au support démarrage (RPC demarrage_monitoring).
 *
 * Support du point quotidien avec la direction :
 * - synthèse du jour (météo globale + message) ;
 * - chiffres entreprise du jour J issus de BLG, comparés à la veille ouvrée et
 *   au même jour N-1 : BL et CA livré, CDC, devis (montant, marge, devis à
 *   marge ≤ 0, lignes au prix d'achat non fiable), transferts, réceptions, tickets ;
 * - une ligne par agence avec voyant rouge / orange / vert, raisons du voyant
 *   et météo saisie par l'équipe projet (un clic, commentaire d'une ligne).
 *
 * - vue par objet, toutes agences, et mouchard des BL FMS (29/12/2026) : VueParObjet.tsx.
 * - activité par utilisateur (27/12/2026) : agence → utilisateur → détail (ActiviteUtilisateurs.tsx).
 *
 * Données : lib/demarrageBlg.ts, migration 20261204d_demarrage_blg_monitoring.sql.
 * Activité par utilisateur : migration 20261227c_demarrage_activite_utilisateurs.sql.
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import type React from 'react'
import Link from 'next/link'
import ActiviteUtilisateurs from './ActiviteUtilisateurs'
import VueParObjet from './VueParObjet'
import {
  AGENCE_ENTREPRISE,
  METEOS,
  chargerMonitoring,
  enregistrerMeteo,
  messageErreur,
  sommeFlux,
  tauxMarge,
  voyantAgence,
  type Flux,
  type LigneAgence,
  type Meteo,
  type Monitoring,
  type Voyant,
} from '@/lib/demarrageBlg'

const MARINE = '#0B1220'
const VIOLET = '#54459F'
const carte = 'rounded-2xl border border-[#E2DFD8] bg-white'
/** Lignes hors agences du démarrage, affichées en bas et exclues du décompte des voyants. */
const HORS_AGENCES = ['FMS', 'Autres']

const COULEURS_VOYANT: Record<Voyant, string> = {
  rouge: '#C1683C',
  orange: '#D9A441',
  vert: '#5E8C4A',
  gris: '#B9B5AA',
}

const euros = (v: number | null | undefined) =>
  v == null ? '—' : `${Math.round(v).toLocaleString('fr-FR')} €`
const keuros = (v: number | null | undefined) =>
  v == null ? '—' : Math.abs(v) >= 10000 ? `${(v / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 0 })} k€` : euros(v)
const pct = (v: number | null) => (v == null ? '—' : `${(v * 100).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} %`)
const fmtJour = (iso: string) =>
  new Date(`${iso}T12:00:00`).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
const fmtCourt = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString('fr-FR', { weekday: 'short', day: '2-digit', month: '2-digit' })

function decaler(iso: string, jours: number) {
  const d = new Date(`${iso}T12:00:00`)
  d.setDate(d.getDate() + jours)
  // Saute le week-end dans le sens du déplacement.
  while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() + (jours < 0 ? -1 : 1))
  return d.toISOString().slice(0, 10)
}

/** Évolution J vs référence : +12 %, avec couleur. */
function Evol({ v, base: r }: { v: number; base: number | null | undefined }) {
  if (r == null || r === 0) return <span className="text-[#9A978E]">—</span>
  const e = (v - r) / Math.abs(r)
  const couleur = e >= -0.1 ? '#3E6B2A' : e >= -0.5 ? '#B07A1A' : '#A04A22'
  return (
    <span style={{ color: couleur }} className="tabular-nums">
      {e > 0 ? '+' : ''}
      {(e * 100).toLocaleString('fr-FR', { maximumFractionDigits: 0 })} %
    </span>
  )
}

export default function DemarrageMonitoringPage() {
  const [donnees, setDonnees] = useState<Monitoring | null>(null)
  const [jour, setJour] = useState<string | null>(null)
  const [erreur, setErreur] = useState<string | null>(null)
  const [chargement, setChargement] = useState(true)
  const [edition, setEdition] = useState<string | null>(null)

  const charger = useCallback(async (j: string | null) => {
    setChargement(true)
    try {
      const d = await chargerMonitoring(j)
      setDonnees(d)
      setErreur(null)
    } catch (e) {
      setErreur(messageErreur(e))
    } finally {
      setChargement(false)
    }
  }, [])

  useEffect(() => {
    void charger(jour)
  }, [charger, jour])

  const lignes = useMemo(() => {
    const l = (donnees?.agences || []).map((a) => ({ ...a, ...voyantAgence(a) }))
    const ordre: Record<Voyant, number> = { rouge: 0, orange: 1, vert: 2, gris: 3 }
    return l.sort((a, b) => {
      // FMS (plateforme) puis « Autres » en bas de tableau.
      const ha = HORS_AGENCES.indexOf(a.agence)
      const hb = HORS_AGENCES.indexOf(b.agence)
      if (ha >= 0 || hb >= 0) return (ha < 0 ? -1 : ha) - (hb < 0 ? -1 : hb)
      return ordre[a.voyant] - ordre[b.voyant] || (b.j?.bl_ht || 0) - (a.j?.bl_ht || 0)
    })
  }, [donnees])

  const total = useMemo(() => {
    const a = donnees?.agences || []
    return {
      j: sommeFlux(a.map((x) => x.j)),
      veille: sommeFlux(a.map((x) => x.veille)),
      n1: sommeFlux(a.map((x) => x.n1)),
      tickets: a.reduce(
        (s, x) => ({
          ouverts_jour: s.ouverts_jour + x.tickets.ouverts_jour,
          non_resolus: s.non_resolus + x.tickets.non_resolus,
          bloquants: s.bloquants + x.tickets.bloquants,
          formation: s.formation + x.tickets.formation,
        }),
        { ouverts_jour: 0, non_resolus: 0, bloquants: 0, formation: 0 },
      ),
    }
  }, [donnees])

  const compte = useMemo(() => {
    const c: Record<Voyant, number> = { rouge: 0, orange: 0, vert: 0, gris: 0 }
    lignes.filter((l) => !HORS_AGENCES.includes(l.agence)).forEach((l) => (c[l.voyant] += 1))
    return c
  }, [lignes])

  const sauverMeteo = async (agence: string, note: number | null, commentaire: string) => {
    if (!donnees) return
    try {
      await enregistrerMeteo(donnees.jour, agence, note, commentaire)
      await charger(donnees.jour)
    } catch (e) {
      setErreur(messageErreur(e))
    }
  }

  return (
    <div className="min-h-screen bg-[#F5F3EC] text-[#0B1220] print:bg-white">
      <header className="border-b border-[#E2DFD8] bg-white">
        <div className="mx-auto max-w-[1400px] px-4 py-4 sm:px-6">
          <div className="text-xs font-semibold uppercase tracking-wider text-[#54459F]">Projet BLG · Démarrage du 4 janvier</div>
          <div className="mt-1 flex flex-wrap items-end justify-between gap-3">
            <div>
              <h1 className="text-2xl font-semibold" style={{ fontFamily: 'Space Grotesk, sans-serif' }}>
                Monitoring du démarrage
              </h1>
              <p className="mt-0.5 text-sm text-[#5B5A55]">
                {donnees ? <>Journée du <b>{fmtJour(donnees.jour)}</b></> : '…'}
                {donnees?.synchro && (
                  <span className="ml-2 text-xs text-[#7A776F]">
                    · données BLG du {new Date(donnees.synchro).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
                  </span>
                )}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 print:hidden">
              <Link href="/demarrage-blg" className="rounded-full bg-[#EFECE4] px-4 py-2 text-sm font-medium">
                Tickets
              </Link>
              {donnees && (
                <>
                  <button type="button" onClick={() => setJour(decaler(donnees.jour, -1))} className="rounded-lg border border-[#D8D4CA] bg-white px-3 py-1.5 text-sm">
                    ←
                  </button>
                  <input
                    type="date"
                    value={donnees.jour}
                    onChange={(e) => e.target.value && setJour(e.target.value)}
                    className="rounded-lg border border-[#D8D4CA] bg-white px-2 py-1.5 text-sm"
                  />
                  <button type="button" onClick={() => setJour(decaler(donnees.jour, 1))} className="rounded-lg border border-[#D8D4CA] bg-white px-3 py-1.5 text-sm">
                    →
                  </button>
                  <button type="button" onClick={() => setJour(null)} className="rounded-lg border border-[#D8D4CA] bg-white px-3 py-1.5 text-sm" title="Dernier jour disponible dans BLG">
                    Dernier jour
                  </button>
                </>
              )}
              <button type="button" onClick={() => window.print()} className="rounded-lg px-3 py-1.5 text-sm font-medium text-white" style={{ background: VIOLET }}>
                Imprimer
              </button>
            </div>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1400px] space-y-5 px-4 py-5 sm:px-6">
        {erreur && <div className="rounded-xl border border-[#E8B9A0] bg-[#FCE9DF] px-4 py-3 text-sm text-[#A04A22]">{erreur}</div>}
        {chargement && !donnees && <div className="py-10 text-center text-sm text-[#7A776F]">Chargement…</div>}

        {donnees && (
          <>
            <Synthese
              jour={donnees.jour}
              meteo={donnees.synthese}
              compte={compte}
              onSauver={(note, com) => sauverMeteo(AGENCE_ENTREPRISE, note, com)}
            />

            <section className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-8">
              <Tuile titre="BL du jour" valeur={total.j.bl_nb.toLocaleString('fr-FR')} veille={total.veille.bl_nb} n1={total.n1.bl_nb} brut={total.j.bl_nb} />
              <Tuile titre="CA livré HT" valeur={keuros(total.j.bl_ht)} veille={total.veille.bl_ht} n1={total.n1.bl_ht} brut={total.j.bl_ht} />
              <Tuile titre="CDC créées" valeur={total.j.cdc_nb.toLocaleString('fr-FR')} sous={keuros(total.j.cdc_ht)} veille={total.veille.cdc_nb} n1={total.n1.cdc_nb} brut={total.j.cdc_nb} />
              <Tuile titre="Devis saisis" valeur={total.j.devis_nb.toLocaleString('fr-FR')} sous={keuros(total.j.devis_ht)} veille={total.veille.devis_nb} n1={total.n1.devis_nb} brut={total.j.devis_nb} />
              <Tuile
                titre="Marge des devis"
                valeur={pct(tauxMarge(total.j))}
                sous={`${total.j.devis_marge_neg} devis ≤ 0${total.j.devis_pr_aberrant ? ` · ${total.j.devis_pr_aberrant} PR non fiables` : ''}`}
                alerte={total.j.devis_marge_neg > 0}
              />
              <Tuile titre="Transferts" valeur={`${total.j.trf_demandes} / ${total.j.trf_realises}`} sous="demandés / réalisés" />
              <Tuile titre="Réceptions" valeur={total.j.rec_nb.toLocaleString('fr-FR')} veille={total.veille.rec_nb} n1={total.n1.rec_nb} brut={total.j.rec_nb} />
              <Tuile
                titre="Tickets"
                valeur={`${total.tickets.non_resolus}`}
                sous={`non résolus · ${total.tickets.bloquants} bloquant(s) · ${total.tickets.ouverts_jour} ouverts le jour`}
                alerte={total.tickets.bloquants > 0}
              />
            </section>

            <section className={`${carte} overflow-hidden`}>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2DFD8] px-4 py-3">
                <div className="text-sm font-semibold">Par agence</div>
                <div className="text-xs text-[#7A776F]">
                  Comparaisons : veille ouvrée ({fmtCourt(donnees.veille)}) et même jour N-1 ({fmtCourt(donnees.n1)})
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[1150px] text-sm">
                  <thead>
                    <tr className="bg-[#FAF9F5] text-left text-[11px] uppercase tracking-wide text-[#7A776F]">
                      <th className="px-3 py-2">Agence</th>
                      <th className="px-3 py-2 text-right">BL</th>
                      <th className="px-3 py-2 text-right">CA livré</th>
                      <th className="px-3 py-2 text-right">vs veille</th>
                      <th className="px-3 py-2 text-right">vs N-1</th>
                      <th className="px-3 py-2 text-right">CDC</th>
                      <th className="px-3 py-2 text-right">Devis</th>
                      <th className="px-3 py-2 text-right">Marge devis</th>
                      <th className="px-3 py-2 text-right">Transf. dem./réal.</th>
                      <th className="px-3 py-2 text-right">Récept.</th>
                      <th className="px-3 py-2 text-right">Tickets</th>
                      <th className="px-3 py-2">Météo équipe projet</th>
                    </tr>
                  </thead>
                  <tbody>
                    {lignes.map((l) => (
                      <LigneTableau
                        key={`${donnees.jour}-${l.agence}`}
                        l={l}
                        voyant={l.voyant}
                        raisons={l.raisons}
                        enEdition={edition === l.agence}
                        onEditer={() => setEdition(edition === l.agence ? null : l.agence)}
                        onSauver={async (note, com) => {
                          await sauverMeteo(l.agence, note, com)
                          setEdition(null)
                        }}
                      />
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <VueParObjet jour={donnees.jour} />

            <ActiviteUtilisateurs jour={donnees.jour} />

            <section className="grid gap-3 text-xs text-[#5B5A55] md:grid-cols-2">
              <div className={`${carte} p-4`}>
                <div className="mb-1 text-sm font-semibold text-[#0B1220]">Lecture du voyant</div>
                <p>
                  <Point v="rouge" /> ticket bloquant ouvert, météo « ça bloque », ou aucun BL alors que l’agence en faisait au moins 3 le même jour N-1.
                </p>
                <p className="mt-1">
                  <Point v="orange" /> 3 tickets non résolus ou plus, 2 tickets « je ne sais pas faire » ou plus (piste formation), météo « difficile », CA livré
                  inférieur à la moitié de N-1, ou devis à marge ≤ 0.
                </p>
                <p className="mt-1">
                  <Point v="vert" /> flux présents, rien à signaler. <Point v="gris" /> pas d’activité ce jour.
                </p>
              </div>
              <div className={`${carte} p-4`}>
                <div className="mb-1 text-sm font-semibold text-[#0B1220]">Sources et règles</div>
                <p>
                  Tout vient de BLG : BL = sorties de stock client (dépôt de la ligne), CA = prix net × quantité livrée ; CDC = date de commande ; devis = date de
                  création ; agence des devis, CDC et demandes de transfert = établissement émetteur. Marge des devis calculée uniquement sur les lignes au
                  prix d’achat fiable ; les lignes sans prix d’achat ou avec un prix d’achat supérieur à 3 fois le prix net sont comptées à part (« PR non
                  fiables »). Agences suivies : Anglet, Pau, Dax, Arcachon, Marmande, Mérignac, Artigues, Brive, La Rochelle, Angoulême, Périgueux ; FMS à
                  part, le reste dans « Autres ».
                </p>
                <p className="mt-1">
                  Les données BLG sont synchronisées la nuit : par défaut l’écran ouvre le dernier jour disponible. Pour suivre le jour même pendant le démarrage, la
                  synchro devra tourner plusieurs fois par jour.
                </p>
              </div>
            </section>
          </>
        )}
      </main>
    </div>
  )
}

function Point({ v }: { v: Voyant }) {
  return <span className="mr-1 inline-block h-2.5 w-2.5 rounded-full align-middle" style={{ background: COULEURS_VOYANT[v] }} />
}

function Tuile({
  titre,
  valeur,
  sous,
  veille,
  n1,
  brut,
  alerte,
}: {
  titre: string
  valeur: string
  sous?: string
  veille?: number
  n1?: number
  brut?: number
  alerte?: boolean
}) {
  return (
    <div className={`${carte} px-3 py-2.5`}>
      <div className="text-[11px] text-[#7A776F]">{titre}</div>
      <div className="text-xl font-semibold tabular-nums" style={{ color: alerte ? '#C1683C' : MARINE }}>
        {valeur}
      </div>
      {sous && <div className="text-[11px] text-[#5B5A55]">{sous}</div>}
      {brut != null && (
        <div className="mt-0.5 flex gap-2 text-[11px] text-[#7A776F]">
          <span>
            veille <Evol v={brut} base={veille} />
          </span>
          <span>
            N-1 <Evol v={brut} base={n1} />
          </span>
        </div>
      )}
    </div>
  )
}

function ChoixMeteo({ note, onChoisir }: { note: number | null; onChoisir: (n: number) => void }) {
  return (
    <div className="flex gap-1">
      {METEOS.map((m) => (
        <button
          key={m.note}
          type="button"
          title={m.libelle}
          onClick={() => onChoisir(m.note)}
          className="rounded-lg border px-1.5 py-0.5 text-lg leading-none"
          style={note === m.note ? { borderColor: VIOLET, background: '#F1EEF9' } : { borderColor: 'transparent' }}
        >
          {m.icone}
        </button>
      ))}
    </div>
  )
}

function Synthese({
  jour,
  meteo,
  compte,
  onSauver,
}: {
  jour: string
  meteo: Meteo | null
  compte: Record<Voyant, number>
  onSauver: (note: number | null, commentaire: string) => Promise<void>
}) {
  const [note, setNote] = useState<number | null>(meteo?.note ?? null)
  const [texte, setTexte] = useState(meteo?.commentaire || '')
  const [occupe, setOccupe] = useState(false)
  const [jourVu, setJourVu] = useState(jour)
  const [majVue, setMajVue] = useState(meteo?.updated_at)
  // Resynchronise le formulaire quand on change de jour ou que la synthèse est rechargée.
  if (jour !== jourVu || meteo?.updated_at !== majVue) {
    setJourVu(jour)
    setMajVue(meteo?.updated_at)
    setNote(meteo?.note ?? null)
    setTexte(meteo?.commentaire || '')
  }
  const modifie = note !== (meteo?.note ?? null) || texte !== (meteo?.commentaire || '')

  return (
    <section className={`${carte} grid gap-4 p-4 md:grid-cols-[auto_1fr_auto]`}>
      <div>
        <div className="text-[11px] uppercase tracking-wide text-[#7A776F]">Agences</div>
        <div className="mt-1 flex gap-3 text-sm">
          {(['rouge', 'orange', 'vert'] as Voyant[]).map((v) => (
            <span key={v} className="flex items-center gap-1 font-semibold tabular-nums">
              <Point v={v} />
              {compte[v]}
            </span>
          ))}
        </div>
        <div className="mt-3 text-[11px] uppercase tracking-wide text-[#7A776F]">Météo du jour</div>
        <div className="mt-1">
          <ChoixMeteo note={note} onChoisir={setNote} />
        </div>
      </div>
      <div>
        <div className="text-[11px] uppercase tracking-wide text-[#7A776F]">Synthèse pour la direction</div>
        <textarea
          value={texte}
          onChange={(e) => setTexte(e.target.value)}
          rows={3}
          placeholder="Ce qui va, ce qui coince, les décisions à prendre…"
          className="mt-1 w-full rounded-xl border border-[#D8D4CA] px-3 py-2 text-sm print:border-0 print:p-0"
        />
        {meteo && (
          <div className="mt-0.5 text-[11px] text-[#9A978E]">
            {meteo.auteur} · {new Date(meteo.updated_at).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
          </div>
        )}
      </div>
      <div className="flex items-end print:hidden">
        <button
          type="button"
          disabled={!modifie || occupe}
          onClick={async () => {
            setOccupe(true)
            await onSauver(note, texte)
            setOccupe(false)
          }}
          className="rounded-lg px-4 py-2 text-sm font-medium text-white disabled:opacity-40"
          style={{ background: VIOLET }}
        >
          Enregistrer
        </button>
      </div>
    </section>
  )
}

function LigneTableau({
  l,
  voyant,
  raisons,
  enEdition,
  onEditer,
  onSauver,
}: {
  l: LigneAgence
  voyant: Voyant
  raisons: string[]
  enEdition: boolean
  onEditer: () => void
  onSauver: (note: number | null, commentaire: string) => Promise<void>
}) {
  const j: Flux | null = l.j
  const [note, setNote] = useState<number | null>(l.meteo?.note ?? null)
  const [texte, setTexte] = useState(l.meteo?.commentaire || '')
  const icone = METEOS.find((m) => m.note === l.meteo?.note)?.icone
  const marge = tauxMarge(j)

  return (
    <>
      <tr className="border-t border-[#EFECE4] align-top">
        <td className="px-3 py-2">
          <div className="flex items-center gap-2 font-medium">
            <Point v={voyant} />
            {l.agence}
          </div>
          {raisons.length > 0 && <div className="mt-0.5 max-w-[240px] text-[11px] leading-tight text-[#7A776F]">{raisons.join(' · ')}</div>}
        </td>
        <td className="px-3 py-2 text-right tabular-nums">{j?.bl_nb ?? 0}</td>
        <td className="px-3 py-2 text-right tabular-nums">{keuros(j?.bl_ht ?? 0)}</td>
        <td className="px-3 py-2 text-right text-xs">
          <Evol v={j?.bl_ht ?? 0} base={l.veille?.bl_ht} />
        </td>
        <td className="px-3 py-2 text-right text-xs">
          <Evol v={j?.bl_ht ?? 0} base={l.n1?.bl_ht} />
        </td>
        <td className="px-3 py-2 text-right tabular-nums">
          {j?.cdc_nb ?? 0}
          <div className="text-[11px] text-[#7A776F]">{keuros(j?.cdc_ht ?? 0)}</div>
        </td>
        <td className="px-3 py-2 text-right tabular-nums">
          {j?.devis_nb ?? 0}
          <div className="text-[11px] text-[#7A776F]">{keuros(j?.devis_ht ?? 0)}</div>
        </td>
        <td className="px-3 py-2 text-right tabular-nums">
          {pct(marge)}
          {(j?.devis_marge_neg || 0) > 0 && <div className="text-[11px] font-semibold text-[#A04A22]">{j!.devis_marge_neg} devis ≤ 0</div>}
          {(j?.devis_pr_aberrant || 0) > 0 && <div className="text-[11px] text-[#B07A1A]">{j!.devis_pr_aberrant} PR non fiables</div>}
        </td>
        <td className="px-3 py-2 text-right tabular-nums">
          {j?.trf_demandes ?? 0} / {j?.trf_realises ?? 0}
        </td>
        <td className="px-3 py-2 text-right tabular-nums">{j?.rec_nb ?? 0}</td>
        <td className="px-3 py-2 text-right tabular-nums">
          {l.tickets.non_resolus}
          {l.tickets.bloquants > 0 && <div className="text-[11px] font-semibold text-[#A04A22]">{l.tickets.bloquants} bloquant(s)</div>}
          {l.tickets.formation > 0 && <div className="text-[11px] text-[#7A776F]">{l.tickets.formation} formation</div>}
        </td>
        <td className="px-3 py-2">
          <button type="button" onClick={onEditer} className="flex max-w-[260px] items-start gap-1.5 text-left print:pointer-events-none">
            <span className="text-lg leading-none">{icone || '＋'}</span>
            <span className="text-xs text-[#5B5A55]">{l.meteo?.commentaire || (icone ? '' : 'Saisir la météo')}</span>
          </button>
        </td>
      </tr>
      {enEdition && (
        <tr className="bg-[#FAF9F5] print:hidden">
          <td colSpan={12} className="px-3 py-3">
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-sm font-medium">Météo {l.agence} :</span>
              <ChoixMeteo note={note} onChoisir={setNote} />
              <input
                value={texte}
                onChange={(e) => setTexte(e.target.value)}
                placeholder="Commentaire en une ligne"
                className="min-w-[280px] flex-1 rounded-lg border border-[#D8D4CA] px-3 py-1.5 text-sm"
              />
              <button type="button" onClick={() => onSauver(note, texte)} className="rounded-lg px-3 py-1.5 text-sm font-medium text-white" style={{ background: VIOLET }}>
                Enregistrer
              </button>
              <button type="button" onClick={onEditer} className="rounded-lg bg-[#EFECE4] px-3 py-1.5 text-sm">
                Annuler
              </button>
            </div>
          </td>
        </tr>
      )}
    </>
  )
}
