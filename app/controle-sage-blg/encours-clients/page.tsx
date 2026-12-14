'use client';

/**
 * Page « Encours clients BLG » — 14/12/2026
 * -------------------------------------------------------------------------------------------
 * Transpose dans BLG Prod l'encours du fichier de solvabilité SAGE :
 *   - factures non acquittées (reste dû, avoirs en négatif)          ↔ colonne AM SAGE
 *   - livré non facturé (qté livrée − qté facturée des CDC)           ↔ colonne AN (BL − BR)
 *   - reste à livrer des CDC validées / en cours / à facturer          ↔ colonne AO (BC + PL)
 * L'encours contrôlé face à la limite d'encours (encours autorisé) = factures non acquittées +
 * livré non facturé (BL / BR) ; le reste à livrer des CDC est affiché à titre indicatif, hors
 * encours (14/12/2026, migration 20261214e_encours_client_blg_hors_cdc.sql).
 * Comparaison aux pièces SAGE non facturées (import de nuit).
 *
 * SQL : vue blg.encours_client_blg (migration 20261214_encours_client_blg.sql, règles détaillées
 * en tête), RPC get_encours_client_blg() et get_encours_client_blg_detail(p_partner_id)
 * (migration 20261214b_encours_client_blg_rpc.sql, droit can_projetblg).
 *
 * Points d'attention affichés à l'écran :
 *   - le statut de règlement des factures BLG n'est pas fiable sur l'historique (règlements SAGE
 *     non remontés) : par défaut seules les factures émises sur les 3 derniers mois glissants comptent
 *     (14/12/2026, migration 20261214c_encours_client_blg_3_mois.sql) ;
 *   - les commandes « fantômes » (ouvertes dans BLG, soldées dans SAGE, mise à jour de masse du
 *     28/10/2026) sont exclues du calcul et listées pour être soldées dans BLG ;
 *   - les BL SAGE sans commande et les bons de retour n'existent pas dans BLG.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import ExcelJS from 'exceljs';
import { supabase } from '@/lib/supabaseClient';

// ---------------------------------------------------------------------
// Palette (identique aux autres écrans Projet BLG)
// ---------------------------------------------------------------------
const C = {
  marine: '#0B1220',
  creme: '#F5F3EC',
  sauge: '#A6A181',
  alerte: '#C1683C',
  violet: '#7A5EA8',
  ligne: '#E4E0D4',
  blanc: '#FFFFFF',
  vert: '#3E7A4E',
  rouge: '#B0442E',
  bleu: '#2F6690',
  gris: '#8A8474',
  texte2: '#5B5646',
  jaune: '#B58A2A',
};

// ---------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------
type Ligne = {
  partner_id: number;
  numero_tiers: string | null;
  intitule_tiers: string | null;
  limite_encours: number | null;
  montant_assurance_credit: number | null;
  sage_limite_encours: number | null;
  sage_mise_en_sommeil: boolean | null;
  factures_dues: number;
  factures_dues_3_mois: number;
  nb_factures_dues: number;
  plus_ancienne_facture_due: string | null;
  livre_non_facture: number;
  cdc_reste_a_livrer: number;
  commandes_suspectes_nb: number;
  commandes_suspectes_montant: number;
  sage_livre_non_facture: number;
  sage_bl_br_sans_cdc: number;
  sage_cdc_non_livre: number;
  encours_blg: number;
  encours_blg_toutes_factures: number;
  taux_utilisation_pct: number | null;
  ecart_livre_non_facture: number;
  ecart_cdc: number;
};

type Reponse = {
  genere_at: string;
  sage_import: string | null;
  blg_synchro: string | null;
  lignes: Ligne[];
};

type Commande = {
  reference: string;
  statut: string;
  date: string;
  montant_ttc: number;
  livre_non_facture: number;
  reste_a_livrer: number;
  suspecte: boolean;
  ouverte_sage: boolean;
};

type Facture = {
  reference: string;
  date: string;
  echeance: string | null;
  avoir: boolean;
  montant_ttc: number;
  reste_du: number;
  recente: boolean;
};

type Detail = { commandes: Commande[]; factures: Facture[] };

type ModeFactures = 'trois_mois' | 'toutes';
type Filtre = 'tous' | 'depassement' | 'ecart' | 'fantomes' | 'sans_limite';
type Tri = { col: Colonne; sens: 1 | -1 };
type Colonne = 'client' | 'limite' | 'factures' | 'lnf' | 'cdc' | 'encours' | 'pct' | 'ecart_lnf' | 'ecart_cdc' | 'fantomes';

const SEUIL_ECART = 5; // € TTC : en dessous, arrondis et frais d'entête SAGE

// ---------------------------------------------------------------------
// Utilitaires
// ---------------------------------------------------------------------
const nf0 = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 });
const nf2 = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtEur = (v: number | null | undefined) => (v == null ? '—' : `${nf0.format(v)} €`);
const fmtEur2 = (v: number | null | undefined) => (v == null ? '—' : `${nf2.format(v)} €`);
const fmtDate = (s: string | null | undefined) => (s ? new Date(s).toLocaleDateString('fr-FR') : '—');
const fmtDateHeure = (s: string | null | undefined) =>
  s ? new Date(s).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—';

function facturesDe(l: Ligne, mode: ModeFactures) {
  return mode === 'trois_mois' ? Number(l.factures_dues_3_mois) : Number(l.factures_dues);
}
function encoursDe(l: Ligne, mode: ModeFactures) {
  return mode === 'trois_mois' ? Number(l.encours_blg) : Number(l.encours_blg_toutes_factures);
}
function pctDe(l: Ligne, mode: ModeFactures): number | null {
  const lim = Number(l.limite_encours || 0);
  if (lim <= 0) return null;
  return (encoursDe(l, mode) / lim) * 100;
}
function enDepassement(l: Ligne, mode: ModeFactures) {
  const lim = Number(l.limite_encours || 0);
  return lim > 0 && encoursDe(l, mode) > lim;
}
function aEcartSage(l: Ligne) {
  return Math.abs(Number(l.ecart_cdc)) > SEUIL_ECART || Math.abs(Number(l.ecart_livre_non_facture)) > SEUIL_ECART;
}
function couleurPct(p: number | null) {
  if (p == null) return C.gris;
  if (p > 100) return C.rouge;
  if (p > 80) return C.jaune;
  return C.vert;
}

// ---------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------
function EncoursClients() {
  const [data, setData] = useState<Reponse | null>(null);
  const [chargement, setChargement] = useState(true);
  const [erreur, setErreur] = useState('');

  const [mode, setMode] = useState<ModeFactures>('trois_mois');
  const [filtre, setFiltre] = useState<Filtre>('tous');
  const [masquerSommeil, setMasquerSommeil] = useState(true);
  const [recherche, setRecherche] = useState('');
  const [tri, setTri] = useState<Tri>({ col: 'encours', sens: -1 });
  // nombre de lignes affichées, remis à 200 à chaque changement de filtre
  const [affichage, setAffichage] = useState({ cle: '', n: 200 });
  const [regles, setRegles] = useState(false);

  const [ouvert, setOuvert] = useState<number | null>(null);
  const [details, setDetails] = useState<Record<number, Detail | 'chargement' | string>>({});

  // Chargement : relancé par « Actualiser » (révision incrémentée)
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let actif = true;
    void supabase.rpc('get_encours_client_blg').then(({ data: res, error }) => {
      if (!actif) return;
      if (error) {
        setErreur(error.message);
        setData(null);
      } else {
        setErreur('');
        setData(res as Reponse);
        setDetails({});
      }
      setChargement(false);
    });
    return () => {
      actif = false;
    };
  }, [revision]);
  const charger = () => {
    setChargement(true);
    setRevision((r) => r + 1);
  };

  const ouvrir = useCallback(async (partnerId: number) => {
    setOuvert((o) => (o === partnerId ? null : partnerId));
    if (details[partnerId] && typeof details[partnerId] !== 'string') return;
    setDetails((d) => ({ ...d, [partnerId]: 'chargement' }));
    const { data: res, error } = await supabase.rpc('get_encours_client_blg_detail', { p_partner_id: partnerId });
    setDetails((d) => ({ ...d, [partnerId]: error ? `Erreur : ${error.message}` : (res as Detail) }));
  }, [details]);

  // Périmètre (sommeil) avant filtres, pour les KPI
  const perimetre = useMemo(
    () => (data?.lignes || []).filter((l) => !(masquerSommeil && l.sage_mise_en_sommeil)),
    [data, masquerSommeil],
  );

  const kpi = useMemo(() => {
    const depassement = perimetre.filter((l) => enDepassement(l, mode));
    const ecarts = perimetre.filter(aEcartSage);
    const fantomes = perimetre.filter((l) => l.commandes_suspectes_nb > 0);
    const sansLimite = perimetre.filter((l) => !(Number(l.limite_encours) > 0) && encoursDe(l, mode) > 0);
    const somme = (ls: Ligne[], f: (l: Ligne) => number) => ls.reduce((s, l) => s + f(l), 0);
    return {
      encours: somme(perimetre, (l) => encoursDe(l, mode)),
      factures: somme(perimetre, (l) => facturesDe(l, mode)),
      lnf: somme(perimetre, (l) => Number(l.livre_non_facture)),
      cdc: somme(perimetre, (l) => Number(l.cdc_reste_a_livrer)),
      depassement: depassement.length,
      depassementMontant: somme(depassement, (l) => encoursDe(l, mode) - Number(l.limite_encours)),
      ecarts: ecarts.length,
      fantomes: somme(fantomes, (l) => l.commandes_suspectes_nb),
      fantomesClients: fantomes.length,
      fantomesMontant: somme(fantomes, (l) => Number(l.commandes_suspectes_montant)),
      sansLimite: sansLimite.length,
    };
  }, [perimetre, mode]);

  const lignes = useMemo(() => {
    const q = recherche.trim().toLowerCase();
    const res = perimetre.filter((l) => {
      if (filtre === 'depassement' && !enDepassement(l, mode)) return false;
      if (filtre === 'ecart' && !aEcartSage(l)) return false;
      if (filtre === 'fantomes' && !(l.commandes_suspectes_nb > 0)) return false;
      if (filtre === 'sans_limite' && !(!(Number(l.limite_encours) > 0) && encoursDe(l, mode) > 0)) return false;
      if (q && !`${l.numero_tiers || ''} ${l.intitule_tiers || ''}`.toLowerCase().includes(q)) return false;
      return true;
    });
    const val = (l: Ligne): number | string => {
      switch (tri.col) {
        case 'client': return l.numero_tiers || '';
        case 'limite': return Number(l.limite_encours || 0);
        case 'factures': return facturesDe(l, mode);
        case 'lnf': return Number(l.livre_non_facture);
        case 'cdc': return Number(l.cdc_reste_a_livrer);
        case 'encours': return encoursDe(l, mode);
        case 'pct': return pctDe(l, mode) ?? -1;
        case 'ecart_lnf': return Math.abs(Number(l.ecart_livre_non_facture));
        case 'ecart_cdc': return Math.abs(Number(l.ecart_cdc));
        case 'fantomes': return Number(l.commandes_suspectes_montant);
      }
    };
    return res.sort((a, b) => {
      const va = val(a);
      const vb = val(b);
      if (typeof va === 'string' || typeof vb === 'string') return String(va).localeCompare(String(vb)) * tri.sens;
      return (va - vb) * tri.sens;
    });
  }, [perimetre, filtre, recherche, tri, mode]);

  const cleFiltres = `${filtre}|${recherche}|${masquerSommeil}|${mode}`;
  const limiteAffichage = affichage.cle === cleFiltres ? affichage.n : 200;

  const trier = (col: Colonne) =>
    setTri((t) => (t.col === col ? { col, sens: (t.sens * -1) as 1 | -1 } : { col, sens: col === 'client' ? 1 : -1 }));

  // -------------------------------------------------------------------
  // Export Excel (lignes filtrées)
  // -------------------------------------------------------------------
  const exporter = async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Encours clients BLG');
    ws.columns = [
      { header: 'N° tiers', key: 'n', width: 12 },
      { header: 'Client', key: 'i', width: 34 },
      { header: 'En sommeil (SAGE)', key: 'som', width: 10 },
      { header: 'Limite BLG', key: 'lim', width: 13 },
      { header: 'Limite SAGE', key: 'lims', width: 13 },
      { header: 'Assurance crédit', key: 'ass', width: 13 },
      { header: 'Factures dues (3 derniers mois)', key: 'fb', width: 15 },
      { header: 'Factures dues (toutes, BLG brut)', key: 'ft', width: 15 },
      { header: 'Nb factures dues', key: 'nbf', width: 9 },
      { header: 'Plus ancienne facture due', key: 'anc', width: 12 },
      { header: 'Livré non facturé', key: 'lnf', width: 14 },
      { header: 'Reste à livrer CDC (hors encours)', key: 'cdc', width: 14 },
      { header: mode === 'trois_mois' ? 'Encours contrôlé (factures 3 mois + livré)' : 'Encours contrôlé (toutes factures + livré)', key: 'enc', width: 16 },
      { header: 'Utilisation %', key: 'pct', width: 10 },
      { header: 'SAGE BL − BR', key: 'slnf', width: 14 },
      { header: 'dont BL/BR sans CDC', key: 'ssc', width: 14 },
      { header: 'SAGE BC + PL', key: 'scdc', width: 14 },
      { header: 'Écart livré non facturé', key: 'elnf', width: 13 },
      { header: 'Écart reste à livrer', key: 'ecdc', width: 13 },
      { header: 'Commandes fantômes', key: 'fn', width: 10 },
      { header: 'Montant fantômes', key: 'fm', width: 14 },
    ];
    lignes.forEach((l) => {
      const p = pctDe(l, mode);
      ws.addRow({
        n: l.numero_tiers, i: l.intitule_tiers, som: l.sage_mise_en_sommeil ? 'oui' : '',
        lim: l.limite_encours, lims: l.sage_limite_encours, ass: l.montant_assurance_credit,
        fb: Number(l.factures_dues_3_mois), ft: Number(l.factures_dues), nbf: l.nb_factures_dues,
        anc: l.plus_ancienne_facture_due ? new Date(l.plus_ancienne_facture_due) : null,
        lnf: Number(l.livre_non_facture), cdc: Number(l.cdc_reste_a_livrer), enc: encoursDe(l, mode),
        pct: p == null ? null : Math.round(p * 10) / 10,
        slnf: Number(l.sage_livre_non_facture), ssc: Number(l.sage_bl_br_sans_cdc), scdc: Number(l.sage_cdc_non_livre),
        elnf: Number(l.ecart_livre_non_facture), ecdc: Number(l.ecart_cdc),
        fn: l.commandes_suspectes_nb, fm: Number(l.commandes_suspectes_montant),
      });
    });
    ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0B1220' } };
    ws.getRow(1).alignment = { wrapText: true, vertical: 'middle' };
    ['lim', 'lims', 'ass', 'fb', 'ft', 'lnf', 'cdc', 'enc', 'slnf', 'ssc', 'scdc', 'elnf', 'ecdc', 'fm'].forEach((k) => {
      ws.getColumn(k).numFmt = '#,##0.00 €';
    });
    ws.getColumn('anc').numFmt = 'dd/mm/yyyy';
    ws.views = [{ state: 'frozen', ySplit: 1, xSplit: 2 }];
    ws.autoFilter = { from: 'A1', to: 'U1' };
    const buf = await wb.xlsx.writeBuffer();
    const url = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `encours-clients-blg_${new Date().toISOString().slice(0, 10)}.xlsx`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // -------------------------------------------------------------------
  // Rendu
  // -------------------------------------------------------------------
  const enTete = (col: Colonne, libelle: string, droite = true, titre?: string) => (
    <th
      onClick={() => trier(col)}
      title={titre}
      style={{ ...th, textAlign: droite ? 'right' : 'left', cursor: 'pointer', color: tri.col === col ? C.marine : C.gris }}
    >
      {libelle}{tri.col === col ? (tri.sens === 1 ? ' ▲' : ' ▼') : ''}
    </th>
  );

  return (
    <div>
      {/* En-tête */}
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', justifyContent: 'space-between', gap: 16 }}>
        <div>
          <div style={{ fontFamily: '"IBM Plex Mono", monospace', fontSize: 12, letterSpacing: '0.18em', textTransform: 'uppercase', color: C.sauge }}>
            Projet BLG · Solvabilité
          </div>
          <h1 style={{ fontFamily: '"Space Grotesk", sans-serif', fontSize: 30, margin: '6px 0 4px', letterSpacing: '-0.02em' }}>
            Encours clients BLG
          </h1>
          <div style={{ fontSize: 14, color: C.texte2, maxWidth: 860 }}>
            Encours contrôlé TTC = factures non acquittées + livré non facturé (BL / BR), comparé à l’encours autorisé.
            Le reste à livrer des commandes est affiché à titre indicatif, hors encours.
          </div>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          <span style={etiquette}>Factures</span>
          <button onClick={() => setMode('trois_mois')} style={btnChip(mode === 'trois_mois')} title="Factures émises sur les 3 derniers mois glissants">
            3 derniers mois
          </button>
          <button onClick={() => setMode('toutes')} style={btnChip(mode === 'toutes')} title="Toutes les factures non acquittées dans BLG, y compris l’historique non lettré">
            Toutes (BLG brut)
          </button>
          <button onClick={charger} disabled={chargement} style={btnSecondaire}>
            {chargement ? 'Chargement…' : '↻ Actualiser'}
          </button>
          <button onClick={() => void exporter()} disabled={!lignes.length} style={btnSecondaire}>
            ⬇ Excel
          </button>
        </div>
      </div>

      {data && (
        <div style={{ marginTop: 10, fontSize: 12.5, color: C.gris }}>
          Synchro BLG : {fmtDateHeure(data.blg_synchro)} · Import SAGE (pièces non facturées) : {fmtDateHeure(data.sage_import)} ·
          calculé le {fmtDateHeure(data.genere_at)}
        </div>
      )}

      {erreur && <div style={{ ...carte, marginTop: 16, borderColor: C.rouge, color: C.rouge }}>{erreur}</div>}

      {/* Avertissement factures */}
      <div style={{ ...carte, marginTop: 14, borderLeft: `5px solid ${C.jaune}`, fontSize: 13, color: C.texte2 }}>
        <b style={{ color: C.marine }}>Factures :</b> les règlements saisis dans SAGE ne remontent pas tous dans BLG ; des
        factures anciennes (jusqu’à 2014) y restent « non acquittées ». Par défaut, seules les factures émises sur les
        3 derniers mois glissants sont comptées. Un client avec de vraies factures impayées plus anciennes sera sous-estimé,
        un client qui a réglé des factures récentes dans SAGE sans que BLG le sache sera surestimé.{' '}
        <button onClick={() => setRegles((r) => !r)} style={btnLien}>{regles ? 'Masquer les règles' : 'Règles de calcul'}</button>
        {regles && (
          <ul style={{ margin: '8px 0 0', paddingLeft: 18, lineHeight: 1.6 }}>
            <li><b>Factures dues</b> : reste à payer des factures non acquittées (paiements partiels compris), avoirs en négatif.</li>
            <li><b>Livré non facturé</b> : (quantité livrée − quantité facturée) × prix TTC des lignes des commandes validées, en cours et à facturer.
              Les BL SAGE sans commande et les bons de retour n’existent pas dans BLG (colonne « dont sans CDC » de l’export).</li>
            <li><b>Encours contrôlé</b> = factures dues + livré non facturé, comparé à la limite d’encours BLG. Les commandes non livrées
              n’en font pas partie.</li>
            <li><b>Reste à livrer (hors encours, indicatif)</b> : (quantité − max(livrée, facturée)) × prix TTC. Les lignes non livrables (mise en service, transport, taxes)
              y restent jusqu’à leur facturation, comme dans SAGE.</li>
            <li><b>DEEE</b> : la ligne globale « Eco-contribution » de BLG est ignorée et l’éco-contribution est ajoutée article par article
              (×1,2), comme SAGE qui l’inclut dans le prix de chaque ligne.</li>
            <li><b>Commandes fantômes</b> : commandes ouvertes dans BLG mais soldées dans SAGE (mise à jour de masse du 28/10/2026).
              Exclues de l’encours, à solder dans BLG.</li>
            <li><b>Écarts SAGE</b> : comparés aux BL − BR (hors BL/BR sans commande) et BC + PL SAGE ; au-delà de {SEUIL_ECART} € TTC.</li>
          </ul>
        )}
      </div>

      {/* KPI */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 12, marginTop: 14 }}>
        <Kpi titre="Encours contrôlé (factures + livré)" valeur={fmtEur(kpi.encours)}
          detail={`Fact. ${fmtEur(kpi.factures)} · Livré ${fmtEur(kpi.lnf)} · hors encours : CDC ${fmtEur(kpi.cdc)}`}
          couleur={C.bleu} actif={filtre === 'tous'} onClick={() => setFiltre('tous')} />
        <Kpi titre="Clients en dépassement" valeur={nf0.format(kpi.depassement)}
          detail={`${fmtEur(kpi.depassementMontant)} au-delà des limites`}
          couleur={C.rouge} actif={filtre === 'depassement'} onClick={() => setFiltre('depassement')} />
        <Kpi titre="Encours sans limite" valeur={nf0.format(kpi.sansLimite)} detail="limite BLG nulle ou absente"
          couleur={C.jaune} actif={filtre === 'sans_limite'} onClick={() => setFiltre('sans_limite')} />
        <Kpi titre="Écarts avec SAGE" valeur={nf0.format(kpi.ecarts)} detail={`livré non facturé ou CDC > ${SEUIL_ECART} €`}
          couleur={C.violet} actif={filtre === 'ecart'} onClick={() => setFiltre('ecart')} />
        <Kpi titre="Commandes fantômes" valeur={nf0.format(kpi.fantomes)}
          detail={`${kpi.fantomesClients} clients · ${fmtEur(kpi.fantomesMontant)} à solder dans BLG`}
          couleur={C.alerte} actif={filtre === 'fantomes'} onClick={() => setFiltre('fantomes')} />
      </div>

      {/* Filtres */}
      <div style={{ ...carte, marginTop: 14, display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center' }}>
        <input
          value={recherche}
          onChange={(e) => setRecherche(e.target.value)}
          placeholder="Rechercher un client (n° ou nom)…"
          style={{ ...inputStyle, width: 280 }}
        />
        <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13.5, cursor: 'pointer' }}>
          <input type="checkbox" checked={masquerSommeil} onChange={(e) => setMasquerSommeil(e.target.checked)} />
          Masquer les clients en sommeil (SAGE)
        </label>
        <span style={{ marginLeft: 'auto', fontSize: 13, color: C.gris }}>
          {nf0.format(lignes.length)} client(s){chargement && !data ? ' · chargement…' : ''}
        </span>
      </div>

      {/* Tableau */}
      <div style={{ ...carte, marginTop: 14, padding: 0, overflow: 'auto', maxHeight: '70vh' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
          <thead>
            <tr>
              {enTete('client', 'Client', false)}
              {enTete('limite', 'Limite')}
              {enTete('factures', 'Factures dues', true, mode === 'trois_mois' ? 'Factures émises sur les 3 derniers mois glissants' : 'Toutes les factures non acquittées BLG')}
              {enTete('lnf', 'Livré non fact.')}
              {enTete('encours', 'Encours')}
              {enTete('pct', 'Utilisation')}
              {enTete('cdc', 'Reste à livrer', true, 'Commandes non livrées : hors encours, indicatif')}
              {enTete('ecart_lnf', 'Écart livré', true, 'BLG − SAGE (BL − BR hors pièces sans commande)')}
              {enTete('ecart_cdc', 'Écart CDC', true, 'BLG − SAGE (BC + PL)')}
              {enTete('fantomes', 'Fantômes', true, 'Commandes ouvertes dans BLG mais soldées dans SAGE')}
            </tr>
          </thead>
          <tbody>
            {lignes.slice(0, limiteAffichage).map((l) => {
              const p = pctDe(l, mode);
              const det = details[l.partner_id];
              return (
                <React.Fragment key={l.partner_id}>
                  <tr
                    onClick={() => void ouvrir(l.partner_id)}
                    style={{ borderTop: `1px solid ${C.ligne}`, cursor: 'pointer', background: ouvert === l.partner_id ? '#FBFAF6' : undefined }}
                  >
                    <td style={td}>
                      <span style={{ color: C.gris, marginRight: 6 }}>{ouvert === l.partner_id ? '▾' : '▸'}</span>
                      <b style={{ fontFamily: '"IBM Plex Mono", monospace' }}>{l.numero_tiers || '—'}</b>{' '}
                      <span style={{ color: C.texte2 }}>{l.intitule_tiers}</span>
                      {l.sage_mise_en_sommeil && <span style={{ ...pastille, background: C.ligne, color: C.texte2 }}>sommeil</span>}
                    </td>
                    <td style={tdNum}>{Number(l.limite_encours) > 0 ? fmtEur(l.limite_encours) : <span style={{ color: C.gris }}>—</span>}</td>
                    <td style={tdNum}>{fmtEur(facturesDe(l, mode))}</td>
                    <td style={tdNum}>{fmtEur(l.livre_non_facture)}</td>
                    <td style={{ ...tdNum, fontWeight: 600 }}>{fmtEur(encoursDe(l, mode))}</td>
                    <td style={{ ...tdNum, minWidth: 120 }}>
                      {p == null ? <span style={{ color: C.gris }}>—</span> : (
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, justifyContent: 'flex-end' }}>
                          <div style={{ width: 60, height: 6, borderRadius: 3, background: C.ligne, overflow: 'hidden' }}>
                            <div style={{ width: `${Math.min(p, 100)}%`, height: '100%', background: couleurPct(p) }} />
                          </div>
                          <span style={{ color: couleurPct(p), fontWeight: 600, minWidth: 44 }}>{nf0.format(p)} %</span>
                        </div>
                      )}
                    </td>
                    <td style={{ ...tdNum, color: C.gris }}>{fmtEur(l.cdc_reste_a_livrer)}</td>
                    <td style={{ ...tdNum, color: Math.abs(Number(l.ecart_livre_non_facture)) > SEUIL_ECART ? C.violet : C.gris }}>
                      {Math.abs(Number(l.ecart_livre_non_facture)) > SEUIL_ECART ? fmtEur(l.ecart_livre_non_facture) : '='}
                    </td>
                    <td style={{ ...tdNum, color: Math.abs(Number(l.ecart_cdc)) > SEUIL_ECART ? C.violet : C.gris }}>
                      {Math.abs(Number(l.ecart_cdc)) > SEUIL_ECART ? fmtEur(l.ecart_cdc) : '='}
                    </td>
                    <td style={{ ...tdNum, color: l.commandes_suspectes_nb ? C.alerte : C.gris }}>
                      {l.commandes_suspectes_nb ? `${l.commandes_suspectes_nb} · ${fmtEur(l.commandes_suspectes_montant)}` : '—'}
                    </td>
                  </tr>
                  {ouvert === l.partner_id && (
                    <tr>
                      <td colSpan={10} style={{ padding: '4px 14px 16px 34px', background: '#FBFAF6' }}>
                        <DetailClient ligne={l} detail={det} />
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              );
            })}
            {!lignes.length && (
              <tr><td colSpan={10} style={{ ...td, textAlign: 'center', color: C.gris, padding: 24 }}>
                {chargement ? 'Chargement…' : 'Aucun client'}
              </td></tr>
            )}
          </tbody>
        </table>
      </div>
      {lignes.length > limiteAffichage && (
        <div style={{ textAlign: 'center', marginTop: 10 }}>
          <button onClick={() => setAffichage({ cle: cleFiltres, n: limiteAffichage + 500 })} style={btnSecondaire}>
            Afficher plus ({nf0.format(lignes.length - limiteAffichage)} restants)
          </button>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------
// Page : onglets « Encours par client » / « Factures > 3 mois non acquittées »
// ---------------------------------------------------------------------
type Onglet = 'encours' | 'factures';

export default function EncoursClientsBlgPage() {
  const [onglet, setOnglet] = useState<Onglet>('encours');
  // l'onglet factures n'est chargé qu'à sa première ouverture, puis reste monté
  const [facturesOuvert, setFacturesOuvert] = useState(false);
  return (
    <main style={{ background: C.creme, minHeight: '100vh', padding: '18px 28px 60px', color: C.marine, fontFamily: 'var(--font-body, "IBM Plex Sans", sans-serif)' }}>
      <div style={{ display: 'flex', gap: 6, marginBottom: 14, borderBottom: `1px solid ${C.ligne}` }}>
        {([['encours', 'Encours par client'], ['factures', 'Factures > 3 mois non acquittées']] as [Onglet, string][]).map(([k, lib]) => (
          <button
            key={k}
            onClick={() => { setOnglet(k); if (k === 'factures') setFacturesOuvert(true); }}
            style={{
              border: 'none', background: 'transparent', cursor: 'pointer', fontFamily: 'inherit', fontSize: 14,
              fontWeight: 600, padding: '8px 14px', color: onglet === k ? C.marine : C.gris,
              borderBottom: `3px solid ${onglet === k ? C.violet : 'transparent'}`, marginBottom: -1,
            }}
          >
            {lib}
          </button>
        ))}
      </div>
      {/* les deux onglets restent montés pour ne pas recharger les données à chaque bascule */}
      <div style={{ display: onglet === 'encours' ? 'block' : 'none' }}><EncoursClients /></div>
      {facturesOuvert ? (
        <div style={{ display: onglet === 'factures' ? 'block' : 'none' }}><FacturesAnciennes /></div>
      ) : null}
    </main>
  );
}

// ---------------------------------------------------------------------
// Onglet « Factures > 3 mois non acquittées »
// ---------------------------------------------------------------------
type FactureAncienne = {
  pid: number;
  n: string | null; // n° tiers
  c: string | null; // client
  s: boolean; // en sommeil (SAGE)
  r: string; // pièce
  d: string; // date
  e: string | null; // échéance
  a: boolean; // avoir
  m: number; // montant TTC
  du: number; // reste dû (avoir en négatif)
};

type ReponseFactures = { genere_at: string; date_limite: string; factures: FactureAncienne[] };

function FacturesAnciennes() {
  const [data, setData] = useState<ReponseFactures | null>(null);
  const [chargement, setChargement] = useState(true);
  const [erreur, setErreur] = useState('');
  const [revision, setRevision] = useState(0);
  const [recherche, setRecherche] = useState('');
  const [annee, setAnnee] = useState<string>('');
  const [masquerSommeil, setMasquerSommeil] = useState(false);
  const [affichage, setAffichage] = useState({ cle: '', n: 300 });

  useEffect(() => {
    let actif = true;
    void supabase.rpc('get_factures_anciennes_non_acquittees_blg', { p_mois: 3 }).then(({ data: res, error }) => {
      if (!actif) return;
      if (error) {
        setErreur(error.message);
        setData(null);
      } else {
        setErreur('');
        setData(res as ReponseFactures);
      }
      setChargement(false);
    });
    return () => {
      actif = false;
    };
  }, [revision]);

  const toutes = useMemo(() => data?.factures || [], [data]);
  const annees = useMemo(() => Array.from(new Set(toutes.map((f) => f.d.slice(0, 4)))).sort(), [toutes]);

  const filtrees = useMemo(() => {
    const q = recherche.trim().toLowerCase();
    return toutes.filter((f) => {
      if (masquerSommeil && f.s) return false;
      if (annee && !f.d.startsWith(annee)) return false;
      if (q && !`${f.n || ''} ${f.c || ''} ${f.r}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [toutes, recherche, annee, masquerSommeil]);

  const synthese = useMemo(() => {
    const clients = new Set(filtrees.map((f) => f.pid));
    const parAnnee = new Map<string, { nb: number; du: number }>();
    let du = 0;
    let partielles = 0;
    filtrees.forEach((f) => {
      du += Number(f.du);
      if (!f.a && Math.abs(Number(f.du)) < Math.abs(Number(f.m)) - 0.005) partielles += 1;
      const y = f.d.slice(0, 4);
      const v = parAnnee.get(y) || { nb: 0, du: 0 };
      v.nb += 1;
      v.du += Number(f.du);
      parAnnee.set(y, v);
    });
    return { nb: filtrees.length, du, clients: clients.size, partielles, parAnnee: Array.from(parAnnee.entries()).sort() };
  }, [filtrees]);

  const cle = `${recherche}|${annee}|${masquerSommeil}`;
  const limite = affichage.cle === cle ? affichage.n : 300;

  const exporter = async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Factures > 3 mois');
    ws.columns = [
      { header: 'N° tiers', key: 'n', width: 12 },
      { header: 'Client', key: 'c', width: 34 },
      { header: 'En sommeil (SAGE)', key: 's', width: 10 },
      { header: 'Pièce', key: 'r', width: 13 },
      { header: 'Type', key: 't', width: 9 },
      { header: 'Date', key: 'd', width: 12 },
      { header: 'Échéance', key: 'e', width: 12 },
      { header: 'Montant TTC', key: 'm', width: 14 },
      { header: 'Reste dû TTC', key: 'du', width: 14 },
      { header: 'Partiellement réglée', key: 'p', width: 11 },
    ];
    filtrees.forEach((f) => {
      ws.addRow({
        n: f.n, c: f.c, s: f.s ? 'oui' : '', r: f.r, t: f.a ? 'Avoir' : 'Facture',
        d: new Date(f.d), e: f.e ? new Date(f.e) : null, m: Number(f.m), du: Number(f.du),
        p: !f.a && Math.abs(Number(f.du)) < Math.abs(Number(f.m)) - 0.005 ? 'oui' : '',
      });
    });
    ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0B1220' } };
    ws.getColumn('d').numFmt = 'dd/mm/yyyy';
    ws.getColumn('e').numFmt = 'dd/mm/yyyy';
    ws.getColumn('m').numFmt = '#,##0.00 €';
    ws.getColumn('du').numFmt = '#,##0.00 €';
    ws.views = [{ state: 'frozen', ySplit: 1 }];
    ws.autoFilter = { from: 'A1', to: 'J1' };
    const buf = await wb.xlsx.writeBuffer();
    const url = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `factures-blg-plus-3-mois-non-acquittees_${new Date().toISOString().slice(0, 10)}.xlsx`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', justifyContent: 'space-between', gap: 16 }}>
        <div>
          <div style={{ fontFamily: '"IBM Plex Mono", monospace', fontSize: 12, letterSpacing: '0.18em', textTransform: 'uppercase', color: C.sauge }}>
            Projet BLG · Solvabilité
          </div>
          <h1 style={{ fontFamily: '"Space Grotesk", sans-serif', fontSize: 30, margin: '6px 0 4px', letterSpacing: '-0.02em' }}>
            Factures de plus de 3 mois non acquittées
          </h1>
          <div style={{ fontSize: 14, color: C.texte2, maxWidth: 860 }}>
            Factures et avoirs clients émis avant le {fmtDate(data?.date_limite)} et toujours notés « non acquittés » dans BLG.
            Ils sont exclus de l’encours par défaut : à vérifier dans SAGE (vraiment dus, ou règlement non remonté dans BLG).
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button onClick={() => { setChargement(true); setRevision((r) => r + 1); }} disabled={chargement} style={btnSecondaire}>
            {chargement ? 'Chargement…' : '↻ Actualiser'}
          </button>
          <button onClick={() => void exporter()} disabled={!filtrees.length} style={btnSecondaire}>⬇ Excel</button>
        </div>
      </div>

      {erreur && <div style={{ ...carte, marginTop: 16, borderColor: C.rouge, color: C.rouge }}>{erreur}</div>}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 12, marginTop: 14 }}>
        <Kpi titre="Reste dû TTC" valeur={fmtEur(synthese.du)} detail={`${nf0.format(synthese.nb)} pièces (avoirs déduits)`} couleur={C.rouge} />
        <Kpi titre="Clients concernés" valeur={nf0.format(synthese.clients)} couleur={C.bleu} />
        <Kpi titre="Partiellement réglées" valeur={nf0.format(synthese.partielles)} detail="reste dû inférieur au montant" couleur={C.jaune} />
      </div>

      {/* Répartition par année : clic = filtre */}
      {synthese.parAnnee.length > 0 && (
        <div style={{ ...carte, marginTop: 14, display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          <span style={etiquette}>Par année</span>
          {synthese.parAnnee.map(([y, v]) => (
            <button key={y} onClick={() => setAnnee(annee === y ? '' : y)} style={btnChip(annee === y)} title={`${v.nb} pièces`}>
              {y} · {fmtEur(v.du)}
            </button>
          ))}
          {annee && <button onClick={() => setAnnee('')} style={btnLien}>toutes</button>}
        </div>
      )}

      <div style={{ ...carte, marginTop: 14, display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center' }}>
        <input value={recherche} onChange={(e) => setRecherche(e.target.value)} placeholder="Client (n° ou nom) ou n° de pièce…" style={{ ...inputStyle, width: 300 }} />
        <select value={annee} onChange={(e) => setAnnee(e.target.value)} style={inputStyle}>
          <option value="">Toutes les années</option>
          {annees.map((y) => <option key={y} value={y}>{y}</option>)}
        </select>
        <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13.5, cursor: 'pointer' }}>
          <input type="checkbox" checked={masquerSommeil} onChange={(e) => setMasquerSommeil(e.target.checked)} />
          Masquer les clients en sommeil (SAGE)
        </label>
        <span style={{ marginLeft: 'auto', fontSize: 13, color: C.gris }}>{nf0.format(filtrees.length)} pièce(s)</span>
      </div>

      <div style={{ ...carte, marginTop: 14, padding: 0, overflow: 'auto', maxHeight: '70vh' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
          <thead>
            <tr>
              <th style={th}>Client</th>
              <th style={th}>Pièce</th>
              <th style={th}>Date</th>
              <th style={th}>Échéance</th>
              <th style={{ ...th, textAlign: 'right' }}>Montant TTC</th>
              <th style={{ ...th, textAlign: 'right' }}>Reste dû</th>
            </tr>
          </thead>
          <tbody>
            {filtrees.slice(0, limite).map((f) => {
              const partielle = !f.a && Math.abs(Number(f.du)) < Math.abs(Number(f.m)) - 0.005;
              return (
                <tr key={`${f.r}-${f.pid}`} style={{ borderTop: `1px solid ${C.ligne}` }}>
                  <td style={td}>
                    <b style={{ fontFamily: '"IBM Plex Mono", monospace' }}>{f.n || '—'}</b>{' '}
                    <span style={{ color: C.texte2 }}>{f.c}</span>
                    {f.s && <span style={{ ...pastille, background: C.ligne, color: C.texte2 }}>sommeil</span>}
                  </td>
                  <td style={td}>
                    <span style={{ fontFamily: '"IBM Plex Mono", monospace' }}>{f.r}</span>
                    {f.a && <span style={{ ...pastille, background: C.ligne, color: C.texte2 }}>avoir</span>}
                    {partielle && <span style={{ ...pastille, background: '#F4ECD6', color: C.jaune }}>partielle</span>}
                  </td>
                  <td style={td}>{fmtDate(f.d)}</td>
                  <td style={td}>{fmtDate(f.e)}</td>
                  <td style={tdNum}>{fmtEur2(f.m)}</td>
                  <td style={{ ...tdNum, fontWeight: 600 }}>{fmtEur2(f.du)}</td>
                </tr>
              );
            })}
            {!filtrees.length && (
              <tr><td colSpan={6} style={{ ...td, textAlign: 'center', color: C.gris, padding: 24 }}>{chargement ? 'Chargement…' : 'Aucune facture'}</td></tr>
            )}
          </tbody>
        </table>
      </div>
      {filtrees.length > limite && (
        <div style={{ textAlign: 'center', marginTop: 10 }}>
          <button onClick={() => setAffichage({ cle, n: limite + 1000 })} style={btnSecondaire}>
            Afficher plus ({nf0.format(filtrees.length - limite)} restantes)
          </button>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------
// Détail d'un client : comparaison SAGE, commandes, factures
// ---------------------------------------------------------------------
function DetailClient({ ligne, detail }: { ligne: Ligne; detail: Detail | 'chargement' | string | undefined }) {
  const l = ligne;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, paddingTop: 8 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 18, fontSize: 12.5, color: C.texte2 }}>
        <span>Limite SAGE : <b style={{ color: C.marine }}>{fmtEur(l.sage_limite_encours)}</b></span>
        <span>Assurance crédit BLG : <b style={{ color: C.marine }}>{fmtEur(l.montant_assurance_credit)}</b></span>
        <span>Factures dues toutes dates : <b style={{ color: C.marine }}>{fmtEur2(l.factures_dues)}</b> ({l.nb_factures_dues}, la plus ancienne du {fmtDate(l.plus_ancienne_facture_due)})</span>
        <span>SAGE BL − BR : <b style={{ color: C.marine }}>{fmtEur2(l.sage_livre_non_facture)}</b>
          {Math.abs(Number(l.sage_bl_br_sans_cdc)) > 0.005 && <> dont sans commande {fmtEur2(l.sage_bl_br_sans_cdc)}</>}</span>
        <span>SAGE BC + PL : <b style={{ color: C.marine }}>{fmtEur2(l.sage_cdc_non_livre)}</b></span>
      </div>

      {detail === undefined || detail === 'chargement' ? (
        <div style={{ color: C.gris, fontSize: 13 }}>Chargement du détail…</div>
      ) : typeof detail === 'string' ? (
        <div style={{ color: C.rouge, fontSize: 13 }}>{detail}</div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(460px, 1fr))', gap: 14 }}>
          <div>
            <div style={sousTitre}>Commandes ouvertes ({detail.commandes.length})</div>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5 }}>
              <thead><tr>
                <th style={thPetit}>CDC</th><th style={thPetit}>Statut BLG</th><th style={thPetit}>Créée</th>
                <th style={{ ...thPetit, textAlign: 'right' }}>Livré non fact.</th><th style={{ ...thPetit, textAlign: 'right' }}>Reste à livrer</th>
                <th style={thPetit}>SAGE</th>
              </tr></thead>
              <tbody>
                {detail.commandes.map((c) => (
                  <tr key={c.reference} style={{ borderTop: `1px solid ${C.ligne}`, opacity: c.suspecte ? 0.75 : 1 }}>
                    <td style={tdPetit}><span style={{ fontFamily: '"IBM Plex Mono", monospace' }}>{c.reference}</span>
                      {c.suspecte && <span style={{ ...pastille, background: '#F6E3D8', color: C.alerte }}>fantôme · exclue</span>}</td>
                    <td style={tdPetit}>{c.statut}</td>
                    <td style={tdPetit}>{fmtDate(c.date)}</td>
                    <td style={{ ...tdPetit, textAlign: 'right' }}>{c.livre_non_facture ? fmtEur2(c.livre_non_facture) : '—'}</td>
                    <td style={{ ...tdPetit, textAlign: 'right' }}>{c.reste_a_livrer ? fmtEur2(c.reste_a_livrer) : '—'}</td>
                    <td style={{ ...tdPetit, color: c.ouverte_sage ? C.vert : C.rouge }}>{c.ouverte_sage ? 'ouverte' : 'soldée'}</td>
                  </tr>
                ))}
                {!detail.commandes.length && <tr><td colSpan={6} style={{ ...tdPetit, color: C.gris }}>Aucune commande ouverte</td></tr>}
              </tbody>
            </table>
          </div>
          <div>
            <div style={sousTitre}>Factures non acquittées dans BLG ({detail.factures.length})</div>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5 }}>
              <thead><tr>
                <th style={thPetit}>Pièce</th><th style={thPetit}>Date</th><th style={thPetit}>Échéance</th>
                <th style={{ ...thPetit, textAlign: 'right' }}>Montant</th><th style={{ ...thPetit, textAlign: 'right' }}>Reste dû</th>
              </tr></thead>
              <tbody>
                {detail.factures.map((f) => (
                  <tr key={f.reference} style={{ borderTop: `1px solid ${C.ligne}`, color: f.recente ? C.marine : C.gris }}>
                    <td style={tdPetit}><span style={{ fontFamily: '"IBM Plex Mono", monospace' }}>{f.reference}</span>
                      {f.avoir && <span style={{ ...pastille, background: C.ligne, color: C.texte2 }}>avoir</span>}
                      {!f.recente && <span style={{ ...pastille, background: C.ligne, color: C.texte2 }}>+ de 3 mois</span>}</td>
                    <td style={tdPetit}>{fmtDate(f.date)}</td>
                    <td style={tdPetit}>{f.echeance && f.echeance > '1900' ? fmtDate(f.echeance) : '—'}</td>
                    <td style={{ ...tdPetit, textAlign: 'right' }}>{fmtEur2(f.montant_ttc)}</td>
                    <td style={{ ...tdPetit, textAlign: 'right', fontWeight: 600 }}>{fmtEur2(f.reste_du)}</td>
                  </tr>
                ))}
                {!detail.factures.length && <tr><td colSpan={5} style={{ ...tdPetit, color: C.gris }}>Aucune facture due</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

function Kpi({ titre, valeur, detail, couleur, actif, onClick }: {
  titre: string; valeur: string; detail?: string; couleur: string; actif?: boolean; onClick?: () => void;
}) {
  return (
    <button
      onClick={onClick}
      style={{
        textAlign: 'left', cursor: 'pointer', background: C.blanc, borderRadius: 14, padding: '14px 16px',
        border: `1px solid ${actif ? couleur : C.ligne}`, boxShadow: actif ? `0 0 0 2px ${couleur}33` : 'none',
        borderLeft: `5px solid ${couleur}`, fontFamily: 'inherit', color: C.marine,
      }}
    >
      <div style={{ fontSize: 12.5, color: C.texte2 }}>{titre}</div>
      <div style={{ fontFamily: '"IBM Plex Mono", monospace', fontSize: 24, fontWeight: 600, marginTop: 4 }}>{valeur}</div>
      {detail && <div style={{ fontSize: 12, color: C.gris, marginTop: 2 }}>{detail}</div>}
    </button>
  );
}

// ---------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------
const carte: React.CSSProperties = {
  background: C.blanc, border: `1px solid ${C.ligne}`, borderRadius: 14, padding: 14,
};

const etiquette: React.CSSProperties = {
  fontFamily: '"IBM Plex Mono", monospace', fontSize: 11, letterSpacing: '0.14em', textTransform: 'uppercase', color: C.gris,
};

const inputStyle: React.CSSProperties = {
  height: 34, borderRadius: 8, border: `1px solid ${C.ligne}`, padding: '0 10px', fontSize: 13.5,
  fontFamily: 'inherit', background: C.blanc, color: C.marine,
};

const btnSecondaire: React.CSSProperties = {
  height: 34, borderRadius: 8, border: `1px solid ${C.ligne}`, background: C.blanc, color: C.marine,
  padding: '0 12px', fontSize: 13.5, fontWeight: 500, cursor: 'pointer', fontFamily: 'inherit',
};

const btnLien: React.CSSProperties = {
  border: 'none', background: 'transparent', color: C.violet, cursor: 'pointer', fontSize: 13, fontFamily: 'inherit', padding: 0,
};

function btnChip(actif: boolean): React.CSSProperties {
  return {
    height: 30, borderRadius: 999, padding: '0 12px', fontSize: 12.5, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit',
    border: `1px solid ${actif ? C.marine : C.ligne}`, background: actif ? C.marine : C.blanc, color: actif ? C.blanc : C.marine,
  };
}

const pastille: React.CSSProperties = {
  display: 'inline-block', marginLeft: 6, padding: '1px 7px', borderRadius: 999, fontSize: 11, fontWeight: 600,
};

const th: React.CSSProperties = {
  textAlign: 'left', padding: '10px 10px', fontFamily: '"IBM Plex Mono", monospace', fontSize: 11, letterSpacing: '0.1em',
  textTransform: 'uppercase', color: C.gris, background: C.creme, position: 'sticky', top: 0, whiteSpace: 'nowrap', zIndex: 1,
};
const td: React.CSSProperties = { padding: '9px 10px', verticalAlign: 'top' };
const tdNum: React.CSSProperties = { ...td, textAlign: 'right', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' };
const sousTitre: React.CSSProperties = { fontWeight: 600, fontSize: 13, margin: '4px 0 6px' };
const thPetit: React.CSSProperties = {
  textAlign: 'left', padding: '6px 8px', fontFamily: '"IBM Plex Mono", monospace', fontSize: 10.5, letterSpacing: '0.08em',
  textTransform: 'uppercase', color: C.gris, whiteSpace: 'nowrap',
};
const tdPetit: React.CSSProperties = { padding: '6px 8px', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' };
