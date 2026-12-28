// ============================================================================
// lib/demarrageBlg.ts — Démarrage BLG du 04/01/2027 (04/12/2026)
// ----------------------------------------------------------------------------
// Ticket démarrage : version allégée du ticketing hotline, pour remonter les
// blocages et demandes des utilisateurs pendant le démarrage de BLG.
// Tables demarrage_* et RPC demarrage_stats / demarrage_est_support
// (supabase/migrations/20261204c_demarrage_blg_tickets.sql, appliquée en prod).
// Écran : app/demarrage-blg/page.tsx (bloc Projet BLG).
// ============================================================================

import { supabase } from '@/lib/supabaseClient'

export type Statut = 'OUVERT' | 'PRIS_EN_CHARGE' | 'RESOLU'
export type TypeProbleme = 'NE_SAIS_PAS_FAIRE' | 'AUTORISATION' | 'ANOMALIE' | 'DONNEE' | 'ERGONOMIE'
export type Organisation = 'PROJET' | 'BLG' | 'KEY_USER'

export type Process = {
  code: string
  libelle: string
  description: string | null
  ordre: number
  responsable_email: string | null
  actif: boolean
}

export type Intervenant = {
  id: string
  email: string | null
  nom: string
  telephone: string | null
  organisation: Organisation
  domaines: string[]
  agences: string[]
  presence: string | null
  actif: boolean
}

export type Ticket = {
  id: string
  numero: string
  created_at: string
  created_by: string
  auteur_nom: string | null
  agence: string
  process_code: string
  type_probleme: TypeProbleme
  bloquant: boolean
  description: string
  document_ref: string | null
  statut: Statut
  assigne_email: string | null
  pris_en_charge_le: string | null
  pris_en_charge_par: string | null
  resolu_le: string | null
  resolu_par: string | null
  resolution: string | null
  updated_at: string
}

export type Etape = {
  id: string
  ticket_id: string
  type: string
  libelle: string
  auteur: string
  at: string
}

export type Piece = {
  id: string
  ticket_id: string
  chemin: string
  nom: string
  type_mime: string | null
  taille: number | null
  ajoute_par: string
  ajoute_le: string
}

export type Stats = {
  ouverts_jour: number
  non_resolus: number
  bloquants: number
  non_pris: number
  resolus_jour: number
  delai_prise_h: number | null
  delai_resol_h: number | null
  par_jour: Array<{ jour: string; ouverts: number; resolus: number }>
  par_process: Array<{ process: string; total: number; non_resolus: number; bloquants: number }>
  par_type: Array<{ type: TypeProbleme; total: number; non_resolus: number }>
  par_agence: Array<{ agence: string; total: number; non_resolus: number; bloquants: number; ne_sais_pas_faire: number }>
}

export const TYPES_PROBLEME: Array<{ code: TypeProbleme; libelle: string; aide: string }> = [
  { code: 'NE_SAIS_PAS_FAIRE', libelle: 'Je ne sais pas faire', aide: 'Question d’usage, besoin d’explication' },
  { code: 'AUTORISATION', libelle: 'Autorisation', aide: 'Accès refusé, menu ou action manquante' },
  { code: 'ANOMALIE', libelle: 'Anomalie / bug', aide: 'Message d’erreur, comportement anormal' },
  { code: 'DONNEE', libelle: 'Donnée erronée', aide: 'Prix, stock, client, article faux ou absent' },
  { code: 'ERGONOMIE', libelle: 'Ergonomie', aide: 'Ça marche mais c’est trop long / pas pratique' },
]

export const STATUTS: Record<Statut, { libelle: string; fond: string; texte: string }> = {
  OUVERT: { libelle: 'Ouvert', fond: '#FCE9DF', texte: '#A04A22' },
  PRIS_EN_CHARGE: { libelle: 'Pris en charge', fond: '#E6E1F3', texte: '#54459F' },
  RESOLU: { libelle: 'Résolu', fond: '#E3EEDC', texte: '#3E6B2A' },
}

