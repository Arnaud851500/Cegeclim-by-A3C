// ============================================================================
// lib/correctionsBlg.ts — Corrections à faire dans BLG avant la bascule (28/12/2026)
// ----------------------------------------------------------------------------
// Écran : Portefeuille BLG ↔ SAGE, onglet « Corrections à faire »
//         (app/controle-sage-blg/portefeuille-blg-sage/CorrectionsBlg.tsx).
// Base  : migration 20261228b_corrections_blg.sql (calcul toutes les 15 minutes).
// Les colonnes sont définies une seule fois : même contenu à l'écran et dans l'Excel.
// ============================================================================

import type { Worksheet } from 'exceljs'

export type Theme = 'VENTES' | 'ACHATS' | 'TERMINEES' | 'DEPOTS' | 'A_VERIFIER' | 'RECEPTIONS'

export type Correction = {
  theme: Theme
  cle: string
  piece: string | null
  document_id: string | null
  tiers: string | null
  article: string | null
  designation: string | null
  ligne_id: number | null
  qte_blg: number | null
  qte_sage: number | null
  en_trop: number | null
  detail: Record<string, string | number | boolean | null>
  premiere_vue: string
  corrige_le: string | null
  suivi: 'en_cours' | 'non_concerne' | null
  suivi_par: string | null
  suivi_le: string | null
}

export type ReponseCorrections = {
  etat: { calcule_le: string | null; duree_ms: number | null; arrete: boolean } | null
  synchro_blg: string | null
  lignes: Correction[]
}

export type Valeur = string | number | null
export type Format = 'texte' | 'nombre' | 'eur' | 'pct' | 'date'
export type Colonne = { titre: string; largeur: number; format?: Format; fort?: boolean; valeur: (l: Correction) => Valeur }

const nb = (v: unknown): number | null => (v === null || v === undefined || v === '' ? null : Number(v))
const tx = (v: unknown): string | null => (v === null || v === undefined || v === '' ? null : String(v))
const d = (l: Correction, c: string) => l.detail?.[c]

const PIECE = (titre = 'Commande'): Colonne => ({ titre, largeur: 13, valeur: (l) => l.piece })
const CLIENT: Colonne = { titre: 'Client', largeur: 34, valeur: (l) => l.tiers }
const FOURNISSEUR: Colonne = { titre: 'Fournisseur', largeur: 26, valeur: (l) => l.tiers }
const ARTICLE: Colonne = { titre: 'Article', largeur: 22, valeur: (l) => l.article }
const DESIGNATION: Colonne = { titre: 'Désignation', largeur: 44, valeur: (l) => l.designation }
const LIGNE: Colonne = { titre: 'N° de ligne BLG', largeur: 12, valeur: (l) => (l.ligne_id ? String(l.ligne_id) : null) }

function aFaireVente(l: Correction): string {
  const valeurSeule = d(l, 'valeur_seule') === true
  return valeurSeule
    ? `Quantité juste, valeur fausse : passer la ligne à ${nb(d(l, 'livre'))} et recréer le reste au bon prix`
    : `Mettre la quantité à ${nb(d(l, 'livre'))}`
}

function aFaireReception(l: Correction): string {
  switch (d(l, 'nature')) {
    case 'Lien à refaire': return `Rattacher à la ${d(l, 'commande')}`
    case 'Article absent de la commande': return 'Ajouter l’article à la commande si on veut le lien, sinon rien'
    case 'Réception sans commande': return 'Rien, sauf si une commande existe'
    default: return 'Rien : pas de stock'
  }
}

export type DefTheme = { code: Theme; onglet: string; feuille: string; explication: string; effet: string; colonnes: Colonne[] }

