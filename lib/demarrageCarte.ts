// ============================================================================
// lib/demarrageCarte.ts — Carte « Quand ça coince » du démarrage BLG (10/12/2026)
// ----------------------------------------------------------------------------
// Construit le dessin (SVG crayonné) affiché en plein écran par
// /demarrage-blg/carte et imprimable sur une page A4 paysage :
//   - à gauche, la Nouvelle-Aquitaine avec les 11 agences, les prénoms des
//     équipes Cegeclim (bleu) et BLG (doré), l'interlocuteur support démarrage
//     souligné, les flèches vers les interlocuteurs à distance ;
//   - à droite, l'annuaire « Qui appeler ? » : numéros saisis à l'écran par
//     les éditeurs (table demarrage_carte_telephones, un numéro par
//     interlocuteur), passés à construireCarteQuandCaCoince(tels) ;
//   - dessous, les 4 marches de gauche à droite et les pavés « Pas bloquant »
//     (sous les marches 1-2) et « Bloquant » (sous la marche 3).
// ÉVOLUTION (11/12/2026) : textes agrandis (carte recadrée à gauche, annuaire
// et marches plus larges), numéros de téléphone modifiables à l'écran.
// Texte fixe écrit ici ; numéros saisis : tout est échappé par esc().
// Le soulignement des interlocuteurs est tracé par le composant après le
// chargement de la police (mesure du texte) : voir soulignerInterlocuteurs().
// ============================================================================

export type AgenceCarte = {
  /** Nom de l'agence. */
  c: string
  lon: number
  lat: number
  /** Prénom présent de l'équipe projet Cegeclim. */
  p?: string
  /** Prénom présent de l'équipe BLG. */
  b?: string
  /** Interlocuteur support démarrage. */
  r: string
  /** Agence de l'interlocuteur quand il suit l'agence à distance. */
  from?: string
  /** Prénoms l'un sous l'autre (lisibilité). */
  stack?: boolean
  /** Position de l'étiquette par rapport au point. */
  lx: number
  ly: number
  an: 'start' | 'middle' | 'end'
}

export const AGENCES_CARTE: AgenceCarte[] = [
  { c: 'Anglet', lon: -1.52, lat: 43.48, p: 'Laure', b: 'Marine', r: 'Laure', stack: true, lx: -16, ly: -14, an: 'end' },
  { c: 'Pau', lon: -0.37, lat: 43.3, p: 'Lucie', b: 'Cédric', r: 'Cédric', lx: 16, ly: -2, an: 'start' },
  { c: 'Dax', lon: -1.05, lat: 43.71, r: 'Laure', from: 'Anglet', lx: 16, ly: -6, an: 'start' },
  { c: 'Marmande', lon: 0.16, lat: 44.5, r: 'Arnaud', from: 'Brive', lx: 16, ly: 4, an: 'start' },
  { c: 'Arcachon', lon: -1.17, lat: 44.66, r: 'Melissa', from: 'Artigues', lx: 8, ly: 36, an: 'start' },
  { c: 'Mérignac', lon: -0.74, lat: 44.84, b: 'Geoffrey', r: 'Geoffrey', lx: -14, ly: -24, an: 'end' },
  { c: 'Artigues', lon: -0.4, lat: 44.86, p: 'Marie-Laure', b: 'Melissa', r: 'Marie-Laure', stack: true, lx: 16, ly: -2, an: 'start' },
  { c: 'Brive', lon: 1.53, lat: 45.16, p: 'Arnaud', r: 'Arnaud', lx: 16, ly: -2, an: 'start' },
  { c: 'Angoulême', lon: 0.16, lat: 45.65, b: 'Florence', r: 'Florence', lx: 16, ly: -2, an: 'start' },
  { c: 'La Rochelle', lon: -1.15, lat: 46.16, b: 'Youcef', r: 'Youcef', lx: 16, ly: -14, an: 'start' },
  { c: 'Périgueux', lon: 0.72, lat: 45.18, r: 'Arnaud', from: 'Brive', lx: -6, ly: -35, an: 'middle' },
]

