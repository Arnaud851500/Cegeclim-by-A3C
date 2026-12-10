'use client'

/**
 * Démarrage BLG — tickets (/demarrage-blg). Créé le 04/12/2026.
 * Bloc Projet BLG, ouvert à tout utilisateur connecté.
 *
 * - « Signaler un problème » : saisie en 30 secondes — agence, process,
 *   type de problème, bloquant oui / non, description, n° de document,
 *   pièces jointes (photo, capture collée, PDF, mail). Le process route le
 *   ticket vers son responsable par défaut.
 * - « Tickets » : chacun voit ses tickets ; le support démarrage
 *   (can_projetblg, administrateurs, intervenants déclarés) voit tout,
 *   prend en charge, transfère, requalifie et résout. Thermomètre en tête.
 * - « Paramètres » (support) : responsable par process, intervenants
 *   (équipe projet, BLG, key users) — base de la future fiche « Qui appeler ? ».
 *
 * Données : lib/demarrageBlg.ts, migration 20261204c_demarrage_blg_tickets.sql.
 * (10/12/2026) ?onglet=signaler | tickets choisit l'onglet d'arrivée (liens de
 * la carte /demarrage-blg/carte).
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type React from 'react'
import Link from 'next/link'
import { useAccess } from '@/components/AccessContext'
import {
  ORGANISATIONS,
  STATUTS,
  TYPES_PROBLEME,
  ajouterPiece,
  chargerAgences,
  chargerEtapes,
  chargerIntervenants,
  chargerPieces,
  chargerProcess,
  chargerStats,
  chargerTickets,
  commenter,
  creerTicket,
  enregistrerIntervenant,
  estImage,
  estSupport,
  fmtAge,
  fmtDateHeure,
  fmtTaille,
  libelleType,
  liensPieces,
  majProcess,
  majTicket,
  messageErreur,
  supprimerIntervenant,
  type Etape,
  type Intervenant,
  type Organisation,
  type Piece,
  type Process,
  type Statut,
  type Stats,
  type Ticket,
  type TypeProbleme,
} from '@/lib/demarrageBlg'

type Onglet = 'signaler' | 'tickets' | 'parametres'

const MARINE = '#0B1220'
const VIOLET = '#54459F'
const ALERTE = '#C1683C'
const carte = 'rounded-2xl border border-[#E2DFD8] bg-white'
const CLE_AGENCE = 'demarrage-blg-agence'

function lireAgenceMemo() {
  try {
    return window.localStorage.getItem(CLE_AGENCE) || ''
  } catch {
    return ''
  }
}
function ecrireAgenceMemo(v: string) {
  try {
    window.localStorage.setItem(CLE_AGENCE, v)
  } catch {
    /* stockage indisponible */
  }
}

