'use client'

/**
 * Écran « Organisation du transport » (Stocks & logistique, /logistique/transport)
 * ---------------------------------------------------------------------------
 * Créé le 03/12/2026 à la demande d'Arnaud.
 *
 * Source : BLG (schéma blg), RPC get_transport_bl_depots — bons de livraison au
 * départ des dépôts choisis (tous par défaut) : statut, dates (création, livraison demandée BL /
 * ligne / CDC, planifiée, enlèvement), transporteur, adresse de livraison (et
 * si elle diffère de l'adresse du client), poids, volume, nb de lignes, CDC
 * liée, n° client, tags, agence, contact, commentaire interne séparé en
 * « consigne de livraison » et « dimensionnement des palettes ».
 *
 * Onglets :
 *  1. BL à organiser — filtres (création, livraison, statut, organisation,
 *     tags, agence, adresse différente, recherche). Par défaut : BL non
 *     organisés (pas dans une tournée validée) et statut « à organiser ».
 *  2. Propositions — par tag (ou agence / département) et date de livraison :
 *     tournées porteur hayon (métrage plancher, poids, volume, km max, temps
 *     de route max, paramètres modifiables), ordre de passage optimisé
 *     (estimation puis Google Maps), sortie en affrètement du client qui
 *     pénalise le plus la tournée par rapport au prix de l'affrètement.
 *     Validation → code tournée (T<AAMMJJ>-<TAG>-NN, AF… pour l'affrètement),
 *     conservé dans le compagnon, PDF + Excel pour le transporteur.
 *  3. Tournées validées — suivi (envoyée, acceptée, RDV complets…), RDV,
 *     exports, annulation (libère les BL), lien du portail transporteur.
 *  4. Réglages — paramètres, libellés des statuts BLG, transporteurs et
 *     codes d'accès au portail /transporteur.
 *
 * 21/12/2026 : tags transport saisis sur une sélection de BL (GTA, GTB, GEZE ;
 *   ils remplacent les tags BLG pour le transport) et départ des tournées par
 *   tag (GEZE : FMS ; GTA : Angoulême ; GTB : Saint-Loubès, relais approchés
 *   depuis FMS en semi complet). Pour un relais, un client part en affrètement
 *   direct depuis FMS quand c'est moins cher que son détour + sa place dans le semi.
 *
 * 23/12/2026 : clic sur un BL → détail en fenêtre flottante (lignes d'articles,
 *   liens BLG Prod), ↗ → BL dans BLG Prod ; sélection en masse : liste de n° de
 *   BL collée, Maj + clic pour une plage. Tag et tournées ne portent que sur les
 *   BL cochés ET affichés (un BL masqué par un filtre n'est jamais modifié).
 *   Les tournées s'organisent sur la DATE PLANIFIÉE (« Date livraison prévue » du
 *   BL BLG, delivery_date_expected), plus sur la date demandée par le client.
 *   Elle se saisit en masse dans le compagnon (absente des BL repris de SAGE) ;
 *   la saisie prime sur BLG mais n'est pas écrite dans BLG.
 *
 * 30/12/2026 : plusieurs dépôts de départ (aucun = tous) ; un BL chargé en agence
 *   ajoute un arrêt d'enlèvement avant sa livraison ; statut « À préparer » par
 *   défaut ; tag lu dans le commentaire interne tant que BLG ne synchronise pas les
 *   tags des BL ; pavés calculés sur les BL cochés ; PDF avec une fiche signée par BL.
 *
 *   Onglet « Contraintes de livraison » : téléphone, horaires et accès par client,
 *   ajoutés à la consigne de livraison de ses BL (liste, tournée, PDF, Excel, portail).
 *
 * SQL : supabase/migrations/20261203_organisation_transport.sql,
 *       supabase/migrations/20261221_transport_tags_departs.sql,
 *       supabase/migrations/20261223_transport_detail_bl.sql,
 *       supabase/migrations/20261223b_transport_dates_planifiees.sql,
 *       supabase/migrations/20261230a_transport_multi_depots_fiches_bl.sql,
 *       supabase/migrations/20261230b_transport_contraintes_livraison.sql
 */

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import dynamic from 'next/dynamic'
import { supabase } from '@/lib/supabaseClient'
import {
  BlTransport, GroupePlan, LatLng, ParamsTransport, PARAMS_DEFAUT, RegroupementCle, STATUTS_TOURNEE, TourneeExport, TourneePlan, ArretPlan,
  alertesTournee, chargement, cleGroupe, evaluer, exporterExcel, exporterPdf, consigneDuBl, contraintesDuBl, fmtDate, fmtDuree, fmtHeure, fmtNb, indexerContraintes, isoJour, lireCommentaire,
  choisirSortie, ordonner, prixAffretement, proposerGroupe, round, scoresSortie,
  coutTournee, departDirect, departRelais, livraisons, memeLieu, ordreValide, tagDepart, tagDuCommentaire, type Contrainte, type Depart, type DepotBlg, type DepotGeo, type FicheBl, type TagDepartRow, type SaisieRdv,
} from '@/lib/transport'

/** Tags proposés pour la saisie manuelle (21/12/2026) ; les tags paramétrés s'y ajoutent. */
const TAGS_TRANSPORT = ['GTA', 'GTB', 'GEZE']
import DetailBl, { lienBlProd } from '@/components/transport/DetailBl'
import OngletContraintes from '@/components/transport/OngletContraintes'
import type { CoucheCarte } from '@/components/transport/CarteTournees'

const Carte = dynamic(() => import('@/components/transport/CarteTournees'), { ssr: false, loading: () => <div className="h-[420px] rounded-lg bg-[#EDEAE1]" /> })

type Onglet = 'bl' | 'propositions' | 'validees' | 'contraintes' | 'reglages'
type Meta = { synchro_blg: string | null; tags_bl_synchronises: boolean }
type ParamRow = { cle: keyof ParamsTransport; valeur: number; libelle: string; unite: string | null; ordre: number }
type StatutRow = { status_fk: number; libelle: string; a_organiser: boolean; couleur: string | null; cle?: string | null }
type Transporteur = { id: string; code: string; nom: string; blg_partner_id: number | null; email: string | null; telephone: string | null; contact: string | null; actif: boolean; code_acces_genere_le: string | null }
type ArretDb = {
  id: string; tournee_id: string; ordre: number; type_arret: string; enlevement_libelle: string | null; enlevement_adresse: string | null; movement_id: number | null; bl_reference: string | null; cdc_references: string | null; numero_client: string | null; client_nom: string | null
  adresse: string | null; code_postal: string | null; ville: string | null; adresse_differente: boolean | null; lat: number | null; lng: number | null; poids_kg: number | null; volume_m3: number | null
  metrage: number | null; palettes: number | null; nb_lignes: number | null; consigne_livraison: string | null; dimensionnement: string | null; contact_nom: string | null; contact_tel: string | null
  date_demandee: string | null; km_depuis_prec: number | null; min_depuis_prec: number | null; rdv_date: string | null; rdv_heure_debut: string | null; rdv_heure_fin: string | null; rdv_commentaire: string | null; rdv_saisi_par: string | null
}
type TourneeDb = {
  id: string; code: string; type: string; depot_code: string; date_livraison: string; tag: string | null; transporteur_id: string | null; statut: string; km: number | null; duree_route_min: number | null
  metrage: number | null; poids_kg: number | null; volume_m3: number | null; palettes: number | null; nb_arrets: number | null; cout_estime: number | null; calcul_source: string | null; polyline: string | null
  commentaire: string | null; commentaire_transporteur: string | null; created_by: string | null; created_at: string; depart_libelle?: string | null; depart_adresse?: string | null; envoyee_le: string | null; reponse_transporteur_le: string | null
  transport_tournee_arrets: ArretDb[]
}

/** Au-delà, une confirmation est demandée avant d'agir en masse (tag, date, tournées). */
const SEUIL_CONFIRMATION = 50
/** Maximum de BL par calcul de tournées. */
const MAX_BL_TOURNEES = 200

/** Dépôt de départ par défaut des tournées et des semis d'approche. */
const DEPOT_FMS = 'DPFMS'
const STATUT_DEFAUT = 'À préparer'

const ARRET = 'Calcul des tournées arrêté : rien n’a été enregistré.'

const confirmerMasse = (nb: number, action: string) => nb <= SEUIL_CONFIRMATION || window.confirm(`Attention : ${nb} BL sélectionnés.\n\n${action} ?`)

/** Valeur du filtre « Date planifiée » pour les BL sans date. */
const A_PLANIFIER = 'À planifier'

const COULEURS = ['#2F6FB0', '#7A5EA8', '#3D8B5F', '#B4761A', '#A5482A', '#1F7A8C', '#8B5E3C', '#5E5A44']

/** « bl298884 », « BL 298884 » et « 298884 » désignent le même BL. */
const cleBl = (ref: string) => ref.toUpperCase().replace(/^BL[\s-]*/, '').trim()

/** « BL » n'est réaffiché que devant les n° repris de SAGE (298884, F041834), pas devant VTE1463-1. */
const refBl = (cle: string) => (/^F?\d{5,}/.test(cle) ? `BL${cle}` : cle)

/**
 * N° de BL contenus dans un texte collé (Excel, mail…), sans doublon : BL298884,
 * 298884, VTE1463-1, et tout n° déjà chargé à l'écran (0677-1, B0218…).
 * CDC, poids, codes postaux et téléphones sont ignorés.
 */
function lireListeBl(texte: string, connus: Set<string>): string[] {
  const refs = texte.toUpperCase().replace(/\bBL[\s-]+(?=\d)/g, 'BL').split(/[\s,;|/]+/)
    .filter((x) => connus.has(cleBl(x)) || /^(BL[A-Z]?\d{4,}|\d{6,8}|VTE\d+-\d+[A-Z]?)(-\d+)?$/.test(x)).map(cleBl)
  return Array.from(new Set(refs))
}

/** Lecture complète d'une table de saisies par pages de 1 000 (limite de l'API). */
async function lireSaisies<T>(table: string, colonnes: string): Promise<{ lignes: T[]; erreur: string | null }> {
  const lignes: T[] = []
  for (let de = 0; ; de += 1000) {
    const { data, error } = await supabase.from(table).select(colonnes).order('movement_id').range(de, de + 999)
    if (error) return { lignes, erreur: error.message }
    lignes.push(...((data || []) as T[]))
    if ((data || []).length < 1000) return { lignes, erreur: null }
  }
}

/** Écrit (ou supprime si ligne = null) les saisies des BL, par lots de 200 : au-delà, l'URL de suppression est trop longue. */
async function ecrireSaisies(table: string, ids: number[], ligne: Record<string, string> | null): Promise<string | null> {
  for (let i = 0; i < ids.length; i += 200) {
    const lot = ids.slice(i, i + 200)
    const { error } = ligne
      ? await supabase.from(table).upsert(lot.map((movement_id) => ({ movement_id, ...ligne, maj_le: new Date().toISOString() })), { onConflict: 'movement_id' })
      : await supabase.from(table).delete().in('movement_id', lot)
    if (error) return `${error.message}${i ? ` — ${i} BL sur ${ids.length} traités, rechargez BLG avant de recommencer` : ''}`
  }
  return null
}

function joursOuvresPlus(n: number) {
  const d = new Date()
  let k = 0
  while (k < n) {
    d.setDate(d.getDate() + 1)
    if (d.getDay() !== 0 && d.getDay() !== 6) k += 1
  }
  return isoJour(d)
}

function Badge({ children, bg = '#EDEAE1', fg = '#3E3B2E', title }: { children: React.ReactNode; bg?: string; fg?: string; title?: string }) {
  return <span title={title} style={{ background: bg, color: fg }} className="inline-block whitespace-nowrap rounded px-1.5 py-0.5 text-[10.5px] font-semibold">{children}</span>
}

function Jauge({ label, valeur, max, unite, dec = 0 }: { label: string; valeur: number; max: number; unite: string; dec?: number }) {
  const pct = max > 0 ? Math.min(100, (valeur / max) * 100) : 0
  const depasse = valeur > max
  return (
    <div className="min-w-[120px] flex-1">
      <div className="flex justify-between text-[10.5px] text-[#6B6656]"><span>{label}</span><span className={depasse ? 'font-bold text-[#C1683C]' : ''}>{fmtNb(valeur, dec)} / {fmtNb(max, dec)} {unite}</span></div>
      <div className="mt-0.5 h-1.5 rounded bg-[#E7E4D8]"><div className="h-1.5 rounded" style={{ width: `${pct}%`, background: depasse ? '#C1683C' : pct > 85 ? '#B4761A' : '#A6A181' }} /></div>
    </div>
  )
}

function MultiChoix({ label, options, valeurs, onChange }: { label: string; options: { v: string; l?: string; n?: number }[]; valeurs: string[]; onChange: (v: string[]) => void }) {
  const [ouvert, setOuvert] = useState(false)
  // Près du bord droit, la liste s'ouvre vers la gauche au lieu de sortir de l'écran.
  const [versGauche, setVersGauche] = useState(false)
  return (
    <div className="relative">
      <button type="button" onClick={(e) => { setVersGauche(e.currentTarget.getBoundingClientRect().left + 280 > document.documentElement.clientWidth); setOuvert((o) => !o) }} className="rounded border border-[#D6D1C3] bg-white px-2 py-1 text-[12px] hover:bg-[#F7F5EF]">
        {label}{valeurs.length ? ` (${valeurs.length})` : ''} ▾
      </button>
      {ouvert && (
        <div className={`absolute z-30 mt-1 max-h-72 w-64 ${versGauche ? 'right-0' : 'left-0'} overflow-auto rounded border border-[#D6D1C3] bg-white p-2 shadow-lg`}>
          <div className="mb-1 flex gap-2 text-[11px]">
            <button className="text-[#2F6FB0] underline" onClick={() => onChange(options.map((o) => o.v))}>Tout</button>
            <button className="text-[#2F6FB0] underline" onClick={() => onChange([])}>Aucun (= tous)</button>
            <button className="ml-auto text-[#6B6656]" onClick={() => setOuvert(false)}>Fermer ✕</button>
          </div>
          {options.map((o) => (
            <label key={o.v} className="flex cursor-pointer items-center gap-1.5 py-0.5 text-[12px]">
              <input type="checkbox" checked={valeurs.includes(o.v)} onChange={(e) => onChange(e.target.checked ? [...valeurs, o.v] : valeurs.filter((x) => x !== o.v))} />
              <span className="truncate">{o.l || o.v}</span>{o.n !== undefined && <span className="ml-auto text-[#8A8474]">{o.n}</span>}
            </label>
          ))}
          {!options.length && <div className="text-[11px] text-[#8A8474]">Aucune valeur</div>}
        </div>
      )}
    </div>
  )
}

