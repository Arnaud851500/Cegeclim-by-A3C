'use client'

/**
 * Tickets — Hotline technique / SAV (/hotline/tickets). Créé le 02/11/2026.
 *
 * Pipe des tickets : filtres filière / statut / niveau / « mes tickets »,
 * recherche (n°, client, chantier, n° de série), fiche détaillée à droite avec
 * la chronologie horodatée et les actions (prendre en charge, escalader,
 * résoudre, clore, rouvrir, commentaire). URL : ?id=<ticket>.
 * Suppression définitive d'un ticket (04/11/2026) : réservée au compte
 * valancha@gmail.com et a.valanchauskas@cegeclim-energies.com (RPC hotline_supprimer_ticket, migration 20261104b).
 * Revue du 12/11/2026 : plus d'état « Clos » (résolu = clos), colonne « Motif
 * de l'appel » (note rapide), rappels confiés à un N1 (filtre « Mes rappels »,
 * ?rappels=1), escalade vers un collaborateur N2 choisi, retour au niveau
 * inférieur, commentaire interne, historique complet et fiche ticket PDF.
 * Retours d'ergonomie du 13/11/2026 : colonne Statut en premier, en-têtes
 * triables, lignes colorées par statut (rose non pris, vert en cours, orange
 * attente client, violet escaladé), n° en rouge gras quand un autre hotliner a
 * le ticket ouvert, « Messagerie téléphonique », « En attente client »,
 * ticket résolu verrouillé + « Dupliquer », export CSV, tickets de test.
 */

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { supabase } from '@/lib/supabaseClient'
import { useAccess } from '@/components/AccessContext'
import HotlineHeader, { HotlineErreur, LogoSoleil, Pastille } from '@/components/hotline/HotlineHeader'
import PiecesJointes from '@/components/hotline/PiecesJointes'
import HistoriqueTicket from '@/components/hotline/HistoriqueTicket'
import FenetreNiveau from '@/components/hotline/FenetreNiveau'
import ZoneTexte from '@/components/hotline/ZoneTexte'
import { isoVersCourte } from '@/components/hotline/ChampDateCourte'
import { telechargerFicheTicket } from '@/lib/hotlineFiche'
import { construireCsv, nomFichierExport, regrouperCommentaires } from '@/lib/hotlineCsv'
import FiltresClassification, { FILTRE_CLASSIF_VIDE, type FiltreClassif } from '@/components/hotline/FiltresClassification'
import ClassificationTicket, { patchClassif, useClassification, valeursDepuisTicket, type ValeursClassif } from '@/components/hotline/ClassificationTicket'
import {
  FILIERES,
  GAMMES,
  NATURES,
  STATUTS,
  styleStatut,
  estResolu,
  ajouterEtape,
  chargerEtapes,
  chargerCollaborateurs,
  COLLABORATEURS_VIDE,
  nomCollaborateur,
  demanderRappel,
  redescendre,
  escalader,
  chargerFiliereParDefaut,
  estRechercheTelephone,
  motifTelephone,
  telContient,
  marqueSoleil,
  libelleEquipementSoleil,
  styleSeverite,
  fmtDateHeure,
  fmtDuree,
  fmtTel,
  issueRequise,
  libelleFiliere,
  libelleNiveau,
  libelleGamme,
  libelleMotif,
  libelleNature,
  majTicket,
  messageErreur,
  resoudre,
  consulteParUnAutre,
  dupliquerTicket,
  messagerieTelephonique,
  mettreEnAttenteClient,
  serieOnduleurCourt,
  relancerRappel,
  mesValeursRappel,
  signalerConsultation,
  COMPTES_IMPORT_HISTORIQUE,
  serieBatterieCourt,
  type Collaborateurs,
  type Etape,
  type Filiere,
  type Statut,
  type Ticket,
} from '@/lib/hotline'

type FiltreStatut = 'ACTIFS' | Statut | 'TOUS'

/** (13/11/2026) Colonnes triables de la liste. */
type ColTri = 'statut' | 'numero' | 'opened_at' | 'filiere' | 'client' | 'description' | 'chantier' | 'niveau' | 'assigne' | 'duree'
// (04/12/2026) « Pour traitement » : non résolu, toujours en fin de liste.
const RANG_STATUT: Record<string, number> = { OUVERT: 0, EN_COURS: 1, ATTENTE_CLIENT: 2, ESCALADE: 3, RESOLU: 4, CLOS: 4, POUR_TRAITEMENT: 5 }
const STATUTS_ACTIFS: Statut[] = ['OUVERT', 'EN_COURS', 'ATTENTE_CLIENT', 'ESCALADE', 'POUR_TRAITEMENT']