export const ORGANISATIONS: Record<Organisation, string> = {
  PROJET: 'Équipe projet',
  BLG: 'BLG (éditeur)',
  KEY_USER: 'Key user',
}

export const BUCKET = 'demarrage-pieces'
export const TAILLE_MAX = 25 * 1024 * 1024

export function libelleType(code: string) {
  return TYPES_PROBLEME.find((t) => t.code === code)?.libelle || code
}

export function messageErreur(e: unknown) {
  const texte = String((e as { message?: string })?.message || e || 'Erreur inconnue')
  if (/failed to fetch|load failed/i.test(texte)) {
    return 'L’envoi n’a pas pu partir de votre navigateur (connexion, VPN ou extension qui bloque la requête). Réessayez ; si cela persiste, rechargez la page (Ctrl+F5).'
  }
  if (/demarrage_/.test(texte) && /does not exist|schema cache/i.test(texte)) {
    return `${texte} — la migration 20261204c_demarrage_blg_tickets.sql n’est pas appliquée.`
  }
  return texte
}

export function fmtDateHeure(iso: string | null | undefined) {
  if (!iso) return ''
  return new Date(iso).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
}

/** Âge lisible : « 12 min », « 3 h 20 », « 2 j ». */
export function fmtAge(iso: string, maintenant = Date.now()) {
  const min = Math.max(0, Math.round((maintenant - new Date(iso).getTime()) / 60000))
  if (min < 60) return `${min} min`
  const h = Math.floor(min / 60)
  if (h < 24) return `${h} h ${String(min % 60).padStart(2, '0')}`
  return `${Math.floor(h / 24)} j`
}

export function fmtTaille(o: number | null | undefined) {
  if (!o) return ''
  if (o < 1024 * 1024) return `${Math.max(1, Math.round(o / 1024))} Ko`
  return `${(o / 1024 / 1024).toFixed(1).replace('.', ',')} Mo`
}

export function estImage(nom: string, mime?: string | null) {
  return (mime || '').startsWith('image/') || /\.(png|jpe?g|gif|webp|heic|bmp)$/i.test(nom)
}

// ----------------------------------------------------------------------------
// Lectures
// ----------------------------------------------------------------------------
export async function estSupport(): Promise<boolean> {
  const { data, error } = await supabase.rpc('demarrage_est_support')
  if (error) throw error
  return Boolean(data)
}

export async function chargerProcess(): Promise<Process[]> {
  const { data, error } = await supabase.from('demarrage_process').select('*').order('ordre')
  if (error) throw error
  return (data || []) as Process[]
}

export async function chargerIntervenants(): Promise<Intervenant[]> {
  const { data, error } = await supabase.from('demarrage_intervenants').select('*').order('nom')
  if (error) throw error
  return (data || []) as Intervenant[]
}

/**
 * Agences concernées par le démarrage BLG (liste fixée par Arnaud le 07/12/2026).
 * Les mêmes libellés sont utilisés côté SQL (demarrage_agence) pour rattacher
 * dépôts et établissements BLG.
 */
export const AGENCES_DEMARRAGE = [
  'Anglet',
  'Pau',
  'Dax',
  'Arcachon',
  'Marmande',
  'Mérignac',
  'Artigues',
  'Brive',
  'La Rochelle',
  'Angoulême',
  'Périgueux',
] as const

export async function chargerAgences(): Promise<string[]> {
  return [...AGENCES_DEMARRAGE]
}

export async function chargerTickets(): Promise<Ticket[]> {
  const { data, error } = await supabase.from('demarrage_tickets').select('*').order('created_at', { ascending: false }).limit(2000)
  if (error) throw error
  return (data || []) as Ticket[]
}

export async function chargerEtapes(ticketId: string): Promise<Etape[]> {
  const { data, error } = await supabase.from('demarrage_ticket_etapes').select('*').eq('ticket_id', ticketId).order('at')
  if (error) throw error
  return (data || []) as Etape[]
}

export async function chargerPieces(ticketId: string): Promise<Piece[]> {
  const { data, error } = await supabase.from('demarrage_ticket_pieces').select('*').eq('ticket_id', ticketId).order('ajoute_le')
  if (error) throw error
  return (data || []) as Piece[]
}