export default function DemarrageBlgPage() {
  const { rights, email } = useAccess()
  const [onglet, setOnglet] = useState<Onglet>('signaler')
  const [support, setSupport] = useState(false)
  const [process, setProcess] = useState<Process[]>([])
  const [agences, setAgences] = useState<string[]>([])
  const [intervenants, setIntervenants] = useState<Intervenant[]>([])
  const [tickets, setTickets] = useState<Ticket[]>([])
  const [stats, setStats] = useState<Stats | null>(null)
  const [erreur, setErreur] = useState<string | null>(null)
  const [selection, setSelection] = useState<string | null>(null)
  const [maintenant, setMaintenant] = useState(() => Date.now())
  const [charge, setCharge] = useState(false)
  const [agenceMemo, setAgenceMemo] = useState('')
  // Le support arrive directement sur la liste (une seule fois).
  const premierChoix = useRef(false)

  const chargerTout = useCallback(async () => {
    try {
      const [s, p, a, i, t] = await Promise.all([estSupport(), chargerProcess(), chargerAgences(), chargerIntervenants(), chargerTickets()])
      setSupport(s)
      setProcess(p)
      setAgences(a)
      setIntervenants(i)
      setTickets(t)
      if (s) setStats(await chargerStats(30))
      if (!premierChoix.current) {
        premierChoix.current = true
        const memo = lireAgenceMemo()
        setAgenceMemo(a.includes(memo) ? memo : '')
        // (10/12/2026) ?onglet=signaler (lien « Pas bloquant » de la carte) ouvre
        // le formulaire même pour le support ; ?onglet=tickets ouvre la liste.
        const demande = new URLSearchParams(window.location.search).get('onglet')
        if (demande === 'signaler' || demande === 'tickets') setOnglet(demande)
        else if (s) setOnglet('tickets')
      }
      setMaintenant(Date.now())
      setErreur(null)
    } catch (e) {
      setErreur(messageErreur(e))
    } finally {
      setCharge(true)
    }
  }, [])

  useEffect(() => {
    void chargerTout()
    const t = window.setInterval(() => void chargerTout(), 60_000)
    return () => window.clearInterval(t)
  }, [chargerTout])

  const libProcess = useCallback((code: string) => process.find((p) => p.code === code)?.libelle || code, [process])
  const nomDe = useCallback(
    (mail: string | null) => {
      if (!mail) return '—'
      const i = intervenants.find((x) => (x.email || '').toLowerCase() === mail.toLowerCase())
      return i ? i.nom : mail.split('@')[0]
    },
    [intervenants],
  )

  const nonResolus = tickets.filter((t) => t.statut !== 'RESOLU').length
  const ticketSel = tickets.find((t) => t.id === selection) || null

  return (
    <div className="min-h-screen bg-[#F5F3EC] text-[#0B1220]">
      <header className="border-b border-[#E2DFD8] bg-white">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-end justify-between gap-x-6 gap-y-3 px-4 py-3 sm:px-6">
          <div>
            <div className="text-xs font-semibold uppercase tracking-wider text-[#54459F]">Projet BLG · Démarrage du 4 janvier</div>
            <h1 className="mt-0.5 text-xl font-semibold" style={{ fontFamily: 'Space Grotesk, sans-serif' }}>
              Démarrage BLG — tickets
            </h1>
            <p className="text-sm text-[#5B5A55]">
              Pas réglé avec votre référent agence ou le key user ? Signalez-le ici. Bloquant = je ne peux pas servir un client aujourd’hui.
            </p>
          </div>
          <nav className="flex flex-wrap gap-2">
            <BoutonOnglet actif={onglet === 'signaler'} onClick={() => setOnglet('signaler')}>
              ＋ Signaler un problème
            </BoutonOnglet>
            <BoutonOnglet actif={onglet === 'tickets'} onClick={() => setOnglet('tickets')}>
              {support ? 'Tickets' : 'Mes tickets'} ({nonResolus} en cours)
            </BoutonOnglet>
            {support && (
              <BoutonOnglet actif={onglet === 'parametres'} onClick={() => setOnglet('parametres')}>
                Paramètres
              </BoutonOnglet>
            )}
            {support && (
              <Link href="/demarrage-blg/recap" className="rounded-full bg-[#EFECE4] px-4 py-2 text-sm font-medium text-[#0B1220]">
                🗓️ Récap une page
              </Link>
            )}
            <Link href="/demarrage-blg/fiche" className="rounded-full bg-[#EFECE4] px-4 py-2 text-sm font-medium text-[#0B1220]">
              🖨️ Fiche « Qui appeler ? »
            </Link>
            {support && (
              <Link href="/demarrage-blg/monitoring" className="rounded-full bg-[#EFECE4] px-4 py-2 text-sm font-medium text-[#0B1220]">
                📊 Monitoring du démarrage
              </Link>
            )}
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-[1600px] px-4 py-4 sm:px-6">
        {erreur && <div className="mb-4 rounded-xl border border-[#E8B9A0] bg-[#FCE9DF] px-4 py-3 text-sm text-[#A04A22]">{erreur}</div>}

        {!charge && <div className="py-10 text-center text-sm text-[#7A776F]">Chargement…</div>}

        {charge && onglet === 'signaler' && (
          <FormulaireTicket
            agenceDefaut={agenceMemo}
            process={process}
            agences={agences}
            auteurNom={rights.display_name || null}
            onAgence={setAgenceMemo}
            onCree={async (t) => {
              await chargerTout()
              setSelection(t.id)
              setOnglet('tickets')
            }}
          />
        )}

        {charge && onglet === 'tickets' && (
          <>
            {support && stats && <Thermometre stats={stats} libProcess={libProcess} />}
            <ListeTickets
              tickets={tickets}
              process={process}
              support={support}
              moi={email || ''}
              libProcess={libProcess}
              nomDe={nomDe}
              maintenant={maintenant}
              onOuvrir={setSelection}
            />
          </>
        )}

        {onglet === 'parametres' && support && (
          <Parametres process={process} intervenants={intervenants} agences={agences} onChange={chargerTout} onErreur={setErreur} />
        )}
      </main>

      {ticketSel && (
        <DetailTicket
          ticket={ticketSel}
          support={support}
          process={process}
          intervenants={intervenants}
          libProcess={libProcess}
          nomDe={nomDe}
          onFermer={() => setSelection(null)}
          onChange={chargerTout}
        />
      )}
    </div>
  )
}

function BoutonOnglet({ actif, onClick, children }: { actif: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="rounded-full px-4 py-2 text-sm font-medium transition"
      style={actif ? { background: VIOLET, color: '#fff' } : { background: '#EFECE4', color: MARINE }}
    >
      {children}
    </button>
  )
}

function Pastille({ statut }: { statut: Statut }) {
  const s = STATUTS[statut]
  return (
    <span className="inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold" style={{ background: s.fond, color: s.texte }}>
      {s.libelle}
    </span>
  )
}

