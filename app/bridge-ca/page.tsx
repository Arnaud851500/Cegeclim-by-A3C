'use client'

/**
 * Bridge CA hors stat (/bridge-ca). Créé le 15/12/2026 pour Laetitia C. (RH & Finance).
 * Bloc « Mon activité », droit calculé can_bridge_ca (liste nominative ecrans_reserves,
 * écran 'bridge_ca'), verrouillé aussi en base (bridge_ca_autorise dans les RPC).
 *
 * Passage du CA facturé « hors stat exclu » au CA facturé hors stat inclus sur la période
 * choisie, en séparant les BFA, les refacturations internes (interco) et les éléments
 * exceptionnels (Hitachi / Bosch, prestations pub, cessions d'immobilisation, divers).
 * Classement unique en base : bridge_ca_cle(). Migration 20261215b_bridge_ca_hors_stat.sql.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import * as XLSX from 'xlsx'
import { supabase } from '@/lib/supabaseClient'

type Etape = { ordre: number; cle: string; categorie: string; libelle: string; type: 'total' | 'ecart'; ca: number; marge: number }
type Ligne = { cle: string; date_facture: string; numero_facture: string; code_client: string; nom_client: string; reference_article: string; designation: string; ca: number; marge: number }

const CATEGORIES = ['BFA', 'Interco', 'Exceptionnel'] as const
const NOMS: Record<string, string> = { BFA: 'BFA', Interco: 'Refacturations interco', Exceptionnel: 'Éléments exceptionnels' }
const COULEURS: Record<string, string> = { BFA: '#D9822B', Interco: '#3B8FD9', Exceptionnel: '#7A5EA8', total: '#1F3A5F' }
const carte = 'rounded-2xl border border-[#E2DFD8] bg-white p-5'

const eur = (v: number) => `${Math.round(v).toLocaleString('fr-FR')} €`
const kE = (v: number) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${(Math.abs(v) / 1000).toLocaleString('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} k€`
const ME = (v: number) => `${(v / 1e6).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} M€`
const pct = (v: number) => (!Number.isFinite(v) ? '—' : `${v > 0 ? '+' : ''}${v.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} %`)
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const fmtDate = (s: string) => (s ? new Date(`${s.slice(0, 10)}T12:00:00`).toLocaleDateString('fr-FR') : '—')

/** Périodes proposées : calculées à partir d'aujourd'hui. */
function periodes() {
  const auj = new Date()
  const a = auj.getFullYear(), m = auj.getMonth()
  const finMoisDernier = new Date(a, m, 0)
  const anneeCumul = finMoisDernier.getFullYear()
  return [
    { id: 'cumul', label: `Cumul ${anneeCumul} à fin ${finMoisDernier.toLocaleDateString('fr-FR', { month: 'long' })}`, debut: `${anneeCumul}-01-01`, fin: iso(finMoisDernier) },
    { id: 'mois', label: `Mois de ${finMoisDernier.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' })}`, debut: iso(new Date(finMoisDernier.getFullYear(), finMoisDernier.getMonth(), 1)), fin: iso(finMoisDernier) },
    { id: 'encours', label: `Année ${a} à date`, debut: `${a}-01-01`, fin: iso(auj) },
    { id: 'n1', label: `Année ${a - 1}`, debut: `${a - 1}-01-01`, fin: `${a - 1}-12-31` },
  ]
}

