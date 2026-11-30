'use client'

// Import des dossiers d'aides CEE depuis l'export CSV Notion (30/11/2026).
//
// 1. Dépôt du fichier CSV « Dossiers Aides … _all.csv » : lecture et
//    aperçu dans le navigateur (lib/financementImportNotion.ts).
// 2. Option « Supprimer tous les dossiers en base avant l'import »
//    (administrateur uniquement, contrôle côté base) : contrôles, pièces,
//    valeurs et historique des dossiers supprimés le sont aussi.
// 3. RPC cee_import_dossiers : création des dossiers (statut CEGECLIM repris
//    du statut Notion, caractéristiques en source « saisie », pièces jointes
//    marquées reçues), puis relecture de l'échéance exceptionnelle dans la
//    facture CEGECLIM quand elle est connue.

import { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabaseClient'
import { useAccess } from '@/components/AccessContext'
import { lireCsvNotion, type ResultatLecture } from '@/lib/financementImportNotion'

type ResultatImport = { supprimes: number; crees: number; echeances_exceptionnelles: number; erreurs: Array<{ beneficiaire: string; erreur: string }> }

const STATUT_LIBELLE: Record<string, string> = {
  s00: '0 · Cadre de contribution à générer',
  s01: '1 · Cadre de contribution envoyé',
  s02: '2 · Avant travaux – à compléter',
  s03: '3 · Avant travaux déposé',
  s04: '4 · Retours DRAPO à corriger',
  s05: '5 · Corrections apportées',
  s06: '6 · Validation avant travaux',
  s07: '7 · Après travaux – à compléter',
  s08: '8 · Après travaux déposé',
  s09: '9 · Retours DRAPO à corriger',
  s10: '10 · Corrections apportées',
  s11: '11 · En attente signature AH',
  s12: '12 · Attente visite COFRAC',
  s13: '13 · COFRAC insatisfaisant',
  s14: '14 · COFRAC validé',
  s15: '15 · Prime versée',
  devis_ko: 'Devis KO',
  prime_rejetee: 'Prime rejetée',
}

export default function ImportDossiersCeePage() {
  const router = useRouter()
  const { rights, loading: accessLoading } = useAccess()

  const [accesAccorde, setAccesAccorde] = useState(false)
  useEffect(() => {
    if (accessLoading) return
    // eslint-disable-next-line react-hooks/set-state-in-effect -- verrou d'accès, posé une seule fois
    if (rights.can_financement) setAccesAccorde(true)
    else router.replace('/unauthorized')
  }, [accessLoading, rights.can_financement, router])

  const [nomFichier, setNomFichier] = useState('')
  const [lecture, setLecture] = useState<ResultatLecture | null>(null)
  const [erreurLecture, setErreurLecture] = useState('')
  const [purger, setPurger] = useState(true)
  const [confirmation, setConfirmation] = useState('')
  const [nbEnBase, setNbEnBase] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [resultat, setResultat] = useState<ResultatImport | null>(null)
  const [erreurImport, setErreurImport] = useState('')

  useEffect(() => {
    if (!accesAccorde) return
    void supabase
      .from('cee_dossiers')
      .select('id', { count: 'exact', head: true })
      .then(({ count }) => setNbEnBase(count ?? null))
  }, [accesAccorde, resultat])

  async function lireFichier(f: File | null | undefined) {
    setResultat(null)
    setErreurImport('')
    setErreurLecture('')
    if (!f) return
    setNomFichier(f.name)
    try {
      const texte = await f.text()
      const r = lireCsvNotion(texte)
      if (!r.dossiers.length) setErreurLecture('Aucun dossier lu : vérifiez qu’il s’agit bien de l’export CSV de la base Notion « Dossiers Aides ».')
      setLecture(r)
    } catch (e) {
      setLecture(null)
      setErreurLecture(`Lecture impossible : ${e instanceof Error ? e.message : String(e)}`)
    }
  }

  const parStatut = useMemo(() => {
    const m = new Map<string, number>()
    for (const d of lecture?.dossiers || []) m.set(d.statut_cee, (m.get(d.statut_cee) || 0) + 1)
    return Array.from(m.entries()).sort((a, b) => a[0].localeCompare(b[0]))
  }, [lecture])

  const confirmationOk = !purger || confirmation.trim().toUpperCase() === 'SUPPRIMER'

  async function importer() {
    if (!lecture?.dossiers.length || !confirmationOk) return
    setBusy(true)
    setErreurImport('')
    const { data, error } = await supabase.rpc('cee_import_dossiers', { p_dossiers: lecture.dossiers, p_purger: purger })
    setBusy(false)
    if (error) {
      setErreurImport(error.message)
      return
    }
    setResultat(data as ResultatImport)
    setConfirmation('')
  }

  if (!accesAccorde) return <div className="min-h-screen bg-[#F4F3F0]" />

  return (
    <div className="min-h-screen bg-[#F4F3F0] pb-16">
      <header className="border-b border-[color:var(--cg-hdr-border)] bg-[color:var(--cg-hdr-bg)]">
        <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-3 px-4 py-6 md:px-8">
          <button onClick={() => router.push('/financement')} className="w-fit text-xs font-semibold uppercase tracking-[0.2em] text-[color:var(--cg-fin-kicker)] hover:text-[color:var(--cg-hdr-ink)]">
            ← Financement CEE
          </button>
          <h1 className="text-2xl font-bold text-[color:var(--cg-hdr-ink)]">Import des dossiers depuis Notion</h1>
          <p className="max-w-3xl text-sm text-[color:var(--cg-hdr-ink-3)]">
            Déposez l’export CSV de la base Notion « Dossiers Aides ». Chaque ligne devient un dossier : statut CEGECLIM repris du statut Notion, caractéristiques,
            pièces jointes marquées reçues, échéance exceptionnelle relue dans la facture CEGECLIM.
          </p>
        </div>
      </header>

      <main className="mx-auto w-full max-w-[1400px] space-y-5 px-4 py-6 md:px-8">
        <section className="rounded-2xl border border-[#E2DFD8] bg-white p-5">
          <label
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault()
              void lireFichier(e.dataTransfer.files?.[0])
            }}
            className="flex cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-[#D8D3C8] px-4 py-8 text-center text-sm text-slate-600 hover:border-[#B4761A]"
          >
            <input type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => void lireFichier(e.target.files?.[0])} />
            <span className="font-semibold text-slate-800">{nomFichier || 'Choisir ou déposer le fichier CSV'}</span>
            <span className="text-xs text-slate-400">Export Notion « Markdown & CSV », fichier …_all.csv</span>
          </label>
          {erreurLecture && <div className="mt-3 rounded-xl bg-[#FBE9E9] px-4 py-2 text-sm text-[#A32C2C]">{erreurLecture}</div>}
        </section>

        {lecture && lecture.dossiers.length > 0 && (
          <>
            <section className="rounded-2xl border border-[#E2DFD8] bg-white p-5">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="text-sm font-bold uppercase tracking-wide text-slate-500">Aperçu · {lecture.dossiers.length} dossiers à créer</h2>
                <div className="flex flex-wrap gap-1.5 text-[11px]">
                  {parStatut.map(([s, n]) => (
                    <span key={s} className="rounded bg-[#F4F3F0] px-2 py-0.5 text-slate-600">
                      {STATUT_LIBELLE[s] || s} : <b>{n}</b>
                    </span>
                  ))}
                </div>
              </div>
              {lecture.ignores.length > 0 && (
                <p className="mt-2 text-xs text-slate-500">
                  Lignes écartées : {lecture.ignores.map((i) => `ligne ${i.ligne}${i.nom ? ` (${i.nom})` : ''} — ${i.raison}`).join(' · ')}
                </p>
              )}
              {lecture.statutsInconnus.length > 0 && (
                <p className="mt-1 text-xs text-[#93600F]">Statuts Notion non reconnus (dossier créé au statut 0) : {lecture.statutsInconnus.join(', ')}</p>
              )}
              <div className="mt-3 max-h-[420px] overflow-auto rounded-xl border border-[#E7E4DD]">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 bg-[#FAF9F7] text-[11px] uppercase tracking-wide text-slate-500">
                    <tr>
                      <th className="px-3 py-2">Client final</th>
                      <th className="px-3 py-2">Pro</th>
                      <th className="px-3 py-2">Statut</th>
                      <th className="px-3 py-2">Facture CEGECLIM</th>
                      <th className="px-3 py-2">Échéance Notion</th>
                      <th className="px-3 py-2 text-right">Pièces</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F0EEE8]">
                    {lecture.dossiers.map((d, i) => (
                      <tr key={i} className={d.cloture ? 'text-slate-400' : 'text-slate-800'}>
                        <td className="px-3 py-1.5 font-medium">{d.beneficiaire_nom}</td>
                        <td className="px-3 py-1.5">
                          {d.pro_raison_sociale}
                          {d.numero_tiers ? <span className="text-slate-400"> · {d.numero_tiers}</span> : null}
                        </td>
                        <td className="px-3 py-1.5">
                          {STATUT_LIBELLE[d.statut_cee] || d.statut_cee}
                          {d.cloture ? ' · clôturé' : ''}
                        </td>
                        <td className="px-3 py-1.5">{d.champs.numero_facture_cegeclim || '—'}</td>
                        <td className="px-3 py-1.5">{d.champs.date_echeance_facture ? d.champs.date_echeance_facture.split('-').reverse().join('/') : '—'}</td>
                        <td className="px-3 py-1.5 text-right">{d.pieces.length}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="rounded-2xl border border-[#E2DFD8] bg-white p-5">
              <label className="flex cursor-pointer items-start gap-2 text-sm text-slate-800">
                <input type="checkbox" checked={purger} onChange={(e) => setPurger(e.target.checked)} className="mt-0.5 h-4 w-4 accent-[#A32C2C]" />
                <span>
                  Supprimer tous les dossiers en base avant l’import{nbEnBase !== null ? ` (${nbEnBase} dossier${nbEnBase > 1 ? 's' : ''} actuellement)` : ''}
                  <span className="block text-xs text-slate-500">
                    Les contrôles de pièces, valeurs relevées et historiques de ces dossiers sont supprimés avec eux. Réservé aux administrateurs.
                  </span>
                </span>
              </label>
              {purger && (
                <div className="mt-3 max-w-sm">
                  <div className="text-xs text-slate-600">
                    Tapez <b>SUPPRIMER</b> pour confirmer
                  </div>
                  <input
                    value={confirmation}
                    onChange={(e) => setConfirmation(e.target.value)}
                    className="mt-1 h-10 w-full rounded-xl border border-[#D8D3C8] bg-white px-3 text-sm focus:border-[#A32C2C] focus:outline-none"
                  />
                </div>
              )}
              <button
                type="button"
                disabled={busy || !confirmationOk}
                onClick={() => void importer()}
                className="mt-4 h-11 rounded-xl bg-[#111820] px-5 text-sm font-semibold text-white hover:brightness-110 disabled:opacity-40"
              >
                {busy ? 'Import en cours…' : `${purger ? 'Supprimer puis importer' : 'Importer'} ${lecture.dossiers.length} dossiers`}
              </button>
              {erreurImport && <div className="mt-3 rounded-xl bg-[#FBE9E9] px-4 py-2 text-sm text-[#A32C2C]">Import impossible : {erreurImport}</div>}
              {resultat && (
                <div className="mt-3 rounded-xl border border-[#BEDCC2] bg-[#EAF3E8] px-4 py-3 text-sm text-[#2E6B3E]">
                  {resultat.supprimes ? `${resultat.supprimes} dossier(s) supprimé(s). ` : ''}
                  {resultat.crees} dossier(s) créé(s), dont {resultat.echeances_exceptionnelles} avec une échéance de paiement exceptionnelle lue dans la facture.
                  {resultat.erreurs.length > 0 && (
                    <ul className="mt-2 list-inside list-disc text-[#A32C2C]">
                      {resultat.erreurs.map((e, i) => (
                        <li key={i}>
                          {e.beneficiaire} : {e.erreur}
                        </li>
                      ))}
                    </ul>
                  )}
                  <button type="button" onClick={() => router.push('/financement')} className="mt-2 block font-semibold underline">
                    Voir le tableau de bord
                  </button>
                </div>
              )}
            </section>
          </>
        )}
      </main>
    </div>
  )
}