/** Équipe projet Cegeclim (bleu) ; les autres prénoms sont BLG (doré). */
const CEGECLIM = new Set(['Laure', 'Lucie', 'Marie-Laure', 'Arnaud'])

/** Numéros saisis, par interlocuteur (prénom de la carte). */
export type TelephonesCarte = Record<string, string>

/** Ordre de l'annuaire : du nord au sud. */
export const ORDRE_ANNUAIRE = ['La Rochelle', 'Angoulême', 'Périgueux', 'Brive', 'Mérignac', 'Artigues', 'Arcachon', 'Marmande', 'Dax', 'Anglet', 'Pau']

export const LIEN_TICKET = '/demarrage-blg?onglet=signaler'
export const LIEN_GUIDES = '/guides-blg'
const TEXTE_LIEN_TICKET = 'cegeclim-by-a3-c.vercel.app/demarrage-blg'

export const CARTE_LARGEUR = 1800
// Proportions d'une feuille A4 paysage (297 × 210) : la carte remplit la page.
export const CARTE_HAUTEUR = 1250

/** Interlocuteurs support démarrage (ordre de l'annuaire) et leurs agences. */
export const INTERLOCUTEURS: Array<{ nom: string; agences: string[] }> = (() => {
  const m = new Map<string, string[]>()
  for (const c of ORDRE_ANNUAIRE) {
    const a = AGENCES_CARTE.find((x) => x.c === c)
    if (!a) continue
    m.set(a.r, [...(m.get(a.r) ?? []), c])
  }
  return [...m].map(([nom, agences]) => ({ nom, agences }))
})()

const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[m] as string)

const f1 = (v: number) => v.toFixed(1)

// Projection simple (lon, lat) → coordonnées du dessin de la carte.
const X = (lon: number) => 30 + (lon + 3.2) * 126
const Y = (lat: number) => 30 + (47.25 - lat) * 179
const P = (pts: number[][]) => pts.map(([a, b]) => [X(a), Y(b)])

/** Courbe lissée (Catmull-Rom → Bézier) passant par les points. */
function lisse(p: number[][], fermee: boolean) {
  const n = p.length
  const g = (i: number) => (fermee ? p[(i + n) % n] : p[Math.max(0, Math.min(n - 1, i))])
  let d = `M${f1(p[0][0])},${f1(p[0][1])}`
  const m = fermee ? n : n - 1
  for (let i = 0; i < m; i++) {
    const a = g(i - 1), b = g(i), c = g(i + 1), e = g(i + 2)
    d += `C${f1(b[0] + (c[0] - a[0]) / 6)},${f1(b[1] + (c[1] - a[1]) / 6)} ${f1(c[0] - (e[0] - b[0]) / 6)},${f1(c[1] - (e[1] - b[1]) / 6)} ${f1(c[0])},${f1(c[1])}`
  }
  return d + (fermee ? 'Z' : '')
}

const COTE = [[-1.12, 46.31], [-1.18, 46.22], [-1.08, 46.1], [-1.2, 45.95], [-1.15, 45.75], [-1.06, 45.58], [-1.1, 45.5], [-1.16, 45.2], [-1.22, 44.9], [-1.26, 44.62], [-1.27, 44.35], [-1.35, 44.0], [-1.45, 43.7], [-1.55, 43.48], [-1.78, 43.36]]
const INTERIEUR = [[-1.5, 43.25], [-1.35, 43.05], [-1.05, 42.98], [-0.75, 42.92], [-0.35, 42.82], [-0.15, 43.0], [-0.05, 43.3], [-0.1, 43.65], [0.15, 43.9], [0.45, 43.95], [0.75, 44.05], [0.95, 44.25], [1.05, 44.45], [1.3, 44.65], [1.45, 44.85], [1.8, 44.95], [2.1, 45.1], [2.35, 45.35], [2.45, 45.6], [2.5, 45.95], [2.55, 46.2], [2.2, 46.42], [1.85, 46.45], [1.5, 46.4], [1.2, 46.45], [1.0, 46.6], [0.85, 46.85], [0.6, 46.98], [0.3, 47.15], [0.05, 47.12], [-0.3, 47.08], [-0.65, 46.95], [-0.75, 46.75], [-0.6, 46.55], [-0.75, 46.38], [-0.95, 46.32]]
// Estuaire de la Gironde, de l'océan jusqu'à Bordeaux (entre Mérignac et Artigues).
const RIVE_N = [[-1.25, 45.66], [-1.08, 45.63], [-0.95, 45.56], [-0.82, 45.46], [-0.7, 45.32], [-0.6, 45.15], [-0.545, 45.02], [-0.545, 44.92], [-0.565, 44.83]]
const RIVE_S = [[-0.565, 44.83], [-0.585, 44.92], [-0.59, 45.02], [-0.64, 45.12], [-0.73, 45.25], [-0.86, 45.42], [-0.98, 45.52], [-1.08, 45.56], [-1.25, 45.55]]

