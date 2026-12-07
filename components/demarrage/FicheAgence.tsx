'use client'

/**
 * Fiche « Qui appeler ? » recto-verso d'une agence (démarrage BLG, 07/12/2026).
 * Utilisée par app/demarrage-blg/fiche/page.tsx. Format A4 paysage par face.
 */

import { useMemo } from 'react'
import type React from 'react'
import { ORGANISATIONS, type Intervenant, type Process } from '@/lib/demarrageBlg'

const MARINE = '#0B1220'
const VIOLET = '#54459F'
const ALERTE = '#C1683C'
const SAUGE = '#A6A181'

const COULEUR_ORGA: Record<string, string> = { PROJET: VIOLET, BLG: '#2F6F8F', KEY_USER: '#5E8C4A' }

function couvre(i: Intervenant, agence: string) {
  // Sans agence renseignée : intervenant transverse, valable pour toutes.
  return i.agences.length === 0 || i.agences.includes(agence)
}

function Feuille({ children, face }: { children: React.ReactNode; face: string }) {
  return (
    <div className="feuille relative overflow-hidden bg-white shadow-lg" style={{ width: '297mm', height: '210mm', borderRadius: 12 }}>
      <div className="no-print absolute right-3 top-2 text-[10px] uppercase tracking-wider text-[#9A978E]">{face}</div>
      {children}
    </div>
  )
}