function DepartLigne({ d, onSave, onDelete }: { d: TagDepartRow; onSave: (d: TagDepartRow) => void; onDelete?: () => void }) {
  const [v, setV] = useState<TagDepartRow>(d)
  const modifie = v.tag !== d.tag || v.libelle !== d.libelle || (v.adresse || '') !== (d.adresse || '') || v.relais !== d.relais || v.actif !== d.actif
  const nouveau = !d.tag
  return (
    <tr className="border-t border-[#F0EDE4] align-top">
      <td className="py-1 pr-1"><input value={v.tag} onChange={(e) => setV({ ...v, tag: e.target.value.toUpperCase() })} placeholder={nouveau ? 'Nouveau tag' : ''} className="w-20 rounded border border-[#D6D1C3] px-1 py-0.5 font-semibold" /></td>
      <td className="pr-1"><input value={v.libelle} onChange={(e) => setV({ ...v, libelle: e.target.value })} placeholder="ex. Saint-Loubès" className="w-40 rounded border border-[#D6D1C3] px-1 py-0.5" /></td>
      <td className="pr-1"><input value={v.adresse || ''} onChange={(e) => setV({ ...v, adresse: e.target.value })} placeholder={v.relais ? 'n° rue, CP ville' : 'vide = dépôt des BL (FMS)'} className="w-full min-w-[200px] rounded border border-[#D6D1C3] px-1 py-0.5" /></td>
      <td className="text-center"><input type="checkbox" checked={v.relais} onChange={(e) => setV({ ...v, relais: e.target.checked })} /></td>
      <td className="text-center"><input type="checkbox" checked={v.actif} onChange={(e) => setV({ ...v, actif: e.target.checked })} /></td>
      <td className="whitespace-nowrap text-right">
        {modifie && <button onClick={() => onSave(v)} className="rounded bg-[#3D8B5F] px-2 py-0.5 text-[11px] font-semibold text-white">{nouveau ? 'Ajouter' : 'Enregistrer'}</button>}
        {onDelete && <button onClick={onDelete} title="Supprimer" className="ml-1 px-1 text-[#C1683C]">✕</button>}
      </td>
    </tr>
  )
}