export async function chargerStats(jours = 30): Promise<Stats> {
  const { data, error } = await supabase.rpc('demarrage_stats', { p_jours: jours })
  if (error) throw error
  return data as Stats
}

export async function liensPieces(chemins: string[]): Promise<Record<string, string>> {
  if (!chemins.length) return {}
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrls(chemins, 3600)
  if (error) throw error
  const res: Record<string, string> = {}
  ;(data || []).forEach((d) => {
    if (d.path && d.signedUrl) res[d.path] = d.signedUrl
  })
  return res
}

// ----------------------------------------------------------------------------
// Écritures
// ----------------------------------------------------------------------------
export type NouveauTicket = {
  agence: string
  process_code: string
  type_probleme: TypeProbleme
  bloquant: boolean
  description: string
  document_ref: string
  auteur_nom: string | null
}

/** Rejoue une fois un appel coupé côté réseau (« Failed to fetch »). */
async function avecReprise<T>(f: () => Promise<{ data: T | null; error: { message?: string } | null }>) {
  let r = await f()
  if (r.error && /failed to fetch|network|load failed/i.test(String(r.error.message || ''))) {
    await new Promise((ok) => setTimeout(ok, 1200))
    r = await f()
  }
  return r
}

// (07/12/2026) Création par la RPC demarrage_creer_ticket : l'insert REST
// direct échouait dans le navigateur (« Failed to fetch ») sans atteindre
// Supabase, alors que les appels RPC passaient.
export async function creerTicket(t: NouveauTicket): Promise<Ticket> {
  const { data, error } = await avecReprise<Ticket>(async () =>
    supabase.rpc('demarrage_creer_ticket', {
      p_agence: t.agence,
      p_process_code: t.process_code,
      p_type_probleme: t.type_probleme,
      p_bloquant: t.bloquant,
      p_description: t.description.trim(),
      p_document_ref: t.document_ref.trim() || null,
      p_auteur_nom: t.auteur_nom,
    }),
  )
  if (error) throw error
  return data as Ticket
}

export async function majTicket(id: string, champs: Partial<Ticket>) {
  const { error } = await supabase.from('demarrage_tickets').update(champs).eq('id', id)
  if (error) throw error
}

export async function commenter(ticketId: string, texte: string) {
  const { error } = await supabase.from('demarrage_ticket_etapes').insert({ ticket_id: ticketId, type: 'COMMENTAIRE', libelle: texte.trim() })
  if (error) throw error
}

export async function ajouterPiece(ticketId: string, fichier: File): Promise<Piece> {
  if (fichier.size > TAILLE_MAX) throw new Error(`« ${fichier.name} » dépasse 25 Mo.`)
  const nomPropre = (fichier.name || 'fichier')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9._-]+/g, '_')
    .slice(-120)
  const chemin = `${ticketId}/${Date.now()}-${Math.random().toString(36).slice(2, 7)}-${nomPropre}`
  const { error: e1 } = await supabase.storage.from(BUCKET).upload(chemin, fichier, {
    contentType: fichier.type || 'application/octet-stream',
    upsert: false,
  })
  if (e1) throw e1
  const { data, error } = await supabase
    .from('demarrage_ticket_pieces')
    .insert({ ticket_id: ticketId, chemin, nom: fichier.name || 'fichier', type_mime: fichier.type || null, taille: fichier.size })
    .select('*')
    .single()
  if (error) {
    await supabase.storage.from(BUCKET).remove([chemin])
    throw error
  }
  await supabase.from('demarrage_ticket_etapes').insert({ ticket_id: ticketId, type: 'PIECE_JOINTE', libelle: `Pièce jointe : ${fichier.name}` })
  return data as Piece
}

export async function majProcess(code: string, responsable_email: string | null) {
  const { error } = await supabase.from('demarrage_process').update({ responsable_email }).eq('code', code)
  if (error) throw error
}