/** Bridge horizontal en cascade, axe tronqué pour rendre les écarts lisibles. */
function Cascade({ etapes }: { etapes: Etape[] }) {
  const ref = useRef<HTMLDivElement>(null)
  const [W, setW] = useState(900)
  const [survol, setSurvol] = useState<{ e: Etape & { a: number | null; b: number }; x: number; y: number } | null>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(() => setW(el.clientWidth))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const barres = useMemo(
    () =>
      etapes.reduce<(Etape & { a: number | null; b: number })[]>((acc, e) => {
        const prec = acc.length ? acc[acc.length - 1].b : 0
        acc.push(e.type === 'total' ? { ...e, a: null, b: e.ca } : { ...e, a: prec, b: prec + e.ca })
        return acc
      }, []),
    [etapes],
  )

  const petit = W < 640
  const mL = petit ? 150 : 230, mR = petit ? 70 : 90, mT = 6, mB = 28, bande = 34
  const H = mT + mB + barres.length * bande
  const niveaux = barres.flatMap((b) => (b.a == null ? [b.b] : [b.a, b.b]))
  const lo = Math.min(...niveaux), hi = Math.max(...niveaux)
  const marge = (hi - lo) * 0.2 || Math.abs(hi) * 0.01 || 1
  const d0 = lo - marge, d1 = hi + marge * 0.15
  const largeur = Math.max(40, W - mL - mR)
  const x = (v: number) => mL + ((v - d0) / (d1 - d0)) * largeur
  const pasTick = (() => {
    const brut = (d1 - d0) / Math.max(2, Math.floor(largeur / 110))
    const p10 = Math.pow(10, Math.floor(Math.log10(brut)))
    return [1, 2, 2.5, 5, 10].map((f) => f * p10).find((s) => s >= brut) ?? brut
  })()
  const ticks: number[] = []
  for (let t = Math.ceil(d0 / pasTick) * pasTick; t <= d1; t += pasTick) ticks.push(t)
  const h = bande * 0.62

  return (
    <div ref={ref} className="relative w-full">
      <svg width={W} height={H} role="img" aria-label="Bridge en cascade du CA hors stat exclu au CA hors stat inclus">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={x(t)} x2={x(t)} y1={mT} y2={H - mB} stroke="#ECE9E2" />
            <text x={x(t)} y={H - 8} textAnchor="middle" fontSize={11} fill="#6B7280">{ME(t)}</text>
          </g>
        ))}
        {barres.map((b, i) => {
          const y = mT + i * bande + (bande - h) / 2
          const x1 = b.a == null ? mL : x(Math.min(b.a, b.b))
          const x2 = b.a == null ? x(b.b) : x(Math.max(b.a, b.b))
          const couleur = b.type === 'total' ? COULEURS.total : COULEURS[b.categorie] ?? '#9CA3AF'
          const suivante = barres[i + 1]
          return (
            <g key={b.cle}>
              {suivante && (
                <line x1={x(b.b)} x2={x(b.b)} y1={y + h} y2={y + bande} stroke="#9CA3AF" strokeDasharray="3 3" />
              )}
              <rect x={x1} y={y} width={Math.max(2, x2 - x1)} height={h} rx={3} fill={couleur} />
              <text x={mL - 10} y={y + h / 2} dy="0.35em" textAnchor="end" fontSize={petit ? 11 : 13} fill="#0D1F1A" fontWeight={b.type === 'total' ? 700 : 400}>
                {petit && b.libelle.length > 22 ? `${b.libelle.slice(0, 21)}…` : b.libelle}
              </text>
              <text x={x2 + 6} y={y + h / 2} dy="0.35em" fontSize={petit ? 11 : 13} fill="#0D1F1A" fontWeight={b.type === 'total' ? 700 : 600} className="tabular-nums">
                {b.type === 'total' ? ME(b.ca) : kE(b.ca)}
              </text>
              <rect
                x={0} y={mT + i * bande} width={W} height={bande} fill="transparent"
                onPointerMove={(ev) => {
                  const r = ref.current?.getBoundingClientRect()
                  if (r) setSurvol({ e: b, x: ev.clientX - r.left, y: ev.clientY - r.top })
                }}
                onPointerLeave={() => setSurvol(null)}
              />
            </g>
          )
        })}
      </svg>
      {survol && (
        <div
          className="pointer-events-none absolute z-10 whitespace-nowrap rounded-lg border border-[#E2DFD8] bg-white px-3 py-2 text-[12px] shadow-lg"
          style={{ left: Math.min(survol.x + 12, Math.max(0, W - 240)), top: survol.y + 14 }}
        >
          <div className="font-semibold">{survol.e.libelle}</div>
          {survol.e.type !== 'total' && <div className="text-[#6B7280]">{NOMS[survol.e.categorie] ?? survol.e.categorie}</div>}
          <div>CA HT : {eur(survol.e.ca)}</div>
          <div>Marge : {eur(survol.e.marge)}</div>
          {survol.e.type !== 'total' && <div className="text-[#6B7280]">CA cumulé après : {eur(survol.e.b)}</div>}
        </div>
      )}
      <p className="mt-1 text-[12px] text-[#6B7280]">Axe tronqué à {ME(d0)} pour rendre les écarts lisibles · écarts en k€.</p>
    </div>
  )
}

