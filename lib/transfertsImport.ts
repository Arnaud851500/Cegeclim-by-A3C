/**
 * lib/transfertsImport.ts — lecture des mouvements de transfert SAGE (07/12/2026)
 * ---------------------------------------------------------------------------
 * Utilisé par l'écran « Contrôle des transferts agence » (app/stock/controle-transferts).
 *   - lirePdfTransfert : PDF SAGE « Mouvement de transfert » lu en texte (pdf.js), sans IA :
 *     en-tête (n° de mouvement, référence, date, dépôt d'origine, dépôt destination) et lignes
 *     « Référence  Désignation  Qtés ». SAGE imprime chaque article deux fois (sortie −Q du
 *     dépôt d'origine, entrée +Q dans le dépôt destination) : seules les lignes positives
 *     sont gardées ;
 *   - PDF scanné (sans texte) ou capture d'écran / photo : image JPEG envoyée à
 *     /api/stock/transferts/lire (lecture IA, mêmes champs) ;
 *   - texteVersLignes : liste collée « REF QTE » (tabulation, espace ou point-virgule).
 */

export const PDF_JS_URL = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js'
export const PDF_WORKER_URL = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js'

const MAX_PX = 2400

export type EnteteTransfert = {
  numero: string
  reference: string
  date: string
  depot_origine: string
  depot_destination: string
}

export type LigneTransfert = { ref: string; designation: string; qte: number }

export type TransfertLu = {
  source: string
  entete: EnteteTransfert
  lignes: LigneTransfert[]
  /** Lignes négatives ignorées (sorties du dépôt d'origine). */
  nbNegatives: number
}

const ENTETE_VIDE: EnteteTransfert = { numero: '', reference: '', date: '', depot_origine: '', depot_destination: '' }

/* eslint-disable @typescript-eslint/no-explicit-any -- objets pdf.js non typés (bibliothèque chargée par CDN) */
async function chargerPdfJs(): Promise<any> {
  const w = window as any
  if (!w.pdfjsLib) {
    await new Promise<void>((resolve, reject) => {
      const existant = document.querySelector(`script[src="${PDF_JS_URL}"]`) as HTMLScriptElement | null
      const s = existant || document.createElement('script')
      s.addEventListener('load', () => resolve())
      s.addEventListener('error', () => reject(new Error('Lecteur PDF indisponible (connexion à cdnjs).')))
      if (!existant) {
        s.src = PDF_JS_URL
        document.head.appendChild(s)
      } else if (w.pdfjsLib) resolve()
    })
  }
  for (let i = 0; i < 40 && !w.pdfjsLib; i++) await new Promise((r) => setTimeout(r, 100))
  if (!w.pdfjsLib) throw new Error('Lecteur PDF indisponible.')
  w.pdfjsLib.GlobalWorkerOptions.workerSrc = PDF_WORKER_URL
  return w.pdfjsLib
}

type Item = { s: string; x: number; y: number }
type Rangee = { y: number; items: Item[]; texte: string }

/** Regroupe les morceaux de texte d'une page en rangées (même hauteur à 3 points près). */
function enRangees(items: Item[]): Rangee[] {
  const tri = [...items].filter((i) => i.s.trim()).sort((a, b) => b.y - a.y || a.x - b.x)
  const out: Rangee[] = []
  for (const it of tri) {
    const r = out.find((x) => Math.abs(x.y - it.y) <= 3)
    if (r) r.items.push(it)
    else out.push({ y: it.y, items: [it], texte: '' })
  }
  for (const r of out) {
    r.items.sort((a, b) => a.x - b.x)
    r.texte = r.items.map((i) => i.s.trim()).join(' ').replace(/\s+/g, ' ').trim()
  }
  return out.sort((a, b) => b.y - a.y)
}

export function nombreFr(v: string): number | null {
  const t = String(v).replace(/[\s\u00a0\u202f]/g, '').replace(',', '.')
  if (!/^-?\d+(\.\d+)?$/.test(t)) return null
  const n = Number(t)
  return Number.isFinite(n) ? n : null
}

/** Repli sans positions : quantité en fin de rangée, séparateur de milliers = espace par groupes de 3. */
const LIGNE_RE = /^(\S+)\s+(.*?)\s+(-?\d{1,3}(?:[\s\u00a0\u202f]\d{3})*,\d+)$/
const QTE_RE = /^-?\d{1,3}(?:[\s\u00a0\u202f]?\d{3})*,\d+$/

