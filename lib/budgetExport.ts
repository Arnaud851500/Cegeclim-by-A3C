// ============================================================================
// lib/budgetExport.ts — Classeur Excel de la construction du budget
// ----------------------------------------------------------------------------
// Créé le 27/12/2026. Un même classeur pour les deux découpages (lib/budgetDetail.ts) :
//   Synthèse, Hypothèses, Budget ventes, Atterrissage, Stock, Budget achats, Historique,
//   Par agence. Les familles se plient et se déplient avec les boutons 1 / 2 d'Excel.
// ============================================================================

import type { Worksheet } from 'exceljs'
import { calculerParAgence, evolutionDe, calculerBudget, trierFamilles, type BaseBudget, type ClientData, type Hypotheses, type StockBudget } from '@/lib/budget'
import { calculerDetail, onglets, type DetailBudget, type Decoupage, type Format, type Noeud, type Valeurs } from '@/lib/budgetDetail'

const VERT = 'FF00463C'
const VERT_CLAIR = 'FFE6F0EA'
const FORT = 'FFF1F8F4'
const NUM: Record<Format, string> = { eur: '#,##0;[Red]-#,##0;-', pct: '+0.0%;[Red]-0.0%;0.0%', mois: '0.0' }
/** Taux qui ne sont pas des évolutions : sans signe +. */
const TAUX = '0.0%;[Red]-0.0%'

type Contexte = {
  decoupage: Decoupage
  scenario: string
  modifie: boolean
  agence: string | null
  base: BaseBudget
  /** Hypothèses saisies, et les mêmes après application de la couverture visée. */
  h: Hypotheses
  hCalc: Hypotheses
  clients: ClientData[]
  stock: StockBudget | null
  detail: DetailBudget
}

const nombre = (v: number) => (Number.isFinite(v) ? Math.round(v * 1e6) / 1e6 : null)
const fmtDate = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('fr-FR') : '—')

function titre(ws: Worksheet, texte: string, sous: string) {
  ws.addRow([texte]).font = { name: 'Calibri', bold: true, size: 16, color: { argb: VERT } }
  ws.addRow([sous]).font = { name: 'Calibri', size: 11, italic: true, color: { argb: 'FF53665F' } }
  ws.addRow([])
}

function entete(ws: Worksheet, cellules: string[], premiereNum = 2) {
  const r = ws.addRow(cellules)
  r.height = 44
  r.eachCell((c, i) => {
    c.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } }
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: VERT } }
    c.alignment = { wrapText: true, vertical: 'middle', horizontal: i < premiereNum ? 'left' : 'right' }
  })
  return r
}

function fond(ws: Worksheet, ligne: number, nbCol: number, argb: string) {
  for (let i = 1; i <= nbCol; i++) ws.getRow(ligne).getCell(i).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb } }
}