const HF = 'class="qcc-h"'

function dessinCarte() {
  const region = lisse(P([...COTE, ...INTERIEUR]), true)
  const mer = 'M' + P([[-3.3, 46.4], ...COTE, [-2.5, 43.3], [-3.3, 43.42]]).map((q) => q.map(f1).join(',')).join('L') + 'Z'
  const parNom = Object.fromEntries(AGENCES_CARTE.map((a) => [a.c, a]))

  let s = 7
  const alea = () => (s = (s * 16807) % 2147483647) / 2147483647
  let vagues = ''
  for (let i = 0; i < 70; i++) {
    const x = 155 + alea() * 170, y = 150 + alea() * 730, w = 14 + alea() * 20
    vagues += `M${x.toFixed(0)},${y.toFixed(0)}q${(w / 4).toFixed(0)},-4 ${(w / 2).toFixed(0)},0t${(w / 2).toFixed(0)},0`
  }

  const fleches = AGENCES_CARTE.filter((a) => a.from).map((a) => {
    const t = parNom[a.from as string]
    const x1 = X(a.lon), y1 = Y(a.lat), x2 = X(t.lon), y2 = Y(t.lat)
    const dx = x2 - x1, dy = y2 - y1, L = Math.hypot(dx, dy), ux = dx / L, uy = dy / L
    const courbe = a.c === 'Arcachon' ? 0.32 : 0.18
    const sx = x1 + ux * 14, sy = y1 + uy * 14, ex = x2 - ux * 16, ey = y2 - uy * 16
    const cx = (sx + ex) / 2 - uy * L * courbe, cy = (sy + ey) / 2 + ux * L * courbe
    return `<path d="M${f1(sx)},${f1(sy)}Q${f1(cx)},${f1(cy)} ${f1(ex)},${f1(ey)}" fill="none" stroke="var(--qcc-ink)" stroke-width="2" stroke-dasharray="7 6" stroke-linecap="round" marker-end="url(#qcc-ah)" filter="url(#qcc-wob2)"/>`
  }).join('')

  const couleur = (n: string) => (CEGECLIM.has(n) ? 'var(--qcc-proj)' : 'var(--qcc-blgt)')

  const point = (a: AgenceCarte) => {
    const x = X(a.lon), y = Y(a.lat), r = 10
    let g = ''
    if (a.p || a.b) {
      g += `<path d="M${x},${y - r}A${r},${r} 0 0 0 ${x},${y + r}Z" fill="${a.p ? 'var(--qcc-proj)' : 'var(--qcc-land)'}"/><path d="M${x},${y - r}A${r},${r} 0 0 1 ${x},${y + r}Z" fill="${a.b ? 'var(--qcc-blg)' : 'var(--qcc-land)'}"/><circle cx="${x}" cy="${y}" r="${r}" fill="none" stroke="var(--qcc-ink)" stroke-width="2"/>`
    } else {
      g += `<circle cx="${x}" cy="${y}" r="${r}" fill="var(--qcc-land)" stroke="var(--qcc-ink)" stroke-width="2" stroke-dasharray="4 3"/>`
    }
    const tx = x + a.lx, ty = y + a.ly
    const lignes: Array<Array<[string, string]>> = a.from
      ? [[['à distance : ', 'var(--qcc-mut)'], [a.r, couleur(a.r)]]]
      : a.stack
        ? [[[a.p as string, 'var(--qcc-proj)']], [[a.b as string, 'var(--qcc-blgt)']]]
        : [([a.p ? [a.p, 'var(--qcc-proj)'] : null, a.p && a.b ? [' · ', 'var(--qcc-mut)'] : null, a.b ? [a.b, 'var(--qcc-blgt)'] : null].filter(Boolean) as Array<[string, string]>)]
    g += `<text x="${tx}" y="${ty}" text-anchor="${a.an}" ${HF} font-weight="700" font-size="27" fill="var(--qcc-ink)">${esc(a.c)}</text>`
    g += lignes
      .map((pp, i) => `<text class="qcc-h qcc-who" x="${tx}" y="${ty + 23 + i * 22}" text-anchor="${a.an}" font-weight="700" font-size="23">${pp.map(([t, c]) => `<tspan fill="${c}"${t === a.r ? ` class="qcc-r" data-c="${c}"` : ''}>${esc(t)}</tspan>`).join('')}</text>`)
      .join('')
    return g
  }

  const ile = (lon: number, lat: number, rx: number, ry: number, rot: number) =>
    `<ellipse cx="${X(lon)}" cy="${Y(lat)}" rx="${rx}" ry="${ry}" transform="rotate(${rot} ${X(lon)} ${Y(lat)})" fill="var(--qcc-land)" stroke="var(--qcc-ink)" stroke-width="1.6" filter="url(#qcc-wob)"/>`

  let remous = ''
  for (const [lo, la] of [[-0.95, 45.5], [-0.8, 45.36], [-0.68, 45.22]]) {
    const x = X(lo), y = Y(la)
    remous += `M${(x - 6).toFixed(0)},${(y - 3).toFixed(0)}q3,-3 6,0t6,0`
  }

  return `<clipPath id="qcc-sc"><path d="${mer}"/></clipPath>
<g clip-path="url(#qcc-sc)"><path d="${vagues}" fill="none" stroke="var(--qcc-sea)" stroke-width="1.6" stroke-linecap="round" opacity=".7"/></g>
<path d="${region}" fill="var(--qcc-pan)" stroke="none"/>
<path d="${region}" fill="none" stroke="var(--qcc-ink)" stroke-width="2.4" stroke-linejoin="round" filter="url(#qcc-wob)"/>
<path d="${region}" fill="none" stroke="var(--qcc-ink)" stroke-width="1" opacity=".45" transform="translate(2 1.5)" filter="url(#qcc-wob2)"/>
${ile(-1.5, 46.22, 20, 5, -15)}${ile(-1.3, 45.92, 6, 17, 20)}
<path d="${lisse(P([...RIVE_N, ...RIVE_S.slice(1)]), true)}" fill="var(--qcc-land)" stroke="none"/>
<path d="${lisse(P(RIVE_N), false)}" fill="none" stroke="var(--qcc-ink)" stroke-width="2" filter="url(#qcc-wob2)"/>
<path d="${lisse(P(RIVE_S), false)}" fill="none" stroke="var(--qcc-ink)" stroke-width="2" filter="url(#qcc-wob2)"/>
<path d="${remous}" fill="none" stroke="var(--qcc-sea)" stroke-width="1.6" stroke-linecap="round"/>
<text transform="translate(${X(-0.86)} ${Y(45.44)}) rotate(56)" text-anchor="middle" dy="17" ${HF} font-weight="700" font-size="19" fill="var(--qcc-sea)">Gironde</text>
<text x="${X(-1.95)}" y="${Y(44.9)}" transform="rotate(-78 ${X(-1.95)} ${Y(44.9)})" text-anchor="middle" ${HF} font-size="30" fill="var(--qcc-sea)">Golfe de Gascogne</text>
<text x="${X(-1.2)}" y="${Y(42.8)}" text-anchor="middle" ${HF} font-size="24" fill="var(--qcc-mut)">Espagne</text>
<text x="${X(1.55)}" y="${Y(46.0)}" text-anchor="middle" ${HF} font-weight="700" font-size="34" fill="var(--qcc-mut)" opacity=".8">Nouvelle-Aquitaine</text>
<g transform="translate(${X(2.2)} ${Y(42.95)})"><path d="M0,-34L7,-8L0,-13L-7,-8Z" fill="var(--qcc-ink)"/><text x="0" y="12" text-anchor="middle" ${HF} font-weight="700" font-size="24" fill="var(--qcc-ink)">N</text></g>
${fleches}${AGENCES_CARTE.map(point).join('')}`
}

