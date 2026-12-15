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
 * ÉVOLUTION (11/12/2026) : numéros de l'annuaire lus dans
 * demarrage_carte_telephones ; les éditeurs (demarrage_carte_peut_modifier :
 * Arnaud V., Laure V., Marie-Laure B., Emilie M.) les modifient via
 * « Modifier les numéros » ou en cliquant sur un numéro de la carte.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useAccess } from '@/components/AccessContext'
import { supabase } from '@/lib/supabaseClient'
import {
  CARTE_HAUTEUR,
  CARTE_LARGEUR,
  INTERLOCUTEURS,
  LIEN_TICKET,
  construireCarteQuandCaCoince,
  type TelephonesCarte,
  soulignerInterlocuteurs,
} from '@/lib/demarrageCarte'

const MARRON = '#8A4B14'

export default function CarteQuandCaCoince({ classePolice }: { classePolice: string }) {
  const { rights } = useAccess()
  const svgRef = useRef<SVGSVGElement>(null)
  const cadreRef = useRef<HTMLDivElement>(null)
  const [tels, setTels] = useState<TelephonesCarte>({})
  const [editeur, setEditeur] = useState(false)
  const [saisie, setSaisie] = useState<TelephonesCarte | null>(null)
  const [focus, setFocus] = useState<string | null>(null)
  const [enregistrement, setEnregistrement] = useState(false)
  const [erreur, setErreur] = useState<string | null>(null)
  const contenu = useMemo(() => construireCarteQuandCaCoince(tels), [tels])

  const charger = useCallback(async () => {
    const { data } = await supabase.from('demarrage_carte_telephones').select('interlocuteur, telephone')
    const t: TelephonesCarte = {}
    for (const l of (data ?? []) as Array<{ interlocuteur: string; telephone: string }>) t[l.interlocuteur] = l.telephone
    setTels(t)
  }, [])

  useEffect(() => {
    let actif = true
    void (async () => {
      await charger()
      const { data } = await supabase.rpc('demarrage_carte_peut_modifier')
      if (actif) setEditeur(data === true)
    })()
    return () => {
      actif = false
    }
  }, [charger])

  const ouvrirSaisie = useCallback(
    (nom: string | null) => {
      setErreur(null)
      setFocus(nom)
      setSaisie({ ...tels })
    },
    [tels],
  )

  // Clic sur un numéro de la carte (éditeurs) : saisie de cet interlocuteur.
  const clicCarte = (e: React.MouseEvent) => {
    if (!editeur) return
    const g = (e.target as Element).closest('[data-tel]')
    if (g) ouvrirSaisie(g.getAttribute('data-tel'))
  }

  const enregistrer = async () => {
    if (!saisie) return
    setEnregistrement(true)
    setErreur(null)
    const lignes = INTERLOCUTEURS.filter((i) => (saisie[i.nom] ?? '').trim() !== (tels[i.nom] ?? '').trim()).map((i) => ({
      interlocuteur: i.nom,
      telephone: (saisie[i.nom] ?? '').trim(),
    }))
    if (lignes.length) {
      const { error } = await supabase.from('demarrage_carte_telephones').upsert(lignes, { onConflict: 'interlocuteur' })
      if (error) {
        setErreur(error.message)
        setEnregistrement(false)
        return
      }
    }
    await charger()
    setEnregistrement(false)
    setSaisie(null)
  }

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
        .qcc svg .qcc-n{font-family:var(--font-display),system-ui,sans-serif}
        .qcc-edit svg .qcc-tel{cursor:pointer}
        .qcc-edit svg .qcc-tel:hover text{fill:var(--qcc-proj)}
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
              <Link href="/demarrage-blg/monitoring" className="rounded-full px-4 py-2 text-white" style={{ background: MARRON }}>
                Monitoring
              </Link>
            )}
            {editeur && (
              <button type="button" onClick={() => ouvrirSaisie(null)} className="rounded-full border border-[#2B5D7D] px-4 py-2 text-[#2B5D7D]">
                Modifier les numéros
              </button>
            )}
            <button type="button" onClick={() => window.print()} className="rounded-full border border-[#1F2326] px-4 py-2">
              Imprimer (A4 paysage)
            </button>
          </nav>
        </div>
      </div>

      <div className="px-2 pt-2 sm:px-4">
        <div ref={cadreRef} onClick={clicCarte} className={`qcc-impression mx-auto ${editeur ? 'qcc-edit' : ''} overflow-hidden rounded-lg border border-[#E2DFD8] bg-white`} style={{ height: '80vh' }}>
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

      {saisie && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => !enregistrement && setSaisie(null)}>
          <div className="max-h-[90vh] w-full max-w-xl overflow-auto rounded-xl bg-white p-6 shadow-xl" onClick={(e) => e.stopPropagation()}>
            <h2 className="text-xl font-semibold" style={{ fontFamily: 'var(--font-display), sans-serif' }}>
              Numéros « Qui appeler ? »
            </h2>
            <p className="mt-1 text-sm text-[#596067]">
              Un numéro par interlocuteur support démarrage : il s’affiche sur toutes ses agences. Ligne professionnelle uniquement ; laisser vide pour
              afficher « Tél. __ ».
            </p>
            <div className="mt-4 space-y-3">
              {INTERLOCUTEURS.map((i) => (
                <label key={i.nom} className="grid grid-cols-[1fr_12rem] items-center gap-3">
                  <span>
                    <span className="text-base font-semibold">{i.nom}</span>
                    <span className="block text-xs text-[#596067]">{i.agences.join(', ')}</span>
                  </span>
                  <input
                    type="tel"
                    autoFocus={focus === i.nom}
                    value={saisie[i.nom] ?? ''}
                    onChange={(e) => setSaisie({ ...saisie, [i.nom]: e.target.value })}
                    onKeyDown={(e) => e.key === 'Enter' && void enregistrer()}
                    placeholder="05 00 00 00 00"
                    maxLength={30}
                    className="rounded-lg border border-[#D8D7D0] px-3 py-2 text-base tabular-nums focus:border-[#2B5D7D] focus:outline-none"
                  />
                </label>
              ))}
            </div>
            {erreur && <p className="mt-3 text-sm text-[#C8283F]">Enregistrement impossible : {erreur}</p>}
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" disabled={enregistrement} onClick={() => setSaisie(null)} className="rounded-full bg-[#EFECE4] px-4 py-2 text-sm font-medium">
                Annuler
              </button>
              <button type="button" disabled={enregistrement} onClick={() => void enregistrer()} className="rounded-full px-4 py-2 text-sm font-medium text-white disabled:opacity-60" style={{ background: '#2B5D7D' }}>
                {enregistrement ? 'Enregistrement…' : 'Enregistrer'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