export async function enregistrerIntervenant(i: Partial<Intervenant> & { nom: string }) {
  const ligne = {
    nom: i.nom.trim(),
    email: i.email?.trim().toLowerCase() || null,
    telephone: i.telephone?.trim() || null,
    organisation: i.organisation || 'PROJET',
    domaines: i.domaines || [],
    agences: i.agences || [],
    presence: i.presence?.trim() || null,
    actif: i.actif ?? true,
  }
  const req = i.id
    ? supabase.from('demarrage_intervenants').update(ligne).eq('id', i.id)
    : supabase.from('demarrage_intervenants').insert(ligne)
  const { error } = await req
  if (error) throw error
}

export async function supprimerIntervenant(id: string) {
  const { error } = await supabase.from('demarrage_intervenants').delete().eq('id', id)
  if (error) throw error
}

// ----------------------------------------------------------------------------
// Monitoring quotidien (04/12/2026) — RPC demarrage_monitoring, table
// demarrage_meteo (migration 20261204d_demarrage_blg_monitoring.sql).
// Écran : app/demarrage-blg/monitoring/page.tsx.
// ----------------------------------------------------------------------------
export type Flux = {
  bl_nb: number
  bl_ht: number
  cdc_nb: number
  cdc_ht: number
  devis_nb: number
  devis_ht: number
  /** HT des lignes retenues pour la marge (prix d'achat plausible). */
  devis_ht_marge?: number
  devis_marge: number
  devis_marge_neg: number
  /** Lignes de devis sans prix d'achat fiable (nul ou > 3 × prix net), exclues de la marge. */
  devis_pr_aberrant?: number
  trf_demandes: number
  trf_realises: number
  rec_nb: number
}

export type Meteo = { note: number | null; commentaire: string; auteur: string; updated_at: string }

export type LigneAgence = {
  agence: string
  j: Flux | null
  veille: Flux | null
  n1: Flux | null
  tickets: { ouverts_jour: number; non_resolus: number; bloquants: number; formation: number }
  meteo: Meteo | null
}

export type Monitoring = {
  jour: string
  veille: string
  n1: string
  synchro: string | null
  synthese: Meteo | null
  agences: LigneAgence[]
}

export const AGENCE_ENTREPRISE = '__ENTREPRISE__'

export const METEOS: Array<{ note: number; icone: string; libelle: string }> = [
  { note: 4, icone: '☀️', libelle: 'Ça roule' },
  { note: 3, icone: '🌤️', libelle: 'Quelques accrocs' },
  { note: 2, icone: '🌧️', libelle: 'Difficile' },
  { note: 1, icone: '⛈️', libelle: 'Ça bloque' },
]

export async function chargerMonitoring(jour?: string | null): Promise<Monitoring> {
  const { data, error } = await supabase.rpc('demarrage_monitoring', { p_jour: jour || null })
  if (error) throw error
  return data as Monitoring
}

export async function enregistrerMeteo(jour: string, agence: string, note: number | null, commentaire: string) {
  const { error } = await supabase
    .from('demarrage_meteo')
    .upsert({ jour, agence, note, commentaire: commentaire.trim() }, { onConflict: 'jour,agence' })
  if (error) throw error
}

export type Voyant = 'rouge' | 'orange' | 'vert' | 'gris'

