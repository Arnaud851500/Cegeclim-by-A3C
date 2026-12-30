// ============================================================================
// lib/transport.ts — Organisation du transport (03/12/2026)
// ----------------------------------------------------------------------------
// Outils partagés par l'écran /logistique/transport et le portail /transporteur :
//   - types des BL BLG (RPC get_transport_bl) et des tournées ;
//   - lecture du commentaire interne : « consigne de livraison » d'un côté,
//     « dimensionnement des palettes » de l'autre ;
//   - métrage plancher (palettes déclarées, sinon estimation volume / poids) ;
//   - construction des tournées (porteur hayon : métrage, poids, volume,
//     km max, temps de route max) et sortie en affrètement du client qui
//     pénalise le plus la tournée par rapport au prix de l'affrètement ;
//   - exports PDF (jsPDF) et Excel (ExcelJS) d'une tournée validée.
// Les distances sont d'abord estimées (vol d'oiseau × coefficient de détour,
// vitesse moyenne), puis recalculées par Google Maps (route /api/transport/
// itineraire) avec ordre de passage optimisé.
// 30/12/2026 : un BL chargé ailleurs qu'au départ de la tournée (agence) ajoute
// un arrêt d'enlèvement, toujours placé avant ses livraisons ; tag transport lu
// dans le commentaire interne ; PDF = synthèse + une fiche signée par BL.
// ============================================================================

export type BlTransport = {
  movement_id: number
  bl_reference: string
  status_fk: number | null
  statut_libelle: string
  a_organiser: boolean
  statut_couleur: string | null
  /** 30/12/2026 : dépôt où la marchandise est chargée. */
  depot_code: string | null
  depot_libelle: string | null
  created_at: string
  date_livraison_prevue_bl: string | null
  date_forcee: string | null
  date_ligne_requise: string | null
  date_cdc_requise: string | null
  date_transport_planifiee: string | null
  demi_journee: string | null
  date_enlevement: string | null
  date_cible: string | null
  /** 23/12/2026 : date qui organise les tournées — saisie du compagnon, sinon « Date livraison prévue » du BL BLG. */
  date_planifiee?: string | null
  date_planifiee_saisie?: boolean
  /** Date demandée par le client : ligne de CDC, sinon CDC, sinon date forcée du BL. */
  date_demandee?: string | null
  transporteur_blg: string | null
  numero_client: string | null
  client_nom: string | null
  livraison_nom: string | null
  adresse: string | null
  adresse_rue: string | null
  code_postal: string | null
  ville: string | null
  lat: number | null
  lng: number | null
  adresse_differente: boolean
  poids_kg: number
  volume_m3: number
  nb_lignes: number
  nb_colis: number
  refs_dim_corrigees: string | null
  cdc_refs: string | null
  tags: string[]
  /** 21/12/2026 : tags BLG d'origine quand un tag transport a été saisi dans le compagnon. */
  tags_blg?: string[]
  tag_manuel?: string
  /** 30/12/2026 : tag transport lu dans le commentaire interne, faute de tag BLG synchronisé. */
  tag_commentaire?: string
  agence: string | null
  representant: string | null
  contact_nom: string | null
  contact_tel: string | null
  commentaire_interne: string | null
  commentaire_public: string | null
  /** 30/12/2026 : contraintes de livraison du client, ajoutées à la consigne (voir contraintesDuBl). */
  contrainte?: string
  emetteur: string | null
  tournee_code: string | null
  tournee_id: string | null
  tournee_statut: string | null
  tournee_type: string | null
  tournee_date: string | null
  rdv_date: string | null
  rdv_heure_debut: string | null
  rdv_heure_fin: string | null
}

export type ParamsTransport = {
  km_max: number
  duree_route_max_min: number
  temps_arret_min: number
  plancher_longueur_m: number
  plancher_largeur_m: number
  charge_utile_kg: number
  volume_utile_m3: number
  palette_volume_m3: number
  palette_kg_max: number
  vitesse_moyenne_kmh: number
  coef_detour: number
  coef_temps_poids_lourd: number
  cout_tournee_km: number
  cout_tournee_fixe: number
  affretement_fixe: number
  affretement_km: number
  affretement_palette: number
  nb_porteurs_max: number
  jours_historique: number
  semi_cout_fixe: number
  semi_cout_km: number
  semi_longueur_m: number
}

export const PARAMS_DEFAUT: ParamsTransport = {
  km_max: 500,
  duree_route_max_min: 345,
  temps_arret_min: 20,
  plancher_longueur_m: 7.2,
  plancher_largeur_m: 2.45,
  charge_utile_kg: 9000,
  volume_utile_m3: 40,
  palette_volume_m3: 1.2,
  palette_kg_max: 600,
  vitesse_moyenne_kmh: 80,
  coef_detour: 1.25,
  coef_temps_poids_lourd: 1.15,
  cout_tournee_km: 1.15,
  cout_tournee_fixe: 350,
  affretement_fixe: 60,
  affretement_km: 0.9,
  affretement_palette: 35,
  nb_porteurs_max: 1,
  jours_historique: 60,
  semi_cout_fixe: 150,
  semi_cout_km: 1.6,
  semi_longueur_m: 13.6,
}

// ------------------------------------------------- Départs par tag (21/12/2026) ----
/** Paramétrage d'un tag : point de départ de ses tournées. */
export type TagDepartRow = { tag: string; libelle: string; adresse: string | null; relais: boolean; actif: boolean; ordre: number }

/**
 * Point de départ d'un groupe de tournées.
 *   - direct (GEZE) : les tournées partent du dépôt des BL (FMS) ;
 *   - relais (GTA → Angoulême, GTB → Saint-Loubès) : la marchandise y est
 *     approchée depuis FMS en semi complet, les tournées partent du relais.
 * Un client sorti d'une tournée part toujours en affrètement depuis FMS.
 */
export type Depart = {
  code: string            // tag paramétré, ou « FMS » par défaut
  libelle: string
  adresse: string
  pt: LatLng              // départ des tournées
  fms: LatLng             // départ des affrètements
  relais: boolean
  km_approche: number     // FMS → relais (aller)
  cout_approche_m: number // coût du semi d'approche réparti au mètre de plancher
}

export function departDirect(fms: LatLng, libelle: string, adresse: string, code = 'FMS'): Depart {
  return { code, libelle, adresse, pt: fms, fms, relais: false, km_approche: 0, cout_approche_m: 0 }
}

export function departRelais(code: string, libelle: string, adresse: string, pt: LatLng, fms: LatLng, p: ParamsTransport): Depart {
  const km = routeKm(fms, pt, p)
  const coutSemi = p.semi_cout_fixe + km * p.semi_cout_km
  return { code, libelle, adresse, pt, fms, relais: true, km_approche: round(km, 0), cout_approche_m: round(coutSemi / Math.max(1, p.semi_longueur_m), 2) }
}

/** Tag paramétré d'un BL (premier tag ayant un départ actif). */
export function tagDepart(tags: string[] | null | undefined, departs: TagDepartRow[]): TagDepartRow | null {
  const actifs = departs.filter((d) => d.actif).sort((a, b) => a.ordre - b.ordre)
  const t = new Set((tags || []).map((x) => x.toUpperCase()))
  return actifs.find((d) => t.has(d.tag.toUpperCase())) || null
}

/** Tag transport écrit dans le commentaire interne (« 1 x 80*120 / GTA »). */
export function tagDuCommentaire(texte: string | null | undefined, tags: string[]): string | null {
  const mots = new Set(String(texte || '').toUpperCase().split(/[^A-Z0-9]+/))
  return tags.find((t) => mots.has(t.toUpperCase())) || null
}

export type LatLng = { lat: number; lng: number }

/** Dépôt BLG (FMS, agences) ; `pt` est renseigné une fois l'adresse géocodée. */
export type DepotBlg = { id: number; code: string; libelle: string; adresse: string | null; code_postal: string | null; ville: string | null; actif: boolean }
export type DepotGeo = DepotBlg & { pt: LatLng }

