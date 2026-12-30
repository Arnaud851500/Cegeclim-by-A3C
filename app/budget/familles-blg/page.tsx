'use client'

/**
 * Budget par familles BLG (/budget/familles-blg). Créé le 27/12/2026.
 * Même budget que « Construction du budget », présenté par famille et sous-famille BLG :
 * ventes, atterrissage, stock, achats, historique. Les hypothèses se saisissent dans
 * /budget (par famille macro) ; ici on choisit un scénario enregistré.
 * Même droit d'accès (can_budget, préfixe /budget). Calculs : lib/budgetDetail.ts.
 */

import { useEffect, useMemo, useState, Fragment } from 'react'
import Link from 'next/link'
import {
  chargerBase, chargerClients, chargerScenarios, chargerStock, completerHypotheses,
  type BaseBudget, type ClientData, type Scenario, type StockBudget,
} from '@/lib/budget'
import { appliquerCouverture, calculerDetail, chargerDetail, onglets, type Colonne, type DetailBudget, type Valeurs } from '@/lib/budgetDetail'
import { telechargerClasseurBudget } from '@/lib/budgetExport'

const messageDe = (e: unknown, defaut: string) => (e as { message?: string })?.message ?? defaut
const M = (v: number) => `${(v / 1e6).toLocaleString('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} M€`

function affiche(c: Colonne, v: Valeurs) {
  const x = c.val(v)
  if (!Number.isFinite(x)) return '—'
  if (c.f === 'pct') return `${(x * 100).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} %`
  if (c.f === 'mois') return x.toLocaleString('fr-FR', { maximumFractionDigits: 1 })
  const k = Math.round(x / 1000)
  return k === 0 ? (Math.abs(x) < 0.5 ? '—' : '0') : k.toLocaleString('fr-FR')
}

type Donnees = { base: BaseBudget; scenarios: Scenario[]; stock: StockBudget | null; detail: DetailBudget; clients: ClientData[] }