export default function FicheAgence({ agence, process, intervenants }: { agence: string; process: Process[]; intervenants: Intervenant[] }) {
  const presents = useMemo(
    () => intervenants.filter((i) => i.organisation !== 'KEY_USER' && i.agences.includes(agence)),
    [intervenants, agence],
  )
  const parDomaine = useMemo(
    () =>
      process
        .filter((p) => p.code !== 'AUTRE')
        .map((p) => {
          const gens = intervenants.filter((i) => i.domaines.includes(p.code) && couvre(i, agence))
          // Key users d'abord, puis équipe projet, puis BLG ; le responsable du process en tête de son groupe.
          const ordre = (i: Intervenant) =>
            (i.organisation === 'KEY_USER' ? 0 : i.organisation === 'PROJET' ? 10 : 20) +
            ((i.email || '').toLowerCase() === (p.responsable_email || '').toLowerCase() ? 0 : 1)
          return { process: p, gens: gens.sort((a, b) => ordre(a) - ordre(b)).slice(0, 3) }
        }),
    [process, intervenants, agence],
  )
  const lienTicket = 'cegeclim-by-a3-c.vercel.app/demarrage-blg'

  return (
    <>
      {/* ============================== RECTO ============================== */}
      <Feuille face="Recto">
        <div className="flex h-full flex-col" style={{ padding: '12mm 14mm' }}>
          <div className="flex items-end justify-between border-b-2 pb-3" style={{ borderColor: MARINE }}>
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-[0.2em]" style={{ color: VIOLET }}>
                Démarrage BLG · à partir du lundi 4 janvier
              </div>
              <div className="mt-1 text-[34px] font-semibold leading-none" style={{ fontFamily: 'Space Grotesk, sans-serif', color: MARINE }}>
                Qui appeler ? <span style={{ color: SAUGE }}>·</span> {agence}
              </div>
            </div>
            <div className="text-right text-[12px] leading-snug text-[#5B5A55]">
              Gardez cette fiche près de votre poste.
              <br />
              Au dos : comment ça marche.
            </div>
          </div>

          <div className="mt-5 grid flex-1 gap-6" style={{ gridTemplateColumns: '0.9fr 1.6fr' }}>
            {/* Présents dans l'agence */}
            <section className="flex flex-col">
              <TitreBloc n="1">Avec vous dans l’agence</TitreBloc>
              <p className="mt-1 text-[12px] text-[#5B5A55]">Votre premier réflexe pour toute question&nbsp;: «&nbsp;comment je fais&nbsp;?&nbsp;»</p>
              <div className="mt-3 flex flex-col gap-2.5">
                {presents.length === 0 && (
                  <div className="rounded-xl border-2 border-dashed border-[#D8D4CA] p-4 text-[13px] text-[#9A978E]">
                    Référent à préciser — nom : ……………………… tél. : ………………………
                  </div>
                )}
                {presents.map((i) => (
                  <div key={i.id} className="rounded-xl p-3.5" style={{ background: '#F1EEF9', borderLeft: `5px solid ${COULEUR_ORGA[i.organisation]}` }}>
                    <div className="flex items-baseline justify-between gap-2">
                      <div className="text-[17px] font-semibold">{i.nom}</div>
                      <div className="text-[10px] font-semibold uppercase tracking-wider" style={{ color: COULEUR_ORGA[i.organisation] }}>
                        {ORGANISATIONS[i.organisation]}
                      </div>
                    </div>
                    <div className="mt-0.5 text-[20px] font-semibold tabular-nums" style={{ color: MARINE }}>
                      {i.telephone || '☎ …………………………'}
                    </div>
                    {i.presence && <div className="mt-0.5 text-[12px] text-[#5B5A55]">Présent : {i.presence}</div>}
                  </div>
                ))}
              </div>

              <div className="mt-auto rounded-xl p-3.5 text-white" style={{ background: ALERTE }}>
                <div className="text-[11px] font-semibold uppercase tracking-wider opacity-90">La règle</div>
                <div className="mt-1 text-[17px] font-semibold leading-snug">
                  Bloquant = je ne peux pas servir un client aujourd’hui.
                </div>
                <div className="mt-1 text-[12px] leading-snug opacity-95">Tout le reste passe par un ticket : on vous rappelle.</div>
              </div>
            </section>

            {/* Key users / domaines */}
            <section className="flex flex-col">
              <TitreBloc n="2">Selon le sujet : vos key users et l’équipe projet</TitreBloc>
              <p className="mt-1 text-[12px] text-[#5B5A55]">Quand votre référent n’a pas la réponse, ou pour une règle de gestion propre au domaine.</p>
              <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2">
                {parDomaine.map(({ process: p, gens }) => (
                  <div key={p.code} className="rounded-lg border border-[#E2DFD8] px-3 py-2">
                    <div className="text-[13px] font-semibold" style={{ color: MARINE }}>
                      {p.libelle}
                    </div>
                    {gens.length === 0 ? (
                      <div className="text-[12px] text-[#9A978E]">Par ticket (routé automatiquement)</div>
                    ) : (
                      <div className="mt-0.5 space-y-0.5">
                        {gens.map((i) => (
                          <div key={i.id} className="flex items-baseline justify-between gap-2 text-[12px]">
                            <span>
                              <span className="mr-1 inline-block h-2 w-2 rounded-full align-middle" style={{ background: COULEUR_ORGA[i.organisation] }} />
                              {i.nom}
                            </span>
                            <span className="font-semibold tabular-nums">{i.telephone || 'par ticket'}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
              <div className="mt-auto flex items-center gap-4 pt-3 text-[11px] text-[#5B5A55]">
                {Object.entries(ORGANISATIONS).map(([k, v]) => (
                  <span key={k} className="flex items-center gap-1">
                    <span className="inline-block h-2 w-2 rounded-full" style={{ background: COULEUR_ORGA[k] }} />
                    {v}
                  </span>
                ))}
              </div>
            </section>
          </div>
        </div>
      </Feuille>

      {/* ============================== VERSO ============================== */}
      <Feuille face="Verso">
        <div className="flex h-full flex-col" style={{ padding: '12mm 14mm' }}>
          <div className="flex items-end justify-between border-b-2 pb-3" style={{ borderColor: MARINE }}>
            <div className="text-[30px] font-semibold leading-none" style={{ fontFamily: 'Space Grotesk, sans-serif' }}>
              Un souci avec BLG ? Suivez les marches.
            </div>
            <div className="text-[12px] text-[#5B5A55]">{agence}</div>
          </div>

          <div className="mt-5 grid grid-cols-4 gap-3">
            {[
              { n: '0', titre: 'Je cherche', quand: '2 minutes', texte: 'Guide BLG dans le compagnon, question à un collègue formé.', couleur: SAUGE },
              { n: '1', titre: 'Mon référent', quand: 'dans l’agence', texte: 'Toute question d’usage : « comment je fais ? ».', couleur: VIOLET },
              { n: '2', titre: 'Le key user', quand: 'du domaine', texte: 'Règle de gestion, cas métier particulier.', couleur: '#5E8C4A' },
              { n: '3', titre: 'Le ticket', quand: 'si pas réglé', texte: 'Droits, anomalie, donnée fausse : l’équipe projet ou BLG prend la suite.', couleur: MARINE },
            ].map((m, idx) => (
              <div key={m.n} className="flex flex-col rounded-xl p-4 text-white" style={{ background: m.couleur, marginTop: `${(3 - idx) * 6}mm` }}>
                <div className="text-[40px] font-semibold leading-none opacity-90" style={{ fontFamily: 'Space Grotesk, sans-serif' }}>
                  {m.n}
                </div>
                <div className="mt-2 text-[18px] font-semibold">{m.titre}</div>
                <div className="text-[11px] uppercase tracking-wider opacity-80">{m.quand}</div>
                <div className="mt-2 text-[13px] leading-snug">{m.texte}</div>
              </div>
            ))}
          </div>

          <div className="mt-5 grid flex-1 grid-cols-3 gap-5">
            <section>
              <TitreBloc n="!">Bloquant : appel direct</TitreBloc>
              <p className="mt-2 text-[13px] leading-snug">
                Je ne peux <b>ni livrer, ni facturer, ni réceptionner</b>, et un client attend : j’appelle directement mon référent ou l’équipe projet, puis je crée le
                ticket en cochant « bloquant ».
              </p>
              <p className="mt-2 text-[13px] leading-snug text-[#5B5A55]">
                Pas bloquant ? Pas d’appel : un ticket. On vous répond dans la journée, et le téléphone reste libre pour les urgences.
              </p>
            </section>
            <section>
              <TitreBloc n="✓">Ce qu’on attend de vous</TitreBloc>
              <ul className="mt-2 space-y-1.5 text-[13px] leading-snug">
                <li>• Notez le <b>n° de document</b> (devis, CDC, BL, article).</li>
                <li>• Faites une <b>capture d’écran</b> ou une photo du message.</li>
                <li>• Dites ce que vous vouliez faire et ce qui s’est passé.</li>
                <li>• Un problème = un ticket.</li>
                <li>• Si vous trouvez la solution, dites-le : elle servira aux autres.</li>
              </ul>
            </section>
            <section className="flex flex-col">
              <TitreBloc n="→">Créer un ticket en 30 secondes</TitreBloc>
              <div className="mt-2 rounded-xl p-3.5" style={{ background: '#F1EEF9' }}>
                <div className="text-[12px] text-[#5B5A55]">Dans le compagnon : Projet BLG › Démarrage BLG – tickets</div>
                <div className="mt-1 break-all text-[15px] font-semibold" style={{ color: VIOLET }}>
                  {lienTicket}
                </div>
                <ol className="mt-2 space-y-0.5 text-[12px]">
                  <li>1. Mon agence · type de problème · bloquant ?</li>
                  <li>2. Le process concerné</li>
                  <li>3. Ce qui se passe + photo / capture (Ctrl+V)</li>
                </ol>
              </div>
              <p className="mt-2 text-[12px] text-[#5B5A55]">Vous suivez vos tickets au même endroit : pris en charge, résolu, solution apportée.</p>
            </section>
          </div>

          <div className="mt-3 border-t border-[#E2DFD8] pt-2 text-[11px] text-[#9A978E]">
            Chaque jour, l’équipe projet fait le point avec la direction à partir de vos tickets : plus ils sont précis, plus vite on corrige.
          </div>
        </div>
      </Feuille>
    </>
  )
}

function TitreBloc({ n, children }: { n: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-2">
      <span className="flex h-6 w-6 items-center justify-center rounded-full text-[12px] font-semibold text-white" style={{ background: MARINE }}>
        {n}
      </span>
      <span className="text-[16px] font-semibold" style={{ fontFamily: 'Space Grotesk, sans-serif' }}>
        {children}
      </span>
    </div>
  )
}
