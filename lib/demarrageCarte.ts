// ============================================================================
// lib/demarrageCarte.ts — Carte « Quand ça coince » du démarrage BLG (10/12/2026)
// ----------------------------------------------------------------------------
// Construit le dessin (SVG crayonné) affiché en plein écran par
// /demarrage-blg/carte et imprimable sur une page A4 paysage :
//   (22/12/2026 : polices droites et encadrés de la proposition B, référent et
//   téléphone saisis par agence, marches sans numéros.)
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

/** (22/12/2026) Référent et téléphone saisis, par agence
 * (table demarrage_carte_referents). Absent = prénom de AGENCES_CARTE, sans numéro. */
export type ReferentsCarte = Record<string, { referent: string; telephone: string }>

/** Référent affiché pour une agence : saisi, sinon celui de la carte. */
const referentDe = (a: AgenceCarte, refs: ReferentsCarte) => (refs[a.c]?.referent || '').trim() || a.r

/** « 0684157407 » → « 06 84 15 74 07 » ; tout autre format est laissé tel quel. */
export function formaterTelephone(t: string) {
  const v = (t || '').trim()
  const chiffres = v.replace(/[\s.-]/g, '')
  return /^0\d{9}$/.test(chiffres) ? chiffres.replace(/(\d{2})(?=\d)/g, '$1 ') : v
}

/** Ordre de l'annuaire : du nord au sud. */
export const ORDRE_ANNUAIRE = ['La Rochelle', 'Angoulême', 'Périgueux', 'Brive', 'Mérignac', 'Artigues', 'Arcachon', 'Marmande', 'Dax', 'Anglet', 'Pau']

export const LIEN_TICKET = '/demarrage-blg?onglet=signaler'
export const LIEN_GUIDES = '/guides-blg'
const TEXTE_LIEN_TICKET = 'cegeclim-by-a3-c.vercel.app/demarrage-blg'

export const CARTE_LARGEUR = 1800
// Proportions d'une feuille A4 paysage (297 × 210) : la carte remplit la page.
export const CARTE_HAUTEUR = 1250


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

// (22/12/2026) Polices droites (proposition B) : qcc-h = texte (IBM Plex Sans),
// qcc-t = titres (Space Grotesk). Avant : écriture manuscrite (Caveat).
const HF = 'class="qcc-h"'
const HT = 'class="qcc-t"'

