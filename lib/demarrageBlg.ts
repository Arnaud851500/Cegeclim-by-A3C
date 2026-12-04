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

/** Agences ouvertes (table agences) + Siège / services. */
export async function chargerAgences(): Promise<string[]> {
  const { data, error } = await supabase.from('agences').select('agence, statut').order('agence')
  if (error) return ['Siège / services']
  const liste = ((data || []) as Array<{ agence: string; statut: string | null }>)
    .filter((a) => a.agence && (a.statut || '').toLowerCase() !== 'fermé')
    .map((a) => a.agence)
  return [...liste, 'Siège / services']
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

export async function creerTicket(t: NouveauTicket): Promise<Ticket> {
  const { data, error } = await supabase
    .from('demarrage_tickets')
    .insert({
      agence: t.agence,
      process_code: t.process_code,
      type_probleme: t.type_probleme,
      bloquant: t.bloquant,
      description: t.description.trim(),
      document_ref: t.document_ref.trim() || null,
      auteur_nom: t.auteur_nom,
    })
    .select('*')
    .single()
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
