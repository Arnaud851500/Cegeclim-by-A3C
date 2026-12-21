"use client";

/**
 * PROJECTIONS STOCK — V2.4
 * ------------------------------------------------------------------------
 * V2.3.2 : horizon de recalcul global par défaut 52 sem., horizon par
 * famille édité uniquement dans la grille "Hypothèses mensuelles".
 *
 * V2.4 (cette révision) — simplification de l'en-tête, suite à un constat
 * de redondance :
 *  - Le champ "Horizon recalcul (sem.)" et le bouton vert "Recalculer la
 *    projection" ont été retirés : depuis le fix V2.3.1, ce bouton ne
 *    faisait plus que déléguer à "Recalculer tout" avec un horizon calculé
 *    automatiquement — les deux actions étaient devenues quasi identiques.
 *    Il ne reste donc plus qu'UN SEUL bouton de recalcul global, qui calcule
 *    lui-même l'horizon nécessaire (52 sem. par défaut, ou plus si une
 *    famille en a besoin), sans réglage manuel.
 *  - Le sélecteur "Périmètre" est simplifié à 2 choix : "Tous les articles"
 *    et "Cette famille macro". L'option "Famille" a été retirée : elle
 *    faisait exactement la même chose que l'enregistrement des hypothèses
 *    d'une famille (qui déclenche déjà son propre recalcul automatique,
 *    cf. MonthlyHypothesesMatrix.handleSave) — donc pure redondance.
 *    "Famille macro" est conservée : rien d'autre ne permet de ré-appliquer
 *    les hypothèses sur tout un macro-groupe en une fois.
 *  - Sur l'écran famille, le badge "Horizon famille" (qui ouvrait la même
 *    fenêtre que le bouton "Ajuster les hypothèses de cette famille" —
 *    vérifié : les deux appelaient exactement le même handler) est
 *    supprimé ; sa valeur est repliée dans le libellé du bouton restant.
 *  - Le bouton d'export Excel, auparavant visible uniquement dans la vue
 *    d'une famille (donc impossible à utiliser pour exporter une famille
 *    macro entière ou toute la base), est déplacé dans l'en-tête : il est
 *    désormais visible à tous les niveaux et suit automatiquement la
 *    portée actuelle (famille > famille macro > tout), sans changement
 *    côté route API (déjà correcte).
 *  - Bouton "Hypothèses mensuelles" renommé "Paramétrage hypothèses
 *    mensuelles".
 *
 * V2.5 — correction de la source du stock de départ + ajout d'une vue
 * "par dépôt" :
 *  - stock_initial (colonne "Stock dispo" du tableau, et point de départ de
 *    toute la projection) provient désormais de sage.stock_depot agrégé
 *    sur TOUS les dépôts (au lieu de l'ancien import CSV "Article_stock",
 *    qui ne couvrait en réalité que le dépôt FMS et intégrait déjà les
 *    réservations/commandes fournisseurs de Sage — double-comptées avec
 *    les besoins/commandes déjà modélisés semaine par semaine par le
 *    moteur de projection). Correctif appliqué côté vue SQL
 *    (v_stock_articles_latest) : aucun changement de contrat de données
 *    ici, uniquement une nouvelle option de visualisation par dépôt.
 *  - Nouveau bouton "🏬 Par dépôt" sur chaque ligne de référence et dans la
 *    fiche article, ouvrant le détail du stock dépôt par dépôt (réel,
 *    réservé, commandé fournisseur, préparé, disponible, à terme) —
 *    équivalent de l'écran Sage "Interrogation du stock".
 *
 * V2.6 (cette révision) — stock de sécurité (en jours) + fiabilité de
 * prévision (% d'erreur), par famille :
 *  - Nouveau panneau "🛡️ Stock sécu & fiabilité" (bouton d'en-tête, +
 *    raccourci sur l'écran famille) permettant de définir, famille par
 *    famille : un stock de sécurité en JOURS de consommation (30 = un
 *    mois), et un % d'erreur de prévision. Stocké dans la nouvelle table
 *    stock_famille_fiabilite, lu/écrit via get_stock_fiabilite_matrice /
 *    upsert_stock_fiabilite_matrice (même pattern que l'horizon par
 *    famille). Pas encore de niveau article (comme pour l'horizon) —
 *    extension possible plus tard sur le même modèle que les hypothèses
 *    mensuelles (table *_articles + cascade).
 *  - Stock de sécurité : converti en quantité à partir du rythme de sortie
 *    moyen de la famille sur l'horizon affiché, puis tracé en ligne
 *    pointillée horizontale sur le graphe "Stock projeté hebdomadaire".
 *  - % erreur : s'applique uniquement à la part "prévision complémentaire"
 *    (incertaine) des sorties — jamais aux CDC fermes ni aux CDC en retard
 *    (déjà connues). Sur le graphe "Sorties mensuelles", ça donne une
 *    bande Min/Max autour de la partie prévisionnelle de la courbe N.
 *    Sur le graphe "Stock projeté hebdomadaire", ça donne : (1) une
 *    moustache min/max sur chaque barre de sorties prévisionnelles, et
 *    (2) deux courbes optionnelles "Stock si ventes hautes / basses"
 *    (bouton dédié, repliées par défaut pour ne pas surcharger le graphe).
 *    La fiche article hérite du % erreur de sa famille (pas de réglage
 *    par article pour l'instant).
 * ------------------------------------------------------------------------
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { Space_Grotesk, IBM_Plex_Sans, IBM_Plex_Mono } from "next/font/google";
import { supabase } from "@/lib/supabaseClient";
import PanneauRemplacements from "@/components/PanneauRemplacements";
import MonthlyHypothesesMatrix from "@/components/MonthlyHypothesesMatrix";
import {
  type ProjectionRow,
  type StockAlertRow,
  formatNumber,
  formatCurrencyK,
  formatDate,
  isCurrentRupture,
  isRuptureWithinWeeks,
  toNumber,
} from "@/components/stocks/stocksDisponibilitesV1";

const display = Space_Grotesk({ subsets: ["latin"], weight: ["500", "700"], variable: "--font-display" });
const body = IBM_Plex_Sans({ subsets: ["latin"], weight: ["400", "500", "600"], variable: "--font-body" });
const mono = IBM_Plex_Mono({ subsets: ["latin"], weight: ["400", "500", "600"], variable: "--font-mono" });

type AlertRow = StockAlertRow & {
  statut_substitution?: string;
  prevision_base_n1_origine?: number;
  prevision_transferee_entrante?: number;
};
type Level = "macro" | "famille" | "article";

const ALERT_COLOR: Record<string, string> = {
  ROUGE: "#C1683C",
  ORANGE: "#D69A4A",
  JAUNE: "#B8A63A",
  VERT: "#4B92AC",
};
const GREEN = "#3F9142";
const LIGHT_RED = "#E08A6B";
const DARK_RED = "#A8422A";
// Charte "CDC en retard" : commandes clients ouvertes dont la date de
// livraison est déjà passée. Elles ne sont rattachées à aucune semaine future
// par le calcul serveur ; la case à cocher les réintègre visuellement comme
// besoins fermes sur la 1re semaine de projection.
const VIOLET = "#7A5EA8";
// Charte V2.6 : bande Min/Max de fiabilité de prévision.
const MINMAX_MIN = "#C1683C"; // scénario pessimiste (ventes hautes → stock bas)
const MINMAX_MAX = "#4B92AC"; // scénario optimiste (ventes basses → stock haut)
const SAFETY_STOCK = "#A6A181"; // ligne de stock de sécurité

function alertWeight(level: string): number {
  return level === "ROUGE" ? 3 : level === "ORANGE" ? 2 : level === "JAUNE" ? 1 : 0;
}

function useSiteHeaderOffset() {
  const [offset, setOffset] = useState(0);
  useEffect(() => {
    const el = document.querySelector('[data-cegeclim-header="true"]') as HTMLElement | null;
    if (!el) return;

    let raf = 0;
    function update() {
      const rect = el!.getBoundingClientRect();
      setOffset(Math.max(0, rect.bottom));
      raf = requestAnimationFrame(update);
    }
    raf = requestAnimationFrame(update);
    return () => cancelAnimationFrame(raf);
  }, []);
  return offset;
}

type TooltipState = { x: number; y: number; lines: Array<{ label: string; value: string; color?: string }> } | null;

function ChartTooltip({ tooltip }: { tooltip: TooltipState }) {
  if (!tooltip) return null;
  return (
    <div className="pointer-events-none absolute z-10 rounded-lg border border-black/10 bg-white px-3 py-2 text-xs shadow-lg" style={{ left: tooltip.x + 12, top: tooltip.y - 10 }}>
      {tooltip.lines.map((l, i) => (
        <div key={i} className="flex items-center gap-2 whitespace-nowrap">
          {l.color && <span className="h-2 w-2 rounded-full" style={{ background: l.color }} />}
          <span className="text-[#141A26]/50">{l.label}</span>
          <span className="font-[var(--font-mono)] font-medium text-[#141A26]">{l.value}</span>
        </div>
      ))}
    </div>
  );
}

function YAxis({ maxVal, minVal, height, top, innerH }: { maxVal: number; minVal: number; height: number; top: number; innerH: number }) {
  const ticks = [minVal, minVal + (maxVal - minVal) / 2, maxVal];
  return (
    <>
      {ticks.map((t, i) => {
        const yPos = top + innerH - ((t - minVal) / (maxVal - minVal || 1)) * innerH;
        return (
          <g key={i}>
            <line x1={44} y1={yPos} x2="100%" y2={yPos} stroke="#00000010" strokeDasharray={i === ticks.length - 1 || (minVal < 0 && t === 0) ? undefined : "3 3"} />
            <text x={40} y={yPos + 3} fontSize={9} textAnchor="end" fill="#141A26aa">{formatNumber(Math.round(t))}</text>
          </g>
        );
      })}
    </>
  );
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

/**
 * Repère visuel de remplacement dans la liste des références.
 * Une référence remplacée reste affichée — on doit pouvoir vérifier que sa
 * prévision est bien retombée à zéro — mais elle est visuellement mise en
 * retrait pour qu'on ne la confonde pas avec une référence encore vivante.
 */