// ---------------------------------------------------------------- Dates ----
export function isoJour(d: Date) {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const j = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${j}`
}
export function fmtDate(v: string | null | undefined) {
  if (!v) return ''
  const s = String(v).slice(0, 10)
  const [y, m, d] = s.split('-')
  return y && m && d ? `${d}/${m}/${y}` : s
}
export function fmtHeure(v: string | null | undefined) {
  return v ? String(v).slice(0, 5) : ''
}
export function fmtNb(v: number | null | undefined, dec = 0) {
  if (v === null || v === undefined || Number.isNaN(v)) return ''
  return Number(v).toLocaleString('fr-FR', { minimumFractionDigits: dec, maximumFractionDigits: dec })
}
export function fmtDuree(min: number | null | undefined) {
  if (min === null || min === undefined || Number.isNaN(min)) return ''
  const h = Math.floor(min / 60)
  const m = Math.round(min - h * 60)
  return `${h}h${String(m).padStart(2, '0')}`
}

// ------------------------------------------------- Commentaire interne ----
export type PaletteDeclaree = { nb: number; longueur_cm: number; largeur_cm: number; hauteur_cm: number | null }
export type CommentaireLu = {
  consigne: string
  dimensionnement: string
  palettes: PaletteDeclaree[]
}

const RE_DIM = /(palette|\bpal\b|\bpals?\.|colis|carton|\bht\b|hauteur|gerbable|\d{2,3}\s*[x×*]\s*\d{2,3}|\bkg\b|\bm3\b|m³)/i

/**
 * Sépare le commentaire interne BLG en consigne de livraison et dimensionnement.
 * Ex. « 1 palette de 120x80 / A livrer au pied du portail » →
 *   dimensionnement « 1 palette de 120x80 », consigne « A livrer au pied du portail ».
 * Les segments sont découpés sur « / », retours à la ligne et « ; ».
 */
export function lireCommentaire(texte: string | null | undefined): CommentaireLu {
  const brut = String(texte || '').replace(/\r/g, '').trim()
  if (!brut) return { consigne: '', dimensionnement: '', palettes: [] }
  const segments = brut
    .split(/\s*(?:\/(?!\d)|\n|;)\s*/)
    .map((s) => s.trim())
    .filter(Boolean)
  const dims: string[] = []
  const consignes: string[] = []
  segments.forEach((s) => (RE_DIM.test(s) ? dims : consignes).push(s))
  const dimensionnement = dims.join(' / ')
  return { consigne: consignes.join(' / '), dimensionnement, palettes: lirePalettes(dimensionnement) }
}

// --------------------------------------- Contraintes de livraison ----
export type Contrainte = {
  id: number
  lieu: string
  adresse: string | null
  code_postal: string | null
  ville: string | null
  info: string
  numero_client: string | null
  client_nom: string | null
  rapprochement: 'auto' | 'manuel' | 'a_verifier' | 'aucun'
  candidats: { numero: string; nom: string; ville: string | null; score: number; motifs: string[] }[]
  actif: boolean
  source: string
  maj_par: string | null
  maj_le: string
}

const normaliser = (t: string | null | undefined) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim()
const MOTS_VOIE = /^(RUE|RTE|ROUTE|AV|AVE|AVENUE|CHE|CHEM|CHEMIN|IMP|IMPASSE|ALLEES?|ZONE|ZA|ZI|ZAC|LIEU|DIT|PLACE|BD|BOULEVARD|DE|DU|DES|LA|LE|LES|ET|EN|AU|AUX|BIS|TER|FRANCE|.|\d+)$/

/** Même numéro (ou aucun) et au moins un mot significatif de la rue en commun. */
function memeRue(a: string | null | undefined, b: string | null | undefined) {
  const x = normaliser(a), y = normaliser(b)
  const nx = x.match(/\d+/)?.[0], ny = y.match(/\d+/)?.[0]
  if (nx && nx !== ny) return false
  const mots = new Set(y.split(' '))
  return x.split(' ').some((m) => !!m && !MOTS_VOIE.test(m) && mots.has(m))
}

/** Contraintes actives, rangées par n° de client. */
export function indexerContraintes(liste: Contrainte[]): Map<string, Contrainte[]> {
  const m = new Map<string, Contrainte[]>()
  liste.forEach((c) => { if (c.actif && c.numero_client) m.set(c.numero_client, [...(m.get(c.numero_client) || []), c]) })
  return m
}

/**
 * Contraintes de livraison du client d'un BL. Un client peut avoir plusieurs lieux :
 *   - le lieu livré est connu (même code postal et même rue) : son info, seule ;
 *   - sinon les lieux du même code postal, à défaut tous ceux du client, précédés du
 *     nom et de l'adresse : un code de portail ne doit pas passer pour celui du chantier.
 */
export function contraintesDuBl(bl: Pick<BlTransport, 'numero_client' | 'code_postal' | 'adresse' | 'adresse_rue'>, index: Map<string, Contrainte[]>): string {
  const liste = index.get(String(bl.numero_client || '').toUpperCase()) || []
  const memeCp = liste.filter((c) => c.code_postal && c.code_postal === bl.code_postal)
  const surPlace = memeCp.filter((c) => memeRue(c.adresse, bl.adresse) || memeRue(c.adresse, bl.adresse_rue))
  const textes = surPlace.length
    ? surPlace.map((c) => c.info)
    : (memeCp.length ? memeCp : liste).map((c) => `[${[c.lieu, c.adresse, [c.code_postal, c.ville].filter(Boolean).join(' ')].filter(Boolean).join(', ')}] ${c.info}`)
  return Array.from(new Set(textes)).join(' / ')
}

/** Consigne complète d'un BL : commentaire interne puis contraintes du client, sans répétition. */
export function consigneDuBl(bl: Pick<BlTransport, 'commentaire_interne' | 'contrainte'>): string {
  const { consigne } = lireCommentaire(bl.commentaire_interne)
  const c = bl.contrainte || ''
  if (!c || normaliser(consigne).includes(normaliser(c))) return consigne
  return [consigne, c].filter(Boolean).join(' / ')
}

/** « 2 palettes de 120x80 h 150 + 1 pal 120x100 » → [{2,120,80,150},{1,120,100,null}] */
export function lirePalettes(texte: string): PaletteDeclaree[] {
  const res: PaletteDeclaree[] = []
  if (!texte) return res
  const re = /(\d+)?\s*(?:palettes?|pal\.?|pals)\s*(?:de\s*|en\s*|:\s*)?(?:(\d{2,3})\s*[x×*]\s*(\d{2,3})(?:\s*[x×*]\s*(\d{2,3}))?)?(?:\s*(?:h|ht|hauteur)\s*:?\s*(\d{2,3}))?/gi
  let m: RegExpExecArray | null
  let trouve = false
  while ((m = re.exec(texte))) {
    trouve = true
    const nb = m[1] ? Number(m[1]) : 1
    const l = m[2] ? Number(m[2]) : 120
    const w = m[3] ? Number(m[3]) : 80
    const h = m[4] ? Number(m[4]) : m[5] ? Number(m[5]) : null
    if (nb > 0 && nb < 60) res.push({ nb, longueur_cm: Math.max(l, w), largeur_cm: Math.min(l, w), hauteur_cm: h })
  }
  if (!trouve) {
    // « 2 x 80*120 » : un premier nombre inférieur à 30 est une quantité, pas une cote (cm).
    const reDim = /(?:\b([1-9]|[12]\d)\s*[x×*]\s*)?(\d{2,3})\s*[x×*]\s*(\d{2,3})(?:\s*[x×*]\s*(\d{2,3}))?/gi
    while ((m = reDim.exec(texte))) {
      const l = Number(m[2]), w = Number(m[3])
      res.push({ nb: m[1] ? Number(m[1]) : 1, longueur_cm: Math.max(l, w), largeur_cm: Math.min(l, w), hauteur_cm: m[4] ? Number(m[4]) : null })
    }
  }
  return res
}

// ------------------------------------------------------------ Métrage -----
export type Chargement = {
  palettes: number
  metrage: number
  source: 'declare' | 'estime'
}

/**
 * Métrage plancher occupé (mètres linéaires d'un porteur de largeur utile L) :
 *   - palettes déclarées dans le commentaire : Σ surface au sol / largeur utile ;
 *   - sinon estimation : nb palettes 120×80 = max(volume / volume palette,
 *     poids / poids palette), arrondi au quart (petits colis = ¼ de palette).
 */
export function chargement(bl: Pick<BlTransport, 'volume_m3' | 'poids_kg' | 'commentaire_interne'>, p: ParamsTransport): Chargement {
  const lu = lireCommentaire(bl.commentaire_interne)
  if (lu.palettes.length) {
    let surface = 0
    let nb = 0
    lu.palettes.forEach((x) => {
      surface += x.nb * (x.longueur_cm / 100) * (x.largeur_cm / 100)
      nb += x.nb
    })
    return { palettes: nb, metrage: round(surface / p.plancher_largeur_m, 2), source: 'declare' }
  }
  const parVol = (Number(bl.volume_m3) || 0) / p.palette_volume_m3
  const parPoids = (Number(bl.poids_kg) || 0) / p.palette_kg_max
  const brut = Math.max(parVol, parPoids)
  const nb = brut <= 0 ? 0.25 : Math.max(0.25, Math.ceil(brut * 4) / 4)
  return { palettes: nb, metrage: round((nb * 0.96) / p.plancher_largeur_m, 2), source: 'estime' }
}

export function round(v: number, dec = 0) {
  const f = 10 ** dec
  return Math.round(v * f) / f
}

// ---------------------------------------------------------- Distances -----
export function haversineKm(a: LatLng, b: LatLng) {
  const R = 6371
  const dLat = ((b.lat - a.lat) * Math.PI) / 180
  const dLng = ((b.lng - a.lng) * Math.PI) / 180
  const s = Math.sin(dLat / 2) ** 2 + Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(s))
}
export function routeKm(a: LatLng, b: LatLng, p: ParamsTransport) {
  return haversineKm(a, b) * p.coef_detour
}
export function routeMin(km: number, p: ParamsTransport) {
  return (km / p.vitesse_moyenne_kmh) * 60
}

/** Prix d'un affrètement direct, depuis le lieu de chargement du BL. */
export function prixAffretement(arret: ArretPlan, p: ParamsTransport) {
  const km = arret.lat != null && arret.lng != null ? routeKm(arret.origine, { lat: arret.lat, lng: arret.lng }, p) : 0
  return round(p.affretement_fixe + km * p.affretement_km + arret.palettes * p.affretement_palette, 0)
}

// ------------------------------------------------------------ Tournées ----
export type ArretPlan = {
  movement_id: number
  bl: BlTransport
  lat: number | null
  lng: number | null
  poids_kg: number
  volume_m3: number
  palettes: number
  metrage: number
  source_metrage: 'declare' | 'estime'
  consigne: string
  dimensionnement: string
  /** Arrêt de chargement dans une agence : `bl` ne porte alors que le lieu, sans charge propre. */
  type?: 'enlevement'
  /** Dépôt à visiter avant de livrer ce BL (absent : chargé au départ de la tournée). */
  enlevement?: DepotGeo
  /** Lieu de chargement réel, point de départ d'un affrètement. */
  origine: LatLng
  origine_libelle: string
  depot?: DepotGeo
  /** Marchandise approchée de FMS au relais en semi : elle supporte sa part de ce coût. */
  via_semi: boolean
  km_depuis_prec?: number
  min_depuis_prec?: number
  // affrètement
  prix_affretement?: number
  cout_dans_tournee?: number
  gain_affretement?: number
  raison_affretement?: string
}

export type TourneePlan = {
  cle: string
  groupe: string
  date_livraison: string
  arrets: ArretPlan[]
  km: number
  duree_route_min: number
  metrage: number
  poids_kg: number
  volume_m3: number
  palettes: number
  calcul_source: 'estimation' | 'google' | 'osrm'
  polyline?: string | null
  alertes: string[]
  cout_estime: number
  cout_approche?: number
}

export type GroupePlan = {
  cle: string
  groupe: string
  depart: Depart
  date_livraison: string
  tournees: TourneePlan[]
  affretements: ArretPlan[]
  non_geocodes: ArretPlan[]
}

/** Deux adresses à moins d'un kilomètre sont le même lieu (agence = relais). */
export function memeLieu(a: LatLng, b: LatLng) {
  return haversineKm(a, b) < 1
}

export const livraisons = (arrets: ArretPlan[]) => arrets.filter((a) => a.type !== 'enlevement')

export function versArret(bl: BlTransport, p: ParamsTransport, depart: Depart, depots: Map<string, DepotGeo>): ArretPlan {
  const depot = bl.depot_code ? depots.get(bl.depot_code) : undefined
  const auDepart = !depot || memeLieu(depot.pt, depart.fms)
  const ch = chargement(bl, p)
  const lu = lireCommentaire(bl.commentaire_interne)
  return {
    movement_id: bl.movement_id,
    bl,
    lat: bl.lat,
    lng: bl.lng,
    poids_kg: Number(bl.poids_kg) || 0,
    volume_m3: Number(bl.volume_m3) || 0,
    palettes: ch.palettes,
    metrage: ch.metrage,
    source_metrage: ch.source,
    consigne: consigneDuBl(bl),
    dimensionnement: lu.dimensionnement,
    depot,
    origine: depot ? depot.pt : depart.fms,
    origine_libelle: depot ? depot.libelle : 'FMS',
    enlevement: depot && !auDepart && !memeLieu(depot.pt, depart.pt) ? depot : undefined,
    via_semi: depart.relais && auDepart,
  }
}

/** Un arrêt d'enlèvement par agence où charger les livraisons données. */
function arretsEnlevement(livs: ArretPlan[]): ArretPlan[] {
  const parDepot = new Map<string, ArretPlan[]>()
  livs.forEach((a) => { if (a.enlevement) parDepot.set(a.enlevement.code, [...(parDepot.get(a.enlevement.code) || []), a]) })
  return Array.from(parDepot.values()).map((bls) => {
    const d = bls[0].enlevement as DepotGeo
    return {
      type: 'enlevement' as const,
      movement_id: -d.id,
      bl: {
        movement_id: -d.id, bl_reference: 'Enlèvement', livraison_nom: d.libelle, client_nom: d.libelle, numero_client: null, cdc_refs: null, agence: null,
        adresse: d.adresse, adresse_rue: d.adresse, code_postal: d.code_postal, ville: d.ville, adresse_differente: false,
        contact_nom: null, contact_tel: null, nb_lignes: 0, date_demandee: null,
      } as unknown as BlTransport,
      lat: d.pt.lat, lng: d.pt.lng, poids_kg: 0, volume_m3: 0, palettes: 0, metrage: 0, source_metrage: 'declare' as const,
      consigne: `Charger ${bls.map((a) => a.bl.bl_reference).join(', ')} — ${fmtNb(somme(bls, 'palettes'), 2)} pal., ${fmtNb(somme(bls, 'poids_kg'))} kg`,
      dimensionnement: '', depot: d, origine: d.pt, origine_libelle: d.libelle, via_semi: false,
    }
  })
}

const somme = (arrets: ArretPlan[], k: 'palettes' | 'poids_kg' | 'metrage' | 'volume_m3') => arrets.reduce((s, a) => s + a[k], 0)

/** Chaque BL chargé en agence est livré après le passage dans cette agence. */
export function ordreValide(arrets: ArretPlan[]) {
  const charges = new Set<string>()
  return arrets.every((a) => {
    if (a.type === 'enlevement') { charges.add(a.depot!.code); return true }
    return !a.enlevement || charges.has(a.enlevement.code)
  })
}

function pt(a: ArretPlan): LatLng {
  return { lat: a.lat as number, lng: a.lng as number }
}

/** RDV d'un arrêt, enregistré en bloc (les 4 champs à chaque envoi). */
export type SaisieRdv = { rdv_date: string | null; rdv_heure_debut: string | null; rdv_heure_fin: string | null; rdv_commentaire: string | null }

/**
 * Ordre de passage : plus proche voisin depuis le dépôt puis amélioration 2-opt.
 * Les arrêts d'enlèvement sont recalculés d'après les livraisons et passent avant elles.
 */
export function ordonner(arrets: ArretPlan[], depot: LatLng): ArretPlan[] {
  const livs = livraisons(arrets)
  const enlevements = arretsEnlevement(livs)
  const reste = [...enlevements, ...livs]
  const charges = new Set<string>()
  const ordre: ArretPlan[] = []
  let cur = depot
  while (reste.length) {
    let best = 0
    let bestD = Infinity
    reste.forEach((a, i) => {
      if (a.enlevement && !charges.has(a.enlevement.code)) return
      const d = haversineKm(cur, pt(a))
      if (d < bestD) { bestD = d; best = i }
    })
    const [a] = reste.splice(best, 1)
    ordre.push(a)
    if (a.type === 'enlevement') charges.add(a.depot!.code)
    cur = pt(a)
  }
  /** Retourner i..k mettrait une livraison avant son enlèvement. */
  const retournementInterdit = (i: number, k: number) => {
    if (!enlevements.length) return false
    const segment = ordre.slice(i, k + 1)
    const codes = new Set(segment.filter((a) => a.type === 'enlevement').map((a) => a.depot!.code))
    return segment.some((a) => a.enlevement && codes.has(a.enlevement.code))
  }
  // 2-opt sur le circuit dépôt → … → dépôt. Retourner le tronçon i..k ne change que
  // ses deux liaisons extrêmes : on ne compare qu'elles (23/12/2026, avant : tout le
  // circuit recalculé à chaque essai, navigateur figé au-delà de ~100 BL).
  const o = ordre
  const lieu = (i: number) => (i < 0 || i >= o.length ? depot : pt(o[i]))
  let amelioration = true
  let garde = 0
  while (amelioration && garde < 50) {
    amelioration = false
    garde += 1
    for (let i = 0; i < o.length - 1; i += 1) {
      for (let k = i + 1; k < o.length; k += 1) {
        const avant = haversineKm(lieu(i - 1), lieu(i)) + haversineKm(lieu(k), lieu(k + 1))
        const apres = haversineKm(lieu(i - 1), lieu(k)) + haversineKm(lieu(i), lieu(k + 1))
        if (apres + 1e-6 < avant && !retournementInterdit(i, k)) {
          o.splice(i, k - i + 1, ...o.slice(i, k + 1).reverse())
          amelioration = true
        }
      }
    }
  }
  return o
}

/** Recalcule km / temps / charge d'une tournée sur estimation (vol d'oiseau × coef). */
export function evaluer(t: Omit<TourneePlan, 'km' | 'duree_route_min' | 'metrage' | 'poids_kg' | 'volume_m3' | 'palettes' | 'alertes' | 'cout_estime' | 'calcul_source'> & Partial<TourneePlan>, depot: LatLng, p: ParamsTransport, coutApprocheM = 0): TourneePlan {
  let km = 0
  let cur = depot
  const arrets = t.arrets.map((a) => {
    const d = routeKm(cur, pt(a), p)
    km += d
    cur = pt(a)
    return { ...a, km_depuis_prec: round(d, 1), min_depuis_prec: round(routeMin(d, p), 0) }
  })
  if (arrets.length) km += routeKm(cur, depot, p)
  const res: TourneePlan = {
    cle: t.cle,
    groupe: t.groupe,
    date_livraison: t.date_livraison,
    arrets,
    km: round(km, 0),
    duree_route_min: round(routeMin(km, p), 0),
    metrage: round(arrets.reduce((s, a) => s + a.metrage, 0), 2),
    poids_kg: round(arrets.reduce((s, a) => s + a.poids_kg, 0), 0),
    volume_m3: round(arrets.reduce((s, a) => s + a.volume_m3, 0), 2),
    palettes: round(arrets.reduce((s, a) => s + a.palettes, 0), 2),
    calcul_source: 'estimation',
    polyline: null,
    alertes: [],
    cout_estime: 0,
  }
  res.alertes = alertesTournee(res, p)
  res.cout_approche = round(metrageSemi(arrets) * coutApprocheM, 0)
  res.cout_estime = coutTournee(res, p, coutApprocheM)
  return res
}

const metrageSemi = (arrets: ArretPlan[]) => somme(arrets.filter((a) => a.via_semi), 'metrage')

/** Coût d'une tournée : porteur (fixe + km) + part du semi d'approche si départ relais. */
export function coutTournee(t: Pick<TourneePlan, 'km' | 'arrets'>, p: ParamsTransport, coutApprocheM = 0) {
  return round(p.cout_tournee_fixe + t.km * p.cout_tournee_km + metrageSemi(t.arrets) * coutApprocheM, 0)
}

export function alertesTournee(t: Pick<TourneePlan, 'km' | 'duree_route_min' | 'metrage' | 'poids_kg' | 'volume_m3'>, p: ParamsTransport) {
  const a: string[] = []
  if (t.metrage > p.plancher_longueur_m) a.push(`Métrage ${fmtNb(t.metrage, 2)} m > ${fmtNb(p.plancher_longueur_m, 1)} m`)
  if (t.poids_kg > p.charge_utile_kg) a.push(`Poids ${fmtNb(t.poids_kg)} kg > ${fmtNb(p.charge_utile_kg)} kg`)
  if (t.volume_m3 > p.volume_utile_m3) a.push(`Volume ${fmtNb(t.volume_m3, 1)} m³ > ${fmtNb(p.volume_utile_m3)} m³`)
  if (t.km > p.km_max) a.push(`${fmtNb(t.km)} km > ${fmtNb(p.km_max)} km`)
  if (t.duree_route_min > p.duree_route_max_min) a.push(`Route ${fmtDuree(t.duree_route_min)} > ${fmtDuree(p.duree_route_max_min)}`)
  return a
}

/**
 * Pénalité d'un arrêt dans la tournée = km évités s'il sort × coût au km
 * + part du coût fixe du porteur au prorata de son métrage.
 * Gain à l'affréter = pénalité − prix de l'affrètement.
 * Seules les livraisons sortent ; l'enlèvement qu'elles étaient seules à justifier part avec elles.
 */
export function scoresSortie(t: TourneePlan, depart: Depart, p: ParamsTransport) {
  const depot = depart.pt
  const pts = [depot, ...t.arrets.map(pt), depot]
  const circuit = (l: LatLng[]) => l.slice(1).reduce((s, x, i) => s + routeKm(l[i], x, p), 0)
  const nb = livraisons(t.arrets).length
  return t.arrets.flatMap((a, i) => {
    if (a.type === 'enlevement') return []
    const code = a.enlevement?.code
    const seulAEnlever = !!code && t.arrets.filter((x) => x.enlevement?.code === code).length === 1
    const prev = pts[i]
    const next = pts[i + 2]
    const kmEvites = seulAEnlever
      ? circuit(pts) - circuit(pts.filter((_, j) => j !== i + 1 && !(t.arrets[j - 1]?.type === 'enlevement' && t.arrets[j - 1].depot!.code === code)))
      : routeKm(prev, pt(a), p) + routeKm(pt(a), next, p) - routeKm(prev, next, p)
    const partFixe = (a.metrage / p.plancher_longueur_m) * p.cout_tournee_fixe
    const partSemi = a.via_semi ? a.metrage * depart.cout_approche_m : 0
    const cout = kmEvites * p.cout_tournee_km + partFixe + partSemi
    // Coût réellement évité si le client sort : détour + sa place dans le semi
    // d'approche (la tournée entière s'il est seul).
    const marginal = nb === 1 ? t.cout_estime : kmEvites * p.cout_tournee_km + partSemi
    const prix = prixAffretement(a, p)
    return { index: i, kmEvites: round(kmEvites, 1), partSemi: round(partSemi, 0), cout: round(cout, 0), marginal: round(marginal, 0), prix, gain: round(cout - prix, 0) }
  })
}

/**
 * Client à sortir en affrètement quand la tournée dépasse une limite :
 * pénalité ciblée sur la (les) limite(s) dépassée(s) — km évités si la
 * distance ou le temps de route dépasse, part du porteur (métrage, poids ou
 * volume, le plus contraignant) si la charge dépasse — rapportée au prix de
 * son affrètement. On sort celui dont le rapport pénalité / prix est le plus fort.
 */
export function choisirSortie(t: TourneePlan, depart: Depart, p: ParamsTransport) {
  const sc = scoresSortie(t, depart, p)
  const depKm = t.km > p.km_max || t.duree_route_min > p.duree_route_max_min
  const depCharge = t.metrage > p.plancher_longueur_m || t.poids_kg > p.charge_utile_kg || t.volume_m3 > p.volume_utile_m3
  let best = sc[0]
  let bestRatio = -Infinity
  sc.forEach((s) => {
    const a = t.arrets[s.index]
    let pen = 0
    if (depKm) pen += s.kmEvites * p.cout_tournee_km
    pen += s.partSemi
    if (depCharge) pen += Math.max(a.metrage / p.plancher_longueur_m, a.poids_kg / p.charge_utile_kg, a.volume_m3 / p.volume_utile_m3) * p.cout_tournee_fixe
    if (!depKm && !depCharge) pen = s.cout
    const ratio = pen / Math.max(1, s.prix)
    if (ratio > bestRatio) { bestRatio = ratio; best = s }
  })
  return best
}

/** Découpe angulaire (balayage autour du dépôt) en k paquets équilibrés au métrage. */
function balayage(arrets: ArretPlan[], depot: LatLng, k: number): ArretPlan[][] {
  if (k <= 1) return [arrets]
  const tri = [...arrets].sort((a, b) => Math.atan2(a.lat! - depot.lat, a.lng! - depot.lng) - Math.atan2(b.lat! - depot.lat, b.lng! - depot.lng))
  const total = tri.reduce((s, a) => s + a.metrage, 0)
  const cible = total / k
  const res: ArretPlan[][] = [[]]
  let cumul = 0
  tri.forEach((a) => {
    if (cumul >= cible * res.length && res.length < k) res.push([])
    res[res.length - 1].push(a)
    cumul += a.metrage
  })
  return res.filter((g) => g.length)
}

/**
 * Proposition pour un groupe (tag × date de livraison) :
 *   1. k porteurs = min(nb max, métrage total / plancher arrondi au-dessus) ;
 *   2. balayage angulaire, ordre de passage plus proche voisin + 2-opt ;
 *   3. tant qu'une tournée dépasse une limite (métrage, poids, volume, km,
 *      temps de route), on sort en affrètement le client dont le gain
 *      (pénalité dans la tournée − prix d'affrètement) est le plus élevé.
 *   Un BL qui dépasse à lui seul la capacité d'un porteur part en affrètement.
 */
export function proposerGroupe(cle: string, groupe: string, date: string, bls: BlTransport[], depart: Depart, p: ParamsTransport, depots: Map<string, DepotGeo>): GroupePlan {
  const depot = depart.pt
  const cam = depart.cout_approche_m
  const arrets = bls.map((b) => versArret(b, p, depart, depots))
  const nonGeo = arrets.filter((a) => a.lat == null || a.lng == null)
  const geo = arrets.filter((a) => a.lat != null && a.lng != null)
  const affretements: ArretPlan[] = []
  const horsGabarit = geo.filter((a) => a.metrage > p.plancher_longueur_m || a.poids_kg > p.charge_utile_kg || a.volume_m3 > p.volume_utile_m3)
  horsGabarit.forEach((a) => affretements.push({ ...a, prix_affretement: prixAffretement(a, p), raison_affretement: 'Dépasse à lui seul la capacité d’un porteur' }))
  const candidats = geo.filter((a) => !horsGabarit.includes(a))

  const totalMetrage = candidats.reduce((s, a) => s + a.metrage, 0)
  const k = Math.max(1, Math.min(Math.max(1, Math.floor(p.nb_porteurs_max)), Math.ceil(totalMetrage / p.plancher_longueur_m) || 1))
  const paquets = balayage(candidats, depot, k)

  const tournees: TourneePlan[] = []
  paquets.forEach((paquet, idx) => {
    let t = evaluer({ cle: `${cle}#${idx + 1}`, groupe, date_livraison: date, arrets: ordonner(paquet, depot) }, depot, p, cam)
    let garde = 0
    while (t.alertes.length && t.arrets.length > 0 && garde < 200) {
      garde += 1
      const pire = choisirSortie(t, depart, p)
      const a = t.arrets[pire.index]
      affretements.push({
        ...a,
        prix_affretement: pire.prix,
        cout_dans_tournee: pire.cout,
        gain_affretement: pire.gain,
        raison_affretement: `Pénalise la tournée de ${fmtNb(pire.cout)} € (${fmtNb(pire.kmEvites)} km + ${fmtNb(a.metrage, 2)} m${depart.relais ? ` dont ${fmtNb(pire.partSemi)} € de semi` : ''}) pour ${fmtNb(pire.prix)} € d’affrètement depuis ${a.origine_libelle} — ${t.alertes.join(', ')}`,
      })
      const reste = t.arrets.filter((_, i) => i !== pire.index)
      t = evaluer({ ...t, arrets: ordonner(reste, depot) }, depot, p, cam)
    }
    // Départ relais (GTA / GTB) : un client part en affrètement direct depuis
    // FMS dès que c'est moins cher que de l'intégrer à la tournée du relais
    // (détour + sa place dans le semi d'approche).
    while (depart.relais && t.arrets.length > 0 && garde < 400) {
      garde += 1
      const sc = scoresSortie(t, depart, p)
      const best = sc.reduce((b, x) => (x.marginal - x.prix > b.marginal - b.prix ? x : b), sc[0])
      if (!best || best.marginal - best.prix <= 0) break
      const a = t.arrets[best.index]
      affretements.push({
        ...a,
        prix_affretement: best.prix,
        cout_dans_tournee: best.marginal,
        gain_affretement: round(best.marginal - best.prix, 0),
        raison_affretement: livraisons(t.arrets).length === 1
          ? `Seul client de la tournée ${depart.libelle} : ${fmtNb(best.marginal)} € (porteur + semi) contre ${fmtNb(best.prix)} € d’affrètement depuis ${a.origine_libelle}`
          : `Intégré au départ de ${depart.libelle} : ${fmtNb(best.marginal)} € (détour ${fmtNb(best.kmEvites)} km + ${fmtNb(best.partSemi)} € de semi) contre ${fmtNb(best.prix)} € d’affrètement depuis ${a.origine_libelle}`,
      })
      t = evaluer({ ...t, arrets: ordonner(t.arrets.filter((_, i) => i !== best.index), depot) }, depot, p, cam)
    }
    if (t.arrets.length) tournees.push(t)
  })

  return { cle, groupe, depart, date_livraison: date, tournees, affretements, non_geocodes: nonGeo }
}