export async function genererClasseurBudget(x: Contexte): Promise<ArrayBuffer> {
  const { default: ExcelJS } = await import('exceljs')
  const { base, h, hCalc, clients, stock, agence, decoupage } = x
  const N = base.annee
  const B = N + 1
  const res = calculerDetail(x.detail, base, hCalc, clients, stock, decoupage, agence)
  const perimetre = agence ? `Agence ${agence}` : 'Entreprise'
  const contexte = `Scénario « ${x.scenario} »${x.modifie ? ' (modifications non enregistrées)' : ''} · ${perimetre} · photo du ${fmtDate(base.photo)} · dernière facture ${fmtDate(base.derniere_facture)} · montants en € HT`
  const wb = new ExcelJS.Workbook()
  wb.creator = 'Compagnon CEGECLIM'
  const pageDe = (nom: string) => wb.addWorksheet(nom, {
    pageSetup: { orientation: 'landscape', paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
    properties: { outlineLevelRow: 1 },
    views: [{ showGridLines: false }],
  })
  const tousOnglets = onglets(N).filter((o) => !(o.entrepriseSeule && (agence || !stock)))

  // --- Synthèse ---------------------------------------------------------------
  {
    const ws = pageDe('Synthèse')
    titre(ws, `Construction du budget ${B}`, contexte)
    entete(ws, ['Du réalisé au budget', 'Montant'])
    const T = res.total
    const pont: [string, number, boolean?][] = [
      [`Atterrissage ${N}`, T.atterrissage, true], ['Clients sortants', -T.perte], ['Évolution du marché', T.effetIso], ['Développement des agences', T.agences],
      ['Boni portefeuille (carnet accumulé)', T.boni], ['Nouveaux départements', T.depts], ['Transferts grands comptes Hitachi', T.grandsComptes], [`Budget de ventes ${B}`, T.budget, true],
      [`Coût des ventes ${B}`, T.coutN1],
      ...(agence ? [] : [[`Variation de stock ${B}`, T.varStock] as [string, number]]),
      [`Budget d’achats ${B}`, T.achats, true],
    ]
    pont.forEach(([l, v, fort]) => {
      const r = ws.addRow([l, nombre(v)])
      r.getCell(2).numFmt = NUM.eur
      if (fort) { r.font = { name: 'Calibri', size: 11, bold: true }; fond(ws, r.number, 2, VERT_CLAIR) }
    })
    ws.addRow([])
    const cols: [string, (v: Valeurs) => number, string][] = [
      [`Facturé ${N - 1}`, (v) => v.h1, NUM.eur], [`Atterrissage ${N}`, (v) => v.atterrissage, NUM.eur], [`Budget ventes ${B}`, (v) => v.budget, NUM.eur],
      [`Évolution ${B}/${N}`, (v) => (v.atterrissage > 0 ? v.budget / v.atterrissage - 1 : NaN), NUM.pct],
      ...(agence || !stock ? [] : [
        [`Stock 01/01/${N}`, (v: Valeurs) => v.stockOuverture, NUM.eur], ['Stock actuel', (v: Valeurs) => v.stockActuel, NUM.eur],
        [`Stock visé fin ${B}`, (v: Valeurs) => v.stockCible, NUM.eur],
      ] as [string, (v: Valeurs) => number, string][]),
      [`Budget achats ${B}`, (v) => v.achats, NUM.eur], [`dont Hitachi ${B}`, (v) => v.achatsHitachi, NUM.eur],
    ]
    entete(ws, [decoupage === 'sage' ? 'Famille macro' : 'Famille BLG', ...cols.map((c) => c[0])])
    const ligne = (l: string, v: Valeurs, total = false) => {
      const r = ws.addRow([l, ...cols.map((c) => nombre(c[1](v)))])
      cols.forEach((c, i) => { r.getCell(i + 2).numFmt = c[2] })
      if (total) { r.font = { name: 'Calibri', size: 11, bold: true }; fond(ws, r.number, cols.length + 1, VERT_CLAIR) }
    }
    res.noeuds.forEach((n) => ligne(n.libelle, n.v))
    ligne('Total', res.total, true)
    ws.addRow([])
    entete(ws, ['Contrôle avec l’écran', 'Écran', 'Ce classeur', 'Écart', 'Remarque'])
    res.controles.forEach((c) => {
      const r = ws.addRow([c.libelle, nombre(c.ecran), nombre(c.detail), nombre(Math.round(c.detail - c.ecran)), c.note ?? ''])
      ;[2, 3, 4].forEach((i) => { r.getCell(i).numFmt = NUM.eur })
    })
    ws.getColumn(1).width = 42
    for (let i = 2; i <= 11; i++) ws.getColumn(i).width = 17
  }

  // --- Hypothèses -------------------------------------------------------------
  {
    const ws = pageDe('Hypothèses')
    titre(ws, `Hypothèses du budget ${B}`, `${contexte}. Elles se saisissent par famille macro dans l’écran Construction du budget.`)
    entete(ws, ['Hypothèse générale', 'Valeur', 'Unité'])
    const gen: [string, number, string][] = [
      ['Préparations (PL) sorties avant le 31/12', h.tauxPl, '%'],
      ['Commandes dues au 31/12 réellement sorties', h.tauxCdc, '%'],
      ['Nouveaux départements : CA en année pleine', h.depts.montantK, 'k€'],
      ['Nouveaux départements : mois d’activité', h.depts.mois, 'mois'],
      ['Transferts grands comptes Hitachi', h.grandsComptes.montantK, 'k€'],
    ]
    gen.forEach((g) => { ws.addRow(g).getCell(2).numFmt = '#,##0.##' })
    ws.addRow([])
    entete(ws, ['Famille macro', 'Évolution du marché', 'Résorption de l’excès de carnet', 'Boni portefeuille saisi (k€)', 'Part des nouveaux départements', 'Part des grands comptes', 'Couverture de stock visée (mois)', `Variation de stock ${B} (k€)`, `Taux de marge ${N}`, `Part Hitachi ${N}`])
    const macroEnt = calculerBudget(base, hCalc, clients, null).lignes
    macroEnt.forEach((l) => {
      const f = l.famille
      const r = ws.addRow([f, evolutionDe(h, null, f) / 100, l.boniSaisi ? null : (h.resorption[f] ?? 0) / 100, l.boniSaisi ? h.boniK[f] : null, (h.depts.mix[f] ?? 0) / 100, (h.grandsComptes.mix[f] ?? 0) / 100, h.couvCible?.[f] || null, hCalc.stockK[f] || null, nombre(l.tauxMarge), nombre(l.partHitachi)])
      r.getCell(2).numFmt = NUM.pct
      ;[3, 5, 6, 9, 10].forEach((i) => { r.getCell(i).numFmt = TAUX })
      ;[4, 7, 8].forEach((i) => { r.getCell(i).numFmt = '#,##0.#;[Red]-#,##0.#' })
    })
    ws.addRow([])
    entete(ws, ['Développement d’agence', 'Croissance en plus du marché'])
    h.agences.forEach((a) => { ws.addRow([a.agence, a.pct / 100]).getCell(2).numFmt = NUM.pct })
    ws.addRow([])
    entete(ws, ['Client sortant', 'Part du CA perdue', `CA ${N}`])
    h.clientsSortants.forEach((c) => {
      const r = ws.addRow([`${c.nom} (${c.code})`, c.pct / 100, nombre(clients.find((y) => y.code === c.code)?.ca ?? NaN)])
      r.getCell(2).numFmt = '0%'
      r.getCell(3).numFmt = NUM.eur
    })
    const propres = Object.entries(h.evolutionAgence ?? {}).flatMap(([ag, m]) => Object.entries(m).map(([f, p]) => [ag, f, p] as const))
    if (propres.length) {
      ws.addRow([])
      entete(ws, ['Évolution propre à une agence', 'Famille macro', 'Évolution'], 3)
      propres.forEach(([ag, f, p]) => { ws.addRow([ag, f, p / 100]).getCell(3).numFmt = NUM.pct })
    }
    ws.addRow([])
    ;[
      'Règles de calcul du détail',
      'Chaque article garde les hypothèses de sa famille macro ; le total du détail redonne l’écran.',
      'Facturé, expédié, carnet, historique, clients sortants et stocks : chiffres réels de chaque famille.',
      'Boni portefeuille : réparti selon l’excès de carnet. Nouveaux départements et grands comptes : répartis selon l’atterrissage.',
      'Coût des ventes : marge propre de chaque famille, recalée sur le total de la famille macro.',
      'Kits PV : le prix de vente est porté par le kit (famille Kits PV dans Sage, Texte dans BLG) et le coût par les composants ; leurs marges se lisent ensemble.',
      'Stock visé : couverture cible × coût des ventes de la famille. Budget achats : coût des ventes + variation de stock.',
    ].forEach((t, i) => { ws.addRow([t]).font = i === 0 ? { name: 'Calibri', size: 11, bold: true, color: { argb: VERT } } : { name: 'Calibri', size: 11, color: { argb: 'FF53665F' } } })
    ws.getColumn(1).width = 46
    for (let i = 2; i <= 10; i++) ws.getColumn(i).width = 17
  }

  // --- Onglets par famille ----------------------------------------------------
  tousOnglets.forEach((o) => {
    const ws = pageDe(o.titre)
    titre(ws, o.titre, `${o.intro} ${contexte}`)
    const fixes = decoupage === 'sage' ? ['Famille macro / famille Sage', 'Code famille Sage'] : ['Famille BLG / sous-famille BLG', 'Hypothèses de la famille macro']
    const nf = fixes.length
    const e = entete(ws, [...fixes, ...o.colonnes.map((c) => c.titre)], nf + 1)
    ws.properties.outlineProperties = { summaryBelow: false, summaryRight: false }
    ws.views = [{ state: 'frozen', xSplit: 1, ySplit: e.number, showGridLines: false }]
    const nc = nf + o.colonnes.length
    const ecrire = (n: { libelle: string; second: string; v: Valeurs }, niveau: 0 | 1 | 2) => {
      const r = ws.addRow([n.libelle, n.second, ...o.colonnes.map((c) => nombre(c.val(n.v)))])
      o.colonnes.forEach((c, i) => {
        const cel = r.getCell(nf + 1 + i)
        cel.numFmt = c.f === 'pct' && !c.titre.startsWith('Évolution') && !c.titre.startsWith('Budget') ? TAUX : NUM[c.f]
        if (c.fort) { cel.font = { name: 'Calibri', size: 11, bold: true }; if (niveau === 1) cel.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: FORT } } }
      })
      if (niveau === 1) { r.outlineLevel = 1; r.getCell(1).alignment = { indent: 2 } }
      else { r.font = { name: 'Calibri', size: 11, bold: true }; fond(ws, r.number, nc, niveau === 2 ? 'FFCFE3DA' : VERT_CLAIR) }
    }
    const second = (n: Noeud) => (decoupage === 'sage' ? n.code : n.macros.join(', '))
    res.noeuds.forEach((n) => {
      ecrire({ libelle: n.libelle, second: second(n), v: n.v }, 0)
      n.enfants.forEach((f) => ecrire({ libelle: f.libelle, second: second(f), v: f.v }, 1))
    })
    ecrire({ libelle: 'Total', second: '', v: res.total }, 2)
    ws.getColumn(1).width = 44
    ws.getColumn(2).width = 20
    for (let i = nf + 1; i <= nc; i++) ws.getColumn(i).width = 16
    ws.pageSetup.printTitlesRow = `${e.number}:${e.number}`
  })

  // --- Par agence (entreprise) --------------------------------------------------
  if (!agence) {
    const ws = pageDe('Par agence')
    titre(ws, `Budget ${B} par agence`, `${contexte}. Budget d’achats des agences sans variation de stock.`)
    const pa = calculerParAgence(base, hCalc, clients)
    entete(ws, ['Agence', `Atterrissage ${N}`, 'Variation du carnet', 'Clients sortants', 'Évolution du marché', 'Développement agence', 'Boni portefeuille', `Budget ventes ${B}`, 'Évolution', `Achats ${B} hors stock`])
    const ecrire = (l: (string | number | null)[], total = false) => {
      const r = ws.addRow(l)
      for (let i = 2; i <= 10; i++) r.getCell(i).numFmt = i === 9 ? NUM.pct : NUM.eur
      if (total) { r.font = { name: 'Calibri', size: 11, bold: true }; fond(ws, r.number, 10, VERT_CLAIR) }
    }
    pa.lignes.forEach((a) => ecrire([a.agence, ...[a.atterrissage, a.varCarnet, -a.perte, a.effetIso, a.agences, a.boni, a.budget, a.atterrissage ? a.budget / a.atterrissage - 1 : NaN, a.achats].map(nombre)]))
    ecrire(['Non réparti (nouveaux départements, grands comptes)', null, null, null, null, null, null, nombre(pa.nonReparti), null, null])
    const E = pa.entreprise
    const varStock = Object.values(hCalc.stockK).reduce((a, v) => a + (Number(v) || 0) * 1000, 0)
    ecrire(['Entreprise', ...[E.atterrissage, E.varCarnet, -E.perte, E.effetIso, E.agences, E.boni, E.budget, E.budget / E.atterrissage - 1, E.achats - varStock].map(nombre)], true)
    ws.addRow([])
    const fams = trierFamilles(base.familles).map((f) => f.famille)
    entete(ws, [`Budget ventes ${B} par famille macro`, ...fams, 'Total'])
    pa.lignes.forEach((a) => {
      const m = new Map(calculerBudget(base, hCalc, clients, a.agence).lignes.map((l) => [l.famille, l.budget]))
      const r = ws.addRow([a.agence, ...fams.map((f) => nombre(m.get(f) ?? 0)), nombre(a.budget)])
      r.eachCell((c, i) => { if (i > 1) c.numFmt = NUM.eur })
    })
    ws.getColumn(1).width = 46
    for (let i = 2; i <= fams.length + 2; i++) ws.getColumn(i).width = 16
  }

  return corrigerOrdreSheetPr((await wb.xlsx.writeBuffer()) as ArrayBuffer)
}

