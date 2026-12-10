'use client'

/**
 * Carte « Quand ça coince » du démarrage BLG, en plein écran (10/12/2026).
 * Entrée du bloc « Démarrage BLG » de l'accueil (/demarrage-blg/carte) :
 * liens en tête vers la création de ticket, les tickets et le monitoring,
 * bouton Imprimer (une page A4 paysage). Dessin : lib/demarrageCarte.ts.
 */

import { useEffect, useMemo, useRef } from 'react'
import Link from 'next/link'
import { useAccess } from '@/components/AccessContext'
import {
  CARTE_HAUTEUR,
  CARTE_LARGEUR,
  LIEN_TICKET,
  construireCarteQuandCaCoince,
  soulignerInterlocuteurs,
} from '@/lib/demarrageCarte'

const MARRON = '#8A4B14'

export default function CarteQuandCaCoince({ classePolice }: { classePolice: string }) {
  const { rights } = useAccess()
  const svgRef = useRef<SVGSVGElement>(null)
  const contenu = useMemo(() => construireCarteQuandCaCoince(), [])

  useEffect(() => {
    const svg = svgRef.current
    if (!svg) return
    soulignerInterlocuteurs(svg)
    let actif = true
    void document.fonts?.ready.then(() => {
      if (actif && svgRef.current) soulignerInterlocuteurs(svgRef.current)
    })
    return () => {
      actif = false
    }
  }, [contenu])

  const support = Boolean(rights.can_demarrage_blg)

  return (
    <div className={`${classePolice} qcc min-h-screen bg-[#F5F3EC] text-[#1F2326] print:bg-white`}>
      <style>{`
        .qcc{--qcc-land:#ffffff;--qcc-pan:#f3f2ec;--qcc-ink:#1f2326;--qcc-mut:#596067;--qcc-line:#d8d7d0;--qcc-proj:#2b5d7d;--qcc-blg:#d69500;--qcc-blgt:#8a5d00;--qcc-red:#c8283f;--qcc-sea:#7d9fb5}
        .qcc svg .qcc-h{font-family:var(--font-caveat),'Caveat',cursive}
        .qcc svg text{paint-order:stroke;stroke:var(--qcc-land);stroke-width:5px;stroke-linejoin:round}
        .qcc svg a:hover text{opacity:.8}
        @page { size: A4 landscape; margin: 6mm; }
        @media print {
          body * { visibility: hidden !important; }
          .qcc-impression, .qcc-impression * { visibility: visible !important; }
          .qcc-impression { position: absolute !important; left: 0 !important; top: 0 !important; width: 285mm !important; padding: 0 !important; margin: 0 !important; box-shadow: none !important; border: 0 !important; }
          .qcc-impression svg { width: 285mm !important; height: auto !important; max-height: 198mm !important; }
          .no-print { display: none !important; }
          body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
        }
      `}</style>

      <div className="no-print sticky top-0 z-10 border-b border-[#E2DFD8] bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-[1800px] flex-wrap items-center justify-between gap-3 px-4 py-2.5 sm:px-6">
          <h1 className="text-lg font-semibold" style={{ fontFamily: 'var(--font-display), sans-serif' }}>
            Démarrage BLG — quand ça coince
          </h1>
          <nav className="flex flex-wrap items-center gap-2 text-sm font-medium">
            <Link href={LIEN_TICKET} className="rounded-full px-4 py-2 text-white" style={{ background: '#2B5D7D' }}>
              Créer un ticket
            </Link>
            <Link href="/demarrage-blg?onglet=tickets" className="rounded-full bg-[#EFECE4] px-4 py-2">
              {support ? 'Tickets' : 'Mes tickets'}
            </Link>
            {support && (
              <>
                <Link href="/demarrage-blg/monitoring" className="rounded-full px-4 py-2 text-white" style={{ background: MARRON }}>
                  Monitoring
                </Link>
                <Link href="/demarrage-blg/recap" className="rounded-full bg-[#EFECE4] px-4 py-2">
                  Récap
                </Link>
                <Link href="/demarrage-blg/fiche" className="rounded-full bg-[#EFECE4] px-4 py-2">
                  Fiche « Qui appeler ? »
                </Link>
              </>
            )}
            <button type="button" onClick={() => window.print()} className="rounded-full border border-[#1F2326] px-4 py-2">
              Imprimer (A4 paysage)
            </button>
          </nav>
        </div>
      </div>

      <div className="mx-auto max-w-[1800px] px-2 py-3 sm:px-4">
        <div className="qcc-impression overflow-x-auto rounded-lg border border-[#E2DFD8] bg-white">
          <svg
            ref={svgRef}
            viewBox={`0 0 ${CARTE_LARGEUR} ${CARTE_HAUTEUR}`}
            role="img"
            aria-label="Carte de la Nouvelle-Aquitaine avec les agences et leur interlocuteur support démarrage, annuaire « Qui appeler ? » et les quatre marches de résolution"
            className="block h-auto w-full min-w-[900px]"
            dangerouslySetInnerHTML={{ __html: contenu }}
          />
        </div>
      </div>
    </div>
  )
}