function OrganisationTransport() {
  const [onglet, setOnglet] = useState<Onglet>('bl')
  const [params, setParams] = useState<ParamsTransport>(PARAMS_DEFAUT)
  const [paramRows, setParamRows] = useState<ParamRow[]>([])
  const [statuts, setStatuts] = useState<StatutRow[]>([])
  const [depots, setDepots] = useState<DepotBlg[]>([])
  const [transporteurs, setTransporteurs] = useState<Transporteur[]>([])
  const [contraintes, setContraintes] = useState<Contrainte[]>([])
  const [peutOrganiser, setPeutOrganiser] = useState<boolean | null>(null)

  // Chargement BLG
  const [depotsSel, setDepotsSel] = useState<string[]>([]) // vide = tous
  const [creeDu, setCreeDu] = useState(() => isoJour(new Date(Date.now() - 60 * 86400000)))
  const [creeAu, setCreeAu] = useState(() => isoJour(new Date()))
  const [inclureLivres, setInclureLivres] = useState(false)
  const [rowsBlg, setRows] = useState<BlTransport[]>([])
  // 21/12/2026 : tags transport saisis dans le compagnon (remplacent les tags BLG) et départs par tag
  const [tagsManuels, setTagsManuels] = useState<Map<number, string>>(new Map())
  // 23/12/2026 : dates planifiées saisies dans le compagnon (priment sur la date de livraison prévue de BLG)
  const [datesManuelles, setDatesManuelles] = useState<Map<number, string>>(new Map())
  const [dateAAppliquer, setDateAAppliquer] = useState(() => joursOuvresPlus(1))
  const [departs, setDeparts] = useState<TagDepartRow[]>([])
  const [departsGeo, setDepartsGeo] = useState<Map<string, LatLng>>(new Map())
  const [tagAAppliquer, setTagAAppliquer] = useState('GTA')
  const [meta, setMeta] = useState<Meta | null>(null)
  const [chargementEnCours, setChargementEnCours] = useState(false)
  const [erreur, setErreur] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)

  // Filtres écran
  const [livDu, setLivDu] = useState('')
  const [livAu, setLivAu] = useState('')
  const [livBase, setLivBase] = useState<'date_planifiee' | 'date_demandee'>('date_planifiee')
  const [statutsSel, setStatutsSel] = useState<string[]>([STATUT_DEFAUT])
  const [organisation, setOrganisation] = useState<'non' | 'oui' | 'tous'>('non')
  const [tagsSel, setTagsSel] = useState<string[]>([])
  const [agencesSel, setAgencesSel] = useState<string[]>([])
  const [datesSel, setDatesSel] = useState<string[]>([])
  const [adresseDiff, setAdresseDiff] = useState<'tous' | 'oui' | 'non'>('tous')
  const [recherche, setRecherche] = useState('')
  const [tri, setTri] = useState<{ k: string; dir: 1 | -1 }>({ k: 'date_planifiee', dir: 1 })
  const [selection, setSelection] = useState<Set<number>>(new Set())
  const [nbAffiches, setNbAffiches] = useState(300)
  // 23/12/2026 : détail d'un BL, liens BLG Prod, sélection par liste ou par plage
  const [detailId, setDetailId] = useState<number | null>(null)
  const [documents, setDocuments] = useState<Record<string, string>>({})
  const [saisieListe, setSaisieListe] = useState<string | null>(null)
  const [listeBl, setListeBl] = useState<string[] | null>(null)
  const dernierCoche = useRef<number | null>(null)
  // Arrêt demandé du calcul des tournées, testé entre deux étapes
  const arretDemande = useRef(false)
  const [arretPossible, setArretPossible] = useState(false)
  const fermerDetail = useCallback(() => setDetailId(null), [])

  // Propositions
  const [geo, setGeo] = useState<Map<number, LatLng>>(new Map())
  const [depotsGeo, setDepotsGeo] = useState<Map<string, DepotGeo>>(new Map())
  const [regroupement, setRegroupement] = useState<RegroupementCle>('tag')
  const [dateDefaut, setDateDefaut] = useState(() => joursOuvresPlus(1))
  const [groupes, setGroupes] = useState<GroupePlan[]>([])
  const [calculEnCours, setCalculEnCours] = useState<string | null>(null)
  const [choixTransporteur, setChoixTransporteur] = useState<Record<string, string>>({})
  const [commentaires, setCommentaires] = useState<Record<string, string>>({})

  // Tournées validées
  const [validees, setValidees] = useState<TourneeDb[]>([])
  const [valDu, setValDu] = useState(() => isoJour(new Date(Date.now() - 14 * 86400000)))
  const [valStatut, setValStatut] = useState<string>('actives')
  const [ouverte, setOuverte] = useState<string | null>(null)
  const [codeGenere, setCodeGenere] = useState<{ nom: string; code: string } | null>(null)

  const transporteurNom = useCallback((id: string | null | undefined) => transporteurs.find((t) => t.id === id)?.nom || null, [transporteurs])

  // ------------------------------------------------------------ Chargements
  const chargerReferentiels = useCallback(async () => {
    const [p, s, t, droit, dep] = await Promise.all([
      supabase.from('transport_parametres').select('cle, valeur, libelle, unite, ordre').order('ordre'),
      supabase.from('transport_bl_statuts').select('*').order('status_fk'),
      supabase.from('transport_transporteurs').select('*').order('nom'),
      supabase.rpc('transport_peut_organiser'),
      supabase.from('transport_tag_departs').select('tag, libelle, adresse, relais, actif, ordre').order('ordre'),
    ])
    if (dep.data) setDeparts(dep.data as TagDepartRow[])
    if (p.error) setErreur(`Paramètres : ${p.error.message} — la migration 20261203_organisation_transport.sql est-elle appliquée ?`)
    if (p.data) {
      setParamRows(p.data as ParamRow[])
      const obj = { ...PARAMS_DEFAUT }
      ;(p.data as ParamRow[]).forEach((r) => { (obj as Record<string, number>)[r.cle] = Number(r.valeur) })
      setParams(obj)
      setCreeDu(isoJour(new Date(Date.now() - (obj.jours_historique || 60) * 86400000)))
    }
    if (s.data) {
      setStatuts(s.data as StatutRow[])
      // Le libellé « À préparer » est modifiable dans les réglages : le filtre par défaut le suit.
      const lib = (s.data as StatutRow[]).find((x) => x.cle === 'A_PREPARER')?.libelle
      if (lib && lib !== STATUT_DEFAUT) setStatutsSel((v) => v.map((x) => (x === STATUT_DEFAUT ? lib : x)))
    }
    if (t.data) setTransporteurs(t.data as Transporteur[])
    // Une erreur (fonction absente, réseau…) n'est pas un refus d'accès : on l'affiche.
    if (droit.error) setErreur(`Contrôle d’accès impossible : ${droit.error.message}`)
    else setPeutOrganiser(droit.data === true)
  }, [])

  const chargerContraintes = useCallback(async () => {
    const lignes: Contrainte[] = []
    for (let de = 0; ; de += 1000) {
      const { data, error } = await supabase.from('transport_contraintes').select('*').order('lieu').order('id').range(de, de + 999)
      if (error) { setErreur(`Contraintes de livraison : ${error.message}`); return }
      lignes.push(...((data || []) as Contrainte[]))
      if ((data || []).length < 1000) break
    }
    setContraintes(lignes)
  }, [])

  const chargerBl = useCallback(async () => {
    setChargementEnCours(true)
    setErreur(null)
    const { data, error } = await supabase.rpc('get_transport_bl_depots', { p_depots: depotsSel.length ? depotsSel : null, p_date_from: creeDu || null, p_date_to: creeAu || null, p_inclure_livres: inclureLivres })
    setChargementEnCours(false)
    if (error) { setErreur(error.message); return }
    const res = data as { rows: BlTransport[]; depots: DepotBlg[]; synchro_blg: string | null; tags_bl_synchronises: boolean }
    setRows(res.rows || [])
    setDepots(res.depots || [])
    const [tm, dp] = await Promise.all([
      lireSaisies<{ movement_id: number; tag: string }>('transport_bl_tags_manuels', 'movement_id, tag'),
      lireSaisies<{ movement_id: number; date_planifiee: string }>('transport_bl_dates_planifiees', 'movement_id, date_planifiee'),
    ])
    if (tm.erreur) setErreur(`Tags : ${tm.erreur}`)
    else setTagsManuels(new Map(tm.lignes.map((x) => [x.movement_id, x.tag])))
    if (dp.erreur) setErreur(`Dates planifiées : ${dp.erreur}`)
    else setDatesManuelles(new Map(dp.lignes.map((x) => [x.movement_id, x.date_planifiee])))
    // Liens BLG Prod : facultatifs, la liste reste utilisable sans eux.
    void supabase.rpc('get_transport_bl_liens', { p_ids: (res.rows || []).map((x) => x.movement_id) }).then(({ data: liens, error: e }) => {
      if (!e && liens) setDocuments(liens as Record<string, string>)
    })
    setMeta({ synchro_blg: res.synchro_blg, tags_bl_synchronises: res.tags_bl_synchronises })
    setSelection(new Set())
  }, [depotsSel, creeDu, creeAu, inclureLivres])

  const chargerValidees = useCallback(async () => {
    let q = supabase.from('transport_tournees').select('*, transport_tournee_arrets(*)').gte('date_livraison', valDu).order('date_livraison', { ascending: true }).order('code')
    if (valStatut === 'actives') q = q.in('statut', ['validee', 'envoyee', 'acceptee', 'rdv_complets', 'refusee'])
    else if (valStatut !== 'toutes') q = q.eq('statut', valStatut)
    const { data, error } = await q
    if (error) { setErreur(error.message); return }
    setValidees(((data || []) as TourneeDb[]).map((t) => ({ ...t, transport_tournee_arrets: [...(t.transport_tournee_arrets || [])].sort((a, b) => a.ordre - b.ordre) })))
  }, [valDu, valStatut])

  useEffect(() => { void chargerReferentiels() }, [chargerReferentiels])
  useEffect(() => { void chargerBl() }, [chargerBl])
  useEffect(() => { void chargerContraintes() }, [chargerContraintes])
  useEffect(() => { if (onglet === 'validees') void chargerValidees() }, [onglet, chargerValidees])

  const tagsTransport = useMemo(() => Array.from(new Set([...TAGS_TRANSPORT, ...departs.map((d) => d.tag)])), [departs])

  const indexContraintes = useMemo(() => indexerContraintes(contraintes), [contraintes])

  // Saisies du compagnon : le tag remplace les tags BLG, la date planifiée remplace celle de BLG.
  const rows = useMemo(() => rowsBlg.map((r): BlTransport => {
    const m = tagsManuels.get(r.movement_id)
    const d = datesManuelles.get(r.movement_id)
    const c = m || tagDepart(r.tags, departs) ? null : tagDuCommentaire(r.commentaire_interne, tagsTransport)
    return {
      ...r,
      ...(m ? { tags: [m], tags_blg: r.tags, tag_manuel: m } : c ? { tags: [c, ...r.tags.filter((t) => t !== c)], tag_commentaire: c } : {}),
      contrainte: contraintesDuBl(r, indexContraintes),
      date_planifiee: d || r.date_livraison_prevue_bl?.slice(0, 10) || null,
      date_planifiee_saisie: !!d,
      date_demandee: (r.date_ligne_requise || r.date_cdc_requise || r.date_forcee)?.slice(0, 10) || null,
    }
  }), [rowsBlg, tagsManuels, datesManuelles, departs, tagsTransport, indexContraintes])

  // -------------------------------------------------------------- Filtres
  const rowsGeo = useMemo(() => rows.map((r) => {
    const g = geo.get(r.movement_id)
    return g && (r.lat == null || r.lng == null) ? { ...r, lat: g.lat, lng: g.lng } : r
  }), [rows, geo])

  const options = useMemo(() => {
    const compte = (f: (r: BlTransport) => string[]) => {
      const m = new Map<string, number>()
      rows.forEach((r) => f(r).forEach((v) => m.set(v, (m.get(v) || 0) + 1)))
      return Array.from(m.entries()).sort((a, b) => a[0].localeCompare(b[0], 'fr')).map(([v, n]) => ({ v, n }))
    }
    return {
      statuts: compte((r) => [r.statut_libelle]),
      tags: compte((r) => (r.tags?.length ? r.tags : ['Sans tag'])),
      agences: compte((r) => [r.agence || 'Sans agence']),
      // Triées sur la date ISO, « À planifier » en tête, puis affichées en jj/mm/aaaa.
      dates: compte((r) => [r.date_planifiee || '']).map((o) => ({ ...o, v: o.v ? fmtDate(o.v) : A_PLANIFIER })),
    }
  }, [rows])

  const filtres = useMemo(() => {
    const s = recherche.trim().toLowerCase()
    const voulus = listeBl ? new Set(listeBl) : null
    const liste = rowsGeo.filter((r) => {
      // Liste de BL collée : elle remplace les autres filtres.
      if (voulus) return voulus.has(cleBl(r.bl_reference))
      if (organisation === 'non' && r.tournee_code) return false
      if (organisation === 'oui' && !r.tournee_code) return false
      if (statutsSel.length && !statutsSel.includes(r.statut_libelle)) return false
      if (tagsSel.length && !(r.tags?.length ? r.tags : ['Sans tag']).some((t) => tagsSel.includes(t))) return false
      if (agencesSel.length && !agencesSel.includes(r.agence || 'Sans agence')) return false
      if (adresseDiff === 'oui' && !r.adresse_differente) return false
      if (adresseDiff === 'non' && r.adresse_differente) return false
      if (datesSel.length && !datesSel.includes(r.date_planifiee ? fmtDate(r.date_planifiee) : A_PLANIFIER)) return false
      const dateFiltre = r[livBase]
      if (livDu && (!dateFiltre || dateFiltre < livDu)) return false
      if (livAu && (!dateFiltre || dateFiltre > livAu)) return false
      if (s) {
        const txt = [r.bl_reference, r.cdc_refs, r.numero_client, r.client_nom, r.adresse, r.ville, r.code_postal, r.contact_nom, r.commentaire_interne, r.contrainte, r.tournee_code, r.depot_libelle].join(' ').toLowerCase()
        if (!txt.includes(s)) return false
      }
      return true
    })
    const val = (r: BlTransport): string | number => {
      switch (tri.k) {
        case 'poids_kg': return Number(r.poids_kg) || 0
        case 'volume_m3': return Number(r.volume_m3) || 0
        case 'nb_lignes': return r.nb_lignes
        case 'metrage': return chargement(r, params).metrage
        case 'palettes': return chargement(r, params).palettes
        case 'tournee_statut': return r.tournee_statut ? Object.keys(STATUTS_TOURNEE).indexOf(r.tournee_statut) + 1 : 0
        default: return String((r as unknown as Record<string, unknown>)[tri.k] ?? '')
      }
    }
    return liste.sort((a, b) => {
      const va = val(a), vb = val(b)
      if (va === '' && vb !== '') return 1
      if (vb === '' && va !== '') return -1
      const c = typeof va === 'number' && typeof vb === 'number' ? va - vb : String(va).localeCompare(String(vb), 'fr', { numeric: true })
      return c * tri.dir
    })
  }, [rowsGeo, organisation, statutsSel, tagsSel, agencesSel, datesSel, adresseDiff, livDu, livAu, livBase, recherche, tri, params, listeBl])

  useEffect(() => { setNbAffiches(300) }, [filtres.length])

  // Seuls les BL cochés ET affichés comptent (tag, tournées, compteurs).
  const selVisible = useMemo(() => filtres.filter((r) => selection.has(r.movement_id)), [filtres, selection])
  const detailBl = useMemo(() => rows.find((r) => r.movement_id === detailId) || null, [rows, detailId])
  const refsChargees = useMemo(() => new Set(rowsBlg.map((r) => cleBl(r.bl_reference))), [rowsBlg])
  const listeAbsents = useMemo(() => (listeBl || []).filter((x) => !refsChargees.has(x)), [listeBl, refsChargees])

  // Les BL de la liste collée sont cochés d'office, y compris après un rechargement BLG.
  useEffect(() => {
    if (!listeBl) return
    const voulus = new Set(listeBl)
    setSelection(new Set(rowsBlg.filter((r) => voulus.has(cleBl(r.bl_reference))).map((r) => r.movement_id)))
  }, [listeBl, rowsBlg])

  /** Coche / décoche un BL ; avec Maj, toute la plage depuis le dernier BL cliqué. */
  function cocher(id: number, coche: boolean, plage: boolean) {
    const j = filtres.findIndex((r) => r.movement_id === id)
    const i = plage ? filtres.findIndex((r) => r.movement_id === dernierCoche.current) : -1
    const cibles = i >= 0 ? filtres.slice(Math.min(i, j), Math.max(i, j) + 1).map((r) => r.movement_id) : [id]
    dernierCoche.current = id
    setSelection((s) => {
      const n = new Set(s)
      cibles.forEach((x) => (coche ? n.add(x) : n.delete(x)))
      return n
    })
  }

  /** Les BL livrés n'apparaîtraient pas sous le filtre « À préparer » : il est levé, puis rétabli. */
  function inclure(livres: boolean) {
    setInclureLivres(livres)
    setStatutsSel(livres ? [] : [statuts.find((x) => x.cle === 'A_PREPARER')?.libelle || STATUT_DEFAUT])
  }

  function validerListe() {
    const refs = lireListeBl(saisieListe || '', refsChargees)
    if (!refs.length) { setMessage('Aucun n° de BL reconnu dans la liste collée.'); return }
    setListeBl(refs)
    setSaisieListe(null)
  }

  // Pavés : les BL cochés, à défaut tous les BL affichés.
  const kpis = useMemo(() => {
    const base = selVisible.length ? selVisible : filtres
    let poids = 0, volume = 0, metrage = 0, palettes = 0, estimes = 0, sansDate = 0, organises = 0
    base.forEach((r) => {
      const ch = chargement(r, params)
      poids += Number(r.poids_kg) || 0
      volume += Number(r.volume_m3) || 0
      metrage += ch.metrage
      palettes += ch.palettes
      if (ch.source === 'estime') estimes += 1
      if (!r.date_planifiee) sansDate += 1
      if (r.tournee_code) organises += 1
    })
    return { nb: base.length, poids, volume, metrage, palettes, estimes, sansDate, organises }
  }, [filtres, selVisible, params])

  // ------------------------------------------------------------ Géocodage
  async function geocoderAdresses(liste: BlTransport[]) {
    const manquants = liste.filter((r) => (r.lat == null || r.lng == null) && r.adresse && !geo.has(r.movement_id))
    const nouv = new Map(geo)
    for (let i = 0; i < manquants.length; i += 100) {
      if (arretDemande.current) throw new Error(ARRET)
      const lot = manquants.slice(i, i + 100)
      const res = await fetch('/api/transport/geocode', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ adresses: lot.map((r) => ({ cle: String(r.movement_id), adresse: r.adresse, code_postal: r.code_postal })) }) })
      const json = await res.json().catch(() => null) as { resultats?: { cle: string; lat: number | null; lng: number | null }[]; erreurs?: string[]; error?: string } | null
      if (!res.ok) throw new Error(json?.error || `Géocodage HTTP ${res.status}`)
      if (json?.erreurs?.length) setMessage(`Géocodage : ${json.erreurs.join(' · ')}`)
      ;(json?.resultats || []).forEach((g) => { if (g.lat != null && g.lng != null) nouv.set(Number(g.cle), { lat: g.lat, lng: g.lng }) })
    }
    setGeo(nouv)
    return nouv
  }

  /** Coordonnées des dépôts de chargement (FMS et agences) des BL à organiser. */
  async function geocoderDepots(codes: string[]) {
    const res = new Map(depotsGeo)
    for (const code of codes.filter((c) => !res.has(c))) {
      const d = depots.find((x) => x.code === code)
      const pt = d?.adresse ? await geocoderLieu(code, d.adresse) : null
      if (!d || !pt) throw new Error(`Adresse du dépôt ${d?.libelle || code} non géocodée (${d?.adresse || 'adresse inconnue dans BLG'}) : impossible de calculer les tournées.`)
      res.set(code, { ...d, pt })
    }
    setDepotsGeo(res)
    return res
  }

  async function geocoderLieu(cle: string, adresse: string): Promise<LatLng | null> {
    const res = await fetch('/api/transport/geocode', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ adresses: [{ cle, adresse, code_postal: (adresse.match(/\b\d{5}\b/g) || []).pop() || null }] }) })
    const json = await res.json().catch(() => null) as { resultats?: { lat: number | null; lng: number | null }[] } | null
    const g = json?.resultats?.[0]
    return g && g.lat != null && g.lng != null ? { lat: g.lat, lng: g.lng } : null
  }

  // ---------------------------------------------------------- Propositions
  async function proposer() {
    // Jamais toute la liste par défaut : uniquement les BL cochés (23/12/2026, 3 000 BL lancés par erreur).
    const base = selVisible.filter((r) => !r.tournee_code)
    if (!base.length) { setMessage('Cochez d’abord les BL à organiser (non déjà en tournée).'); return }
    if (base.length > MAX_BL_TOURNEES) { setErreur(`${base.length} BL sélectionnés : ${MAX_BL_TOURNEES} au maximum par calcul de tournées. Filtrez sur une date planifiée ou un tag.`); return }
    if (!confirmerMasse(base.length, `Calculer les tournées de ces ${base.length} BL`)) return
    arretDemande.current = false
    setArretPossible(true)
    setCalculEnCours('Géocodage des adresses…')
    setErreur(null)
    try {
      const g = await geocoderAdresses(base)
      const lieux = await geocoderDepots(Array.from(new Set([DEPOT_FMS, ...base.flatMap((r) => (r.depot_code ? [r.depot_code] : []))])))
      const depotFms = lieux.get(DEPOT_FMS)!
      const d = depotFms.pt
      const enrichis = base.map((r) => {
        const p = g.get(r.movement_id)
        return p && (r.lat == null || r.lng == null) ? { ...r, lat: p.lat, lng: p.lng } : r
      })
      // Départ de chaque BL selon son tag (GEZE : FMS ; GTA : Angoulême ; GTB : Saint-Loubès)
      setCalculEnCours('Départs par tag…')
      const libFms = depotFms.libelle
      const adrFms = depotFms.adresse || ''
      const parTag = new Map<string, Depart>()
      const geoDep = new Map(departsGeo)
      for (const dp of departs.filter((x) => x.actif)) {
        if (!dp.relais || !dp.adresse?.trim()) { parTag.set(dp.tag, departDirect(d, dp.relais ? `${dp.libelle} (adresse manquante : départ FMS)` : libFms, adrFms, dp.tag)); continue }
        let pt = geoDep.get(dp.adresse)
        if (!pt) {
          pt = (await geocoderLieu(dp.tag, dp.adresse)) || undefined
          if (pt) geoDep.set(dp.adresse, pt)
        }
        parTag.set(dp.tag, pt ? departRelais(dp.tag, dp.libelle, dp.adresse, pt, d, params) : departDirect(d, `${dp.libelle} (adresse non trouvée : départ FMS)`, adrFms, dp.tag))
      }
      setDepartsGeo(geoDep)
      const parCle = new Map<string, { groupe: string; date: string; depart: Depart | null; bls: BlTransport[] }>()
      enrichis.forEach((r) => {
        const date = r.date_planifiee || dateDefaut
        const td = tagDepart(r.tags, departs)
        const dep = (td && parTag.get(td.tag)) || null
        const groupe = cleGroupe(r, regroupement, departs)
        const cle = `${dep?.code || 'DIRECT'}|${groupe}|${date}`
        if (!parCle.has(cle)) parCle.set(cle, { groupe, date, depart: dep, bls: [] })
        parCle.get(cle)!.bls.push(r)
      })
      const aCalculer = Array.from(parCle.entries()).sort((a, b) => a[1].date.localeCompare(b[1].date) || a[1].groupe.localeCompare(b[1].groupe, 'fr'))
      const res: GroupePlan[] = []
      for (const [cle, v] of aCalculer) {
        setCalculEnCours(`Tournées : groupe ${res.length + 1} sur ${aCalculer.length}…`)
        // Rend la main au navigateur entre deux groupes (affichage, bouton Arrêter)
        await new Promise((ok) => setTimeout(ok, 0))
        if (arretDemande.current) throw new Error(ARRET)
        // Sans tag de départ : du dépôt commun à tous les BL du groupe, sinon de FMS.
        const codes = new Set(v.bls.map((b) => b.depot_code || DEPOT_FMS))
        const commun = lieux.get(codes.size === 1 ? Array.from(codes)[0] : DEPOT_FMS)!
        res.push(proposerGroupe(cle, v.groupe, v.date, v.bls, v.depart || departDirect(commun.pt, commun.libelle, commun.adresse || '', commun.code), params, lieux))
      }
      setGroupes(res)
      setOnglet('propositions')
      setMessage(`${res.length} groupe(s) tag × date, ${res.reduce((s, x) => s + x.tournees.length, 0)} tournée(s), ${res.reduce((s, x) => s + x.affretements.length, 0)} BL proposé(s) en affrètement (estimation : cliquez « Calculer l’itinéraire routier » sur chaque tournée).`)
    } catch (e) {
      if (arretDemande.current) setMessage(ARRET)
      else setErreur(e instanceof Error ? e.message : String(e))
    } finally {
      setArretPossible(false)
      setCalculEnCours(null)
    }
  }

  function majGroupe(cle: string, f: (g: GroupePlan) => GroupePlan) {
    setGroupes((gs) => gs.map((g) => (g.cle === cle ? f(g) : g)))
  }

  function majTournee(gCle: string, tCle: string, arrets: ArretPlan[], reordonner = true) {
    majGroupe(gCle, (g) => {
      const dp = g.depart
      return {
        ...g,
        tournees: g.tournees.map((t) => (t.cle === tCle ? evaluer({ ...t, arrets: reordonner ? ordonner(arrets, dp.pt) : arrets }, dp.pt, params, dp.cout_approche_m) : t)).filter((t) => t.arrets.length),
      }
    })
  }

  function versAffretement(gCle: string, tCle: string, idx: number, raison = 'Sorti manuellement de la tournée') {
    const g = groupes.find((x) => x.cle === gCle)
    const t = g?.tournees.find((x) => x.cle === tCle)
    if (!g || !t) return
    const dp = g.depart
    const sc = scoresSortie(t, dp, params).find((x) => x.index === idx)
    if (!sc) return
    const a = t.arrets[idx]
    const cout = dp.relais ? sc.marginal : sc.cout
    majGroupe(gCle, (gg) => ({
      ...gg,
      affretements: [...gg.affretements, { ...a, prix_affretement: sc.prix, cout_dans_tournee: cout, gain_affretement: round(cout - sc.prix, 0), raison_affretement: raison }],
      tournees: gg.tournees.map((x) => (x.cle === tCle ? evaluer({ ...x, arrets: ordonner(x.arrets.filter((_, i) => i !== idx), dp.pt) }, dp.pt, params, dp.cout_approche_m) : x)).filter((x) => x.arrets.length),
    }))
  }

  function versTournee(gCle: string, idxAff: number, tCle: string | 'nouvelle') {
    majGroupe(gCle, (g) => {
      const dp = g.depart
      const a = g.affretements[idxAff]
      const propre: ArretPlan = { ...a, prix_affretement: undefined, cout_dans_tournee: undefined, gain_affretement: undefined, raison_affretement: undefined }
      let tournees = g.tournees
      if (tCle === 'nouvelle' || !tournees.length) {
        tournees = [...tournees, evaluer({ cle: `${g.cle}#${tournees.length + 1}-${Date.now() % 1000}`, groupe: g.groupe, date_livraison: g.date_livraison, arrets: [propre] }, dp.pt, params, dp.cout_approche_m)]
      } else {
        tournees = tournees.map((t) => (t.cle === tCle ? evaluer({ ...t, arrets: ordonner([...t.arrets, propre], dp.pt) }, dp.pt, params, dp.cout_approche_m) : t))
      }
      return { ...g, tournees, affretements: g.affretements.filter((_, i) => i !== idxAff) }
    })
  }

  function deplacer(gCle: string, tCle: string, idx: number, sens: -1 | 1) {
    const t = groupes.find((g) => g.cle === gCle)?.tournees.find((x) => x.cle === tCle)
    if (!t) return
    const j = idx + sens
    if (j < 0 || j >= t.arrets.length) return
    const arr = [...t.arrets]
    ;[arr[idx], arr[j]] = [arr[j], arr[idx]]
    if (!ordreValide(arr)) { setMessage('Déplacement impossible : l’enlèvement en agence doit rester avant la livraison des BL chargés dans cette agence.'); return }
    majTournee(gCle, tCle, arr, false)
  }

  async function calculGoogle(gCle: string, tCle: string, arretsForces?: ArretPlan[]): Promise<TourneePlan | null> {
    const g = groupes.find((x) => x.cle === gCle)
    const t = g?.tournees.find((x) => x.cle === tCle)
    if (!g || !t) return null
    const dp = g.depart
    const arrets = arretsForces || t.arrets
    // Google et OSRM ignorent qu'un enlèvement précède ses livraisons : avec un enlèvement, l'ordre du compagnon est conservé.
    setCalculEnCours(`Itinéraire routier : ${t.groupe} ${fmtDate(t.date_livraison)}…`)
    try {
      const res = await fetch('/api/transport/itineraire', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ origine: dp.pt, arrets: arrets.map((a) => ({ lat: a.lat, lng: a.lng })), optimiser: arrets.every((a) => a.type !== 'enlevement') }) })
      const json = await res.json().catch(() => null) as { success?: boolean; error?: string; ordre?: number[]; legs?: { km: number; min: number }[]; km?: number; min?: number; polyline?: string | null; source?: string } | null
      if (!json?.success || !json.ordre) throw new Error(json?.error || `Itinéraire HTTP ${res.status}`)
      const ordonnes = json.ordre.map((i, k) => ({ ...arrets[i], km_depuis_prec: round(json.legs?.[k]?.km || 0, 1), min_depuis_prec: round((json.legs?.[k]?.min || 0) * params.coef_temps_poids_lourd, 0) }))
      const base = evaluer({ ...t, arrets: ordonnes }, dp.pt, params, dp.cout_approche_m)
      const maj: TourneePlan = {
        ...base,
        arrets: ordonnes,
        km: round(json.km || 0, 0),
        duree_route_min: round((json.min || 0) * params.coef_temps_poids_lourd, 0),
        calcul_source: json.source === 'osrm' ? 'osrm' : 'google',
        polyline: json.polyline || null,
      }
      maj.alertes = alertesTournee(maj, params)
      maj.cout_estime = coutTournee(maj, params, dp.cout_approche_m)
      majGroupe(gCle, (gg) => ({ ...gg, tournees: gg.tournees.map((x) => (x.cle === tCle ? maj : x)) }))
      return maj
    } catch (e) {
      setErreur(`Itinéraire routier indisponible (${e instanceof Error ? e.message : String(e)}) : l’estimation est conservée.`)
      return null
    } finally {
      setCalculEnCours(null)
    }
  }

  /** Dépassement après Google : sort le client le plus pénalisant puis recalcule (5 fois max). */
  async function resoudreGoogle(gCle: string, tCle: string) {
    const g0 = groupes.find((x) => x.cle === gCle)
    let t = g0?.tournees.find((x) => x.cle === tCle)
    if (!g0 || !t) return
    const dp = g0.depart
    let essais = 0
    const sortis: ArretPlan[] = []
    let arrets = [...t.arrets]
    while (t && t.alertes.length && livraisons(arrets).length > 1 && essais < 5) {
      essais += 1
      const pire = choisirSortie(t, dp, params)
      const a = arrets[pire.index]
      sortis.push({ ...a, prix_affretement: pire.prix, cout_dans_tournee: pire.cout, gain_affretement: pire.gain, raison_affretement: `Pénalise la tournée de ${fmtNb(pire.cout)} € pour ${fmtNb(pire.prix)} € d’affrètement depuis ${a.origine_libelle} — ${t.alertes.join(', ')}` })
      arrets = ordonner(arrets.filter((_, i) => i !== pire.index), dp.pt)
      const r = await calculGoogle(gCle, tCle, arrets)
      if (!r) break
      t = r
      arrets = r.arrets
    }
    if (sortis.length) majGroupe(gCle, (g) => ({ ...g, affretements: [...g.affretements, ...sortis] }))
  }

  async function valider(g: GroupePlan, t: TourneePlan | null, type: 'tournee' | 'affretement') {
    const cleUi = t ? t.cle : `${g.cle}#AF`
    const arrets = t ? t.arrets : g.affretements
    if (!arrets.length) return
    const charge = {
      km: t?.km ?? null,
      duree_route_min: t?.duree_route_min ?? null,
      metrage: round(arrets.reduce((s, a) => s + a.metrage, 0), 2),
      poids_kg: round(arrets.reduce((s, a) => s + a.poids_kg, 0), 0),
      volume_m3: round(arrets.reduce((s, a) => s + a.volume_m3, 0), 2),
      palettes: round(arrets.reduce((s, a) => s + a.palettes, 0), 2),
    }
    const nbBl = livraisons(arrets).length
    // Tournée : départ du groupe (relais, agence ou FMS). Affrètement : lieu de chargement commun, sinon FMS et chaque BL porte le sien.
    const fms = depotsGeo.get(DEPOT_FMS)
    const origines = Array.from(new Map(arrets.map((a) => [a.depot?.code || DEPOT_FMS, a.depot || fms])).values())
    const origineAf = origines.length === 1 ? origines[0] : fms
    const departLib = t ? g.depart.libelle : origineAf?.libelle || 'FMS'
    const departAdr = t ? g.depart.adresse : origineAf?.adresse || ''
    const chargeA = (a: ArretPlan) => (t ? a.enlevement : a.depot && origineAf && !memeLieu(a.depot.pt, origineAf.pt) ? a.depot : undefined)
    const payload = {
      type,
      depot_code: t ? DEPOT_FMS : origineAf?.code || DEPOT_FMS,
      depart_libelle: departLib,
      depart_adresse: departAdr,
      date_livraison: g.date_livraison,
      tag: g.groupe,
      transporteur_id: choixTransporteur[cleUi] || null,
      ...charge,
      cout_estime: t ? t.cout_estime : round(arrets.reduce((s, a) => s + (a.prix_affretement || 0), 0), 0),
      calcul_source: t ? t.calcul_source : 'estimation',
      polyline: t?.polyline || null,
      commentaire: commentaires[cleUi] || null,
      arrets: arrets.map((a, i) => ({
        ordre: i + 1,
        type_arret: a.type || 'livraison',
        movement_id: a.type ? null : a.movement_id,
        enlevement_libelle: chargeA(a)?.libelle ?? null,
        enlevement_adresse: chargeA(a)?.adresse ?? null,
        bl_reference: a.bl.bl_reference,
        cdc_references: a.bl.cdc_refs,
        numero_client: a.bl.numero_client,
        client_nom: a.bl.livraison_nom || a.bl.client_nom,
        adresse: a.bl.adresse,
        code_postal: a.bl.code_postal,
        ville: a.bl.ville,
        adresse_differente: a.bl.adresse_differente,
        lat: a.lat,
        lng: a.lng,
        poids_kg: a.poids_kg,
        volume_m3: a.volume_m3,
        metrage: a.metrage,
        palettes: a.palettes,
        nb_lignes: a.bl.nb_lignes,
        consigne_livraison: a.consigne || null,
        dimensionnement: a.dimensionnement || null,
        contact_nom: a.bl.contact_nom,
        contact_tel: a.bl.contact_tel,
        date_demandee: a.bl.date_demandee ?? null,
        km_depuis_prec: a.km_depuis_prec ?? null,
        min_depuis_prec: a.min_depuis_prec ?? null,
      })),
    }
    setCalculEnCours('Validation…')
    const { data, error } = await supabase.rpc('transport_valider_tournee', { p: payload })
    setCalculEnCours(null)
    if (error) { setErreur(error.message); return }
    const res = data as { id: string; code: string }
    // La tournée qu'on vient de valider doit apparaître dans « Tournées validées », même à une date ancienne.
    setValDu((v) => (v && g.date_livraison < v ? g.date_livraison : v))
    const exp: TourneeExport = {
      code: res.code, type, date_livraison: g.date_livraison, tag: g.groupe, transporteur: transporteurNom(payload.transporteur_id),
      ...charge, commentaire: payload.commentaire, depot_libelle: departLib, depot_adresse: departAdr,
      arrets: payload.arrets,
    }
    setMessage(`${type === 'affretement' ? 'Affrètement' : 'Tournée'} ${res.code} validée (${nbBl} BL). PDF et Excel générés.`)
    await telechargerPdf(exp)
    await exporterExcel(exp)
    majGroupe(g.cle, (gg) => (t ? { ...gg, tournees: gg.tournees.filter((x) => x.cle !== t.cle) } : { ...gg, affretements: [] }))
    const ids = new Set(arrets.map((a) => a.movement_id))
    setRows((rs) => rs.map((r) => (ids.has(r.movement_id) ? { ...r, tournee_code: res.code, tournee_id: res.id, tournee_statut: 'validee', tournee_type: type, tournee_date: g.date_livraison } : r)))
  }

  // ------------------------------------------------------- Tournées validées
  /** PDF de la tournée avec une fiche par BL (articles lus dans BLG). */
  async function telechargerPdf(exp: TourneeExport) {
    const { data, error } = await supabase.rpc('get_transport_fiches', { p_ids: exp.arrets.flatMap((a) => (a.movement_id ? [a.movement_id] : [])) })
    if (error) setErreur(`Articles des BL indisponibles, fiches éditées sans leur détail : ${error.message}`)
    await exporterPdf(exp, (data || {}) as Record<string, FicheBl>)
  }

  function versExport(t: TourneeDb): TourneeExport {
    return {
      code: t.code, type: t.type, date_livraison: t.date_livraison, tag: t.tag, statut: t.statut, transporteur: transporteurNom(t.transporteur_id),
      km: t.km, duree_route_min: t.duree_route_min, metrage: t.metrage, poids_kg: t.poids_kg, volume_m3: t.volume_m3, palettes: t.palettes,
      commentaire: t.commentaire, depot_libelle: t.depart_libelle || depots.find((d) => d.code === t.depot_code)?.libelle || t.depot_code, depot_adresse: t.depart_adresse || depots.find((d) => d.code === t.depot_code)?.adresse || '',
      arrets: t.transport_tournee_arrets,
    }
  }

  async function majTourneeDb(id: string, p: Record<string, unknown>) {
    const { error } = await supabase.rpc('transport_maj_tournee', { p_id: id, p })
    if (error) { setErreur(error.message); return }
    await chargerValidees()
    if (p.statut === 'annulee') void chargerBl()
  }

  // Même principe que sur le portail transporteur : saisies rapides envoyées à la file.
  const brouillonsRdv = useRef(new Map<string, SaisieRdv>())
  const fileRdv = useRef<Promise<void>>(Promise.resolve())

  function saisirRdv(a: ArretDb, champ: keyof SaisieRdv, valeur: string) {
    const v: SaisieRdv = { ...(brouillonsRdv.current.get(a.id) ?? { rdv_date: a.rdv_date, rdv_heure_debut: a.rdv_heure_debut, rdv_heure_fin: a.rdv_heure_fin, rdv_commentaire: a.rdv_commentaire }), [champ]: valeur || null }
    brouillonsRdv.current.set(a.id, v)
    fileRdv.current = fileRdv.current.then(async () => {
      const { error } = await supabase.rpc('transport_saisir_rdv', { p_arret_id: a.id, p_date: v.rdv_date, p_debut: v.rdv_heure_debut, p_fin: v.rdv_heure_fin, p_commentaire: v.rdv_commentaire })
      if (error) { setErreur(error.message); return }
      if (brouillonsRdv.current.get(a.id) !== v) return
      await chargerValidees()
      if (brouillonsRdv.current.get(a.id) === v) brouillonsRdv.current.delete(a.id)
    }).catch((e) => setErreur(e instanceof Error ? e.message : String(e)))
  }

  // ------------------------------------------------- Tags transport manuels
  async function appliquerTag(tag: string | null) {
    const ids = selVisible.map((r) => r.movement_id)
    if (!ids.length) return
    if (!confirmerMasse(ids.length, tag ? `Appliquer le tag ${tag} à ces ${ids.length} BL` : `Retirer le tag saisi de ces ${ids.length} BL`)) return
    setErreur(null)
    const err = await ecrireSaisies('transport_bl_tags_manuels', ids, tag ? { tag } : null)
    if (err) { setErreur(`Tags : ${err}`); return }
    setTagsManuels((m) => {
      const n = new Map(m)
      ids.forEach((id) => (tag ? n.set(id, tag) : n.delete(id)))
      return n
    })
    setMessage(tag ? `Tag ${tag} appliqué à ${ids.length} BL (remplace le tag BLG pour le transport).` : `Tag saisi retiré de ${ids.length} BL : retour aux tags BLG.`)
  }

  // ------------------------------------------------- Date planifiée saisie
  async function appliquerDate(date: string | null) {
    // Un BL déjà en tournée garde la date de sa tournée : il faut d'abord annuler celle-ci.
    const ids = selVisible.filter((r) => !r.tournee_code).map((r) => r.movement_id)
    const exclus = selVisible.length - ids.length
    if (!ids.length) { setMessage('Les BL sélectionnés sont déjà dans une tournée validée : annulez la tournée pour changer leur date.'); return }
    if (!confirmerMasse(ids.length, date ? `Planifier ces ${ids.length} BL au ${fmtDate(date)}` : `Retirer la date saisie de ces ${ids.length} BL`)) return
    setErreur(null)
    const err = await ecrireSaisies('transport_bl_dates_planifiees', ids, date ? { date_planifiee: date } : null)
    if (err) { setErreur(`Dates planifiées : ${err}`); return }
    setDatesManuelles((m) => {
      const n = new Map(m)
      ids.forEach((id) => (date ? n.set(id, date) : n.delete(id)))
      return n
    })
    // Les propositions calculées avec l'ancienne date ne sont plus valables.
    const touches = new Set(ids)
    const restants = groupes.filter((g) => ![...g.tournees.flatMap((t) => t.arrets), ...g.affretements, ...g.non_geocodes].some((a) => touches.has(a.movement_id)))
    const perimes = groupes.length - restants.length
    if (perimes) setGroupes(restants)
    setMessage([
      date ? `${ids.length} BL planifié(s) au ${fmtDate(date)} dans le compagnon (BLG n’est pas modifié).` : `Date saisie retirée de ${ids.length} BL : retour à la date de BLG.`,
      exclus ? `${exclus} BL déjà en tournée non modifié(s).` : '',
      perimes ? `${perimes} groupe(s) de propositions retiré(s) : relancez « Proposer des tournées ».` : '',
    ].filter(Boolean).join(' '))
  }

  // ------------------------------------------------------ Départs par tag
  async function enregistrerDepart(d: TagDepartRow, ancienTag?: string) {
    const tag = d.tag.trim().toUpperCase()
    if (!tag || !d.libelle.trim()) { setErreur('Départ : tag et libellé obligatoires.'); return }
    if (ancienTag && ancienTag !== tag) await supabase.from('transport_tag_departs').delete().eq('tag', ancienTag)
    const { error } = await supabase.from('transport_tag_departs').upsert({ ...d, tag, adresse: d.adresse?.trim() || null, updated_at: new Date().toISOString() }, { onConflict: 'tag' })
    if (error) { setErreur(`Départ : ${error.message}`); return }
    const { data } = await supabase.from('transport_tag_departs').select('tag, libelle, adresse, relais, actif, ordre').order('ordre')
    setDeparts((data || []) as TagDepartRow[])
  }

  async function supprimerDepart(tag: string) {
    if (!window.confirm(`Supprimer le départ paramétré pour le tag ${tag} ? Ses BL partiront de FMS.`)) return
    const { error } = await supabase.from('transport_tag_departs').delete().eq('tag', tag)
    if (error) { setErreur(`Départ : ${error.message}`); return }
    setDeparts((ds) => ds.filter((x) => x.tag !== tag))
  }

  // --------------------------------------------------------------- Réglages
  async function enregistrerParam(cle: string, valeur: number) {
    const { error } = await supabase.from('transport_parametres').update({ valeur, updated_at: new Date().toISOString() }).eq('cle', cle)
    if (error) { setErreur(error.message); return }
    setParams((p) => ({ ...p, [cle]: valeur }))
    setParamRows((rs) => rs.map((r) => (r.cle === cle ? { ...r, valeur } : r)))
  }

  async function enregistrerStatut(s: StatutRow) {
    const { error } = await supabase.from('transport_bl_statuts').upsert(s, { onConflict: 'status_fk' })
    if (error) { setErreur(error.message); return }
    const { data } = await supabase.from('transport_bl_statuts').select('*').order('status_fk')
    setStatuts((data || []) as StatutRow[])
  }

  async function enregistrerTransporteur(t: Partial<Transporteur>) {
    const ligne = { ...t, updated_at: new Date().toISOString() }
    const { error } = t.id
      ? await supabase.from('transport_transporteurs').update(ligne).eq('id', t.id)
      : await supabase.from('transport_transporteurs').insert(ligne)
    if (error) { setErreur(error.message); return }
    const { data } = await supabase.from('transport_transporteurs').select('*').order('nom')
    setTransporteurs((data || []) as Transporteur[])
  }

  async function genererCode(t: Transporteur) {
    const { data, error } = await supabase.rpc('transport_generer_code_acces', { p_transporteur: t.id })
    if (error) { setErreur(error.message); return }
    setCodeGenere({ nom: t.nom, code: String(data) })
    const { data: d2 } = await supabase.from('transport_transporteurs').select('*').order('nom')
    setTransporteurs((d2 || []) as Transporteur[])
  }

  // ---------------------------------------------------------- Export liste
  async function exporterListe() {
    const { default: ExcelJS } = await import('exceljs')
    const wb = new ExcelJS.Workbook()
    const ws = wb.addWorksheet('BL à organiser')
    const cols: { h: string; f: (r: BlTransport) => unknown; w?: number }[] = [
      { h: 'BL', f: (r) => r.bl_reference, w: 12 }, { h: 'Statut', f: (r) => r.statut_libelle }, { h: 'Créé le', f: (r) => fmtDate(r.created_at) }, { h: 'Dépôt de chargement', f: (r) => r.depot_libelle, w: 22 },
      { h: 'Livraison planifiée', f: (r) => fmtDate(r.date_planifiee) }, { h: 'Livraison prévue BLG', f: (r) => fmtDate(r.date_livraison_prevue_bl) },
      { h: 'Livraison demandée ligne', f: (r) => fmtDate(r.date_ligne_requise) }, { h: 'Livraison demandée CDC', f: (r) => fmtDate(r.date_cdc_requise) },
      { h: 'Date transport BLG', f: (r) => `${fmtDate(r.date_transport_planifiee)} ${r.demi_journee || ''}`.trim() }, { h: 'Enlèvement', f: (r) => fmtDate(r.date_enlevement) },
      { h: 'Transporteur BLG', f: (r) => r.transporteur_blg }, { h: 'N° client', f: (r) => r.numero_client }, { h: 'Client', f: (r) => r.client_nom, w: 28 },
      { h: 'Agence', f: (r) => r.agence }, { h: 'Adresse de livraison', f: (r) => r.adresse, w: 40 }, { h: 'CP', f: (r) => r.code_postal }, { h: 'Ville', f: (r) => r.ville },
      { h: 'Adresse différente du client', f: (r) => (r.adresse_differente ? 'Oui' : 'Non') }, { h: 'Poids (kg)', f: (r) => Number(r.poids_kg) }, { h: 'Volume (m³)', f: (r) => Number(r.volume_m3) },
      { h: 'Palettes', f: (r) => chargement(r, params).palettes }, { h: 'Métrage plancher (m)', f: (r) => chargement(r, params).metrage }, { h: 'Nb lignes', f: (r) => r.nb_lignes },
      { h: 'CDC', f: (r) => r.cdc_refs }, { h: 'Tags', f: (r) => (r.tags || []).join(', ') }, { h: 'Contact', f: (r) => r.contact_nom }, { h: 'Téléphone', f: (r) => r.contact_tel },
      { h: 'Consigne de livraison', f: (r) => consigneDuBl(r), w: 34 }, { h: 'Dimensionnement palettes', f: (r) => lireCommentaire(r.commentaire_interne).dimensionnement, w: 26 },
      { h: 'Tournée', f: (r) => r.tournee_code }, { h: 'RDV', f: (r) => (r.rdv_date ? `${fmtDate(r.rdv_date)} ${fmtHeure(r.rdv_heure_debut)}` : '') },
    ]
    ws.addRow(cols.map((c) => c.h)).font = { bold: true }
    filtres.forEach((r) => ws.addRow(cols.map((c) => { const v = c.f(r); return v === null || v === undefined ? '' : v })))
    cols.forEach((c, i) => { ws.getColumn(i + 1).width = c.w || 13 })
    ws.views = [{ state: 'frozen', xSplit: 1, ySplit: 1 }]
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: cols.length } }
    const buf = await wb.xlsx.writeBuffer()
    const url = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }))
    const a = document.createElement('a')
    a.href = url
    a.download = `BL_a_organiser_${isoJour(new Date())}.xlsx`
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 2000)
  }

  // ------------------------------------------------------------------ Rendu
  function Th({ k, children, right }: { k: string; children: React.ReactNode; right?: boolean }) {
    const actif = tri.k === k
    return (
      <th onClick={() => setTri((t) => (t.k === k ? { k, dir: (t.dir === 1 ? -1 : 1) as 1 | -1 } : { k, dir: 1 }))} className={`sticky top-0 z-10 cursor-pointer select-none whitespace-nowrap bg-[#F4F3F0] px-2 py-2 text-[11px] font-bold hover:bg-[#EDEAE1] ${right ? 'text-right' : 'text-left'}`}>
        {children}<span className={`ml-1 text-[9px] ${actif ? 'text-[#B4761A]' : 'text-[#C9C4B8]'}`}>{actif ? (tri.dir === 1 ? '▲' : '▼') : '↕'}</span>
      </th>
    )
  }

  const statutsInconnus = useMemo(() => {
    const connus = new Set(statuts.map((s) => s.status_fk))
    const m = new Map<number, number>()
    rows.forEach((r) => { if (r.status_fk != null && !connus.has(r.status_fk)) m.set(r.status_fk, (m.get(r.status_fk) || 0) + 1) })
    return Array.from(m.entries())
  }, [rows, statuts])

  const couchesCarte: CoucheCarte[] = useMemo(() => {
    const c: CoucheCarte[] = []
    groupes.forEach((g, gi) => {
      g.tournees.forEach((t, ti) => c.push({
        cle: t.cle, couleur: COULEURS[(gi + ti) % COULEURS.length], libelle: `${g.groupe} — ${fmtDate(g.date_livraison)}`, polyline: t.polyline,
        points: t.arrets.map((a, i) => ({ lat: a.lat as number, lng: a.lng as number, label: `${i + 1}. ${a.type ? 'Enlèvement ' : ''}${a.bl.livraison_nom || a.bl.client_nom || ''}`, detail: a.type ? a.consigne : `${a.bl.bl_reference} · ${fmtNb(a.metrage, 2)} m · ${fmtNb(a.poids_kg)} kg` })),
      }))
      if (g.affretements.length) c.push({
        cle: `${g.cle}#AF`, couleur: '#C1683C', libelle: `Affrètement ${g.groupe}`,
        points: g.affretements.filter((a) => a.lat != null).map((a) => ({ lat: a.lat as number, lng: a.lng as number, label: `AF ${a.bl.livraison_nom || a.bl.client_nom || ''}`, detail: a.bl.bl_reference, affretement: true })),
      })
    })
    return c
  }, [groupes])

  if (peutOrganiser === false) {
    return <main className="min-h-screen bg-[#F4F3F0] p-6 text-[13px] text-[#3E3B2E]">Écran réservé à l’organisation du transport (droit « Organisation du transport » à demander à un administrateur).</main>
  }

  const ongletBtn = (k: Onglet, label: string, n?: number) => (
    <button key={k} onClick={() => setOnglet(k)} className={`rounded-t-md px-4 py-2 text-[13px] font-semibold ${onglet === k ? 'bg-white text-[#0B1220] shadow-sm' : 'text-[#6B6656] hover:text-[#0B1220]'}`}>
      {label}{n !== undefined ? <span className="ml-1.5 rounded-full bg-[#E7E4D8] px-1.5 text-[11px]">{n}</span> : null}
    </button>
  )

  return (
    <main className="min-h-screen bg-[#F4F3F0] p-4 text-[13px] text-[#111820]" style={{ fontFamily: 'IBM Plex Sans, system-ui, sans-serif' }}>
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-bold text-[#0B1220]" style={{ fontFamily: 'Space Grotesk, system-ui, sans-serif' }}>Organisation du transport</h1>
          <p className="text-[12px] text-[#6B6656]">
            BL BLG au départ de <b>{depotsSel.length ? depotsSel.map((c) => depots.find((d) => d.code === c)?.libelle || c).join(', ') : 'tous les dépôts'}</b>
            {meta?.synchro_blg ? ` · synchro BLG ${new Date(meta.synchro_blg).toLocaleString('fr-FR')}` : ''}
          </p>
        </div>
        <div className="flex gap-1">
          {ongletBtn('bl', 'BL à organiser', filtres.length)}
          {ongletBtn('propositions', 'Propositions de tournées', groupes.reduce((s, g) => s + g.tournees.length, 0))}
          {ongletBtn('validees', 'Tournées validées')}
          {ongletBtn('contraintes', 'Contraintes de livraison', contraintes.length)}
          {ongletBtn('reglages', 'Réglages & transporteurs')}
        </div>
      </div>

      {erreur && <div className="mb-2 rounded border border-[#E8B9A3] bg-[#FBEDE6] px-3 py-2 text-[12px] text-[#8B3A1C]">{erreur} <button className="ml-2 underline" onClick={() => setErreur(null)}>fermer</button></div>}
      {message && <div className="mb-2 rounded border border-[#CFD9C3] bg-[#EEF4E8] px-3 py-2 text-[12px] text-[#3D6B21]">{message} <button className="ml-2 underline" onClick={() => setMessage(null)}>fermer</button></div>}
      {calculEnCours && <div className="fixed bottom-4 right-4 z-50 rounded bg-[#0B1220] px-4 py-2 text-[12px] text-[#F5F3EC] shadow-lg">⏳ {calculEnCours}{arretPossible && <button onClick={() => { arretDemande.current = true; setCalculEnCours('Arrêt en cours…') }} className="ml-3 rounded bg-white px-2 py-0.5 font-semibold text-[#0B1220]">Arrêter</button>}</div>}

      {detailBl && <DetailBl bl={detailBl} params={params} onClose={fermerDetail} />}

      {/* ============================================================ BL */}
      {onglet === 'bl' && (
        <section className="rounded-lg bg-white p-3 shadow-sm">
          <div className="flex flex-wrap items-end gap-2 border-b border-[#EDEAE1] pb-3">
            <MultiChoix label={depotsSel.length ? 'Dépôts de départ' : 'Dépôts de départ : tous'} valeurs={depotsSel} onChange={setDepotsSel}
              options={depots.filter((d) => d.actif || depotsSel.includes(d.code)).map((d) => ({ v: d.code, l: d.libelle }))} />
            <label className="text-[11px] text-[#6B6656]">BL créés du<br /><input type="date" value={creeDu} onChange={(e) => setCreeDu(e.target.value)} className="rounded border border-[#D6D1C3] px-2 py-1 text-[12px]" /></label>
            <label className="text-[11px] text-[#6B6656]">au<br /><input type="date" value={creeAu} onChange={(e) => setCreeAu(e.target.value)} className="rounded border border-[#D6D1C3] px-2 py-1 text-[12px]" /></label>
            <label className="flex items-center gap-1 pb-1 text-[12px]"><input type="checkbox" checked={inclureLivres} onChange={(e) => inclure(e.target.checked)} /> inclure les statuts « déjà livrés »</label>
            <button onClick={() => void chargerBl()} className="rounded bg-[#0B1220] px-3 py-1.5 text-[12px] font-semibold text-white">{chargementEnCours ? 'Chargement…' : '↻ Recharger BLG'}</button>
            <span className="mx-2 h-8 w-px bg-[#EDEAE1]" />
            <label className="text-[11px] text-[#6B6656]">Filtrer sur<br />
              <select value={livBase} onChange={(e) => setLivBase(e.target.value as 'date_planifiee' | 'date_demandee')} className="rounded border border-[#D6D1C3] px-2 py-1 text-[12px]">
                <option value="date_planifiee">Date planifiée</option><option value="date_demandee">Date demandée</option>
              </select>
            </label>
            <label className="text-[11px] text-[#6B6656]">du<br /><input type="date" value={livDu} onChange={(e) => setLivDu(e.target.value)} className="rounded border border-[#D6D1C3] px-2 py-1 text-[12px]" /></label>
            <label className="text-[11px] text-[#6B6656]">au<br /><input type="date" value={livAu} onChange={(e) => setLivAu(e.target.value)} className="rounded border border-[#D6D1C3] px-2 py-1 text-[12px]" /></label>
            <MultiChoix label="Date planifiée" options={options.dates} valeurs={datesSel} onChange={setDatesSel} />
            <MultiChoix label="Statut" options={options.statuts} valeurs={statutsSel} onChange={setStatutsSel} />
            <MultiChoix label="Tags" options={options.tags} valeurs={tagsSel} onChange={setTagsSel} />
            <MultiChoix label="Agence" options={options.agences} valeurs={agencesSel} onChange={setAgencesSel} />
            <select value={organisation} onChange={(e) => setOrganisation(e.target.value as 'non' | 'oui' | 'tous')} className="rounded border border-[#D6D1C3] px-2 py-1 text-[12px]">
              <option value="non">Non organisés</option><option value="oui">Déjà dans une tournée</option><option value="tous">Organisés ou non</option>
            </select>
            <select value={adresseDiff} onChange={(e) => setAdresseDiff(e.target.value as 'tous' | 'oui' | 'non')} className="rounded border border-[#D6D1C3] px-2 py-1 text-[12px]">
              <option value="tous">Toutes adresses</option><option value="oui">Adresse ≠ client</option><option value="non">Adresse du client</option>
            </select>
            <input value={recherche} onChange={(e) => setRecherche(e.target.value)} placeholder="BL, CDC, client, ville, commentaire…" className="w-56 rounded border border-[#D6D1C3] px-2 py-1 text-[12px]" />
            <button onClick={() => setSaisieListe((v) => (v === null ? '' : null))} className="rounded border border-[#5A3F86] px-2 py-1 text-[12px] font-semibold text-[#5A3F86]">Coller une liste de BL</button>
          </div>

          {saisieListe !== null && (
            <div className="mt-2 rounded border border-[#E3DFD3] bg-[#FAF9F5] p-3 text-[12px]">
              <label htmlFor="liste-bl" className="font-semibold">N° de BL à sélectionner</label>
              <span className="ml-2 text-[#6B6656]">Copiés depuis Excel ou un mail, un par ligne ou séparés par des espaces ou virgules, avec ou sans « BL ».</span>
              <textarea id="liste-bl" autoFocus rows={5} value={saisieListe} onChange={(e) => setSaisieListe(e.target.value)} placeholder={'BL298884\nBL298886'} className="mt-1 block w-full max-w-xl rounded border border-[#D6D1C3] bg-white px-2 py-1 font-mono text-[12px]" />
              <div className="mt-2 flex gap-2">
                <button onClick={validerListe} disabled={!lireListeBl(saisieListe, refsChargees).length} className="rounded bg-[#5A3F86] px-2.5 py-1 font-semibold text-white disabled:opacity-40">Sélectionner {lireListeBl(saisieListe, refsChargees).length} BL</button>
                <button onClick={() => setSaisieListe(null)} className="rounded border border-[#D6D1C3] bg-white px-2.5 py-1">Annuler</button>
              </div>
            </div>
          )}
          {listeBl && (
            <div className="mt-2 flex flex-wrap items-center gap-2 rounded bg-[#F3EFFA] px-3 py-1.5 text-[12px] text-[#3F2B63]">
              <span><b>Liste collée :</b> {listeBl.length - listeAbsents.length} BL trouvé(s) sur {listeBl.length}, les autres filtres sont suspendus.</span>
              {listeAbsents.length > 0 && !chargementEnCours && (
                <span className="text-[#8B3A1C]">
                  Non trouvés : {listeAbsents.slice(0, 15).map(refBl).join(', ')}{listeAbsents.length > 15 ? ` et ${listeAbsents.length - 15} autres` : ''} (autre dépôt, hors période de création{inclureLivres ? '' : ' ou déjà livrés'}).
                </span>
              )}
              {listeAbsents.length > 0 && !inclureLivres && <button onClick={() => inclure(true)} className="underline">Chercher aussi dans les BL livrés</button>}
              <button onClick={() => { setListeBl(null); setSelection(new Set()) }} className="ml-auto underline">Quitter la liste</button>
            </div>
          )}

          {meta && !meta.tags_bl_synchronises && (
            <div className="mt-2 rounded bg-[#FFF6E5] px-3 py-1.5 text-[11.5px] text-[#7A5410]">
              Les tags posés sur les BL dans BLG ne sont pas encore synchronisés (table movement_movementTag) : GTA, GTB ou GEZE sont lus dans le commentaire interne du BL, à défaut sur la CDC.
            </div>
          )}
          {statutsInconnus.length > 0 && (
            <div className="mt-2 rounded bg-[#FFF6E5] px-3 py-1.5 text-[11.5px] text-[#7A5410]">
              Statuts BLG sans libellé : {statutsInconnus.map(([s, n]) => `${s} (${n} BL)`).join(', ')} — à nommer dans « Réglages » (ex. « À préparer »), sinon ils sont considérés « à organiser ».
            </div>
          )}

          {peutOrganiser && (
            <div className="mt-2 flex flex-wrap items-center gap-2 rounded border border-[#E3DFD3] bg-[#FAF9F5] px-3 py-1.5 text-[12px]">
              <b>Tag transport</b>
              <span className="text-[#6B6656]">{selVisible.length ? `${selVisible.length} BL sélectionné(s)` : 'cochez des BL ou collez une liste pour leur donner un tag'}</span>
              <select value={tagAAppliquer} onChange={(e) => setTagAAppliquer(e.target.value)} className="rounded border border-[#D6D1C3] px-2 py-1 text-[12px]">
                {tagsTransport.map((t) => {
                  const dp = departs.find((d) => d.tag === t && d.actif)
                  return <option key={t} value={t}>{t}{dp ? ` — départ ${dp.libelle}` : ''}</option>
                })}
              </select>
              <button disabled={!selVisible.length} onClick={() => void appliquerTag(tagAAppliquer)} className="rounded bg-[#5A3F86] px-2.5 py-1 font-semibold text-white disabled:opacity-40">Appliquer le tag</button>
              <button disabled={!selVisible.length} onClick={() => void appliquerTag(null)} className="rounded border border-[#D6D1C3] px-2.5 py-1 disabled:opacity-40">Retirer le tag saisi</button>
              <span className="text-[11px] text-[#8A8474]">Le tag saisi remplace celui de BLG pour le transport (badge pointillé). Astuce : Maj + clic coche toute une plage de BL.</span>
              <div className="flex w-full flex-wrap items-center gap-2 border-t border-[#EDEAE1] pt-1.5">
                <label className="flex items-center gap-2"><b>Date de livraison planifiée</b>
                  <input type="date" value={dateAAppliquer} onChange={(e) => setDateAAppliquer(e.target.value)} className="rounded border border-[#D6D1C3] px-2 py-1 text-[12px]" />
                </label>
                <button disabled={!selVisible.length || !dateAAppliquer} onClick={() => void appliquerDate(dateAAppliquer)} className="rounded bg-[#5A3F86] px-2.5 py-1 font-semibold text-white disabled:opacity-40">Planifier {selVisible.length || ''} BL</button>
                <button disabled={!selVisible.some((r) => r.date_planifiee_saisie)} onClick={() => void appliquerDate(null)} className="rounded border border-[#D6D1C3] px-2.5 py-1 disabled:opacity-40">Retirer la date saisie</button>
                <span className="text-[11px] text-[#6B6656]">Les tournées sont organisées sur cette date. Saisie dans le compagnon uniquement (✎) : BLG n’est pas modifié.</span>
              </div>
            </div>
          )}

          <div className="mt-3 flex flex-wrap items-center gap-2">
            {[
              [selVisible.length ? 'BL sélectionnés' : 'BL', selVisible.length ? `${fmtNb(kpis.nb)} / ${fmtNb(filtres.length)}` : fmtNb(kpis.nb)],
              ['Palettes', `${fmtNb(kpis.palettes, kpis.palettes % 1 ? 2 : 0)}${kpis.estimes ? ` dont ${fmtNb(kpis.estimes)} BL estimé(s)` : ''}`],
              ['Métrage plancher', `${fmtNb(kpis.metrage, 2)} m ≈ ${fmtNb(kpis.metrage / params.plancher_longueur_m, 1)} porteur(s)`],
              ['Poids', `${fmtNb(kpis.poids)} kg`], ['Volume', `${fmtNb(kpis.volume, 1)} m³`],
              ['Sans date planifiée', fmtNb(kpis.sansDate)], ['Déjà organisés', fmtNb(kpis.organises)],
            ].map(([l, v]) => (
              <div key={l} className={`rounded-md border px-3 py-1.5 ${selVisible.length ? 'border-[#C9B8E4] bg-[#F3EFFA]' : 'border-[#EDEAE1] bg-[#FAF9F5]'}`}><div className="text-[10.5px] text-[#8A8474]">{l}</div><div className="text-[14px] font-bold">{v}</div></div>
            ))}
            <div className="ml-auto flex flex-wrap items-end gap-2">
              <label className="text-[11px] text-[#6B6656]">Regrouper par<br />
                <select value={regroupement} onChange={(e) => setRegroupement(e.target.value as RegroupementCle)} className="rounded border border-[#D6D1C3] px-2 py-1 text-[12px]">
                  <option value="tag">Tag</option><option value="agence">Agence</option><option value="departement">Département</option><option value="aucun">Aucun (tous ensemble)</option>
                </select>
              </label>
              <label className="text-[11px] text-[#6B6656]">Date pour les BL non planifiés<br /><input type="date" value={dateDefaut} onChange={(e) => setDateDefaut(e.target.value)} className="rounded border border-[#D6D1C3] px-2 py-1 text-[12px]" /></label>
              <button onClick={() => void proposer()} disabled={!!calculEnCours || !selVisible.length} title={selVisible.length ? undefined : 'Cochez d’abord les BL à organiser'} className="rounded bg-[#7A5EA8] px-3 py-1.5 text-[12px] font-semibold text-white disabled:opacity-50">
                🚚 Proposer des tournées {selVisible.length ? `(${selVisible.length} sélectionnés)` : '(cochez des BL)'}
              </button>
              <button onClick={() => void exporterListe()} className="rounded border border-[#D6D1C3] px-3 py-1.5 text-[12px]">⤓ Excel</button>
            </div>
          </div>

          <div className="mt-3 max-h-[68vh] overflow-auto rounded border border-[#EDEAE1]">
            <table className="w-full border-collapse text-[11.5px]">
              <thead>
                <tr>
                  <th className="sticky top-0 z-10 bg-[#F4F3F0] px-2"><input type="checkbox" aria-label="Tout sélectionner" title="Sélectionner tous les BL filtrés" checked={filtres.length > 0 && selVisible.length === filtres.length} onChange={(e) => setSelection(e.target.checked ? new Set(filtres.map((r) => r.movement_id)) : new Set())} /></th>
                  <Th k="bl_reference">BL</Th><Th k="tournee_statut">Transport</Th><Th k="statut_libelle">Statut</Th><Th k="created_at">Créé le</Th><Th k="date_planifiee">Planifiée</Th>
                  <Th k="date_demandee">Demandée</Th><Th k="date_enlevement">Enlèvement</Th><Th k="tags">Tags</Th><Th k="transporteur_blg">Transporteur</Th>
                  <Th k="numero_client">Client</Th><Th k="agence">Agence</Th><Th k="ville">Adresse de livraison</Th>
                  <th className="sticky top-0 z-10 bg-[#F4F3F0] px-2 py-2 text-left text-[11px] font-bold">Dimensionnement palettes</th>
                  <th className="sticky top-0 z-10 bg-[#F4F3F0] px-2 py-2 text-left text-[11px] font-bold">Consigne de livraison</th>
                  <Th k="palettes" right>Nb pal.</Th><Th k="metrage" right>Métrage plancher</Th><Th k="nb_lignes" right>Lignes</Th>
                  <Th k="cdc_refs">CDC</Th><Th k="contact_nom">Contact</Th><Th k="poids_kg" right>Poids</Th><Th k="volume_m3" right>Volume</Th>
                </tr>
              </thead>
              <tbody>
                {filtres.slice(0, nbAffiches).map((r) => {
                  const lu = lireCommentaire(r.commentaire_interne)
                  const ch = chargement(r, params)
                  const st = r.tournee_statut ? STATUTS_TOURNEE[r.tournee_statut] : null
                  return (
                    <tr key={r.movement_id} className={`border-t border-[#F0EDE4] align-top hover:bg-[#FAF8F2] ${selection.has(r.movement_id) ? 'bg-[#F3EFFA]' : ''}`}>
                      <td className="px-2 py-1"><input type="checkbox" checked={selection.has(r.movement_id)} aria-label={`Sélectionner ${r.bl_reference}`} onChange={(e) => cocher(r.movement_id, e.target.checked, (e.nativeEvent as MouseEvent).shiftKey === true)} /></td>
                      <td className="whitespace-nowrap px-2 py-1 font-semibold">
                        <button onClick={() => setDetailId(r.movement_id)} title="Voir le détail du BL" className="font-semibold text-[#2F6FB0] hover:underline">{r.bl_reference}</button>
                        {documents[r.movement_id] && <a href={lienBlProd(documents[r.movement_id])} target="_blank" rel="noopener noreferrer" title="Ouvrir le BL dans BLG Prod" aria-label={`Ouvrir ${r.bl_reference} dans BLG Prod`} className="ml-1 px-1 text-[#2F6FB0]">↗</a>}
                        {r.emetteur && r.emetteur !== r.depot_libelle ? <div className="text-[10px] font-normal text-[#8A8474]">{r.emetteur}</div> : null}</td>
                      <td className="whitespace-nowrap px-2 py-1" title={r.tournee_code ? [r.tournee_code, st?.label, r.rdv_date ? `RDV ${fmtDate(r.rdv_date)} ${fmtHeure(r.rdv_heure_debut)}` : ''].filter(Boolean).join(' · ') : 'Dans aucune tournée validée'}>
                        {st ? <><Badge bg={st.bg} fg={st.fg}>{st.court}</Badge><div className="text-[10px] text-[#8A8474]">{r.tournee_code}</div></> : <Badge bg="#FFF1D6" fg="#7A5410">À organiser</Badge>}
                      </td>
                      <td className="px-2 py-1"><Badge bg={r.statut_couleur || (r.a_organiser ? '#DCE7F5' : '#E7E4D8')} fg={r.statut_couleur ? '#fff' : '#1D4E89'}>{r.statut_libelle}</Badge></td>
                      <td className="whitespace-nowrap px-2 py-1">{fmtDate(r.created_at)}</td>
                      <td className="whitespace-nowrap px-2 py-1" title={r.date_planifiee_saisie ? `Saisie dans le compagnon — BLG : ${r.date_livraison_prevue_bl ? fmtDate(r.date_livraison_prevue_bl) : 'aucune date'}` : 'Date livraison prévue du BL dans BLG'}>
                        {r.date_planifiee ? <b>{r.date_planifiee_saisie ? '✎ ' : ''}{fmtDate(r.date_planifiee)}</b> : <span className="text-[#C1683C]">à planifier</span>}
                        {r.date_planifiee_saisie && r.date_livraison_prevue_bl && r.date_livraison_prevue_bl.slice(0, 10) !== r.date_planifiee ? <div className="text-[10px] text-[#8B3A1C]">BLG {fmtDate(r.date_livraison_prevue_bl)}</div> : null}
                      </td>
                      <td className="whitespace-nowrap px-2 py-1" title={`Ligne CDC : ${fmtDate(r.date_ligne_requise) || '—'} · CDC : ${fmtDate(r.date_cdc_requise) || '—'} · forcée : ${fmtDate(r.date_forcee) || '—'}`}>
                        {fmtDate(r.date_demandee)}
                        {r.date_cdc_requise && r.date_cdc_requise.slice(0, 10) !== r.date_demandee ? <div className="text-[10px] text-[#8A8474]">CDC {fmtDate(r.date_cdc_requise)}</div> : null}
                      </td>
                      <td className="whitespace-nowrap px-2 py-1">{fmtDate(r.date_enlevement)}<div className="text-[10px] text-[#8A8474]">{r.depot_libelle || 'dépôt inconnu'}</div></td>
                      <td className="px-2 py-1">{r.tag_manuel
                        ? <span title={`Tag saisi dans le compagnon${r.tags_blg?.length ? ` (BLG : ${r.tags_blg.join(', ')})` : ' (aucun tag BLG)'}`} className="inline-block rounded border border-dashed border-[#5A3F86] px-1.5 text-[10.5px] font-semibold text-[#5A3F86]">✎ {r.tag_manuel}</span>
                        : (r.tags || []).map((t) => <span key={t} className="mr-1"><Badge bg="#E9E0F4" fg="#5A3F86" title={t === r.tag_commentaire ? 'Lu dans le commentaire interne du BL' : 'Tag BLG'}>{t}</Badge></span>)}</td>
                      <td className="px-2 py-1">{r.transporteur_blg || <span className="text-[#C1683C]" title="Champ « Transporteur » vide sur le BL dans BLG">à renseigner</span>}</td>
                      <td className="px-2 py-1"><div className="font-semibold">{r.numero_client}</div><div className="max-w-[180px] truncate" title={r.client_nom || ''}>{r.client_nom}</div></td>
                      <td className="px-2 py-1">{r.agence}</td>
                      <td className="max-w-[260px] px-2 py-1">
                        <div className="truncate" title={r.adresse || ''}>{r.livraison_nom && r.livraison_nom !== r.client_nom ? <b>{r.livraison_nom} · </b> : null}{r.adresse_rue || r.adresse}</div>
                        <div className="text-[#6B6656]">{r.code_postal} {r.ville} {r.adresse_differente && <Badge bg="#F6DCD0" fg="#8B3A1C" title="Adresse de livraison différente de l’adresse principale du client">≠ adresse client</Badge>}</div>
                      </td>
                      <td className="max-w-[160px] px-2 py-1 text-[#5E5A44]">{lu.dimensionnement}</td>
                      <td className="max-w-[260px] px-2 py-1">
                        {lu.consigne}
                        {r.contrainte && <div className="min-w-[230px] text-[#8B3A1C]" title="Contrainte de livraison du client (onglet « Contraintes de livraison »)">⚑ {r.contrainte}</div>}
                      </td>
                      <td className={`whitespace-nowrap px-2 py-1 text-right ${ch.source === 'declare' ? 'font-semibold' : 'text-[#8A8474]'}`} title={ch.source === 'declare' ? 'Lu dans le commentaire interne' : 'Aucune palette dans le commentaire interne : estimation volume / poids'}>{ch.source === 'declare' ? '' : '≈ '}{fmtNb(ch.palettes, ch.palettes % 1 ? 2 : 0)}</td>
                      <td className={`whitespace-nowrap px-2 py-1 text-right ${ch.source === 'declare' ? 'font-semibold' : 'text-[#8A8474]'}`} title={ch.source === 'declare' ? 'Surface des palettes du commentaire / largeur utile du porteur' : 'Estimation volume / poids'}>{ch.source === 'declare' ? '' : '≈ '}{fmtNb(ch.metrage, 2)} m</td>
                      <td className="px-2 py-1 text-right">{r.nb_lignes}</td>
                      <td className="max-w-[120px] px-2 py-1">{r.cdc_refs}</td>
                      <td className="px-2 py-1"><div>{r.contact_nom}</div><div className="whitespace-nowrap text-[#6B6656]">{r.contact_tel}</div></td>
                      <td className="whitespace-nowrap px-2 py-1 text-right">{fmtNb(r.poids_kg)} kg</td>
                      <td className="whitespace-nowrap px-2 py-1 text-right" title={r.refs_dim_corrigees ? `Cotes BLG corrigées (saisies en dm/cm) : ${r.refs_dim_corrigees}` : ''}>{fmtNb(r.volume_m3, 2)} m³{r.refs_dim_corrigees ? ' ⚠' : ''}</td>
                    </tr>
                  )
                })}
                {!filtres.length && (
                  <tr><td colSpan={22} className="px-3 py-8 text-center text-[#8A8474]">{chargementEnCours ? 'Chargement des BL BLG…' : 'Aucun BL pour ces filtres. Par défaut, seuls les BL « À préparer » non organisés sont affichés ; cochez « inclure les statuts déjà livrés » pour voir les autres.'}</td></tr>
                )}
              </tbody>
            </table>
            {filtres.length > nbAffiches && <button className="m-2 text-[12px] text-[#2F6FB0] underline" onClick={() => setNbAffiches((n) => n + 300)}>Afficher 300 de plus ({filtres.length - nbAffiches} restants)</button>}
          </div>
        </section>
      )}

      {/* ================================================== Propositions */}
      {onglet === 'propositions' && (
        <section className="space-y-3">
          {!groupes.length && <div className="rounded-lg bg-white p-6 text-center text-[#8A8474] shadow-sm">Aucune proposition : sélectionnez des BL dans l’onglet « BL à organiser » puis « Proposer des tournées ».</div>}
          {groupes.length > 0 && (
            <div className="rounded-lg bg-white p-3 shadow-sm">
              <div className="mb-2 text-[12px] text-[#6B6656]">
                Limites : {fmtNb(params.km_max)} km · {fmtDuree(params.duree_route_max_min)} de route · porteur hayon {fmtNb(params.plancher_longueur_m, 1)} m × {fmtNb(params.plancher_largeur_m, 2)} m, {fmtNb(params.charge_utile_kg)} kg, {fmtNb(params.volume_utile_m3)} m³ · {fmtNb(params.nb_porteurs_max)} porteur(s) max par groupe et date.
                Trait plein = itinéraire routier (Google ou OSRM), pointillé = estimation. Points orange = affrètement.
              </div>
              <Carte depot={depotsGeo.get(DEPOT_FMS)?.pt || null} couches={couchesCarte} />
            </div>
          )}
          {groupes.map((g) => (
            <div key={g.cle} className="rounded-lg bg-white p-3 shadow-sm">
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <h2 className="text-[16px] font-bold">{g.groupe}</h2>
                <Badge bg="#0B1220" fg="#F5F3EC">Livraison {fmtDate(g.date_livraison)}</Badge>
                <Badge bg={g.depart.relais ? '#E3EEF9' : '#EDEAE1'} fg={g.depart.relais ? '#1F4E7A' : '#3E3B2E'} title={g.depart.adresse}>
                  Départ {g.depart.libelle}{g.depart.relais ? ` · approche FMS → relais en semi ${fmtNb(g.depart.km_approche)} km ≈ ${fmtNb(g.depart.cout_approche_m, 2)} €/m de plancher` : ''}
                </Badge>
                <span className="text-[12px] text-[#6B6656]">{g.tournees.length} tournée(s) · {g.affretements.length} affrètement(s){g.non_geocodes.length ? ` · ${g.non_geocodes.length} adresse(s) non géocodée(s)` : ''}</span>
              </div>

              {g.tournees.map((t, ti) => {
                const cleUi = t.cle
                return (
                  <div key={t.cle} className="mb-3 rounded-md border border-[#E3DFD3] p-2" style={{ borderLeft: `5px solid ${COULEURS[ti % COULEURS.length]}` }}>
                    <div className="flex flex-wrap items-center gap-3">
                      <b>Tournée {ti + 1}</b>
                      <Badge bg={t.calcul_source !== 'estimation' ? '#DDEFD3' : '#FFF1D6'} fg={t.calcul_source !== 'estimation' ? '#3D6B21' : '#7A5410'}>{t.calcul_source === 'google' ? 'Google Maps' : t.calcul_source === 'osrm' ? 'Itinéraire OSRM' : 'Estimation'}</Badge>
                      <span className="text-[12px]">{livraisons(t.arrets).length} BL{t.arrets.length > livraisons(t.arrets).length ? ` · ${t.arrets.length - livraisons(t.arrets).length} enlèvement(s) en agence` : ''} · coût {g.depart.relais ? `porteur + semi ≈ ${fmtNb(t.cout_estime)} € (dont semi ${fmtNb(t.cout_approche || 0)} €)` : `porteur ≈ ${fmtNb(t.cout_estime)} €`}</span>
                      <div className="ml-auto flex gap-2">
                        <button onClick={() => void calculGoogle(g.cle, t.cle)} className="rounded border border-[#2F6FB0] px-2 py-1 text-[11.5px] text-[#2F6FB0]">🗺 Calculer l’itinéraire routier</button>
                        {t.alertes.length > 0 && <button onClick={() => void resoudreGoogle(g.cle, t.cle)} className="rounded border border-[#C1683C] px-2 py-1 text-[11.5px] text-[#C1683C]">Sortir le client le plus pénalisant</button>}
                      </div>
                    </div>
                    <div className="mt-2 flex flex-wrap gap-4">
                      <Jauge label="Métrage" valeur={t.metrage} max={params.plancher_longueur_m} unite="m" dec={2} />
                      <Jauge label="Poids" valeur={t.poids_kg} max={params.charge_utile_kg} unite="kg" />
                      <Jauge label="Volume" valeur={t.volume_m3} max={params.volume_utile_m3} unite="m³" dec={1} />
                      <Jauge label="Distance" valeur={t.km} max={params.km_max} unite="km" />
                      <Jauge label="Route (min)" valeur={t.duree_route_min} max={params.duree_route_max_min} unite="min" />
                    </div>
                    <div className="mt-1 text-[11px] text-[#6B6656]">Route {fmtDuree(t.duree_route_min)} + arrêts {fmtDuree(t.arrets.length * params.temps_arret_min)} = journée ≈ {fmtDuree(t.duree_route_min + t.arrets.length * params.temps_arret_min)}</div>
                    {t.alertes.length > 0 && <div className="mt-1 text-[11.5px] font-semibold text-[#C1683C]">⚠ {t.alertes.join(' · ')}</div>}
                    <table className="mt-2 w-full text-[11.5px]">
                      <thead><tr className="bg-[#F7F5EF] text-left text-[10.5px] text-[#6B6656]"><th className="px-1">#</th><th>BL / CDC</th><th>Client</th><th>Adresse</th><th className="text-right">Km</th><th className="text-right">Chargement</th><th className="pl-3">Consigne</th><th>Contact</th><th></th></tr></thead>
                      <tbody>
                        {t.arrets.map((a, i) => a.type ? (
                          <tr key={a.movement_id} className="border-t border-[#F0EDE4] bg-[#EAF1FA] align-top">
                            <td className="px-1 font-bold">{i + 1}</td>
                            <td><Badge bg="#1D4E89" fg="#fff">Enlèvement</Badge></td>
                            <td className="font-semibold">{a.bl.livraison_nom}</td>
                            <td className="max-w-[240px]">{a.bl.code_postal} {a.bl.ville}<div className="truncate text-[10px] text-[#6B6656]" title={a.bl.adresse || ''}>{a.bl.adresse}</div></td>
                            <td className="text-right">{fmtNb(a.km_depuis_prec)}<div className="text-[10px] text-[#6B6656]">{fmtDuree(a.min_depuis_prec)}</div></td>
                            <td colSpan={3} className="pl-3">{a.consigne}</td>
                            <td className="whitespace-nowrap text-right">
                              <button title="Monter" onClick={() => deplacer(g.cle, t.cle, i, -1)} className="px-1">▲</button>
                              <button title="Descendre" onClick={() => deplacer(g.cle, t.cle, i, 1)} className="px-1">▼</button>
                            </td>
                          </tr>
                        ) : (
                          <tr key={a.movement_id} className="border-t border-[#F0EDE4] align-top">
                            <td className="px-1 font-bold">{i + 1}</td>
                            <td className="whitespace-nowrap"><button onClick={() => setDetailId(a.movement_id)} title="Voir le détail du BL" className="text-[#2F6FB0] hover:underline">{a.bl.bl_reference}</button><div className="text-[10px] text-[#8A8474]">{a.bl.cdc_refs}</div>{a.enlevement && <div className="text-[10px] text-[#1D4E89]">chargé à {a.enlevement.libelle}</div>}</td>
                            <td>{a.bl.livraison_nom || a.bl.client_nom}<div className="text-[10px] text-[#8A8474]">{a.bl.numero_client} · {a.bl.agence}</div></td>
                            <td className="max-w-[240px]">{a.bl.code_postal} {a.bl.ville}{a.bl.adresse_differente ? ' ≠' : ''}<div className="truncate text-[10px] text-[#8A8474]" title={a.bl.adresse || ''}>{a.bl.adresse_rue}</div></td>
                            <td className="text-right">{fmtNb(a.km_depuis_prec)}<div className="text-[10px] text-[#8A8474]">{fmtDuree(a.min_depuis_prec)}</div></td>
                            <td className="whitespace-nowrap text-right">{fmtNb(a.metrage, 2)} m · {fmtNb(a.palettes, 2)} pal.<div className="text-[10px] text-[#8A8474]">{fmtNb(a.poids_kg)} kg · {fmtNb(a.volume_m3, 2)} m³</div></td>
                            <td className="max-w-[200px] pl-3 text-[#5E5A44]">{a.consigne}<div className="text-[10px]">{a.dimensionnement}</div></td>
                            <td className="whitespace-nowrap">{a.bl.contact_nom}<div className="text-[10px] text-[#8A8474]">{a.bl.contact_tel}</div></td>
                            <td className="whitespace-nowrap text-right">
                              <button title="Monter" onClick={() => deplacer(g.cle, t.cle, i, -1)} className="px-1">▲</button>
                              <button title="Descendre" onClick={() => deplacer(g.cle, t.cle, i, 1)} className="px-1">▼</button>
                              <button title="Sortir en affrètement" onClick={() => versAffretement(g.cle, t.cle, i)} className="ml-1 rounded border border-[#C1683C] px-1 text-[10.5px] text-[#C1683C]">→ affrètement</button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-[#EDEAE1] pt-2">
                      <select value={choixTransporteur[cleUi] || ''} onChange={(e) => setChoixTransporteur((c) => ({ ...c, [cleUi]: e.target.value }))} className="rounded border border-[#D6D1C3] px-2 py-1 text-[12px]">
                        <option value="">Transporteur à affecter…</option>
                        {transporteurs.filter((x) => x.actif).map((x) => <option key={x.id} value={x.id}>{x.nom}</option>)}
                      </select>
                      <input value={commentaires[cleUi] || ''} onChange={(e) => setCommentaires((c) => ({ ...c, [cleUi]: e.target.value }))} placeholder="Commentaire pour le transporteur" className="min-w-[260px] flex-1 rounded border border-[#D6D1C3] px-2 py-1 text-[12px]" />
                      <button onClick={() => void valider(g, t, 'tournee')} className="rounded bg-[#3D8B5F] px-3 py-1.5 text-[12px] font-semibold text-white">✓ Valider la tournée (code + PDF + Excel)</button>
                    </div>
                  </div>
                )
              })}

              {g.affretements.length > 0 && (
                <div className="rounded-md border border-[#E8B9A3] bg-[#FDF6F2] p-2">
                  <div className="mb-1 font-bold text-[#8B3A1C]">Proposés en affrètement direct (hors tournée) — {fmtNb(g.affretements.reduce((s, a) => s + (a.prix_affretement || 0), 0))} € estimés</div>
                  <table className="w-full text-[11.5px]">
                    <tbody>
                      {g.affretements.map((a, i) => (
                        <tr key={a.movement_id} className="border-t border-[#F3DDD2] align-top">
                          <td className="whitespace-nowrap py-1"><button onClick={() => setDetailId(a.movement_id)} title="Voir le détail du BL" className="text-[#2F6FB0] hover:underline">{a.bl.bl_reference}</button></td>
                          <td>{a.bl.livraison_nom || a.bl.client_nom}<div className="text-[10px] text-[#8A8474]">{a.bl.code_postal} {a.bl.ville}</div></td>
                          <td className="whitespace-nowrap">{fmtNb(a.metrage, 2)} m · {fmtNb(a.poids_kg)} kg<div className="text-[10px] text-[#8A8474]">depuis {a.origine_libelle}</div></td>
                          <td className="whitespace-nowrap font-semibold">{fmtNb(a.prix_affretement ?? prixAffretement(a, params))} €</td>
                          <td className="max-w-[420px] text-[11px] text-[#6B6656]">{a.raison_affretement}{a.gain_affretement !== undefined ? ` — gain ${fmtNb(a.gain_affretement)} €` : ''}</td>
                          <td className="whitespace-nowrap text-right">
                            {g.tournees.map((t, ti) => <button key={t.cle} onClick={() => versTournee(g.cle, i, t.cle)} className="ml-1 rounded border border-[#3D8B5F] px-1 text-[10.5px] text-[#3D8B5F]">→ tournée {ti + 1}</button>)}
                            <button onClick={() => versTournee(g.cle, i, 'nouvelle')} className="ml-1 rounded border border-[#2F6FB0] px-1 text-[10.5px] text-[#2F6FB0]">→ nouvelle tournée</button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <select value={choixTransporteur[`${g.cle}#AF`] || ''} onChange={(e) => setChoixTransporteur((c) => ({ ...c, [`${g.cle}#AF`]: e.target.value }))} className="rounded border border-[#D6D1C3] px-2 py-1 text-[12px]">
                      <option value="">Affréteur à affecter…</option>
                      {transporteurs.filter((x) => x.actif).map((x) => <option key={x.id} value={x.id}>{x.nom}</option>)}
                    </select>
                    <input value={commentaires[`${g.cle}#AF`] || ''} onChange={(e) => setCommentaires((c) => ({ ...c, [`${g.cle}#AF`]: e.target.value }))} placeholder="Commentaire pour l’affréteur" className="min-w-[260px] flex-1 rounded border border-[#D6D1C3] px-2 py-1 text-[12px]" />
                    <button onClick={() => void valider(g, null, 'affretement')} className="rounded bg-[#C1683C] px-3 py-1.5 text-[12px] font-semibold text-white">✓ Valider l’affrètement</button>
                  </div>
                </div>
              )}

              {g.non_geocodes.length > 0 && (
                <div className="mt-2 rounded bg-[#FFF6E5] px-3 py-1.5 text-[11.5px] text-[#7A5410]">
                  Adresses non trouvées par Google (à corriger dans BLG) : {g.non_geocodes.map((a) => `${a.bl.bl_reference} (${a.bl.adresse || 'sans adresse'})`).join(' · ')}
                </div>
              )}
            </div>
          ))}
        </section>
      )}

      {/* =============================================== Tournées validées */}
      {onglet === 'validees' && (
        <section className="rounded-lg bg-white p-3 shadow-sm">
          <div className="mb-3 flex flex-wrap items-end gap-2">
            <label className="text-[11px] text-[#6B6656]">Livraison depuis le<br /><input type="date" value={valDu} onChange={(e) => setValDu(e.target.value)} className="rounded border border-[#D6D1C3] px-2 py-1 text-[12px]" /></label>
            <select value={valStatut} onChange={(e) => setValStatut(e.target.value)} className="rounded border border-[#D6D1C3] px-2 py-1 text-[12px]">
              <option value="actives">En cours (validées → RDV complets)</option>
              {Object.entries(STATUTS_TOURNEE).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
              <option value="toutes">Toutes</option>
            </select>
            <button onClick={() => void chargerValidees()} className="rounded bg-[#0B1220] px-3 py-1.5 text-[12px] font-semibold text-white">↻ Actualiser</button>
            <span className="ml-auto text-[11.5px] text-[#6B6656]">Portail transporteur : <code className="rounded bg-[#F4F3F0] px-1">{typeof window !== 'undefined' ? `${window.location.origin}/transporteur` : '/transporteur'}</code></span>
          </div>
          {!validees.length && <div className="p-6 text-center text-[#8A8474]">Aucune tournée.</div>}
          {validees.map((t) => {
            const st = STATUTS_TOURNEE[t.statut] || STATUTS_TOURNEE.validee
            const livs = t.transport_tournee_arrets.filter((a) => a.type_arret !== 'enlevement')
            const nbRdv = livs.filter((a) => a.rdv_date).length
            const ouv = ouverte === t.id
            return (
              <div key={t.id} className="mb-2 rounded-md border border-[#E3DFD3]">
                <div className="flex flex-wrap items-center gap-3 px-3 py-2">
                  <button onClick={() => setOuverte(ouv ? null : t.id)} className="text-[15px] font-bold">{ouv ? '▾' : '▸'} {t.code}</button>
                  <Badge bg={st.bg} fg={st.fg}>{st.label}</Badge>
                  <span>{fmtDate(t.date_livraison)} · {t.tag}</span>
                  <span className="text-[12px] text-[#6B6656]">{t.nb_arrets} BL · {fmtNb(t.km)} km · {fmtDuree(t.duree_route_min)} · {fmtNb(t.metrage, 2)} m · {fmtNb(t.poids_kg)} kg · RDV {nbRdv}/{livs.length}</span>
                  <select value={t.transporteur_id || ''} onChange={(e) => void majTourneeDb(t.id, { transporteur_id: e.target.value })} className="rounded border border-[#D6D1C3] px-2 py-0.5 text-[12px]">
                    <option value="">Transporteur à affecter…</option>
                    {transporteurs.map((x) => <option key={x.id} value={x.id}>{x.nom}</option>)}
                  </select>
                  <div className="ml-auto flex flex-wrap gap-1">
                    <button onClick={() => void telechargerPdf(versExport(t))} className="rounded border border-[#D6D1C3] px-2 py-0.5 text-[11.5px]">PDF</button>
                    <button onClick={() => void exporterExcel(versExport(t))} className="rounded border border-[#D6D1C3] px-2 py-0.5 text-[11.5px]">Excel</button>
                    {t.statut === 'validee' && <button onClick={() => void majTourneeDb(t.id, { statut: 'envoyee' })} className="rounded border border-[#2F6FB0] px-2 py-0.5 text-[11.5px] text-[#2F6FB0]">Marquer envoyée</button>}
                    {t.statut === 'rdv_complets' && <button onClick={() => void majTourneeDb(t.id, { statut: 'realisee' })} className="rounded border border-[#3D8B5F] px-2 py-0.5 text-[11.5px] text-[#3D8B5F]">Réalisée</button>}
                    {t.statut !== 'annulee' && t.statut !== 'realisee' && <button onClick={() => void majTourneeDb(t.id, { statut: 'annulee', motif: 'Annulée depuis l’écran' })} className="rounded border border-[#C1683C] px-2 py-0.5 text-[11.5px] text-[#C1683C]">Annuler (libère les BL)</button>}
                  </div>
                </div>
                {t.commentaire_transporteur && <div className="px-3 pb-1 text-[11.5px] text-[#5A3F86]">Transporteur : {t.commentaire_transporteur}</div>}
                {ouv && (
                  <table className="w-full border-t border-[#EDEAE1] text-[11.5px]">
                    <thead><tr className="bg-[#F7F5EF] text-left text-[10.5px] text-[#6B6656]"><th className="px-2">#</th><th>BL</th><th>Client</th><th>Adresse</th><th>Chargement</th><th>Consigne</th><th>Contact</th><th>Date demandée</th><th>RDV date</th><th>Début</th><th>Fin</th><th>Commentaire RDV</th></tr></thead>
                    <tbody>
                      {t.transport_tournee_arrets.map((a) => (
                        <tr key={a.id} className="border-t border-[#F0EDE4] align-top">
                          <td className="px-2 font-bold">{a.ordre}</td>
                          <td className="whitespace-nowrap">{a.type_arret === 'enlevement' ? <Badge bg="#1D4E89" fg="#fff">Enlèvement</Badge> : a.bl_reference}<div className="text-[10px] text-[#8A8474]">{a.cdc_references}</div>{a.enlevement_libelle && <div className="text-[10px] text-[#1D4E89]">chargé à {a.enlevement_libelle}</div>}</td>
                          <td>{a.client_nom}<div className="text-[10px] text-[#8A8474]">{a.numero_client}</div></td>
                          <td className="max-w-[220px]">{a.adresse}</td>
                          <td className="whitespace-nowrap">{a.type_arret !== 'enlevement' && <>{fmtNb(a.palettes, 2)} pal. · {fmtNb(a.metrage, 2)} m<div className="text-[10px] text-[#8A8474]">{fmtNb(a.poids_kg)} kg</div></>}</td>
                          <td className="max-w-[200px]">{a.consigne_livraison}</td>
                          <td className="whitespace-nowrap">{a.contact_nom}<div className="text-[10px]">{a.contact_tel}</div></td>
                          <td>{fmtDate(a.date_demandee)}</td>
                          <td><input type="date" defaultValue={a.rdv_date || ''} onBlur={(e) => { if (e.target.value !== (a.rdv_date || '')) saisirRdv(a, 'rdv_date', e.target.value) }} className="rounded border border-[#D6D1C3] px-1 text-[11.5px]" /></td>
                          <td><input type="time" defaultValue={fmtHeure(a.rdv_heure_debut)} onBlur={(e) => { if (e.target.value !== fmtHeure(a.rdv_heure_debut)) saisirRdv(a, 'rdv_heure_debut', e.target.value) }} className="rounded border border-[#D6D1C3] px-1 text-[11.5px]" /></td>
                          <td><input type="time" defaultValue={fmtHeure(a.rdv_heure_fin)} onBlur={(e) => { if (e.target.value !== fmtHeure(a.rdv_heure_fin)) saisirRdv(a, 'rdv_heure_fin', e.target.value) }} className="rounded border border-[#D6D1C3] px-1 text-[11.5px]" /></td>
                          <td><input defaultValue={a.rdv_commentaire || ''} onBlur={(e) => { if (e.target.value !== (a.rdv_commentaire || '')) saisirRdv(a, 'rdv_commentaire', e.target.value) }} className="w-40 rounded border border-[#D6D1C3] px-1 text-[11.5px]" />{a.rdv_saisi_par && <div className="text-[9.5px] text-[#8A8474]">par {a.rdv_saisi_par}</div>}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            )
          })}
        </section>
      )}

      {/* ======================================================== Contraintes */}
      {onglet === 'contraintes' && <OngletContraintes lignes={contraintes} recharger={chargerContraintes} setErreur={setErreur} setMessage={setMessage} />}

      {/* ======================================================== Réglages */}
      {onglet === 'reglages' && (
        <section className="grid gap-3 lg:grid-cols-2">
          <div className="rounded-lg bg-white p-3 shadow-sm">
            <h2 className="mb-2 text-[15px] font-bold">Paramètres des tournées</h2>
            <table className="w-full text-[12px]">
              <tbody>
                {paramRows.map((p) => (
                  <tr key={p.cle} className="border-t border-[#F0EDE4]">
                    <td className="py-1 pr-2">{p.libelle}</td>
                    <td className="w-28"><input type="number" step="any" defaultValue={p.valeur} onBlur={(e) => { const v = Number(e.target.value); if (Number.isFinite(v) && v !== Number(p.valeur)) void enregistrerParam(p.cle, v) }} className="w-24 rounded border border-[#D6D1C3] px-1 py-0.5 text-right" /></td>
                    <td className="w-12 text-[#8A8474]">{p.unite}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-2 text-[11px] text-[#8A8474]">Le métrage d’un BL vient des palettes écrites dans le commentaire interne (« 2 palettes de 120x80 ») ; à défaut il est estimé au volume ou au poids. Les nouveaux paramètres s’appliquent à la prochaine proposition.</p>

            <h2 className="mb-2 mt-4 text-[15px] font-bold">Départ des tournées par tag</h2>
            <p className="mb-1 text-[11px] text-[#8A8474]">
              Direct : les tournées partent du dépôt des BL (FMS). Relais : la marchandise est approchée depuis FMS en semi complet et les tournées partent de l’adresse indiquée.
              Pour un relais, un client est proposé en affrètement direct depuis FMS dès que c’est moins cher que de l’intégrer (détour + sa place dans le semi, au mètre de plancher).
            </p>
            <table className="w-full text-[12px]">
              <thead><tr className="text-left text-[10.5px] text-[#6B6656]"><th>Tag</th><th>Libellé</th><th>Adresse de départ</th><th>Relais</th><th>Actif</th><th></th></tr></thead>
              <tbody>
                {[...departs, { tag: '', libelle: '', adresse: '', relais: true, actif: true, ordre: (departs.length + 1) * 10 }].map((d) => (
                  <DepartLigne key={d.tag ? `${d.tag}|${d.libelle}|${d.adresse}|${d.relais}|${d.actif}` : `__nouveau${departs.length}`} d={d} onSave={(x) => void enregistrerDepart(x, d.tag || undefined)} onDelete={d.tag ? () => void supprimerDepart(d.tag) : undefined} />
                ))}
              </tbody>
            </table>

            <h2 className="mb-2 mt-4 text-[15px] font-bold">Statuts BLG des BL</h2>
            <p className="mb-1 text-[11px] text-[#8A8474]">BLG ne fournit pas les libellés des statuts : nommez-les et indiquez s’ils sont « à organiser » (les autres n’apparaissent qu’avec « inclure les statuts déjà livrés »).</p>
            <table className="w-full text-[12px]">
              <thead><tr className="text-left text-[10.5px] text-[#6B6656]"><th>Statut BLG</th><th>Libellé</th><th>À organiser</th></tr></thead>
              <tbody>
                {[...statuts, ...statutsInconnus.map(([s]) => ({ status_fk: s, libelle: '', a_organiser: true, couleur: null }))].map((s) => (
                  <tr key={s.status_fk} className="border-t border-[#F0EDE4]">
                    <td className="py-1">{s.status_fk}</td>
                    <td><input defaultValue={s.libelle} placeholder="ex. À préparer" onBlur={(e) => { if (e.target.value && e.target.value !== s.libelle) void enregistrerStatut({ ...s, libelle: e.target.value }) }} className="rounded border border-[#D6D1C3] px-1 py-0.5" /></td>
                    <td><input type="checkbox" checked={s.a_organiser} onChange={(e) => void enregistrerStatut({ ...s, libelle: s.libelle || `Statut ${s.status_fk}`, a_organiser: e.target.checked })} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
            <AjoutStatut onAjout={(s) => void enregistrerStatut(s)} />
          </div>

          <div className="rounded-lg bg-white p-3 shadow-sm">
            <h2 className="mb-2 text-[15px] font-bold">Transporteurs & accès au portail</h2>
            <p className="mb-2 text-[11px] text-[#8A8474]">Chaque transporteur reçoit un code d’accès au portail <b>/transporteur</b> : il y voit toutes ses tournées à valider et saisit les dates et heures de RDV négociées avec chaque client. Le code n’est affiché qu’une fois ; en générer un nouveau désactive l’ancien.</p>
            {codeGenere && (
              <div className="mb-2 rounded border border-[#CFD9C3] bg-[#EEF4E8] p-2 text-[12px]">
                Code d’accès de <b>{codeGenere.nom}</b> : <code className="rounded bg-white px-2 py-0.5 text-[14px] font-bold tracking-wider">{codeGenere.code}</code>
                <div className="mt-1">Lien direct : <code className="break-all">{typeof window !== 'undefined' ? `${window.location.origin}/transporteur?code=${codeGenere.code}` : ''}</code></div>
                <button className="mt-1 underline" onClick={() => setCodeGenere(null)}>Masquer</button>
              </div>
            )}
            <table className="w-full text-[12px]">
              <thead><tr className="text-left text-[10.5px] text-[#6B6656]"><th>Code</th><th>Nom</th><th>Contact</th><th>E-mail</th><th>Téléphone</th><th>Actif</th><th>Accès</th></tr></thead>
              <tbody>
                {transporteurs.map((t) => (
                  <tr key={t.id} className="border-t border-[#F0EDE4]">
                    <td className="py-1 font-semibold">{t.code}</td>
                    <td><input defaultValue={t.nom} onBlur={(e) => { if (e.target.value && e.target.value !== t.nom) void enregistrerTransporteur({ id: t.id, nom: e.target.value }) }} className="w-36 rounded border border-[#D6D1C3] px-1 py-0.5" /></td>
                    <td><input defaultValue={t.contact || ''} onBlur={(e) => { if (e.target.value !== (t.contact || '')) void enregistrerTransporteur({ id: t.id, contact: e.target.value }) }} className="w-28 rounded border border-[#D6D1C3] px-1 py-0.5" /></td>
                    <td><input defaultValue={t.email || ''} onBlur={(e) => { if (e.target.value !== (t.email || '')) void enregistrerTransporteur({ id: t.id, email: e.target.value }) }} className="w-36 rounded border border-[#D6D1C3] px-1 py-0.5" /></td>
                    <td><input defaultValue={t.telephone || ''} onBlur={(e) => { if (e.target.value !== (t.telephone || '')) void enregistrerTransporteur({ id: t.id, telephone: e.target.value }) }} className="w-28 rounded border border-[#D6D1C3] px-1 py-0.5" /></td>
                    <td><input type="checkbox" checked={t.actif} onChange={(e) => void enregistrerTransporteur({ id: t.id, actif: e.target.checked })} /></td>
                    <td><button onClick={() => void genererCode(t)} className="rounded border border-[#7A5EA8] px-2 py-0.5 text-[11px] text-[#7A5EA8]">{t.code_acces_genere_le ? 'Nouveau code' : 'Générer le code'}</button>{t.code_acces_genere_le && <div className="text-[9.5px] text-[#8A8474]">créé le {fmtDate(t.code_acces_genere_le)}</div>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <AjoutTransporteur onAjout={(t) => void enregistrerTransporteur(t)} />
          </div>
        </section>
      )}
    </main>
  )
}

function AjoutStatut({ onAjout }: { onAjout: (s: StatutRow) => void }) {
  const [code, setCode] = useState('')
  const [libelle, setLibelle] = useState('')
  return (
    <div className="mt-2 flex gap-1 text-[12px]">
      <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="n° statut" className="w-20 rounded border border-[#D6D1C3] px-1 py-0.5" />
      <input value={libelle} onChange={(e) => setLibelle(e.target.value)} placeholder="Libellé" className="rounded border border-[#D6D1C3] px-1 py-0.5" />
      <button onClick={() => { if (Number(code) && libelle) { onAjout({ status_fk: Number(code), libelle, a_organiser: true, couleur: null }); setCode(''); setLibelle('') } }} className="rounded border border-[#D6D1C3] px-2">+ Ajouter</button>
    </div>
  )
}

function AjoutTransporteur({ onAjout }: { onAjout: (t: Partial<Transporteur>) => void }) {
  const [code, setCode] = useState('')
  const [nom, setNom] = useState('')
  return (
    <div className="mt-2 flex gap-1 text-[12px]">
      <input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="Code (ex. TRANSLOG)" className="w-36 rounded border border-[#D6D1C3] px-1 py-0.5" />
      <input value={nom} onChange={(e) => setNom(e.target.value)} placeholder="Nom du transporteur" className="flex-1 rounded border border-[#D6D1C3] px-1 py-0.5" />
      <button onClick={() => { if (code && nom) { onAjout({ code, nom, actif: true }); setCode(''); setNom('') } }} className="rounded border border-[#D6D1C3] px-2">+ Ajouter</button>
    </div>
  )
}

export default function OrganisationTransportPage() {
  return (
    <Suspense fallback={<main className="min-h-screen bg-[#F4F3F0] p-6 text-[13px] text-[#8A8474]">Chargement…</main>}>
      <OrganisationTransport />
    </Suspense>
  )
}