/**
 * Ligne d'article : 1er morceau = référence, dernier morceau = quantité (colonne « Qtés »,
 * imprimée à part par SAGE), le reste = désignation. Évite de coller à la quantité un nombre
 * de fin de désignation (« … ADR3480 », « … CUL250 »).
 */
function lireLigne(r: Rangee): LigneTransfert | null {
  const its = r.items.map((i) => i.s.trim()).filter(Boolean)
  if (its.length >= 2 && QTE_RE.test(its[its.length - 1])) {
    const premier = its[0].split(/\s+/)[0]
    const qte = nombreFr(its[its.length - 1])
    const designation = [its[0].slice(premier.length), ...its.slice(1, -1)].join(' ').replace(/\s+/g, ' ').trim()
    if (qte !== null && premier) return { ref: premier.toUpperCase(), designation, qte }
  }
  const m = LIGNE_RE.exec(r.texte)
  if (!m) return null
  const qte = nombreFr(m[3])
  return qte === null ? null : { ref: m[1].toUpperCase(), designation: m[2].trim(), qte }
}

const LIBELLES_ENTETE: [keyof EnteteTransfert, RegExp][] = [
  ['numero', /^n°\s*de\s*mouvement$/i],
  ['reference', /^référence$/i],
  ['date', /^date$/i],
  ['depot_origine', /^dépôt\s*d.origine$/i],
  ['depot_destination', /^dépôt\s*destination$/i],
]

/** En-tête : rangée des libellés puis rangée des valeurs, rapprochées par colonne (abscisse). */
function lireEntete(rangees: Rangee[]): EnteteTransfert {
  const e = { ...ENTETE_VIDE }
  const k = rangees.findIndex((r) => /n°\s*de\s*mouvement/i.test(r.texte))
  if (k < 0 || k + 1 >= rangees.length) return e
  const libelles = rangees[k].items
    .map((it) => ({ it, cle: LIBELLES_ENTETE.find(([, re]) => re.test(it.s.trim()))?.[0] }))
    .filter((x): x is { it: Item; cle: keyof EnteteTransfert } => Boolean(x.cle))
  if (!libelles.length) return e
  for (const v of rangees[k + 1].items) {
    let best = libelles[0]
    for (const l of libelles) if (Math.abs(l.it.x - v.x) < Math.abs(best.it.x - v.x)) best = l
    e[best.cle] = `${e[best.cle]} ${v.s.trim()}`.trim()
  }
  return e
}

/** Lignes positives, regroupées par référence (ordre du document). */
function garderPositives(brutes: LigneTransfert[]): { lignes: LigneTransfert[]; nbNegatives: number } {
  const m = new Map<string, LigneTransfert>()
  let nbNegatives = 0
  for (const l of brutes) {
    if (!(l.qte > 0)) {
      nbNegatives++
      continue
    }
    const cur = m.get(l.ref)
    if (cur) cur.qte += l.qte
    else m.set(l.ref, { ...l })
  }
  return { lignes: Array.from(m.values()), nbNegatives }
}

/**
 * Lecture texte d'un PDF SAGE. Renvoie null si le PDF n'a pas de texte exploitable
 * (scan) : l'écran passe alors par la lecture IA des pages en image.
 */
export async function lirePdfTransfert(f: File): Promise<TransfertLu | null> {
  const pdfjsLib = await chargerPdfJs()
  const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(await f.arrayBuffer()) }).promise
  let entete = { ...ENTETE_VIDE }
  const brutes: LigneTransfert[] = []
  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p)
    const tc = await page.getTextContent()
    const items: Item[] = (tc.items as any[])
      .filter((i) => typeof i?.str === 'string')
      .map((i) => ({ s: String(i.str), x: Number(i.transform?.[4] ?? 0), y: Number(i.transform?.[5] ?? 0) }))
    const rangees = enRangees(items)
    if (!entete.numero) {
      const e = lireEntete(rangees)
      if (e.numero || e.depot_destination) entete = e
    }
    for (const r of rangees) {
      if (/^(référence|total|©)/i.test(r.texte)) continue
      const l = lireLigne(r)
      if (!l || !/[A-Z0-9]/.test(l.ref) || l.ref.length > 40) continue
      brutes.push(l)
    }
  }
  if (!brutes.length) return null
  const { lignes, nbNegatives } = garderPositives(brutes)
  return { source: f.name, entete, lignes, nbNegatives }
}

function canvasVersJpeg(canvas: HTMLCanvasElement): string {
  return canvas.toDataURL('image/jpeg', 0.88)
}