/** Voyant d'une agence : croise flux BLG, tickets et météo (règles affichées à l'écran). */
export function voyantAgence(l: LigneAgence): { voyant: Voyant; raisons: string[] } {
  const j = l.j
  const n1 = l.n1
  const rouge: string[] = []
  const orange: string[] = []
  if (l.tickets.bloquants > 0) rouge.push(`${l.tickets.bloquants} ticket(s) bloquant(s)`)
  if (l.meteo?.note === 1) rouge.push('météo : ça bloque')
  if ((j?.bl_nb || 0) === 0 && (n1?.bl_nb || 0) >= 3) rouge.push('aucun BL (N-1 : ' + n1!.bl_nb + ')')
  if (l.tickets.non_resolus >= 3) orange.push(`${l.tickets.non_resolus} tickets non résolus`)
  if (l.tickets.formation >= 2) orange.push(`${l.tickets.formation} tickets « je ne sais pas faire » → formation`)
  if (l.meteo?.note === 2) orange.push('météo : difficile')
  if ((n1?.bl_ht || 0) > 0 && (j?.bl_ht || 0) > 0 && (j?.bl_ht || 0) < 0.5 * (n1?.bl_ht || 0)) orange.push('CA livré < 50 % de N-1')
  if ((j?.devis_marge_neg || 0) > 0) orange.push(`${j!.devis_marge_neg} devis à marge ≤ 0`)
  if (rouge.length) return { voyant: 'rouge', raisons: [...rouge, ...orange] }
  if (orange.length) return { voyant: 'orange', raisons: orange }
  const actif = (j?.bl_nb || 0) + (j?.cdc_nb || 0) + (j?.devis_nb || 0) + (j?.rec_nb || 0) > 0
  if (!actif && !(n1?.bl_nb || 0) && !l.tickets.non_resolus) return { voyant: 'gris', raisons: ['pas d’activité'] }
  return { voyant: 'vert', raisons: [] }
}

export function sommeFlux(lignes: Array<Flux | null>): Flux {
  const z: Flux = {
    bl_nb: 0, bl_ht: 0, cdc_nb: 0, cdc_ht: 0, devis_nb: 0, devis_ht: 0, devis_ht_marge: 0, devis_marge: 0,
    devis_marge_neg: 0, devis_pr_aberrant: 0, trf_demandes: 0, trf_realises: 0, rec_nb: 0,
  }
  for (const f of lignes) {
    if (!f) continue
    for (const k of Object.keys(z) as Array<keyof Flux>) z[k] = (z[k] || 0) + Number(f[k] || 0)
  }
  return z
}

/** Taux de marge des devis : sur les lignes au prix d'achat plausible quand l'info existe. */
export function tauxMarge(f: Flux | null): number | null {
  if (!f) return null
  const base = f.devis_ht_marge ?? f.devis_ht
  return base > 0 ? f.devis_marge / base : null
}

// ---------------------------------------------------------------------------
// Activité par utilisateur (27/12/2026) — migration 20261227c
// ---------------------------------------------------------------------------

export type TypeActivite =
  | 'DEVIS' | 'COMMANDE' | 'STATUT' | 'MODIF' | 'BL' | 'RETOUR' | 'RECEPTION' | 'DEM_TRANSFERT' | 'TRANSFERT' | 'AUTRE_MVT' | 'RECTIF' | 'INVENTAIRE'
  | 'PUMP' | 'CESSION' | 'ACHAT' | 'FACTURE' | 'ENCAISSEMENT' | 'ARTICLE' | 'ARTICLE_MODIF' | 'CRM'

export type MesureActivite = { nb: number; ht: number | null }

export type UtilisateurActivite = {
  id: number
  nom: string
  compte: string
  agence: string
  societe: string | null
  dernier_acces: string | null
  connecte: boolean
  m: Partial<Record<TypeActivite, MesureActivite>>
}

export type ActiviteUtilisateurs = {
  de: string
  a: string
  journal_depuis: string | null
  utilisateurs: UtilisateurActivite[]
  import: { commandes: number; bl: number }
  clients_crees: number
}

export type DetailActivite = { ref: string | null; libelle: string | null; montant: number | null; lien: string | null; le: string }

