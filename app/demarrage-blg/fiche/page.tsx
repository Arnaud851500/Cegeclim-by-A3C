'use client'

/**
 * Démarrage BLG — fiche « Qui appeler ? » (/demarrage-blg/fiche). Créée le 07/12/2026.
 * Carte recto-verso par agence, à imprimer et à distribuer avant le 4 janvier.
 *
 * Recto : qui est là pour moi — référents présents dans l'agence (équipe
 *   projet, BLG), key users et responsables par domaine, avec téléphones.
 * Verso : comment ça marche — l'escalade en 4 niveaux, la règle du
 *   « bloquant », ce qui est attendu de chacun, le ticket démarrage.
 *
 * Données : demarrage_intervenants et demarrage_process (onglet Paramètres
 * de /demarrage-blg). « Toutes les agences » imprime une fiche par agence.
 * Impression : A4 paysage, recto puis verso (impression recto-verso, bord court).
 */

import { useEffect, useState } from 'react'
import Link from 'next/link'
import FicheAgence from '@/components/demarrage/FicheAgence'
import {
  AGENCES_DEMARRAGE,
  chargerIntervenants,
  chargerProcess,
  messageErreur,
  type Intervenant,
  type Process,
} from '@/lib/demarrageBlg'

const VIOLET = '#54459F'
const TOUTES = '__TOUTES__'

export default function FicheDemarragePage() {
  const [process, setProcess] = useState<Process[]>([])
  const [intervenants, setIntervenants] = useState<Intervenant[]>([])
  const [agence, setAgence] = useState<string>(AGENCES_DEMARRAGE[0])
  const [erreur, setErreur] = useState<string | null>(null)

  useEffect(() => {
    Promise.all([chargerProcess(), chargerIntervenants()])
      .then(([p, i]) => {
        setProcess(p.filter((x) => x.actif))
        setIntervenants(i.filter((x) => x.actif))
      })
      .catch((e) => setErreur(messageErreur(e)))
  }, [])

  const agences = agence === TOUTES ? [...AGENCES_DEMARRAGE] : [agence]

  return (
    <div className="min-h-screen bg-[#F5F3EC] text-[#0B1220] print:bg-white">
      <style>{`
        @page { size: A4 landscape; margin: 0; }
        @media print {
          /* Seules les fiches s'impriment, quel que soit le cadre de l'application autour. */
          body * { visibility: hidden !important; }
          .zone-impression, .zone-impression * { visibility: visible !important; }
          .zone-impression { position: absolute !important; left: 0 !important; top: 0 !important; display: block !important; padding: 0 !important; }
          .no-print { display: none !important; }
          .feuille { box-shadow: none !important; margin: 0 !important; border-radius: 0 !important; break-after: page; page-break-after: always; }
          body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
        }
      `}</style>

      <div className="no-print border-b border-[#E2DFD8] bg-white">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-end justify-between gap-3 px-4 py-3 sm:px-6">
          <div>
            <div className="text-xs font-semibold uppercase tracking-wider text-[#54459F]">Projet BLG · Démarrage du 4 janvier</div>
            <h1 className="mt-0.5 text-xl font-semibold" style={{ fontFamily: 'Space Grotesk, sans-serif' }}>
              Fiche « Qui appeler ? » — recto-verso par agence
            </h1>
            <p className="text-sm text-[#5B5A55]">
              Contenu tiré des intervenants et des responsables saisis dans l’onglet Paramètres des tickets. Impression A4 paysage, recto-verso bord court.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Link href="/demarrage-blg" className="rounded-full bg-[#EFECE4] px-4 py-2 text-sm font-medium">
              Tickets
            </Link>
            <select value={agence} onChange={(e) => setAgence(e.target.value)} className="rounded-lg border border-[#D8D4CA] bg-white px-3 py-2 text-sm">
              {AGENCES_DEMARRAGE.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
              <option value={TOUTES}>Toutes les agences (une fiche chacune)</option>
            </select>
            <button type="button" onClick={() => window.print()} className="rounded-lg px-4 py-2 text-sm font-medium text-white" style={{ background: VIOLET }}>
              Imprimer
            </button>
          </div>
        </div>
      </div>

      {erreur && <div className="no-print mx-auto mt-4 max-w-[1600px] rounded-xl bg-[#FCE9DF] px-4 py-3 text-sm text-[#A04A22]">{erreur}</div>}

      <div className="zone-impression flex flex-col items-center gap-6 py-6">
        {agences.map((a) => (
          <FicheAgence key={a} agence={a} process={process} intervenants={intervenants} />
        ))}
      </div>
    </div>
  )
}
