'use client'

/**
 * Carte « Quand ça coince » du démarrage BLG, en plein écran (10/12/2026).
 * Entrée du bloc « Démarrage BLG » de l'accueil (/demarrage-blg/carte) :
 * liens en tête vers la création de ticket, les tickets et le monitoring,
 * bouton Imprimer (une page A4 paysage). Dessin : lib/demarrageCarte.ts.
 * Écran : la carte tient dans la hauteur de la fenêtre (pas de défilement).
 * Impression : seule la carte est gardée (le reste de la page est retiré du
 * flux, pas seulement masqué, sinon il produit une 2e feuille) et elle
 * remplit la feuille, le dessin ayant les proportions d'un A4 paysage.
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
  const cadreRef = useRef<HTMLDivElement>(null)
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

  // Le cadre occupe la hauteur restante de la fenêtre sous le bandeau.
  useEffect(() => {
    const ajuster = () => {
      const cadre = cadreRef.current
      if (!cadre) return
      const haut = cadre.getBoundingClientRect().top
      cadre.style.height = `${Math.max(320, window.innerHeight - haut - 12)}px`
    }
    ajuster()
    window.addEventListener('resize', ajuster)
    return () => window.removeEventListener('resize', ajuster)
  }, [])

  const support = Boolean(rights.can_demarrage_blg)

  return (
    <div className={`${classePolice} qcc min-h-screen bg-[#F5F3EC] text-[#1F2326] print:bg-white`}>
      <style>{`
        .qcc{--qcc-land:#ffffff;--qcc-pan:#f3f2ec;--qcc-ink:#1f2326;--qcc-mut:#596067;--qcc-line:#d8d7d0;--qcc-proj:#2b5d7d;--qcc-blg:#d69500;--qcc-blgt:#8a5d00;--qcc-red:#c8283f;--qcc-sea:#7d9fb5}
        .qcc svg .qcc-h{font-family:var(--font-caveat),'Caveat',cursive}
        .qcc svg text{paint-order:stroke;stroke:var(--qcc-land);stroke-width:5px;stroke-linejoin:round}
        .qcc svg a:hover text{opacity:.8}
        @page { size: A4 landscape; margin: 5mm; }
        @media print {
          /* Tout ce qui n'est ni la carte ni un de ses parents sort du flux. */
          body *:not(:has(.qcc-impression)):not(.qcc-impression):not(.qcc-impression *) { display: none !important; }
          html, body, *:has(.qcc-impression) { margin: 0 !important; padding: 0 !important; border: 0 !important; min-height: 0 !important; height: auto !important; max-width: none !important; overflow: visible !important; position: static !important; background: #fff !important; box-shadow: none !important; transform: none !important; }
          .qcc-impression { display: block !important; width: 287mm !important; height: 200mm !important; margin: 0 !important; padding: 0 !important; border: 0 !important; border-radius: 0 !important; overflow: hidden !important; break-inside: avoid; }
          .qcc-impression svg { width: 287mm !important; height: 200mm !important; }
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

      <div className="px-2 pt-2 sm:px-4">
        <div ref={cadreRef} className="qcc-impression mx-auto overflow-hidden rounded-lg border border-[#E2DFD8] bg-white" style={{ height: '80vh' }}>
          <svg
            ref={svgRef}
            viewBox={`0 0 ${CARTE_LARGEUR} ${CARTE_HAUTEUR}`}
            role="img"
            aria-label="Carte de la Nouvelle-Aquitaine avec les agences et leur interlocuteur support démarrage, annuaire « Qui appeler ? » et les quatre marches de résolution"
            preserveAspectRatio="xMidYMid meet"
            className="block h-full w-full"
            dangerouslySetInnerHTML={{ __html: contenu }}
          />
        </div>
      </div>
    </div>
  )
}