export const THEMES: DefTheme[] = [
  {
    code: 'VENTES', onglet: 'Commandes clients', feuille: '2 Lignes à corriger',
    explication: 'Commandes livrées en plusieurs fois et mal reprises : ramener la quantité de la ligne à la quantité déjà livrée. La remise des lignes déjà livrées n’a pas d’effet sur le portefeuille.',
    effet: 'Portefeuille et réservé gonflés, fausses pénuries, trop d’achats proposés',
    colonnes: [PIECE(), CLIENT, ARTICLE, DESIGNATION, LIGNE,
      { titre: 'Quantité actuelle', largeur: 11, format: 'nombre', valeur: (l) => nb(d(l, 'quantite')) },
      { titre: 'Déjà livré', largeur: 10, format: 'nombre', valeur: (l) => nb(d(l, 'livre')) },
      { titre: 'Déjà facturé', largeur: 10, format: 'nombre', valeur: (l) => nb(d(l, 'facture')) },
      { titre: 'Quantité correcte', largeur: 11, format: 'nombre', fort: true, valeur: (l) => nb(d(l, 'livre')) },
      { titre: 'Pièces en trop', largeur: 10, format: 'nombre', valeur: (l) => nb(l.en_trop) },
      { titre: 'Reste à livrer BLG (article)', largeur: 13, format: 'nombre', valeur: (l) => nb(l.qte_blg) },
      { titre: 'Reste à livrer Sage (article)', largeur: 13, format: 'nombre', valeur: (l) => nb(l.qte_sage) },
      { titre: 'Remise actuelle', largeur: 10, format: 'pct', valeur: (l) => nb(d(l, 'remise')) },
      { titre: 'Prix unitaire HT', largeur: 12, format: 'eur', valeur: (l) => nb(d(l, 'pu')) },
      { titre: 'À faire', largeur: 40, valeur: aFaireVente }],
  },
  {
    code: 'ACHATS', onglet: 'Réceptions partielles', feuille: '6 Achats lignes à corriger',
    explication: 'Commandes fournisseurs reçues en plusieurs fois et mal reprises : ramener la quantité de la ligne à la quantité déjà reçue. Ne pas saisir de réception.',
    effet: 'Arrivages fantômes : stock prévu trop optimiste, achats proposés trop faibles',
    colonnes: [PIECE(), FOURNISSEUR, ARTICLE, DESIGNATION, LIGNE,
      { titre: 'Quantité actuelle', largeur: 11, format: 'nombre', valeur: (l) => nb(d(l, 'quantite')) },
      { titre: 'Déjà reçu', largeur: 10, format: 'nombre', valeur: (l) => nb(d(l, 'recu')) },
      { titre: 'Déjà facturé', largeur: 10, format: 'nombre', valeur: (l) => nb(d(l, 'facture')) },
      { titre: 'Quantité correcte', largeur: 11, format: 'nombre', fort: true, valeur: (l) => nb(d(l, 'recu')) },
      { titre: 'Pièces en trop', largeur: 10, format: 'nombre', valeur: (l) => nb(l.en_trop) },
      { titre: 'Reste à recevoir BLG (article)', largeur: 14, format: 'nombre', valeur: (l) => nb(l.qte_blg) },
      { titre: 'Reste à recevoir Sage (article)', largeur: 14, format: 'nombre', valeur: (l) => nb(l.qte_sage) },
      { titre: 'À faire', largeur: 40, valeur: (l) => `Mettre la quantité à ${nb(d(l, 'recu'))}, sans saisir de réception` }],
  },
  {
    code: 'TERMINEES', onglet: 'Fournisseurs à rouvrir', feuille: '3 Fournisseurs à rouvrir',
    explication: 'Commandes fournisseurs « Terminées » dans BLG mais encore ouvertes dans Sage : vérifier avec les achats puis rouvrir la commande.',
    effet: 'Arrivages oubliés, dates de disponibilité trop tardives',
    colonnes: [PIECE(), FOURNISSEUR,
      { titre: 'Référence', largeur: 26, valeur: (l) => tx(d(l, 'reference')) }, ARTICLE, DESIGNATION,
      { titre: 'Reste à recevoir Sage', largeur: 12, format: 'nombre', fort: true, valeur: (l) => nb(l.qte_sage) },
      { titre: 'Montant HT restant', largeur: 14, format: 'eur', valeur: (l) => nb(d(l, 'ht')) },
      { titre: 'Date de réception Sage', largeur: 13, format: 'date', valeur: (l) => tx(d(l, 'date')) },
      { titre: 'À faire', largeur: 46, valeur: (l) => (Number(d(l, 'ht') ?? 0) === 0 ? 'Sans montant ni stock : rouvrir seulement si utile' : 'Vérifier avec les achats, puis rouvrir la commande') }],
  },
  {
    code: 'DEPOTS', onglet: 'Dépôts différents', feuille: '4 Dépôts différents',
    explication: 'Commandes dont le dépôt n’est pas le même dans BLG et dans Sage : dire lequel est le bon. Le compagnon garde celui de BLG tant que rien n’est changé.',
    effet: 'Transferts et stock par dépôt faussés',
    colonnes: [PIECE(), CLIENT,
      { titre: 'Dépôt dans BLG', largeur: 26, valeur: (l) => tx(d(l, 'depot_blg')) },
      { titre: 'Dépôt dans Sage', largeur: 26, valeur: (l) => tx(d(l, 'depot_sage')) },
      { titre: 'Lignes concernées', largeur: 12, format: 'nombre', valeur: (l) => nb(d(l, 'lignes')) },
      { titre: 'À faire', largeur: 46, valeur: (l) => `Si Sage a raison : passer les lignes sur ${d(l, 'depot_sage')}` }],
  },
  {
    code: 'A_VERIFIER', onglet: 'À vérifier', feuille: '5 À vérifier',
    explication: 'Autres articles avec plus de quantité dans BLG que dans Sage, sans livraison partielle : à regarder au cas par cas (commande livrée ou soldée seulement dans Sage, ligne en double…).',
    effet: 'Faible',
    colonnes: [PIECE(), CLIENT, ARTICLE, DESIGNATION,
      { titre: 'Reste à livrer BLG', largeur: 12, format: 'nombre', valeur: (l) => nb(l.qte_blg) },
      { titre: 'Reste à livrer Sage', largeur: 12, format: 'nombre', valeur: (l) => nb(l.qte_sage) },
      { titre: 'Écart', largeur: 10, format: 'nombre', fort: true, valeur: (l) => nb(l.en_trop) },
      { titre: 'À faire', largeur: 46, valeur: (l) => (Number(l.qte_sage ?? 0) === 0 ? 'Plus rien à livrer dans Sage : solder la ligne' : `Ramener le reste à livrer à ${nb(l.qte_sage)}`) }],
  },
  {
    code: 'RECEPTIONS', onglet: 'Réceptions sans lien', feuille: '7 Réceptions sans lien',
    explication: 'Réceptions BLG dont une ligne n’est rattachée à aucune commande. Le stock est entré : seul le lien manque.',
    effet: 'Aucun sur le stock',
    colonnes: [PIECE('Réception'),
      { titre: 'Date', largeur: 12, format: 'date', valeur: (l) => tx(d(l, 'date')) }, FOURNISSEUR,
      { titre: 'Dépôt', largeur: 22, valeur: (l) => tx(d(l, 'depot')) }, ARTICLE,
      { titre: 'Quantité', largeur: 10, format: 'nombre', valeur: (l) => nb(l.qte_blg) },
      { titre: 'Référence saisie dans Sage', largeur: 24, valeur: (l) => tx(d(l, 'reference')) },
      { titre: 'Commande concernée', largeur: 14, valeur: (l) => tx(d(l, 'commande')) },
      { titre: 'Nature', largeur: 28, valeur: (l) => tx(d(l, 'nature')) },
      { titre: 'À faire', largeur: 50, valeur: aFaireReception }],
  },
]

