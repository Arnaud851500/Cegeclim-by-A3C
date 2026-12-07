'use client'

/**
 * Démarrage BLG — récap une page (/demarrage-blg/recap). Créé le 07/12/2026.
 * Une feuille A4 paysage qui résume le dispositif de la première semaine :
 *   - qui est où : intervenants (équipe projet, BLG, key users) par agence et
 *     par jour, du lundi au vendredi (saisie au clic par le support) ;
 *   - le système de remontée des problèmes (escalade, bloquant, ticket) ;
 *   - le point quotidien de démarrage, appuyé sur l'écran de monitoring
 *     (horaire, lieu, participants modifiables ; déroulé type).
 *
 * Données : lib/demarrageBlg.ts, migration 20261207c_demarrage_presences_reglages.sql.
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import type React from 'react'
import Link from 'next/link'
import {
  AGENCES_DEMARRAGE,
  ORGANISATIONS,
  ajouterPresences,
  basculerPresence,
  chargerIntervenants,
  chargerPresences,
  chargerReglages,
  enregistrerReglage,
  estSupport,
  joursSemaine,
  messageErreur,
  type Intervenant,
  type Presence,
  type Reglages,
} from '@/lib/demarrageBlg'

const MARINE = '#0B1220'
const VIOLET = '#54459F'
const ALERTE = '#C1683C'
const SAUGE = '#A6A181'
const COULEUR_ORGA: Record<string, string> = { PROJET: VIOLET, BLG: '#2F6F8F', KEY_USER: '#5E8C4A' }
const A_DISTANCE = 'À distance / siège'
const LIGNES = [...AGENCES_DEMARRAGE, A_DISTANCE]

const fmtJour = (iso: string) => {
  const t = new Date(`${iso}T12:00:00`).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' }).replace('.', '')
  return t.charAt(0).toUpperCase() + t.slice(1)
}

export default function RecapDemarragePage() {
  const [intervenants, setIntervenants] = useState<Intervenant[]>([])
  const [presences, setPresences] = useState<Presence[]>([])
  const [reglages, setReglages] = useState<Reglages>({})
  const [support, setSupport] = useState(false)
  const [erreur, setErreur] = useState<string | null>(null)
  const [cellule, setCellule] = useState<{ jour: string; agence: string } | null>(null)
  const [occupe, setOccupe] = useState(false)

  const charger = useCallback(async () => {
    try {
      const [i, p, r, s] = await Promise.all([chargerIntervenants(), chargerPresences(), chargerReglages(), estSupport()])
      setIntervenants(i.filter((x) => x.actif))
      setPresences(p)
      setReglages(r)
      setSupport(s)
      setErreur(null)
    } catch (e) {
      setErreur(messageErreur(e))
    }
  }, [])

  useEffect(() => {
    void charger()
  }, [charger])

  const jours = useMemo(() => joursSemaine(reglages.semaine_debut || '2027-01-04'), [reglages.semaine_debut])
  const parId = useMemo(() => new Map(intervenants.map((i) => [i.id, i])), [intervenants])
  const dans = useCallback(
    (jour: string, agence: string) =>
      presences
        .filter((p) => p.jour === jour && p.agence === agence)
        .map((p) => parId.get(p.intervenant_id))
        .filter((i): i is Intervenant => Boolean(i))
        .sort((a, b) => a.organisation.localeCompare(b.organisation) || a.nom.localeCompare(b.nom)),
    [presences, parId],
  )

  const agir = async (f: () => Promise<void>) => {
    setOccupe(true)
    try {
      await f()
      await charger()
    } catch (e) {
      setErreur(messageErreur(e))
    } finally {
      setOccupe(false)
    }
  }

  // Pré-remplissage : chaque intervenant (hors key users) sur ses agences, toute la semaine.
  const preRemplir = () =>
    agir(() =>
      ajouterPresences(
        intervenants
          .filter((i) => i.organisation !== 'KEY_USER')
          .flatMap((i) =>
            i.agences.filter((a) => (LIGNES as string[]).includes(a)).flatMap((a) => jours.map((jour) => ({ jour, agence: a, intervenant_id: i.id }))),
          ),
      ),
    )

  return (
    <div className="min-h-screen bg-[#F5F3EC] text-[#0B1220] print:bg-white">
      <style>{`
        @page { size: A4 landscape; margin: 0; }
        @media print {
          body * { visibility: hidden !important; }
          .zone-impression, .zone-impression * { visibility: visible !important; }
          .zone-impression { position: absolute !important; left: 0 !important; top: 0 !important; padding: 0 !important; display: block !important; }
          .no-print { display: none !important; }
          .feuille { box-shadow: none !important; border-radius: 0 !important; }
          body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
        }
      `}</style>

      <div className="no-print border-b border-[#E2DFD8] bg-white">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-end justify-between gap-3 px-4 py-3 sm:px-6">
          <div>
            <div className="text-xs font-semibold uppercase tracking-wider text-[#54459F]">Projet BLG · Démarrage du 4 janvier</div>
            <h1 className="mt-0.5 text-xl font-semibold" style={{ fontFamily: 'Space Grotesk, sans-serif' }}>
              Récap du dispositif — une page
            </h1>
            <p className="text-sm text-[#5B5A55]">
              {support
                ? 'Cliquez une case du tableau pour choisir qui est présent ; les champs du point quotidien se modifient directement. Impression A4 paysage.'
                : 'Vue de la première semaine de démarrage. Impression A4 paysage.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Link href="/demarrage-blg" className="rounded-full bg-[#EFECE4] px-4 py-2 text-sm font-medium">
              Tickets
            </Link>
            <Link href="/demarrage-blg/fiche" className="rounded-full bg-[#EFECE4] px-4 py-2 text-sm font-medium">
              Fiche « Qui appeler ? »
            </Link>
            {support && (
              <>
                <label className="flex items-center gap-1.5 text-sm">
                  Semaine du
                  <input
                    type="date"
                    defaultValue={reglages.semaine_debut || '2027-01-04'}
                    key={reglages.semaine_debut}
                    onBlur={(e) => e.target.value && e.target.value !== reglages.semaine_debut && agir(() => enregistrerReglage('semaine_debut', e.target.value))}
                    className="rounded-lg border border-[#D8D4CA] bg-white px-2 py-1.5 text-sm"
                  />
                </label>
                <button
                  type="button"
                  disabled={occupe}
                  onClick={preRemplir}
                  title="Place chaque intervenant de l'équipe projet / BLG sur ses agences (onglet Paramètres), du lundi au vendredi"
                  className="rounded-lg border border-[#D8D4CA] bg-white px-3 py-2 text-sm disabled:opacity-50"
                >
                  Pré-remplir depuis les Paramètres
                </button>
              </>
            )}
            <button type="button" onClick={() => window.print()} className="rounded-lg px-4 py-2 text-sm font-medium text-white" style={{ background: VIOLET }}>
              Imprimer
            </button>
          </div>
        </div>
      </div>

      {erreur && <div className="no-print mx-auto mt-4 max-w-[1600px] rounded-xl bg-[#FCE9DF] px-4 py-3 text-sm text-[#A04A22]">{erreur}</div>}

      <div className="zone-impression flex justify-center py-6">
        <div className="feuille relative bg-white shadow-lg" style={{ width: '297mm', height: '210mm', borderRadius: 12 }}>
          <div className="flex h-full flex-col" style={{ padding: '10mm 12mm' }}>
            {/* En-tête */}
            <div className="flex items-end justify-between border-b-2 pb-2" style={{ borderColor: MARINE }}>
              <div>
                <div className="text-[10px] font-semibold uppercase tracking-[0.2em]" style={{ color: VIOLET }}>
                  Démarrage BLG · semaine 1
                </div>
                <div className="text-[26px] font-semibold leading-none" style={{ fontFamily: 'Space Grotesk, sans-serif' }}>
                  Le dispositif d’appui en une page
                </div>
              </div>
              <div className="text-right text-[11px] text-[#5B5A55]">
                du {fmtJour(jours[0])} au {fmtJour(jours[4])}
                <div className="mt-0.5 flex justify-end gap-3">
                  {Object.entries(ORGANISATIONS).map(([k, v]) => (
                    <span key={k} className="flex items-center gap-1">
                      <span className="inline-block h-2 w-2 rounded-full" style={{ background: COULEUR_ORGA[k] }} />
                      {v}
                    </span>
                  ))}
                </div>
              </div>
            </div>

            <div className="mt-3 grid min-h-0 flex-1 gap-4" style={{ gridTemplateColumns: '1.75fr 1fr' }}>
              {/* Qui est où */}
              <section className="flex min-h-0 flex-col">
                <Titre n="1">Qui est où la première semaine</Titre>
                <table className="mt-1.5 w-full table-fixed border-collapse text-[11.5px]">
                  <thead>
                    <tr>
                      <th className="w-[104px] border-b border-[#E2DFD8] py-1 text-left font-semibold text-[#7A776F]">Agence</th>
                      {jours.map((j) => (
                        <th key={j} className="border-b border-[#E2DFD8] py-1 text-left font-semibold text-[#7A776F]">
                          {fmtJour(j)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {LIGNES.map((agence) => (
                      <tr key={agence} className="border-b border-[#EFECE4] align-top">
                        <td className="py-[7px] pr-1 font-semibold" style={{ color: agence === A_DISTANCE ? '#7A776F' : MARINE }}>
                          {agence}
                        </td>
                        {jours.map((jour) => {
                          const gens = dans(jour, agence)
                          const ouverte = cellule?.jour === jour && cellule?.agence === agence
                          return (
                            <td key={jour} className="relative py-[7px] pr-1">
                              <button
                                type="button"
                                disabled={!support}
                                onClick={() => setCellule(ouverte ? null : { jour, agence })}
                                className="flex min-h-[18px] w-full flex-wrap gap-x-1.5 gap-y-0.5 rounded text-left enabled:hover:bg-[#F1EEF9]"
                              >
                                {gens.length === 0 && <span className="text-[#C9C5BB]">—</span>}
                                {gens.map((i) => (
                                  <span key={i.id} className="flex items-center gap-1 whitespace-nowrap">
                                    <span className="inline-block h-1.5 w-1.5 rounded-full" style={{ background: COULEUR_ORGA[i.organisation] }} />
                                    {i.nom}
                                  </span>
                                ))}
                              </button>
                              {ouverte && support && (
                                <div className="no-print absolute left-0 top-full z-20 mt-1 w-56 rounded-xl border border-[#D8D4CA] bg-white p-2 shadow-xl">
                                  <div className="mb-1 text-[11px] font-semibold">
                                    {agence} · {fmtJour(jour)}
                                  </div>
                                  <div className="max-h-56 overflow-y-auto">
                                    {intervenants.map((i) => {
                                      const coche = gens.some((g) => g.id === i.id)
                                      return (
                                        <label key={i.id} className="flex cursor-pointer items-center gap-2 rounded px-1 py-0.5 text-[12px] hover:bg-[#FAF9F5]">
                                          <input
                                            type="checkbox"
                                            checked={coche}
                                            disabled={occupe}
                                            onChange={(e) => agir(() => basculerPresence({ jour, agence, intervenant_id: i.id }, e.target.checked))}
                                          />
                                          <span className="inline-block h-2 w-2 rounded-full" style={{ background: COULEUR_ORGA[i.organisation] }} />
                                          {i.nom}
                                        </label>
                                      )
                                    })}
                                    {intervenants.length === 0 && <div className="text-[11px] text-[#7A776F]">Ajoutez d’abord les intervenants (Paramètres des tickets).</div>}
                                  </div>
                                  <button type="button" onClick={() => setCellule(null)} className="mt-1 w-full rounded bg-[#EFECE4] py-1 text-[11px]">
                                    Fermer
                                  </button>
                                </div>
                              )}
                            </td>
                          )
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div className="mt-1.5 text-[10px] text-[#7A776F]">
                  Téléphones et key users par domaine : fiche « Qui appeler ? » remise dans chaque agence.
                </div>
              </section>

              {/* Colonne droite */}
              <div className="flex min-h-0 flex-col gap-3">
                <section>
                  <Titre n="2">Remonter un problème</Titre>
                  <div className="mt-1.5 grid grid-cols-4 gap-1">
                    {[
                      ['0', 'Je cherche', 'guide BLG, collègue', SAUGE],
                      ['1', 'Référent', 'dans l’agence', VIOLET],
                      ['2', 'Key user', 'du domaine', '#5E8C4A'],
                      ['3', 'Ticket', 'si pas réglé', MARINE],
                    ].map(([n, t, s, c]) => (
                      <div key={n} className="rounded-lg px-2 py-1.5 text-white" style={{ background: c }}>
                        <div className="text-[16px] font-semibold leading-none">{n}</div>
                        <div className="mt-0.5 text-[11px] font-semibold leading-tight">{t}</div>
                        <div className="text-[9px] leading-tight opacity-85">{s}</div>
                      </div>
                    ))}
                  </div>
                  <div className="mt-1.5 rounded-lg px-2.5 py-1.5 text-[11px] leading-snug text-white" style={{ background: ALERTE }}>
                    <b>Bloquant = je ne peux pas servir un client aujourd’hui</b> → appel direct au référent ou à l’équipe projet, puis ticket « bloquant ».
                    Sinon : ticket uniquement.
                  </div>
                  <ul className="mt-1.5 space-y-0.5 text-[10.5px] leading-snug">
                    <li>
                      • <b>Ticket</b> : compagnon › Projet BLG › Démarrage BLG – tickets (30 s, photo ou capture, n° de document).
                    </li>
                    <li>• Routé automatiquement selon le process vers l’équipe projet, BLG ou le key user ; suivi : ouvert → pris en charge → résolu.</li>
                  </ul>
                </section>

                <section className="flex min-h-0 flex-1 flex-col">
                  <Titre n="3">Point quotidien de démarrage</Titre>
                  <div className="mt-1.5 grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 text-[11px]">
                    <span className="text-[#7A776F]">Quand</span>
                    <ChampReglage cle="point_heure" valeur={reglages.point_heure} support={support} vide="horaire à définir" onSauver={(c, v) => agir(() => enregistrerReglage(c, v))} />
                    <span className="text-[#7A776F]">Où</span>
                    <ChampReglage cle="point_lieu" valeur={reglages.point_lieu} support={support} vide="lieu / lien à définir" onSauver={(c, v) => agir(() => enregistrerReglage(c, v))} />
                    <span className="text-[#7A776F]">Qui</span>
                    <ChampReglage cle="point_participants" valeur={reglages.point_participants} support={support} vide="participants à définir" onSauver={(c, v) => agir(() => enregistrerReglage(c, v))} />
                    <span className="text-[#7A776F]">Support</span>
                    <span className="font-medium">écran « Monitoring du démarrage », projeté</span>
                  </div>
                  <div className="mt-1.5 rounded-lg border border-[#E2DFD8] p-2">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-[#7A776F]">Déroulé — 20 minutes</div>
                    <ol className="mt-1 space-y-0.5 text-[10.5px] leading-snug">
                      {[
                        ['2 min', 'Voyants des agences : combien en rouge, orange, vert'],
                        ['5 min', 'Tickets bloquants et non résolus : qui fait quoi, pour quand'],
                        ['5 min', 'Flux du jour vs veille et N-1 : BL et CA, CDC, devis et marge, transferts, réceptions'],
                        ['5 min', 'Agences en rouge : problème système ou besoin de formation ? Météo de l’équipe projet'],
                        ['3 min', 'Décisions et actions, synthèse saisie dans le monitoring'],
                      ].map(([d, t]) => (
                        <li key={t} className="flex gap-2">
                          <span className="w-9 shrink-0 font-semibold tabular-nums" style={{ color: VIOLET }}>
                            {d}
                          </span>
                          <span>{t}</span>
                        </li>
                      ))}
                    </ol>
                  </div>
                  <div className="mt-1.5 text-[10.5px] leading-snug text-[#5B5A55]">
                    <b className="text-[#0B1220]">Avant le point</b> : chaque intervenant saisit la météo de son agence (1 clic + 1 ligne). <b className="text-[#0B1220]">Après</b> : la
                    synthèse du jour reste consultable dans le monitoring.
                  </div>
                </section>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

function Titre({ n, children }: { n: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-1.5">
      <span className="flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-semibold text-white" style={{ background: MARINE }}>
        {n}
      </span>
      <span className="text-[14px] font-semibold" style={{ fontFamily: 'Space Grotesk, sans-serif' }}>
        {children}
      </span>
    </div>
  )
}

function ChampReglage({
  cle,
  valeur,
  support,
  vide,
  onSauver,
}: {
  cle: string
  valeur: string | undefined
  support: boolean
  vide: string
  onSauver: (cle: string, valeur: string) => void
}) {
  if (!support) return <span className="font-medium">{valeur || <span className="text-[#9A978E]">{vide}</span>}</span>
  return (
    <input
      key={valeur}
      defaultValue={valeur || ''}
      placeholder={vide}
      onBlur={(e) => e.target.value.trim() !== (valeur || '') && onSauver(cle, e.target.value)}
      className="w-full rounded border border-transparent px-1 font-medium placeholder:text-[#9A978E] hover:border-[#D8D4CA] focus:border-[#54459F] print:border-0 print:p-0"
    />
  )
}
