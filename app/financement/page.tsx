'use client'

// Tableau de bord Financement CEE.
// 30/11/2026 (Arnaud) : tri sur chaque colonne de la liste, colonne « Écarts à
// valider » (écarts de cohérence non acceptés, RPC cee_ecarts_ouverts) et bouton
// « Rapprocher SAGE » qui synchronise tous les dossiers en cours
// (RPC cee_sync_sage_tous : devis, commande, BL, facture, échéance).

import { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabaseClient'
import { useAccess } from '@/components/AccessContext'

type EtapeRow = {
  code: string
  ordre: number
  libelle: string
  description: string
  acteur: string
  delai_cible_jours: number | null
  total: number
  nb_pret: number
  nb_a_corriger: number
  nb_bloque: number
  montant_aide_estime: number
  age_median_jours: number
  age_max_jours: number
  nb_hors_delai: number
}

type DossierRow = {
  id: string
  reference: string
  financeur: string | null
  pro_raison_sociale: string
  numero_tiers: string | null
  agence: string | null
  chantier_nom: string
  chantier_ville: string | null
  montant_aide_estime: number | null
  montant_aide_verse: number | null
  numero_devis: string | null
  numero_commande: string | null
  numero_bl: string | null
  appairage_mode: string | null
  appairage_confiance: number | null
  statut: string
  statut_libelle: string
  statut_ordre: number
  etat: string
  points_bloquants: string[]
  pieces_manquantes: string[]
  age_etape_jours: number
  hors_delai: boolean
  cloture: boolean
}

type EcartsDossier = { nb: number; libelles: string[] }

type SyncTous = {
  total: number
  rapproches: number
  a_choisir: number
  non_trouves: number
  sans_pro: number
  erreurs: number
  details: Array<{ reference: string; beneficiaire: string; resultat: string; message: string }>
}

type ColonneTri = 'reference' | 'pro' | 'chantier' | 'etape' | 'etat' | 'aide' | 'age' | 'ecarts' | 'points'

const ORDRE_ETAT: Record<string, number> = { bloque: 0, a_corriger: 1, pret: 2 }

const ETAT_STYLES: Record<string, { label: string; bg: string; fg: string }> = {
  pret: { label: 'Prêt', bg: '#EAF3E8', fg: '#2E6B3E' },
  a_corriger: { label: 'À corriger', bg: '#FDF1DE', fg: '#93600F' },
  bloque: { label: 'Bloqué', bg: '#FBE9E9', fg: '#A32C2C' },
}

function formatEuros(value: number | null | undefined) {
  const n = Number(value || 0)
  return n.toLocaleString('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 })
}

function EtatBadge({ etat }: { etat: string }) {
  const style = ETAT_STYLES[etat] || { label: etat, bg: '#EEE', fg: '#444' }
  return (
    <span
      className="inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold"
      style={{ background: style.bg, color: style.fg }}
    >
      {style.label}
    </span>
  )
}

export default function FinancementDashboardPage() {
  const router = useRouter()
  const { rights, loading: accessLoading } = useAccess()

  const [etapes, setEtapes] = useState<EtapeRow[]>([])
  const [dossiers, setDossiers] = useState<DossierRow[]>([])
  const [loading, setLoading] = useState(true)
  const [errorMsg, setErrorMsg] = useState('')

  const [filtreEtape, setFiltreEtape] = useState<string>('')
  const [filtreEtat, setFiltreEtat] = useState<string>('')
  const [recherche, setRecherche] = useState('')
  const [afficherClotures, setAfficherClotures] = useState(false)
  const [tri, setTri] = useState<{ col: ColonneTri; sens: 1 | -1 } | null>(null)
  const [ecarts, setEcarts] = useState<Map<string, EcartsDossier>>(new Map())
  const [ecartsChargement, setEcartsChargement] = useState(true)
  const [syncBusy, setSyncBusy] = useState(false)
  const [syncResultat, setSyncResultat] = useState<SyncTous | null>(null)
  const [syncErreur, setSyncErreur] = useState('')
  const [rechargement, setRechargement] = useState(0)

  // Garde d'accès : cette page n'est jamais dans le menu visible d'un
  // utilisateur sans can_financement, mais un lien direct doit aussi être
  // bloqué — d'où ce contrôle explicite plutôt que de compter uniquement
  // sur la coque applicative.
  useEffect(() => {
    if (accessLoading) return
    if (!rights.can_financement) router.replace('/unauthorized')
  }, [accessLoading, rights.can_financement, router])

  useEffect(() => {
    let annule = false

    async function charger() {
      setLoading(true)
      setErrorMsg('')

      const [{ data: etapesData, error: etapesError }, { data: dossiersData, error: dossiersError }] = await Promise.all([
        supabase.from('v_cee_dashboard_etapes').select('*').order('ordre', { ascending: true }),
        supabase
          .from('v_cee_dossiers_liste')
          .select('*')
          .order('statut_ordre', { ascending: true })
          .order('age_etape_jours', { ascending: false }),
      ])

      if (annule) return

      if (etapesError || dossiersError) {
        setErrorMsg(etapesError?.message || dossiersError?.message || 'Chargement impossible.')
        setLoading(false)
        return
      }

      setEtapes((etapesData || []) as EtapeRow[])
      setDossiers((dossiersData || []) as DossierRow[])
      setLoading(false)
    }

    void charger()
    return () => {
      annule = true
    }
  }, [rechargement])

  // Écarts de cohérence non acceptés : calcul plus long, chargé à part
  useEffect(() => {
    let annule = false
    async function chargerEcarts() {
      setEcartsChargement(true)
      const { data } = await supabase.rpc('cee_ecarts_ouverts')
      if (annule) return
      const m = new Map<string, EcartsDossier>()
      for (const r of (data || []) as Array<{ dossier_id: string; nb_ecarts: number; libelles: string[] }>) m.set(r.dossier_id, { nb: r.nb_ecarts, libelles: r.libelles || [] })
      setEcarts(m)
      setEcartsChargement(false)
    }
    void chargerEcarts()
    return () => {
      annule = true
    }
  }, [rechargement])

  async function rapprocherSageTous() {
    setSyncBusy(true)
    setSyncErreur('')
    setSyncResultat(null)
    const { data, error } = await supabase.rpc('cee_sync_sage_tous')
    setSyncBusy(false)
    if (error) {
      setSyncErreur(error.message)
      return
    }
    setSyncResultat(data as SyncTous)
    setRechargement((n) => n + 1)
  }

  function trier(col: ColonneTri) {
    setTri((t) => (t && t.col === col ? (t.sens === 1 ? { col, sens: -1 } : null) : { col, sens: 1 }))
  }

  const kpis = useMemo(() => {
    const actifs = dossiers.filter((d) => !d.cloture)
    const montantEnCours = actifs.reduce((sum, d) => sum + Number(d.montant_aide_estime || 0), 0)
    const montantVerse = dossiers.reduce((sum, d) => sum + Number(d.montant_aide_verse || 0), 0)
    const horsDelai = actifs.filter((d) => d.hors_delai).length
    const bloques = actifs.filter((d) => d.etat === 'bloque').length
    return { total: actifs.length, montantEnCours, montantVerse, horsDelai, bloques }
  }, [dossiers])

  const dossiersFiltres = useMemo(() => {
    const texte = recherche.trim().toLowerCase()
    return dossiers.filter((d) => {
      if (!afficherClotures && d.cloture) return false
      if (filtreEtape && d.statut !== filtreEtape) return false
      if (filtreEtat && d.etat !== filtreEtat) return false
      if (texte) {
        const hay = `${d.reference} ${d.pro_raison_sociale} ${d.chantier_nom} ${d.chantier_ville || ''}`.toLowerCase()
        if (!hay.includes(texte)) return false
      }
      return true
    })
  }, [dossiers, filtreEtape, filtreEtat, recherche, afficherClotures])

  const dossiersTries = useMemo(() => {
    if (!tri) return dossiersFiltres
    const cle = (d: DossierRow): string | number => {
      switch (tri.col) {
        case 'reference':
          return d.reference
        case 'pro':
          return (d.pro_raison_sociale || '').toLowerCase()
        case 'chantier':
          return `${d.chantier_nom || ''} ${d.chantier_ville || ''}`.toLowerCase()
        case 'etape':
          return d.statut_ordre
        case 'etat':
          return ORDRE_ETAT[d.etat] ?? 9
        case 'aide':
          return Number(d.montant_aide_estime || 0)
        case 'age':
          return d.age_etape_jours
        case 'ecarts':
          return ecarts.get(d.id)?.nb ?? 0
        case 'points':
          return d.points_bloquants.length + d.pieces_manquantes.length
      }
    }
    return [...dossiersFiltres].sort((a, b) => {
      const ka = cle(a)
      const kb = cle(b)
      const c = typeof ka === 'number' && typeof kb === 'number' ? ka - kb : String(ka).localeCompare(String(kb), 'fr', { numeric: true })
      return c * tri.sens || a.reference.localeCompare(b.reference)
    })
  }, [dossiersFiltres, tri, ecarts])

  if (accessLoading || !rights.can_financement) {
    return <div className="min-h-screen bg-[#F4F3F0]" />
  }

  return (
    <div className="min-h-screen bg-[#F4F3F0] pb-16">
      {/* Bandeau : couleurs du thème (sombre = inchangé, clair = blanc / encre marine), 16/10/2026 */}
      <header className="border-b border-[color:var(--cg-hdr-border)] bg-[color:var(--cg-hdr-bg)]">
        <div className="mx-auto flex w-full max-w-[1760px] flex-col gap-4 px-4 py-6 md:px-8">
          <div className="text-[11px] font-semibold uppercase tracking-[0.24em] text-[color:var(--cg-fin-kicker)]">
            Financement CEE
          </div>
          <h1 className="text-[26px] font-bold leading-tight text-[color:var(--cg-hdr-ink)] md:text-[30px]">
            Le pilotage des aides financières CEGECLIM
          </h1>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <p className="max-w-3xl text-sm leading-relaxed text-[color:var(--cg-hdr-ink-3)]">
              Du dépôt de la demande par le professionnel jusqu’au versement de la prime : pièces à collecter,
              rattachement au devis / commande / BL, dépôt auprès du financeur, preuves de chantier et validation.
            </p>
            <button
              type="button"
              disabled={syncBusy}
              onClick={() => void rapprocherSageTous()}
              title="Synchronise avec SAGE tous les dossiers non clôturés : devis, commande, BL, facture et échéance"
              className="h-10 rounded-xl bg-[#9EAD43] px-4 text-sm font-semibold text-[#111820] hover:brightness-110 disabled:opacity-50"
            >
              {syncBusy ? 'Rapprochement SAGE en cours…' : 'Rapprocher SAGE (dossiers en cours)'}
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-[1760px] px-4 py-6 md:px-8">
        {syncErreur && <div className="mb-4 rounded-xl border border-[#E7B7A6] bg-[#FBE9E9] px-4 py-3 text-sm text-[#A32C2C]">Rapprochement SAGE impossible : {syncErreur}</div>}
        {syncResultat && (
          <div className="mb-4 rounded-xl border border-[#BEDCC2] bg-[#EAF3E8] px-4 py-3 text-sm text-[#2E6B3E]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>
                Rapprochement SAGE : {syncResultat.rapproches} / {syncResultat.total} dossier(s) mis à jour
                {syncResultat.a_choisir ? ` · ${syncResultat.a_choisir} à choisir sur la fiche` : ''}
                {syncResultat.non_trouves ? ` · ${syncResultat.non_trouves} sans parcours SAGE trouvé` : ''}
                {syncResultat.sans_pro ? ` · ${syncResultat.sans_pro} sans n° pro` : ''}
                {syncResultat.erreurs ? ` · ${syncResultat.erreurs} en erreur` : ''}
              </span>
              <button type="button" onClick={() => setSyncResultat(null)} className="text-xs underline">
                Fermer
              </button>
            </div>
            {syncResultat.details.length > 0 && (
              <ul className="mt-2 space-y-0.5 text-xs text-slate-700">
                {syncResultat.details.map((x) => (
                  <li key={x.reference}>
                    <b>{x.reference}</b> {x.beneficiaire} — {x.message}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        {errorMsg && (
          <div className="mb-4 rounded-xl border border-[#E7B7A6] bg-[#FBE9E9] px-4 py-3 text-sm text-[#A32C2C]">
            {errorMsg}
          </div>
        )}

        {/* KPI */}
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <KpiCard label="Dossiers actifs" value={String(kpis.total)} />
          <KpiCard label="Aide estimée en cours" value={formatEuros(kpis.montantEnCours)} />
          <KpiCard label="Aide versée (cumul)" value={formatEuros(kpis.montantVerse)} accent="#2E6B3E" />
          <KpiCard
            label="Hors délai / bloqués"
            value={`${kpis.horsDelai} / ${kpis.bloques}`}
            accent={kpis.horsDelai + kpis.bloques > 0 ? '#A32C2C' : undefined}
          />
        </div>

        {/* Funnel des étapes */}
        <div className="mt-6 overflow-x-auto">
          <div className="flex min-w-max gap-3">
            {etapes.map((etape) => {
              const actif = filtreEtape === etape.code
              return (
                <button
                  key={etape.code}
                  type="button"
                  onClick={() => setFiltreEtape(actif ? '' : etape.code)}
                  className={`w-[190px] shrink-0 rounded-2xl border p-4 text-left transition ${
                    actif ? 'border-[#111820] bg-[#111820] text-white' : 'border-[#E2DFD8] bg-white hover:border-[#B4761A]'
                  }`}
                >
                  <div
                    className="text-[10px] font-semibold uppercase tracking-[0.16em]"
                    style={{ color: actif ? '#9EAD43' : '#B4761A' }}
                  >
                    Étape {etape.ordre}
                  </div>
                  <div className={`mt-1 text-sm font-bold leading-tight ${actif ? 'text-white' : 'text-slate-900'}`}>
                    {etape.libelle}
                  </div>
                  <div className={`mt-3 text-2xl font-bold ${actif ? 'text-white' : 'text-slate-900'}`}>
                    {etape.total}
                  </div>
                  <div className={`mt-1 text-xs ${actif ? 'text-slate-300' : 'text-slate-500'}`}>
                    {formatEuros(etape.montant_aide_estime)}
                  </div>
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {etape.nb_bloque > 0 && <MiniBadge label={`${etape.nb_bloque} bloqué${etape.nb_bloque > 1 ? 's' : ''}`} bg="#FBE9E9" fg="#A32C2C" />}
                    {etape.nb_a_corriger > 0 && <MiniBadge label={`${etape.nb_a_corriger} à corriger`} bg="#FDF1DE" fg="#93600F" />}
                    {etape.nb_hors_delai > 0 && <MiniBadge label={`${etape.nb_hors_delai} hors délai`} bg="#F3E3EE" fg="#7A2E63" />}
                  </div>
                </button>
              )
            })}
          </div>
        </div>

        {/* Filtres */}
        <div className="mt-6 flex flex-wrap items-center gap-3 rounded-2xl border border-[#E2DFD8] bg-white p-4">
          <input
            value={recherche}
            onChange={(e) => setRecherche(e.target.value)}
            placeholder="Rechercher : référence, professionnel, chantier…"
            className="h-10 min-w-[240px] flex-1 rounded-xl border border-[#D8D3C8] bg-white px-3 text-sm outline-none focus:border-[#B4761A]"
          />
          <select
            value={filtreEtat}
            onChange={(e) => setFiltreEtat(e.target.value)}
            className="h-10 rounded-xl border border-[#D8D3C8] bg-white px-3 text-sm"
          >
            <option value="">Tous les états</option>
            <option value="pret">Prêt</option>
            <option value="a_corriger">À corriger</option>
            <option value="bloque">Bloqué</option>
          </select>
          {filtreEtape && (
            <button
              type="button"
              onClick={() => setFiltreEtape('')}
              className="h-10 rounded-xl border border-[#D8D3C8] bg-white px-3 text-sm font-medium text-slate-700 hover:border-[#B4761A]"
            >
              Étape : {etapes.find((e) => e.code === filtreEtape)?.libelle || filtreEtape} ✕
            </button>
          )}
          <label className="flex h-10 cursor-pointer items-center gap-2 rounded-xl border border-[#D8D3C8] bg-white px-3 text-sm">
            <input
              type="checkbox"
              checked={afficherClotures}
              onChange={(e) => setAfficherClotures(e.target.checked)}
              className="h-4 w-4 accent-[#B4761A]"
            />
            Inclure les dossiers clôturés
          </label>
        </div>

        {/* Table */}
        <div className="mt-4 overflow-x-auto rounded-2xl border border-[#E2DFD8] bg-white">
          <table className="w-full min-w-[1250px] text-sm">
            <thead>
              <tr className="border-b border-[#E7E4DD] bg-[#FAF9F7] text-left text-xs uppercase tracking-wide text-slate-500">
                {(
                  [
                    ['reference', 'Référence'],
                    ['pro', 'Professionnel'],
                    ['chantier', 'Chantier'],
                    ['etape', 'Étape'],
                    ['etat', 'État'],
                    ['aide', 'Aide estimée'],
                    ['age', 'Âge étape'],
                    ['ecarts', 'Écarts à valider'],
                    ['points', 'Points à traiter'],
                  ] as Array<[ColonneTri, string]>
                ).map(([col, label]) => (
                  <th key={col} className="px-4 py-3">
                    <button type="button" onClick={() => trier(col)} className="inline-flex items-center gap-1 uppercase tracking-wide hover:text-slate-900">
                      {label}
                      <span className={tri?.col === col ? 'text-[#B4761A]' : 'text-slate-300'}>{tri?.col === col ? (tri.sens === 1 ? '▲' : '▼') : '↕'}</span>
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={9} className="px-4 py-8 text-center text-slate-400">
                    Chargement…
                  </td>
                </tr>
              ) : dossiersTries.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 py-8 text-center text-slate-400">
                    Aucun dossier ne correspond à ces filtres.
                  </td>
                </tr>
              ) : (
                dossiersTries.map((d) => {
                  const ec = ecarts.get(d.id)
                  const alertes = [...d.points_bloquants, ...d.pieces_manquantes.map((p) => `Pièce manquante : ${p}`)]
                  return (
                    <tr
                      key={d.id}
                      onClick={() => router.push(`/financement/dossiers/${d.id}`)}
                      className="cursor-pointer border-b border-[#F0EEE8] transition hover:bg-[#FAF9F7]"
                    >
                      <td className="px-4 py-3 font-mono text-xs text-slate-600">{d.reference}</td>
                      <td className="px-4 py-3 font-medium text-slate-900">{d.pro_raison_sociale}</td>
                      <td className="px-4 py-3 text-slate-700">
                        {d.chantier_nom}
                        {d.chantier_ville ? <span className="text-slate-400"> · {d.chantier_ville}</span> : null}
                      </td>
                      <td className="px-4 py-3 text-slate-700">{d.statut_libelle}</td>
                      <td className="px-4 py-3">
                        <EtatBadge etat={d.etat} />
                      </td>
                      <td className="px-4 py-3 text-slate-700">{formatEuros(d.montant_aide_estime)}</td>
                      <td className="px-4 py-3">
                        <span className={d.hors_delai ? 'font-semibold text-[#A32C2C]' : 'text-slate-600'}>
                          {d.age_etape_jours} j{d.hors_delai ? ' ⚠' : ''}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        {d.cloture ? (
                          <span className="text-xs text-slate-400">—</span>
                        ) : ecartsChargement && !ec ? (
                          <span className="text-xs text-slate-300">…</span>
                        ) : !ec || ec.nb === 0 ? (
                          <span className="text-xs text-[#2E6B3E]">Aucun</span>
                        ) : (
                          <span className="inline-flex items-center rounded-full bg-[#FBE9E9] px-2.5 py-1 text-xs font-semibold text-[#A32C2C]" title={ec.libelles.join(' · ')}>
                            {ec.nb} écart{ec.nb > 1 ? 's' : ''}
                          </span>
                        )}
                        {ec && ec.nb > 0 && <div className="mt-1 max-w-[260px] truncate text-[11px] text-slate-500" title={ec.libelles.join(' · ')}>{ec.libelles.join(' · ')}</div>}
                      </td>
                      <td className="px-4 py-3">
                        {alertes.length === 0 ? (
                          <span className="text-xs text-slate-400">—</span>
                        ) : (
                          <span
                            className="inline-flex items-center rounded-full bg-[#FDF1DE] px-2.5 py-1 text-xs font-semibold text-[#93600F]"
                            title={alertes.join(' · ')}
                          >
                            {alertes.length} point{alertes.length > 1 ? 's' : ''}
                          </span>
                        )}
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>
      </main>
    </div>
  )
}

function KpiCard({ label, value, accent }: { label: string; value: string; accent?: string }) {
  return (
    <div className="rounded-2xl border border-[#E2DFD8] bg-white p-4">
      <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</div>
      <div className="mt-2 text-2xl font-bold" style={{ color: accent || '#111820' }}>
        {value}
      </div>
    </div>
  )
}

function MiniBadge({ label, bg, fg }: { label: string; bg: string; fg: string }) {
  return (
    <span className="inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold" style={{ background: bg, color: fg }}>
      {label}
    </span>
  )
}