export function lienBlg(l: Correction): string | null {
  if (!l.document_id) return null
  const chemin = l.theme === 'ACHATS' || l.theme === 'TERMINEES' ? 'purchase/order' : 'sale/quote'
  return `https://app.blgcloud.com/dakar-11/?app/${chemin}/edit/${l.document_id}#`
}

/** Reste à corriger : ni disparu du contrôle, ni écarté à la main. */
export const aCorriger = (l: Correction) => !l.corrige_le && l.suivi !== 'non_concerne'
export const libelleSuivi = (l: Correction) =>
  l.corrige_le ? 'Corrigé' : l.suivi === 'en_cours' ? 'En cours' : l.suivi === 'non_concerne' ? 'Non concerné' : 'À corriger'

/** Commandes les plus gonflées d'abord, puis article. */
export function trier(lignes: Correction[]): Correction[] {
  const poids = new Map<string, number>()
  const de = (l: Correction) => Math.abs(Number(l.en_trop ?? 0)) + Number(d(l, 'ht') ?? 0) + (l.theme === 'DEPOTS' ? Number(d(l, 'lignes') ?? 0) : 0)
  lignes.forEach((l) => poids.set(l.piece || '', (poids.get(l.piece || '') || 0) + de(l)))
  return lignes.slice().sort((a, b) =>
    (poids.get(b.piece || '') || 0) - (poids.get(a.piece || '') || 0)
    || (a.piece || '').localeCompare(b.piece || '') || (a.article || '').localeCompare(b.article || '') || a.cle.localeCompare(b.cle))
}