function telecharger(nom: string, contenu: string) {
  const url = URL.createObjectURL(new Blob([contenu], { type: 'text/csv;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = nom
  a.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 2000)
}

export default function HotlineTicketsWrapper() {
  return (
    <Suspense fallback={<div className="p-10 text-sm text-slate-500">Chargement…</div>}>
      <HotlineTickets />
    </Suspense>
  )
}

function HotlineTickets() {
  const params = useSearchParams()
  const selectedId = params.get('id')
  const { email } = useAccess()

  const [tickets, setTickets] = useState<Ticket[]>([])
  const [loading, setLoading] = useState(true)
  const [erreur, setErreur] = useState<string | null>(null)
  const [filiere, setFiliere] = useState<Filiere | 'TOUTES'>('TOUTES')
  // (13/11/2026) Filtre par défaut sur l'environnement hotline de l'utilisateur (modifiable).
  // (04/12/2026) À défaut d'environnement renseigné sur le profil, filière très
  // majoritaire de ses tickets des 90 derniers jours (ex. hotliner Thermie).
  const filiereDefautAppliquee = useRef(false)
  useEffect(() => {
    if (!email || filiereDefautAppliquee.current) return
    filiereDefautAppliquee.current = true
    chargerFiliereParDefaut(email)
      .then((f) => {
        if (f) setFiliere((cur) => (cur === 'TOUTES' ? f : cur))
      })
      .catch(() => undefined)
  }, [email])
  const [statut, setStatut] = useState<FiltreStatut>('ACTIFS')
  const [niveau, setNiveau] = useState<number | 0>(0)
  const [mesTickets, setMesTickets] = useState(false)
  // (12/11/2026) Tickets dont le client est à rappeler par moi.
  const [mesRappels, setMesRappels] = useState(params.get('rappels') === '1')
  const [collaborateurs, setCollaborateurs] = useState<Collaborateurs>(COLLABORATEURS_VIDE)
  useEffect(() => {
    chargerCollaborateurs().then(setCollaborateurs).catch(() => undefined)
  }, [])
  // Lien « 📞 clients à rappeler » de l'en-tête.
  const rappelsDemandes = params.get('rappels') === '1'
  useEffect(() => {
    if (rappelsDemandes) setMesRappels(true)
  }, [rappelsDemandes])
  const [recherche, setRecherche] = useState('')
  // Filtres de classification (08/11/2026) : '' = tous, '-' = non renseigné.
  const [classifF, setClassifF] = useState<FiltreClassif>(FILTRE_CLASSIF_VIDE)
  const [natureF, setNatureF] = useState('')
  const [gammeF, setGammeF] = useState('')
  const { classif } = useClassification()
  // Filtre sur la date de création (06/11/2026) : bornes incluses, dates locales AAAA-MM-JJ.
  const [du, setDu] = useState('')
  const [au, setAu] = useState('')

  // (04/12/2026) Recherche libre : interrogée en base (tous statuts, tout
  // l'historique, au-delà des 10 000 tickets chargés), 400 ms après la frappe.
  const [rechercheServeur, setRechercheServeur] = useState('')
  useEffect(() => {
    const h = window.setTimeout(() => setRechercheServeur(recherche.trim()), 400)
    return () => window.clearTimeout(h)
  }, [recherche])
  const rechercheActive = Boolean(rechercheServeur)

  // (04/12/2026) Dernière mise à jour de la liste (actualisation auto + bouton).
  const [majLe, setMajLe] = useState<Date | null>(null)

  const charger = useCallback(async (silencieux = false) => {
    if (!silencieux) setLoading(true)
    try {
      // Jusqu'à 10 000 tickets, lus par pages de 1 000 (plafond de l'API).
      const MAX = 10_000
      const PAGE = 1_000
      const tous: Ticket[] = []
      // (27/11/2026) Mes rappels : mon e-mail, plus « ADV » pour les collaborateurs ADV.
      const valeursRappel = mesRappels ? await mesValeursRappel(email) : []
      for (let debut = 0; debut < MAX; debut += PAGE) {
        let query = supabase.from('hotline_tickets').select('*').order('opened_at', { ascending: false }).order('id').range(debut, debut + PAGE - 1)
        if (filiere !== 'TOUTES') query = query.eq('filiere', filiere)
        // (04/12/2026) Recherche libre : tous statuts, le filtre de statut est ignoré.
        if (rechercheServeur) {
          const terme = rechercheServeur.replace(/["\\*%,()]/g, ' ').replace(/\s+/g, ' ').trim()
          const conditions = terme
            ? ['numero', 'intitule_tiers', 'numero_tiers', 'contact_nom', 'chantier', 'numero_serie', 'serie_ge', 'modele_ge', 'reference_article', 'code_defaut', 'telephone_appelant', 'description'].map(
                (col) => `${col}.ilike."*${terme}*"`,
              )
            : []
          if (estRechercheTelephone(rechercheServeur)) {
            const motif = motifTelephone(rechercheServeur)
            if (motif) conditions.push(`telephone_appelant.ilike."${motif}"`)
          }
          if (conditions.length) query = query.or(conditions.join(','))
        } else if (statut === 'ACTIFS') query = query.in('statut', STATUTS_ACTIFS)
        else if (statut !== 'TOUS') query = query.eq('statut', statut)
        if (niveau) query = query.eq('niveau', niveau)
        if (mesTickets && email) query = query.eq('assigne_a', email)
        if (mesRappels && email) query = query.in('rappel_par', valeursRappel)
        if (du) query = query.gte('opened_at', new Date(`${du}T00:00:00`).toISOString())
        if (au) query = query.lt('opened_at', new Date(new Date(`${au}T00:00:00`).getTime() + 86_400_000).toISOString())
        for (const [col, v] of [['symptome', classifF.symptome], ['organe', classifF.organe], ['issue', classifF.issue], ['nature', natureF], ['gamme', gammeF]] as const) {
          if (v === '-') query = query.is(col, null)
          else if (v) query = query.eq(col, v)
        }
        if (classifF.action === '-') query = query.is('actions', null)
        else if (classifF.action) query = query.contains('actions', [classifF.action])
        const { data, error } = await query
        if (error) throw error
        const lot = (data || []) as Ticket[]
        tous.push(...lot)
        if (lot.length < PAGE) break
      }
      setTickets(tous)
      setMajLe(new Date())
    } catch (e) {
      // Actualisation automatique : une coupure réseau ponctuelle ne s'affiche pas.
      if (!silencieux) setErreur(messageErreur(e))
    } finally {
      if (!silencieux) setLoading(false)
    }
  }, [filiere, statut, niveau, mesTickets, mesRappels, email, du, au, classifF, natureF, gammeF, rechercheServeur])

  useEffect(() => {
    void charger()
  }, [charger])

  // (04/12/2026) Actualisation automatique toutes les 60 s, filtres et sélection
  // conservés, sans écran de chargement ; suspendue quand l'onglet est masqué et
  // relancée dès qu'il redevient visible.
  useEffect(() => {
    const tic = () => {
      if (document.visibilityState === 'visible') void charger(true)
    }
    const h = window.setInterval(tic, 60_000)
    document.addEventListener('visibilitychange', tic)
    return () => {
      window.clearInterval(h)
      document.removeEventListener('visibilitychange', tic)
    }
  }, [charger])

  // Tri par clic sur l'en-tête (2e clic = ordre inverse, 3e = ordre par défaut).
  const [tri, setTri] = useState<{ col: ColTri; sens: 1 | -1 } | null>(null)
  function trierPar(col: ColTri) {
    setTri((t) => (!t || t.col !== col ? { col, sens: 1 } : t.sens === 1 ? { col, sens: -1 } : null))
  }

  const filtres = useMemo(() => {
    const q = recherche.trim().toLowerCase()
    // (04/12/2026) N° de téléphone : comparé sur les chiffres seuls (points,
    // barres, espaces, +33, saisie partielle acceptés).
    const tel = estRechercheTelephone(q)
    const liste = !q
      ? tickets
      : tickets.filter(
          (t) =>
            (tel && telContient(t.telephone_appelant, q)) ||
            [t.numero, t.intitule_tiers, t.numero_tiers, t.contact_nom, t.chantier, t.numero_serie, t.serie_ge, t.modele_ge, t.reference_article, t.code_defaut, t.telephone_appelant, t.description]
              .filter(Boolean)
              .some((v) => String(v).toLowerCase().includes(q)),
        )
    // (20/11/2026) Tri par défaut : nombre de « le client rappelle » décroissant,
    // puis Non pris / En cours / Attente client (escaladés et résolus ensuite),
    // puis du plus récent au plus ancien.
    if (!tri)
      return [...liste].sort(
        (a, b) =>
          // (04/12/2026) « Pour traitement » toujours en fin de liste, même avec des rappels client.
          Number(a.statut === 'POUR_TRAITEMENT') - Number(b.statut === 'POUR_TRAITEMENT') ||
          (b.nb_rappels_client || 0) - (a.nb_rappels_client || 0) ||
          (RANG_STATUT[a.statut] ?? 9) - (RANG_STATUT[b.statut] ?? 9) ||
          String(b.opened_at).localeCompare(String(a.opened_at)),
      )
    const maintenant = Date.now()
    const cle = (t: Ticket): string | number => {
      switch (tri.col) {
        case 'statut':
          return RANG_STATUT[t.statut] ?? 9
        case 'numero':
          return t.numero
        case 'opened_at':
          return t.opened_at
        case 'filiere':
          return `${libelleMotif(t.motif)} ${libelleNature(t.nature)} ${libelleGamme(t.gamme)}`
        case 'client':
          return (t.intitule_tiers || t.numero_tiers || '').toLowerCase()
        case 'description':
          return (t.description || '').toLowerCase()
        case 'chantier':
          return [t.chantier, t.numero_serie].filter(Boolean).join(' ').toLowerCase()
        case 'niveau':
          return t.niveau
        case 'assigne':
          return nomCollaborateur(t.assigne_a, collaborateurs).toLowerCase()
        case 'duree':
          return new Date(t.resolved_at || t.closed_at || maintenant).getTime() - new Date(t.opened_at).getTime()
      }
    }
    return [...liste].sort((a, b) => {
      const va = cle(a)
      const vb = cle(b)
      // Valeurs vides toujours en fin de liste.
      if (va === '' && vb !== '') return 1
      if (vb === '' && va !== '') return -1
      const r = typeof va === 'number' && typeof vb === 'number' ? va - vb : String(va).localeCompare(String(vb), 'fr', { numeric: true })
      return r * tri.sens || String(b.opened_at).localeCompare(String(a.opened_at))
    })
  }, [tickets, recherche, tri, collaborateurs])

  // Présence (13/11/2026) : tickets ouverts dans la console d'un hotliner,
  // relus toutes les 30 s sans recharger toute la liste.
  const [presences, setPresences] = useState<Map<string, { consulte_par: string; consulte_le: string }>>(new Map())
  useEffect(() => {
    let actif = true
    const lire = async () => {
      const { data } = await supabase
        .from('hotline_tickets')
        .select('id, consulte_par, consulte_le')
        .gt('consulte_le', new Date(Date.now() - 3 * 60 * 1000).toISOString())
      if (actif) setPresences(new Map(((data || []) as Array<{ id: string; consulte_par: string; consulte_le: string }>).map((r) => [r.id, r])))
    }
    void lire()
    const h = window.setInterval(lire, 30_000)
    return () => {
      actif = false
      window.clearInterval(h)
    }
  }, [])
  // (20/11/2026) Lignes sur 2 lignes : pas de retour à la ligne dans les cellules,
  // sauf quand la fiche du ticket sélectionné réduit la largeur de la liste.
  const compact = selectedId ? '' : 'whitespace-nowrap'
  const autreHotliner = (t: Ticket) => {
    const p = presences.get(t.id)
    return p && consulteParUnAutre(p, email) ? p.consulte_par : null
  }

  // Export CSV manuel (13/11/2026) : les tickets affichés, commentaires visibles compris.
  const [exportEnCours, setExportEnCours] = useState(false)
  async function exporterCsv() {
    setExportEnCours(true)
    try {
      const ids = filtres.map((t) => t.id)
      const etapes: Array<{ ticket_id: string; at: string; auteur: string; type: string; libelle: string }> = []
      for (let i = 0; i < ids.length; i += 200) {
        const { data, error } = await supabase
          .from('hotline_ticket_etapes')
          .select('ticket_id, at, auteur, type, libelle')
          .in('ticket_id', ids.slice(i, i + 200))
          .in('type', ['NOTE_RAPIDE', 'COMMENTAIRE', 'RESOLUTION'])
          .order('at')
          .limit(20_000)
        if (error) throw error
        etapes.push(...((data || []) as typeof etapes))
      }
      telecharger(nomFichierExport(), construireCsv(filtres as unknown as Record<string, unknown>[], regrouperCommentaires(etapes)))
    } catch (e) {
      setErreur(messageErreur(e))
    } finally {
      setExportEnCours(false)
    }
  }

  // (27/11/2026) Valeurs de « rappel_par » qui me concernent (e-mail, + « ADV » pour l'ADV).
  const [mesRappelsValeurs, setMesRappelsValeurs] = useState<string[]>([])
  useEffect(() => {
    let actif = true
    void mesValeursRappel(email).then((v) => actif && setMesRappelsValeurs(v.map((x) => x.toLowerCase())))
    return () => {
      actif = false
    }
  }, [email])

  const compteurs = useMemo(() => {
    const c = { n1: 0, n2: 0, n3: 0, escalades: 0, rappels: 0 }
    tickets.forEach((t) => {
      if (t.rappel_par && mesRappelsValeurs.includes(t.rappel_par.toLowerCase())) c.rappels += 1
      if (t.niveau === 1) c.n1 += 1
      if (t.niveau === 2) c.n2 += 1
      if (t.niveau === 3) c.n3 += 1
      if (t.statut === 'ESCALADE') c.escalades += 1
    })
    return c
  }, [tickets, mesRappelsValeurs])

  // (20/11/2026) Ouverture / fermeture de la fiche par l'API History native (prise
  // en compte par useSearchParams) : pas d'aller-retour serveur, donc pas de fiche
  // « bloquée » quand un déploiement a eu lieu pendant que l'écran était ouvert.
  function ouvrir(id: string | null) {
    window.history.replaceState(null, '', id ? `/hotline/tickets?id=${id}` : '/hotline/tickets')
  }

  return (
    <div className="min-h-screen bg-[#F4F3F0] pb-16">
      <HotlineHeader
        titre="Tickets"
        logo={filiere === 'PV' ? <LogoSoleil /> : null}
        sousTitre={`Suivi des tickets ouverts, escalades ${libelleNiveau(2, filiere === 'TOUTES' ? null : filiere)} / ${libelleNiveau(3, filiere === 'TOUTES' ? null : filiere)} et historique`}
        actions={
          <>
            <button
              type="button"
              onClick={exporterCsv}
              disabled={exportEnCours || loading || !filtres.length}
              title="Exporte les tickets affichés (filtres appliqués), commentaires visibles compris"
              className="h-9 rounded-lg border border-[color:var(--cg-hdr-line)] px-3 py-1.5 text-sm font-semibold text-[color:var(--cg-hdr-ink-2)] hover:border-[#B4761A] disabled:opacity-50"
            >
              {exportEnCours ? 'Export…' : `⬇ Export CSV (${filtres.length})`}
            </button>
            {COMPTES_IMPORT_HISTORIQUE.includes(String(email || '').toLowerCase()) ? (
              <Link href="/hotline/import" className="h-9 rounded-lg border border-[color:var(--cg-hdr-line)] px-3 py-1.5 text-sm font-semibold text-[color:var(--cg-hdr-ink-2)] hover:border-[#B4761A]">
                Import CSV (reprise)
              </Link>
            ) : null}
          </>
        }
      />

      <div className="mx-auto flex w-full max-w-[1760px] flex-wrap items-center gap-2 px-4 pt-3 md:px-8">
        <span className="inline-flex items-center gap-1.5 rounded-full border border-[#E2DFD8] bg-white px-3 py-1 text-[12px] text-slate-600">
          <span className="text-[14px] font-bold text-slate-900">{filtres.length}</span> ticket{filtres.length > 1 ? 's' : ''} affiché{filtres.length > 1 ? 's' : ''}
        </span>
        <button
          type="button"
          onClick={() => setMesRappels((v) => !v)}
          title="Afficher seulement les tickets dont le client est à rappeler par moi (cliquer à nouveau pour tout afficher)"
          className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[12px] font-semibold ${mesRappels ? 'border-[#7A5EA8] bg-[#ECE5F8] text-[#5B3F8C]' : 'border-[#D9CCEB] bg-[#F7F4FC] text-[#5B3F8C] hover:border-[#7A5EA8]'}`}
        >
          📞 <span className="text-[14px] font-bold">{compteurs.rappels}</span> rappel{compteurs.rappels > 1 ? 's' : ''} pour moi
          {mesRappels ? <span className="font-normal">· filtre actif ✕</span> : null}
        </button>
        {/* (04/12/2026) Actualisation : automatique toutes les 60 s, ou à la demande, filtres conservés. */}
        <button
          type="button"
          onClick={() => void charger(true).then(() => undefined)}
          title="Recharge les tickets en gardant les filtres, la recherche et le ticket ouvert (actualisation automatique toutes les 60 s)"
          className="inline-flex items-center gap-1.5 rounded-full border border-[#D8D3C8] bg-white px-3 py-1 text-[12px] font-semibold text-slate-700 hover:border-[#B4761A]"
        >
          ↻ Actualiser
          {majLe ? (
            <span className="font-normal text-slate-500">
              · à jour {majLe.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
            </span>
          ) : null}
        </button>
      </div>

      <div className="mt-3 border-y border-[#E2DFD8] bg-[#F4F3F0]">
        <div className="mx-auto flex w-full max-w-[1760px] flex-wrap items-center gap-2 px-4 py-2 md:px-8 xl:flex-nowrap">
          <div className="flex shrink-0 rounded-lg border border-[#D8D3C8] bg-white p-0.5 text-[13px]">
            {(['TOUTES', ...FILIERES.map((f) => f.value)] as Array<Filiere | 'TOUTES'>).map((f) => (
              <button key={f} type="button" onClick={() => setFiliere(f)} className={`rounded-md px-3 py-1 font-semibold ${filiere === f ? 'bg-[#0B1220] text-white' : 'text-slate-600'}`}>
                {f === 'TOUTES' ? 'Toutes filières' : libelleFiliere(f)}
              </button>
            ))}
          </div>
          <select
            value={rechercheActive ? 'TOUS' : statut}
            onChange={(e) => setStatut(e.target.value as FiltreStatut)}
            disabled={rechercheActive}
            title={rechercheActive ? 'Recherche libre en cours : elle porte sur tous les statuts (le filtre revient à l’effacement de la recherche)' : undefined}
            className="h-8 shrink-0 rounded-lg border border-[#D8D3C8] bg-white px-2 text-[13px] disabled:bg-[#F4F3F0] disabled:text-slate-500"
          >
            <option value="ACTIFS">Non résolus</option>
            {(Object.keys(STATUTS) as Statut[]).map((s) => (
              <option key={s} value={s}>
                {STATUTS[s].label}
              </option>
            ))}
            <option value="TOUS">Tous les statuts</option>
          </select>
          <select value={niveau} onChange={(e) => setNiveau(Number(e.target.value))} className="h-8 rounded-lg border border-[#D8D3C8] bg-white px-2 text-[13px]">
            <option value={0}>Tous niveaux</option>
            <option value={1}>{libelleNiveau(1, filiere === 'TOUTES' ? null : filiere)}</option>
            <option value={2}>{libelleNiveau(2, filiere === 'TOUTES' ? null : filiere)}</option>
            <option value={3}>{libelleNiveau(3, filiere === 'TOUTES' ? null : filiere)}</option>
          </select>
          <label className="flex shrink-0 items-center gap-1.5 text-[12px] text-slate-600">
            <input type="checkbox" checked={mesTickets} onChange={(e) => setMesTickets(e.target.checked)} className="h-3.5 w-3.5 accent-[#B4761A]" />
            Mes tickets
          </label>
          <div className="flex shrink-0 items-center gap-1.5 text-[12px] text-slate-600">
            <span className="font-semibold">Créés du</span>
            <input type="date" value={du} max={au || undefined} onChange={(e) => setDu(e.target.value)} className="h-9 rounded-lg border border-[#D8D3C8] bg-white px-2 text-[12px] text-slate-900" />
            <span className="font-semibold">au</span>
            <input type="date" value={au} min={du || undefined} onChange={(e) => setAu(e.target.value)} className="h-9 rounded-lg border border-[#D8D3C8] bg-white px-2 text-[12px] text-slate-900" />
            <select
              value=""
              onChange={(e) => {
                const v = e.target.value
                const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
                const auj = new Date()
                if (v === 'AUJ') {
                  setDu(iso(auj))
                  setAu(iso(auj))
                } else if (v === 'HIER') {
                  const h = new Date(auj.getTime() - 86_400_000)
                  setDu(iso(h))
                  setAu(iso(h))
                } else if (v === '7J' || v === '30J') {
                  setDu(iso(new Date(auj.getTime() - (v === '7J' ? 6 : 29) * 86_400_000)))
                  setAu(iso(auj))
                } else if (v === 'MOIS') {
                  setDu(iso(new Date(auj.getFullYear(), auj.getMonth(), 1)))
                  setAu(iso(auj))
                } else if (v === 'MOIS_PREC') {
                  setDu(iso(new Date(auj.getFullYear(), auj.getMonth() - 1, 1)))
                  setAu(iso(new Date(auj.getFullYear(), auj.getMonth(), 0)))
                } else if (v === 'ANNEE') {
                  setDu(iso(new Date(auj.getFullYear(), 0, 1)))
                  setAu(iso(auj))
                } else if (v === 'TOUT') {
                  setDu('')
                  setAu('')
                }
              }}
              className="h-9 rounded-lg border border-[#D8D3C8] bg-white px-2 text-[12px] text-slate-700"
            >
              <option value="">Période…</option>
              <option value="AUJ">Aujourd’hui</option>
              <option value="HIER">Hier</option>
              <option value="7J">7 derniers jours</option>
              <option value="30J">30 derniers jours</option>
              <option value="MOIS">Ce mois-ci</option>
              <option value="MOIS_PREC">Mois précédent</option>
              <option value="ANNEE">Depuis le 1er janvier</option>
              <option value="TOUT">Toutes les dates</option>
            </select>
            {du || au ? (
              <button type="button" onClick={() => { setDu(''); setAu('') }} className="font-semibold text-slate-500 underline">
                Effacer
              </button>
            ) : null}
          </div>
          <input
            value={recherche}
            onChange={(e) => setRecherche(e.target.value)}
            placeholder="Recherche libre sur tous les statuts : n° ticket, client, chantier, n° de série, téléphone (06 12…, 06.12…, +33…, partiel)…"
            title="La recherche libre porte sur tous les statuts et tout l’historique. Téléphone : points, barres, espaces, +33 ou numéro partiel acceptés."
            className="h-9 min-w-[200px] flex-1 rounded-lg border border-[#D8D3C8] bg-white px-2.5 text-[13px] outline-none focus:border-[#B4761A]"
          />
          {recherche ? (
            <button type="button" onClick={() => setRecherche('')} title="Effacer la recherche (le filtre de statut reprend)" className="shrink-0 text-[12px] font-semibold text-slate-500 underline">
              Effacer
            </button>
          ) : null}
        </div>
        <div className="mx-auto flex w-full max-w-[1760px] flex-wrap items-center gap-2 px-4 pb-2 md:px-8">
          <span className="text-[11px] font-bold uppercase tracking-[0.06em] text-slate-500">Classification</span>
          <select value={natureF} onChange={(e) => setNatureF(e.target.value)} className={`h-8 rounded-lg border bg-white px-2 text-[13px] ${natureF ? 'border-[#1E4E8C] font-semibold text-[#1E4E8C]' : 'border-[#D8D3C8] text-slate-700'}`}>
            <option value="">Toutes natures</option>
            <option value="-">Nature non renseignée</option>
            {NATURES.map((n) => (
              <option key={n.value} value={n.value}>
                {n.label}
              </option>
            ))}
          </select>
          <select value={gammeF} onChange={(e) => setGammeF(e.target.value)} className={`h-8 rounded-lg border bg-white px-2 text-[13px] ${gammeF ? 'border-[#1E4E8C] font-semibold text-[#1E4E8C]' : 'border-[#D8D3C8] text-slate-700'}`}>
            <option value="">Toutes gammes</option>
            <option value="-">Gamme non renseignée</option>
            {GAMMES.map((g) => (
              <option key={g.value} value={g.value}>
                {g.label}
              </option>
            ))}
          </select>
          <FiltresClassification valeur={classifF} onChange={setClassifF} classif={classif} />
        </div>
      </div>

      <main className="mx-auto w-full max-w-[1760px] px-4 py-5 md:px-8">
        {erreur ? <HotlineErreur message={erreur} onClose={() => setErreur(null)} /> : null}

        <div className={`grid grid-cols-1 gap-4 ${selectedId ? 'xl:grid-cols-[minmax(0,1fr)_520px]' : ''}`}>
          <section className="min-w-0 rounded-2xl border border-[#E2DFD8] bg-white">
            <div className="flex flex-wrap items-center gap-3 border-b border-[#EFEDE8] px-3 py-2 text-[11px] text-slate-600">
              {STATUTS_ACTIFS.map((s) => (
                <span key={s} className="flex items-center gap-1.5">
                  <span className="inline-block h-3 w-5 rounded-sm border" style={{ background: STATUTS[s].row, borderColor: STATUTS[s].tone }} />
                  {STATUTS[s].label}
                </span>
              ))}
              <span className="font-extrabold text-[#C81E1E]">TICK… en rouge = ouvert par un autre hotliner</span>
            </div>
            <div className="max-h-[calc(100vh-230px)] overflow-auto">
              <table className={`w-full text-[13px] ${selectedId ? 'min-w-[1100px]' : 'min-w-[1250px]'}`}>
                <thead className="sticky top-0 z-10 bg-[#FAF9F7] text-[11px] uppercase tracking-[0.05em] text-slate-500 shadow-[0_1px_0_#E2DFD8]">
                  <tr>
                    {(
                      [
                        ['statut', 'Statut', 'text-left'],
                        ['numero', 'Ticket', 'text-left'],
                        ['opened_at', 'Ouvert', 'text-left'],
                        ['filiere', 'Motif', 'text-left'],
                        ['client', 'Client', 'text-left'],
                        ['description', 'Motif de l’appel', 'text-left'],
                        ['chantier', 'Chantier / n° série', 'text-left'],
                        ['niveau', 'Niv.', 'text-center'],
                        ['assigne', 'Assigné', 'text-left'],
                        ['duree', 'Durée', 'text-right'],
                      ] as Array<[ColTri, string, string]>
                    ).map(([col, label, align]) => (
                      <th key={col} className={`bg-[#FAF9F7] px-3 py-2 ${align}`}>
                        <button
                          type="button"
                          onClick={() => trierPar(col)}
                          title="Trier (cliquer à nouveau pour inverser)"
                          className={`inline-flex items-center gap-1 uppercase tracking-[0.05em] hover:text-slate-900 ${tri?.col === col ? 'font-bold text-slate-900' : ''}`}
                        >
                          {label}
                          <span className="text-[10px]">{tri?.col === col ? (tri.sens === 1 ? '▲' : '▼') : '↕'}</span>
                        </button>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr>
                      <td colSpan={10} className="px-3 py-10 text-center text-slate-500">
                        Chargement des tickets…
                      </td>
                    </tr>
                  ) : !filtres.length ? (
                    <tr>
                      <td colSpan={10} className="px-3 py-10 text-center text-slate-500">
                        Aucun ticket pour ces filtres.
                      </td>
                    </tr>
                  ) : (
                    filtres.map((t) => {
                      const autre = autreHotliner(t)
                      const sev = styleSeverite(t.severite)
                      return (
                      <tr
                        key={t.id}
                        onClick={() => ouvrir(t.id)}
                        style={{ background: t.id === selectedId ? '#FDF7EA' : styleStatut(t.statut).row }}
                        className={`cursor-pointer border-t border-[#EFEDE8] hover:brightness-[0.97] ${t.id === selectedId ? 'outline outline-2 -outline-offset-2 outline-[#B4761A]' : ''}`}
                      >
                        <td className={`px-3 py-1.5 ${compact}`}>
                          <Pastille {...styleStatut(t.statut)} />
                          {sev ? (
                            <div className="mt-0.5">
                              <Pastille label={sev.label} tone={sev.tone} bg={sev.bg} />
                            </div>
                          ) : null}
                          {t.nb_rappels_client ? (
                            <div className="mt-0.5" title="Nombre de fois où le client a rappelé (bouton « Le client rappelle »)">
                              <Pastille label={`🔁 ${t.nb_rappels_client} rappel${t.nb_rappels_client > 1 ? 's' : ''} client`} tone="#5B3F8C" bg="#ECE5F8" />
                            </div>
                          ) : null}
                        </td>
                        <td className={`px-3 py-1.5 ${compact} ${autre ? 'font-extrabold text-[#C81E1E]' : 'font-semibold text-slate-900'}`} title={autre ? `Ouvert en ce moment par ${nomCollaborateur(autre, collaborateurs)}` : undefined}>
                          {t.numero}
                          {t.est_test ? <span className="ml-1.5 rounded bg-[#5F6670] px-1 py-px text-[10px] font-bold text-white">TEST</span> : null}
                          {autre || t.rappel_par ? (
                            <div className="text-[11px]">
                              {autre ? <span className="font-bold text-[#C81E1E]">● {nomCollaborateur(autre, collaborateurs)} </span> : null}
                              {t.rappel_par ? (
                                <span className="font-semibold text-[#5B3F8C]" title="Client à rappeler">
                                  📞 {nomCollaborateur(t.rappel_par, collaborateurs)}
                                </span>
                              ) : null}
                            </div>
                          ) : null}
                        </td>
                        <td className={`px-3 py-1.5 text-slate-600 ${compact}`}>{fmtDateHeure(t.opened_at)}</td>
                        <td className={`px-3 py-1.5 text-slate-700 ${compact}`}>
                          {libelleMotif(t.motif)}
                          {t.nature || t.gamme ? <div className="text-[11px] text-slate-500">{[libelleNature(t.nature), libelleGamme(t.gamme)].filter(Boolean).join(' · ')}</div> : null}
                        </td>
                        <td className={`px-3 py-1.5 ${selectedId ? '' : 'max-w-[260px]'}`}>
                          <div className={`font-medium text-slate-900 ${selectedId ? '' : 'truncate'}`} title={t.intitule_tiers || undefined}>
                            {t.intitule_tiers || t.numero_tiers || fmtTel(t.telephone_appelant) || '—'}
                          </div>
                          {t.contact_nom ? <div className={`text-[11px] text-slate-500 ${selectedId ? '' : 'truncate'}`}>{t.contact_nom}</div> : null}
                        </td>
                        <td className="max-w-[300px] px-3 py-1.5 text-[12px] text-slate-700">
                          <div className="line-clamp-2" title={t.description || undefined}>
                            {t.description || <span className="text-slate-400">—</span>}
                          </div>
                        </td>
                        <td className={`px-3 py-1.5 text-slate-600 ${selectedId ? '' : 'max-w-[220px]'}`}>
                          <div className="line-clamp-2">{[t.chantier, t.numero_serie].filter(Boolean).join(' · ') || '—'}</div>
                        </td>
                        <td className="px-3 py-1.5 text-center font-semibold">{libelleNiveau(t.niveau, t.filiere)}</td>
                        <td className={`px-3 py-1.5 text-[12px] text-slate-500 ${compact}`}>{t.assigne_a ? nomCollaborateur(t.assigne_a, collaborateurs) : '—'}</td>
                        <td className={`px-3 py-1.5 text-right text-slate-600 ${compact}`}>{fmtDuree(t.opened_at, t.resolved_at || t.closed_at || new Date().toISOString())}</td>
                      </tr>
                      )
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>

          {selectedId ? (
            <FicheTicket
              id={selectedId}
              collaborateurs={collaborateurs}
              onClose={() => ouvrir(null)}
              onChange={() => void charger(true)}
              onSupprime={() => {
                ouvrir(null)
                void charger()
              }}
            />
          ) : null}
        </div>
      </main>
    </div>
  )
}

const SUPPRESSION_AUTORISEE = ['valancha@gmail.com', 'a.valanchauskas@cegeclim-energies.com']

function FicheTicket({
  id,
  collaborateurs,
  onClose,
  onChange,
  onSupprime,
}: {
  id: string
  collaborateurs: Collaborateurs
  onClose: () => void
  onChange: () => void
  onSupprime: () => void
}) {
  const { email } = useAccess()
  const router = useRouter()
  const [confirmerSuppression, setConfirmerSuppression] = useState(false)
  const peutSupprimer = SUPPRESSION_AUTORISEE.includes(String(email || '').toLowerCase())
  const [ticket, setTicket] = useState<Ticket | null>(null)
  const [etapes, setEtapes] = useState<Etape[]>([])
  // (20/11/2026) Fiche ouverte = ticket « en main » : comme dans la console, le n°
  // passe en rouge chez les autres hotliners (rafraîchi chaque minute).
  const idPresence = ticket && ticket.id === id && !estResolu(ticket) ? ticket.id : null
  useEffect(() => {
    if (!idPresence || !email) return
    const tid = idPresence
    void signalerConsultation(tid, email)
    const h = window.setInterval(() => void signalerConsultation(tid, email), 60_000)
    const liberer = () => void signalerConsultation(tid, null)
    window.addEventListener('pagehide', liberer)
    return () => {
      window.clearInterval(h)
      window.removeEventListener('pagehide', liberer)
      liberer()
    }
  }, [idPresence, email])
  const [commentaire, setCommentaire] = useState('')
  const [commentaireInterne, setCommentaireInterne] = useState('')
  const [fenetreNiveau, setFenetreNiveau] = useState<'escalade' | 'redescente' | null>(null)
  // N2 par défaut = département du client du ticket.
  const [collabTicket, setCollabTicket] = useState<Collaborateurs>(collaborateurs)
  const [busy, setBusy] = useState(false)
  const [erreur, setErreur] = useState<string | null>(null)
  const { classif } = useClassification()
  const [classifForm, setClassifForm] = useState<ValeursClassif>(valeursDepuisTicket(null))

  const charger = useCallback(async () => {
    try {
      const { data, error } = await supabase.from('hotline_tickets').select('*').eq('id', id).maybeSingle()
      if (error) throw error
      setTicket((data as Ticket) || null)
      setClassifForm(valeursDepuisTicket(data as Ticket | null))
      setEtapes(await chargerEtapes(id))
    } catch (e) {
      setErreur(messageErreur(e))
    }
  }, [id])

  useEffect(() => {
    void charger()
  }, [charger])

  useEffect(() => {
    setCollabTicket(collaborateurs)
    if (!ticket?.numero_tiers) return
    chargerCollaborateurs(ticket.numero_tiers).then(setCollabTicket).catch(() => undefined)
  }, [ticket?.numero_tiers, collaborateurs])

  async function run(fn: () => Promise<unknown>) {
    setBusy(true)
    try {
      await fn()
      setCommentaire('')
      setCommentaireInterne('')
      await charger()
      onChange()
    } catch (e) {
      setErreur(messageErreur(e))
    } finally {
      setBusy(false)
    }
  }

  async function supprimer() {
    setBusy(true)
    try {
      const { data, error } = await supabase.rpc('hotline_supprimer_ticket', { p_ticket: id })
      if (error) throw error
      const chemins = ((data as { chemins?: string[] } | null)?.chemins || []).filter(Boolean)
      if (chemins.length) await supabase.storage.from('hotline-pieces').remove(chemins)
      onSupprime()
    } catch (e) {
      setErreur(messageErreur(e))
      setBusy(false)
    }
  }

  if (!ticket) {
    return <aside className="rounded-2xl border border-[#E2DFD8] bg-white p-6 text-sm text-slate-500">{erreur || 'Chargement du ticket…'}</aside>
  }

  const actif = !estResolu(ticket)
  async function dupliquer() {
    if (!ticket) return
    setBusy(true)
    try {
      const t = await dupliquerTicket(ticket, email || null)
      onChange()
      router.push(`/hotline?ticket=${t.id}`)
    } catch (e) {
      setErreur(messageErreur(e))
      setBusy(false)
    }
  }
  // (13/11/2026) Seuls les N1 de l'environnement du ticket ou sans environnement.
  const n1 = collaborateurs.liste.filter((c) => c.niveau === 1 && (!c.filiere || c.filiere === ticket.filiere))
  const bouton = 'rounded-lg px-3 py-2 text-[13px] font-semibold disabled:opacity-40'

  return (
    <aside className="rounded-2xl border border-[#E2DFD8] bg-white xl:sticky xl:top-4 xl:self-start">
      <div className="flex items-start justify-between gap-2 border-b border-[#EFEDE8] px-4 py-3">
        <div>
          <div className="flex items-center gap-2 text-[16px] font-bold text-slate-900">
            {ticket.numero} <Pastille {...styleStatut(ticket.statut)} /> <span className="text-[13px] text-slate-500">{libelleNiveau(ticket.niveau, ticket.filiere)}</span>
            {ticket.est_test ? <span className="rounded bg-[#5F6670] px-1.5 py-px text-[10px] font-bold text-white">TICKET TEST</span> : null}
          </div>
          <div className="text-[12px] text-slate-500">
            {libelleFiliere(ticket.filiere)} · {libelleMotif(ticket.motif)} · ouvert {fmtDateHeure(ticket.opened_at)} par {ticket.ouvert_par.split('@')[0]}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-3">
          {peutSupprimer ? (
            confirmerSuppression ? (
              <span className="flex items-center gap-2 text-[12px]">
                <span className="font-semibold text-[#A32C2C]">Supprimer définitivement ?</span>
                <button type="button" disabled={busy} onClick={supprimer} className="rounded-md bg-[#A32C2C] px-2 py-1 font-semibold text-white disabled:opacity-50">
                  {busy ? '…' : 'Oui, supprimer'}
                </button>
                <button type="button" onClick={() => setConfirmerSuppression(false)} className="font-semibold text-slate-500 underline">
                  Non
                </button>
              </span>
            ) : (
              <button type="button" onClick={() => setConfirmerSuppression(true)} className="text-[13px] font-semibold text-[#A32C2C] hover:underline">
                Supprimer
              </button>
            )
          ) : null}
          <button type="button" onClick={onClose} className="text-[13px] font-semibold text-slate-500 hover:text-slate-900">
            Fermer ✕
          </button>
        </div>
      </div>

      <div className="space-y-4 p-4">
        {erreur ? <HotlineErreur message={erreur} onClose={() => setErreur(null)} /> : null}

        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-[12px]">
          {[
            ['Client', [ticket.intitule_tiers, ticket.numero_tiers].filter(Boolean).join(' · ')],
            ['Contact', ticket.contact_nom],
            ['Téléphone', fmtTel(ticket.telephone_appelant)],
            ['Chantier', ticket.chantier],
            ['Nature', libelleNature(ticket.nature)],
            ['Code défaut', ticket.code_defaut],
            ...(ticket.filiere === 'PV'
              ? [
                  ['Onduleur (NIV 2-3)', [marqueSoleil(ticket.pv_marque)?.label, libelleEquipementSoleil(ticket.pv_marque, ticket.pv_equipement)].filter(Boolean).join(' › ')],
                  ['Sévérité', styleSeverite(ticket.severite)?.label || ''],
                  ['Onduleur', [ticket.onduleur_modele, serieOnduleurCourt(ticket)].filter(Boolean).join(' · ')],
                  ['Batterie', [ticket.batterie_modele, serieBatterieCourt(ticket)].filter(Boolean).join(' · ')],
                  ['Reprise', ticket.reprise_le ? `${new Date(ticket.reprise_le).toLocaleDateString('fr-FR')} → ${nomCollaborateur(ticket.reprise_par, collaborateurs)}` : ''],
                ]
              : [
                  ['GE', [ticket.modele_ge, ticket.serie_ge && `n° ${ticket.serie_ge}`].filter(Boolean).join(' · ')],
                  ['UI', [ticket.reference_article, ticket.numero_serie && `n° ${ticket.numero_serie}`].filter(Boolean).join(' · ')],
                ]),
            ['Mise en service', isoVersCourte(ticket.date_mes)],
            ['Assigné à', nomCollaborateur(ticket.assigne_a, collaborateurs)],
            ['1re action', fmtDuree(ticket.opened_at, ticket.first_action_at)],
            ['Résolution', fmtDuree(ticket.opened_at, ticket.resolved_at)],
            ['Escalade', ticket.escalated_at ? fmtDateHeure(ticket.escalated_at) : '—'],
          ].map(([k, v]) => (
            <div key={k}>
              <dt className="font-semibold uppercase tracking-[0.04em] text-slate-400">{k}</dt>
              <dd className="text-slate-800">{v || '—'}</dd>
            </div>
          ))}
        </dl>

        {!actif ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#D5D9DE] bg-[#F3F4F6] px-3 py-2 text-[12px] text-slate-700">
            <span>
              🔒 <span className="font-semibold">Ticket résolu : verrouillé.</span> Pour reprendre le dossier, dupliquer le ticket (nouveau ticket « Repris du ticket clos {ticket.numero} »).
            </span>
            <button type="button" disabled={busy} onClick={dupliquer} className="rounded-lg bg-[#0B1220] px-3 py-1.5 text-[12px] font-bold text-white disabled:opacity-40">
              ⧉ Dupliquer le ticket
            </button>
          </div>
        ) : null}

        {actif ? (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-[#D9CCEB] bg-[#F4F0FA] px-3 py-2 text-[12px] text-[#5B3F8C]">
          <span className="font-semibold">📞 Client à rappeler par</span>
          <select
            value={ticket.rappel_par || ''}
            disabled={busy}
            onChange={(e) => {
              const v = e.target.value
              void run(() => demanderRappel(ticket.id, v ? { email: v, nom: nomCollaborateur(v, collaborateurs) } : null))
            }}
            className="h-8 rounded-lg border border-[#D9CCEB] bg-white px-2 text-[12px] text-slate-800"
          >
            <option value="">— sans préférence —</option>
            {/* (27/11/2026) Rappel confié à l'ADV (service, pas une personne). */}
            <option value="ADV">ADV</option>
            {n1.map((c) => (
              <option key={c.email} value={c.email}>
                {c.nom}
              </option>
            ))}
            {ticket.rappel_par && ticket.rappel_par !== 'ADV' && !n1.some((c) => c.email === ticket.rappel_par) ? <option value={ticket.rappel_par}>{nomCollaborateur(ticket.rappel_par, collaborateurs)}</option> : null}
          </select>
          {actif ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => run(() => relancerRappel(ticket, String(email || '').split('@')[0], ticket.rappel_par ? nomCollaborateur(ticket.rappel_par, collaborateurs) : undefined, commentaire.trim()))}
              title="Le client a rappelé : noté dans l'historique, la demande de rappel est relancée"
              className="ml-auto rounded-md border border-[#7A5EA8] bg-white px-2 py-1 font-semibold disabled:opacity-40"
            >
              🔁 Le client rappelle
            </button>
          ) : null}
        </div>
        ) : null}
        {ticket.preconisation ? (
          <div className="rounded-lg border border-[#CDE5D1] bg-[#EEF7EF] p-3 text-[13px] text-slate-800">
            <span className="font-semibold">Préconisation :</span> {ticket.preconisation}
          </div>
        ) : null}

        <button
          type="button"
          onClick={() => telechargerFicheTicket(ticket.id).catch((e) => setErreur(messageErreur(e)))}
          className="flex h-9 w-full items-center justify-center rounded-lg border border-[#D8D3C8] text-[13px] font-semibold text-slate-700 hover:border-[#B4761A]"
          title="Fiche ticket PDF : tout l'historique, sans les commentaires internes"
        >
          Fiche ticket PDF
        </button>

        <a
          href={`/hotline?ticket=${ticket.id}`}
          className="flex h-10 w-full items-center justify-center rounded-lg bg-[#B4761A] text-[14px] font-bold text-white hover:bg-[#9A6414]"
          title={`Recharge le ticket dans la console : documents de vente, historiques, envoi de documents et diagnostic là où il s'était arrêté${ticket.filiere === 'PV' ? ". L'assignation n'est pas modifiée." : ''}`}
        >
          {!actif ? 'Consulter dans la console' : ticket.filiere === 'PV' ? 'Ouvrir dans la console' : 'Reprendre dans la console'}
        </a>

        <div className="flex flex-wrap gap-2">
          {actif && ticket.assigne_a !== email ? (
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  await majTicket(ticket.id, { assigne_a: email, statut: ticket.statut === 'OUVERT' || ticket.statut === 'ESCALADE' ? 'EN_COURS' : ticket.statut })
                  await ajouterEtape(ticket.id, 'COMMENTAIRE', `Pris en charge par ${String(email || '').split('@')[0]} (niveau ${ticket.niveau})`)
                })
              }
              className={`${bouton} bg-[#0B1220] text-white`}
            >
              Prendre en charge
            </button>
          ) : null}
          {actif ? (
            <>
              <button type="button" disabled={busy || ticket.niveau >= 3} onClick={() => setFenetreNiveau('escalade')} className={`${bouton} bg-[#C1683C] text-white`}>
                Escalader vers {libelleNiveau(Math.min(3, ticket.niveau + 1), ticket.filiere)}
              </button>
              {ticket.niveau >= 2 ? (
                <button type="button" disabled={busy} onClick={() => setFenetreNiveau('redescente')} className={`${bouton} bg-[#1E4E8C] text-white`}>
                  Redescendre vers {libelleNiveau(ticket.niveau - 1, ticket.filiere)}
                </button>
              ) : null}
              <button
                type="button"
                disabled={busy || (issueRequise(ticket) && !classifForm.issue)}
                title={issueRequise(ticket) && !classifForm.issue ? 'Choisir d’abord l’issue dans le bloc Classification' : undefined}
                onClick={() =>
                  run(async () => {
                    await majTicket(ticket.id, patchClassif(classifForm))
                    await resoudre(ticket.id, commentaire || ticket.preconisation || '')
                  })
                }
                className={`${bouton} bg-[#2F6B3A] text-white`}
              >
                Résolu
              </button>
            </>
          ) : null}
        </div>
        {actif ? (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => run(() => messagerieTelephonique(ticket))}
              title="Note dans l'historique (hotliner et heure) que l'appel est tombé sur la messagerie ; le ticket passe en attente client"
              className={`${bouton} border border-[#E8A35C] bg-[#FEF3E6] text-[#9A4D06]`}
            >
              📞 Messagerie téléphonique
            </button>
            {ticket.statut !== 'ATTENTE_CLIENT' ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => run(() => mettreEnAttenteClient(ticket.id, commentaire.trim()))}
                title="Le client doit revenir vers nous (relevé, photo, information…)"
                className={`${bouton} border border-[#E8A35C] text-[#9A4D06]`}
              >
                ⏳ En attente client
              </button>
            ) : null}
          </div>
        ) : null}

        {ticket.filiere === 'THERMIQUE' ? (
          <div className="space-y-1.5">
            <ClassificationTicket
              valeurs={classifForm}
              onChange={setClassifForm}
              classif={classif}
              issueObligatoire={issueRequise(ticket) && actif}
              source={ticket.classif_source}
              disabled={busy || !actif}
            />
            {actif ? (
            <button
              type="button"
              disabled={busy || JSON.stringify(classifForm) === JSON.stringify(valeursDepuisTicket(ticket))}
              onClick={() =>
                run(async () => {
                  await majTicket(ticket.id, patchClassif(classifForm))
                  await ajouterEtape(ticket.id, 'COMMENTAIRE', 'Classification mise à jour')
                })
              }
              className={`${bouton} border border-[#1E4E8C] text-[#1E4E8C]`}
            >
              Enregistrer la classification
            </button>
            ) : null}
          </div>
        ) : null}

        {actif ? (
        <div className="space-y-2">
          <ZoneTexte
            value={commentaire}
            onChange={(e) => setCommentaire(e.target.value)}
            placeholder="Commentaire (sert aussi de motif d’escalade ou de solution) — repris dans la fiche ticket"
            className="w-full rounded-lg border border-[#D8D3C8] bg-white px-2.5 py-2 text-[13px] outline-none focus:border-[#B4761A]"
          />
          <ZoneTexte
            value={commentaireInterne}
            onChange={(e) => setCommentaireInterne(e.target.value)}
            placeholder="Commentaire interne — jamais repris dans la fiche ticket PDF"
            className="w-full rounded-lg border border-[#EBD8AE] bg-[#FFFCF5] px-2.5 py-2 text-[13px] outline-none focus:border-[#B4761A]"
          />
          <button
            type="button"
            disabled={busy || (!commentaire.trim() && !commentaireInterne.trim())}
            onClick={() =>
              run(async () => {
                if (commentaire.trim()) await ajouterEtape(ticket.id, 'COMMENTAIRE', commentaire.trim())
                if (commentaireInterne.trim()) await ajouterEtape(ticket.id, 'COMMENTAIRE_INTERNE', commentaireInterne.trim())
              })
            }
            className={`${bouton} border border-[#D8D3C8] text-slate-700`}
          >
            Ajouter le commentaire
          </button>
        </div>
        ) : null}

        <div>
          <div className="mb-2 text-[12px] font-bold uppercase tracking-[0.05em] text-slate-500">Pièces jointes</div>
          <PiecesJointes key={ticket.id} ticketId={ticket.id} onChange={() => void charger()} lectureSeule={!actif} />
        </div>

        <div>
          <div className="mb-2 text-[12px] font-bold uppercase tracking-[0.05em] text-slate-500">Historique du ticket</div>
          <HistoriqueTicket ticket={ticket} etapes={etapes} hauteurMax={520} />
        </div>
      </div>

      {fenetreNiveau ? (
        <FenetreNiveau
          mode={fenetreNiveau}
          niveau={ticket.niveau}
          filiere={ticket.filiere}
          collaborateurs={collabTicket}
          motifInitial={commentaire.trim()}
          busy={busy}
          onFermer={() => setFenetreNiveau(null)}
          onValider={(v) =>
            run(async () => {
              if (commentaireInterne.trim()) await ajouterEtape(ticket.id, 'COMMENTAIRE_INTERNE', commentaireInterne.trim())
              if (fenetreNiveau === 'escalade') {
                await majTicket(ticket.id, patchClassif(classifForm))
                await escalader({ ...ticket, actions: classifForm.actions }, v.motif, v.destinataire)
              } else {
                await redescendre(ticket, v.motif, v.destinataire)
              }
              setFenetreNiveau(null)
            })
          }
        />
      ) : null}
    </aside>
  )
}
