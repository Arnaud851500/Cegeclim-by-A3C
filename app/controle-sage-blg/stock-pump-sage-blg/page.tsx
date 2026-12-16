'use client';

/**
 * Page « Stock & PUMP SAGE ↔ BLG » (08/12/2026)
 * ---------------------------------------------
 * Compare, par référence et par dépôt, la photo du stock SAGE du soir (23h20,
 * public.stock_depot_snapshot_journalier) au stock BLG (blg.article_part_stock), en quantité et en PUMP.
 *
 * Source : RPC get_controle_stock_valeur_sage_blg() (droit Projet BLG) → vue v_controle_stock_valeur_sage_blg
 * (migrations 20261208c / 20261208d).
 *  - La photo SAGE ne contient que des quantités : la valeur SAGE est reconstituée avec le CMUP dépôt actuel
 *    de sage.stock_depot (CMUP article à défaut).
 *  - Le champ « PUMP » par dépôt de BLG contient le plus souvent le PUMP unitaire, mais parfois la valeur
 *    totale du stock : la vue le détecte (interpretation_champ_blg) et ramène pump_blg / valeur_blg à l'unité.
 *
 * 16/12/2026 : identifiants article (ID BLG, réf. interne, réf. fournisseur, fournisseur) dans l'export
 *   Excel (migration 20261216b) + export CSV « PUMP à mettre à jour » : une ligne par article BLG, une
 *   colonne PUMP par dépôt, renseignée avec le CMUP SAGE quand le PUMP BLG est absent ou différent.
 *
 * 16/12/2026 (bis) : rectifications PAMP saisies dans BLG (blg.article_part_movement_price_history, lignes
 *   reset, migration 20261216c) : statuts « Rectification en attente » (recalcul de nuit pas passé) et
 *   « Rectification non appliquée » (recalcul passé sans effet : stock ≤ 0 au moment de la saisie). Les
 *   rectifications en attente ne sont plus proposées dans le CSV.
 *
 * 16/12/2026 (ter) : case « Exclure les fournisseurs non reconnus par l'import BLG » pour le CSV : fiches
 *   tiers taguées « Cloture » (fournisseur_cloture, migration 20261216d) + fournisseurs sans
 *   correspondance constatée à l'import (FOURNISSEURS_SANS_CORRESPONDANCE_IMPORT).
 *
 * Route : /controle-sage-blg/stock-pump-sage-blg (bloc « Projet BLG », droit can_projetblg)
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase } from '@/lib/supabaseClient';
import ExcelJS from 'exceljs';

const C = {
  marine: '#0B1220',
  creme: '#F5F3EC',
  sauge: '#A6A181',
  alerte: '#C1683C',
  ligne: '#E4E0D4',
  blanc: '#FFFFFF',
  vert: '#3E7A4E',
  rouge: '#B0442E',
  bleu: '#2F6690',
  gris: '#8A8474',
  texte2: '#5B5646',
  jaune: '#B58A2A',
  violet: '#7A5EA8',
};

type Ligne = {
  reference_article: string;
  designation: string | null;
  famille: string | null;
  fournisseur_principal: string | null;
  depot: string;
  code_depot_blg: string | null;
  qte_sage_photo: number;
  qte_blg: number;
  ecart_qte: number;
  cmup_sage: number | null;
  cmup_origine: string | null;
  valeur_sage: number | null;
  champ_pump_blg_brut: number | null;
  interpretation_champ_blg: string | null;
  pump_blg: number | null;
  valeur_blg: number | null;
  ecart_pump_pct: number | null;
  ecart_valeur: number | null;
  statut: string;
  photo_sage_le: string | null;
  blg_synchro_le: string | null;
  id_blg: number | null;
  ref_interne: string | null;
  ref_fournisseur: string | null;
  fournisseur: string | null;
  blg_warehouse_id: number | null;
  pamp_rectifie: number | null;
  pamp_rectifie_le: string | null;
  rectification_statut: 'en attente' | 'appliquée' | 'non appliquée' | null;
  fournisseur_code_blg: string | null;
  fournisseur_cloture: boolean | null;
};

/**
 * Fournisseurs actifs que l'import « Importer une liste d'articles » de BLG ne reconnaît pas
 * (constaté le 16/12/2026, cause non visible dans les données synchronisées) — codes BLG.
 */