const entier = (n: number) => Math.round(n).toLocaleString('fr-FR').replace(/[\u202f\u00a0]/g, ' ')
export function volume(code: Theme, lignes: Correction[]): string {
  const pieces = new Set(lignes.map((l) => l.piece)).size
  const base = `${entier(pieces)} ${code === 'RECEPTIONS' ? 'réception' : 'commande'}${pieces > 1 ? 's' : ''}`
  if (code === 'TERMINEES') return `${base}, ${entier(lignes.reduce((s, l) => s + Number(d(l, 'ht') ?? 0), 0))} € HT`
  if (code === 'DEPOTS') return `${base}, ${entier(lignes.reduce((s, l) => s + Number(d(l, 'lignes') ?? 0), 0))} lignes`
  if (code === 'RECEPTIONS') return `${base}, ${entier(lignes.length)} lignes`
  return `${base}, ${entier(lignes.length)} ${code === 'A_VERIFIER' ? 'articles' : 'lignes'}, ${entier(lignes.reduce((s, l) => s + Number(l.en_trop ?? 0), 0))} pièces en trop`
}

// ---------------------------------------------------------------------------
// Export Excel
// ---------------------------------------------------------------------------
const NUM: Record<Format, string | undefined> = { texte: undefined, nombre: '#,##0.##', eur: '#,##0.00', pct: '0.0%', date: 'dd/mm/yyyy' }