export type RegroupementCle = 'tag' | 'agence' | 'departement' | 'aucun'

export function cleGroupe(bl: BlTransport, mode: RegroupementCle, departs: TagDepartRow[]) {
  if (mode === 'aucun') return 'Tous les BL'
  if (mode === 'agence') return bl.agence || 'Sans agence'
  if (mode === 'departement') return bl.code_postal ? `Dépt ${String(bl.code_postal).slice(0, 2)}` : 'Sans CP'
  // Un tag de départ (GTA…) suffit : « GTA + OKSEV » roule avec « GTA ».
  const depart = tagDepart(bl.tags, departs)
  if (depart) return depart.tag
  return bl.tags && bl.tags.length ? [...bl.tags].sort().join(' + ') : 'Sans tag'
}

// --------------------------------------------------------- Polyline -------
export function decoderPolyline(str: string | null | undefined): [number, number][] {
  if (!str) return []
  let index = 0, lat = 0, lng = 0
  const coords: [number, number][] = []
  while (index < str.length) {
    let b, shift = 0, result = 0
    do { b = str.charCodeAt(index++) - 63; result |= (b & 0x1f) << shift; shift += 5 } while (b >= 0x20)
    lat += result & 1 ? ~(result >> 1) : result >> 1
    shift = 0; result = 0
    do { b = str.charCodeAt(index++) - 63; result |= (b & 0x1f) << shift; shift += 5 } while (b >= 0x20)
    lng += result & 1 ? ~(result >> 1) : result >> 1
    coords.push([lat / 1e5, lng / 1e5])
  }
  return coords
}