const FOURNISSEURS_SANS_CORRESPONDANCE_IMPORT = new Set(['fA0029F', 'fA0013F', 'fD0003F', 'fS0019F']);
const fournisseurNonImportable = (l: Ligne) =>
  Boolean(l.fournisseur_cloture) || FOURNISSEURS_SANS_CORRESPONDANCE_IMPORT.has(l.fournisseur_code_blg ?? '');

/** PUMP BLG à remplacer par le CMUP SAGE : absent, champ = valeur totale, ou écart > max(1 %, 0,02 €). */
const pumpAMettreAJour = (l: Ligne): boolean => {
  if (l.cmup_sage == null || l.id_blg == null) return false;
  // Déjà saisie dans BLG avec le CMUP SAGE, en attente du recalcul de nuit : ne pas la ressaisir.
  if (l.rectification_statut === 'en attente' && l.pamp_rectifie != null
    && Math.abs(l.pamp_rectifie - l.cmup_sage) <= Math.max(0.01 * l.cmup_sage, 0.02)) return false;
  if (l.qte_sage_photo <= 0 && l.qte_blg <= 0) return false;
  if (l.pump_blg == null || l.interpretation_champ_blg === 'valeur totale') return true;
  return Math.abs(l.pump_blg - l.cmup_sage) > Math.max(0.01 * l.cmup_sage, 0.02);
};

/** Ordre des colonnes dépôt du CSV : agences, FMS, puis transits et autres. */
const ordreDepot = (d: string) => (d.startsWith('TRANSIT') ? 2 : d === 'FMS' ? 1 : d.endsWith('CEGECLIM') ? 0 : 3);

const csvCellule = (v: string | number | null | undefined): string => {
  if (v == null) return '';
  const t = typeof v === 'number' ? v.toFixed(4).replace('.', ',') : String(v);
  return /[";\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
};

const STATUTS: { code: string; couleur: string; aide: string }[] = [
  { code: 'Écart quantité', couleur: C.rouge, aide: 'La quantité BLG diffère de la photo SAGE du soir.' },
  { code: 'Écart PUMP', couleur: C.alerte, aide: 'Quantités identiques, PUMP BLG différent du CMUP SAGE de plus de 1 % (PUMP BLG à 0 compris).' },
  { code: 'Rectification en attente', couleur: C.bleu, aide: 'Rectification PAMP saisie dans BLG avec le CMUP SAGE : BLG ne recalcule le PAMP que la nuit (~21h35), visible ici après la synchro du matin.' },
  { code: 'Rectification non appliquée', couleur: C.rouge, aide: 'Une rectification PAMP a été saisie dans BLG mais le recalcul de nuit ne l’a pas prise (constaté quand le stock du dépôt était ≤ 0 au moment de la saisie). À ressaisir.' },
  { code: 'Sans valeur BLG', couleur: C.jaune, aide: 'Quantités identiques, aucun PUMP renseigné dans BLG pour ce dépôt.' },
  { code: 'Champ BLG = valeur totale', couleur: C.violet, aide: 'Le champ PUMP de BLG contient la valeur totale du stock ; ramené à l’unité, il est cohérent avec SAGE.' },
  { code: 'Sans CMUP SAGE', couleur: C.gris, aide: 'Pas de CMUP exploitable dans SAGE (stock dépôt nul ou négatif).' },
  { code: 'Pas de stock BLG', couleur: C.gris, aide: 'Stock nul ou négatif dans BLG.' },
  { code: 'OK', couleur: C.vert, aide: 'Quantités identiques et PUMP à ±1 %.' },
];
const couleurStatut = (s: string) => STATUTS.find((x) => x.code === s)?.couleur ?? C.gris;

const nf0 = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 });
const nf2 = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmt0 = (v: number | null | undefined) => (v == null ? '—' : nf0.format(v));
const fmt2 = (v: number | null | undefined) => (v == null ? '—' : nf2.format(v));
const fmtDateHeure = (v: string | null | undefined) => {
  if (!v) return '—';
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? v : d.toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });
};
const num = (v: unknown): number | null => (v == null || v === '' ? null : Number(v));

type Tri = { col: keyof Ligne; sens: 1 | -1 };
const PAGE = 200;