/** `principale` : colonne toujours affichée ; les autres n'apparaissent que si elles contiennent quelque chose. */
export const ACTIVITES: Array<{ type: TypeActivite; titre: string; aide: string; montant?: boolean; principale?: boolean }> = [
  { type: 'DEVIS', titre: 'Devis créés', aide: 'Documents de vente créés par l’utilisateur (dans BLG, une commande commence par un devis)', montant: true, principale: true },
  { type: 'COMMANDE', titre: 'Commandes', aide: 'Documents de vente créés par l’utilisateur et passés en commande sur la période', montant: true, principale: true },
  { type: 'STATUT', titre: 'Statuts changés', aide: 'Validations et changements de statut (devis validé, commande validée…), tracés à partir du 28/12/2026', principale: true },
  { type: 'MODIF', titre: 'Docs modifiés', aide: 'Ventes et achats créés par un autre ou plus tôt, et modifiés par l’utilisateur', principale: true },
  { type: 'BL', titre: 'BL', aide: 'Bons de livraison réalisés (sorties de stock client)', montant: true, principale: true },
  { type: 'RECEPTION', titre: 'Réceptions', aide: 'Entrées en stock fournisseur', principale: true },
  { type: 'DEM_TRANSFERT', titre: 'Dem. transfert', aide: 'Demandes de transfert créées, paniers compris, au prix d’achat', montant: true, principale: true },
  { type: 'TRANSFERT', titre: 'Transferts', aide: 'Transferts de stock réalisés entre dépôts', principale: true },
  { type: 'RECTIF', titre: 'Rectif. stock', aide: 'Lignes d’entrée ou de sortie de rectification de stock', principale: true },
  { type: 'INVENTAIRE', titre: 'Inventaire', aide: 'Lignes d’écart d’inventaire validées', principale: true },
  { type: 'ACHAT', titre: 'Achats', aide: 'Commandes fournisseurs créées', montant: true, principale: true },
  { type: 'FACTURE', titre: 'Factures', aide: 'Factures créées', principale: true },
  { type: 'ENCAISSEMENT', titre: 'Caisse', aide: 'Encaissements saisis (espèces, carte, chèque, virement)', montant: true, principale: true },
  { type: 'ARTICLE', titre: 'Articles créés', aide: 'Fiches articles créées', principale: true },
  { type: 'ARTICLE_MODIF', titre: 'Articles modifiés', aide: 'Fiches articles modifiées' },
  { type: 'RETOUR', titre: 'Retours client', aide: 'Retours client en stock', montant: true },
  { type: 'AUTRE_MVT', titre: 'Autres mvts', aide: 'Autres mouvements de stock (retours fournisseur…)' },
  { type: 'PUMP', titre: 'Corr. PUMP', aide: 'Rectifications de prix moyen' },
  { type: 'CESSION', titre: 'Cessions internes', aide: 'Cessions internes (garantie Hitachi, visites, main d’œuvre…)', montant: true },
  { type: 'CRM', titre: 'Actions CRM', aide: 'Activités commerciales saisies' },
]

export async function chargerActivite(de: string, a: string): Promise<ActiviteUtilisateurs> {
  const { data, error } = await supabase.rpc('demarrage_activite_utilisateurs', { p_de: de, p_a: a })
  if (error) throw error
  return data as ActiviteUtilisateurs
}

export async function chargerDetailActivite(de: string, a: string, utilisateur: number, type: TypeActivite): Promise<DetailActivite[]> {
  const { data, error } = await supabase.rpc('demarrage_activite_detail', { p_de: de, p_a: a, p_user: utilisateur, p_type: type })
  if (error) throw error
  return (data || []) as DetailActivite[]
}

// ---------------------------------------------------------------------------
// Vue par objet et mouchard FMS (29/12/2026) — migration 20261229a
// ---------------------------------------------------------------------------

export type Objet = 'DEVIS' | 'COMMANDE' | 'BL' | 'ACHAT' | 'RECEPTION' | 'TRANSFERT'
export type MesureObjet = { nb: number; ht: number | null; marge: number | null; base: number | null }
export type LigneObjet = { agence: string; user_id: number; nom: string; m: Record<string, MesureObjet | undefined> }
export type VueObjet = {
  objet: Objet
  de: string
  a: string
  lignes: LigneObjet[]
  /** faux tant que la synchro n'a jamais transmis la table (demandes de transfert) */
  recu: boolean
  journal_depuis: string | null
  statuts_inconnus: Array<{ status_fk: number; nb: number }> | null
}
export type DetailObjet = {
  ref: string | null; lien: string | null; agence: string; auteur: string | null; tiers: string | null; etat: string | null
  ht: number | null; marge: number | null; marge_base: number | null; le: string; sans_mail: boolean
}
export type ColonneObjet = { marque: string; titre: string; aide: string; montant?: boolean; marge?: boolean; alerte?: boolean; facultative?: boolean }