export default function BridgeCaPage() {
  const choix = useMemo(() => periodes(), [])
  const [periode, setPeriode] = useState(choix[0].id)
  const [debut, setDebut] = useState(choix[0].debut)
  const [fin, setFin] = useState(choix[0].fin)
  const [etapes, setEtapes] = useState<Etape[]>([])
  const [lignes, setLignes] = useState<Ligne[]>([])
  const [chargement, setChargement] = useState(true)
  const [erreur, setErreur] = useState<string | null>(null)

  const charger = useCallback(async (d: string, f: string) => {
    if (!d || !f || d > f) return
    setChargement(true)
    setErreur(null)
    const [r1, r2] = await Promise.all([
      supabase.rpc('bridge_ca_hors_stat', { p_debut: d, p_fin: f }),
      supabase.rpc('bridge_ca_hors_stat_lignes', { p_debut: d, p_fin: f }),
    ])
    if (r1.error || r2.error) {
      setErreur((r1.error ?? r2.error)?.message ?? 'Erreur de chargement')
      setEtapes([])
      setLignes([])
    } else {
      setEtapes(((r1.data ?? []) as Etape[]).map((e) => ({ ...e, ordre: Number(e.ordre), ca: Number(e.ca), marge: Number(e.marge) })))
      setLignes(((r2.data ?? []) as Ligne[]).map((l) => ({ ...l, ca: Number(l.ca), marge: Number(l.marge) })))
    }
    setChargement(false)
  }, [])

  useEffect(() => {
    const t = setTimeout(() => { void charger(debut, fin) }, 250)
    return () => clearTimeout(t)
  }, [debut, fin, charger])

  const depart = etapes.find((e) => e.cle === 'base')
  const arrivee = etapes.find((e) => e.cle === 'fin')
  const sousTotaux = CATEGORIES.map((c) => {
    const rs = etapes.filter((e) => e.categorie === c)
    return { categorie: c, ca: rs.reduce((s, e) => s + e.ca, 0), marge: rs.reduce((s, e) => s + e.marge, 0) }
  })
  const ecart = depart && arrivee ? arrivee.ca - depart.ca : 0
  const ecartMarge = depart && arrivee ? arrivee.marge - depart.marge : 0
  const principal = [...sousTotaux].sort((a, b) => Math.abs(b.ca) - Math.abs(a.ca))[0]
  const libelleEtape = (cle: string) => etapes.find((e) => e.cle === cle)

  const exporter = () => {
    const wb = XLSX.utils.book_new()
    const bridge = etapes.map((e) => ({ Nature: e.type === 'total' ? '' : NOMS[e.categorie] ?? e.categorie, Élément: e.libelle, 'CA HT': e.ca, Marge: e.marge }))
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(bridge), 'Bridge')
    const detail = lignes.map((l) => {
      const e = libelleEtape(l.cle)
      return { Nature: e ? NOMS[e.categorie] ?? e.categorie : '', Élément: e?.libelle ?? l.cle, Date: fmtDate(l.date_facture), Facture: l.numero_facture, 'Code client': l.code_client, Client: l.nom_client, Article: l.reference_article, Désignation: l.designation, 'CA HT': l.ca, Marge: l.marge }
    })
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(detail), 'Détail hors stat')
    XLSX.writeFile(wb, `bridge-ca-hors-stat_${debut}_${fin}.xlsx`)
  }

  const td = 'px-2.5 py-1.5 border-b border-[#ECE9E2] whitespace-nowrap'
  const tdr = `${td} text-right tabular-nums`

  return (
    <div className="mx-auto w-full max-w-[1600px] space-y-6 p-4 text-[#0D1F1A] md:p-6 xl:px-10">
      <section className={carte}>
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="max-w-4xl">
            <h1 className="text-[26px] font-bold leading-tight tracking-tight md:text-[32px]">Bridge du CA facturé : du « hors stat exclu » au CA total</h1>
            <p className="mt-2 text-[15px] text-[#4B5563]">
              {chargement && !etapes.length ? 'Chargement…' : depart && arrivee ? (
                <>
                  Du {fmtDate(debut)} au {fmtDate(fin)}, les éléments hors stat font passer le CA facturé de <b>{ME(depart.ca)}</b> à <b>{ME(arrivee.ca)}</b>, soit <b>{kE(ecart)}</b> ({pct((arrivee.ca / depart.ca - 1) * 100)}),
                  {principal && Math.abs(principal.ca) > 0 ? <> surtout via les {NOMS[principal.categorie].toLowerCase()} ({kE(principal.ca)})</> : null}. La marge varie de <b>{kE(ecartMarge)}</b>.
                </>
              ) : null}
            </p>
          </div>
          <button onClick={exporter} disabled={!etapes.length} className="h-9 rounded-full bg-[#1F3A5F] px-4 text-[13px] font-medium text-white disabled:opacity-40">
            Exporter Excel
          </button>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2 text-[13px]">
          {choix.map((p) => (
            <button
              key={p.id}
              onClick={() => { setPeriode(p.id); setDebut(p.debut); setFin(p.fin) }}
              className={`h-8 rounded-full border px-3 ${periode === p.id ? 'border-[#1F3A5F] bg-[#1F3A5F] text-white' : 'border-[#D6D2C8] bg-white text-[#0D1F1A]'}`}
            >
              {p.label}
            </button>
          ))}
          <span className="ml-2 flex items-center gap-2">
            <label className="flex items-center gap-1.5">Du
              <input type="date" value={debut} max={fin} onChange={(e) => { setPeriode('perso'); setDebut(e.target.value) }} className="h-8 rounded-lg border border-[#D6D2C8] px-2" />
            </label>
            <label className="flex items-center gap-1.5">au
              <input type="date" value={fin} min={debut} onChange={(e) => { setPeriode('perso'); setFin(e.target.value) }} className="h-8 rounded-lg border border-[#D6D2C8] px-2" />
            </label>
          </span>
          {chargement && <span className="text-[#6B7280]">Mise à jour…</span>}
        </div>
      </section>

      {erreur && <div className="rounded-xl border border-[#F2C4BC] bg-[#FDF1EF] p-4 text-[14px] text-[#9B2C1F]">Le bridge n’a pas pu être chargé : {erreur}</div>}

      {depart && arrivee && (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
            {[
              { l: 'CA hors stat exclu', v: ME(depart.ca), c: 'Point de départ', k: 'total' },
              ...sousTotaux.map((s) => ({ l: NOMS[s.categorie], v: kE(s.ca), c: `Marge ${kE(s.marge)}`, k: s.categorie })),
              { l: 'CA hors stat inclus', v: ME(arrivee.ca), c: `Écart ${kE(ecart)}`, k: 'total' },
            ].map((x) => (
              <div key={x.l} className={carte}>
                <div className="flex items-center gap-2 text-[13px] text-[#6B7280]">
                  <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: COULEURS[x.k] }} />{x.l}
                </div>
                <div className="mt-1 whitespace-nowrap text-[24px] font-bold tabular-nums">{x.v}</div>
                <div className="text-[12px] text-[#6B7280]">{x.c}</div>
              </div>
            ))}
          </div>

          <section className={carte}>
            <h2 className="mb-1 text-[17px] font-semibold">Passage d’un CA à l’autre, élément par élément</h2>
            <div className="mb-3 flex flex-wrap gap-4 text-[12px] text-[#6B7280]">
              {[...CATEGORIES, 'total'].map((c) => (
                <span key={c} className="flex items-center gap-1.5">
                  <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: COULEURS[c] }} />{c === 'total' ? 'Totaux' : NOMS[c]}
                </span>
              ))}
            </div>
            <Cascade etapes={etapes} />
          </section>

          <section className={carte}>
            <h2 className="mb-3 text-[17px] font-semibold">Détail des éléments hors stat</h2>
            <p className="mb-3 text-[13px] text-[#6B7280]">Cliquer sur un élément pour voir ses factures.</p>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-[14px]">
                <thead>
                  <tr className="text-left text-[12px] text-[#6B7280]">
                    <th className={td}>Nature</th><th className={td}>Élément</th><th className={`${td} text-right`}>CA HT</th><th className={`${td} text-right`}>Marge</th><th className={`${td} text-right`}>Lignes</th>
                  </tr>
                </thead>
                {etapes.map((e) => {
                  const ls = lignes.filter((l) => l.cle === e.cle)
                  if (e.type === 'total') {
                    return (
                      <tbody key={e.cle}>
                        <tr className="bg-[#F6F4EF] font-semibold">
                          <td className={td} /><td className={td}>{e.libelle}</td><td className={tdr}>{eur(e.ca)}</td><td className={tdr}>{eur(e.marge)}</td><td className={td} />
                        </tr>
                      </tbody>
                    )
                  }
                  return <LigneEtape key={e.cle} e={e} ls={ls} td={td} tdr={tdr} />
                })}
              </table>
            </div>
          </section>

          <details className="text-[14px] text-[#4B5563]">
            <summary className="cursor-pointer">Comment les éléments hors stat sont classés</summary>
            <ul className="mt-2 list-disc space-y-1 pl-5">
              <li>Hors stat : lignes de facture dont l’article est marqué « hors statistique ». Tout le reste forme le CA hors stat exclu.</li>
              <li>BFA : articles BFACLTS (BFA clients, en avoir) et BFAFRS (BFA fournisseurs), sauf ceux facturés à Hitachi / Bosch.</li>
              <li>Refacturations interco : tout ce qui est facturé aux sociétés CTECHNIQUE et HAZIA (coworking, frais généraux, cession d’immobilisation).</li>
              <li>Éléments exceptionnels : tout ce qui est facturé à Hitachi / Bosch (prestations pub, BFA fournisseurs, frais généraux), les autres prestations pub, les cessions d’immobilisation à des tiers et le reste (« Divers »).</li>
              <li>Un nouvel article hors stat qui n’entre dans aucune de ces règles tombe dans « Divers ».</li>
            </ul>
          </details>
        </>
      )}
    </div>
  )
}

