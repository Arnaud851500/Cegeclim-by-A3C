'use client'

// 21/12/2026 : rendu des graphiques produits par l'outil « graphique » de l'assistant
// (cascade / bridge, barres, barres horizontales, empilées, courbes, aires, camembert).

import { useMemo, useRef } from 'react'
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import type { Graphique } from '@/lib/assistant/serveur'

const PALETTE = ['#A68BD6', '#7FE0C4', '#E0B25C', '#6FA8DC', '#E07C5C', '#C9C3A3', '#D67FB0', '#8CC46B']
const HAUSSE = '#4FB98A'
const BAISSE = '#C1683C'
const TOTAL = '#7A5EA8'
const TEXTE = '#F5F3EC'
const DISCRET = '#A6A181'
const FOND = '#0F1626'

function formateur(unite?: string) {
  return (v: unknown) => {
    const n = Number(v)
    if (!Number.isFinite(n)) return String(v ?? '')
    const abs = Math.abs(n)
    const txt =
      abs >= 1e6 ? `${(n / 1e6).toLocaleString('fr-FR', { maximumFractionDigits: 2 })} M`
      : abs >= 1e4 ? `${(n / 1e3).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} k`
      : n.toLocaleString('fr-FR', { maximumFractionDigits: 2 })
    return unite ? `${txt} ${unite}`.replace('k €', 'k€').replace('M €', 'M€') : txt
  }
}

function formateurPrecis(unite?: string) {
  return (v: unknown) => {
    const n = Number(v)
    if (!Number.isFinite(n)) return String(v ?? '')
    const txt = n.toLocaleString('fr-FR', { maximumFractionDigits: 2 })
    return unite ? `${txt} ${unite}` : txt
  }
}

type PointCascade = { nom: string; base: number; hauteur: number; valeur: number; couleur: string; total: boolean; etiquette: string }

function calculerCascade(g: Graphique, fmt: (v: unknown) => string): PointCascade[] {
  const valeurs = g.series[0]?.valeurs ?? []
  const totaux = new Set(g.totaux ?? [0, valeurs.length - 1])
  let cumul = 0
  return g.libelles.map((nom, i) => {
    const v = valeurs[i] ?? 0
    if (totaux.has(i)) {
      cumul = v
      return { nom, base: Math.min(0, v), hauteur: Math.abs(v), valeur: v, couleur: TOTAL, total: true, etiquette: fmt(v) }
    }
    const avant = cumul
    cumul += v
    return { nom, base: Math.min(avant, cumul), hauteur: Math.abs(v), valeur: v, couleur: v >= 0 ? HAUSSE : BAISSE, total: false, etiquette: (v > 0 ? '+' : v < 0 ? '−' : '') + fmt(Math.abs(v)) }
  })
}

const styleInfobulle = {
  contentStyle: { background: '#1A2236', border: '1px solid rgba(166,161,129,.35)', borderRadius: 8, color: TEXTE, fontSize: 12 },
  labelStyle: { color: TEXTE, fontWeight: 600 },
  itemStyle: { color: TEXTE },
}

const axe = { stroke: DISCRET, tick: { fill: DISCRET, fontSize: 11 }, tickLine: false }

export function exporterPng(conteneur: HTMLElement | null, titre: string) {
  const svg = conteneur?.querySelector('svg.recharts-surface') as SVGSVGElement | null
  if (!svg) return
  const { width, height } = svg.getBoundingClientRect()
  const clone = svg.cloneNode(true) as SVGSVGElement
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
  clone.setAttribute('width', String(width))
  clone.setAttribute('height', String(height))
  clone.setAttribute('font-family', 'system-ui, -apple-system, Segoe UI, sans-serif')
  const marge = 40
  const echelle = 2
  const image = new Image()
  image.onload = () => {
    const canvas = document.createElement('canvas')
    canvas.width = (width + marge * 2) * echelle
    canvas.height = (height + marge * 2 + 20) * echelle
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.scale(echelle, echelle)
    ctx.fillStyle = FOND
    ctx.fillRect(0, 0, width + marge * 2, height + marge * 2 + 20)
    ctx.fillStyle = TEXTE
    ctx.font = '600 15px system-ui, sans-serif'
    ctx.fillText(titre, marge, marge - 8)
    ctx.drawImage(image, marge, marge + 10, width, height)
    const lien = document.createElement('a')
    lien.download = `${titre.replace(/[^\p{L}\p{N}]+/gu, '_').slice(0, 60) || 'graphique'}.png`
    lien.href = canvas.toDataURL('image/png')
    lien.click()
  }
  image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(clone))
}