export async function imageVersDataUrl(fichier: File | Blob, nom = 'image'): Promise<string> {
  const url = URL.createObjectURL(fichier)
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image()
      i.onload = () => resolve(i)
      i.onerror = () => reject(new Error(`${nom} : image illisible.`))
      i.src = url
    })
    const k = Math.min(1, MAX_PX / Math.max(img.width, img.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(img.width * k)
    canvas.height = Math.round(img.height * k)
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error(`${nom} : image illisible.`)
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    return canvasVersJpeg(canvas)
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** Pages d'un PDF scanné rendues en images JPEG. */
export async function pdfEnImages(f: File): Promise<string[]> {
  const pdfjsLib = await chargerPdfJs()
  const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(await f.arrayBuffer()) }).promise
  const out: string[] = []
  for (let p = 1; p <= Math.min(pdf.numPages, 6); p++) {
    const page = await pdf.getPage(p)
    const v1 = page.getViewport({ scale: 1 })
    const vp = page.getViewport({ scale: MAX_PX / Math.max(v1.width, v1.height) })
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(vp.width)
    canvas.height = Math.round(vp.height)
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Rendu PDF impossible.')
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    await page.render({ canvasContext: ctx, viewport: vp }).promise
    out.push(canvasVersJpeg(canvas))
  }
  return out
}
/* eslint-enable @typescript-eslint/no-explicit-any */

/** Lecture IA d'images (captures, photos, PDF scanné) : une image par appel, assemblées. */
export async function lireImagesTransfert(images: string[], source: string): Promise<TransfertLu> {
  let entete = { ...ENTETE_VIDE }
  const brutes: LigneTransfert[] = []
  for (let k = 0; k < images.length; k++) {
    let json: { entete?: Partial<EnteteTransfert>; lignes?: LigneTransfert[]; error?: string } | null = null
    try {
      const res = await fetch('/api/stock/transferts/lire', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ image: images[k] }),
      })
      json = await res.json().catch(() => null)
      if (!res.ok) throw new Error(json?.error || `lecture impossible (${res.status})`)
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e)
      throw new Error(`${images.length > 1 ? `Image ${k + 1} : ` : ''}${/failed to fetch|load failed|network/i.test(m) ? 'connexion au serveur interrompue.' : m}`)
    }
    const e = json?.entete || {}
    if (!entete.numero && (e.numero || e.depot_destination)) entete = { ...ENTETE_VIDE, ...e } as EnteteTransfert
    for (const l of json?.lignes || []) brutes.push({ ref: String(l.ref || '').toUpperCase(), designation: String(l.designation || ''), qte: Number(l.qte) })
  }
  const { lignes, nbNegatives } = garderPositives(brutes.filter((l) => l.ref && Number.isFinite(l.qte)))
  return { source, entete, lignes, nbNegatives }
}

/** Liste collée « REF QTE » (une ligne par article ; quantité absente = 1 ; lignes négatives ignorées). */
export function texteVersLignes(texte: string): LigneTransfert[] {
  const brutes: LigneTransfert[] = []
  for (const brut of texte.split(/\r?\n/)) {
    const l = brut.trim()
    if (!l) continue
    const parts = l.split(/[\t;]+|\s{2,}|\s+(?=-?\d+(?:[.,]\d+)?\s*$)/).map((x) => x.trim()).filter(Boolean)
    const ref = (parts[0] || '').toUpperCase().replace(/\s+/g, '')
    if (!ref) continue
    const q = parts.length > 1 ? nombreFr(parts[parts.length - 1]) : 1
    brutes.push({ ref, designation: '', qte: q ?? 1 })
  }
  return garderPositives(brutes).lignes
}

/** Rapproche le dépôt destination lu (« TRANSIT ANGOULEME C », tronqué) d'un dépôt agence. */
export function depotAgenceDepuisLibelle<T extends { code: string; depot: string; transit_depot: string | null }>(libelle: string, depots: T[]): T | null {
  const norm = (s: string) => s.toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim()
  const lu = norm(libelle)
  if (!lu) return null
  const sansTransit = lu.replace(/^TRANSIT\s+/, '')
  for (const d of depots) {
    const n = norm(d.depot)
    if (n === lu || n === sansTransit) return d
    if (d.transit_depot && norm(d.transit_depot) === lu) return d
  }
  // Libellé tronqué par l'impression SAGE : préfixe du nom du dépôt.
  const candidats = depots.filter((d) => {
    const n = norm(d.depot)
    const t = d.transit_depot ? norm(d.transit_depot) : ''
    return (sansTransit.length >= 3 && n.startsWith(sansTransit)) || (t && lu.length >= 10 && t.startsWith(lu))
  })
  return candidats.length === 1 ? candidats[0] : null
}