function LigneEtape({ e, ls, td, tdr }: { e: Etape; ls: Ligne[]; td: string; tdr: string }) {
  const [ouvert, setOuvert] = useState(false)
  return (
    <tbody>
      <tr className={ls.length ? 'cursor-pointer hover:bg-[#FAF8F4]' : ''} onClick={() => ls.length && setOuvert((o) => !o)}>
        <td className={td}>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: COULEURS[e.categorie] }} />{NOMS[e.categorie] ?? e.categorie}
          </span>
        </td>
        <td className={td}>{ls.length ? (ouvert ? '▾ ' : '▸ ') : ''}{e.libelle}</td>
        <td className={tdr}>{eur(e.ca)}</td>
        <td className={tdr}>{eur(e.marge)}</td>
        <td className={tdr}>{ls.length || ''}</td>
      </tr>
      {ouvert && ls.map((l) => (
        <tr key={`${l.numero_facture}-${l.reference_article}-${l.code_client}`} className="bg-[#FAF8F4] text-[13px] text-[#374151]">
          <td className={`${td} pl-8`}>{fmtDate(l.date_facture)} · {l.numero_facture}</td>
          <td className={td}>{l.nom_client} <span className="text-[#9CA3AF]">({l.code_client})</span> — {l.reference_article} {l.designation}</td>
          <td className={tdr}>{eur(l.ca)}</td>
          <td className={tdr}>{eur(l.marge)}</td>
          <td className={td} />
        </tr>
      ))}
    </tbody>
  )
}