export default function GraphiqueAssistant({ g, hauteur = 300, onAgrandir }: { g: Graphique; hauteur?: number; onAgrandir?: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const fmt = useMemo(() => formateur(g.unite), [g.unite])
  const fmtPrecis = useMemo(() => formateurPrecis(g.unite), [g.unite])
  const donnees = useMemo(
    () => g.libelles.map((nom, i) => Object.fromEntries([['nom', nom], ...g.series.map((s) => [s.nom, s.valeurs[i] ?? 0])])),
    [g]
  )
  const cascade = useMemo(() => (g.type === 'cascade' ? calculerCascade(g, fmt) : []), [g, fmt])
  // Bridge : axe tronqué quand tout est positif, sinon les écarts sont écrasés par les totaux
  const minCascade = useMemo(() => {
    if (!cascade.length) return 0
    const bas = Math.min(...cascade.map((p) => (p.total ? p.base + p.hauteur : p.base)))
    const haut = Math.max(...cascade.map((p) => p.base + p.hauteur))
    if (bas <= 0 || haut <= 0) return 0
    const brut = bas - (haut - bas) * 1.2
    if (brut <= bas * 0.25) return 0
    const pas = Math.pow(10, Math.floor(Math.log10(brut)))
    return Math.floor(brut / pas) * pas
  }, [cascade])
  const multi = g.series.length > 1
  const peuDePoints = g.libelles.length <= 14
  const libellesLongs = g.libelles.some((l) => l.length > 10) && g.libelles.length > 5
  const axeX = {
    ...axe,
    dataKey: 'nom',
    interval: 0 as const,
    angle: libellesLongs ? -30 : 0,
    textAnchor: (libellesLongs ? 'end' : 'middle') as 'end' | 'middle',
    height: libellesLongs ? 70 : 30,
  }

  let contenu: React.ReactElement
  switch (g.type) {
    case 'cascade':
      contenu = (
        <BarChart data={cascade} margin={{ top: 22, right: 12, left: 4, bottom: 4 }}>
          <CartesianGrid stroke="rgba(166,161,129,.15)" vertical={false} />
          <XAxis {...axeX} />
          <YAxis {...axe} tickFormatter={fmt} width={64} domain={[minCascade, 'auto']} allowDataOverflow={minCascade > 0} />
          <Tooltip
            {...styleInfobulle}
            cursor={{ fill: 'rgba(245,243,236,.05)' }}
            formatter={(_v, nom, item) => (nom === 'hauteur' ? [fmtPrecis((item.payload as PointCascade).valeur), (item.payload as PointCascade).total ? 'Total' : 'Écart'] : null)}
          />
          <Bar dataKey="base" stackId="c" fill="transparent" isAnimationActive={false} legendType="none" />
          <Bar dataKey="hauteur" stackId="c" radius={[3, 3, 0, 0]}>
            {cascade.map((p, i) => <Cell key={i} fill={p.couleur} />)}
            {peuDePoints && (
              <LabelList
                dataKey="etiquette"
                position="top"
                style={{ fill: TEXTE, fontSize: 11 }}
              />
            )}
          </Bar>
        </BarChart>
      )
      break
    case 'barres_horizontales':
      contenu = (
        <BarChart data={donnees} layout="vertical" margin={{ top: 4, right: 56, left: 4, bottom: 4 }}>
          <CartesianGrid stroke="rgba(166,161,129,.15)" horizontal={false} />
          <XAxis type="number" {...axe} tickFormatter={fmt} />
          <YAxis type="category" dataKey="nom" {...axe} width={Math.min(180, 12 + 6.5 * Math.max(...g.libelles.map((l) => l.length)))} interval={0} />
          <Tooltip {...styleInfobulle} cursor={{ fill: 'rgba(245,243,236,.05)' }} formatter={(v) => fmtPrecis(v)} />
          {multi && <Legend wrapperStyle={{ color: TEXTE, fontSize: 12 }} />}
          {g.series.map((s, i) => (
            <Bar key={s.nom} dataKey={s.nom} fill={PALETTE[i % PALETTE.length]} radius={[0, 3, 3, 0]}>
              {!multi && peuDePoints && <LabelList dataKey={s.nom} position="right" formatter={(v: unknown) => fmt(v)} style={{ fill: TEXTE, fontSize: 11 }} />}
            </Bar>
          ))}
        </BarChart>
      )
      break
    case 'barres':
    case 'barres_empilees':
      contenu = (
        <BarChart data={donnees} margin={{ top: 22, right: 12, left: 4, bottom: 4 }}>
          <CartesianGrid stroke="rgba(166,161,129,.15)" vertical={false} />
          <XAxis {...axeX} />
          <YAxis {...axe} tickFormatter={fmt} width={64} />
          <Tooltip {...styleInfobulle} cursor={{ fill: 'rgba(245,243,236,.05)' }} formatter={(v) => fmtPrecis(v)} />
          {multi && <Legend wrapperStyle={{ color: TEXTE, fontSize: 12 }} />}
          {g.series.map((s, i) => (
            <Bar
              key={s.nom}
              dataKey={s.nom}
              stackId={g.type === 'barres_empilees' ? 'e' : undefined}
              fill={PALETTE[i % PALETTE.length]}
              radius={g.type === 'barres_empilees' && i < g.series.length - 1 ? 0 : [3, 3, 0, 0]}
            >
              {!multi && peuDePoints && <LabelList dataKey={s.nom} position="top" formatter={(v: unknown) => fmt(v)} style={{ fill: TEXTE, fontSize: 11 }} />}
            </Bar>
          ))}
        </BarChart>
      )
      break
    case 'courbes':
      contenu = (
        <LineChart data={donnees} margin={{ top: 16, right: 16, left: 4, bottom: 4 }}>
          <CartesianGrid stroke="rgba(166,161,129,.15)" vertical={false} />
          <XAxis {...axeX} />
          <YAxis {...axe} tickFormatter={fmt} width={64} />
          <Tooltip {...styleInfobulle} formatter={(v) => fmtPrecis(v)} />
          {multi && <Legend wrapperStyle={{ color: TEXTE, fontSize: 12 }} />}
          {g.series.map((s, i) => (
            <Line key={s.nom} type="monotone" dataKey={s.nom} stroke={PALETTE[i % PALETTE.length]} strokeWidth={2} dot={g.libelles.length <= 24 ? { r: 3 } : false} />
          ))}
        </LineChart>
      )
      break
    case 'aires':
      contenu = (
        <AreaChart data={donnees} margin={{ top: 16, right: 16, left: 4, bottom: 4 }}>
          <CartesianGrid stroke="rgba(166,161,129,.15)" vertical={false} />
          <XAxis {...axeX} />
          <YAxis {...axe} tickFormatter={fmt} width={64} />
          <Tooltip {...styleInfobulle} formatter={(v) => fmtPrecis(v)} />
          {multi && <Legend wrapperStyle={{ color: TEXTE, fontSize: 12 }} />}
          {g.series.map((s, i) => (
            <Area key={s.nom} type="monotone" dataKey={s.nom} stackId="a" stroke={PALETTE[i % PALETTE.length]} fill={PALETTE[i % PALETTE.length]} fillOpacity={0.35} />
          ))}
        </AreaChart>
      )
      break
    case 'camembert': {
      const serie = g.series[0]
      const parts = g.libelles.map((nom, i) => ({ nom, valeur: serie?.valeurs[i] ?? 0 }))
      const total = parts.reduce((a, p) => a + p.valeur, 0) || 1
      contenu = (
        <PieChart>
          <Tooltip {...styleInfobulle} formatter={(v) => `${fmtPrecis(v)} (${((Number(v) / total) * 100).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} %)`} />
          <Legend wrapperStyle={{ color: TEXTE, fontSize: 12 }} />
          <Pie
            data={parts}
            dataKey="valeur"
            nameKey="nom"
            innerRadius="45%"
            outerRadius="78%"
            paddingAngle={1.5}
            stroke={FOND}
            label={(p: { percent?: number }) => ((p.percent ?? 0) >= 0.04 ? `${((p.percent ?? 0) * 100).toFixed(0)} %` : '')}
            labelLine={false}
          >
            {parts.map((p, i) => <Cell key={p.nom} fill={PALETTE[i % PALETTE.length]} />)}
          </Pie>
        </PieChart>
      )
      break
    }
    default:
      return null
  }

  return (
    <div className="ast-graphique">
      <div className="ast-graphique-tete">
        <div className="ast-graphique-titre">{g.titre}</div>
        <div className="ast-carte-actions">
          {onAgrandir && <button onClick={onAgrandir} title="Agrandir">⤢</button>}
          <button onClick={() => exporterPng(ref.current, g.titre)} title="Télécharger en image PNG">⬇ PNG</button>
        </div>
      </div>
      {(g.axe_x || g.axe_y) && (
        <div className="ast-graphique-axes">{[g.axe_y && `↑ ${g.axe_y}`, g.axe_x && `→ ${g.axe_x}`].filter(Boolean).join('   ')}</div>
      )}
      <div ref={ref} style={{ width: '100%', height: hauteur }}>
        <ResponsiveContainer width="100%" height="100%">
          {contenu}
        </ResponsiveContainer>
      </div>
      {g.type === 'cascade' && (
        <div className="ast-graphique-legende">
          <span><i style={{ background: TOTAL }} />Total</span>
          <span><i style={{ background: HAUSSE }} />Hausse</span>
          <span><i style={{ background: BAISSE }} />Baisse</span>
        </div>
      )}
    </div>
  )
}