// ---------------------------------------------------------- Exports -------
export type TourneeExport = {
  code: string
  type: string
  date_livraison: string
  tag: string | null
  statut?: string | null
  transporteur?: string | null
  km: number | null
  duree_route_min: number | null
  metrage: number | null
  poids_kg: number | null
  volume_m3: number | null
  palettes: number | null
  commentaire?: string | null
  depot_libelle?: string
  depot_adresse?: string
  arrets: {
    ordre: number
    type_arret?: string | null
    movement_id?: number | null
    /** Lieu de chargement du BL quand ce n'est pas le départ de la tournée. */
    enlevement_libelle?: string | null
    enlevement_adresse?: string | null
    bl_reference: string | null
    cdc_references: string | null
    numero_client: string | null
    client_nom: string | null
    adresse: string | null
    code_postal: string | null
    ville: string | null
    adresse_differente?: boolean | null
    poids_kg: number | null
    volume_m3: number | null
    palettes: number | null
    metrage: number | null
    consigne_livraison: string | null
    dimensionnement: string | null
    contact_nom: string | null
    contact_tel: string | null
    date_demandee: string | null
    km_depuis_prec?: number | null
    rdv_date?: string | null
    rdv_heure_debut?: string | null
    rdv_heure_fin?: string | null
  }[]
}