// ============================================================================
// Signaler un problème
// ============================================================================
function FormulaireTicket({
  agenceDefaut,
  process,
  agences,
  auteurNom,
  onAgence,
  onCree,
}: {
  agenceDefaut: string
  process: Process[]
  agences: string[]
  auteurNom: string | null
  onAgence: (a: string) => void
  onCree: (t: Ticket) => Promise<void>
}) {
  const [agence, setAgence] = useState(agenceDefaut)
  const [proc, setProc] = useState('')
  const [type, setType] = useState<TypeProbleme>('NE_SAIS_PAS_FAIRE')
  const [bloquant, setBloquant] = useState<boolean | null>(null)
  const [description, setDescription] = useState('')
  const [docRef, setDocRef] = useState('')
  const [fichiers, setFichiers] = useState<File[]>([])
  const [envoi, setEnvoi] = useState(false)
  const [erreur, setErreur] = useState<string | null>(null)
  const [survol, setSurvol] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  const ajouter = (liste: FileList | File[] | null) => {
    if (!liste) return
    const nouveaux = Array.from(liste)
    if (nouveaux.length) setFichiers((f) => [...f, ...nouveaux])
  }

  const coller = (e: React.ClipboardEvent) => {
    const images = Array.from(e.clipboardData.items)
      .filter((i) => i.kind === 'file')
      .map((i) => i.getAsFile())
      .filter((f): f is File => Boolean(f))
      .map((f, n) => new File([f], f.name && f.name !== 'image.png' ? f.name : `capture-${Date.now()}-${n + 1}.png`, { type: f.type }))
    if (images.length) {
      e.preventDefault()
      ajouter(images)
    }
  }

  const manque = [!agence && 'l’agence', !proc && 'le process', bloquant === null && 'bloquant oui / non', !description.trim() && !fichiers.length && 'une description ou une pièce jointe'].filter(
    Boolean,
  ) as string[]

  const envoyer = async () => {
    if (manque.length) {
      setErreur(`Il manque : ${manque.join(', ')}.`)
      return
    }
    setEnvoi(true)
    setErreur(null)
    try {
      ecrireAgenceMemo(agence)
      onAgence(agence)
      const t = await creerTicket({
        agence,
        process_code: proc,
        type_probleme: type,
        bloquant: Boolean(bloquant),
        description: description || '(voir pièce jointe)',
        document_ref: docRef,
        auteur_nom: auteurNom,
      })
      for (const f of fichiers) await ajouterPiece(t.id, f)
      setProc('')
      setType('NE_SAIS_PAS_FAIRE')
      setBloquant(null)
      setDescription('')
      setDocRef('')
      setFichiers([])
      await onCree(t)
    } catch (e) {
      setErreur(messageErreur(e))
    } finally {
      setEnvoi(false)
    }
  }

  return (
    <div className={`${carte} p-4 sm:p-5`}>
      {/* Ligne 1 : agence · type · bloquant */}
      <div className="grid gap-x-6 gap-y-4 lg:grid-cols-[220px_1fr_auto]">
        <div>
          <Etiquette n={1}>Mon agence</Etiquette>
          <select value={agence} onChange={(e) => setAgence(e.target.value)} className="mt-2 w-full rounded-xl border border-[#D8D4CA] bg-white px-3 py-2 text-sm">
            <option value="">Choisir…</option>
            {agences.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>
        </div>
        <div>
          <Etiquette n={2}>Type de problème</Etiquette>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {TYPES_PROBLEME.map((t) => (
              <button
                key={t.code}
                type="button"
                onClick={() => setType(t.code)}
                title={t.aide}
                className="rounded-full border px-3 py-1.5 text-sm"
                style={type === t.code ? { background: MARINE, color: '#fff', borderColor: MARINE } : { borderColor: '#D8D4CA', background: '#fff' }}
              >
                {t.libelle}
              </button>
            ))}
          </div>
        </div>
        <div>
          <Etiquette n={3}>Bloquant ?</Etiquette>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => setBloquant(false)}
              className="rounded-xl border px-3 py-1.5 text-sm font-medium"
              style={bloquant === false ? { background: '#3E6B2A', color: '#fff', borderColor: '#3E6B2A' } : { borderColor: '#D8D4CA' }}
            >
              Non, je peux continuer
            </button>
            <button
              type="button"
              onClick={() => setBloquant(true)}
              className="rounded-xl border px-3 py-1.5 text-sm font-medium"
              style={bloquant === true ? { background: ALERTE, color: '#fff', borderColor: ALERTE } : { borderColor: '#D8D4CA' }}
            >
              Oui, je ne peux pas servir un client
            </button>
          </div>
        </div>
      </div>

      {/* Ligne 2 : process sur toute la largeur */}
      <div className="mt-4">
        <Etiquette n={4}>Le problème concerne</Etiquette>
        <div className="mt-2 grid grid-cols-2 gap-1.5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
          {process
            .filter((p) => p.actif)
            .map((p) => (
              <button
                key={p.code}
                type="button"
                onClick={() => setProc(p.code)}
                title={p.description || ''}
                className="rounded-xl border px-3 py-2 text-left text-sm transition"
                style={proc === p.code ? { background: VIOLET, color: '#fff', borderColor: VIOLET } : { borderColor: '#D8D4CA', background: '#fff' }}
              >
                <div className="truncate font-medium">{p.libelle}</div>
                {p.description && <div className="truncate text-[11px] leading-tight opacity-75">{p.description}</div>}
              </button>
            ))}
        </div>
      </div>

      {/* Ligne 3 : description · pièces jointes */}
      <div className="mt-4 grid gap-x-6 gap-y-4 lg:grid-cols-[1fr_360px]">
        <div>
          <Etiquette n={5}>Que se passe-t-il ?</Etiquette>
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            onPaste={coller}
            rows={4}
            placeholder="Ce que vous vouliez faire, ce qui s’est passé, le message affiché… Vous pouvez coller une capture d’écran ici (Ctrl+V)."
            className="mt-2 w-full rounded-xl border border-[#D8D4CA] px-3 py-2 text-sm"
          />
          <input
            value={docRef}
            onChange={(e) => setDocRef(e.target.value)}
            placeholder="N° de document concerné (devis, CDC, BL, article…) — facultatif"
            className="mt-1.5 w-full rounded-xl border border-[#D8D4CA] px-3 py-2 text-sm"
          />
        </div>
        <div className="flex flex-col">
          <Etiquette n={6}>Pièces jointes</Etiquette>
          <div
            onDragOver={(e) => {
              e.preventDefault()
              setSurvol(true)
            }}
            onDragLeave={() => setSurvol(false)}
            onDrop={(e) => {
              e.preventDefault()
              setSurvol(false)
              ajouter(e.dataTransfer.files)
            }}
            className="mt-2 flex flex-1 flex-col justify-center rounded-xl border-2 border-dashed px-3 py-3 text-center text-sm"
            style={{ borderColor: survol ? VIOLET : '#D8D4CA', background: survol ? '#F1EEF9' : '#FAF9F5' }}
          >
            <button type="button" onClick={() => inputRef.current?.click()} className="font-medium text-[#54459F] underline">
              📎 Photo, capture, PDF ou mail
            </button>
            <div className="mt-1 text-xs text-[#7A776F]">ou glissez-déposez ici · 25 Mo max</div>
            <input
              ref={inputRef}
              type="file"
              multiple
              accept="image/*,application/pdf,.eml,.msg,.xlsx,.xls,.docx"
              className="hidden"
              onChange={(e) => {
                ajouter(e.target.files)
                e.target.value = ''
              }}
            />
            {fichiers.length > 0 && (
              <ul className="mt-2 max-h-28 space-y-1 overflow-y-auto text-left">
                {fichiers.map((f, i) => (
                  <li key={i} className="flex items-center justify-between rounded-lg bg-white px-2.5 py-1 text-xs">
                    <span className="truncate">
                      {estImage(f.name, f.type) ? '🖼️' : '📄'} {f.name} <span className="text-[#7A776F]">{fmtTaille(f.size)}</span>
                    </span>
                    <button type="button" onClick={() => setFichiers((l) => l.filter((_, j) => j !== i))} className="ml-2 text-[#A04A22]">
                      Retirer
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-end gap-3">
        {erreur && <div className="mr-auto rounded-lg bg-[#FCE9DF] px-3 py-2 text-sm text-[#A04A22]">{erreur}</div>}
        <div className="text-xs text-[#7A776F]">La date et l’heure sont enregistrées automatiquement.</div>
        <button
          type="button"
          disabled={envoi}
          onClick={envoyer}
          className="rounded-xl px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-50"
          style={{ background: VIOLET }}
        >
          {envoi ? 'Envoi…' : 'Envoyer le ticket'}
        </button>
      </div>
    </div>
  )
}

function Etiquette({ n, children }: { n: number; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-2 text-sm font-semibold">
      <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#EFECE4] text-[11px]">{n}</span>
      {children}
    </div>
  )
}

// ============================================================================
// Thermomètre (support)
// ============================================================================
function Thermometre({ stats, libProcess }: { stats: Stats; libProcess: (c: string) => string }) {
  const derniers = stats.par_jour.slice(-14)
  const max = Math.max(1, ...derniers.map((j) => Math.max(j.ouverts, j.resolus)))
  const tuiles: Array<{ lib: string; val: string | number; alerte?: boolean }> = [
    { lib: 'Ouverts aujourd’hui', val: stats.ouverts_jour },
    { lib: 'Résolus aujourd’hui', val: stats.resolus_jour },
    { lib: 'Non résolus', val: stats.non_resolus },
    { lib: 'Bloquants ouverts', val: stats.bloquants, alerte: stats.bloquants > 0 },
    { lib: 'Pas encore pris en charge', val: stats.non_pris, alerte: stats.non_pris > 0 },
    { lib: 'Délai moyen de résolution', val: stats.delai_resol_h == null ? '—' : `${String(stats.delai_resol_h).replace('.', ',')} h` },
  ]
  const process = [...stats.par_process].filter((p) => p.non_resolus > 0).sort((a, b) => b.non_resolus - a.non_resolus)
  return (
    <div className="mb-5 grid gap-3 lg:grid-cols-[1fr_320px]">
      <div className={`${carte} p-4`}>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
          {tuiles.map((t) => (
            <div key={t.lib} className="rounded-xl bg-[#FAF9F5] px-3 py-2">
              <div className="text-[11px] text-[#7A776F]">{t.lib}</div>
              <div className="text-2xl font-semibold tabular-nums" style={{ color: t.alerte ? ALERTE : MARINE }}>
                {t.val}
              </div>
            </div>
          ))}
        </div>
        <div className="mt-4">
          <div className="mb-1 flex items-center gap-4 text-[11px] text-[#7A776F]">
            <span>14 derniers jours</span>
            <span className="flex items-center gap-1">
              <i className="inline-block h-2 w-2 rounded-sm" style={{ background: ALERTE }} /> ouverts
            </span>
            <span className="flex items-center gap-1">
              <i className="inline-block h-2 w-2 rounded-sm" style={{ background: '#3E6B2A' }} /> résolus
            </span>
          </div>
          <div className="flex h-20 items-end gap-1.5">
            {derniers.map((j) => (
              <div key={j.jour} className="flex flex-1 flex-col items-center" title={`${j.jour} : ${j.ouverts} ouverts, ${j.resolus} résolus`}>
                <div className="flex h-16 w-full items-end justify-center gap-0.5">
                  <div className="w-1/2 rounded-t" style={{ height: `${(j.ouverts / max) * 100}%`, background: ALERTE, minHeight: j.ouverts ? 2 : 0 }} />
                  <div className="w-1/2 rounded-t" style={{ height: `${(j.resolus / max) * 100}%`, background: '#3E6B2A', minHeight: j.resolus ? 2 : 0 }} />
                </div>
                <div className="mt-1 text-[9px] text-[#9A978E]">{j.jour.slice(8, 10)}</div>
              </div>
            ))}
          </div>
        </div>
      </div>
      <div className={`${carte} p-4`}>
        <div className="text-sm font-semibold">Non résolus par process</div>
        {process.length === 0 && <div className="mt-2 text-sm text-[#7A776F]">Aucun ticket en cours.</div>}
        <ul className="mt-2 space-y-1.5">
          {process.map((p) => (
            <li key={p.process} className="flex items-center justify-between text-sm">
              <span>{libProcess(p.process)}</span>
              <span className="tabular-nums">
                {p.non_resolus}
                {p.bloquants > 0 && <span className="ml-1.5 text-xs font-semibold" style={{ color: ALERTE }}>({p.bloquants} bloq.)</span>}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}

// ============================================================================
// Liste
// ============================================================================
function ListeTickets({
  tickets,
  process,
  support,
  moi,
  libProcess,
  nomDe,
  maintenant,
  onOuvrir,
}: {
  tickets: Ticket[]
  process: Process[]
  support: boolean
  moi: string
  libProcess: (c: string) => string
  nomDe: (m: string | null) => string
  maintenant: number
  onOuvrir: (id: string) => void
}) {
  const [statut, setStatut] = useState<'EN_COURS' | Statut | 'TOUS'>('EN_COURS')
  const [proc, setProc] = useState('')
  const [agence, setAgence] = useState('')
  const [bloquants, setBloquants] = useState(false)
  const [pourMoi, setPourMoi] = useState(false)
  const [recherche, setRecherche] = useState('')

  const agencesPresentes = useMemo(() => [...new Set(tickets.map((t) => t.agence))].sort(), [tickets])
  const liste = useMemo(() => {
    const q = recherche.trim().toLowerCase()
    return tickets
      .filter((t) => (statut === 'TOUS' ? true : statut === 'EN_COURS' ? t.statut !== 'RESOLU' : t.statut === statut))
      .filter((t) => !proc || t.process_code === proc)
      .filter((t) => !agence || t.agence === agence)
      .filter((t) => !bloquants || t.bloquant)
      .filter((t) => !pourMoi || (t.assigne_email || '').toLowerCase() === moi.toLowerCase())
      .filter(
        (t) =>
          !q ||
          [t.numero, t.description, t.document_ref, t.agence, t.auteur_nom, t.created_by, t.resolution].some((v) => (v || '').toLowerCase().includes(q)),
      )
      .sort((a, b) => {
        // Bloquants non résolus d'abord, puis du plus ancien au plus récent pour les tickets en cours.
        const ra = a.statut !== 'RESOLU' && a.bloquant ? 0 : 1
        const rb = b.statut !== 'RESOLU' && b.bloquant ? 0 : 1
        if (ra !== rb) return ra - rb
        return statut === 'EN_COURS' ? a.created_at.localeCompare(b.created_at) : b.created_at.localeCompare(a.created_at)
      })
  }, [tickets, statut, proc, agence, bloquants, pourMoi, moi, recherche])

  const champ = 'rounded-lg border border-[#D8D4CA] bg-white px-2.5 py-1.5 text-sm'
  return (
    <div className={carte}>
      <div className="flex flex-wrap items-center gap-2 border-b border-[#E2DFD8] p-3">
        <select value={statut} onChange={(e) => setStatut(e.target.value as typeof statut)} className={champ}>
          <option value="EN_COURS">En cours (non résolus)</option>
          <option value="OUVERT">Ouverts</option>
          <option value="PRIS_EN_CHARGE">Pris en charge</option>
          <option value="RESOLU">Résolus</option>
          <option value="TOUS">Tous</option>
        </select>
        <select value={proc} onChange={(e) => setProc(e.target.value)} className={champ}>
          <option value="">Tous les process</option>
          {process.map((p) => (
            <option key={p.code} value={p.code}>
              {p.libelle}
            </option>
          ))}
        </select>
        {support && (
          <select value={agence} onChange={(e) => setAgence(e.target.value)} className={champ}>
            <option value="">Toutes les agences</option>
            {agencesPresentes.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>
        )}
        <label className="flex items-center gap-1.5 text-sm">
          <input type="checkbox" checked={bloquants} onChange={(e) => setBloquants(e.target.checked)} /> Bloquants
        </label>
        {support && (
          <label className="flex items-center gap-1.5 text-sm">
            <input type="checkbox" checked={pourMoi} onChange={(e) => setPourMoi(e.target.checked)} /> Affectés à moi
          </label>
        )}
        <input value={recherche} onChange={(e) => setRecherche(e.target.value)} placeholder="Rechercher…" className={`${champ} ml-auto w-full sm:w-56`} />
      </div>

      {liste.length === 0 ? (
        <div className="p-8 text-center text-sm text-[#7A776F]">Aucun ticket.</div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] text-sm">
            <thead>
              <tr className="text-left text-[11px] uppercase tracking-wide text-[#7A776F]">
                <th className="px-3 py-2">N°</th>
                <th className="px-3 py-2">Âge</th>
                <th className="px-3 py-2">Agence</th>
                <th className="px-3 py-2">Process</th>
                <th className="px-3 py-2">Type</th>
                <th className="px-3 py-2">Description</th>
                <th className="px-3 py-2">Affecté à</th>
                <th className="px-3 py-2">Statut</th>
              </tr>
            </thead>
            <tbody>
              {liste.map((t) => (
                <tr key={t.id} onClick={() => onOuvrir(t.id)} className="cursor-pointer border-t border-[#EFECE4] hover:bg-[#FAF9F5]">
                  <td className="whitespace-nowrap px-3 py-2 font-mono text-xs">
                    {t.bloquant && t.statut !== 'RESOLU' && (
                      <span className="mr-1.5 inline-block h-2 w-2 rounded-full align-middle" style={{ background: ALERTE }} title="Bloquant" />
                    )}
                    {t.numero}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-xs text-[#5B5A55]">
                    {t.statut === 'RESOLU' ? fmtDateHeure(t.resolu_le) : fmtAge(t.created_at, maintenant)}
                  </td>
                  <td className="px-3 py-2">{t.agence}</td>
                  <td className="px-3 py-2">{libProcess(t.process_code)}</td>
                  <td className="px-3 py-2 text-xs">{libelleType(t.type_probleme)}</td>
                  <td className="max-w-[320px] truncate px-3 py-2" title={t.description}>
                    {t.description}
                  </td>
                  <td className="px-3 py-2 text-xs">{nomDe(t.assigne_email)}</td>
                  <td className="px-3 py-2">
                    <Pastille statut={t.statut} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

// ============================================================================
// Fiche ticket (panneau latéral)
// ============================================================================
function DetailTicket({
  ticket,
  support,
  process,
  intervenants,
  libProcess,
  nomDe,
  onFermer,
  onChange,
}: {
  ticket: Ticket
  support: boolean
  process: Process[]
  intervenants: Intervenant[]
  libProcess: (c: string) => string
  nomDe: (m: string | null) => string
  onFermer: () => void
  onChange: () => Promise<void>
}) {
  const [etapes, setEtapes] = useState<Etape[]>([])
  const [pieces, setPieces] = useState<Piece[]>([])
  const [liens, setLiens] = useState<Record<string, string>>({})
  const [commentaire, setCommentaire] = useState('')
  const [resolution, setResolution] = useState(ticket.resolution || '')
  const [transfert, setTransfert] = useState('')
  const [occupe, setOccupe] = useState(false)
  const [erreur, setErreur] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  const recharger = useCallback(async () => {
    try {
      const [e, p] = await Promise.all([chargerEtapes(ticket.id), chargerPieces(ticket.id)])
      setEtapes(e)
      setPieces(p)
      setLiens(await liensPieces(p.map((x) => x.chemin)))
    } catch (err) {
      setErreur(messageErreur(err))
    }
  }, [ticket.id])

  useEffect(() => {
    void recharger()
    setResolution(ticket.resolution || '')
  }, [recharger, ticket.updated_at, ticket.resolution])

  const agir = async (f: () => Promise<void>) => {
    setOccupe(true)
    setErreur(null)
    try {
      await f()
      await onChange()
      await recharger()
    } catch (e) {
      setErreur(messageErreur(e))
    } finally {
      setOccupe(false)
    }
  }

  const destinataires = intervenants.filter((i) => i.actif && i.email)
  const btn = 'rounded-lg px-3 py-2 text-sm font-medium disabled:opacity-50'

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/30" onClick={onFermer}>
      <aside className="h-full w-full max-w-xl overflow-y-auto bg-white shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="sticky top-0 z-10 flex items-start justify-between border-b border-[#E2DFD8] bg-white px-5 py-4">
          <div>
            <div className="font-mono text-xs text-[#7A776F]">{ticket.numero}</div>
            <div className="mt-0.5 text-lg font-semibold">
              {libProcess(ticket.process_code)} · {ticket.agence}
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
              <Pastille statut={ticket.statut} />
              {ticket.bloquant && (
                <span className="rounded-full px-2.5 py-0.5 font-semibold text-white" style={{ background: ALERTE }}>
                  Bloquant
                </span>
              )}
              <span className="text-[#5B5A55]">{libelleType(ticket.type_probleme)}</span>
            </div>
          </div>
          <button type="button" onClick={onFermer} className="rounded-lg px-2 py-1 text-xl leading-none text-[#7A776F] hover:bg-[#F5F3EC]" aria-label="Fermer">
            ×
          </button>
        </div>

        <div className="space-y-5 px-5 py-4">
          <section>
            <div className="text-xs text-[#7A776F]">
              Ouvert le {fmtDateHeure(ticket.created_at)} par {ticket.auteur_nom || ticket.created_by}
              {ticket.document_ref && (
                <>
                  {' '}
                  · document <span className="font-mono">{ticket.document_ref}</span>
                </>
              )}
            </div>
            <p className="mt-2 whitespace-pre-wrap rounded-xl bg-[#FAF9F5] px-3 py-2.5 text-sm">{ticket.description}</p>
            <div className="mt-2 text-xs text-[#5B5A55]">
              Affecté à <b>{nomDe(ticket.assigne_email)}</b>
              {ticket.pris_en_charge_le && <> · pris en charge le {fmtDateHeure(ticket.pris_en_charge_le)}</>}
              {ticket.resolu_le && <> · résolu le {fmtDateHeure(ticket.resolu_le)}</>}
            </div>
            {ticket.statut === 'RESOLU' && ticket.resolution && (
              <p className="mt-2 whitespace-pre-wrap rounded-xl bg-[#E3EEDC] px-3 py-2.5 text-sm text-[#2F5320]">✓ {ticket.resolution}</p>
            )}
          </section>

          <section>
            <div className="flex items-center justify-between">
              <div className="text-sm font-semibold">Pièces jointes ({pieces.length})</div>
              <button type="button" onClick={() => inputRef.current?.click()} className="text-sm text-[#54459F] underline" disabled={occupe}>
                📎 Ajouter
              </button>
              <input
                ref={inputRef}
                type="file"
                multiple
                accept="image/*,application/pdf,.eml,.msg,.xlsx,.xls,.docx"
                className="hidden"
                onChange={(e) => {
                  const files = Array.from(e.target.files || [])
                  e.target.value = ''
                  if (files.length) void agir(async () => {
                    for (const f of files) await ajouterPiece(ticket.id, f)
                  })
                }}
              />
            </div>
            <div className="mt-2 grid grid-cols-3 gap-2">
              {pieces.map((p) => {
                const url = liens[p.chemin]
                return (
                  <a key={p.id} href={url} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-lg border border-[#E2DFD8] text-xs hover:border-[#54459F]">
                    {estImage(p.nom, p.type_mime) && url ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={url} alt={p.nom} className="h-24 w-full object-cover" />
                    ) : (
                      <div className="flex h-24 items-center justify-center bg-[#FAF9F5] text-2xl">📄</div>
                    )}
                    <div className="truncate px-2 py-1">{p.nom}</div>
                  </a>
                )
              })}
            </div>
          </section>

          {support && (
            <section className="rounded-xl border border-[#E2DFD8] p-3">
              <div className="text-sm font-semibold">Traitement</div>
              <div className="mt-2 flex flex-wrap gap-2">
                {ticket.statut === 'OUVERT' && (
                  <button type="button" disabled={occupe} className={btn} style={{ background: VIOLET, color: '#fff' }} onClick={() => agir(() => majTicket(ticket.id, { statut: 'PRIS_EN_CHARGE' }))}>
                    Je prends en charge
                  </button>
                )}
                {ticket.statut === 'RESOLU' && (
                  <button type="button" disabled={occupe} className={`${btn} bg-[#EFECE4]`} onClick={() => agir(() => majTicket(ticket.id, { statut: 'PRIS_EN_CHARGE' }))}>
                    Rouvrir
                  </button>
                )}
              </div>

              <div className="mt-3 grid gap-2 sm:grid-cols-3">
                <label className="text-xs text-[#7A776F]">
                  Process
                  <select
                    value={ticket.process_code}
                    disabled={occupe}
                    onChange={(e) => agir(() => majTicket(ticket.id, { process_code: e.target.value }))}
                    className="mt-1 w-full rounded-lg border border-[#D8D4CA] px-2 py-1.5 text-sm text-[#0B1220]"
                  >
                    {process.map((p) => (
                      <option key={p.code} value={p.code}>
                        {p.libelle}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-xs text-[#7A776F]">
                  Type
                  <select
                    value={ticket.type_probleme}
                    disabled={occupe}
                    onChange={(e) => agir(() => majTicket(ticket.id, { type_probleme: e.target.value as TypeProbleme }))}
                    className="mt-1 w-full rounded-lg border border-[#D8D4CA] px-2 py-1.5 text-sm text-[#0B1220]"
                  >
                    {TYPES_PROBLEME.map((t) => (
                      <option key={t.code} value={t.code}>
                        {t.libelle}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-xs text-[#7A776F]">
                  Bloquant
                  <select
                    value={ticket.bloquant ? 'oui' : 'non'}
                    disabled={occupe}
                    onChange={(e) => agir(() => majTicket(ticket.id, { bloquant: e.target.value === 'oui' }))}
                    className="mt-1 w-full rounded-lg border border-[#D8D4CA] px-2 py-1.5 text-sm text-[#0B1220]"
                  >
                    <option value="non">Non</option>
                    <option value="oui">Oui</option>
                  </select>
                </label>
              </div>

              <div className="mt-3 flex gap-2">
                <select value={transfert} onChange={(e) => setTransfert(e.target.value)} className="flex-1 rounded-lg border border-[#D8D4CA] px-2 py-1.5 text-sm">
                  <option value="">Transférer à…</option>
                  {destinataires.map((i) => (
                    <option key={i.id} value={i.email || ''}>
                      {i.nom} — {ORGANISATIONS[i.organisation]}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={occupe || !transfert}
                  className={`${btn} bg-[#EFECE4]`}
                  onClick={() =>
                    agir(async () => {
                      await majTicket(ticket.id, { assigne_email: transfert })
                      setTransfert('')
                    })
                  }
                >
                  Transférer
                </button>
              </div>

              {ticket.statut !== 'RESOLU' && (
                <div className="mt-3">
                  <textarea
                    value={resolution}
                    onChange={(e) => setResolution(e.target.value)}
                    rows={2}
                    placeholder="Solution apportée (visible par l’utilisateur)"
                    className="w-full rounded-lg border border-[#D8D4CA] px-3 py-2 text-sm"
                  />
                  <button
                    type="button"
                    disabled={occupe || !resolution.trim()}
                    className={`${btn} mt-2`}
                    style={{ background: '#3E6B2A', color: '#fff' }}
                    onClick={() => agir(() => majTicket(ticket.id, { statut: 'RESOLU', resolution: resolution.trim() }))}
                  >
                    Marquer résolu
                  </button>
                </div>
              )}
            </section>
          )}

          <section>
            <div className="text-sm font-semibold">Historique</div>
            <ol className="mt-2 space-y-2 border-l-2 border-[#E2DFD8] pl-3">
              {etapes.map((e) => (
                <li key={e.id} className="text-sm">
                  <div className="text-[11px] text-[#7A776F]">
                    {fmtDateHeure(e.at)} · {nomDe(e.auteur)}
                  </div>
                  <div className={e.type === 'COMMENTAIRE' ? 'whitespace-pre-wrap rounded-lg bg-[#F1EEF9] px-2.5 py-1.5' : ''}>{e.libelle}</div>
                </li>
              ))}
            </ol>
            <div className="mt-3 flex gap-2">
              <textarea
                value={commentaire}
                onChange={(e) => setCommentaire(e.target.value)}
                rows={2}
                placeholder="Ajouter un commentaire…"
                className="flex-1 rounded-lg border border-[#D8D4CA] px-3 py-2 text-sm"
              />
              <button
                type="button"
                disabled={occupe || !commentaire.trim()}
                className={`${btn} self-end`}
                style={{ background: MARINE, color: '#fff' }}
                onClick={() =>
                  agir(async () => {
                    await commenter(ticket.id, commentaire)
                    setCommentaire('')
                  })
                }
              >
                Envoyer
              </button>
            </div>
          </section>

          {erreur && <div className="rounded-lg bg-[#FCE9DF] px-3 py-2 text-sm text-[#A04A22]">{erreur}</div>}
        </div>
      </aside>
    </div>
  )
}

// ============================================================================
// Paramètres (support) : routage par process et intervenants
// ============================================================================
const INTERVENANT_VIDE = { nom: '', email: '', telephone: '', organisation: 'PROJET' as Organisation, domaines: [] as string[], agences: [] as string[], presence: '' }

function Parametres({
  process,
  intervenants,
  agences,
  onChange,
  onErreur,
}: {
  process: Process[]
  intervenants: Intervenant[]
  agences: string[]
  onChange: () => Promise<void>
  onErreur: (m: string | null) => void
}) {
  const [form, setForm] = useState<typeof INTERVENANT_VIDE & { id?: string }>(INTERVENANT_VIDE)
  const [occupe, setOccupe] = useState(false)

  const agir = async (f: () => Promise<void>) => {
    setOccupe(true)
    onErreur(null)
    try {
      await f()
      await onChange()
    } catch (e) {
      onErreur(messageErreur(e))
    } finally {
      setOccupe(false)
    }
  }

  const avecEmail = intervenants.filter((i) => i.actif && i.email)
  const bascule = (liste: string[], v: string) => (liste.includes(v) ? liste.filter((x) => x !== v) : [...liste, v])
  const champ = 'rounded-lg border border-[#D8D4CA] px-2.5 py-1.5 text-sm'

  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <div className={`${carte} p-4`}>
        <div className="text-sm font-semibold">Routage : qui reçoit les tickets de chaque process</div>
        <p className="mt-1 text-xs text-[#7A776F]">Le ticket est affecté automatiquement au responsable du process choisi par l’utilisateur. Ajoutez d’abord les intervenants à droite.</p>
        <table className="mt-3 w-full text-sm">
          <tbody>
            {process.map((p) => (
              <tr key={p.code} className="border-t border-[#EFECE4]">
                <td className="py-2 pr-2">{p.libelle}</td>
                <td className="py-2">
                  <select
                    value={p.responsable_email || ''}
                    disabled={occupe}
                    onChange={(e) => agir(() => majProcess(p.code, e.target.value || null))}
                    className={`${champ} w-full`}
                  >
                    <option value="">— non affecté —</option>
                    {avecEmail.map((i) => (
                      <option key={i.id} value={i.email || ''}>
                        {i.nom} ({ORGANISATIONS[i.organisation]})
                      </option>
                    ))}
                  </select>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className={`${carte} p-4`}>
        <div className="text-sm font-semibold">Intervenants du démarrage</div>
        <p className="mt-1 text-xs text-[#7A776F]">
          Équipe projet, BLG et key users. Un intervenant avec un e-mail voit et traite tous les tickets. Ces informations serviront aussi à la fiche « Qui appeler ? »
          par agence.
        </p>
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          <input value={form.nom} onChange={(e) => setForm({ ...form, nom: e.target.value })} placeholder="Nom" className={champ} />
          <select value={form.organisation} onChange={(e) => setForm({ ...form, organisation: e.target.value as Organisation })} className={champ}>
            {Object.entries(ORGANISATIONS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
          <input value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="E-mail (compte compagnon)" className={champ} />
          <input value={form.telephone} onChange={(e) => setForm({ ...form, telephone: e.target.value })} placeholder="Téléphone" className={champ} />
          <input value={form.presence} onChange={(e) => setForm({ ...form, presence: e.target.value })} placeholder="Présence (ex. 4 au 8 janvier)" className={`${champ} sm:col-span-2`} />
        </div>
        <div className="mt-2 text-xs text-[#7A776F]">Domaines</div>
        <div className="mt-1 flex flex-wrap gap-1">
          {process.map((p) => (
            <button
              key={p.code}
              type="button"
              onClick={() => setForm({ ...form, domaines: bascule(form.domaines, p.code) })}
              className="rounded-full border px-2 py-0.5 text-xs"
              style={form.domaines.includes(p.code) ? { background: VIOLET, color: '#fff', borderColor: VIOLET } : { borderColor: '#D8D4CA' }}
            >
              {p.libelle}
            </button>
          ))}
        </div>
        <div className="mt-2 text-xs text-[#7A776F]">Agences couvertes</div>
        <div className="mt-1 flex flex-wrap gap-1">
          {agences.map((a) => (
            <button
              key={a}
              type="button"
              onClick={() => setForm({ ...form, agences: bascule(form.agences, a) })}
              className="rounded-full border px-2 py-0.5 text-xs"
              style={form.agences.includes(a) ? { background: MARINE, color: '#fff', borderColor: MARINE } : { borderColor: '#D8D4CA' }}
            >
              {a}
            </button>
          ))}
        </div>
        <div className="mt-3 flex gap-2">
          <button
            type="button"
            disabled={occupe || !form.nom.trim()}
            className="rounded-lg px-3 py-2 text-sm font-medium text-white disabled:opacity-50"
            style={{ background: VIOLET }}
            onClick={() =>
              agir(async () => {
                await enregistrerIntervenant(form)
                setForm(INTERVENANT_VIDE)
              })
            }
          >
            {form.id ? 'Enregistrer' : 'Ajouter'}
          </button>
          {form.id && (
            <button type="button" className="rounded-lg bg-[#EFECE4] px-3 py-2 text-sm" onClick={() => setForm(INTERVENANT_VIDE)}>
              Annuler
            </button>
          )}
        </div>

        <ul className="mt-4 divide-y divide-[#EFECE4]">
          {intervenants.map((i) => (
            <li key={i.id} className="flex items-start justify-between gap-2 py-2 text-sm">
              <div>
                <div className="font-medium">
                  {i.nom} <span className="text-xs font-normal text-[#7A776F]">· {ORGANISATIONS[i.organisation]}</span>
                </div>
                <div className="text-xs text-[#5B5A55]">
                  {[i.telephone, i.email, i.presence].filter(Boolean).join(' · ')}
                  {i.agences.length > 0 && <> · {i.agences.join(', ')}</>}
                </div>
              </div>
              <div className="flex shrink-0 gap-2 text-xs">
                <button
                  type="button"
                  className="text-[#54459F] underline"
                  onClick={() =>
                    setForm({
                      id: i.id,
                      nom: i.nom,
                      email: i.email || '',
                      telephone: i.telephone || '',
                      organisation: i.organisation,
                      domaines: i.domaines,
                      agences: i.agences,
                      presence: i.presence || '',
                    })
                  }
                >
                  Modifier
                </button>
                <button type="button" className="text-[#A04A22] underline" disabled={occupe} onClick={() => agir(() => supprimerIntervenant(i.id))}>
                  Retirer
                </button>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}