export async function genererClasseurCorrections(rep: ReponseCorrections): Promise<ArrayBuffer> {
  const { default: ExcelJS } = await import('exceljs')
  const wb = new ExcelJS.Workbook()
  wb.creator = 'Compagnon CEGECLIM'
  const quand = rep.etat?.calcule_le ? new Date(rep.etat.calcule_le).toLocaleString('fr-FR', { timeZone: 'Europe/Paris', dateStyle: 'short', timeStyle: 'short' }) : '—'
  const ouvertes = rep.lignes.filter(aCorriger)
  const page = (nom: string) => wb.addWorksheet(nom, {
    pageSetup: { orientation: 'landscape', paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
  })
  const enTete = (ws: Worksheet, titre: string, texte: string, titres: string[], largeurs: number[]) => {
    ws.addRow([titre]).font = { name: 'Calibri', size: 15, bold: true, color: { argb: 'FF00463C' } }
    ws.addRow([texte]).font = { name: 'Calibri', size: 11, color: { argb: 'FF53665F' } }
    ws.addRow([])
    const r = ws.addRow(titres)
    r.height = 34
    r.eachCell((c) => {
      c.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } }
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF00463C' } }
      c.alignment = { wrapText: true, vertical: 'middle' }
    })
    largeurs.forEach((w, i) => { ws.getColumn(i + 1).width = w })
    ws.pageSetup.printTitlesRow = '4:4'
    ws.views = [{ state: 'frozen', xSplit: 1, ySplit: 4, showGridLines: false }]
  }
  const lien = (ws: Worksheet, ligne: number, texte: string | null, url: string | null) => {
    if (!texte || !url) return
    const c = ws.getRow(ligne).getCell(1)
    c.value = { text: texte, hyperlink: url }
    c.font = { name: 'Calibri', size: 11, underline: true, color: { argb: 'FF0563C1' } }
  }

  // --- Résumé
  const res = page('Résumé')
  enTete(res, 'Corrections à faire dans BLG avant le 4 janvier 2027', `Comparaison BLG / Sage du ${quand}. Hors commandes DIVBET.`,
    ['Sujet', 'Reste à corriger', 'Déjà corrigé depuis le 27/12', 'Effet dans le compagnon', 'Correction à faire dans BLG', 'Onglet'], [30, 40, 34, 44, 70, 26])
  for (const t of THEMES) {
    const l = rep.lignes.filter((x) => x.theme === t.code)
    const o = l.filter(aCorriger)
    const f = l.filter((x) => x.corrige_le)
    const nf = new Set(f.map((x) => x.piece)).size
    const r = res.addRow([t.onglet, o.length ? volume(t.code, o) : 'Rien', f.length ? `${nf} ${t.code === 'RECEPTIONS' ? 'réceptions' : 'commandes'}, ${f.length} lignes` : '—', t.effet, t.explication, t.feuille])
    r.eachCell((c, i) => { c.font = { name: 'Calibri', size: 11, bold: i === 1 }; c.alignment = { wrapText: true, vertical: 'top' } })
    r.height = 50
  }
  ;[
    ['Dates de réception fournisseurs', 'Presque aucune ligne d’achat datée dans BLG', '', 'Le compagnon prend la date Sage, qui ne vivra plus après la bascule', 'Reprise demandée à BLG ; saisir la date sur les nouvelles commandes', '—'],
    ['Préparations et retours', 'Aucun dans BLG', '', 'Du stock déjà en préparation paraît disponible', 'Dire comment ils seront repris ou soldés avant la bascule', '—'],
  ].forEach((v) => {
    const r = res.addRow(v)
    r.eachCell((c, i) => { c.font = { name: 'Calibri', size: 11, bold: i === 1 }; c.alignment = { wrapText: true, vertical: 'top' } })
    r.height = 34
  })

  // --- 1. Synthèse des commandes clients
  const cc = page('1 Commandes clients')
  enTete(cc, 'Commandes clients gonflées par la reprise', 'Classées par nombre de pièces en trop. Le numéro ouvre la commande dans BLG.',
    ['Commande', 'Client', 'Articles touchés', 'Lignes à corriger', 'Reste à livrer BLG', 'Reste à livrer Sage', 'Pièces en trop'], [13, 38, 11, 11, 12, 12, 12])
  const parPiece = new Map<string, Correction[]>()
  trier(ouvertes.filter((l) => l.theme === 'VENTES')).forEach((l) => parPiece.set(l.piece || '', [...(parPiece.get(l.piece || '') || []), l]))
  const synthese = Array.from(parPiece.entries()).map(([piece, ls]) => {
    const arts = new Map(ls.map((l) => [l.article, l]))
    const blg = Array.from(arts.values()).reduce((s, l) => s + Number(l.qte_blg ?? 0), 0)
    const sage = Array.from(arts.values()).reduce((s, l) => s + Number(l.qte_sage ?? 0), 0)
    return { piece, ls, nb: arts.size, blg, sage }
  }).sort((a, b) => (b.blg - b.sage) - (a.blg - a.sage) || a.piece.localeCompare(b.piece))
  synthese.forEach((x) => {
    const r = cc.addRow([x.piece, x.ls[0].tiers, x.nb, x.ls.length, x.blg, x.sage, null])
    r.getCell(7).value = { formula: `E${r.number}-F${r.number}`, result: x.blg - x.sage }
    r.eachCell((c, i) => { c.font = { name: 'Calibri', size: 11, bold: i === 7 }; if (i > 2) c.numFmt = '#,##0.##' })
    lien(cc, r.number, x.piece, lienBlg(x.ls[0]))
  })
  cc.autoFilter = { from: { row: 4, column: 1 }, to: { row: Math.max(cc.rowCount, 4), column: 7 } }

  // --- Listes
  for (const t of THEMES.slice().sort((a, b) => a.feuille.localeCompare(b.feuille))) {
    const ws = page(t.feuille)
    const n = t.colonnes.length + 1
    enTete(ws, t.onglet, t.explication, [...t.colonnes.map((c) => c.titre), 'Suivi'], [...t.colonnes.map((c) => c.largeur), 14])
    trier(ouvertes.filter((l) => l.theme === t.code)).forEach((l) => {
      const r = ws.addRow([...t.colonnes.map((c) => {
        const v = c.valeur(l)
        return c.format === 'date' && typeof v === 'string' ? new Date(`${v.slice(0, 10)}T00:00:00Z`) : v
      }), libelleSuivi(l)])
      for (let i = 1; i <= n; i++) {
        const c = r.getCell(i)
        const col = t.colonnes[i - 1]
        c.font = { name: 'Calibri', size: 11, bold: !!col?.fort }
        if (col?.format) c.numFmt = NUM[col.format] || 'General'
        if (col?.fort) c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFF4DC' } }
      }
      lien(ws, r.number, l.piece, lienBlg(l))
    })
    ws.autoFilter = { from: { row: 4, column: 1 }, to: { row: Math.max(ws.rowCount, 4), column: n } }
  }
  return (await wb.xlsx.writeBuffer()) as ArrayBuffer
}