function titreType(t: string) {
  return t === 'affretement' ? 'Affrètement' : 'Tournée'
}

/** Contenu BLG d'un BL pour sa fiche (RPC get_transport_fiches / transport_portail_fiches). */
export type FicheBl = {
  cree_le: string | null; date_enlevement: string | null; client_nom: string | null; agence: string | null; commentaire_public: string | null
  lignes: {
    reference: string | null; designation: string | null; cdc: string | null; depot: string | null; quantite: number; qte_commandee: number | null
    poids_kg: number; volume_m3: number; longueur_m: number | null; largeur_m: number | null; hauteur_m: number | null
  }[]
}

const estEnlevement = (a: { type_arret?: string | null }) => a.type_arret === 'enlevement'

/** La police du PDF ne connaît que le latin étendu : espaces fines et symboles remplacés. */
const pdfTxt = (v: string | null | undefined) => String(v ?? '')
  .replace(/[\u2000-\u200a\u202f\u00a0\t]/g, ' ').replace(/≥/g, '>=').replace(/≤/g, '<=').replace(/≈/g, '~').replace(/Ф|⌀/g, 'Ø').replace(/[−‑]/g, '-')
  .replace(/[^\n\x20-\x7e\u00a1-\u00ff–—‘’“”•…€œŒ]/g, '')