export default function StockPumpSageBlgPage() {
  const [lignes, setLignes] = useState<Ligne[]>([]);
  const [genereAt, setGenereAt] = useState<string | null>(null);
  const [chargement, setChargement] = useState(true);
  const [erreur, setErreur] = useState<string | null>(null);

  const [statuts, setStatuts] = useState<Set<string>>(new Set());
  const [depot, setDepot] = useState('');
  const [famille, setFamille] = useState('');
  const [fournisseur, setFournisseur] = useState('');
  const [recherche, setRecherche] = useState('');
  const [seuilPct, setSeuilPct] = useState('');
  const [seuilValeur, setSeuilValeur] = useState('');
  const [tri, setTri] = useState<Tri>({ col: 'ecart_valeur', sens: 1 });
  const [nbAffiches, setNbAffiches] = useState(PAGE);

  const charger = useCallback(async () => {
    setChargement(true);
    setErreur(null);
    const { data, error } = await supabase.rpc('get_controle_stock_valeur_sage_blg');
    if (error) {
      setErreur(error.message);
      setLignes([]);
    } else {
      const brut = ((data as { lignes?: Record<string, unknown>[] })?.lignes ?? []) as Record<string, unknown>[];
      setLignes(
        brut.map((r) => ({
          ...(r as unknown as Ligne),
          qte_sage_photo: num(r.qte_sage_photo) ?? 0,
          qte_blg: num(r.qte_blg) ?? 0,
          ecart_qte: num(r.ecart_qte) ?? 0,
          cmup_sage: num(r.cmup_sage),
          valeur_sage: num(r.valeur_sage),
          champ_pump_blg_brut: num(r.champ_pump_blg_brut),
          pump_blg: num(r.pump_blg),
          valeur_blg: num(r.valeur_blg),
          ecart_pump_pct: num(r.ecart_pump_pct),
          ecart_valeur: num(r.ecart_valeur),
          id_blg: num(r.id_blg),
          blg_warehouse_id: num(r.blg_warehouse_id),
          pamp_rectifie: num(r.pamp_rectifie),
        })),
      );
      setGenereAt((data as { genere_at?: string })?.genere_at ?? null);
    }
    setChargement(false);
  }, []);

  useEffect(() => {
    void charger();
  }, [charger]);

  const depots = useMemo(() => [...new Set(lignes.map((l) => l.depot))].sort(), [lignes]);
  const familles = useMemo(() => [...new Set(lignes.map((l) => l.famille).filter(Boolean) as string[])].sort(), [lignes]);
  const fournisseurs = useMemo(() => [...new Set(lignes.map((l) => l.fournisseur_principal).filter(Boolean) as string[])].sort(), [lignes]);
  const photo = useMemo(() => lignes.find((l) => l.photo_sage_le)?.photo_sage_le ?? null, [lignes]);

  // Filtres hors statut (pour que les compteurs de statut restent lisibles)
  const filtresBase = useMemo(() => {
    const q = recherche.trim().toUpperCase();
    const sp = seuilPct.trim() === '' ? null : Math.abs(Number(seuilPct.replace(',', '.')));
    const sv = seuilValeur.trim() === '' ? null : Math.abs(Number(seuilValeur.replace(',', '.')));
    return lignes.filter((l) => {
      if (depot && l.depot !== depot) return false;
      if (famille && l.famille !== famille) return false;
      if (fournisseur && l.fournisseur_principal !== fournisseur) return false;
      if (q && !l.reference_article.toUpperCase().includes(q) && !(l.designation ?? '').toUpperCase().includes(q)) return false;
      if (sp != null && !Number.isNaN(sp) && (l.ecart_pump_pct == null || Math.abs(l.ecart_pump_pct) < sp)) return false;
      if (sv != null && !Number.isNaN(sv) && (l.ecart_valeur == null || Math.abs(l.ecart_valeur) < sv)) return false;
      return true;
    });
  }, [lignes, depot, famille, fournisseur, recherche, seuilPct, seuilValeur]);

  const filtrees = useMemo(() => {
    const f = statuts.size ? filtresBase.filter((l) => statuts.has(l.statut)) : filtresBase;
    const { col, sens } = tri;
    return [...f].sort((a, b) => {
      const va = a[col];
      const vb = b[col];
      if (va == null && vb == null) return 0;
      if (va == null) return 1;
      if (vb == null) return -1;
      if (col === 'ecart_valeur' || col === 'ecart_pump_pct') {
        return sens * (Math.abs(Number(vb)) - Math.abs(Number(va)));
      }
      if (typeof va === 'number' && typeof vb === 'number') return sens * (va - vb);
      return sens * String(va).localeCompare(String(vb), 'fr');
    });
  }, [filtresBase, statuts, tri]);

  useEffect(() => setNbAffiches(PAGE), [filtrees]);

  const parStatut = useMemo(() => {
    const m = new Map<string, number>();
    for (const l of filtresBase) m.set(l.statut, (m.get(l.statut) ?? 0) + 1);
    return m;
  }, [filtresBase]);

  const totaux = useMemo(() => {
    let vs = 0, vb = 0, ecartAbs = 0, ecQ = 0;
    for (const l of filtrees) {
      vs += l.valeur_sage ?? 0;
      vb += l.valeur_blg ?? 0;
      ecartAbs += Math.abs(l.ecart_valeur ?? 0);
      if (l.ecart_qte !== 0) ecQ++;
    }
    return { vs, vb, ecartAbs, ecQ };
  }, [filtrees]);

  const parDepot = useMemo(() => {
    const m = new Map<string, { nb: number; ecQ: number; ecP: number; sansVal: number; vs: number; vb: number }>();
    for (const l of filtrees) {
      const d = m.get(l.depot) ?? { nb: 0, ecQ: 0, ecP: 0, sansVal: 0, vs: 0, vb: 0 };
      d.nb++;
      if (l.statut === 'Écart quantité') d.ecQ++;
      if (l.statut === 'Écart PUMP') d.ecP++;
      if (l.statut === 'Sans valeur BLG') d.sansVal++;
      d.vs += l.valeur_sage ?? 0;
      d.vb += l.valeur_blg ?? 0;
      m.set(l.depot, d);
    }
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0], 'fr'));
  }, [filtrees]);

  const basculerStatut = (s: string) =>
    setStatuts((prev) => {
      const n = new Set(prev);
      if (n.has(s)) n.delete(s);
      else n.add(s);
      return n;
    });

  const trier = (col: keyof Ligne) =>
    setTri((t) => (t.col === col ? { col, sens: (t.sens === 1 ? -1 : 1) as 1 | -1 } : { col, sens: 1 }));

  const exporter = async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Stock & PUMP SAGE-BLG');
    ws.columns = [
      { header: 'ID BLG', key: 'id_blg', width: 9 },
      { header: 'Réf. interne', key: 'ref_interne', width: 20 },
      { header: 'Réf. fournisseur', key: 'ref_fournisseur', width: 20 },
      { header: 'Fournisseur', key: 'fournisseur', width: 26 },
      { header: 'Référence SAGE', key: 'reference_article', width: 20 },
      { header: 'Désignation', key: 'designation', width: 40 },
      { header: 'Famille', key: 'famille', width: 14 },
      { header: 'Code fournisseur SAGE', key: 'fournisseur_principal', width: 12 },
      { header: 'Dépôt', key: 'depot', width: 26 },
      { header: 'Code dépôt BLG', key: 'code_depot_blg', width: 14 },
      { header: 'Qté SAGE (photo soir)', key: 'qte_sage_photo', width: 12 },
      { header: 'Qté BLG', key: 'qte_blg', width: 10 },
      { header: 'Écart qté', key: 'ecart_qte', width: 10 },
      { header: 'CMUP SAGE', key: 'cmup_sage', width: 12 },
      { header: 'Origine CMUP', key: 'cmup_origine', width: 10 },
      { header: 'Valeur SAGE', key: 'valeur_sage', width: 14 },
      { header: 'Champ PUMP BLG (brut)', key: 'champ_pump_blg_brut', width: 14 },
      { header: 'Interprétation champ BLG', key: 'interpretation_champ_blg', width: 18 },
      { header: 'PUMP BLG', key: 'pump_blg', width: 12 },
      { header: 'Valeur BLG', key: 'valeur_blg', width: 14 },
      { header: 'Écart PUMP %', key: 'ecart_pump_pct', width: 11 },
      { header: 'Écart valeur', key: 'ecart_valeur', width: 13 },
      { header: 'Statut', key: 'statut', width: 24 },
      { header: 'PAMP rectifié BLG', key: 'pamp_rectifie', width: 13 },
      { header: 'Rectifié le', key: 'pamp_rectifie_le', width: 17 },
      { header: 'Rectification', key: 'rectification_statut', width: 14 },
      { header: 'Photo SAGE le', key: 'photo_sage_le', width: 17 },
      { header: 'Synchro BLG le', key: 'blg_synchro_le', width: 17 },
    ];
    for (const l of filtrees) {
      ws.addRow({
        ...l,
        photo_sage_le: l.photo_sage_le ? new Date(l.photo_sage_le) : null,
        blg_synchro_le: l.blg_synchro_le ? new Date(l.blg_synchro_le) : null,
        pamp_rectifie_le: l.pamp_rectifie_le ? new Date(l.pamp_rectifie_le) : null,
      });
    }
    ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0B1220' } };
    ws.views = [{ state: 'frozen', ySplit: 1 }];
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: ws.columns.length } };
    for (const k of ['cmup_sage', 'pump_blg', 'champ_pump_blg_brut', 'pamp_rectifie']) ws.getColumn(k).numFmt = '#,##0.0000';
    for (const k of ['valeur_sage', 'valeur_blg', 'ecart_valeur', 'ecart_pump_pct']) ws.getColumn(k).numFmt = '#,##0.00';
    for (const k of ['photo_sage_le', 'blg_synchro_le', 'pamp_rectifie_le']) ws.getColumn(k).numFmt = 'dd/mm/yyyy hh:mm';

    const buf = await wb.xlsx.writeBuffer();
    const url = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `controle-stock-pump-sage-blg_${(photo ?? new Date().toISOString()).slice(0, 10)}.xlsx`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Lignes dont le PUMP BLG doit prendre le CMUP SAGE (respecte les filtres de l'écran).
  const [exclureNonImportables, setExclureNonImportables] = useState(true);
  const lignesPumpAMajToutes = useMemo(() => filtrees.filter(pumpAMettreAJour), [filtrees]);
  const lignesPumpAMaj = useMemo(
    () => (exclureNonImportables ? lignesPumpAMajToutes.filter((l) => !fournisseurNonImportable(l)) : lignesPumpAMajToutes),
    [lignesPumpAMajToutes, exclureNonImportables],
  );
  const nbArticlesNonImportables = useMemo(
    () => new Set(lignesPumpAMajToutes.filter(fournisseurNonImportable).map((l) => l.id_blg)).size,
    [lignesPumpAMajToutes],
  );
  const nbArticlesPumpAMaj = useMemo(() => new Set(lignesPumpAMaj.map((l) => l.id_blg)).size, [lignesPumpAMaj]);

  const exporterCsvPump = () => {
    const depots = [...new Set(lignesPumpAMaj.map((l) => l.depot))].sort((a, b) => ordreDepot(a) - ordreDepot(b) || a.localeCompare(b, 'fr'));
    const codeDepot = new Map<string, string>();
    for (const l of lignes) if (l.code_depot_blg && !codeDepot.has(l.depot)) codeDepot.set(l.depot, l.code_depot_blg);
    const parArticle = new Map<number, { l: Ligne; pumps: Map<string, number> }>();
    for (const l of lignesPumpAMaj) {
      const id = l.id_blg as number;
      const a = parArticle.get(id) ?? { l, pumps: new Map<string, number>() };
      a.pumps.set(l.depot, l.cmup_sage as number);
      parArticle.set(id, a);
    }
    const entete = ['ID BLG', 'Réf. interne', 'Réf. fournisseur', 'Fournisseur',
      ...depots.map((d) => `PUMP ${d}${codeDepot.get(d) ? ` (${codeDepot.get(d)})` : ''}`)];
    const corps = [...parArticle.values()]
      .sort((x, y) => (x.l.ref_interne ?? '').localeCompare(y.l.ref_interne ?? '', 'fr'))
      .map(({ l, pumps }) => [l.id_blg, l.ref_interne, l.ref_fournisseur, l.fournisseur, ...depots.map((d) => pumps.get(d) ?? null)]);
    const csv = '\uFEFF' + [entete, ...corps].map((r) => r.map(csvCellule).join(';')).join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `pump-blg-a-mettre-a-jour_${(photo ?? new Date().toISOString()).slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const th = (col: keyof Ligne, libelle: string, droite = false) => (
    <th
      onClick={() => trier(col)}
      style={{ ...thStyle, textAlign: droite ? 'right' : 'left', cursor: 'pointer' }}
      title="Trier"
    >
      {libelle}
      {tri.col === col ? (tri.sens === 1 ? ' ▼' : ' ▲') : ''}
    </th>
  );

  return (
    <main style={{ background: C.creme, minHeight: '100vh', padding: '24px 28px 60px', color: C.marine, fontFamily: 'var(--font-body, "IBM Plex Sans", sans-serif)' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', justifyContent: 'space-between', gap: 16 }}>
        <div>
          <div style={{ fontFamily: '"IBM Plex Mono", monospace', fontSize: 12, letterSpacing: '0.18em', textTransform: 'uppercase', color: C.sauge }}>
            Projet BLG · Stocks
          </div>
          <h1 style={{ fontFamily: '"Space Grotesk", sans-serif', fontSize: 30, margin: '6px 0 4px', letterSpacing: '-0.02em' }}>
            Stock &amp; PUMP SAGE ↔ BLG
          </h1>
          <div style={{ fontSize: 14, color: C.texte2, maxWidth: 900 }}>
            Comparaison par référence et par dépôt de la photo du stock SAGE du soir ({fmtDateHeure(photo)}) avec le stock BLG,
            en quantité et en PUMP. La valeur SAGE est reconstituée avec le CMUP dépôt actuel de SAGE (la photo du soir ne contient
            que les quantités). Le champ PUMP de BLG contient parfois la valeur totale du stock : il est alors ramené à l’unité.
          </div>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
          <button onClick={() => void charger()} disabled={chargement} style={btnSecondaire}>
            {chargement ? 'Chargement…' : '↻ Actualiser'}
          </button>
          <button onClick={() => void exporter()} disabled={!filtrees.length} style={btnSecondaire}>
            ⬇ Excel ({nf0.format(filtrees.length)} lignes)
          </button>
          <button
            onClick={exporterCsvPump}
            disabled={!lignesPumpAMaj.length}
            style={btnSecondaire}
            title="Une ligne par article BLG, une colonne PUMP par dépôt : CMUP SAGE là où le PUMP BLG est absent, en valeur totale ou différent (> 1 %). Cellule vide = pas de changement."
          >
            ⬇ CSV PUMP à mettre à jour ({nf0.format(nbArticlesPumpAMaj)} articles)
          </button>
          <label
            style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, color: C.texte2, maxWidth: 260 }}
            title="Fournisseurs dont la fiche tiers BLG est taguée « Cloture » (AIRTECH, ATLANTIC, FERNOX, PUM PLASTIQUES, OEG, COMAP…) et fournisseurs sans correspondance à l'import BLG (ALPHA ASSEMBLY SOLUTIONS, APPLIMO, DELCLIM BORDEAUX, SOMFY)."
          >
            <input type="checkbox" checked={exclureNonImportables} onChange={(e) => setExclureNonImportables(e.target.checked)} />
            Exclure du CSV les fournisseurs non reconnus par l’import BLG ({nf0.format(nbArticlesNonImportables)} art.)
          </label>
        </div>
      </div>

      {erreur && (
        <div style={{ marginTop: 16, padding: 12, border: `1px solid ${C.rouge}`, color: C.rouge, background: C.blanc, borderRadius: 8 }}>
          {erreur}
        </div>
      )}

      {/* Statuts */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginTop: 20 }}>
        {STATUTS.map((s) => {
          const actif = statuts.has(s.code);
          return (
            <button
              key={s.code}
              onClick={() => basculerStatut(s.code)}
              title={s.aide}
              style={{
                textAlign: 'left',
                padding: '10px 14px',
                minWidth: 150,
                borderRadius: 10,
                cursor: 'pointer',
                background: actif ? s.couleur : C.blanc,
                color: actif ? C.blanc : C.marine,
                border: `1px solid ${actif ? s.couleur : C.ligne}`,
                borderLeft: `5px solid ${s.couleur}`,
              }}
            >
              <div style={{ fontSize: 12, opacity: 0.85 }}>{s.code}</div>
              <div style={{ fontSize: 22, fontWeight: 600, fontFamily: '"Space Grotesk", sans-serif' }}>{nf0.format(parStatut.get(s.code) ?? 0)}</div>
            </button>
          );
        })}
        {statuts.size > 0 && (
          <button onClick={() => setStatuts(new Set())} style={{ ...btnSecondaire, alignSelf: 'center' }}>
            Tous les statuts
          </button>
        )}
      </div>

      {/* Filtres */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginTop: 16, alignItems: 'center' }}>
        <select value={depot} onChange={(e) => setDepot(e.target.value)} style={inputStyle}>
          <option value="">Tous les dépôts</option>
          {depots.map((d) => <option key={d} value={d}>{d}</option>)}
        </select>
        <select value={famille} onChange={(e) => setFamille(e.target.value)} style={inputStyle}>
          <option value="">Toutes les familles</option>
          {familles.map((d) => <option key={d} value={d}>{d}</option>)}
        </select>
        <select value={fournisseur} onChange={(e) => setFournisseur(e.target.value)} style={inputStyle}>
          <option value="">Tous les fournisseurs</option>
          {fournisseurs.map((d) => <option key={d} value={d}>{d}</option>)}
        </select>
        <input placeholder="Référence ou désignation" value={recherche} onChange={(e) => setRecherche(e.target.value)} style={{ ...inputStyle, width: 220 }} />
        <input placeholder="|Écart PUMP| ≥ %" value={seuilPct} onChange={(e) => setSeuilPct(e.target.value)} style={{ ...inputStyle, width: 130 }} />
        <input placeholder="|Écart valeur| ≥ €" value={seuilValeur} onChange={(e) => setSeuilValeur(e.target.value)} style={{ ...inputStyle, width: 130 }} />
      </div>

      {/* Totaux */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 24, marginTop: 16, fontSize: 14, color: C.texte2 }}>
        <span><b style={{ color: C.marine }}>{nf0.format(filtrees.length)}</b> lignes</span>
        <span>Valeur SAGE <b style={{ color: C.marine }}>{fmt0(totaux.vs)} €</b></span>
        <span>Valeur BLG <b style={{ color: C.marine }}>{fmt0(totaux.vb)} €</b></span>
        <span>Écart valeur (en absolu) <b style={{ color: C.alerte }}>{fmt0(totaux.ecartAbs)} €</b></span>
        <span>Écarts de quantité <b style={{ color: totaux.ecQ ? C.rouge : C.marine }}>{nf0.format(totaux.ecQ)}</b></span>
        {genereAt && <span>Calculé le {fmtDateHeure(genereAt)}</span>}
      </div>

      {/* Synthèse par dépôt */}
      <details style={{ marginTop: 16, background: C.blanc, border: `1px solid ${C.ligne}`, borderRadius: 10, padding: '10px 14px' }}>
        <summary style={{ cursor: 'pointer', fontWeight: 600 }}>Synthèse par dépôt</summary>
        <table style={{ borderCollapse: 'collapse', width: '100%', marginTop: 10, fontSize: 13 }}>
          <thead>
            <tr>
              {['Dépôt', 'Lignes', 'Écarts qté', 'Écarts PUMP', 'Sans valeur BLG', 'Valeur SAGE', 'Valeur BLG', 'Écart'].map((h, i) => (
                <th key={h} style={{ ...thStyle, textAlign: i ? 'right' : 'left' }}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {parDepot.map(([d, v]) => (
              <tr key={d} onClick={() => setDepot(depot === d ? '' : d)} style={{ cursor: 'pointer', background: depot === d ? 'rgba(166,161,129,0.18)' : undefined }}>
                <td style={tdStyle}>{d}</td>
                <td style={tdNum}>{fmt0(v.nb)}</td>
                <td style={{ ...tdNum, color: v.ecQ ? C.rouge : undefined }}>{fmt0(v.ecQ)}</td>
                <td style={tdNum}>{fmt0(v.ecP)}</td>
                <td style={tdNum}>{fmt0(v.sansVal)}</td>
                <td style={tdNum}>{fmt0(v.vs)}</td>
                <td style={tdNum}>{fmt0(v.vb)}</td>
                <td style={tdNum}>{fmt0(v.vb - v.vs)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>

      {/* Détail */}
      <div style={{ marginTop: 16, background: C.blanc, border: `1px solid ${C.ligne}`, borderRadius: 10, overflow: 'auto', maxHeight: '70vh' }}>
        <table style={{ borderCollapse: 'collapse', width: '100%', fontSize: 13 }}>
          <thead style={{ position: 'sticky', top: 0, background: C.blanc, zIndex: 1 }}>
            <tr>
              {th('reference_article', 'Référence')}
              {th('designation', 'Désignation')}
              {th('depot', 'Dépôt')}
              {th('qte_sage_photo', 'Qté SAGE', true)}
              {th('qte_blg', 'Qté BLG', true)}
              {th('ecart_qte', 'Écart qté', true)}
              {th('cmup_sage', 'CMUP SAGE', true)}
              {th('pump_blg', 'PUMP BLG', true)}
              {th('ecart_pump_pct', 'Écart PUMP %', true)}
              {th('valeur_sage', 'Valeur SAGE', true)}
              {th('valeur_blg', 'Valeur BLG', true)}
              {th('ecart_valeur', 'Écart valeur', true)}
              {th('statut', 'Statut')}
            </tr>
          </thead>
          <tbody>
            {filtrees.slice(0, nbAffiches).map((l) => (
              <tr key={`${l.reference_article}|${l.depot}`} style={{ borderTop: `1px solid ${C.ligne}` }}>
                <td style={{ ...tdStyle, fontFamily: '"IBM Plex Mono", monospace' }}>{l.reference_article}</td>
                <td style={{ ...tdStyle, maxWidth: 280, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={l.designation ?? ''}>{l.designation ?? '—'}</td>
                <td style={tdStyle}>{l.depot}</td>
                <td style={tdNum}>{fmt0(l.qte_sage_photo)}</td>
                <td style={tdNum}>{fmt0(l.qte_blg)}</td>
                <td style={{ ...tdNum, color: l.ecart_qte ? C.rouge : C.gris, fontWeight: l.ecart_qte ? 600 : 400 }}>{fmt0(l.ecart_qte)}</td>
                <td style={tdNum} title={l.cmup_origine ? `CMUP ${l.cmup_origine}` : ''}>{fmt2(l.cmup_sage)}</td>
                <td
                  style={tdNum}
                  title={l.interpretation_champ_blg === 'valeur totale' ? `Champ BLG brut : ${fmt2(l.champ_pump_blg_brut)} (valeur totale)` : ''}
                >
                  {fmt2(l.pump_blg)}
                  {l.interpretation_champ_blg === 'valeur totale' && <span style={{ color: C.violet }}> ⓥ</span>}
                </td>
                <td style={{ ...tdNum, color: l.ecart_pump_pct != null && Math.abs(l.ecart_pump_pct) > 1 ? C.alerte : undefined }}>
                  {l.ecart_pump_pct == null ? '—' : `${nf2.format(l.ecart_pump_pct)} %`}
                </td>
                <td style={tdNum}>{fmt2(l.valeur_sage)}</td>
                <td style={tdNum}>{fmt2(l.valeur_blg)}</td>
                <td style={{ ...tdNum, color: l.ecart_valeur != null && Math.abs(l.ecart_valeur) >= 1 ? C.alerte : undefined }}>{fmt2(l.ecart_valeur)}</td>
                <td style={tdStyle}>
                  <span style={{ display: 'inline-block', padding: '2px 8px', borderRadius: 999, fontSize: 12, color: C.blanc, background: couleurStatut(l.statut), whiteSpace: 'nowrap' }}>
                    {l.statut}
                  </span>
                </td>
              </tr>
            ))}
            {!chargement && filtrees.length === 0 && (
              <tr><td colSpan={13} style={{ ...tdStyle, textAlign: 'center', color: C.gris, padding: 24 }}>Aucune ligne pour ces filtres.</td></tr>
            )}
          </tbody>
        </table>
      </div>
      {filtrees.length > nbAffiches && (
        <div style={{ marginTop: 10, display: 'flex', gap: 10, alignItems: 'center', fontSize: 13, color: C.texte2 }}>
          {nf0.format(nbAffiches)} lignes affichées sur {nf0.format(filtrees.length)} (l’export Excel contient tout).
          <button onClick={() => setNbAffiches((n) => n + PAGE * 5)} style={btnSecondaire}>Afficher plus</button>
        </div>
      )}
      <div style={{ marginTop: 10, fontSize: 12, color: C.gris }}>
        ⓥ : le champ PUMP de BLG contenait la valeur totale du stock pour ce dépôt ; il est affiché ramené à l’unité.
      </div>
    </main>
  );
}

const thStyle: React.CSSProperties = {
  padding: '8px 10px',
  fontSize: 12,
  fontWeight: 600,
  color: '#5B5646',
  borderBottom: '1px solid #E4E0D4',
  whiteSpace: 'nowrap',
  userSelect: 'none',
};
const tdStyle: React.CSSProperties = { padding: '6px 10px', verticalAlign: 'middle' };
const tdNum: React.CSSProperties = { ...tdStyle, textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' };
const inputStyle: React.CSSProperties = {
  padding: '7px 10px',
  borderRadius: 8,
  border: '1px solid #E4E0D4',
  background: '#FFFFFF',
  fontSize: 13,
  color: '#0B1220',
};
const btnSecondaire: React.CSSProperties = {
  padding: '8px 14px',
  borderRadius: 8,
  border: '1px solid #0B1220',
  background: '#FFFFFF',
  color: '#0B1220',
  fontSize: 13,
  cursor: 'pointer',
};