// Légende, en haut à gauche dans la mer (repère de la page, hors carte).
function dessinLegende() {
  const leg = (y: number, dessin: string, libelle: string) =>
    `<g transform="translate(24 ${y})">${dessin}<text x="30" y="8" ${HF} font-size="25" fill="var(--qcc-ink)">${libelle}</text></g>`
  return `<text x="20" y="54" ${HF} font-weight="700" font-size="38" fill="var(--qcc-ink)">Démarrage BLG</text>
${leg(92, '<circle cx="10" cy="0" r="11" fill="var(--qcc-proj)" stroke="var(--qcc-ink)" stroke-width="2"/>', '<tspan fill="var(--qcc-proj)" font-weight="700">Cegeclim</tspan>')}
${leg(126, '<circle cx="10" cy="0" r="11" fill="var(--qcc-blg)" stroke="var(--qcc-ink)" stroke-width="2"/>', '<tspan fill="var(--qcc-blgt)" font-weight="700">BLG</tspan>')}
${leg(160, '<circle cx="10" cy="0" r="11" fill="var(--qcc-land)" stroke="var(--qcc-ink)" stroke-width="2" stroke-dasharray="4 3"/>', 'sans présence')}
${leg(194, '<path d="M-2,4q6,-2 11,0" fill="none" stroke="var(--qcc-proj)" stroke-width="3" stroke-linecap="round"/><path d="M11,4q6,2 11,0" fill="none" stroke="var(--qcc-blgt)" stroke-width="3" stroke-linecap="round"/>', '<tspan font-weight="700">interlocuteur</tspan>')}`
}