export default function BudgetFamillesBlgPage() {
  const annee = new Date().getMonth() >= 6 ? new Date().getFullYear() : new Date().getFullYear() - 1
  const [d, setD] = useState<Donnees | null>(null)
  const [erreur, setErreur] = useState<string | null>(null)
  const [nom, setNom] = useState('')
  const [agence, setAgence] = useState('')
  const [onglet, setOnglet] = useState('ventes')
  const [ouverts, setOuverts] = useState<Set<string>>(new Set())
  const [exportEnCours, setExportEnCours] = useState(false)

  useEffect(() => {
    let annule = false
    ;(async () => {
      try {
        const [base, scenarios, stock] = await Promise.all([chargerBase(annee), chargerScenarios(annee + 1), chargerStock(annee)])
        // Clients sortants de tous les scénarios : changer de scénario ne recharge rien.
        const codes = Array.from(new Set([null, ...scenarios].flatMap((s) => completerHypotheses(base, s?.data).clientsSortants.map((c) => c.code)))).sort()
        const [detail, clients] = await Promise.all([chargerDetail(annee, codes), chargerClients(annee, codes)])
        if (annule) return
        setD({ base, scenarios, stock, detail, clients })
        setNom((scenarios.find((s) => s.nom === 'Principal') ?? scenarios[0])?.nom ?? '')
      } catch (e) {
        if (!annule) setErreur(messageDe(e, 'Budget indisponible'))
      }
    })()
    return () => { annule = true }
  }, [annee])

  const calc = useMemo(() => {
    if (!d) return null
    const h = completerHypotheses(d.base, d.scenarios.find((s) => s.nom === nom)?.data)
    const { hCalc } = appliquerCouverture(d.base, h, d.clients, d.stock)
    return { h, hCalc, res: calculerDetail(d.detail, d.base, hCalc, d.clients, d.stock, 'blg', agence || null) }
  }, [d, nom, agence])

  if (erreur && !d) return <div className="m-8 rounded-xl border border-[#E5533D] bg-[#FDF1EE] p-5 text-[#7A2A1C]">{erreur}</div>
  if (!d || !calc) return <div className="m-6 rounded-2xl border border-[#E2DFD8] bg-white p-5 text-[#3A4A44]">Calcul du budget par famille BLG (une dizaine de secondes)…</div>

  const { res } = calc
  const dispo = onglets(annee).filter((o) => !(o.entrepriseSeule && (agence || !d.stock)))
  const actif = dispo.find((o) => o.id === onglet) ?? dispo[0]
  const agences = Array.from(new Set(d.base.agences.map((a) => a.agence))).sort((a, b) => a.localeCompare(b, 'fr'))
  const toutOuvert = res.noeuds.every((n) => ouverts.has(n.cle))
  const basculer = (cle: string) => setOuverts((s) => { const x = new Set(s); if (!x.delete(cle)) x.add(cle); return x })
  const scenario = nom || 'Hypothèses de départ'

  const exporter = async () => {
    setExportEnCours(true)
    setErreur(null)
    try {
      await telechargerClasseurBudget({ decoupage: 'blg', scenario, modifie: false, agence: agence || null, base: d.base, h: calc.h, hCalc: calc.hCalc, clients: d.clients, stock: d.stock, detail: d.detail })
    } catch (e) {
      setErreur(messageDe(e, 'Export impossible'))
    } finally {
      setExportEnCours(false)
    }
  }

  const td = 'px-2.5 py-1.5 text-right tabular-nums whitespace-nowrap border-b border-[#E6ECE8]'
  const cellules = (v: Valeurs) => actif.colonnes.map((c) => {
    const x = c.val(v)
    return <td key={c.titre} className={`${td} ${c.fort ? 'bg-[#F1F8F4] font-bold' : ''} ${x < 0 ? 'text-[#B23A26]' : ''}`}>{affiche(c, v)}</td>
  })

  return (
    <div className="mx-auto w-full max-w-[1920px] space-y-5 p-4 text-[#0D1F1A] md:p-6 xl:px-10">
      <header className="rounded-2xl border border-[#E2DFD8] bg-white p-5">
        <h1 className="text-[28px] font-bold leading-tight tracking-tight md:text-[34px]">Budget {annee + 1} par familles BLG</h1>
        <p className="mt-1 max-w-5xl text-[15px] text-[#3A4A44]">
          Même budget que <Link href="/budget" className="font-semibold text-[#00725F] underline">Construction du budget</Link>, découpé par famille et sous-famille BLG. Les hypothèses se règlent là-bas, par famille macro ; chaque article en hérite ici.
        </p>
      </header>

      <section className="flex flex-wrap items-center gap-3 rounded-2xl border border-[#E2DFD8] bg-white p-5">
        <label htmlFor="scenario" className="text-[14px] font-semibold">Scénario</label>
        <select id="scenario" value={nom} onChange={(e) => setNom(e.target.value)} className="rounded-md border border-[#CFCAC0] bg-white px-2 py-1.5">
          {!d.scenarios.length && <option value="">Hypothèses de départ</option>}
          {d.scenarios.map((s) => <option key={s.id} value={s.nom}>{s.nom}</option>)}
        </select>
        <label htmlFor="perimetre" className="text-[14px] font-semibold">Périmètre</label>
        <select id="perimetre" value={agence} onChange={(e) => setAgence(e.target.value)} className="rounded-md border border-[#CFCAC0] bg-white px-2 py-1.5">
          <option value="">Entreprise</option>
          {agences.map((a) => <option key={a} value={a}>{a}</option>)}
        </select>
        <button type="button" onClick={exporter} disabled={exportEnCours} className="rounded-md bg-[#00725F] px-3 py-1.5 font-semibold text-white disabled:opacity-60">{exportEnCours ? 'Préparation…' : 'Export Excel'}</button>
        {erreur && <span role="alert" className="text-[13px] text-[#B23A26]">{erreur}</span>}
      </section>

      <section className="grid grid-cols-2 gap-4 rounded-2xl border border-[#E2DFD8] bg-white p-5 sm:grid-cols-3 lg:grid-cols-5">
        {([
          [`Atterrissage ${annee}`, res.total.atterrissage], [`Budget ventes ${annee + 1}`, res.total.budget],
          ...(agence ? [] : [['Stock actuel', res.total.stockActuel], [`Stock visé fin ${annee + 1}`, res.total.stockCible]]),
          [`Budget achats ${annee + 1}`, res.total.achats],
        ] as [string, number][]).map(([l, v]) => (
          <div key={l}>
            <div className="text-[26px] font-bold leading-tight whitespace-nowrap">{M(v)}</div>
            <div className="text-[13px] text-[#53665F]">{l}</div>
          </div>
        ))}
      </section>

      <section className="rounded-2xl border border-[#E2DFD8] bg-white p-5">
        <div className="flex flex-wrap items-center gap-2">
          {dispo.map((o) => (
            <button key={o.id} type="button" aria-pressed={o.id === actif.id} onClick={() => setOnglet(o.id)} className={`rounded-md px-3 py-1.5 text-[14px] font-semibold ${o.id === actif.id ? 'bg-[#00463C] text-white' : 'border border-[#CFCAC0] text-[#3A4A44]'}`}>{o.titre}</button>
          ))}
          <button type="button" onClick={() => setOuverts(toutOuvert ? new Set() : new Set(res.noeuds.map((n) => n.cle)))} className="ml-auto rounded-md border border-[#CFCAC0] px-3 py-1.5 text-[14px] text-[#3A4A44]">{toutOuvert ? 'Tout replier' : 'Voir les sous-familles'}</button>
        </div>
        <p className="my-3 max-w-4xl text-[15px] text-[#3A4A44]">{actif.intro} Montants en k€.</p>
        <div className="max-h-[75vh] overflow-auto rounded-lg border border-[#E2DFD8]">
          <table className="w-full border-collapse text-[14px]">
            <thead>
              <tr>
                <th scope="col" className="sticky left-0 top-0 z-20 bg-[#F2F6F3] px-2.5 py-2 text-left align-bottom text-[13px] font-semibold text-[#53665F]">Famille / sous-famille BLG</th>
                <th scope="col" className="sticky top-0 z-10 bg-[#F2F6F3] px-2.5 py-2 text-left align-bottom text-[13px] font-semibold text-[#53665F]">Hypothèses de</th>
                {actif.colonnes.map((c) => <th key={c.titre} scope="col" title={c.aide} className="sticky top-0 z-10 bg-[#F2F6F3] px-2.5 py-2 text-right align-bottom text-[13px] font-semibold text-[#53665F]">{c.titre}</th>)}
              </tr>
            </thead>
            <tbody>
              {res.noeuds.map((n) => {
                const ouvert = ouverts.has(n.cle)
                return (
                  <Fragment key={n.cle}>
                    <tr>
                      <td className="sticky left-0 whitespace-nowrap border-b border-[#E6ECE8] bg-white px-2.5 py-1.5 text-left font-semibold">
                        <button type="button" aria-expanded={ouvert} onClick={() => basculer(n.cle)} className="text-left"><span aria-hidden className="mr-1.5 inline-block w-3 text-[#00725F]">{ouvert ? '▾' : '▸'}</span>{n.libelle}</button>
                      </td>
                      <td className="whitespace-nowrap border-b border-[#E6ECE8] px-2.5 py-1.5 text-left text-[13px] text-[#53665F]">{n.macros.join(', ')}</td>
                      {cellules(n.v)}
                    </tr>
                    {ouvert && n.enfants.map((e) => (
                      <tr key={e.cle} className="text-[#3A4A44]">
                        <td className="sticky left-0 whitespace-nowrap border-b border-[#E6ECE8] bg-white py-1.5 pl-9 pr-2.5 text-left">{e.libelle}</td>
                        <td className="whitespace-nowrap border-b border-[#E6ECE8] px-2.5 py-1.5 text-left text-[13px] text-[#53665F]">{e.macros.join(', ')}</td>
                        {cellules(e.v)}
                      </tr>
                    ))}
                  </Fragment>
                )
              })}
            </tbody>
            <tfoot>
              <tr className="font-bold">
                <td className="sticky bottom-0 left-0 z-20 border-t-2 border-[#0D1F1A] bg-[#E6F0EA] px-2.5 py-2 text-left">Total</td>
                <td className="sticky bottom-0 z-10 border-t-2 border-[#0D1F1A] bg-[#E6F0EA]" />
                {actif.colonnes.map((c) => <td key={c.titre} className="sticky bottom-0 z-10 whitespace-nowrap border-t-2 border-[#0D1F1A] bg-[#E6F0EA] px-2.5 py-2 text-right tabular-nums">{affiche(c, res.total)}</td>)}
              </tr>
            </tfoot>
          </table>
        </div>
      </section>
    </div>
  )
}