function PastilleSubstitution({ statut }: { statut: string }) {
  if (!statut || statut === "ACTIVE") return null;

  const config: Record<string, { libelle: string; titre: string; fond: string; texte: string; icone: string }> = {
    REMPLACEE: {
      libelle: "Remplacée",
      titre: "Référence remplacée : ses besoins sont transférés, sa prévision est nulle",
      fond: "rgba(20,26,38,0.08)",
      texte: "#141A2699",
      icone: "\u2192",
    },
    PARTIELLE: {
      libelle: "Partielle",
      titre: "Une partie seulement des besoins est transférée vers une remplaçante",
      fond: "rgba(193,104,60,0.14)",
      texte: "#9C4A24",
      icone: "\u2192",
    },
    REMPLACANTE: {
      libelle: "Remplaçante",
      titre: "Référence remplaçante : elle reprend l'historique d'une ou plusieurs références",
      fond: "rgba(63,145,66,0.14)",
      texte: "#2F6B31",
      icone: "\u2605",
    },
  };

  const c = config[statut];
  if (!c) return null;

  return (
    <span
      title={c.titre}
      className="ml-2 inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-semibold"
      style={{ background: c.fond, color: c.texte }}
    >
      <span aria-hidden="true">{c.icone}</span>
      {c.libelle}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Vue "par dépôt" (V2.5) — équivalent de l'écran Sage "Interrogation du
// stock" : réel / réservé / commandé fournisseur / préparé / disponible /
// à terme, ligne par ligne pour chaque dépôt réel où l'article a une
// position. Alimentée par la RPC get_stock_par_depot (vue
// v_stock_par_depot_article, source sage.stock_depot).
// ---------------------------------------------------------------------------

type DepotStockRow = {
  depot: string;
  stock_reel: number;
  stock_reserve: number;
  stock_commande_fournisseur: number;
  stock_prepare: number;
  stock_disponible: number;
  stock_a_terme: number;
};

function StockParDepotPanel({
  reference, designation, onClose,
}: { reference: string; designation: string; onClose: () => void }) {
  const [rows, setRows] = useState<DepotStockRow[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError(null);
      const { data, error: err } = await supabase.rpc("get_stock_par_depot", { p_reference_article: reference });
      if (cancelled) return;
      if (err) {
        setError(err.message);
        setRows([]);
      } else {
        setRows((data || []) as DepotStockRow[]);
      }
      setLoading(false);
    }
    load();
    return () => { cancelled = true; };
  }, [reference]);

  const totaux = useMemo(() => {
    if (!rows) return null;
    return rows.reduce(
      (acc, r) => ({
        stock_reel: acc.stock_reel + toNumber(r.stock_reel),
        stock_reserve: acc.stock_reserve + toNumber(r.stock_reserve),
        stock_commande_fournisseur: acc.stock_commande_fournisseur + toNumber(r.stock_commande_fournisseur),
        stock_prepare: acc.stock_prepare + toNumber(r.stock_prepare),
        stock_disponible: acc.stock_disponible + toNumber(r.stock_disponible),
        stock_a_terme: acc.stock_a_terme + toNumber(r.stock_a_terme),
      }),
      { stock_reel: 0, stock_reserve: 0, stock_commande_fournisseur: 0, stock_prepare: 0, stock_disponible: 0, stock_a_terme: 0 },
    );
  }, [rows]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={onClose}>
      <div className="max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-white/10 bg-[#0B1220] p-6" onClick={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-start justify-between">
          <div>
            <div className="mb-1 text-[11px] uppercase tracking-[0.2em] text-[#A6A181]">Stock par dépôt</div>
            <h3 className="font-[var(--font-display)] text-lg font-bold text-white">{reference}</h3>
            <div className="text-sm text-white/50">{designation}</div>
          </div>
          <button onClick={onClose} className="rounded-lg border border-white/15 px-3 py-1.5 text-sm text-white/70 hover:text-white">Fermer</button>
        </div>

        {error && <div className="mb-4 rounded-lg border border-[#C1683C]/40 bg-[#C1683C]/10 px-4 py-3 text-sm text-[#e0a685]">{error}</div>}

        {loading ? (
          <div className="h-40 animate-pulse rounded-xl border border-white/10 bg-white/[0.03]" />
        ) : !rows || rows.length === 0 ? (
          <p className="py-8 text-center text-sm text-white/40">Aucune position de stock trouvée pour cette référence.</p>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-white/10 bg-[#F5F3EC]">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-black/10 text-left text-xs uppercase tracking-wide text-[#141A26]/50">
                  <th className="whitespace-nowrap px-3 py-3">Dépôt</th>
                  <th className="whitespace-nowrap px-3 py-3 text-right">Stock réel</th>
                  <th className="whitespace-nowrap px-3 py-3 text-right">Réservé</th>
                  <th className="whitespace-nowrap px-3 py-3 text-right">Cmd fourn.</th>
                  <th className="whitespace-nowrap px-3 py-3 text-right">Préparé</th>
                  <th className="whitespace-nowrap px-3 py-3 text-right">Disponible</th>
                  <th className="whitespace-nowrap px-3 py-3 text-right">À terme</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/[0.06]">
                {rows.map((r) => (
                  <tr key={r.depot}>
                    <td className="whitespace-nowrap px-3 py-2 text-[#141A26]">{r.depot}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-right font-[var(--font-mono)]">{formatNumber(toNumber(r.stock_reel))}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-right font-[var(--font-mono)] text-[#141A26]/60">{formatNumber(toNumber(r.stock_reserve))}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-right font-[var(--font-mono)] text-[#3F9142]">{formatNumber(toNumber(r.stock_commande_fournisseur))}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-right font-[var(--font-mono)] text-[#7A5EA8]">{formatNumber(toNumber(r.stock_prepare))}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-right font-[var(--font-mono)] font-semibold text-[#141A26]">{formatNumber(toNumber(r.stock_disponible))}</td>
                    <td className={`whitespace-nowrap px-3 py-2 text-right font-[var(--font-mono)] ${toNumber(r.stock_a_terme) < 0 ? "text-[#C1683C]" : "text-[#141A26]"}`}>
                      {formatNumber(toNumber(r.stock_a_terme))}
                    </td>
                  </tr>
                ))}
                {totaux && (
                  <tr className="bg-black/5 font-semibold">
                    <td className="whitespace-nowrap px-3 py-2 text-[#141A26]">Total</td>
                    <td className="whitespace-nowrap px-3 py-2 text-right font-[var(--font-mono)]">{formatNumber(totaux.stock_reel)}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-right font-[var(--font-mono)] text-[#141A26]/60">{formatNumber(totaux.stock_reserve)}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-right font-[var(--font-mono)] text-[#3F9142]">{formatNumber(totaux.stock_commande_fournisseur)}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-right font-[var(--font-mono)] text-[#7A5EA8]">{formatNumber(totaux.stock_prepare)}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-right font-[var(--font-mono)]">{formatNumber(totaux.stock_disponible)}</td>
                    <td className={`whitespace-nowrap px-3 py-2 text-right font-[var(--font-mono)] ${totaux.stock_a_terme < 0 ? "text-[#C1683C]" : "text-[#141A26]"}`}>
                      {formatNumber(totaux.stock_a_terme)}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
        <p className="mt-3 text-[11px] italic text-white/35">
          "Disponible" (stock réel − préparé) sur la ligne Total est la valeur utilisée comme stock de départ de la projection. Les réservations (CDC) et commandes fournisseurs sont gérées séparément, semaine par semaine, plus bas dans la fiche article.
        </p>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Panneau "Stock sécu & fiabilité" (V2.6) — même pattern que
// MonthlyHypothesesMatrix (grille toutes familles, filtre texte,
// enregistrement en masse) mais pour 2 valeurs par famille : le stock de
// sécurité en JOURS de consommation, et le % d'erreur de prévision.
// Auto-suffisant : ne dépend d'aucun autre composant, lit/écrit via
// get_stock_fiabilite_matrice / upsert_stock_fiabilite_matrice.
// ---------------------------------------------------------------------------

type FiabiliteRow = { famille_macro: string; famille: string; jours_stock_securite: number; pct_erreur: number };
type FiabiliteValue = { jours_stock_securite: number; pct_erreur: number };

function FiabiliteMatrix({
  initialFilter,
  onClose,
  onSaved,
}: {
  initialFilter?: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [rows, setRows] = useState<FiabiliteRow[] | null>(null);
  const [edited, setEdited] = useState<Map<string, FiabiliteValue>>(new Map());
  const [filter, setFilter] = useState(initialFilter || "");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError(null);
      const { data, error: err } = await supabase.rpc("get_stock_fiabilite_matrice");
      if (cancelled) return;
      if (err) {
        setError(err.message);
        setRows([]);
      } else {
        setRows(
          ((data || []) as Array<{ famille_macro: string; famille: string; jours_stock_securite: number; pct_erreur: number | string }>).map((r) => ({
            famille_macro: r.famille_macro,
            famille: r.famille,
            jours_stock_securite: Number(r.jours_stock_securite) || 0,
            pct_erreur: Number(r.pct_erreur) || 0,
          })),
        );
      }
      setLoading(false);
    }
    load();
    return () => {
      cancelled = true;
    };
  }, []);

  const filtered = useMemo(() => {
    if (!rows) return [];
    const f = filter.trim().toLowerCase();
    if (!f) return rows;
    return rows.filter((r) => r.famille.toLowerCase().includes(f) || r.famille_macro.toLowerCase().includes(f));
  }, [rows, filter]);

  function valueFor(r: FiabiliteRow): FiabiliteValue {
    return edited.get(r.famille) || { jours_stock_securite: r.jours_stock_securite, pct_erreur: r.pct_erreur };
  }

  function setValue(r: FiabiliteRow, patch: Partial<FiabiliteValue>) {
    setEdited((prev) => {
      const next = new Map(prev);
      const current = next.get(r.famille) || { jours_stock_securite: r.jours_stock_securite, pct_erreur: r.pct_erreur };
      next.set(r.famille, { ...current, ...patch });
      return next;
    });
  }

  async function handleSave() {
    if (edited.size === 0) {
      onClose();
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const payload = Array.from(edited.entries()).map(([famille, v]) => ({
        famille,
        jours_stock_securite: v.jours_stock_securite,
        pct_erreur: v.pct_erreur,
      }));
      const { data, error: err } = await supabase.rpc("upsert_stock_fiabilite_matrice", { p_rows: payload });
      if (err) throw new Error(err.message);
      const result = data as { success?: boolean; message?: string } | null;
      if (!result?.success) throw new Error(result?.message || "Échec de l'enregistrement");
      onSaved();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={onClose}>
      <div className="max-h-[85vh] w-full max-w-3xl overflow-y-auto rounded-xl border border-white/10 bg-[#0B1220] p-6" onClick={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-start justify-between gap-4">
          <div>
            <h3 className="font-[var(--font-display)] text-lg font-bold text-white">Stock de sécurité &amp; fiabilité de prévision</h3>
            <p className="mt-1 max-w-xl text-xs text-white/50">
              <strong className="text-white/70">Stock sécu. (j)</strong> : nombre de jours de consommation à garder en stock (30 = un mois) — tracé en ligne pointillée sur le graphe de stock projeté de la famille.{" "}
              <strong className="text-white/70">% erreur</strong> : marge d&rsquo;incertitude sur la prévision complémentaire — génère les courbes/moustaches Min/Max sur l&rsquo;écran famille (les CDC fermes et en retard ne sont jamais affectées).
            </p>
          </div>
          <button onClick={onClose} className="shrink-0 rounded-lg border border-white/15 px-3 py-1.5 text-sm text-white/70 hover:text-white">Fermer</button>
        </div>

        <div className="mb-3 flex items-center gap-3">
          <input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filtrer par famille ou famille macro…"
            className="flex-1 rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-sm text-white outline-none focus:border-[#A6A181]"
          />
          <button
            onClick={() => void handleSave()}
            disabled={saving || edited.size === 0}
            className="shrink-0 rounded-lg bg-[#A6A181] px-4 py-2 text-sm font-semibold text-[#141A26] disabled:opacity-40"
          >
            {saving ? "Enregistrement…" : `Enregistrer${edited.size ? ` (${edited.size})` : ""}`}
          </button>
        </div>

        {error && <div className="mb-3 rounded-lg border border-[#C1683C]/40 bg-[#C1683C]/10 px-4 py-3 text-sm text-[#e0a685]">{error}</div>}

        {loading ? (
          <div className="h-64 animate-pulse rounded-xl border border-white/10 bg-white/[0.03]" />
        ) : (
          <div className="overflow-x-auto rounded-xl border border-white/10 bg-[#F5F3EC]">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-black/10 text-left text-xs uppercase tracking-wide text-[#141A26]/50">
                  <th className="whitespace-nowrap px-3 py-3">Famille macro</th>
                  <th className="whitespace-nowrap px-3 py-3">Famille</th>
                  <th className="whitespace-nowrap px-3 py-3 text-right">Stock sécu. (j)</th>
                  <th className="whitespace-nowrap px-3 py-3 text-right">% erreur</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/[0.06]">
                {filtered.map((r) => {
                  const v = valueFor(r);
                  const isEdited = edited.has(r.famille);
                  return (
                    <tr key={r.famille} className={isEdited ? "bg-[#A6A181]/10" : undefined}>
                      <td className="whitespace-nowrap px-3 py-2 text-[#141A26]/60">{r.famille_macro}</td>
                      <td className="whitespace-nowrap px-3 py-2 font-medium text-[#141A26]">{r.famille}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-right">
                        <input
                          type="number"
                          min={0}
                          max={730}
                          value={v.jours_stock_securite}
                          onChange={(e) => setValue(r, { jours_stock_securite: Math.max(0, Math.min(730, Number(e.target.value))) })}
                          className="w-20 rounded border border-black/15 bg-white px-2 py-1 text-right font-[var(--font-mono)]"
                        />
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right">
                        <input
                          type="number"
                          min={0}
                          max={100}
                          value={v.pct_erreur}
                          onChange={(e) => setValue(r, { pct_erreur: Math.max(0, Math.min(100, Number(e.target.value))) })}
                          className="w-20 rounded border border-black/15 bg-white px-2 py-1 text-right font-[var(--font-mono)]"
                        />
                      </td>
                    </tr>
                  );
                })}
                {filtered.length === 0 && (
                  <tr>
                    <td colSpan={4} className="px-4 py-8 text-center text-[#141A26]/40">Aucune famille ne correspond au filtre.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

export default function StocksDisponibilites2Page() {
  const headerOffset = useSiteHeaderOffset();

  const [alertes, setAlertes] = useState<AlertRow[]>([]);
  const [runId, setRunId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [level, setLevel] = useState<Level>("macro");
  const [selectedMacro, setSelectedMacro] = useState<string | null>(null);
  const [selectedFamille, setSelectedFamille] = useState<string | null>(null);
  const [selectedArticle, setSelectedArticle] = useState<AlertRow | null>(null);

  const [search, setSearch] = useState("");
  const [onlyRupture, setOnlyRupture] = useState(false);

  // Case à cocher "CDC en retard". L'état est porté par la page (et non par
  // chaque graphique) pour que le choix fait au niveau famille s'applique
  // aussi à la lecture de chaque référence ouverte ensuite.
  const [includeRetard, setIncludeRetard] = useState(false);
  const [masquerRemplacees, setMasquerRemplacees] = useState(false);
  const [exportEnCours, setExportEnCours] = useState(false);
  const [exportGranularite, setExportGranularite] = useState<"mensuel"|"hebdo">("mensuel");
  // Cumuler les ventes N/N-1 des références remplacées sur leur remplaçante
  // dans l'export Excel (case décochée par défaut = comportement historique,
  // chaque référence garde ses propres ventes sans cascade).
  const [exportCascadeSubstitutions, setExportCascadeSubstitutions] = useState(false);

  // Grille d'hypothèses mensuelles (remplace l'ancien scénario % global).
  // hypoFamilleScope = null → écran plein (toutes familles), ouvert depuis
  // l'écran principal. hypoFamilleScope = "XXX" → édition + recalcul auto
  // scopés à cette famille, ouvert depuis l'écran famille.
  const [hypoOpen, setHypoOpen] = useState(false);
  const [hypoFamilleScope, setHypoFamilleScope] = useState<string | null>(null);

  // Panneau "Stock sécu & fiabilité" (V2.6) — même logique d'ouverture que
  // le panneau d'hypothèses, mais fiabiliteFilter est un simple filtre
  // texte initial (la grille reste toujours "toutes familles"), pas un
  // scope de recalcul : ces réglages n'affectent que l'affichage, aucun
  // recalcul de projection n'est déclenché à l'enregistrement.
  const [fiabiliteOpen, setFiabiliteOpen] = useState(false);
  const [fiabiliteFilter, setFiabiliteFilter] = useState<string | undefined>(undefined);

  const [refreshKey, setRefreshKey] = useState(0);

  // Horizon de projection MÉMORISÉ PAR FAMILLE (distinct de l'horizon global
  // de recalcul). Chargé dès qu'on entre dans une famille, il pilote
  // l'affichage du graphe hebdomadaire, du graphe mensuel et des KPI de cet
  // écran — sans avoir à le ressaisir à chaque visite. Réglable uniquement
  // dans la grille "Hypothèses mensuelles" (colonne Horizon) — voir V2.3.2.
  const [familleHorizonWeeks, setFamilleHorizonWeeks] = useState(26);

  useEffect(() => {
    if (!selectedFamille) return;
    let cancelled = false;
    async function loadHorizon() {
      const { data, error: err } = await supabase.rpc("get_stock_famille_horizon", { p_famille: selectedFamille, p_defaut: 26 });
      if (cancelled) return;
      if (!err && typeof data === "number") {
        setFamilleHorizonWeeks(data);
      }
    }
    loadHorizon();
    return () => {
      cancelled = true;
    };
  }, [selectedFamille, refreshKey]);

  // Stock de sécurité (jours) + % erreur de la famille sélectionnée (V2.6).
  // Même pattern de chargement que l'horizon ci-dessus.
  const [familleFiabilite, setFamilleFiabilite] = useState<{ joursStockSecurite: number; pctErreur: number }>({ joursStockSecurite: 0, pctErreur: 0 });

  useEffect(() => {
    if (!selectedFamille) {
      setFamilleFiabilite({ joursStockSecurite: 0, pctErreur: 0 });
      return;
    }
    let cancelled = false;
    async function loadFiabilite() {
      const { data, error: err } = await supabase.rpc("get_stock_famille_fiabilite", { p_famille: selectedFamille, p_defaut_jours: 0, p_defaut_pct: 0 });
      if (cancelled) return;
      if (!err) {
        const row = (Array.isArray(data) ? data[0] : data) as { jours_stock_securite?: number; pct_erreur?: number } | null;
        setFamilleFiabilite({
          joursStockSecurite: Number(row?.jours_stock_securite) || 0,
          pctErreur: Number(row?.pct_erreur) || 0,
        });
      }
    }
    loadFiabilite();
    return () => {
      cancelled = true;
    };
  }, [selectedFamille, refreshKey]);

  // Référence dont on gère les remplaçantes. Null = panneau fermé.
  const [remplacementPour, setRemplacementPour] = useState<{ reference: string; designation: string } | null>(null);

  // Référence dont on affiche le détail du stock par dépôt (V2.5). Null =
  // panneau fermé.
  const [stockDepotPour, setStockDepotPour] = useState<{ reference: string; designation: string } | null>(null);

  async function handleExport() {
    if (!runId) return;
    setExportEnCours(true);
    try {
      const session = await supabase.auth.getSession();
      const token   = session.data.session?.access_token;
      const params  = new URLSearchParams({ granularite: exportGranularite, cascade: exportCascadeSubstitutions ? "1" : "0" });
      if (selectedFamille) params.set("famille", selectedFamille as string);
      else if (selectedMacro) params.set("macro", selectedMacro as string);
      const res = await fetch(`/api/stocks-disponibilites/export-excel?${params}`,
        { headers: token ? { Authorization: `Bearer ${token}` } : {} });
      if (!res.ok) {
        const errBody = await res.text().catch(() => "(corps illisible)");
        throw new Error(`HTTP ${res.status} — ${errBody}`);
      }
      const blob = await res.blob();
      const url  = URL.createObjectURL(blob);
      const a    = document.createElement("a");
      a.href     = url;
      const scope = selectedFamille || selectedMacro || "tous";
      a.download = `projection_stock_${scope}_${exportGranularite}.xlsx`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      alert("Erreur export : " + (e instanceof Error ? e.message : String(e)));
    } finally {
      setExportEnCours(false);
    }
  }

  // recalcScope ne connaît plus que 2 valeurs utiles depuis l'UI : "all"
  // (racine) et "famille_macro" (dès qu'on est entré dans une famille macro,
  // que l'écran actif soit sa liste de familles ou une famille précise).
  // La valeur "famille" reste supportée par handleRecalculerScope pour
  // compatibilité interne mais n'est plus jamais choisie depuis l'écran.
  const [recalcScope, setRecalcScope] = useState<"all" | "famille_macro" | "famille">("all");
  const [rebuildProgress, setRebuildProgress] = useState<{ percent: number; message: string } | null>(null);

  useEffect(() => {
    setRecalcScope(level === "macro" ? "all" : "famille_macro");
  }, [level]);

  async function loadMainData() {
    setLoading(true);
    setError(null);
    try {
      const session = await supabase.auth.getSession();
      const token = session.data.session?.access_token;
      const res = await fetch("/api/stocks-disponibilites/data", { headers: token ? { Authorization: `Bearer ${token}` } : {} });
      const payload = (await res.json()) as { success: boolean; message?: string; alertes?: AlertRow[]; kpi?: { run_id?: string } };
      if (!res.ok || !payload.success) throw new Error(payload?.message || "Erreur inconnue");
      setAlertes(payload.alertes || []);
      setRunId(payload.kpi?.run_id ?? null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadMainData();
  }, []);

  const macroCards = useMemo(() => {
    const map = new Map<string, { key: string; nbArticles: number; nbRupture: number; caRisque: number; worstAlert: number }>();
    alertes.forEach((a) => {
      const key = a.macro_famille || "NON RENSEIGNÉ";
      const entry = map.get(key) || { key, nbArticles: 0, nbRupture: 0, caRisque: 0, worstAlert: 0 };
      entry.nbArticles += 1;
      if (a.niveau_alerte === "ROUGE" || a.niveau_alerte === "ORANGE") entry.nbRupture += 1;
      entry.caRisque += toNumber(a.ca_client_risque);
      entry.worstAlert = Math.max(entry.worstAlert, alertWeight(a.niveau_alerte));
      map.set(key, entry);
    });
    return Array.from(map.values()).sort((a, b) => b.caRisque - a.caRisque);
  }, [alertes]);

  const familleCards = useMemo(() => {
    if (!selectedMacro) return [];
    const map = new Map<string, { key: string; nbArticles: number; nbRupture: number; caRisque: number; worstAlert: number }>();
    alertes
      .filter((a) => (a.macro_famille || "NON RENSEIGNÉ") === selectedMacro)
      .forEach((a) => {
        const key = a.famille || "NON RENSEIGNÉE";
        const entry = map.get(key) || { key, nbArticles: 0, nbRupture: 0, caRisque: 0, worstAlert: 0 };
        entry.nbArticles += 1;
        if (a.niveau_alerte === "ROUGE" || a.niveau_alerte === "ORANGE") entry.nbRupture += 1;
        entry.caRisque += toNumber(a.ca_client_risque);
        entry.worstAlert = Math.max(entry.worstAlert, alertWeight(a.niveau_alerte));
        map.set(key, entry);
      });
    return Array.from(map.values()).sort((a, b) => b.caRisque - a.caRisque);
  }, [alertes, selectedMacro]);

  const familleArticlesAll = useMemo(() => {
    if (!selectedMacro || !selectedFamille) return [];
    return alertes.filter((a) => (a.macro_famille || "NON RENSEIGNÉ") === selectedMacro && (a.famille || "NON RENSEIGNÉE") === selectedFamille);
  }, [alertes, selectedMacro, selectedFamille]);

  const searchMatches = useMemo(() => {
    if (!search.trim()) return null;
    const s = search.trim().toLowerCase();
    return new Set(
      familleArticlesAll.filter((a) => a.reference_article.toLowerCase().includes(s) || (a.designation || "").toLowerCase().includes(s)).map((a) => a.reference_article),
    );
  }, [familleArticlesAll, search]);

  const familleArticles = useMemo(() => {
    if (!searchMatches) return familleArticlesAll;
    return familleArticlesAll.filter((a) => searchMatches.has(a.reference_article));
  }, [familleArticlesAll, searchMatches]);

  const articleRows = useMemo(
    () => familleArticles
      .filter((a) => !onlyRupture || a.niveau_alerte === "ROUGE" || a.niveau_alerte === "ORANGE")
      .filter((a) => !masquerRemplacees || (a.statut_substitution || "ACTIVE") !== "REMPLACEE")
      .sort((a, b) => alertWeight(b.niveau_alerte) - alertWeight(a.niveau_alerte)),
    [familleArticles, onlyRupture, masquerRemplacees],
  );

  // Pavé "Alerte" : nombre de références qui tombent en rupture dans
  // l'horizon affiché, avec un détail à 4 / 8 / 12 / 16 semaines.
  const ruptureHorizonCounts = useMemo(() => {
    const horizons = [4, 8, 12, 16];
    const enRupture = familleArticles.filter((a) => isCurrentRupture(a));
    const prochaineRupture = familleArticles.map((a) => a.date_rupture).filter((d): d is string => !!d).sort()[0];
    const prochaineLevee = enRupture.map((a) => a.date_retour_dispo).filter((d): d is string => !!d).sort()[0];
    return {
      parHorizon: horizons.map((sem) => ({ semaines: sem, count: familleArticles.filter((a) => isRuptureWithinWeeks(a, sem)).length })),
      prochaineRupture,
      prochaineLevee,
    };
  }, [familleArticles]);

  // KPI "BL depuis le 1er janvier" : réconcilié avec l'export Excel — calculé
  // sur TOUTES les références de la famille (via get_stock_famille_ytd_cascade,
  // cascadé pour les substitutions), pas seulement celles retenues dans le
  // dernier run de projection. Volontairement différent de familleArticles
  // (qui reste limité aux références projetées) : contrairement aux 3 autres
  // KPI de cet écran (liés à la projection future), celui-ci est purement
  // rétrospectif, donc rien n'empêche de le compléter avec tout l'historique
  // réel de la famille.
  const [blYtdKpi, setBlYtdKpi] = useState<{ n: number; n1: number; evolPct: number | null }>({ n: 0, n1: 0, evolPct: null });
  const [familleNbReferencesReel, setFamilleNbReferencesReel] = useState<number | null>(null);

  useEffect(() => {
    if (!selectedFamille) {
      setBlYtdKpi({ n: 0, n1: 0, evolPct: null });
      setFamilleNbReferencesReel(null);
      return;
    }
    let cancelled = false;
    async function loadYtdReel() {
      const { data, error: err } = await supabase.rpc("get_stock_famille_ytd_cascade", { p_famille: selectedFamille });
      if (cancelled || err) return;
      const row = (Array.isArray(data) ? data[0] : data) as { sorties_ytd_n?: number; sorties_ytd_n1?: number; nb_references?: number } | null;
      const n = Number(row?.sorties_ytd_n) || 0;
      const n1 = Number(row?.sorties_ytd_n1) || 0;
      setBlYtdKpi({ n, n1, evolPct: n1 > 0 ? ((n - n1) / n1) * 100 : null });
      setFamilleNbReferencesReel(Number(row?.nb_references) || null);
    }
    loadYtdReel();
    return () => {
      cancelled = true;
    };
  }, [selectedFamille, refreshKey]);

  const [familleWeeklyRaw, setFamilleWeeklyRaw] = useState<
    Array<{ reference_article: string; periode_debut: string; stock_projete: number; prevision_ventes: number; prevision_base_n1: number; besoins_clients_fermes: number; commandes_fournisseurs_attendues: number; niveau_alerte: string }>
  >([]);
  const [familleWeeklyLoading, setFamilleWeeklyLoading] = useState(false);

  useEffect(() => {
    if (!selectedFamille) {
      setFamilleWeeklyRaw([]);
      return;
    }
    let cancelled = false;
    async function loadFamilleWeekly() {
      setFamilleWeeklyLoading(true);
      try {
        const session = await supabase.auth.getSession();
        const token = session.data.session?.access_token;
        const params = new URLSearchParams({ famille: selectedFamille as string, depot: "GLOBAL" });
        const res = await fetch(`/api/stocks-disponibilites/famille-detail?${params}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
        const payload = (await res.json()) as {
          success: boolean;
          message?: string;
          rows?: Array<{
            reference_article: string;
            periode_debut: string;
            stock_projete: number | null;
            prevision_ventes: number | null;
            prevision_base_n1: number | null;
            besoins_clients_fermes: number | null;
            commandes_fournisseurs_attendues: number | null;
            niveau_alerte: string;
          }>;
        };
        if (!res.ok || !payload.success) throw new Error(payload?.message || "Erreur inconnue");
        if (!cancelled) {
          setFamilleWeeklyRaw(
            (payload.rows || []).map((r) => ({
              reference_article: r.reference_article,
              periode_debut: r.periode_debut,
              stock_projete: Number(r.stock_projete || 0),
              prevision_ventes: Number(r.prevision_ventes || 0),
              prevision_base_n1: Number(r.prevision_base_n1 || 0),
              besoins_clients_fermes: Number(r.besoins_clients_fermes || 0),
              commandes_fournisseurs_attendues: Number(r.commandes_fournisseurs_attendues || 0),
              niveau_alerte: r.niveau_alerte,
            })),
          );
        }
      } catch {
        if (!cancelled) setFamilleWeeklyRaw([]);
      } finally {
        if (!cancelled) setFamilleWeeklyLoading(false);
      }
    }
    loadFamilleWeekly();
    return () => {
      cancelled = true;
    };
  }, [selectedFamille, refreshKey]);

  // --- CDC en retard (date de livraison passée) -----------------------------
  const [retardsRaw, setRetardsRaw] = useState<
    Array<{
      reference_article: string;
      quantite: number;
      coefficient: number;
      statutSubstitution: string;
      baseOrigine: number;
      transfereeEntrante: number;
    }>
  >([]);
  const [retardError, setRetardError] = useState<string | null>(null);

  useEffect(() => {
    if (!selectedFamille) {
      setRetardsRaw([]);
      return;
    }
    let cancelled = false;
    async function loadRetards() {
      const { data, error: err } = await supabase
        .from("v_stock_projection_hebdo_latest")
        .select("reference_article, besoins_clients_retard, coefficient_prevision_applique, statut_substitution, prevision_base_n1_origine, prevision_transferee_entrante")
        .eq("famille", selectedFamille as string);
      if (cancelled) return;
      if (err) {
        console.warn("[CDC en retard] lecture impossible :", err.message);
        setRetardError(err.message);
        setRetardsRaw([]);
        return;
      }
      setRetardError(null);
      setRetardsRaw(
        (data || []).map((r) => ({
          reference_article: r.reference_article as string,
          quantite: Number(r.besoins_clients_retard || 0),
          coefficient: Number(r.coefficient_prevision_applique || 0),
          statutSubstitution: String(r.statut_substitution || "ACTIVE"),
          baseOrigine: Number(r.prevision_base_n1_origine || 0),
          transfereeEntrante: Number(r.prevision_transferee_entrante || 0),
        })),
      );
    }
    loadRetards();
    return () => {
      cancelled = true;
    };
  }, [selectedFamille, refreshKey]);

  const retardByRef = useMemo(() => {
    const map = new Map<string, number>();
    retardsRaw.forEach((r) => map.set(r.reference_article, (map.get(r.reference_article) || 0) + r.quantite));
    return map;
  }, [retardsRaw]);

  const substitutionByRef = useMemo(() => {
    const map = new Map<string, { statut: string; entrante: number; origineBase: number }>();
    retardsRaw.forEach((r) => {
      if (!r.statutSubstitution || r.statutSubstitution === "ACTIVE") return;
      map.set(r.reference_article, {
        statut: r.statutSubstitution,
        entrante: r.transfereeEntrante,
        origineBase: r.baseOrigine,
      });
    });
    return map;
  }, [retardsRaw]);

  const articleAggregates = useMemo(() => {
    const map = new Map<string, { entrees: number; previsionComplementaire: number; stockTerme: number; derniereSemaine: string }>();
    familleWeeklyRaw.forEach((r) => {
      const entry = map.get(r.reference_article) || { entrees: 0, previsionComplementaire: 0, stockTerme: 0, derniereSemaine: "" };
      entry.entrees += r.commandes_fournisseurs_attendues;
      entry.previsionComplementaire += r.prevision_ventes;
      if (r.periode_debut >= entry.derniereSemaine) {
        entry.derniereSemaine = r.periode_debut;
        entry.stockTerme = r.stock_projete;
      }
      map.set(r.reference_article, entry);
    });
    return map;
  }, [familleWeeklyRaw]);

  const familleWeekly = useMemo(() => {
    const filtered = searchMatches ? familleWeeklyRaw.filter((r) => searchMatches.has(r.reference_article)) : familleWeeklyRaw;
    const byWeek = new Map<string, { stock_projete: number; sorties_fermes: number; sorties_prevision: number; sorties_n1: number; entrees: number; worst: number }>();
    filtered.forEach((r) => {
      const entry = byWeek.get(r.periode_debut) || { stock_projete: 0, sorties_fermes: 0, sorties_prevision: 0, sorties_n1: 0, entrees: 0, worst: 0 };
      entry.stock_projete += r.stock_projete;
      entry.sorties_fermes += r.besoins_clients_fermes;
      entry.sorties_prevision += r.prevision_ventes;
      entry.sorties_n1 += r.prevision_base_n1;
      entry.entrees += r.commandes_fournisseurs_attendues;
      entry.worst = Math.max(entry.worst, alertWeight(r.niveau_alerte));
      byWeek.set(r.periode_debut, entry);
    });

    const refsAffichees = new Set(filtered.map((r) => r.reference_article));
    let retardTotal = 0;
    retardByRef.forEach((qte, ref) => {
      if (refsAffichees.has(ref)) retardTotal += qte;
    });

    return Array.from(byWeek.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([periode_debut, v], index) => ({
        periode_debut,
        stock_projete: v.stock_projete,
        sorties_fermes: v.sorties_fermes,
        sorties_prevision: v.sorties_prevision,
        sorties_retard: index === 0 ? retardTotal : 0,
        sorties_n: v.sorties_fermes + v.sorties_prevision,
        sorties_n1: v.sorties_n1,
        entrees: v.entrees,
        niveau_alerte_max: v.worst >= 3 ? "ROUGE" : v.worst >= 2 ? "ORANGE" : v.worst >= 1 ? "JAUNE" : "VERT",
      }));
  }, [familleWeeklyRaw, searchMatches, retardByRef]);

  const familleWeeklyHorizon = useMemo(
    () => familleWeekly.slice(0, familleHorizonWeeks),
    [familleWeekly, familleHorizonWeeks],
  );

  const sortiesHorizonKpi = useMemo(() => {
    const n = familleWeeklyHorizon.reduce((s, r) => s + r.sorties_n + (includeRetard ? r.sorties_retard : 0), 0);
    const n1 = familleWeeklyHorizon.reduce((s, r) => s + r.sorties_n1, 0);
    const entrees = familleWeeklyHorizon.reduce((s, r) => s + r.entrees, 0);
    return { n, n1, evolPct: n1 > 0 ? ((n - n1) / n1) * 100 : null, approFerme: entrees, manque: Math.max(0, n - entrees) };
  }, [familleWeeklyHorizon, includeRetard]);

  const stockEvolutionKpi = useMemo(() => {
    if (familleWeeklyHorizon.length < 2) return null;
    const first = familleWeeklyHorizon[0].stock_projete;
    const last = familleWeeklyHorizon[familleWeeklyHorizon.length - 1].stock_projete;
    return { first, last, deltaPct: first !== 0 ? ((last - first) / Math.abs(first)) * 100 : null };
  }, [familleWeeklyHorizon]);

  // Stock de sécurité converti en QUANTITÉ (V2.6) : jours_stock_securite ×
  // rythme de sortie moyen journalier sur l'horizon affiché (sorties + CDC
  // retard incluses si la case est cochée, pour rester cohérent avec ce que
  // le graphe affiche réellement). undefined si le réglage est à 0 (pas de
  // ligne tracée) ou s'il n'y a pas assez de semaines pour estimer un rythme.
  const safetyStockQty = useMemo(() => {
    if (!familleFiabilite.joursStockSecurite || familleWeeklyHorizon.length === 0) return undefined;
    const dailyRate = sortiesHorizonKpi.n / (familleWeeklyHorizon.length * 7);
    if (!Number.isFinite(dailyRate) || dailyRate <= 0) return undefined;
    return familleFiabilite.joursStockSecurite * dailyRate;
  }, [familleFiabilite.joursStockSecurite, familleWeeklyHorizon.length, sortiesHorizonKpi.n]);

  const [monthlyReelRaw, setMonthlyReelRaw] = useState<Array<{ annee: number; mois: number; reference_article: string; quantite: number }>>([]);

  useEffect(() => {
    if (!selectedFamille) {
      setMonthlyReelRaw([]);
      return;
    }
    let cancelled = false;
    async function loadMensuelReel() {
      try {
        const session = await supabase.auth.getSession();
        const token = session.data.session?.access_token;
        const params = new URLSearchParams({ famille: selectedFamille as string, annee: String(new Date().getFullYear()) });
        const res = await fetch(`/api/stocks-disponibilites/famille-mensuel-reel?${params}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
        const payload = (await res.json()) as { success: boolean; rows?: Array<{ annee: number; mois: number; reference_article: string; quantite: number }> };
        if (res.ok && payload.success && !cancelled) setMonthlyReelRaw(payload.rows || []);
      } catch {
        if (!cancelled) setMonthlyReelRaw([]);
      }
    }
    loadMensuelReel();
    return () => {
      cancelled = true;
    };
  }, [selectedFamille, refreshKey]);

  const todayIso = new Date().toISOString().slice(0, 10);
  const currentYear = new Date().getFullYear();

  const moisAffiches = useMemo(() => {
    const horizonFin = new Date(todayIso + "T00:00:00");
    horizonFin.setDate(horizonFin.getDate() + familleHorizonWeeks * 7);
    const moisFinIndex = (horizonFin.getFullYear() - currentYear) * 12 + horizonFin.getMonth();
    const nbMois = Math.max(1, Math.min(24, moisFinIndex + 1));
    return Array.from({ length: nbMois }, (_, i) => {
      const annee = currentYear + Math.floor(i / 12);
      const mois = (i % 12) + 1;
      return { annee, mois, key: `${annee}-${String(mois).padStart(2, "0")}` };
    });
  }, [todayIso, currentYear, familleHorizonWeeks]);

  const monthlyChartData = useMemo(() => {
    const filteredReel = searchMatches ? monthlyReelRaw.filter((r) => searchMatches.has(r.reference_article)) : monthlyReelRaw;
    const reelParAnneeMois = new Map<string, number>();
    filteredReel.forEach((r) => {
      const key = `${r.annee}-${String(r.mois).padStart(2, "0")}`;
      reelParAnneeMois.set(key, (reelParAnneeMois.get(key) || 0) + r.quantite);
    });

    const forecastByMonth = new Map<string, number>();
    // V2.6 : on isole aussi la part "prévision complémentaire" (incertaine)
    // du total mensuel, pour pouvoir tracer la bande Min/Max autour d'elle
    // uniquement (les CDC fermes/retard, elles, sont connues avec certitude).
    const forecastPrevisionByMonth = new Map<string, number>();
    familleWeeklyHorizon.forEach((r) => {
      const moisKey = r.periode_debut.slice(0, 7);
      forecastByMonth.set(moisKey, (forecastByMonth.get(moisKey) || 0) + r.sorties_n);
      forecastPrevisionByMonth.set(moisKey, (forecastPrevisionByMonth.get(moisKey) || 0) + r.sorties_prevision);
    });

    const currentMonthKey = todayIso.slice(0, 7);
    return moisAffiches.map(({ annee, mois, key }) => {
      const n1Key = `${annee - 1}-${String(mois).padStart(2, "0")}`;
      const isFuture = key > currentMonthKey;
      const n = isFuture ? forecastByMonth.get(key) ?? 0 : reelParAnneeMois.get(key) ?? 0;
      return {
        annee,
        mois,
        key,
        n,
        n1: reelParAnneeMois.get(n1Key) ?? 0,
        isFuture,
        previsionPortion: isFuture ? forecastPrevisionByMonth.get(key) ?? 0 : 0,
      };
    });
  }, [monthlyReelRaw, familleWeeklyHorizon, searchMatches, todayIso, moisAffiches]);

  const ytdEvolution = useMemo(() => {
    const currentMonthKey = todayIso.slice(0, 7);
    const past = monthlyChartData.filter((m) => m.key <= currentMonthKey);
    const n = past.reduce((s, m) => s + m.n, 0);
    const n1 = past.reduce((s, m) => s + m.n1, 0);
    return n1 > 0 ? ((n - n1) / n1) * 100 : null;
  }, [monthlyChartData, todayIso]);

  const forecastEvolution = useMemo(() => {
    const currentMonthKey = todayIso.slice(0, 7);
    const future = monthlyChartData.filter((m) => m.key > currentMonthKey);
    const n = future.reduce((s, m) => s + m.n, 0);
    const n1 = future.reduce((s, m) => s + m.n1, 0);
    return n1 > 0 ? ((n - n1) / n1) * 100 : null;
  }, [monthlyChartData, todayIso]);

  const [hypoStrip, setHypoStrip] = useState<Array<{ mois: string; coefficient: number }>>([]);
  // Références dont la valeur d'un mois diffère de la valeur famille — pour
  // afficher une étoile sur la pastille du mois concerné (une famille
  // "homogène" un mois donné n'a aucune entrée ici pour ce mois).
  const [hypoHeterogene, setHypoHeterogene] = useState<Map<string, Array<{ reference_article: string; pct: number }>>>(new Map());
  useEffect(() => {
    if (!selectedFamille) {
      setHypoStrip([]);
      setHypoHeterogene(new Map());
      return;
    }
    let cancelled = false;
    async function loadStrip() {
      const horizonFin = new Date(todayIso + "T00:00:00");
      horizonFin.setDate(horizonFin.getDate() + familleHorizonWeeks * 7);
      const nbMoisAVenir = Math.max(1, Math.min(24, (horizonFin.getFullYear() - currentYear) * 12 + horizonFin.getMonth() - (Number(todayIso.slice(5, 7)) - 1) + 1));
      const [{ data, error: err }, { data: dataArticles, error: errArticles }] = await Promise.all([
        supabase.rpc("get_stock_hypotheses_matrice", { p_nb_mois: nbMoisAVenir, p_famille: selectedFamille }),
        supabase.rpc("get_stock_hypotheses_matrice_articles", { p_famille: selectedFamille, p_nb_mois: nbMoisAVenir }),
      ]);
      if (cancelled) return;
      if (!err) {
        setHypoStrip(((data || []) as Array<{ mois: string; coefficient: number }>).map((r) => ({ mois: r.mois, coefficient: Number(r.coefficient) })));
      }
      if (!errArticles) {
        const heterogene = new Map<string, Array<{ reference_article: string; pct: number }>>();
        ((dataArticles || []) as Array<{ reference_article: string; mois: string; coefficient: number; is_override: boolean; coefficient_famille: number }>).forEach((r) => {
          const pct = Math.round(Number(r.coefficient) * 100);
          const pctFamille = Math.round(Number(r.coefficient_famille) * 100);
          if (pct === pctFamille) return; // suit la famille, rien à signaler
          const list = heterogene.get(r.mois) || [];
          list.push({ reference_article: r.reference_article, pct });
          heterogene.set(r.mois, list);
        });
        setHypoHeterogene(heterogene);
      }
    }
    loadStrip();
    return () => {
      cancelled = true;
    };
  }, [selectedFamille, familleHorizonWeeks, refreshKey, todayIso, currentYear]);

  type RebuildContinuation = Record<string, unknown> | null;
  type RebuildPayload = { success: boolean; message?: string; done: boolean; continuation: RebuildContinuation; progress: { percent: number; message: string } };

  /**
   * Recalcul complet : reconstruit toute la projection (mouvements de stock,
   * BL, commandes fournisseurs...) sur l'horizon nécessaire. Seul et unique
   * bouton de recalcul global depuis la V2.4 — plus de champ horizon manuel :
   * l'horizon utilisé est max(52 sem., horizon le plus grand mémorisé par
   * famille), sauf override explicite (utilisé par handleRecalculerScope
   * quand l'horizon d'une famille dépasse ce que le dernier run couvre).
   * Recalcul par tranches ("/rebuild" + continuation) : jamais de timeout,
   * même sur un run long.
   */
  async function handleRecalculerGlobal(horizonOverride?: number) {
    setRebuildProgress({ percent: 0, message: "Démarrage…" });
    const warnBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warnBeforeUnload);
    try {
      const session = await supabase.auth.getSession();
      const token = session.data.session?.access_token;
      const { data: maxFamilleHorizon } = await supabase.rpc("get_stock_max_famille_horizon");
      const nbSemaines = Math.max(horizonOverride || 52, Number(maxFamilleHorizon) || 26);
      let continuation: RebuildContinuation = { nb_semaines: nbSemaines, scenario_prevision_pct: 1, date_debut: todayIso };
      let done = false;
      while (!done) {
        const res: Response = await fetch("/api/stocks-disponibilites/rebuild", {
          method: "POST",
          headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
          body: JSON.stringify(continuation),
        });
        const payload = (await res.json()) as RebuildPayload;
        if (!res.ok || !payload.success) throw new Error(payload?.message || "Échec du recalcul");
        setRebuildProgress({ percent: payload.progress.percent, message: payload.progress.message });
        done = payload.done;
        continuation = payload.continuation;
      }
      setRebuildProgress({ percent: 100, message: "Terminé — actualisation…" });
      await loadMainData();
      setRefreshKey((k) => k + 1);
      setTimeout(() => setRebuildProgress(null), 2000);
    } catch (e) {
      setRebuildProgress(null);
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      window.removeEventListener("beforeunload", warnBeforeUnload);
    }
  }

  /**
   * Recalcule un périmètre (famille macro, depuis la V2.4 — le scope
   * "famille" seul reste supporté ici pour compatibilité interne, mais
   * n'est plus jamais choisi depuis l'écran) à partir des hypothèses
   * mensuelles enregistrées, sans écraser aucune hypothèse spécifique à un
   * article.
   */
  async function handleRecalculerScope() {
    if (!runId) {
      setError("Aucun run actif — lancez d'abord un recalcul complet.");
      return;
    }
    const cle = recalcScope === "famille" ? selectedFamille : selectedMacro;
    if (!cle) return;

    setRebuildProgress({ percent: 0, message: `Recalcul de ${cle} depuis les hypothèses mensuelles…` });
    const warnBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warnBeforeUnload);
    try {
      if (recalcScope === "famille") {
        const { data: dernierRun } = await supabase.from("stock_projection_runs").select("nb_semaines").eq("id", runId).maybeSingle();
        const horizonDernierRun = Number(dernierRun?.nb_semaines) || 0;
        if (familleHorizonWeeks > horizonDernierRun) {
          setRebuildProgress({ percent: 0, message: `L'horizon de ${cle} (${familleHorizonWeeks} sem.) dépasse le dernier run (${horizonDernierRun} sem.) — recalcul complet…` });
          await handleRecalculerGlobal(familleHorizonWeeks);
          return;
        }
      }

      const { data, error: rpcError } = await supabase.rpc("recalc_stock_projection_scope_hypotheses", {
        p_run_id: runId,
        p_scope: recalcScope,
        p_cle: cle,
        p_depot: "GLOBAL",
      });
      if (rpcError) throw new Error(rpcError.message);
      const result = data as { success?: boolean; message?: string } | null;
      if (!result?.success) throw new Error(result?.message || "Échec du recalcul");
      setRebuildProgress({ percent: 100, message: result.message || "Terminé" });
      await loadMainData();
      setRefreshKey((k) => k + 1);
      setTimeout(() => setRebuildProgress(null), 2000);
    } catch (e) {
      setRebuildProgress(null);
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      window.removeEventListener("beforeunload", warnBeforeUnload);
    }
  }

  const horizonLabel = `${familleWeeklyHorizon.length || familleHorizonWeeks} sem.`;

  const canRecalcScope = recalcScope !== "all" && ((recalcScope === "famille" && selectedFamille) || (recalcScope === "famille_macro" && selectedMacro));

  return (
    <div className={`${display.variable} ${body.variable} ${mono.variable} min-h-screen w-full`} style={{ background: "#0B1220", fontFamily: "var(--font-body)" }}>
      <div className="sticky z-10 border-b border-white/10 bg-[#0B1220]/97 backdrop-blur" style={{ top: headerOffset }}>
        <div className="w-full px-6 py-4 md:px-10">
          <div className="mb-4 flex flex-wrap items-end justify-between gap-4">
            <div>
              <div className="mb-1 text-[11px] font-medium uppercase tracking-[0.2em] text-[#A6A181]">CEGECLIM — Stocks &amp; disponibilités</div>
              <h1 className="font-[var(--font-display)] text-2xl font-bold text-white md:text-3xl">Projections stock</h1>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              {/* Paramétrage hypothèses mensuelles : seul point d'entrée pour
                  éditer les % d'évolution ET l'horizon d'affichage de chaque
                  famille. Le recalcul de périmètre famille est déclenché
                  automatiquement à l'enregistrement (cf.
                  MonthlyHypothesesMatrix.handleSave) — plus besoin d'un
                  bouton "Recalculer cette famille" séparé ici. */}
              <button
                onClick={() => { setHypoFamilleScope(null); setHypoOpen(true); }}
                className="rounded-lg border border-[#A6A181]/50 bg-[#A6A181]/10 px-4 py-2 text-sm font-semibold text-[#A6A181] transition hover:bg-[#A6A181]/20"
                title="Éditer, famille par famille et mois par mois, l'hypothèse d'évolution des ventes vs N-1 — ainsi que l'horizon d'affichage de chaque famille"
              >
                ⚙️ Paramétrage hypothèses mensuelles
              </button>

              {/* V2.6 : stock de sécurité (jours) + % erreur, par famille.
                  Volontairement séparé du bouton ci-dessus : ces réglages ne
                  déclenchent aucun recalcul de projection (ils ne pilotent
                  que l'affichage), contrairement aux hypothèses mensuelles. */}
              <button
                onClick={() => { setFiabiliteFilter(undefined); setFiabiliteOpen(true); }}
                className="rounded-lg border border-[#A6A181]/50 bg-[#A6A181]/10 px-4 py-2 text-sm font-semibold text-[#A6A181] transition hover:bg-[#A6A181]/20"
                title="Définir, famille par famille, un stock de sécurité en jours de consommation et un % d'erreur de prévision (courbes Min/Max)"
              >
                🛡️ Stock sécu &amp; fiabilité
              </button>

              {/* Export Excel : visible à tous les niveaux depuis la V2.4.
                  La portée suit automatiquement le contexte actuel
                  (famille sélectionnée > famille macro > toute la base). */}
              <div className="flex items-center gap-2">
                <select
                  value={exportGranularite}
                  onChange={(e) => setExportGranularite(e.target.value as "mensuel"|"hebdo")}
                  className="rounded-lg border border-white/15 bg-white/5 px-2 py-2 text-sm text-white outline-none focus:border-[#A6A181]"
                >
                  <option value="mensuel" className="bg-[#101A2E]">Mensuel</option>
                  <option value="hebdo" className="bg-[#101A2E]">Hebdomadaire</option>
                </select>
                {/* Cumule dans l'export les ventes N/N-1 d'une référence
                    remplacée sur sa remplaçante (cascade récursive, même
                    logique que le KPI "BL depuis le 1er janvier" à l'écran).
                    Décochée = comportement historique, chaque référence
                    garde ses propres ventes sans regroupement. */}
                <label
                  className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-2.5 py-2 text-xs text-white/70"
                  title="Cumuler dans l'export les ventes N et N-1 des références remplacées sur leur remplaçante"
                >
                  <input
                    type="checkbox"
                    checked={exportCascadeSubstitutions}
                    onChange={(e) => setExportCascadeSubstitutions(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-white/20 bg-transparent accent-[#A6A181]"
                  />
                  Cumuler remplacées
                </label>
                <button
                  onClick={() => void handleExport()}
                  disabled={exportEnCours || !runId}
                  className="flex items-center gap-1.5 rounded-lg px-4 py-2 text-sm font-semibold text-[#141A26] transition disabled:opacity-40"
                  style={{ background: "#A6A181" }}
                  title={
                    !runId ? "Lancez d'abord un recalcul de projection" :
                    selectedFamille ? `Export Excel — famille ${selectedFamille}` :
                    selectedMacro ? `Export Excel — famille macro ${selectedMacro}` :
                    "Export Excel — toutes les références (projection complète)"
                  }
                >
                  {exportEnCours ? "⏳ Export…" : "⬇ Excel"}
                </button>
              </div>

              <div className="flex items-center gap-2">
                <label className="text-xs uppercase tracking-wide text-white/40">Périmètre</label>
                <select
                  value={recalcScope === "famille" ? "famille_macro" : recalcScope}
                  onChange={(e) => setRecalcScope(e.target.value as typeof recalcScope)}
                  className="rounded-lg border border-white/15 bg-white/5 px-2 py-1.5 text-sm text-white outline-none focus:border-[#A6A181]"
                >
                  <option value="all" className="bg-[#101A2E]">Tous les articles</option>
                  <option value="famille_macro" className="bg-[#101A2E]" disabled={!selectedMacro}>Famille macro {selectedMacro ? `(${selectedMacro})` : ""}</option>
                </select>
              </div>

              {/* Bouton unique de recalcul : "Recalculer tout" (reconstruction
                  complète, calcule son horizon tout seul) ou "Recalculer
                  cette famille macro" (ré-application des hypothèses,
                  périmètre réduit) selon le périmètre choisi ci-dessus. */}
              <button
                onClick={recalcScope === "all" ? () => void handleRecalculerGlobal() : handleRecalculerScope}
                disabled={(!!rebuildProgress && rebuildProgress.percent < 100) || (recalcScope !== "all" && !canRecalcScope)}
                className="rounded-lg px-4 py-2 text-sm font-semibold text-[#141A26] transition hover:brightness-110 disabled:opacity-50"
                style={{ background: "#3F9142" }}
                title={
                  recalcScope === "all"
                    ? "Recalcul complet : reconstruit toute la projection (stock, BL, commandes fournisseurs...) sur l'horizon nécessaire. Recalcul par tranches, jamais de timeout."
                    : "Ré-applique les hypothèses mensuelles enregistrées à toute la famille macro, sans reconstruire les mouvements de stock"
                }
              >
                {recalcScope === "all" ? "↺ Recalculer tout" : `↺ Recalculer ${selectedMacro || "cette famille macro"}`}
              </button>
            </div>
          </div>

          {rebuildProgress && (
            <div className="mb-3 rounded-lg border border-white/10 bg-white/5 px-4 py-2">
              <div className="mb-1 flex justify-between text-xs text-white/60">
                <span>{rebuildProgress.message}</span>
                <span>{rebuildProgress.percent}%</span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-white/10">
                <div className="h-1.5 rounded-full bg-[#4B92AC] transition-all" style={{ width: `${rebuildProgress.percent}%` }} />
              </div>
              {rebuildProgress.percent < 100 && (
                <p className="mt-1.5 text-[11px] text-[#D69A4A]">
                  Le calcul complet peut prendre plusieurs minutes — gardez cet onglet ouvert et actif jusqu&rsquo;à la fin, sinon il restera bloqué à mi-parcours.
                </p>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Breadcrumb label="Toutes les familles" active={level === "macro"} onClick={() => setLevel("macro")} />
            {selectedMacro && (
              <>
                <span className="text-white/20">/</span>
                <Breadcrumb label={selectedMacro} active={level === "famille"} onClick={() => setLevel("famille")} />
              </>
            )}
            {selectedFamille && (
              <>
                <span className="text-white/20">/</span>
                <Breadcrumb label={selectedFamille} active={level === "article"} onClick={() => setLevel("article")} />
              </>
            )}
          </div>
        </div>
      </div>

      <div className="w-full px-6 py-8 md:px-10">
        {error && <div className="mb-6 rounded-lg border border-[#C1683C]/40 bg-[#C1683C]/10 px-4 py-3 text-sm text-[#e0a685]">{error}</div>}

        {loading ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {Array.from({ length: 8 }).map((_, i) => (
              <div key={i} className="h-32 animate-pulse rounded-xl border border-white/10 bg-white/[0.03]" />
            ))}
          </div>
        ) : level === "macro" ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {macroCards.map((c) => (
              <FamilyCard key={c.key} title={c.key} nbArticles={c.nbArticles} nbRupture={c.nbRupture} caRisque={c.caRisque} worstAlert={c.worstAlert} onClick={() => { setSelectedMacro(c.key); setLevel("famille"); }} />
            ))}
          </div>
        ) : level === "famille" ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {familleCards.map((c) => (
              <FamilyCard key={c.key} title={c.key} nbArticles={c.nbArticles} nbRupture={c.nbRupture} caRisque={c.caRisque} worstAlert={c.worstAlert} onClick={() => { setSelectedFamille(c.key); setLevel("article"); }} />
            ))}
          </div>
        ) : (
          <div>
            <div className="mb-6 flex flex-wrap items-center gap-3">
              <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Rechercher référence ou désignation… (filtre les KPI et les graphiques)" className="min-w-[280px] flex-1 rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-sm text-white outline-none focus:border-[#A6A181]" />
              <label className="flex cursor-pointer items-center gap-2 text-sm text-white/60">
                <input type="checkbox" checked={onlyRupture} onChange={(e) => setOnlyRupture(e.target.checked)} className="h-4 w-4 rounded border-white/20 bg-transparent accent-[#A6A181]" />
                Avec rupture uniquement
              </label>
              <label className="flex cursor-pointer items-center gap-2 text-sm text-white/60">
                <input type="checkbox" checked={masquerRemplacees} onChange={(e) => setMasquerRemplacees(e.target.checked)} className="h-4 w-4 rounded border-white/20 bg-transparent accent-[#A6A181]" />
                Masquer les remplacées
              </label>
              <span className="text-xs text-white/40">
                {search.trim() ? `${familleArticles.length} / ${familleArticlesAll.length} référence(s) filtrée(s)` : `${familleArticlesAll.length} référence(s)`}
              </span>
              {/* Repère de périmètre : le nombre de références PROJETÉES
                  (celles ci-dessus, avec stock/commandes/besoins/vente N-1
                  dans la fenêtre de l'horizon) est souvent inférieur au
                  nombre RÉEL de références de la famille — celles-ci
                  n'apparaissent nulle part sur cet écran ni dans les 3 KPI
                  liés à la projection, seulement dans "BL depuis le 1er
                  janvier" (réconcilié) et dans l'export Excel. Rendu visible
                  plutôt que silencieux. */}
              {familleNbReferencesReel !== null && familleNbReferencesReel > familleArticlesAll.length && (
                <span
                  className="rounded-full border border-[#D69A4A]/40 bg-[#D69A4A]/10 px-2 py-0.5 text-[11px] text-[#D69A4A]"
                  title={`${familleArticlesAll.length} référence(s) apparaissent dans le dernier run de projection (stock, commande ou besoin en cours, ou vente N-1 dans la fenêtre de l'horizon). ${familleNbReferencesReel} référence(s) au total ont un historique de vente réel sur cette famille — ce total plus large est celui utilisé par le KPI "BL depuis le 1er janvier" et par l'export Excel.`}
                >
                  {familleArticlesAll.length}/{familleNbReferencesReel} réf. projetées
                </span>
              )}

              {/* V2.4 : un seul bouton (au lieu de "Ajuster les hypothèses de
                  cette famille" + badge "Horizon famille" séparé — vérifié :
                  les deux ouvraient exactement la même fenêtre). L'horizon
                  actuel est replié dans le libellé. */}
              {selectedFamille && (
                <button
                  onClick={() => { setHypoFamilleScope(selectedFamille); setHypoOpen(true); }}
                  className="rounded-lg border border-[#A6A181]/50 bg-[#A6A181]/10 px-3 py-1.5 text-xs font-semibold text-[#A6A181] transition hover:bg-[#A6A181]/20"
                  title="Revoir et ajuster les hypothèses mensuelles de cette famille, ainsi que son horizon d'affichage"
                >
                  ⚙️ Paramétrage hypothèses de cette famille · {familleHorizonWeeks} sem.
                </button>
              )}

              {/* V2.6 : raccourci vers le panneau stock sécu & fiabilité,
                  pré-filtré sur la famille en cours. */}
              {selectedFamille && (
                <button
                  onClick={() => { setFiabiliteFilter(selectedFamille); setFiabiliteOpen(true); }}
                  className="rounded-lg border border-[#A6A181]/50 bg-[#A6A181]/10 px-3 py-1.5 text-xs font-semibold text-[#A6A181] transition hover:bg-[#A6A181]/20"
                  title="Stock de sécurité (jours) et % d'erreur de prévision de cette famille"
                >
                  🛡️ Stock sécu &amp; fiabilité · {familleFiabilite.joursStockSecurite}j / {familleFiabilite.pctErreur}%
                </button>
              )}
            </div>

            <FamilleKpiPanel
              nbArticles={familleArticles.length}
              parHorizon={ruptureHorizonCounts.parHorizon}
              prochaineRupture={ruptureHorizonCounts.prochaineRupture}
              prochaineLevee={ruptureHorizonCounts.prochaineLevee}
              blYtd={blYtdKpi}
              sortiesHorizon={sortiesHorizonKpi}
              stockEvolution={stockEvolutionKpi}
              horizonWeeks={familleWeeklyHorizon.length}
              retardTotal={familleWeeklyHorizon[0]?.sorties_retard ?? 0}
              includeRetard={includeRetard}
              onToggleRetard={setIncludeRetard}
            />

            {hypoStrip.length > 0 && (
              <div className="mb-4 flex flex-wrap items-center gap-2 rounded-xl border border-[#A6A181]/25 bg-[#A6A181]/[0.06] px-4 py-3">
                <span className="mr-1 text-[11px] font-medium uppercase tracking-wide text-white/40">Hypothèses {selectedFamille} :</span>
                {hypoStrip.map((h) => {
                  const pct = Math.round(h.coefficient * 100);
                  const d = new Date(h.mois + "T00:00:00");
                  // Références dont la valeur, ce mois-ci, diffère de la
                  // famille — s'il y en a, une étoile apparaît sur la
                  // pastille avec le détail en info-bulle.
                  const refsDifferentes = hypoHeterogene.get(h.mois) || [];
                  const aUneValeurDifferente = refsDifferentes.length > 0;
                  const tooltip = aUneValeurDifferente
                    ? `Famille : ${pct}%. Références avec une valeur propre : ${refsDifferentes.map((r) => `${r.reference_article} (${r.pct}%)`).join(", ")}. Cliquer pour ajuster.`
                    : "Cliquer pour ajuster les hypothèses mensuelles de cette famille";
                  return (
                    <button
                      key={h.mois}
                      onClick={() => { setHypoFamilleScope(selectedFamille); setHypoOpen(true); }}
                      title={tooltip}
                      className={`relative rounded-md px-2 py-1 text-[11px] font-[var(--font-mono)] font-medium transition hover:brightness-110 ${
                        pct === 100 ? "bg-white/10 text-white/50" : "bg-[#A6A181]/25 text-[#A6A181]"
                      }`}
                    >
                      {aUneValeurDifferente && (
                        <span
                          className="absolute -right-1 -top-1.5 text-[10px] leading-none text-[#D69A4A]"
                          aria-hidden="true"
                        >
                          ★
                        </span>
                      )}
                      {d.toLocaleDateString("fr-FR", { month: "short", year: "2-digit" })} · {pct}%
                    </button>
                  );
                })}
                {Array.from(hypoHeterogene.values()).some((l) => l.length > 0) && (
                  <span className="ml-2 text-[10px] text-white/35">
                    <span className="text-[#D69A4A]">★</span> = au moins une référence a une valeur propre ce mois-là (voir "Paramétrage hypothèses de cette famille")
                  </span>
                )}
              </div>
            )}

            <div className="mb-6 grid grid-cols-1 gap-4 xl:grid-cols-2">
              <div className="rounded-xl border border-white/10 bg-[#F5F3EC] p-4">
                <h3 className="mb-3 font-[var(--font-display)] text-base font-semibold text-[#141A26]">Sorties mensuelles — depuis le 1er janvier</h3>
                {familleWeeklyLoading ? (
                  <div className="h-64 animate-pulse rounded-lg bg-black/[0.04]" />
                ) : (
                  <MonthlySortiesChart rows={monthlyChartData} todayIso={todayIso} ytdEvolution={ytdEvolution} forecastEvolution={forecastEvolution} pctErreur={familleFiabilite.pctErreur} />
                )}
              </div>

              <div className="rounded-xl border border-white/10 bg-[#F5F3EC] p-4">
                <h3 className="mb-3 font-[var(--font-display)] text-base font-semibold text-[#141A26]">Stock projeté hebdomadaire</h3>
                {retardError && (
                  <p className="mb-2 rounded border border-[#C1683C]/30 bg-[#C1683C]/10 px-2 py-1 text-[11px] text-[#8a3e21]">
                    CDC en retard indisponibles : {retardError}
                  </p>
                )}
                {familleWeeklyLoading ? (
                  <div className="h-64 animate-pulse rounded-lg bg-black/[0.04]" />
                ) : familleWeeklyHorizon.length === 0 ? (
                  <p className="py-8 text-center text-sm text-[#141A26]/40">Aucune donnée hebdomadaire.</p>
                ) : (
                  <WeeklyStockChart
                    rows={familleWeeklyHorizon}
                    includeRetard={includeRetard}
                    onIncludeRetardChange={setIncludeRetard}
                    pctErreur={familleFiabilite.pctErreur}
                    safetyStockQty={safetyStockQty}
                  />
                )}
              </div>
            </div>

            <div className="overflow-x-auto rounded-xl border border-white/10 bg-[#F5F3EC]">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-black/10 text-left text-xs uppercase tracking-wide text-[#141A26]/50">
                    <th className="w-14 px-1 py-3" />
                    <th className="whitespace-nowrap px-4 py-3">Référence</th>
                    <th className="whitespace-nowrap px-4 py-3">Désignation</th>
                    <th className="whitespace-nowrap px-4 py-3 text-right">Stock dispo</th>
                    <th className="whitespace-nowrap px-4 py-3 text-right">CDC en cmd</th>
                    <th className="whitespace-nowrap px-4 py-3 text-right" style={{ color: VIOLET }}>CDC en retard</th>
                    <th className="whitespace-nowrap px-4 py-3 text-right">Prév. complém.</th>
                    <th className="whitespace-nowrap px-4 py-3 text-right">À récept. {horizonLabel}</th>
                    <th className="whitespace-nowrap px-4 py-3 text-right">Stock à terme</th>
                    <th className="whitespace-nowrap px-4 py-3 text-right">Qté YTD (évol. N-1)</th>
                    <th className="whitespace-nowrap px-4 py-3 text-right">Manque max</th>
                    <th className="whitespace-nowrap px-4 py-3">Date rupture</th>
                    <th className="whitespace-nowrap px-4 py-3">Levée rupture</th>

                  </tr>
                </thead>
                <tbody className="divide-y divide-black/[0.06]">
                  {articleRows.map((a) => (
                    <tr
                      key={a.reference_article}
                      onClick={() => setSelectedArticle(a)}
                      className="cursor-pointer hover:bg-black/[0.03]"
                      style={
                        substitutionByRef.get(a.reference_article)?.statut === "REMPLACEE"
                          ? { opacity: 0.55 }
                          : undefined
                      }
                    >
                      <td className="w-14 px-1 py-2 text-center">
                        <div className="flex items-center justify-center gap-1">
                          <button
                            title="Gérer le remplacement de cette référence"
                            onClick={(e) => { e.stopPropagation(); setRemplacementPour({ reference: a.reference_article, designation: a.designation || "" }); }}
                            className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-black/15 text-[#141A26]/45 transition hover:border-[#A6A181] hover:text-[#141A26]"
                          >
                            <svg viewBox="0 0 14 14" width="11" height="11" fill="none" stroke="currentColor" strokeWidth="1.7">
                              <path d="M8.5 1.5C9.5.5 11.5.5 12.5 1.5S13.5 4.5 12.5 5.5L5 13H1V9Z"/>
                            </svg>
                          </button>
                          <button
                            title="Voir le stock par dépôt de cette référence"
                            onClick={(e) => { e.stopPropagation(); setStockDepotPour({ reference: a.reference_article, designation: a.designation || "" }); }}
                            className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-black/15 text-[#141A26]/45 transition hover:border-[#A6A181] hover:text-[#141A26]"
                          >
                            🏬
                          </button>
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 font-[var(--font-mono)] font-medium text-[#141A26]">
                        {a.reference_article}
                        <PastilleSubstitution statut={substitutionByRef.get(a.reference_article)?.statut || "ACTIVE"} />
                      </td>
                      <td className="max-w-[220px] truncate px-4 py-3 text-[#141A26]/80">{a.designation}</td>
                      <td className="whitespace-nowrap px-4 py-3 text-right font-[var(--font-mono)]">{formatNumber(a.stock_initial)}</td>
                      <td className="whitespace-nowrap px-4 py-3 text-right font-[var(--font-mono)]">{formatNumber(a.besoins_clients_fermes)}</td>
                      <td
                        className="whitespace-nowrap px-4 py-3 text-right font-[var(--font-mono)]"
                        style={{
                          color: (retardByRef.get(a.reference_article) || 0) > 0 ? VIOLET : "#141A2640",
                          fontWeight: (retardByRef.get(a.reference_article) || 0) > 0 && includeRetard ? 600 : 400,
                        }}
                      >
                        {formatNumber(retardByRef.get(a.reference_article) || 0)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right font-[var(--font-mono)] text-[#C1683C]">
                        {formatNumber(articleAggregates.get(a.reference_article)?.previsionComplementaire ?? 0)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right font-[var(--font-mono)] text-[#3F9142]">
                        {formatNumber(articleAggregates.get(a.reference_article)?.entrees ?? 0)}
                      </td>
                      <td
                        className={`whitespace-nowrap px-4 py-3 text-right font-[var(--font-mono)] font-medium ${
                          (articleAggregates.get(a.reference_article)?.stockTerme ?? 0) < 0 ? "text-[#C1683C]" : "text-[#141A26]"
                        }`}
                      >
                        {articleAggregates.has(a.reference_article)
                          ? formatNumber(articleAggregates.get(a.reference_article)?.stockTerme ?? 0)
                          : "—"}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right font-[var(--font-mono)]">
                        {formatNumber(a.sorties_ytd_n)}{" "}
                        {a.sorties_ytd_evol_pct !== null && a.sorties_ytd_evol_pct !== undefined && (
                          <span className={toNumber(a.sorties_ytd_evol_pct) >= 0 ? "text-[#C1683C]" : "text-[#4B92AC]"}>
                            ({toNumber(a.sorties_ytd_evol_pct) >= 0 ? "▲" : "▼"}{Math.abs(toNumber(a.sorties_ytd_evol_pct)).toFixed(0)}%)
                          </span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right font-[var(--font-mono)] text-[#C1683C]">{formatNumber(a.qte_manquante_max)}</td>
                      <td className="whitespace-nowrap px-4 py-3 text-xs text-[#141A26]/60">
                        <span className="mr-1.5 inline-block h-2 w-2 rounded-full" style={{ background: ALERT_COLOR[a.niveau_alerte] || "#8A93A6" }} />
                        {formatDate(a.date_rupture)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-xs text-[#141A26]/60">{formatDate(a.date_retour_dispo)}</td>

                    </tr>
                  ))}
                  {articleRows.length === 0 && (
                    <tr>
                      <td colSpan={13} className="px-4 py-8 text-center text-[#141A26]/40">Aucun article sur ce périmètre.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {remplacementPour && (
        <PanneauRemplacements
          referenceSource={remplacementPour.reference}
          designationSource={remplacementPour.designation}
          runId={runId}
          onClose={() => setRemplacementPour(null)}
          onApplied={() => {
            setRefreshKey((k) => k + 1);
          }}
        />
      )}

      {stockDepotPour && (
        <StockParDepotPanel
          reference={stockDepotPour.reference}
          designation={stockDepotPour.designation}
          onClose={() => setStockDepotPour(null)}
        />
      )}

      {hypoOpen && (
        <MonthlyHypothesesMatrix
          familleFilter={hypoFamilleScope}
          runId={runId}
          nbMois={24}
          onClose={() => setHypoOpen(false)}
          onSaved={() => {
            loadMainData();
            setRefreshKey((k) => k + 1);
          }}
        />
      )}

      {fiabiliteOpen && (
        <FiabiliteMatrix
          initialFilter={fiabiliteFilter}
          onClose={() => setFiabiliteOpen(false)}
          onSaved={() => {
            setRefreshKey((k) => k + 1);
          }}
        />
      )}

      {selectedArticle && (
        <ArticleDrawer
          article={selectedArticle}
          runId={runId}
          includeRetard={includeRetard}
          onIncludeRetardChange={setIncludeRetard}
          onClose={() => setSelectedArticle(null)}
          substitutionByRef={substitutionByRef}
          onOpenHypotheses={(famille) => { setHypoFamilleScope(famille); setHypoOpen(true); }}
          onOpenStockDepot={(reference, designation) => setStockDepotPour({ reference, designation })}
          pctErreurFamille={selectedArticle.famille === selectedFamille ? familleFiabilite.pctErreur : 0}
        />
      )}
    </div>
  );
}

function Breadcrumb({ label, active, onClick }: { label: string; active: boolean; onClick: () => void }) {
  return (
    <button onClick={onClick} className={`rounded-full px-3 py-1 transition ${active ? "bg-[#A6A181] text-[#141A26] font-medium" : "text-white/50 hover:text-white/80"}`}>
      {label}
    </button>
  );
}

function FamilyCard({ title, nbArticles, nbRupture, caRisque, worstAlert, onClick }: { title: string; nbArticles: number; nbRupture: number; caRisque: number; worstAlert: number; onClick: () => void }) {
  const color = worstAlert >= 3 ? "#C1683C" : worstAlert >= 2 ? "#D69A4A" : worstAlert >= 1 ? "#B8A63A" : "#4B92AC";
  return (
    <button onClick={onClick} className="rounded-xl border border-white/10 bg-white/[0.04] p-5 text-left transition hover:border-white/25 hover:bg-white/[0.06]">
      <div className="mb-3 flex items-center justify-between">
        <span className="font-[var(--font-display)] text-base font-semibold text-white">{title}</span>
        <span className="h-2.5 w-2.5 rounded-full" style={{ background: color }} />
      </div>
      <div className="mb-2 flex items-baseline gap-2">
        <span className="font-[var(--font-mono)] text-xl font-semibold text-white">{nbRupture}</span>
        <span className="text-xs text-white/40">en rupture / {nbArticles} articles</span>
      </div>
      <div className="text-sm text-white/50">CA à risque : {formatCurrencyK(caRisque)}</div>
    </button>
  );
}

function EvolBadge({ pct }: { pct: number | null }) {
  if (pct === null) return <span className="text-white/30">—</span>;
  const up = pct >= 0;
  return (
    <span className={up ? "text-[#C1683C]" : "text-[#4B92AC]"}>
      {up ? "▲" : "▼"} {Math.abs(pct).toFixed(1)}%
    </span>
  );
}

function FamilleKpiPanel({
  nbArticles, parHorizon, prochaineRupture, prochaineLevee, blYtd, sortiesHorizon, stockEvolution, horizonWeeks,
  retardTotal, includeRetard, onToggleRetard,
}: {
  nbArticles: number;
  parHorizon: Array<{ semaines: number; count: number }>;
  prochaineRupture?: string;
  prochaineLevee?: string;
  blYtd: { n: number; n1: number; evolPct: number | null };
  sortiesHorizon: { n: number; n1: number; evolPct: number | null; approFerme: number; manque: number };
  stockEvolution: { first: number; last: number; deltaPct: number | null } | null;
  horizonWeeks: number;
  retardTotal: number;
  includeRetard: boolean;
  onToggleRetard: (value: boolean) => void;
}) {
  return (
    <div className="mb-6 grid grid-cols-1 gap-4 lg:grid-cols-2 xl:grid-cols-4">
      <div className="rounded-xl border border-white/10 bg-white/[0.04] p-5">
        <div className="mb-3 text-[11px] font-medium uppercase tracking-wide text-white/40">
          Alerte : nb de référence tombant en rupture dans l&rsquo;horizon affiché — {nbArticles} article(s)
        </div>
        {prochaineRupture && <div className="mb-1 text-xs text-white/50">Prochaine : {formatDate(prochaineRupture)}</div>}
        {prochaineLevee && <div className="mb-3 text-xs text-[#4B92AC]">Prochaine levée : {formatDate(prochaineLevee)}</div>}
        <div className="grid grid-cols-4 gap-2">
          {parHorizon.map((h) => (
            <div key={h.semaines} className="rounded-lg bg-white/5 p-2.5 text-center">
              <div className="font-[var(--font-mono)] text-2xl font-semibold text-[#C1683C]">{h.count}</div>
              <div className="text-[10px] text-white/40">≤ {h.semaines} sem.</div>
            </div>
          ))}
        </div>
      </div>

      <div className="rounded-xl border border-white/10 bg-white/[0.04] p-5">
        <div className="mb-3 text-[11px] font-medium uppercase tracking-wide text-white/40">BL depuis le 1er janvier</div>
        <div className="font-[var(--font-mono)] text-[2.25rem] font-semibold leading-none text-white">{formatNumber(blYtd.n)}</div>
        <div className="mt-2 text-xs text-white/40">N-1 : {formatNumber(blYtd.n1)} · <EvolBadge pct={blYtd.evolPct} /></div>
      </div>

      <div className="rounded-xl border border-white/10 bg-white/[0.04] p-5">
        <div className="mb-3 text-[11px] font-medium uppercase tracking-wide text-white/40">Sorties + fermes — {horizonWeeks} sem.</div>
        <div className="font-[var(--font-mono)] text-[2.25rem] font-semibold leading-none text-white">{formatNumber(sortiesHorizon.n)}</div>
        <div className="mt-2 text-xs text-white/40">N-1 même période : {formatNumber(sortiesHorizon.n1)} · <EvolBadge pct={sortiesHorizon.evolPct} /></div>

        <div className="mt-4 rounded-lg border border-[#7A5EA8]/30 bg-[#7A5EA8]/[0.10] p-3">
          <div className="mb-1.5 flex items-center gap-1.5 text-[10px] font-medium uppercase tracking-wide text-white/45">
            <span className="inline-block h-2 w-2 rounded-sm" style={{ background: VIOLET }} />
            CDC en retard · livraison passée
          </div>
          <div className="flex items-end justify-between gap-3">
            <span className="font-[var(--font-mono)] text-[1.75rem] font-semibold leading-none" style={{ color: "#B79BE0" }}>
              {formatNumber(retardTotal)}
            </span>
            <button
              type="button"
              disabled={retardTotal === 0}
              onClick={() => onToggleRetard(!includeRetard)}
              className={`rounded-full px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide transition disabled:cursor-not-allowed disabled:opacity-50 ${
                includeRetard && retardTotal > 0
                  ? "bg-[#7A5EA8]/35 text-[#D8C9F2] hover:bg-[#7A5EA8]/50"
                  : "bg-white/10 text-white/50 hover:bg-white/20"
              }`}
              title="Bascule identique à la case sous le graphique de projection"
            >
              {retardTotal === 0 ? "Aucun retard" : includeRetard ? "Pris en compte" : "Non pris en compte"}
            </button>
          </div>
        </div>
      </div>

      <div className="rounded-xl border border-white/10 bg-white/[0.04] p-5">
        <div className="mb-3 text-[11px] font-medium uppercase tracking-wide text-white/40">Évolution du stock sur la période</div>
        {stockEvolution ? (
          <>
            <div className="font-[var(--font-mono)] text-[2.25rem] font-semibold leading-none text-white">{formatNumber(stockEvolution.last)}</div>
            <div className="mt-2 text-xs text-white/40">Départ : {formatNumber(stockEvolution.first)} · <EvolBadge pct={stockEvolution.deltaPct} /></div>
          </>
        ) : (
          <span className="text-white/30">—</span>
        )}
        <div className="mt-4 grid grid-cols-2 gap-3 border-t border-white/10 pt-3">
          <div>
            <div className="mb-1 text-[10px] uppercase tracking-wide text-white/40">Entrées à venir</div>
            <div className="font-[var(--font-mono)] text-[1.75rem] font-semibold leading-none text-[#3F9142]">{formatNumber(sortiesHorizon.approFerme)}</div>
            <div className="mt-1 text-[10px] text-white/30">Cmd fournisseurs</div>
          </div>
          <div className="text-right">
            <div className="mb-1 text-[10px] uppercase tracking-wide text-white/40">Manque estimé</div>
            <div className={`font-[var(--font-mono)] text-[1.75rem] font-semibold leading-none ${sortiesHorizon.manque > 0 ? "text-[#C1683C]" : "text-white/35"}`}>
              {formatNumber(sortiesHorizon.manque)}
            </div>
            <div className="mt-1 text-[10px] text-white/30">Sorties − entrées</div>
          </div>
        </div>
      </div>
    </div>
  );
}

const MONTH_LABELS = ["janv.", "fév.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];

function MonthlySortiesChart({
  rows, todayIso, ytdEvolution, forecastEvolution, pctErreur = 0,
}: {
  rows: Array<{ annee: number; mois: number; key: string; n: number; n1: number; isFuture: boolean; previsionPortion?: number }>;
  todayIso: string;
  ytdEvolution: number | null;
  forecastEvolution: number | null;
  pctErreur?: number;
}) {
  const width = 640;
  const height = 300;
  const padding = { top: 40, right: 16, bottom: 44, left: 48 };
  const innerW = width - padding.left - padding.right;
  const innerH = height - padding.top - padding.bottom;
  const [tooltip, setTooltip] = useState<TooltipState>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  const nbMois = Math.max(1, rows.length - 1);
  const currentMonthKey = todayIso.slice(0, 7);
  const currentMonthIdx = Math.max(0, rows.findIndex((r) => r.key === currentMonthKey));

  // V2.6 : bande Min/Max — uniquement sur la part "prévision complémentaire"
  // (incertaine) des mois futurs. factor = pctErreur/100 ; nMin/nMax = n ∓ la
  // part de prévision pure × factor. Les mois réalisés gardent nMin=nMax=n
  // pour que la bande démarre exactement au point de jonction avec la
  // courbe pleine (pas de saut visuel).
  const factor = Math.max(0, pctErreur) / 100;
  const withBand = useMemo(
    () =>
      rows.map((r) => {
        const previsionPure = r.previsionPortion ?? 0;
        const delta = r.isFuture ? previsionPure * factor : 0;
        return { ...r, nMin: r.n - delta, nMax: r.n + delta };
      }),
    [rows, factor],
  );

  const maxVal = Math.max(1, ...withBand.flatMap((r) => [r.n, r.n1, r.nMax]));
  const minVal = Math.min(0, ...withBand.map((r) => r.nMin));
  const x = (i: number) => padding.left + (i / nbMois) * innerW;
  const y = (v: number) => padding.top + innerH - ((v - minVal) / (maxVal - minVal || 1)) * innerH;
  const todayX = x(currentMonthIdx);
  const label = (r: { annee: number; mois: number }) => `${MONTH_LABELS[r.mois - 1]}${r.annee !== rows[0]?.annee ? ` ${String(r.annee).slice(2)}` : ""}`;

  // Indice de départ de la bande : un cran avant le premier mois futur, pour
  // que le polygone Min/Max se raccorde visuellement à la courbe N.
  const firstFutureIdx = withBand.findIndex((r) => r.isFuture);
  const bandStartIdx = firstFutureIdx <= 0 ? firstFutureIdx : firstFutureIdx - 1;
  const bandPoints = bandStartIdx === -1 ? [] : withBand.slice(bandStartIdx);
  const bandPath =
    factor > 0 && bandPoints.length > 1
      ? [
          ...bandPoints.map((r, i) => `${i === 0 ? "M" : "L"} ${x(bandStartIdx + i)} ${y(r.nMin)}`),
          ...[...bandPoints].reverse().map((r, i) => `L ${x(bandStartIdx + (bandPoints.length - 1 - i))} ${y(r.nMax)}`),
          "Z",
        ].join(" ")
      : "";

  function handleMove(e: React.MouseEvent, i: number) {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return;
    const r = withBand[i];
    setTooltip({
      x: (x(i) / width) * rect.width,
      y: (y(Math.max(r.n, r.n1)) / height) * rect.height,
      lines: [
        { label: label(r), value: "" },
        { label: r.isFuture ? "Prévisionnel N" : "Réel N", value: formatNumber(r.n), color: r.isFuture ? "#C1683C" : "#141A26" },
        { label: "N-1", value: formatNumber(r.n1), color: "#8A93A6" },
        ...(r.isFuture && factor > 0 ? [{ label: "  Min / Max", value: `${formatNumber(r.nMin)} / ${formatNumber(r.nMax)}`, color: MINMAX_MIN }] : []),
      ],
    });
  }

  const segments: Array<{ x1: number; y1: number; x2: number; y2: number; future: boolean }> = [];
  for (let i = 1; i < rows.length; i++) {
    segments.push({ x1: x(i - 1), y1: y(rows[i - 1].n), x2: x(i), y2: y(rows[i].n), future: rows[i].isFuture });
  }

  return (
    <div className="relative">
      <svg ref={svgRef} viewBox={`0 0 ${width} ${height}`} className="w-full" onMouseLeave={() => setTooltip(null)}>
        <YAxis maxVal={maxVal} minVal={minVal} height={height} top={padding.top} innerH={innerH} />

        {bandPath && <path d={bandPath} fill={MINMAX_MIN} opacity={0.1} stroke="none" />}
        {bandPath && bandPoints.length > 1 && (
          <>
            <path d={bandPoints.map((r, i) => `${i === 0 ? "M" : "L"} ${x(bandStartIdx + i)} ${y(r.nMin)}`).join(" ")} fill="none" stroke={MINMAX_MIN} strokeWidth={1.25} strokeDasharray="3 3" opacity={0.8} />
            <path d={bandPoints.map((r, i) => `${i === 0 ? "M" : "L"} ${x(bandStartIdx + i)} ${y(r.nMax)}`).join(" ")} fill="none" stroke={MINMAX_MAX} strokeWidth={1.25} strokeDasharray="3 3" opacity={0.8} />
          </>
        )}

        <line x1={todayX} y1={padding.top} x2={todayX} y2={padding.top + innerH} stroke="#141A26" strokeWidth={1.5} strokeDasharray="4 4" opacity={0.5} />

        <path d={rows.map((r, i) => `${i === 0 ? "M" : "L"} ${x(i)} ${y(r.n1)}`).join(" ")} fill="none" stroke="#8A93A6" strokeWidth={1.75} strokeDasharray="5 4" />

        {segments.map((s, i) => (
          <line key={i} x1={s.x1} y1={s.y1} x2={s.x2} y2={s.y2} stroke={s.future ? "#C1683C" : "#141A26"} strokeWidth={2.75} strokeDasharray={s.future ? "9 5" : undefined} />
        ))}
        {rows.map((r, i) => (
          <circle key={r.key} cx={x(i)} cy={y(r.n)} r={4} fill={r.isFuture ? "#C1683C" : "#141A26"} />
        ))}
        {rows.map((r, i) => (
          <rect key={`hit-${r.key}`} x={x(i) - innerW / (2 * nbMois)} y={0} width={innerW / nbMois} height={height} fill="transparent" onMouseMove={(e) => handleMove(e, i)} className="cursor-pointer" />
        ))}

        {rows.map((r, i) => {
          const pct = r.n1 > 0 ? ((r.n - r.n1) / r.n1) * 100 : null;
          if (pct === null) return null;
          return (
            <text key={`pct-${r.key}`} x={x(i)} y={padding.top - 10} fontSize={10} textAnchor="middle" fill="#141A26aa">
              {pct >= 0 ? "+" : ""}{pct.toFixed(0)}%
            </text>
          );
        })}

        <line x1={padding.left} y1={y(0)} x2={width - padding.right} y2={y(0)} stroke="#00000022" />
        {rows.map((r, i) => (
          <text key={`lbl-${r.key}`} x={x(i)} y={height - padding.bottom + 30} fontSize={9} textAnchor="middle" fill="#141A26aa">
            {label(r)}
          </text>
        ))}
      </svg>
      <ChartTooltip tooltip={tooltip} />

      <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-[10px]">
        <div className="rounded-md bg-black/5 px-2 py-1 text-[#141A26]/70">
          Réalisé YTD vs N-1 : <EvolBadge pct={ytdEvolution} />
        </div>
        <div className="rounded-md bg-black/5 px-2 py-1 text-[#141A26]/70">
          Hypothèse sur l&rsquo;horizon vs N-1 : <EvolBadge pct={forecastEvolution} />
        </div>
      </div>
      <div className="mt-2 flex flex-wrap gap-4 text-[10px] text-[#141A26]/50">
        <span><span className="mr-1 inline-block h-0.5 w-3 bg-[#141A26] align-middle" /> Réel N</span>
        <span><span className="mr-1 inline-block h-0.5 w-3 bg-[#C1683C] align-middle" /> Prévisionnel N</span>
        <span><span className="mr-1 inline-block h-0.5 w-3 bg-[#8A93A6] align-middle" /> N-1</span>
        {factor > 0 && (
          <span><span className="mr-1 inline-block h-0.5 w-3 align-middle" style={{ background: MINMAX_MIN, opacity: 0.6 }} /> Min/Max prévisionnel (±{pctErreur}%)</span>
        )}
      </div>
      <p className="mt-1.5 text-[10px] italic text-[#141A26]/40">
        Le prévisionnel inclut les CDC fermes, qui ne sont pas affectées par l&rsquo;hypothèse mensuelle — c&rsquo;est pourquoi il peut dépasser N-1 même à 100%. Détail visible dans le graphique de droite. Le graphe se poursuit jusqu&rsquo;à la fin de l&rsquo;horizon défini pour cette famille (ci-dessus), même au-delà de décembre.
        {factor > 0 && " La bande Min/Max ne porte que sur la prévision complémentaire (incertaine) — pas sur les CDC fermes, déjà connues."}
      </p>
    </div>
  );
}

function WeeklyStockChart({
  rows,
  includeRetard = false,
  onIncludeRetardChange,
  pctErreur = 0,
  safetyStockQty,
}: {
  rows: Array<{ periode_debut: string; stock_projete: number; sorties_n: number; sorties_fermes?: number; sorties_prevision?: number; sorties_retard?: number; sorties_n1: number; entrees: number; niveau_alerte_max: string }>;
  includeRetard?: boolean;
  onIncludeRetardChange?: (value: boolean) => void;
  /** V2.6 : % d'erreur de prévision appliqué à la seule part "prévision
   *  complémentaire" des sorties (jamais aux CDC fermes/retard). Alimente la
   *  moustache min/max sur les barres et les courbes optionnelles ci-dessous. */
  pctErreur?: number;
  /** V2.6 : quantité correspondant au stock de sécurité (déjà converti à
   *  partir des jours réglés), tracée en ligne pointillée horizontale.
   *  undefined = pas de ligne (réglage à 0 ou non calculable). */
  safetyStockQty?: number;
}) {
  const [simQty, setSimQty] = useState(0);
  const [simWeek, setSimWeek] = useState(rows[0]?.periode_debut || "");
  // V2.6 : les courbes "stock si ventes hautes/basses" sont repliées par
  // défaut pour ne pas surcharger le graphe — bouton dédié pour les afficher.
  const [showMinMax, setShowMinMax] = useState(false);
  const [tooltip, setTooltip] = useState<TooltipState>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  const width = 640;
  const height = 300;
  const padding = { top: 16, right: 16, bottom: 40, left: 48 };
  const innerW = width - padding.left - padding.right;
  const innerH = height - padding.top - padding.bottom;

  const totalRetard = useMemo(() => rows.reduce((s, r) => s + (r.sorties_retard || 0), 0), [rows]);

  const effectiveRows = useMemo(() => {
    let cumulRetard = 0;
    return rows.map((r) => {
      const retard = includeRetard ? r.sorties_retard || 0 : 0;
      cumulRetard += retard;
      const stock = r.stock_projete - cumulRetard;
      return {
        ...r,
        retardAffiche: retard,
        sorties_n: r.sorties_n + retard,
        stock_projete: stock,
        niveau_alerte_max: cumulRetard > 0 && stock < 0 ? "ROUGE" : r.niveau_alerte_max,
      };
    });
  }, [rows, includeRetard]);

  const simulated = useMemo(() => {
    if (!simQty || !simWeek) return effectiveRows.map((r) => ({ ...r, simMarker: 0 }));
    return effectiveRows.map((r) => ({
      ...r,
      simMarker: r.periode_debut === simWeek ? simQty : 0,
      stock_projete: r.periode_debut >= simWeek ? r.stock_projete + simQty : r.stock_projete,
    }));
  }, [effectiveRows, simQty, simWeek]);

  // V2.6 : bande Min/Max — le % d'erreur ne s'applique qu'à la part
  // "prévision pure" (r.sorties_prevision), jamais aux CDC fermes/retard,
  // déjà connues. cumDelta accumule semaine après semaine l'écart max lié à
  // cette incertitude ; stock_min/stock_max = stock central ± cumDelta.
  // C'est équivalent à recalculer toute la trajectoire avec sorties min/max,
  // mais sans dupliquer la logique d'accumulation ni redemander le stock de
  // départ (non disponible ici pour l'écran famille agrégé).
  const banded = useMemo(() => {
    const factor = Math.max(0, pctErreur) / 100;
    let cumDelta = 0;
    return simulated.map((r) => {
      const previsionPure = r.sorties_prevision ?? Math.max(0, r.sorties_n - (r.sorties_fermes ?? 0) - (r.retardAffiche ?? 0));
      cumDelta += previsionPure * factor;
      return { ...r, previsionPure, deltaCum: cumDelta, stock_min: r.stock_projete - cumDelta, stock_max: r.stock_projete + cumDelta };
    });
  }, [simulated, pctErreur]);

  const allVals = banded.flatMap((r) => [
    r.stock_projete,
    r.entrees,
    -r.sorties_n,
    ...(showMinMax ? [r.stock_min, r.stock_max] : []),
    ...(safetyStockQty ? [safetyStockQty] : []),
  ]);
  const maxVal = Math.max(1, ...allVals);
  const minVal = Math.min(0, ...allVals);
  const x = (i: number) => padding.left + (i / Math.max(1, banded.length - 1)) * innerW;
  const y = (v: number) => padding.top + innerH - ((v - minVal) / (maxVal - minVal || 1)) * innerH;
  const barWidth = Math.max(2, innerW / banded.length - 3);

  function handleMove(e: React.MouseEvent, i: number) {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return;
    const r = banded[i];
    setTooltip({
      x: (x(i) / width) * rect.width,
      y: (y(r.stock_projete) / height) * rect.height,
      lines: [
        { label: formatDate(r.periode_debut), value: "" },
        { label: "Stock projeté", value: formatNumber(r.stock_projete), color: ALERT_COLOR[r.niveau_alerte_max] },
        ...(pctErreur > 0 ? [{ label: "  Min / Max (fiabilité)", value: `${formatNumber(r.stock_min)} / ${formatNumber(r.stock_max)}`, color: MINMAX_MIN }] : []),
        { label: "Entrées à venir", value: formatNumber(r.entrees), color: GREEN },
        ...(r.retardAffiche ? [{ label: "  dont CDC en retard", value: formatNumber(r.retardAffiche), color: VIOLET }] : []),
        ...(r.sorties_fermes !== undefined ? [{ label: "  dont CDC fermes", value: formatNumber(r.sorties_fermes), color: DARK_RED }] : []),
        ...(r.sorties_prevision !== undefined ? [{ label: "  dont prévisionnel pur", value: formatNumber(r.sorties_prevision), color: LIGHT_RED }] : []),
        { label: "Sorties prévisionnelles (total)", value: formatNumber(r.sorties_n) },
        ...(r.simMarker ? [{ label: "Simulation ajoutée ici", value: `+${formatNumber(r.simMarker)}`, color: "#3F9142" }] : []),
      ],
    });
  }

  return (
    <div>
      <div className="relative">
        <svg ref={svgRef} viewBox={`0 0 ${width} ${height}`} className="w-full" onMouseLeave={() => setTooltip(null)}>
          <defs>
            <pattern id="hatch-green" patternUnits="userSpaceOnUse" width={6} height={6} patternTransform="rotate(45)">
              <line x1={0} y1={0} x2={0} y2={6} stroke="#3F9142" strokeWidth={3} />
            </pattern>
          </defs>

          <YAxis maxVal={maxVal} minVal={minVal} height={height} top={padding.top} innerH={innerH} />

          {safetyStockQty !== undefined && safetyStockQty > 0 && (
            <>
              <line x1={padding.left} y1={y(safetyStockQty)} x2={width - padding.right} y2={y(safetyStockQty)} stroke={SAFETY_STOCK} strokeWidth={1.5} strokeDasharray="2 3" />
              <text x={width - padding.right} y={y(safetyStockQty) - 4} fontSize={9} textAnchor="end" fill={SAFETY_STOCK}>Stock sécu. ({formatNumber(safetyStockQty)})</text>
            </>
          )}

          {banded.map((r, i) => (
            <rect key={`in-${r.periode_debut}`} x={x(i) - barWidth / 2} y={y(Math.max(0, r.entrees))} width={barWidth} height={Math.max(0, y(0) - y(Math.max(0, r.entrees)))} fill={GREEN} opacity={0.3} />
          ))}
          {banded.map((r, i) => {
            const retard = r.retardAffiche ?? 0;
            const fermes = r.sorties_fermes ?? 0;
            const prevision = r.previsionPure;
            return (
              <g key={`out-${r.periode_debut}`}>
                {retard > 0 && (
                  <rect x={x(i) - barWidth / 2} y={y(0)} width={barWidth} height={Math.max(0, y(-retard) - y(0))} fill={VIOLET} opacity={0.75} />
                )}
                <rect x={x(i) - barWidth / 2} y={y(-retard)} width={barWidth} height={Math.max(0, y(-retard - fermes) - y(-retard))} fill={DARK_RED} opacity={0.55} />
                <rect x={x(i) - barWidth / 2} y={y(-retard - fermes)} width={barWidth} height={Math.max(0, y(-retard - fermes - prevision) - y(-retard - fermes))} fill={LIGHT_RED} opacity={0.35} />
              </g>
            );
          })}

          {/* V2.6 : moustache min/max sur la part prévisionnelle pure de
              chaque barre — matérialise l'incertitude ± % erreur sans avoir
              à dupliquer toutes les barres. */}
          {pctErreur > 0 &&
            banded.map((r, i) => {
              const retard = r.retardAffiche ?? 0;
              const fermes = r.sorties_fermes ?? 0;
              const factor = pctErreur / 100;
              const pMin = r.previsionPure * (1 - factor);
              const pMax = r.previsionPure * (1 + factor);
              const yLow = y(-(retard + fermes + pMin));
              const yHigh = y(-(retard + fermes + pMax));
              const cx = x(i);
              if (r.previsionPure <= 0) return null;
              return (
                <g key={`whisker-${r.periode_debut}`} stroke="#141A2670" strokeWidth={1}>
                  <line x1={cx} y1={yLow} x2={cx} y2={yHigh} />
                  <line x1={cx - 3} y1={yLow} x2={cx + 3} y2={yLow} />
                  <line x1={cx - 3} y1={yHigh} x2={cx + 3} y2={yHigh} />
                </g>
              );
            })}

          {banded.map((r, i) =>
            r.simMarker ? (
              <rect key={`sim-${r.periode_debut}`} x={x(i) - barWidth / 2} y={y(r.stock_projete) - 7} width={barWidth} height={14} fill="url(#hatch-green)" stroke="#3F9142" strokeWidth={1} />
            ) : null,
          )}

          {banded.slice(1).map((r, i) => (
            <line key={`stock-${r.periode_debut}`} x1={x(i)} y1={y(banded[i].stock_projete)} x2={x(i + 1)} y2={y(r.stock_projete)} stroke={ALERT_COLOR[r.niveau_alerte_max] || "#4B92AC"} strokeWidth={2.5} />
          ))}

          {/* V2.6 : courbes optionnelles "stock si ventes hautes / basses". */}
          {showMinMax &&
            banded.slice(1).map((r, i) => (
              <line key={`minline-${r.periode_debut}`} x1={x(i)} y1={y(banded[i].stock_min)} x2={x(i + 1)} y2={y(r.stock_min)} stroke={MINMAX_MIN} strokeWidth={1.5} strokeDasharray="4 3" />
            ))}
          {showMinMax &&
            banded.slice(1).map((r, i) => (
              <line key={`maxline-${r.periode_debut}`} x1={x(i)} y1={y(banded[i].stock_max)} x2={x(i + 1)} y2={y(r.stock_max)} stroke={MINMAX_MAX} strokeWidth={1.5} strokeDasharray="4 3" />
            ))}

          {banded.map((r, i) => (
            <rect key={`hit-${r.periode_debut}`} x={x(i) - barWidth / 2} y={0} width={barWidth} height={height} fill="transparent" onMouseMove={(e) => handleMove(e, i)} className="cursor-pointer" />
          ))}

          <line x1={padding.left} y1={y(0)} x2={width - padding.right} y2={y(0)} stroke="#00000033" />
          {banded.map((r, i) =>
            i % Math.ceil(banded.length / 8 || 1) === 0 ? (
              <text key={`lbl-${r.periode_debut}`} x={x(i)} y={height - 8} fontSize={9} textAnchor="middle" fill="#141A26aa">
                {formatDate(r.periode_debut).slice(0, 5)}
              </text>
            ) : null,
          )}
        </svg>
        <ChartTooltip tooltip={tooltip} />
      </div>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        {onIncludeRetardChange && (
          <label
            className="flex flex-1 cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs text-[#141A26]"
            style={{ borderColor: `${VIOLET}55`, background: `${VIOLET}12` }}
          >
            <input
              type="checkbox"
              checked={includeRetard}
              disabled={totalRetard === 0}
              onChange={(e) => onIncludeRetardChange(e.target.checked)}
              className="h-3.5 w-3.5 disabled:opacity-40"
              style={{ accentColor: VIOLET }}
            />
            <span className="font-medium">
              Intégrer les CDC en retard comme besoins fermes (1<sup>re</sup>&nbsp;semaine)
            </span>
            <span className="ml-auto whitespace-nowrap font-[var(--font-mono)] font-medium" style={{ color: totalRetard > 0 ? VIOLET : "#141A2666" }}>
              {totalRetard > 0 ? `${formatNumber(totalRetard)} u. en retard` : "Aucun retard"}
            </span>
          </label>
        )}
        {pctErreur > 0 && (
          <button
            type="button"
            onClick={() => setShowMinMax((v) => !v)}
            className="rounded-lg border px-2.5 py-1.5 text-xs font-medium transition"
            style={
              showMinMax
                ? { borderColor: `${MINMAX_MIN}60`, background: `${MINMAX_MIN}18`, color: MINMAX_MIN }
                : { borderColor: "#00000022", background: "#00000008", color: "#141A2699" }
            }
            title="Afficher les trajectoires de stock si les ventes sont hautes (min) ou basses (max), selon le % d'erreur réglé pour cette famille"
          >
            {showMinMax ? "▾" : "▸"} Stock min/max (±{pctErreur}%)
          </button>
        )}
      </div>
      <div className="mb-2 flex flex-wrap gap-4 text-[10px] text-[#141A26]/50">
        <span>— Stock projeté (couleur = alerte)</span>
        <span><span className="mr-1 inline-block h-2 w-2 align-middle" style={{ background: GREEN, opacity: 0.4 }} /> Entrées à venir</span>
        {totalRetard > 0 && (
          <span><span className="mr-1 inline-block h-2 w-2 align-middle" style={{ background: VIOLET, opacity: 0.75 }} /> CDC en retard (livraison passée)</span>
        )}
        <span><span className="mr-1 inline-block h-2 w-2 align-middle" style={{ background: DARK_RED, opacity: 0.55 }} /> Sorties CDC fermes</span>
        <span><span className="mr-1 inline-block h-2 w-2 align-middle" style={{ background: LIGHT_RED, opacity: 0.45 }} /> Sorties prévisionnelles pures</span>
        {pctErreur > 0 && <span>┃ Moustache min/max sur la prévision pure</span>}
        {showMinMax && (
          <>
            <span><span className="mr-1 inline-block h-0.5 w-3 align-middle" style={{ background: MINMAX_MIN }} /> Stock si ventes hautes</span>
            <span><span className="mr-1 inline-block h-0.5 w-3 align-middle" style={{ background: MINMAX_MAX }} /> Stock si ventes basses</span>
          </>
        )}
        {safetyStockQty !== undefined && safetyStockQty > 0 && (
          <span><span className="mr-1 inline-block h-0.5 w-3 align-middle" style={{ background: SAFETY_STOCK }} /> Stock de sécurité</span>
        )}
        <span><span className="mr-1 inline-block h-2 w-2 border border-[#3F9142] align-middle" style={{ background: "repeating-linear-gradient(45deg, #3F9142 0 2px, transparent 2px 5px)" }} /> Simulation (semaine d&rsquo;injection)</span>
      </div>
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-black/10 bg-white/60 p-2 text-xs">
        <span className="text-[#141A26]/50">Simuler un appro :</span>
        <select value={simWeek} onChange={(e) => setSimWeek(e.target.value)} className="rounded border border-black/10 bg-white px-2 py-1">
          {rows.map((r) => (
            <option key={r.periode_debut} value={r.periode_debut}>{formatDate(r.periode_debut)}</option>
          ))}
        </select>
        <input type="number" value={simQty} onChange={(e) => setSimQty(Number(e.target.value))} className="w-24 rounded border border-black/10 bg-white px-2 py-1" />
        {simQty !== 0 && (
          <button onClick={() => setSimQty(0)} className="text-[#141A26]/40 underline">Réinitialiser</button>
        )}
      </div>
    </div>
  );
}

type FournisseurRow = {
  numero_piece: string;
  fournisseur_code: string | null;
  fournisseur_nom: string | null;
  date_livraison: string | null;
  date_livraison_calculee: string | null;
  quantite_attendue: number;
  montant_ht: number | null;
};

type BesoinClientRow = {
  date_besoin: string;
  quantite_besoin: number;
  montant_ht: number | null;
  nb_commandes: number;
  numeros_pieces: string | null;
};

function ArticleDrawer({
  article,
  runId,
  includeRetard,
  onIncludeRetardChange,
  onClose,
  substitutionByRef,
  onOpenHypotheses,
  onOpenStockDepot,
  pctErreurFamille = 0,
}: {
  article: AlertRow;
  runId: string | null;
  includeRetard: boolean;
  onIncludeRetardChange: (value: boolean) => void;
  onClose: () => void;
  substitutionByRef: Map<string, { statut: string; entrante: number; origineBase: number }>;
  onOpenHypotheses: (famille: string) => void;
  onOpenStockDepot: (reference: string, designation: string) => void;
  /** V2.6 : % erreur hérité de la famille de l'article (pas de réglage par
   *  article pour l'instant) — alimente la même moustache/bascule min-max
   *  que sur l'écran famille. */
  pctErreurFamille?: number;
}) {
  const [rows, setRows] = useState<ProjectionRow[]>([]);
  const [fournisseurs, setFournisseurs] = useState<FournisseurRow[]>([]);
  const [besoinsClients, setBesoinsClients] = useState<BesoinClientRow[]>([]);
  const [retardArticle, setRetardArticle] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const session = await supabase.auth.getSession();
        const token = session.data.session?.access_token;
        const params = new URLSearchParams({ reference_article: article.reference_article, depot: article.depot || "GLOBAL" });
        const res = await fetch(`/api/stocks-disponibilites/detail?${params}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
        const payload = (await res.json()) as {
          success: boolean;
          message?: string;
          projection?: ProjectionRow[];
          fournisseurs?: FournisseurRow[];
          besoins_clients?: BesoinClientRow[];
        };
        if (!res.ok || !payload.success) throw new Error(payload?.message || "Erreur inconnue");

        const { data: retardData, error: retardErr } = await supabase
          .from("v_stock_projection_hebdo_latest")
          .select("besoins_clients_retard")
          .eq("reference_article", article.reference_article)
          .eq("depot", article.depot || "GLOBAL")
          .gt("besoins_clients_retard", 0);
        if (retardErr) console.warn("[CDC en retard] lecture impossible :", retardErr.message);

        if (!cancelled) {
          setRows(payload.projection || []);
          setFournisseurs(payload.fournisseurs || []);
          setBesoinsClients(payload.besoins_clients || []);
          setRetardArticle((retardData || []).reduce((sum, r) => sum + Number(r.besoins_clients_retard || 0), 0));
        }
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [article.reference_article, article.depot]);

  const weeklyForChart = useMemo(
    () =>
      rows.map((r, index) => ({
        periode_debut: r.periode_debut,
        stock_projete: r.stock_projete || 0,
        sorties_fermes: r.besoins_clients_fermes || 0,
        sorties_prevision: r.prevision_ventes || 0,
        sorties_retard: index === 0 ? retardArticle : 0,
        sorties_n: (r.prevision_ventes || 0) + (r.besoins_clients_fermes || 0),
        sorties_n1: r.prevision_base_n1 || 0,
        entrees: r.commandes_fournisseurs_attendues || 0,
        niveau_alerte_max: r.niveau_alerte || "VERT",
      })),
    [rows, retardArticle],
  );

  const rowsAffichees = useMemo(() => {
    let cumulRetard = 0;
    return rows.map((r, index) => {
      const retard = index === 0 ? retardArticle : 0;
      if (includeRetard) cumulRetard += retard;
      return { ...r, retard, stock_affiche: (r.stock_projete || 0) - cumulRetard };
    });
  }, [rows, retardArticle, includeRetard]);

  const horizonEvolution = useMemo(() => {
    const n =
      rows.reduce((s, r) => s + (r.prevision_ventes || 0) + (r.besoins_clients_fermes || 0), 0) +
      (includeRetard ? retardArticle : 0);
    const n1 = rows.reduce((s, r) => s + (r.prevision_base_n1 || 0), 0);
    return { n, n1, pct: n1 > 0 ? ((n - n1) / n1) * 100 : null };
  }, [rows, includeRetard, retardArticle]);

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/50" onClick={onClose}>
      <div className="h-full w-full max-w-5xl overflow-y-auto bg-[#0B1220] p-6 md:p-10" onClick={(e) => e.stopPropagation()}>
        <div className="mb-6 flex items-start justify-between">
          <div>
            <div className="mb-1 text-[11px] uppercase tracking-[0.2em] text-[#A6A181]">{article.macro_famille} · {article.famille}</div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-[var(--font-display)] text-xl font-bold text-white">{article.reference_article}</h2>
              <PastilleSubstitution statut={substitutionByRef.get(article.reference_article)?.statut || "ACTIVE"} />
              <button
                onClick={() => onOpenStockDepot(article.reference_article, article.designation || "")}
                className="inline-flex items-center gap-1 rounded-md border border-white/15 px-2 py-1 text-[11px] font-semibold text-white/70 transition hover:border-[#A6A181] hover:text-white"
                title="Voir le détail du stock par dépôt"
              >
                🏬 Par dépôt
              </button>
            </div>
            <div className="text-sm text-white/50">{article.designation}</div>
            {substitutionByRef.get(article.reference_article)?.statut === "REMPLACEE" && (
              <div className="mt-2 rounded-lg border border-white/10 bg-white/[0.06] px-3 py-2 text-xs text-white/65">
                Cette référence est <strong className="text-white/85">remplacée</strong> : ses besoins futurs ont été transférés vers une ou plusieurs remplaçantes. Sa prévision est ramenée à zéro.
              </div>
            )}
            {substitutionByRef.get(article.reference_article)?.statut === "PARTIELLE" && (
              <div className="mt-2 rounded-lg border border-white/10 bg-white/[0.06] px-3 py-2 text-xs text-white/65">
                Remplacement <strong className="text-white/85">partiel</strong> : une partie de ses besoins futurs reste sur cette référence.
              </div>
            )}
            {substitutionByRef.get(article.reference_article)?.statut === "REMPLACANTE" && (substitutionByRef.get(article.reference_article)?.entrante || 0) > 0 && (
              <div className="mt-2 rounded-lg border border-white/10 bg-white/[0.06] px-3 py-2 text-xs text-white/65">
                Référence <strong className="text-white/85">remplaçante</strong> : la prévision intègre l&rsquo;historique consolidé (propre + transféré).
                Base N-1 propre : <strong className="text-white/85">{Math.round((substitutionByRef.get(article.reference_article)?.origineBase || 0) - (substitutionByRef.get(article.reference_article)?.entrante || 0))}</strong> · Reçu : <strong style={{color:"#3F9142"}}>{Math.round(substitutionByRef.get(article.reference_article)?.entrante || 0)}</strong>
              </div>
            )}
          </div>
          <button onClick={onClose} className="rounded-lg border border-white/15 px-3 py-1.5 text-sm text-white/70 hover:text-white">Fermer</button>
        </div>

        {error && <div className="mb-4 rounded-lg border border-[#C1683C]/40 bg-[#C1683C]/10 px-4 py-3 text-sm text-[#e0a685]">{error}</div>}

        {loading ? (
          <div className="h-64 animate-pulse rounded-xl border border-white/10 bg-white/[0.03]" />
        ) : (
          <>
            <div className="mb-6 rounded-xl border border-white/10 bg-[#F5F3EC] p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-[var(--font-display)] text-base font-semibold text-[#141A26]">Stock projeté hebdomadaire</h3>
                <span className="rounded-md bg-black/5 px-2 py-1 text-xs text-[#141A26]/70">
                  Prévision + CDC sur l&rsquo;horizon vs N-1 : <EvolBadge pct={horizonEvolution.pct} />
                </span>
              </div>
              {weeklyForChart.length === 0 ? (
                <p className="py-8 text-center text-sm text-[#141A26]/40">Aucune projection hebdomadaire.</p>
              ) : (
                <WeeklyStockChart rows={weeklyForChart} includeRetard={includeRetard} onIncludeRetardChange={onIncludeRetardChange} pctErreur={pctErreurFamille} />
              )}
            </div>

            <div className="mb-6 overflow-x-auto rounded-xl border border-white/10 bg-[#F5F3EC]">
              <h3 className="px-4 pt-4 font-[var(--font-display)] text-base font-semibold text-[#141A26]">Détail par semaine</h3>
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-black/10 text-left text-xs uppercase tracking-wide text-[#141A26]/50">
                    <th className="whitespace-nowrap px-4 py-3">Semaine</th>
                    <th className="whitespace-nowrap px-4 py-3 text-right">BL N-1</th>
                    <th className="whitespace-nowrap px-4 py-3 text-right" style={{ color: VIOLET }}>CDC en retard</th>
                    <th className="whitespace-nowrap px-4 py-3 text-right">CDC fermes</th>
                    <th className="whitespace-nowrap px-4 py-3 text-right">Prévision complémentaire</th>
                    <th className="whitespace-nowrap px-4 py-3 text-right">Coefficient appliqué</th>
                    <th className="whitespace-nowrap px-4 py-3 text-right">Stock projeté</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-black/[0.06]">
                  {rowsAffichees.map((r) => (
                    <tr key={r.periode_debut}>
                      <td className="whitespace-nowrap px-4 py-2 font-[var(--font-mono)] text-[#141A26]">{formatDate(r.periode_debut)}</td>
                      <td className="whitespace-nowrap px-4 py-2 text-right font-[var(--font-mono)] text-[#8A93A6]">{formatNumber(r.prevision_base_n1)}</td>
                      <td
                        className="whitespace-nowrap px-4 py-2 text-right font-[var(--font-mono)]"
                        style={{ color: r.retard > 0 ? VIOLET : "#141A2666", fontWeight: r.retard > 0 && includeRetard ? 600 : 400 }}
                      >
                        {formatNumber(r.retard)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-2 text-right font-[var(--font-mono)]">{formatNumber(r.besoins_clients_fermes)}</td>
                      <td className="whitespace-nowrap px-4 py-2 text-right font-[var(--font-mono)] text-[#C1683C]">{formatNumber(r.prevision_ventes)}</td>
                      <td className="whitespace-nowrap px-4 py-2 text-right font-[var(--font-mono)] text-[#141A26]/60">×{toNumber(r.coefficient_prevision_applique).toFixed(2)}</td>
                      <td className={`whitespace-nowrap px-4 py-2 text-right font-[var(--font-mono)] font-medium ${r.stock_affiche < 0 ? "text-[#C1683C]" : "text-[#141A26]"}`}>{formatNumber(r.stock_affiche)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="mb-6 grid grid-cols-1 gap-4 xl:grid-cols-2">
              <div className="overflow-hidden rounded-xl border border-white/10 bg-[#F5F3EC]">
                <h3 className="px-4 pt-4 font-[var(--font-display)] text-base font-semibold text-[#141A26]">CDC en cours</h3>
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-black/10 text-left text-xs uppercase tracking-wide text-[#141A26]/50">
                      <th className="whitespace-nowrap px-4 py-3">Date besoin</th>
                      <th className="whitespace-nowrap px-4 py-3 text-right">Quantité</th>
                      <th className="whitespace-nowrap px-4 py-3 text-right">Nb cmd</th>
                      <th className="whitespace-nowrap px-4 py-3">Pièces</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-black/[0.06]">
                    {besoinsClients.map((b, i) => (
                      <tr key={i}>
                        <td className="whitespace-nowrap px-4 py-2 font-[var(--font-mono)] text-[#141A26]">{formatDate(b.date_besoin)}</td>
                        <td className="whitespace-nowrap px-4 py-2 text-right font-[var(--font-mono)]">{formatNumber(b.quantite_besoin)}</td>
                        <td className="whitespace-nowrap px-4 py-2 text-right font-[var(--font-mono)]">{b.nb_commandes}</td>
                        <td className="max-w-[160px] truncate px-4 py-2 text-xs text-[#141A26]/60">{b.numeros_pieces}</td>
                      </tr>
                    ))}
                    {besoinsClients.length === 0 && (
                      <tr><td colSpan={4} className="px-4 py-6 text-center text-[#141A26]/40">Aucune CDC ouverte.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>

              <div className="overflow-hidden rounded-xl border border-white/10 bg-[#F5F3EC]">
                <h3 className="px-4 pt-4 font-[var(--font-display)] text-base font-semibold text-[#141A26]">Commandes fournisseurs</h3>
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-black/10 text-left text-xs uppercase tracking-wide text-[#141A26]/50">
                      <th className="whitespace-nowrap px-4 py-3">Fournisseur</th>
                      <th className="whitespace-nowrap px-4 py-3">Pièce</th>
                      <th className="whitespace-nowrap px-4 py-3">Livraison</th>
                      <th className="whitespace-nowrap px-4 py-3 text-right">Quantité</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-black/[0.06]">
                    {fournisseurs.map((f, i) => (
                      <tr key={i}>
                        <td className="max-w-[140px] truncate px-4 py-2 text-[#141A26]">{f.fournisseur_nom || f.fournisseur_code}</td>
                        <td className="whitespace-nowrap px-4 py-2 font-[var(--font-mono)] text-xs text-[#141A26]/60">{f.numero_piece}</td>
                        <td className="whitespace-nowrap px-4 py-2 font-[var(--font-mono)] text-[#141A26]">{formatDate(f.date_livraison_calculee || f.date_livraison)}</td>
                        <td className="whitespace-nowrap px-4 py-2 text-right font-[var(--font-mono)]">{formatNumber(f.quantite_attendue)}</td>
                      </tr>
                    ))}
                    {fournisseurs.length === 0 && (
                      <tr><td colSpan={4} className="px-4 py-6 text-center text-[#141A26]/40">Aucune commande fournisseur ouverte.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            <ForecastOverridePanel article={article} runId={runId} periods={rows.map((r) => r.periode_debut)} onOpenHypotheses={onOpenHypotheses} />
          </>
        )}
      </div>
    </div>
  );
}

function ForecastOverridePanel({ article, runId, periods, onOpenHypotheses }: { article: AlertRow; runId: string | null; periods: string[]; onOpenHypotheses: (famille: string) => void }) {
  const [pct, setPct] = useState(100);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);

  async function handleSave() {
    if (!runId) {
      setSaved("Erreur : aucun run actif — relancez un recalcul complet.");
      return;
    }
    if (!periods.length) {
      setSaved("Erreur : aucune semaine d'horizon disponible — rechargez la fiche article.");
      return;
    }
    setSaving(true);
    setSaved(null);
    try {
      const session = await supabase.auth.getSession();
      const token = session.data.session?.access_token;
      const bodyReq: Record<string, unknown> = {
        action: "weekly_assumptions",
        assumptions: periods.map((periode_debut) => ({ periode_debut, coefficient_prevision: pct / 100, quantite_prevision_forcee: null })),
        run_id: runId,
        reference_article: article.reference_article,
        depot: article.depot || "GLOBAL",
      };
      const res = await fetch("/api/stocks-disponibilites/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify(bodyReq),
      });
      const payload = (await res.json()) as { success: boolean; message?: string; updated_weeks?: number };
      if (!res.ok || !payload.success) throw new Error(payload?.message || "Échec de l'enregistrement");
      setSaved(`${periods.length} semaine(s) mises à jour et recalculées.`);
    } catch (e) {
      setSaved(`Erreur : ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="rounded-xl border border-white/10 bg-white/[0.04] p-5">
      <h3 className="mb-3 font-[var(--font-display)] text-base font-semibold text-white">Ajuster la prévision de cette référence</h3>
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-2">
          <label className="text-xs uppercase tracking-wide text-white/40">Évolution vs N-1</label>
          <input type="number" value={pct} onChange={(e) => setPct(Number(e.target.value))} className="w-24 rounded-lg border border-white/15 bg-white/5 px-2 py-1.5 text-sm text-white" />
          <span className="text-sm text-white/40">%</span>
        </div>
        <button onClick={handleSave} disabled={saving} className="rounded-lg bg-[#A6A181] px-4 py-2 text-sm font-semibold text-[#141A26] hover:brightness-110 disabled:opacity-50">
          {saving ? "Enregistrement…" : "Enregistrer"}
        </button>
      </div>
      <p className="mt-2 text-xs text-white/45">
        Cette exception ne s&rsquo;applique qu&rsquo;à <strong className="text-white/70">{article.reference_article}</strong> et reste prioritaire sur l&rsquo;hypothèse mensuelle de la famille.
        Pour ajuster toute la famille <strong className="text-white/70">{article.famille}</strong>, utilisez plutôt{" "}
        <button onClick={() => onOpenHypotheses(article.famille || "")} className="underline decoration-dotted text-[#A6A181] hover:text-white">
          les hypothèses mensuelles
        </button>.
      </p>
      {saved && <p className="mt-2 text-xs text-white/60">{saved}</p>}
    </div>
  );
}