const pdfNb = (v: number | null | undefined, dec = 0) => pdfTxt(fmtNb(v, dec))

/** PDF transporteur : synthèse de la tournée, puis une fiche à faire signer par BL. */
export async function exporterPdf(t: TourneeExport, fiches: Record<string, FicheBl>) {
  const nb = pdfNb
  const [{ default: jsPDF }, { default: autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')])
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' })
  const livs = t.arrets.filter((a) => !estEnlevement(a))
  const edite = new Date().toLocaleString('fr-FR')
  const W = doc.internal.pageSize.getWidth()
  doc.setFillColor(11, 18, 32)
  doc.rect(0, 0, W, 22, 'F')
  doc.setTextColor(245, 243, 236)
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(16)
  doc.text(`${titreType(t.type)} ${t.code}`, 10, 10)
  doc.setFontSize(10)
  doc.setFont('helvetica', 'normal')
  doc.text(pdfTxt(`CEGECLIM — départ ${t.depot_libelle || 'FMS'} — livraison du ${fmtDate(t.date_livraison)}${t.tag ? ` — ${t.tag}` : ''}`), 10, 17)
  doc.text(`Édité le ${edite}`, W - 10, 17, { align: 'right' })

  doc.setTextColor(17, 24, 32)
  doc.setFontSize(10)
  const nbEnl = t.arrets.length - livs.length
  const lignes = [
    `Transporteur : ${t.transporteur || 'à affecter'}`,
    `Départ : ${t.depot_adresse || t.depot_libelle || 'FMS'}`,
    `${livs.length} BL à livrer${nbEnl ? ` — ${nbEnl} enlèvement(s) en agence` : ''} — ${nb(t.km)} km — route ${fmtDuree(t.duree_route_min)} — ${nb(t.metrage, 2)} m de plancher — ${nb(t.palettes, 2)} pal. — ${nb(t.poids_kg)} kg — ${nb(t.volume_m3, 2)} m³`,
  ]
  if (t.commentaire) lignes.push(`Commentaire : ${t.commentaire}`)
  let y = 30
  lignes.forEach((l) => {
    const morceaux = doc.splitTextToSize(pdfTxt(l), W - 20) as string[]
    doc.text(morceaux, 10, y)
    y += morceaux.length * 5
  })

  autoTable(doc, {
    startY: y + 2,
    margin: { left: 10, right: 10 },
    head: [['#', 'BL / CDC', 'Client', 'Adresse', 'Contact', 'Chargement', 'Consigne', 'Date demandée', 'RDV']],
    body: t.arrets.map((a) => [
      String(a.ordre),
      estEnlevement(a) ? 'ENLÈVEMENT' : `${a.bl_reference || ''}\n${a.cdc_references || ''}`,
      `${a.client_nom || ''}\n${a.numero_client || ''}`,
      `${a.adresse || ''}${a.adresse_differente ? '\n(adresse différente du client)' : ''}`,
      `${a.contact_nom || ''}\n${a.contact_tel || ''}`,
      estEnlevement(a) ? '' : `${nb(a.palettes, 2)} pal. · ${nb(a.metrage, 2)} m\n${nb(a.poids_kg)} kg · ${nb(a.volume_m3, 2)} m³${a.dimensionnement ? `\n${a.dimensionnement}` : ''}${a.enlevement_libelle ? `\nChargé à ${a.enlevement_libelle}` : ''}`,
      a.consigne_livraison || '',
      fmtDate(a.date_demandee),
      rdvTexte(a),
    ].map(pdfTxt)),
    styles: { fontSize: 8, cellPadding: 1.6, valign: 'top' },
    headStyles: { fillColor: [166, 161, 129], textColor: [11, 18, 32], fontStyle: 'bold' },
    columnStyles: { 0: { cellWidth: 7 }, 1: { cellWidth: 26 }, 2: { cellWidth: 36 }, 3: { cellWidth: 52 }, 4: { cellWidth: 30 }, 5: { cellWidth: 36 }, 6: { cellWidth: 46 }, 7: { cellWidth: 20 }, 8: { cellWidth: 24 } },
    alternateRowStyles: { fillColor: [245, 243, 236] },
    didParseCell: (d) => {
      if (d.section === 'body' && estEnlevement(t.arrets[d.row.index])) { d.cell.styles.fillColor = [220, 231, 245]; d.cell.styles.fontStyle = 'bold' }
    },
  })

  livs.forEach((a) => ficheBl(doc, autoTable, t, a, fiches[String(a.movement_id)], edite))

  const pages = doc.getNumberOfPages()
  for (let i = 1; i <= pages; i += 1) {
    doc.setPage(i)
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(8)
    doc.setTextColor(120)
    doc.text(`${t.code} — page ${i}/${pages}`, doc.internal.pageSize.getWidth() - 10, doc.internal.pageSize.getHeight() - 5, { align: 'right' })
  }
  doc.save(`${t.code}.pdf`)
}

const rdvTexte = (a: TourneeExport['arrets'][number]) => (a.rdv_date ? `${fmtDate(a.rdv_date)} ${fmtHeure(a.rdv_heure_debut)}${a.rdv_heure_fin ? `–${fmtHeure(a.rdv_heure_fin)}` : ''}`.trim() : '')

/** Fiche d'un BL (A4 portrait) : même contenu que la fenêtre « Détail du BL », puis émargement type CMR. */
function ficheBl(doc: import('jspdf').jsPDF, autoTable: typeof import('jspdf-autotable').default, t: TourneeExport, a: TourneeExport['arrets'][number], f: FicheBl | undefined, edite: string) {
  doc.addPage('a4', 'portrait')
  const W = doc.internal.pageSize.getWidth()
  const H = doc.internal.pageSize.getHeight()
  const G = 10
  const L = W - 2 * G
  const encre = () => doc.setTextColor(17, 24, 32)
  const gris = () => doc.setTextColor(107, 102, 86)

  doc.setFillColor(11, 18, 32)
  doc.rect(0, 0, W, 20, 'F')
  doc.setTextColor(245, 243, 236)
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(15)
  doc.text(pdfTxt(`BL ${a.bl_reference || ''}`), G, 9)
  doc.setFontSize(10)
  doc.text(`${titreType(t.type)} ${t.code}`, W - G, 9, { align: 'right' })
  doc.setFont('helvetica', 'normal')
  doc.text(pdfTxt([a.numero_client, f?.client_nom || a.client_nom].filter(Boolean).join(' ')).slice(0, 70), G, 15.5)
  doc.setFontSize(8)
  doc.text(`Arrêt ${a.ordre}/${t.arrets.length} — édité le ${edite}`, W - G, 15.5, { align: 'right' })

  // Informations : 4 colonnes, comme à l'écran
  let y = 27
  const quart = L / 4
  const pageDebut = doc.getNumberOfPages()
  const rangee = (cases: { l: string; v: string | null | undefined; n?: number; gras?: boolean }[]) => {
    let x = G
    let h = 0
    cases.forEach((c) => {
      const larg = quart * (c.n || 1)
      gris()
      doc.setFont('helvetica', 'normal')
      doc.setFontSize(7.5)
      doc.text(pdfTxt(c.l), x, y)
      encre()
      doc.setFont('helvetica', c.gras ? 'bold' : 'normal')
      doc.setFontSize(9.5)
      const txt = doc.splitTextToSize(pdfTxt(c.v) || '—', larg - 3) as string[]
      doc.text(txt, x, y + 4.5)
      h = Math.max(h, txt.length * 4.1)
      x += larg
    })
    y += h + 6.5
  }
  rangee([
    { l: 'Livraison planifiée', v: fmtDate(t.date_livraison), gras: true }, { l: 'Livraison demandée', v: fmtDate(a.date_demandee) },
    { l: 'Créé le', v: fmtDate(f?.cree_le) }, { l: 'Enlèvement', v: fmtDate(f?.date_enlevement) },
  ])
  rangee([
    { l: `Adresse de livraison${a.adresse_differente ? ' (différente de l’adresse client)' : ''}`, v: [a.client_nom, a.adresse].filter(Boolean).join('\n'), n: 2, gras: true },
    { l: 'Lieu de chargement', v: a.enlevement_libelle ? [a.enlevement_libelle, a.enlevement_adresse].filter(Boolean).join('\n') : [t.depot_libelle || 'FMS', t.depot_adresse].filter(Boolean).join('\n'), n: 2 },
  ])
  rangee([
    { l: 'Contact', v: [a.contact_nom, a.contact_tel].filter(Boolean).join('\n'), n: 2 }, { l: 'Agence', v: f?.agence }, { l: 'Transporteur', v: t.transporteur },
  ])
  rangee([
    { l: 'Palettes / plancher', v: `${pdfNb(a.palettes, 2)} pal. · ${pdfNb(a.metrage, 2)} m`, gras: true }, { l: 'Poids / volume', v: `${pdfNb(a.poids_kg)} kg · ${pdfNb(a.volume_m3, 2)} m³` },
    { l: 'Commandes (CDC)', v: a.cdc_references }, { l: 'RDV', v: rdvTexte(a), gras: true },
  ])

  const notes = [['Consigne de livraison', a.consigne_livraison], ['Dimensionnement palettes', a.dimensionnement], ['Commentaire du BL', f?.commentaire_public]]
    .filter(([, v]) => v).flatMap(([l, v]) => { doc.setFontSize(9.5); return doc.splitTextToSize(pdfTxt(`${l} : ${v}`), L - 6) as string[] })
  if (notes.length) {
    doc.setFillColor(250, 249, 245)
    doc.rect(G, y - 3, L, notes.length * 4.6 + 4, 'F')
    encre()
    doc.setFont('helvetica', 'normal')
    doc.text(notes, G + 3, y + 1.5, { lineHeightFactor: 1.37 })
    y += notes.length * 4.6 + 5
  }

  y += 3
  encre()
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(10.5)
  doc.text(f ? `Articles (${f.lignes.length} ligne${f.lignes.length > 1 ? 's' : ''})` : 'Articles : détail indisponible à l’édition', G, y)
  if (f?.lignes.length) {
    autoTable(doc, {
      startY: y + 2,
      margin: { left: G, right: G, top: 14, bottom: 14 },
      head: [['Référence', 'Désignation', 'Qté', 'Qté CDC', 'Poids', 'Volume', 'L × l × h (m)', 'Dépôt']],
      body: f.lignes.map((l) => [
        l.reference || '—', l.designation || '', Number(l.quantite).toLocaleString('fr-FR'), l.qte_commandee == null ? '' : Number(l.qte_commandee).toLocaleString('fr-FR'),
        `${fmtNb(l.poids_kg, 1)} kg`, `${fmtNb(l.volume_m3, 2)} m³`, l.longueur_m && l.largeur_m && l.hauteur_m ? [l.longueur_m, l.largeur_m, l.hauteur_m].map((x) => fmtNb(x, 2)).join(' × ') : '', l.depot || '',
      ].map(pdfTxt)),
      styles: { fontSize: 8, cellPadding: 1.5, valign: 'top' },
      headStyles: { fillColor: [166, 161, 129], textColor: [11, 18, 32], fontStyle: 'bold' },
      columnStyles: { 0: { cellWidth: 32, fontStyle: 'bold' }, 2: { cellWidth: 11, halign: 'right', fontStyle: 'bold' }, 3: { cellWidth: 11, halign: 'right' }, 4: { cellWidth: 17, halign: 'right' }, 5: { cellWidth: 17, halign: 'right' }, 6: { cellWidth: 28 }, 7: { cellWidth: 20 } },
      alternateRowStyles: { fillColor: [250, 249, 245] },
      didParseCell: (d) => { if (d.section === 'head' && d.column.index >= 2 && d.column.index <= 5) d.cell.styles.halign = 'right' },
    })
    y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY
  }

  // Émargement en bas de la dernière page du BL (page suivante si la liste d'articles descend trop bas)
  const haut = 74
  let ys = H - 11 - haut
  if (y + 4 > ys) { doc.addPage('a4', 'portrait'); ys = H - 11 - haut }
  // Rappel du BL sur ses pages de suite
  encre()
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(10)
  for (let i = pageDebut + 1; i <= doc.getNumberOfPages(); i += 1) {
    doc.setPage(i)
    doc.text(pdfTxt(`BL ${a.bl_reference || ''} (suite) — ${t.code}`), G, 9)
  }
  doc.setDrawColor(11, 18, 32)
  doc.setLineWidth(0.3)
  doc.rect(G, ys, L, 16)
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(8.5)
  doc.text('Réserves à la livraison (colis manquants, avaries : à préciser et à motiver)', G + 2, ys + 4)
  const larg = L / 3
  const cadres = [
    ['1. Expéditeur', 'Marchandise remise au transporteur'], ['2. Transporteur', 'Marchandise prise en charge'], ['3. Destinataire', 'Marchandise reçue'],
  ]
  cadres.forEach(([titre, sous], i) => {
    const x = G + i * larg
    const yc = ys + 16
    doc.setFillColor(237, 234, 225)
    doc.rect(x, yc, larg, 10, 'F')
    doc.rect(x, yc, larg, haut - 16)
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(9)
    doc.text(titre, x + 2, yc + 4)
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(7.5)
    doc.text(sous, x + 2, yc + 8)
    doc.setFontSize(8.5)
    doc.text('Nom :', x + 2, yc + 16)
    doc.text('Date :        /        /', x + 2, yc + 23)
    doc.text('Heure :        h', x + 2, yc + 30)
    doc.text('Signature et cachet :', x + 2, yc + 37)
    doc.setDrawColor(180)
    doc.line(x + 13, yc + 16.5, x + larg - 3, yc + 16.5)
    doc.setDrawColor(11, 18, 32)
  })
}

export async function exporterExcel(t: TourneeExport) {
  const { default: ExcelJS } = await import('exceljs')
  const wb = new ExcelJS.Workbook()
  wb.creator = 'Compagnon CEGECLIM'
  const ws = wb.addWorksheet(t.code.slice(0, 31), { pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9 } })
  const marine = 'FF0B1220'
  const sauge = 'FFA6A181'
  const creme = 'FFF5F3EC'

  ws.mergeCells('A1:P1')
  ws.getCell('A1').value = `${titreType(t.type)} ${t.code} — livraison du ${fmtDate(t.date_livraison)}${t.tag ? ` — ${t.tag}` : ''}`
  ws.getCell('A1').font = { bold: true, size: 14, color: { argb: creme } }
  ws.getCell('A1').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: marine } }
  ws.getRow(1).height = 24
  const infos: [string, string | number | null][] = [
    ['Transporteur', t.transporteur || 'à affecter'],
    ['Départ / enlèvement', `${t.depot_libelle || 'FMS'} — ${t.depot_adresse || ''}`],
    ['BL à livrer', t.arrets.filter((a) => !estEnlevement(a)).length],
    ['Distance (km)', t.km],
    ['Temps de route', fmtDuree(t.duree_route_min)],
    ['Métrage plancher (m)', t.metrage],
    ['Palettes', t.palettes],
    ['Poids (kg)', t.poids_kg],
    ['Volume (m³)', t.volume_m3],
    ['Commentaire', t.commentaire || ''],
  ]
  infos.forEach(([k, v], i) => {
    const r = ws.getRow(3 + i)
    r.getCell(1).value = k
    r.getCell(1).font = { bold: true }
    r.getCell(2).value = v as never
    ws.mergeCells(3 + i, 2, 3 + i, 8)
  })
  const debut = 3 + infos.length + 1
  const entetes = ['Ordre', 'Arrêt', 'BL', 'CDC', 'N° client', 'Client', 'Adresse', 'CP', 'Ville', 'Adresse différente', 'Contact', 'Téléphone', 'Palettes', 'Métrage (m)', 'Poids (kg)', 'Volume (m³)', 'Dimensionnement', 'Consigne de livraison', 'Date demandée', 'Km depuis préc.', 'RDV date', 'RDV début', 'RDV fin', 'Chargement à']
  const h = ws.getRow(debut)
  entetes.forEach((e, i) => {
    const c = h.getCell(i + 1)
    c.value = e
    c.font = { bold: true, color: { argb: marine } }
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: sauge } }
    c.alignment = { vertical: 'middle', wrapText: true }
    c.border = { bottom: { style: 'thin' } }
  })
  h.height = 30
  t.arrets.forEach((a, i) => {
    const r = ws.getRow(debut + 1 + i)
    const vals = [a.ordre, estEnlevement(a) ? 'Enlèvement' : 'Livraison', a.bl_reference, a.cdc_references, a.numero_client, a.client_nom, a.adresse, a.code_postal, a.ville, a.adresse_differente ? 'Oui' : 'Non', a.contact_nom, a.contact_tel, a.palettes, a.metrage, a.poids_kg, a.volume_m3, a.dimensionnement, a.consigne_livraison, a.date_demandee ? new Date(`${String(a.date_demandee).slice(0, 10)}T12:00:00`) : null, a.km_depuis_prec ?? null, a.rdv_date ? new Date(`${String(a.rdv_date).slice(0, 10)}T12:00:00`) : null, fmtHeure(a.rdv_heure_debut), fmtHeure(a.rdv_heure_fin), estEnlevement(a) ? '' : [a.enlevement_libelle || t.depot_libelle || 'FMS', a.enlevement_adresse].filter(Boolean).join(' — ')]
    vals.forEach((v, j) => {
      const c = r.getCell(j + 1)
      c.value = (v ?? '') as never
      c.alignment = { vertical: 'top', wrapText: true }
      if (i % 2 === 1) c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: creme } }
    })
    r.getCell(19).numFmt = 'dd/mm/yyyy'
    r.getCell(21).numFmt = 'dd/mm/yyyy'
    ;[13, 14, 16].forEach((j) => { r.getCell(j).numFmt = '0.00' })
    r.getCell(15).numFmt = '#,##0'
  })
  const largeurs = [7, 11, 12, 14, 11, 26, 36, 8, 18, 10, 20, 16, 9, 10, 10, 10, 24, 34, 12, 10, 12, 9, 9, 34]
  largeurs.forEach((w, i) => { ws.getColumn(i + 1).width = w })
  ws.views = [{ state: 'frozen', ySplit: debut }]
  ws.autoFilter = { from: { row: debut, column: 1 }, to: { row: debut, column: entetes.length } }
  const buf = await wb.xlsx.writeBuffer()
  const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
  const url = URL.createObjectURL(blob)
  const lien = document.createElement('a')
  lien.href = url
  lien.download = `${t.code}.xlsx`
  lien.click()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}

export const STATUTS_TOURNEE: Record<string, { label: string; court: string; bg: string; fg: string }> = {
  validee: { label: 'Validée', court: 'Validée', bg: '#E7E4D8', fg: '#3E3B2E' },
  envoyee: { label: 'Envoyée au transporteur', court: 'Envoyée', bg: '#DCE7F5', fg: '#1D4E89' },
  acceptee: { label: 'Acceptée — RDV en cours', court: 'Acceptée', bg: '#E9E0F4', fg: '#5A3F86' },
  refusee: { label: 'Refusée par le transporteur', court: 'Refusée', bg: '#F6DCD0', fg: '#8B3A1C' },
  rdv_complets: { label: 'RDV complets', court: 'RDV OK', bg: '#DDEFD3', fg: '#3D6B21' },
  realisee: { label: 'Réalisée', court: 'Réalisée', bg: '#D6E8E2', fg: '#1F5A46' },
  annulee: { label: 'Annulée', court: 'Annulée', bg: '#EEEEEE', fg: '#777777' },
}