const MARGE_COLONNES: ColonneObjet[] = [
  { marque: 'MARGE_NEG', titre: 'Marge ≤ 0', aide: 'Documents vendus au prix d’achat ou en dessous', montant: true, alerte: true },
  { marque: 'SANS_PA', titre: 'Sans prix d’achat', aide: 'BLG n’a aucun prix d’achat : ces documents sont exclus du taux de marge', montant: true, alerte: true },
]

export const OBJETS: Array<{ code: Objet; titre: string; unite: string; colonnes: ColonneObjet[] }> = [
  {
    code: 'DEVIS', titre: 'Devis', unite: 'devis',
    colonnes: [
      { marque: 'TOTAL', titre: 'Créés', aide: 'Documents de vente créés sur la période (dans BLG, une commande commence par un devis)', montant: true, marge: true },
      { marque: 'EN_ATTENTE', titre: 'En attente', aide: 'Ni validés, ni passés en commande à ce jour', montant: true, marge: true },
      { marque: 'VALIDE', titre: 'Validés', aide: 'Au statut « Devis validé », pas encore passés en commande', montant: true, marge: true },
      { marque: 'TRANSFORME', titre: 'Passés en commande', aide: 'Devis de la période qui ont une date de commande', montant: true, marge: true },
      { marque: 'SANS_MAIL', titre: 'Sans mail envoyé', aide: 'Aucun message envoyé depuis BLG n’est rattaché au document', montant: true, alerte: true },
      ...MARGE_COLONNES,
    ],
  },
  {
    code: 'COMMANDE', titre: 'Commandes', unite: 'commandes',
    colonnes: [
      { marque: 'TOTAL', titre: 'Passées', aide: 'Commandes dont la date est dans la période', montant: true, marge: true },
      { marque: 'A_LIVRER', titre: 'À livrer', aide: 'Au statut « Commande validée »', montant: true },
      { marque: 'EN_COURS', titre: 'En cours', aide: 'Livrées en partie', montant: true },
      { marque: 'A_FACTURER', titre: 'À facturer', aide: 'Livrées, pas encore facturées en totalité', montant: true },
      { marque: 'TERMINEE', titre: 'Terminées', aide: 'Livrées et facturées', montant: true },
      ...MARGE_COLONNES,
    ],
  },
  {
    code: 'BL', titre: 'Bons de livraison', unite: 'BL',
    colonnes: [
      { marque: 'TOTAL', titre: 'Créés', aide: 'BL créés sur la période', montant: true },
      { marque: 'A_PREPARER', titre: 'À préparer', aide: 'Ordre donné, livraison à organiser depuis FMS', montant: true },
      { marque: 'A_LIVRER', titre: 'À livrer', aide: 'Ordre de préparation donné à FMS', montant: true },
      { marque: 'EN_LIVRAISON', titre: 'En livraison', aide: 'FMS a préparé et expédié', montant: true },
      { marque: 'LIVRE', titre: 'Livrés', aide: 'Livraison confirmée : la marchandise est expédiée', montant: true },
      { marque: 'BLOQUE', titre: 'Bloqués', aide: 'BL bloqués', facultative: true, alerte: true },
      { marque: 'ANNULE', titre: 'Annulés', aide: 'BL annulés', facultative: true },
      { marque: 'STATUT_INCONNU', titre: 'Statut à nommer', aide: 'BLG a transmis un code de statut pas encore nommé', facultative: true, alerte: true },
      { marque: 'FMS', titre: 'Au départ de FMS', aide: 'BL dont une ligne au moins sort du dépôt FMS', montant: true },
      { marque: 'MOUCHARD', titre: 'FMS sans « À préparer »', aide: 'BL au départ de FMS dont le premier statut connu n’est pas « À préparer »', montant: true, alerte: true },
    ],
  },
  {
    code: 'ACHAT', titre: 'Commandes fournisseurs', unite: 'commandes',
    colonnes: [
      { marque: 'TOTAL', titre: 'Créées', aide: 'Commandes d’achat créées sur la période', montant: true },
      { marque: 'EN_COURS', titre: 'En cours', aide: 'Rien de réceptionné', montant: true },
      { marque: 'PARTIEL', titre: 'Reçues en partie', aide: 'Réception partielle', montant: true },
      { marque: 'RECU', titre: 'Reçues, à facturer', aide: 'Réceptionnées, facture attendue', montant: true },
      { marque: 'FACTURE_PARTIEL', titre: 'Facturées en partie', aide: 'Facturées partiellement', montant: true },
      { marque: 'TERMINEE', titre: 'Terminées', aide: 'Reçues et facturées', montant: true },
      { marque: 'AUTRE', titre: 'Autre statut', aide: 'Autres statuts BLG', facultative: true },
    ],
  },
  {
    code: 'RECEPTION', titre: 'Réceptions', unite: 'réceptions',
    colonnes: [
      { marque: 'TOTAL', titre: 'Faites', aide: 'Entrées en stock fournisseur' },
      { marque: 'SANS_LIEN', titre: 'Sans commande', aide: 'Une ligne au moins n’est rattachée à aucune commande fournisseur', alerte: true },
    ],
  },
  {
    code: 'TRANSFERT', titre: 'Demandes de transfert', unite: 'demandes',
    colonnes: [
      { marque: 'TOTAL', titre: 'Créées', aide: 'Paniers et demandes créés sur la période, au prix d’achat', montant: true },
      { marque: 'PANIER', titre: 'Paniers', aide: 'Paniers pas encore envoyés en demande', montant: true },
      { marque: 'EN_ATTENTE', titre: 'En attente', aide: 'Demandes envoyées, à valider', montant: true },
      { marque: 'VALIDEE', titre: 'Validées', aide: 'Demandes acceptées, livrées ou non', montant: true },
      { marque: 'A_EXPEDIER', titre: 'dont à expédier', aide: 'Validées, rien n’est parti', montant: true },
      { marque: 'EN_LIVRAISON', titre: 'dont en livraison', aide: 'Validées, livraison en cours ou partielle', montant: true },
      { marque: 'LIVREE', titre: 'dont livrées', aide: 'Validées et livrées', montant: true },
      { marque: 'REFUSEE', titre: 'Refusées', aide: 'Demandes refusées', montant: true, alerte: true },
      { marque: 'ANNULEE', titre: 'Annulées', aide: 'Demandes annulées', montant: true },
      { marque: 'EN_RETARD', titre: 'En retard', aide: 'Date de livraison demandée dépassée, pas encore livrées', montant: true, alerte: true },
      { marque: 'AUTRE', titre: 'Autre statut', aide: 'Statut BLG inconnu du compagnon', facultative: true, alerte: true },
    ],
  },
]