/**
 * ExcelJS écrit <pageSetUpPr> avant <outlinePr> quand un onglet a les deux (ajustement à la page et
 * lignes repliables). Le format impose l'ordre inverse : Excel déclare sinon le fichier corrompu.
 */
async function corrigerOrdreSheetPr(buf: ArrayBuffer): Promise<ArrayBuffer> {
  const { default: JSZip } = await import('jszip')
  const zip = await JSZip.loadAsync(buf)
  await Promise.all(zip.file(/^xl\/worksheets\/sheet\d+\.xml$/).map(async (f) => {
    const xml = await f.async('string')
    zip.file(f.name, xml.replace(/(<pageSetUpPr\b[^>]*\/>)(<outlinePr\b[^>]*\/>)/, '$2$1'))
  }))
  return zip.generateAsync({ type: 'arraybuffer', compression: 'DEFLATE' })
}

export async function telechargerClasseurBudget(x: Contexte) {
  const buf = await genererClasseurBudget(x)
  const url = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }))
  const a = document.createElement('a')
  a.href = url
  const net = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w-]+/g, '_')
  a.download = `budget_${x.base.annee + 1}_${x.decoupage === 'sage' ? 'familles_sage' : 'familles_BLG'}_${net(x.scenario)}${x.agence ? `_${net(x.agence)}` : ''}.xlsx`
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 10000)
}