function dessinCarte(refs: ReferentsCarte) {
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
    const ref = referentDe(a, refs)
    const lignes: Array<Array<[string, string]>> = a.from
      ? [[['à distance : ', 'var(--qcc-mut)'], [ref, couleur(ref)]]]
      : a.stack
        ? [[[a.p as string, 'var(--qcc-proj)']], [[a.b as string, 'var(--qcc-blgt)']]]
        : [([a.p ? [a.p, 'var(--qcc-proj)'] : null, a.p && a.b ? [' · ', 'var(--qcc-mut)'] : null, a.b ? [a.b, 'var(--qcc-blgt)'] : null].filter(Boolean) as Array<[string, string]>)]
    g += `<text x="${tx}" y="${ty}" text-anchor="${a.an}" ${HT} font-weight="700" font-size="22" fill="var(--qcc-ink)">${esc(a.c)}</text>`
    g += lignes
      .map((pp, i) => `<text class="qcc-h qcc-who" x="${tx}" y="${ty + 22 + i * 20}" text-anchor="${a.an}" font-weight="600" font-size="18">${pp.map(([t, c]) => `<tspan fill="${c}"${t === ref ? ` class="qcc-r" data-c="${c}"` : ''}>${esc(t)}</tspan>`).join('')}</text>`)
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
<text transform="translate(${X(-0.86)} ${Y(45.44)}) rotate(56)" text-anchor="middle" dy="15" ${HF} font-weight="600" font-size="15" fill="var(--qcc-sea)">Gironde</text>
<text x="${X(-1.95)}" y="${Y(44.9)}" transform="rotate(-78 ${X(-1.95)} ${Y(44.9)})" text-anchor="middle" ${HF} font-size="23" fill="var(--qcc-sea)">Golfe de Gascogne</text>
<text x="${X(-1.2)}" y="${Y(42.8)}" text-anchor="middle" ${HF} font-size="19" fill="var(--qcc-mut)">Espagne</text>
<text x="${X(1.55)}" y="${Y(46.0)}" text-anchor="middle" ${HT} font-weight="700" font-size="27" fill="var(--qcc-mut)" opacity=".8">Nouvelle-Aquitaine</text>
<g transform="translate(${X(2.2)} ${Y(42.95)})"><path d="M0,-34L7,-8L0,-13L-7,-8Z" fill="var(--qcc-ink)"/><text x="0" y="12" text-anchor="middle" ${HT} font-weight="700" font-size="20" fill="var(--qcc-ink)">N</text></g>
${fleches}${AGENCES_CARTE.map(point).join('')}`
}

// Légende, en haut à gauche dans la mer (repère de la page, hors carte).
function dessinLegende() {
  const leg = (y: number, dessin: string, libelle: string) =>
    `<g transform="translate(24 ${y})">${dessin}<text x="30" y="7" ${HF} font-size="20" fill="var(--qcc-ink)">${libelle}</text></g>`
  return `<text x="20" y="54" ${HT} font-weight="700" font-size="34" fill="var(--qcc-ink)">Démarrage BLG</text>
${leg(92, '<circle cx="10" cy="0" r="11" fill="var(--qcc-proj)" stroke="var(--qcc-ink)" stroke-width="2"/>', '<tspan fill="var(--qcc-proj)" font-weight="700">Cegeclim</tspan>')}
${leg(126, '<circle cx="10" cy="0" r="11" fill="var(--qcc-blg)" stroke="var(--qcc-ink)" stroke-width="2"/>', '<tspan fill="var(--qcc-blgt)" font-weight="700">BLG</tspan>')}
${leg(160, '<circle cx="10" cy="0" r="11" fill="var(--qcc-land)" stroke="var(--qcc-ink)" stroke-width="2" stroke-dasharray="4 3"/>', 'sans présence')}
${leg(194, '<path d="M-2,4q6,-2 11,0" fill="none" stroke="var(--qcc-proj)" stroke-width="3" stroke-linecap="round"/><path d="M11,4q6,2 11,0" fill="none" stroke="var(--qcc-blgt)" stroke-width="3" stroke-linecap="round"/>', '<tspan font-weight="700">référent</tspan>')}`
}

// Partie droite : annuaire « Qui appeler ? », un encadré par agence sur trois
// colonnes (22/12/2026, proposition B) : agence, référent, téléphone.
const SEP = 812, DX = 838, DW = CARTE_LARGEUR - DX - 22

function dessinAnnuaire(refs: ReferentsCarte) {
  const parNom = Object.fromEntries(AGENCES_CARTE.map((a) => [a.c, a]))
  const COLS = 3, GX = 12, GY = 12, CW = (DW - GX * (COLS - 1)) / COLS, CH = 118, Y0 = 120
  const cartes = ORDRE_ANNUAIRE.map((c, i) => {
    const a = parNom[c]
    const x = DX + (i % COLS) * (CW + GX), y = Y0 + Math.floor(i / COLS) * (CH + GY)
    const r = referentDe(a, refs)
    const t = formaterTelephone(refs[c]?.telephone ?? '')
    const tel = t
      ? `<text x="54" y="96" class="qcc-n" font-weight="600" font-size="25" fill="var(--qcc-proj)">${esc(t)}</text>`
      : `<text x="54" y="95" ${HF} font-style="italic" font-size="20" fill="var(--qcc-mut)">à compléter</text>`
    // Groupe cliquable (data-agence) : le composant ouvre la saisie pour les éditeurs.
    return `<g class="qcc-tel" data-agence="${esc(c)}" transform="translate(${f1(x)} ${y})">
<rect width="${f1(CW)}" height="${CH}" rx="10" fill="var(--qcc-land)" stroke="var(--qcc-line)" stroke-width="1.6"/>
<rect x="0" y="0" width="7" height="${CH}" rx="3" fill="var(--qcc-proj)"/>
<text x="24" y="38" ${HT} font-weight="700" font-size="27" fill="var(--qcc-ink)">${esc(c)}</text>
<text x="24" y="67" ${HF} font-size="21" fill="var(--qcc-mut)">👤</text><text x="54" y="67" ${HF} font-weight="500" font-size="22" fill="var(--qcc-ink)">${a.from ? '<tspan fill="var(--qcc-mut)" font-size="18">à distance · </tspan>' : ''}${esc(r)}</text>
<text x="24" y="96" ${HF} font-size="21">📞</text>${tel}</g>`
  }).join('')
  return `<path d="M${SEP},30V${CARTE_HAUTEUR - 30}" stroke="var(--qcc-line)" stroke-width="2" stroke-dasharray="3 7"/>
<text x="${DX}" y="62" ${HT} font-weight="700" font-size="42" fill="var(--qcc-ink)">Qui appeler ?</text>
<text x="${DX}" y="98" ${HF} font-size="22" fill="var(--qcc-mut)">Mon référent support démarrage — <tspan fill="var(--qcc-red)" font-weight="700">uniquement ces numéros</tspan></text>
${cartes}`
}

// Les marches, de gauche à droite en montant (22/12/2026 : style de la
// proposition B — pictogramme, titre, texte, « J'appelle » mis en avant —
// sans les numéros), puis les deux pavés « Pas bloquant » / « Bloquant ».
const MARCHES = [
  { ic: '🔎', t: 'Je cherche', l: ['Modes opératoires,', 'fiches réflexes,', 'questions fréquentes'], k: ['dans le Compagnon', LIEN_GUIDES] },
  { ic: '💬', t: 'Je demande', l: ['À un collègue,', 'ou à mon TCS', 'si je suis TCI'] },
  { ic: '📞', t: 'J’appelle', l: ['Mon référent support', 'démarrage (annuaire', 'ci-dessus)'], fort: true },
  { ic: '🚨', t: 'Escalade BLG', l: ['Mon référent sollicite', 'un expert métier', 'ou technique'], pointille: true },
] as Array<{ ic: string; t: string; l: string[]; k?: [string, string]; fort?: boolean; pointille?: boolean }>

function dessinMarches() {
  const BX = DX, SG = 10, SW = (DW - 3 * SG) / 4, BB = 1040, HS = [200, 224, 248, 272]
  const marches = MARCHES.map((m, i) => {
    const x = BX + i * (SW + SG), h = HS[i], y = BB - h
    const fond = m.fort ? 'var(--qcc-proj)' : m.pointille ? 'color-mix(in srgb,var(--qcc-blg) 14%,var(--qcc-land))' : 'var(--qcc-land)'
    const bord = m.fort ? 'var(--qcc-proj)' : m.pointille ? 'var(--qcc-blg)' : 'var(--qcc-line)'
    const encre = m.fort ? '#ffffff' : 'var(--qcc-ink)'
    const texte = m.fort ? '#dce6f0' : 'var(--qcc-mut)'
    const lien = m.k
      ? `<a href="${esc(m.k[1])}"><text x="${x + 16}" y="${y + 108 + m.l.length * 24}" ${HF} font-weight="600" font-size="19" fill="var(--qcc-proj)" text-decoration="underline">${esc(m.k[0])}</text></a>`
      : ''
    return `<rect x="${f1(x)}" y="${y}" width="${f1(SW)}" height="${h}" rx="10" fill="${fond}" stroke="${bord}" stroke-width="2"${m.pointille ? ' stroke-dasharray="8 5"' : ''}/>
<text x="${x + 16}" y="${y + 40}" font-size="28" style="stroke:none">${m.ic}</text>
<text x="${x + 16}" y="${y + 78}" ${HT} font-weight="700" font-size="25" fill="${encre}" style="stroke:none">${esc(m.t)}</text>
${m.l.map((t, j) => `<text x="${x + 16}" y="${y + 106 + j * 24}" ${HF} font-size="18.5" fill="${texte}" style="stroke:none">${esc(t)}</text>`).join('')}${lien}`
  }).join('')

  const BY = 1054, BH = CARTE_HAUTEUR - 1054 - 14, W2 = 2 * SW + SG
  const pave = (x: number, fond: string, encre: string, ic: string, titre: string, lignes: string[], extra = '') =>
    `<g transform="translate(${f1(x)} ${BY})"><rect width="${f1(W2)}" height="${BH}" rx="10" fill="${fond}"/>
<text x="20" y="44" font-size="26" style="stroke:none">${ic}</text><text x="58" y="44" ${HT} font-weight="700" font-size="28" fill="${encre}" style="stroke:none">${titre}</text>
${lignes.map((t, j) => `<text x="20" y="${80 + j * 27}" ${HF} font-size="21" fill="${encre}" style="stroke:none">${t}</text>`).join('')}${extra}</g>`
  const paves =
    `<a href="${esc(LIEN_TICKET)}">${pave(BX, '#E6F0E8', '#245B33', '✅', 'Pas bloquant', ['Après « Je cherche » et « Je demande »,', 'je crée moi-même un ticket', 'dans le Compagnon.'], `<text x="20" y="${BH - 14}" ${HF} font-weight="600" font-size="19" fill="#245B33" text-decoration="underline" style="stroke:none">${TEXTE_LIEN_TICKET}</text>`)}</a>` +
    pave(BX + 2 * (SW + SG), '#F8E1DE', '#8E2A20', '⛔', 'Bloquant', ['J’appelle mon référent support démarrage :', 'il m’aide et crée le ticket.'])

  return `<text x="${BX}" y="${BB - 322}" ${HT} font-weight="700" font-size="38" fill="var(--qcc-ink)">Quand ça coince, je monte les marches</text>
${marches}${paves}`
}

/** Contenu complet du SVG (sans la balise <svg> elle-même). */
export function construireCarteQuandCaCoince(refs: ReferentsCarte = {}) {
  return `<defs>
<filter id="qcc-wob" x="-5%" y="-5%" width="110%" height="110%"><feTurbulence type="fractalNoise" baseFrequency=".035" numOctaves="2" seed="3"/><feDisplacementMap in="SourceGraphic" scale="5"/></filter>
<filter id="qcc-wob2" x="-5%" y="-5%" width="110%" height="110%"><feTurbulence type="fractalNoise" baseFrequency=".05" numOctaves="2" seed="9"/><feDisplacementMap in="SourceGraphic" scale="3"/></filter>
<marker id="qcc-ah" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M1,1L9,5L1,9" fill="none" stroke="var(--qcc-ink)" stroke-width="1.6" stroke-linecap="round"/></marker>
</defs>
<rect width="${CARTE_LARGEUR}" height="${CARTE_HAUTEUR}" fill="var(--qcc-land)"/>
<g transform="translate(-150 44) scale(1.26)">${dessinCarte(refs)}<g id="qcc-ul"></g></g>
${dessinLegende()}
${dessinAnnuaire(refs)}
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