export const STATUTS_BL = [
  { cle: 'A_PREPARER', libelle: 'À préparer' }, { cle: 'A_LIVRER', libelle: 'À livrer' }, { cle: 'EN_LIVRAISON', libelle: 'En livraison' },
  { cle: 'BLOQUE', libelle: 'Bloqué' }, { cle: 'ANNULE', libelle: 'Annulé' },
]

export async function chargerObjet(objet: Objet, de: string, a: string): Promise<VueObjet> {
  const { data, error } = await supabase.rpc('demarrage_objet', { p_objet: objet, p_de: de, p_a: a })
  if (error) throw error
  return data as VueObjet
}

export async function chargerDetailObjet(objet: Objet, de: string, a: string, marque: string, agence?: string, utilisateur?: number): Promise<DetailObjet[]> {
  const { data, error } = await supabase.rpc('demarrage_objet_detail', {
    p_objet: objet, p_de: de, p_a: a, p_marque: marque, p_agence: agence ?? null, p_user: utilisateur ?? null,
  })
  if (error) throw error
  return (data || []) as DetailObjet[]
}

export async function nommerStatutBl(status: number, cle: string) {
  const { error } = await supabase.rpc('demarrage_nommer_statut_bl', { p_status: status, p_cle: cle })
  if (error) throw error
}