// Partie droite : annuaire « Qui appeler ? » sur deux colonnes.
const SEP = 812, DX = 838, DW = CARTE_LARGEUR - DX - 22

function dessinAnnuaire(tels: TelephonesCarte) {
  const parNom = Object.fromEntries(AGENCES_CARTE.map((a) => [a.c, a]))
  const colW = (DW - 44) / 2
  const couleur = (n: string) => (CEGECLIM.has(n) ? 'var(--qcc-proj)' : 'var(--qcc-blgt)')
  const lignes = ORDRE_ANNUAIRE.map((c, i) => {
    const a = parNom[c]
    const col = i < 6 ? 0 : 1, row = i < 6 ? i : i - 6
    const x = DX + col * (colW + 44), y = 182 + row * 90, xr = x + colW
    const t = (tels[a.r] ?? '').trim()
    // Groupe cliquable (data-tel) : le composant ouvre la saisie pour les éditeurs.
    const tel = t
      ? `<text x="${xr}" y="${y}" text-anchor="end" class="qcc-n" font-weight="700" font-size="27" fill="var(--qcc-ink)">${esc(t)}</text>`
      : `<text x="${xr}" y="${y}" text-anchor="end" ${HF} font-weight="700" font-size="26" fill="var(--qcc-mut)">Tél. __ __ __ __ __</text>`
    return `<path d="M${x},${y + 38}H${xr}" stroke="var(--qcc-line)" stroke-width="1.5" stroke-dasharray="2 5"/>
<text x="${x}" y="${y}" ${HF} font-weight="700" font-size="33" fill="var(--qcc-ink)">${esc(c)}</text>
<g class="qcc-tel" data-tel="${esc(a.r)}"><rect x="${xr - 250}" y="${y - 30}" width="250" height="40" fill="transparent"/>${tel}</g>
<text x="${x}" y="${y + 29}" ${HF} font-size="27">${a.from ? '<tspan fill="var(--qcc-mut)">à distance : </tspan>' : ''}<tspan fill="${couleur(a.r)}" font-weight="700">${esc(a.r)}</tspan></text>`
  }).join('')
  return `<path d="M${SEP},30V${CARTE_HAUTEUR - 30}" stroke="var(--qcc-line)" stroke-width="2" stroke-dasharray="3 7"/>
<text x="${DX}" y="62" ${HF} font-weight="700" font-size="44" fill="var(--qcc-ink)">Qui appeler ?</text>
<text x="${DX + 250}" y="60" ${HF} font-size="28" fill="var(--qcc-mut)">mon interlocuteur support démarrage</text>
<rect x="${DX - 6}" y="80" width="300" height="40" rx="6" fill="var(--qcc-red)"/>
<text x="${DX + 144}" y="109" text-anchor="middle" ${HF} font-weight="700" font-size="28" fill="var(--qcc-land)" style="stroke:none">Uniquement ces numéros</text>
${lignes}`
}

