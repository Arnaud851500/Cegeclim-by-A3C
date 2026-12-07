'use client'

/**
 * components/inventaire/CorrectionsFinales.tsx — « Corrections finales » (01/12/2026, demande d'Arnaud)
 * ---------------------------------------------------------------------------
 * Ouvert depuis le détail d'un dépôt dans l'écran de pilotage (/stock/inventaire), avant la
 * validation finale : liste globale des références de la liste du dépôt (recomptées ou non),
 * clic sur une référence → saisie de la quantité finale + motif obligatoire.
 *
 * RPC inv_corriger (supabase/migrations/20261201_inventaire_corrections_finales.sql) :
 *  - la quantité corrigée remplace le dernier comptage (écart, suivi, PDF, export Excel SAGE) ;
 *  - écart restant → décision « validé » avec le motif en commentaire, sinon pas de décision ;
 *  - quantité vide + « Retirer la correction » → retour au dernier comptage, écart à décider ;
 *  - refusé si le dépôt est validé ou si la référence est en cours de recomptage.
 *
 * 03/12/2026 : « ＋ Ajouter une référence » (RPC inv_pilotage_ajouter_reference, migration 20261203) :
 * référence SAGE absente de la liste, ajoutée hors liste ; avec quantité finale + motif → correction
 * finale immédiate ; sans quantité pendant un 2e / 3e comptage → comptée par l'agence dans le comptage
 * en cours. En analyse, la quantité est obligatoire ; pendant le 1er comptage, l'agence l'ajoute elle-même.
 *
 * 07/12/2026 : « Supprimer cette référence ajoutée » sur une ligne hors liste jamais comptée
 * (RPC inv_pilotage_supprimer_ajout, migration 20261207) ; elle peut ensuite être rajoutée.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '@/lib/supabaseClient'
import { fmtDateHeure, fmtEuro, fmtQte, messageErreur, n0, type InvDepot, type LignePilotage } from '@/lib/inventaire'

type Props = {
  depot: InvDepot & { lignes: LignePilotage[] }
  onFermer: () => void
  onEnregistre: () => void | Promise<void>
}

const MAX_LIGNES = 300

function qteComptee(l: LignePilotage): number | null {
  return l.nb_comptages >= 3 ? l.q3 : l.nb_comptages === 2 ? l.q2 : l.q1
}

function parseQte(s: string): number | null {
  const t = s.replace(/\s/g, '').replace(',', '.')
  if (t === '') return null
  const n = Number(t)
  return Number.isFinite(n) ? n : NaN
}

export default function CorrectionsFinales({ depot, onFermer, onEnregistre }: Props) {
  const [recherche, setRecherche] = useState('')
  const [seulementCorrigees, setSeulementCorrigees] = useState(false)
  const [edition, setEdition] = useState<number | null>(null)
  const [qte, setQte] = useState('')
  const [motif, setMotif] = useState('')
  const [occupe, setOccupe] = useState(false)
  const [erreur, setErreur] = useState<string | null>(null)
  const [info, setInfo] = useState<string | null>(null)
  // Ajout d'une référence absente de la liste (03/12/2026)
  const [ajoutOuvert, setAjoutOuvert] = useState(false)
  const [ajoutRef, setAjoutRef] = useState('')
  const [ajoutQte, setAjoutQte] = useState('')
  const [ajoutMotif, setAjoutMotif] = useState('')
  const refRecherche = useRef<HTMLInputElement>(null)
  const refQte = useRef<HTMLInputElement>(null)

  useEffect(() => { refRecherche.current?.focus() }, [])
  useEffect(() => { if (edition !== null) refQte.current?.focus() }, [edition])

  const enRecomptage = (l: LignePilotage) => depot.statut === 'comptage' && l.nb_comptages >= depot.comptage_courant
  const bloque = depot.statut === 'valide' || depot.statut === 'preparation'
  const nbCorrigees = depot.lignes.filter((l) => l.qcorr !== null && l.qcorr !== undefined).length

  const lignes = useMemo(() => {
    const q = recherche.trim().toUpperCase()
    const mots = q.split(/\s+/).filter(Boolean)
    return depot.lignes
      .filter((l) => !seulementCorrigees || (l.qcorr !== null && l.qcorr !== undefined))
      .filter((l) => {
        if (!mots.length) return true
        const txt = [l.reference, l.ref_fournisseur, l.designation, l.famille, l.fournisseur_nom].map((x) => x || '').join(' ').toUpperCase()
        return mots.every((m) => txt.includes(m))
      })
      .sort((a, b) => Number(!!b.transit) - Number(!!a.transit) || a.reference.localeCompare(b.reference))
  }, [depot.lignes, recherche, seulementCorrigees])

  function ouvrir(l: LignePilotage) {
    if (bloque || enRecomptage(l)) return
    setEdition(l.id)
    setQte(l.qcorr !== null && l.qcorr !== undefined ? String(l.qcorr).replace('.', ',') : '')
    setMotif(l.com_corr || '')
    setErreur(null)
  }

  const ajoutPossible = depot.statut === 'analyse' || (depot.statut === 'comptage' && depot.comptage_courant > 1)

  async function ajouterReference() {
    const ref = ajoutRef.trim().toUpperCase()
    if (!ref) { setErreur('Saisissez la référence à ajouter.'); return }
    const v = parseQte(ajoutQte)
    if (Number.isNaN(v)) { setErreur('Quantité invalide.'); return }
    if (depot.statut === 'analyse' && v === null) { setErreur('Saisissez la quantité finale de la référence ajoutée.'); return }
    if (v !== null && !ajoutMotif.trim()) { setErreur('Indiquez le motif de l’ajout.'); return }
    setOccupe(true); setErreur(null); setInfo(null)
    const { error } = await supabase.rpc('inv_pilotage_ajouter_reference', {
      p_inv_depot_id: depot.id, p_reference: ref, p_qte: v, p_commentaire: v === null ? null : ajoutMotif.trim(),
    })
    setOccupe(false)
    if (error) { setErreur(messageErreur(error)); return }
    setInfo(v === null
      ? `${ref} ajoutée à la liste : l’agence la compte dans le ${depot.comptage_courant}e comptage en cours.`
      : `${ref} ajoutée avec une quantité finale de ${fmtQte(v)}.`)
    setAjoutRef(''); setAjoutQte(''); setAjoutMotif(''); setAjoutOuvert(false)
    setRecherche(ref)
    await onEnregistre()
  }

  const [confirmSuppr, setConfirmSuppr] = useState<number | null>(null)
  const supprimable = (l: LignePilotage) => !!l.hors_liste && l.q1 === null && l.q2 === null && l.q3 === null

  async function supprimerAjout(l: LignePilotage) {
    if (confirmSuppr !== l.id) { setConfirmSuppr(l.id); return }
    setOccupe(true); setErreur(null); setInfo(null)
    const { error } = await supabase.rpc('inv_pilotage_supprimer_ajout', { p_ligne_id: l.id })
    setOccupe(false); setConfirmSuppr(null)
    if (error) { setErreur(messageErreur(error)); return }
    setInfo(`${l.reference} supprimée de la liste. Vous pouvez la rajouter avec « ＋ Ajouter une référence ».`)
    setEdition(null); setQte(''); setMotif('')
    await onEnregistre()
  }

  async function enregistrer(l: LignePilotage, retirer = false) {
    const v = retirer ? null : parseQte(qte)
    if (!retirer) {
      if (v === null || Number.isNaN(v)) { setErreur('Saisissez la quantité finale.'); return }
      if (v < 0) { setErreur('La quantité ne peut pas être négative.'); return }
      if (!motif.trim()) { setErreur('Indiquez le motif de la correction.'); return }
    }
    setOccupe(true); setErreur(null); setInfo(null)
    const { error } = await supabase.rpc('inv_corriger', { p_ligne_id: l.id, p_qte: v, p_commentaire: retirer ? null : motif.trim() })
    setOccupe(false)
    if (error) { setErreur(messageErreur(error)); return }
    setInfo(retirer
      ? `${l.reference} : correction retirée, la ligne revient à son dernier comptage.`
      : `${l.reference} : quantité finale ${fmtQte(v)} enregistrée (théorique ${fmtQte(l.qte_theorique)}).`)
    setEdition(null); setQte(''); setMotif('')
    await onEnregistre()
    refRecherche.current?.focus()
  }

  const ctl = 'h-9 rounded-lg border border-[#E5E1D8] bg-white px-2.5 text-[13px] outline-none focus:border-[#B4761A]'
  const btn = 'h-9 rounded-lg border border-[#E5E1D8] bg-white px-3 text-[12.5px] font-bold text-[#3A362E] hover:bg-[#F4F3F0] disabled:opacity-40'
  const btnNoir = 'h-9 rounded-lg bg-[#111820] px-3 text-[12.5px] font-bold text-white disabled:opacity-40'

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={onFermer}>
      <div className="flex max-h-[92vh] w-full max-w-[1150px] flex-col rounded-xl bg-white shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#EFECE4] px-5 py-3">
          <div>
            <h2 className="text-[17px] font-bold">✎ Corrections finales — {depot.depot_libelle}</h2>
            <p className="mt-0.5 max-w-[800px] text-[12px] text-[#8A8474]">
              Toutes les références de la liste, recomptées ou non. Cliquez sur une référence pour saisir sa quantité finale :
              elle remplace le dernier comptage dans l’écart et l’export SAGE, et l’écart restant est validé avec le motif.
            </p>
          </div>
          <button type="button" className={btn} onClick={onFermer}>✕</button>
        </div>

        <div className="flex flex-wrap items-center gap-2 border-b border-[#EFECE4] bg-[#FAF8F3] px-5 py-2">
          <input ref={refRecherche} value={recherche} onChange={(e) => setRecherche(e.target.value)}
            placeholder="Réf. CEGECLIM, réf. fournisseur, désignation…" className={`${ctl} w-80`} />
          <div className="flex overflow-hidden rounded-lg border border-[#E5E1D8]">
            <button type="button" onClick={() => setSeulementCorrigees(false)}
              className={`h-9 px-2.5 text-[12px] font-bold ${!seulementCorrigees ? 'bg-[#111820] text-white' : 'bg-white text-[#3A362E]'}`}>Toute la liste ({depot.lignes.length})</button>
            <button type="button" onClick={() => setSeulementCorrigees(true)}
              className={`h-9 px-2.5 text-[12px] font-bold ${seulementCorrigees ? 'bg-[#111820] text-white' : 'bg-white text-[#3A362E]'}`}>Corrigées ({nbCorrigees})</button>
          </div>
          <span className="text-[12px] text-[#8A8474]">{lignes.length} référence(s){lignes.length > MAX_LIGNES ? ` · ${MAX_LIGNES} premières affichées, affinez la recherche` : ''}</span>
          {ajoutPossible && (
            <button type="button" className={`${btn} ml-auto border-[#CFC3E6] text-[#7A5EA8]`} onClick={() => { setAjoutOuvert((v) => !v); setErreur(null) }}>
              ＋ Ajouter une référence
            </button>
          )}
        </div>

        {ajoutOuvert && ajoutPossible && (
          <form className="flex flex-wrap items-end gap-2 border-b border-[#EFECE4] bg-[#F5F2FB] px-5 py-3" onSubmit={(e) => { e.preventDefault(); void ajouterReference() }}>
            <label className="text-[11px] font-bold uppercase tracking-wide text-[#8A8474]">Référence CEGECLIM
              <input value={ajoutRef} onChange={(e) => setAjoutRef(e.target.value)} autoFocus placeholder="Réf. SAGE"
                className={`${ctl} mt-1 block w-48 font-bold uppercase`} />
            </label>
            <label className="text-[11px] font-bold uppercase tracking-wide text-[#8A8474]">Quantité finale{depot.statut === 'analyse' ? '' : ' (facultative)'}
              <input value={ajoutQte} onChange={(e) => setAjoutQte(e.target.value)} inputMode="decimal"
                className={`${ctl} mt-1 block w-28 text-right font-bold`} />
            </label>
            <label className="min-w-[260px] flex-1 text-[11px] font-bold uppercase tracking-wide text-[#8A8474]">Motif {depot.statut === 'analyse' ? '(obligatoire)' : '(obligatoire avec une quantité)'}
              <input value={ajoutMotif} onChange={(e) => setAjoutMotif(e.target.value)} maxLength={300} placeholder="Ex. : référence oubliée, trouvée en réserve"
                className={`${ctl} mt-1 block w-full font-normal normal-case`} />
            </label>
            <button type="submit" className={btnNoir} disabled={occupe}>{occupe ? '…' : 'Ajouter'}</button>
            <button type="button" className={btn} disabled={occupe} onClick={() => setAjoutOuvert(false)}>Annuler</button>
            <p className="w-full text-[11.5px] text-[#5E5A44]">
              {depot.statut === 'analyse'
                ? 'La référence est ajoutée hors liste avec sa quantité finale ; stock théorique 0 (absente de la liste à la photo de l’inventaire), l’écart apparaît dans les écarts du dépôt.'
                : `Sans quantité, l’agence la compte dans le ${depot.comptage_courant}e comptage en cours ; avec une quantité, elle est directement retenue.`}
            </p>
          </form>
        )}

        {bloque && (
          <div className="mx-5 mt-3 rounded-lg border border-[#F0D4A6] bg-[#FDF3E3] px-3 py-2 text-[12.5px] font-semibold text-[#96600F]">
            {depot.statut === 'valide' ? 'Inventaire du dépôt validé : annulez la validation pour faire une correction finale.' : 'Le comptage de ce dépôt n’a pas commencé.'}
          </div>
        )}
        {erreur && <div className="mx-5 mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[12.5px] font-semibold text-red-800">{erreur}</div>}
        {info && !erreur && <div className="mx-5 mt-3 rounded-lg border border-[#BFE0C1] bg-[#E9F5EA] px-3 py-2 text-[12.5px] font-semibold text-[#2F6F33]">{info}</div>}

        <div className="min-h-0 flex-1 overflow-auto px-5 py-2">
          <table className="w-full border-collapse text-[12.5px]">
            <thead className="sticky top-0 bg-white text-left text-[10.5px] font-bold uppercase tracking-wide text-[#8A8474] shadow-[0_1px_0_#E5E1D8]">
              <tr>
                <th className="px-2 py-2">Réf. CEGECLIM</th><th className="px-2 py-2">Réf. fournisseur</th><th className="px-2 py-2">Désignation</th>
                <th className="px-2 py-2 text-right">Théo.</th><th className="px-2 py-2 text-right">Compté</th>
                <th className="px-2 py-2 text-right">Qté finale</th><th className="px-2 py-2 text-right">Écart</th><th className="px-2 py-2 text-right">Valeur écart</th>
                <th className="px-2 py-2">Correction</th>
              </tr>
            </thead>
            <tbody>
              {lignes.slice(0, MAX_LIGNES).map((l) => {
                const corrigee = l.qcorr !== null && l.qcorr !== undefined
                const recompte = enRecomptage(l)
                const ouverte = edition === l.id
                const vSaisie = parseQte(qte)
                const apercu = ouverte && vSaisie !== null && !Number.isNaN(vSaisie) ? vSaisie : null
                return (
                  <React.Fragment key={l.id}>
                    <tr onClick={() => (ouverte ? null : ouvrir(l))}
                      className={`border-t border-[#EFECE4] ${recompte || bloque ? 'text-[#8A8474]' : 'cursor-pointer hover:bg-[#FAF8F3]'} ${ouverte ? 'bg-[#FDF3E3]' : corrigee ? 'bg-[#F5F2FB]' : ''}`}>
                      <td className="whitespace-nowrap px-2 py-1.5 font-bold">
                        {l.reference}
                        {l.transit && <span className="ml-1 rounded bg-[#E8F0FB] px-1 text-[10px] font-bold text-[#1D4F91]">transit</span>}
                        {l.hors_liste && <span className="ml-1 rounded bg-[#FDF3E3] px-1 text-[10px] font-bold text-[#96600F]">hors liste</span>}
                      </td>
                      <td className="whitespace-nowrap px-2 py-1.5 text-[#5E5A44]">{l.ref_fournisseur || '—'}</td>
                      <td className="max-w-[300px] truncate px-2 py-1.5" title={l.designation || ''}>{l.designation}</td>
                      <td className="px-2 py-1.5 text-right">{fmtQte(l.qte_theorique)}</td>
                      <td className="px-2 py-1.5 text-right">{recompte ? <span className="text-[#1D4F91]">en recomptage</span> : fmtQte(corrigee ? l.qcorr_avant : qteComptee(l))}{l.nb_comptages > 1 && !recompte ? <span className="ml-1 text-[10px] text-[#8A8474]">C{l.nb_comptages}</span> : null}</td>
                      <td className={`px-2 py-1.5 text-right font-bold ${corrigee ? 'text-[#7A5EA8]' : ''}`}>{recompte ? '…' : fmtQte(l.qte_finale)}</td>
                      <td className={`px-2 py-1.5 text-right font-bold ${n0(l.ecart) < 0 ? 'text-[#B42318]' : n0(l.ecart) > 0 ? 'text-[#2F6F33]' : 'text-[#8A8474]'}`}>
                        {recompte || l.ecart === null ? '—' : `${n0(l.ecart) > 0 ? '+' : ''}${fmtQte(l.ecart)}`}
                      </td>
                      <td className="whitespace-nowrap px-2 py-1.5 text-right">{recompte || l.valeur_ecart === null ? '—' : fmtEuro(l.valeur_ecart, 2)}</td>
                      <td className="max-w-[260px] truncate px-2 py-1.5 text-[#5E5A44]" title={corrigee ? `${l.com_corr} · ${l.corr_par} · ${fmtDateHeure(l.corr_le)}` : undefined}>
                        {corrigee ? <span><span className="font-bold text-[#7A5EA8]">✎</span> {l.com_corr}</span> : recompte || bloque ? '' : <span className="text-[#96600F]">Corriger ›</span>}
                      </td>
                    </tr>
                    {ouverte && (
                      <tr className="bg-[#FDF3E3]">
                        <td colSpan={9} className="px-2 pb-3 pt-1">
                          <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); void enregistrer(l) }}>
                            <label className="text-[11px] font-bold uppercase tracking-wide text-[#8A8474]">Quantité finale
                              <input ref={refQte} value={qte} onChange={(e) => setQte(e.target.value)} inputMode="decimal"
                                className={`${ctl} mt-1 block w-28 text-right text-[15px] font-bold`} />
                            </label>
                            <label className="min-w-[280px] flex-1 text-[11px] font-bold uppercase tracking-wide text-[#8A8474]">Motif (obligatoire)
                              <input value={motif} onChange={(e) => setMotif(e.target.value)} maxLength={300}
                                placeholder="Ex. : 2 pièces retrouvées en réserve, info agence du 01/12"
                                className={`${ctl} mt-1 block w-full font-normal normal-case`} />
                            </label>
                            <div className="pb-0.5 text-[12px] text-[#5E5A44]">
                              {apercu !== null ? <>écart {apercu - n0(l.qte_theorique) > 0 ? '+' : ''}{fmtQte(apercu - n0(l.qte_theorique))} · {fmtEuro((apercu - n0(l.qte_theorique)) * n0(l.pump), 2)}</> : `PUMP ${fmtEuro(l.pump, 2)}`}
                            </div>
                            <button type="submit" className={btnNoir} disabled={occupe}>{occupe ? '…' : 'Enregistrer'}</button>
                            {corrigee && <button type="button" className={`${btn} text-[#B42318]`} disabled={occupe} onClick={() => void enregistrer(l, true)}>Retirer la correction</button>}
                            {supprimable(l) && (
                              <button type="button" disabled={occupe} onClick={() => void supprimerAjout(l)}
                                className={confirmSuppr === l.id ? 'h-9 rounded-lg bg-[#B42318] px-3 text-[12.5px] font-bold text-white' : `${btn} text-[#B42318]`}
                                title="Référence ajoutée hors liste et jamais comptée par l’agence : supprimée de la liste (elle peut être rajoutée ensuite)">
                                {confirmSuppr === l.id ? 'Confirmer la suppression' : '🗑 Supprimer cette référence ajoutée'}
                              </button>
                            )}
                            <button type="button" className={btn} disabled={occupe} onClick={() => { setEdition(null); setErreur(null); setConfirmSuppr(null) }}>Annuler</button>
                          </form>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                )
              })}
              {lignes.length === 0 && <tr><td colSpan={9} className="px-3 py-8 text-center text-[#8A8474]">Aucune référence.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