// Les marches, de gauche à droite en montant, et les pavés en dessous.
const MARCHES = [
  { n: '1', t: 'Je cherche', l: ['modop, fiches réflexes', 'questions fréquentes'], k: ['dans le Compagnon', LIEN_GUIDES], f: 'var(--qcc-pan)' },
  { n: '2', t: 'Je demande', l: ['à un collègue,', 'ou à mon TCS', 'si je suis TCI'], f: 'var(--qcc-pan)' },
  { n: '3', t: "J'appelle", l: ['mon interlocuteur', 'support démarrage', '(prénom souligné)'], f: 'color-mix(in srgb,var(--qcc-proj) 16%,var(--qcc-land))' },
  { n: '4', t: 'Escalade BLG', l: ['mon interlocuteur', 'sollicite un expert', 'métier ou technique'], f: 'color-mix(in srgb,var(--qcc-blg) 24%,var(--qcc-land))', pointille: true },
]

function dessinMarches() {
  const BX = DX, SG = 6, SW = (DW - 3 * SG) / 4, BB = 1032, HS = [150, 182, 214, 246]
  const marches = MARCHES.map((m, i) => {
    const x = BX + i * (SW + SG), h = HS[i], y = BB - h
    const lien = m.k
      ? `<a href="${esc(m.k[1])}"><text x="${x + 14}" y="${y + 72 + m.l.length * 27}" ${HF} font-weight="700" font-size="25" fill="var(--qcc-proj)" text-decoration="underline">${esc(m.k[0])}</text></a>`
      : ''
    return `<rect x="${f1(x)}" y="${y}" width="${f1(SW)}" height="${h}" style="fill:${m.f}" stroke="var(--qcc-ink)" stroke-width="2.2"${m.pointille ? ' stroke-dasharray="9 6"' : ''} filter="url(#qcc-wob)"/>
<text x="${x + 12}" y="${y + 42}" ${HF} font-weight="700" font-size="44" fill="var(--qcc-ink)">${m.n}</text>
<text x="${x + 42}" y="${y + 38}" ${HF} font-weight="700" font-size="32" fill="var(--qcc-ink)">${esc(m.t)}</text>
${m.l.map((t, j) => `<text x="${x + 14}" y="${y + 72 + j * 27}" ${HF} font-size="25" fill="var(--qcc-ink)">${esc(t)}</text>`).join('')}${lien}`
  }).join('')

  const BY = 1046, BH = CARTE_HAUTEUR - 1046 - 14
  const pastille = (n: string, col: string, w: number) =>
    `<g transform="translate(${w - 34} 34)"><circle r="${n.length > 1 ? 26 : 22}" fill="${col}"/><text y="10" text-anchor="middle" ${HF} font-weight="700" font-size="${n.length > 1 ? 25 : 32}" fill="var(--qcc-land)" style="stroke:none">${n}</text></g>`
  const pave = (x: number, w: number, col: string, n: string, titre: string, lignes: string[], extra = '') =>
    `<g transform="translate(${f1(x)} ${BY})"><rect width="${f1(w)}" height="${BH}" rx="8" fill="var(--qcc-land)" stroke="${col}" stroke-width="2.4" filter="url(#qcc-wob2)"/>${pastille(n, col, w)}
<text x="18" y="42" ${HF} font-weight="700" font-size="34" fill="${col}">${titre}</text>
${lignes.map((t, j) => `<text x="18" y="${78 + j * 29}" ${HF} font-size="27" fill="var(--qcc-ink)">${t}</text>`).join('')}${extra}</g>`

  const W2 = 2 * SW + SG
  const paves =
    `<a href="${esc(LIEN_TICKET)}">${pave(BX, W2, 'var(--qcc-proj)', '1·2', 'Pas bloquant ?', ['Après les marches 1 et 2 : je crée', 'moi-même un ticket dans le Compagnon'], `<text x="18" y="${BH - 16}" ${HF} font-weight="700" font-size="26" fill="var(--qcc-proj)" text-decoration="underline">${TEXTE_LIEN_TICKET}</text>`)}</a>` +
    pave(BX + 2 * (SW + SG), W2, 'var(--qcc-red)', '3', 'Bloquant ?', ['Je sollicite ou j’appelle mon interlocuteur', 'support démarrage : il m’aide', 'et crée le ticket.'])

  return `<text x="${BX}" y="${BB - 292}" ${HF} font-weight="700" font-size="42" fill="var(--qcc-ink)">Quand ça coince, je monte les marches</text>
<path d="M${BX + 4},${BB - 268}q170,-14 380,0" fill="none" stroke="var(--qcc-ink)" stroke-width="2" stroke-dasharray="7 6" marker-end="url(#qcc-ah)" filter="url(#qcc-wob2)"/>
${marches}<path d="M${BX - 10},${BB}H${BX + DW + 10}" stroke="var(--qcc-ink)" stroke-width="2.4" filter="url(#qcc-wob2)"/>${paves}`
}

/** Contenu complet du SVG (sans la balise <svg> elle-même). */
export function construireCarteQuandCaCoince(tels: TelephonesCarte = {}) {
  return `<defs>
<filter id="qcc-wob" x="-5%" y="-5%" width="110%" height="110%"><feTurbulence type="fractalNoise" baseFrequency=".035" numOctaves="2" seed="3"/><feDisplacementMap in="SourceGraphic" scale="5"/></filter>
<filter id="qcc-wob2" x="-5%" y="-5%" width="110%" height="110%"><feTurbulence type="fractalNoise" baseFrequency=".05" numOctaves="2" seed="9"/><feDisplacementMap in="SourceGraphic" scale="3"/></filter>
<marker id="qcc-ah" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M1,1L9,5L1,9" fill="none" stroke="var(--qcc-ink)" stroke-width="1.6" stroke-linecap="round"/></marker>
</defs>
<rect width="${CARTE_LARGEUR}" height="${CARTE_HAUTEUR}" fill="var(--qcc-land)"/>
<g transform="translate(-150 44) scale(1.26)">${dessinCarte()}<g id="qcc-ul"></g></g>
${dessinLegende()}
${dessinAnnuaire(tels)}
${dessinMarches()}`
}

/** Souligne chaque interlocuteur dans la couleur de son équipe (à appeler
 * après le chargement de la police : la mesure dépend des glyphes). */
export function soulignerInterlocuteurs(svg: SVGSVGElement) {
  let d = ''
  svg.querySelectorAll<SVGTextElement>('text.qcc-who').forEach((t) => {
    const r = t.querySelector<SVGTSpanElement>('.qcc-r')
    if (!r) return
    try {
      const p0 = r.getStartPositionOfChar(0)
      const largeur = r.getComputedTextLength()
      // Même repère que le texte : le groupe #qcc-ul est dans le groupe de la carte.
      const y = p0.y + 5
      d += `<path d="M${f1(p0.x)},${f1(y)}q${f1(largeur / 2)},3 ${f1(largeur)},-1" stroke="${r.dataset.c}"/>`
    } catch {
      /* texte non rendu (onglet masqué) : rien à souligner */
    }
  })
  const g = svg.querySelector('#qcc-ul')
  if (g) g.innerHTML = `<g fill="none" stroke-width="2.6" stroke-linecap="round">${d}</g>`
}
