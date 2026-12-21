'use client'

// ============================================================================
// app/admin/consommation-ia/page.tsx — Consommation IA (21/12/2026)
// ----------------------------------------------------------------------------
// Demande d'Arnaud : retrouver dans le bloc Admin la vision « Utilisation » de
// la console Claude (clé API Compagnon), en y ajoutant l'API OpenAI de la voix.
//   - Journal du compagnon (table ia_usage, RPC get_consommation_ia) : chaque
//     appel Claude (assistant, routes migrées) et OpenAI (transcription,
//     synthèse vocale), avec tokens, cache, minutes d'audio, caractères lus et
//     coût estimé au tarif public (lib/ai/usage.ts).
//   - Relevé officiel (/api/admin/consommation-ia/officiel) quand les clés
//     d'administration ANTHROPIC_ADMIN_KEY / OPENAI_ADMIN_KEY sont posées.
// Graphique empilé par jour et par modèle (tokens ou coût), tableaux par
// fonctionnalité, par modèle et par utilisateur.
// Droit : can_autorisation (contrôlé aussi en base).
// ============================================================================

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { supabase } from '@/lib/supabaseClient'

type Totaux = {
  appels: number; tokens_entree: number; tokens_sortie: number; audio_minutes: number; caracteres: number
  cout_usd: number; cout_anthropic_usd: number; cout_openai_usd: number
}
type ParJour = { jour: string; fournisseur: string; modele: string; tokens: number; cout_usd: number; appels: number }
type ParSource = { source: string; fournisseur: string; appels: number; tokens_entree: number; tokens_sortie: number; audio_minutes: number; caracteres: number; cout_usd: number; erreurs: number }
type ParModele = { modele: string; fournisseur: string; appels: number; tokens_entree: number; tokens_cache_lecture: number; tokens_cache_ecriture: number; tokens_sortie: number; cout_usd: number }
type Donnees = { depuis: string; totaux: Totaux; par_jour: ParJour[]; par_source: ParSource[]; par_modele: ParModele[]; par_utilisateur: { email: string; appels: number; cout_usd: number }[] }
type Officiel = {
  anthropic: { configure: boolean; erreur?: string; lignes?: { jour: string; modele: string; tokens_entree: number; tokens_sortie: number; tokens_cache_lecture: number; tokens_cache_ecriture: number; cout_usd: number }[] }
  openai: { configure: boolean; erreur?: string; lignes?: { jour: string; cout_usd: number }[] }
}

const COULEURS: Record<string, string> = {
  'claude-haiku-5-5': '#3B7DDD',
  'claude-sonnet-5-5': '#E07A3F',
  'claude-opus-5-5': '#4FB38E',
  'gpt-4o-mini-transcribe': '#7A5EA8',
  'tts-1': '#C1683C',
}
const AUTRES = ['#A6A181', '#1F7A8C', '#8C3B5E', '#4F6D2E', '#3D5A99']

const LIB_MODELE: Record<string, string> = {
  'claude-haiku-5-5': 'Haiku 5.5 (Léger)',
  'claude-sonnet-5-5': 'Sonnet 5.5 (Rapide)',
  'claude-opus-5-5': 'Opus 5.5 (Approfondi)',
  'gpt-4o-mini-transcribe': 'OpenAI transcription',
  'tts-1': 'OpenAI synthèse vocale',
}
const LIB_SOURCE: Record<string, string> = {
  assistant: 'Assistant du compagnon',
  'atelier-ai/transcribe': 'Voix : transcription (micro)',
  'atelier-ai/speak': 'Voix : lecture des réponses',
  'atelier-ai/voice-report': 'Comptes rendus dictés',
  'atelier-ai/voice-report/confirm': 'Comptes rendus dictés (confirmation)',
  'atelier-ai': 'Atelier IA (mobile)',
  'atelier-ai-db': 'Atelier IA (données)',
  'atelier-ai-db/interpret': 'Atelier IA (interprétation)',
  'actualites/assistant': 'Fil d’actualité : rédaction',
  'stock/inventaire/lire-feuille': 'Inventaire : lecture des feuilles',
  'stock/tarifs/extraire': 'Tarifs fournisseurs : extraction',
}
const libSource = (s: string) =>
  LIB_SOURCE[s] || (s.startsWith('financement/') ? 'Financement CEE : contrôle des pièces' : s.startsWith('quand-livrer') ? 'Quand puis-je livrer : photo' : s.startsWith('stock/transferts') ? 'Contrôle des transferts : lecture' : s)
const libModele = (m: string) => LIB_MODELE[m] || m

const fmtNum = (v: number) => Number(v || 0).toLocaleString('fr-FR', { maximumFractionDigits: 0 })
const fmtUsd = (v: number) => `${Number(v || 0).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} $`
const fmtJour = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })

async function jeton() {
  const { data } = await supabase.auth.getSession()
  return data.session?.access_token || ''
}

export default function ConsommationIaPage() {
  const [jours, setJours] = useState(30)
  const [d, setD] = useState<Donnees | null>(null)
  const [officiel, setOfficiel] = useState<Officiel | null>(null)
  const [erreur, setErreur] = useState<string | null>(null)
  const [chargement, setChargement] = useState(true)
  const [mesure, setMesure] = useState<'tokens' | 'cout'>('tokens')
  const [fournisseurF, setFournisseurF] = useState<'' | 'anthropic' | 'openai'>('')

  const charger = useCallback(async () => {
    setChargement(true)
    setErreur(null)
    const { data, error } = await supabase.rpc('get_consommation_ia', { p_jours: jours })
    if (error) setErreur(error.message)
    else setD(data as Donnees)
    setChargement(false)
    try {
      const res = await fetch(`/api/admin/consommation-ia/officiel?jours=${jours}`, { headers: { Authorization: `Bearer ${await jeton()}` } })
      if (res.ok) setOfficiel(await res.json())
    } catch {
      /* relevé officiel facultatif */
    }
  }, [jours])
  useEffect(() => {
    const t = window.setTimeout(() => void charger(), 0)
    return () => window.clearTimeout(t)
  }, [charger])

  // Graphique : une barre par jour, empilée par modèle
  const { donneesGraphe, modeles } = useMemo(() => {
    const lignes = (d?.par_jour || []).filter((l) => !fournisseurF || l.fournisseur === fournisseurF)
    const mods = [...new Set(lignes.map((l) => l.modele))]
    const debut = d ? new Date(d.depuis) : new Date()
    const res: Record<string, string | number>[] = []
    for (let i = 0; i < jours; i++) {
      const x = new Date(debut)
      x.setDate(x.getDate() + i)
      const iso = `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`
      const row: Record<string, string | number> = { jour: iso }
      for (const m of mods) {
        const l = lignes.find((y) => y.jour === iso && y.modele === m)
        row[m] = l ? (mesure === 'tokens' ? l.tokens : Number(l.cout_usd)) : 0
      }
      res.push(row)
    }
    return { donneesGraphe: res, modeles: mods }
  }, [d, jours, mesure, fournisseurF])

  const couleur = (m: string, i: number) => COULEURS[m] || AUTRES[i % AUTRES.length]
  const t = d?.totaux

  const offAnthropic = useMemo(() => {
    const l = officiel?.anthropic?.lignes || []
    return {
      entree: l.reduce((s, x) => s + x.tokens_entree + x.tokens_cache_lecture + x.tokens_cache_ecriture, 0),
      sortie: l.reduce((s, x) => s + x.tokens_sortie, 0),
      cout: l.reduce((s, x) => s + x.cout_usd, 0),
    }
  }, [officiel])
  const offOpenai = useMemo(() => (officiel?.openai?.lignes || []).reduce((s, x) => s + x.cout_usd, 0), [officiel])

  const carte = 'rounded-xl border border-[#E5E1D8] bg-white px-4 py-3'
  const th = 'px-2 py-1.5 text-left text-[10.5px] font-bold uppercase tracking-wide text-[#8A8474]'
  const td = 'px-2 py-1.5 text-[12.5px] border-t border-[#F0ECE3]'

  return (
    <main className="min-h-screen bg-[#F4F3F0] px-4 py-3 text-[#111820]" style={{ fontFeatureSettings: '"tnum"' }}>
      <div className="mx-auto max-w-[1500px] space-y-3">
        <section className={`${carte} flex flex-wrap items-center justify-between gap-3`}>
          <div>
            <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#B4761A]">CEGECLIM — Admin</p>
            <h1 className="text-[20px] font-bold leading-tight">Consommation IA — Claude et OpenAI (voix)</h1>
            <p className="text-[11.5px] text-[#8A8474]">
              Journal de chaque appel du compagnon · coûts estimés au tarif public des API · heure de Paris
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex rounded-lg border border-[#E5E1D8] bg-[#F4F3F0] p-0.5 text-[12.5px] font-bold">
              {[7, 30, 90].map((j) => (
                <button key={j} type="button" onClick={() => setJours(j)} className={`rounded-md px-3 py-1 ${jours === j ? 'bg-white shadow-sm' : 'text-[#8A8474]'}`}>
                  {j} jours
                </button>
              ))}
            </div>
            <div className="flex rounded-lg border border-[#E5E1D8] bg-[#F4F3F0] p-0.5 text-[12.5px] font-bold">
              {([['', 'Tout'], ['anthropic', 'Claude'], ['openai', 'OpenAI voix']] as ['' | 'anthropic' | 'openai', string][]).map(([k, l]) => (
                <button key={k} type="button" onClick={() => setFournisseurF(k)} className={`rounded-md px-3 py-1 ${fournisseurF === k ? 'bg-white shadow-sm' : 'text-[#8A8474]'}`}>
                  {l}
                </button>
              ))}
            </div>
            <button type="button" onClick={() => void charger()} disabled={chargement} className="h-9 rounded-lg border border-[#E5E1D8] bg-white px-3 text-[14px] font-bold disabled:opacity-50">
              {chargement ? '…' : '↻'}
            </button>
          </div>
        </section>

        {erreur && <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[12.5px] font-semibold text-red-800">{erreur}</div>}

        {t && (
          <section className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            <div className={carte}>
              <div className="text-[11.5px] text-[#8A8474]">Coût total estimé</div>
              <div className="text-[24px] font-bold">{fmtUsd(t.cout_usd)}</div>
              <div className="text-[11px] text-[#8A8474]">{fmtNum(t.appels)} appels</div>
            </div>
            <div className={carte}>
              <div className="text-[11.5px] text-[#8A8474]">dont Claude</div>
              <div className="text-[24px] font-bold text-[#3B7DDD]">{fmtUsd(t.cout_anthropic_usd)}</div>
            </div>
            <div className={carte}>
              <div className="text-[11.5px] text-[#8A8474]">dont OpenAI (voix)</div>
              <div className="text-[24px] font-bold text-[#7A5EA8]">{fmtUsd(t.cout_openai_usd)}</div>
            </div>
            <div className={carte}>
              <div className="text-[11.5px] text-[#8A8474]">Tokens en entrée</div>
              <div className="text-[24px] font-bold">{fmtNum(t.tokens_entree)}</div>
            </div>
            <div className={carte}>
              <div className="text-[11.5px] text-[#8A8474]">Tokens en sortie</div>
              <div className="text-[24px] font-bold">{fmtNum(t.tokens_sortie)}</div>
            </div>
            <div className={carte}>
              <div className="text-[11.5px] text-[#8A8474]">Voix</div>
              <div className="text-[18px] font-bold">{t.audio_minutes.toLocaleString('fr-FR')} min écoutées</div>
              <div className="text-[12px] font-semibold text-[#5E5A50]">{fmtNum(t.caracteres)} caractères lus</div>
            </div>
          </section>
        )}

        {d && (
          <section className={carte}>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-[15px] font-bold">Utilisation par jour</div>
                <div className="text-[11.5px] text-[#8A8474]">empilée par modèle</div>
              </div>
              <div className="flex rounded-lg border border-[#E5E1D8] bg-[#F4F3F0] p-0.5 text-[12px] font-bold">
                {([['tokens', 'Tokens'], ['cout', 'Coût $']] as ['tokens' | 'cout', string][]).map(([k, l]) => (
                  <button key={k} type="button" onClick={() => setMesure(k)} className={`rounded-md px-3 py-1 ${mesure === k ? 'bg-white shadow-sm' : 'text-[#8A8474]'}`}>
                    {l}
                  </button>
                ))}
              </div>
            </div>
            <div style={{ height: 320 }}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={donneesGraphe} margin={{ top: 8, right: 8, left: 8, bottom: 0 }}>
                  <CartesianGrid vertical={false} stroke="#EEEAE1" />
                  <XAxis dataKey="jour" tickFormatter={fmtJour} tick={{ fontSize: 11, fill: '#8A8474' }} interval="preserveStartEnd" minTickGap={24} />
                  <YAxis
                    tick={{ fontSize: 11, fill: '#8A8474' }}
                    tickFormatter={(v: number) => (mesure === 'cout' ? `${v.toLocaleString('fr-FR')} $` : v >= 1e6 ? `${(v / 1e6).toLocaleString('fr-FR')} M` : v >= 1e3 ? `${Math.round(v / 1e3)} k` : String(v))}
                    width={60}
                  />
                  <Tooltip
                    labelFormatter={(l) => fmtJour(String(l))}
                    formatter={(v, n) => [mesure === 'cout' ? fmtUsd(Number(v)) : fmtNum(Number(v)), libModele(String(n))]}
                  />
                  <Legend formatter={(v) => libModele(String(v))} wrapperStyle={{ fontSize: 12 }} />
                  {modeles.map((m, i) => (
                    <Bar key={m} dataKey={m} stackId="a" fill={couleur(m, i)} radius={i === modeles.length - 1 ? [3, 3, 0, 0] : 0} />
                  ))}
                </BarChart>
              </ResponsiveContainer>
            </div>
          </section>
        )}

        {d && (
          <div className="grid gap-3 xl:grid-cols-2">
            <section className={carte}>
              <div className="mb-1 text-[15px] font-bold">Par fonctionnalité</div>
              <table className="w-full border-collapse">
                <thead>
                  <tr>
                    <th className={th}>Fonctionnalité</th>
                    <th className={`${th} text-right`}>Appels</th>
                    <th className={`${th} text-right`}>Volume</th>
                    <th className={`${th} text-right`}>Coût</th>
                  </tr>
                </thead>
                <tbody>
                  {d.par_source.filter((s) => !fournisseurF || s.fournisseur === fournisseurF).map((s) => (
                    <tr key={`${s.source}-${s.fournisseur}`}>
                      <td className={td}>
                        <span className={`mr-1.5 inline-block h-2 w-2 rounded-full ${s.fournisseur === 'openai' ? 'bg-[#7A5EA8]' : 'bg-[#3B7DDD]'}`} />
                        {libSource(s.source)}
                        {s.erreurs > 0 && <span className="ml-1.5 text-[11px] font-bold text-[#C1683C]">{s.erreurs} échec(s)</span>}
                      </td>
                      <td className={`${td} text-right`}>{fmtNum(s.appels)}</td>
                      <td className={`${td} text-right text-[#5E5A50]`}>
                        {s.audio_minutes > 0
                          ? `${s.audio_minutes.toLocaleString('fr-FR')} min`
                          : s.caracteres > 0
                            ? `${fmtNum(s.caracteres)} car.`
                            : `${fmtNum(s.tokens_entree)} / ${fmtNum(s.tokens_sortie)} tok.`}
                      </td>
                      <td className={`${td} text-right font-bold`}>{fmtUsd(s.cout_usd)}</td>
                    </tr>
                  ))}
                  {d.par_source.length === 0 && (
                    <tr>
                      <td colSpan={4} className={`${td} text-center text-[#8A8474]`}>Aucun appel sur la période.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </section>

            <section className={carte}>
              <div className="mb-1 text-[15px] font-bold">Par modèle</div>
              <table className="w-full border-collapse">
                <thead>
                  <tr>
                    <th className={th}>Modèle</th>
                    <th className={`${th} text-right`}>Entrée</th>
                    <th className={`${th} text-right`}>Cache lu</th>
                    <th className={`${th} text-right`}>Cache écrit</th>
                    <th className={`${th} text-right`}>Sortie</th>
                    <th className={`${th} text-right`}>Coût</th>
                  </tr>
                </thead>
                <tbody>
                  {d.par_modele.filter((m) => !fournisseurF || m.fournisseur === fournisseurF).map((m, i) => (
                    <tr key={m.modele}>
                      <td className={td}>
                        <span className="mr-1.5 inline-block h-2.5 w-2.5 rounded-sm" style={{ background: couleur(m.modele, i) }} />
                        {libModele(m.modele)}
                      </td>
                      <td className={`${td} text-right`}>{fmtNum(m.tokens_entree)}</td>
                      <td className={`${td} text-right`}>{fmtNum(m.tokens_cache_lecture)}</td>
                      <td className={`${td} text-right`}>{fmtNum(m.tokens_cache_ecriture)}</td>
                      <td className={`${td} text-right`}>{fmtNum(m.tokens_sortie)}</td>
                      <td className={`${td} text-right font-bold`}>{fmtUsd(m.cout_usd)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {d.par_utilisateur.length > 0 && (
                <>
                  <div className="mb-1 mt-4 text-[15px] font-bold">Assistant : par utilisateur</div>
                  <table className="w-full border-collapse">
                    <tbody>
                      {d.par_utilisateur.map((u) => (
                        <tr key={u.email}>
                          <td className={td}>{u.email}</td>
                          <td className={`${td} text-right`}>{fmtNum(u.appels)} questions</td>
                          <td className={`${td} text-right font-bold`}>{fmtUsd(u.cout_usd)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </>
              )}
            </section>
          </div>
        )}

        <section className={carte}>
          <div className="mb-1 text-[15px] font-bold">Relevés officiels des fournisseurs</div>
          <div className="grid gap-3 md:grid-cols-2 text-[12.5px]">
            <div>
              <div className="font-bold">Claude (Anthropic)</div>
              {!officiel ? (
                <div className="text-[#8A8474]">Chargement…</div>
              ) : !officiel.anthropic.configure ? (
                <div className="text-[#5E5A50]">
                  Non branché : ajouter sur Vercel une clé d’administration <code>ANTHROPIC_ADMIN_KEY</code> (créée dans la console Claude, réservée aux
                  organisations). En attendant, le relevé officiel reste visible dans la console, page Utilisation.
                </div>
              ) : officiel.anthropic.erreur ? (
                <div className="text-[#C1683C]">{officiel.anthropic.erreur}</div>
              ) : (
                <div>
                  {fmtNum(offAnthropic.entree)} tokens en entrée · {fmtNum(offAnthropic.sortie)} en sortie · {fmtUsd(offAnthropic.cout)} au tarif public
                  {t && (
                    <span className="block text-[11.5px] text-[#8A8474]">
                      Journal du compagnon : {fmtNum(t.tokens_entree)} / {fmtNum(t.tokens_sortie)} tokens (voix exclue)
                    </span>
                  )}
                </div>
              )}
            </div>
            <div>
              <div className="font-bold">OpenAI (voix)</div>
              {!officiel ? (
                <div className="text-[#8A8474]">Chargement…</div>
              ) : !officiel.openai.configure ? (
                <div className="text-[#5E5A50]">
                  Non branché : ajouter sur Vercel une clé d’administration <code>OPENAI_ADMIN_KEY</code> (OpenAI, Organization → Admin keys) pour
                  afficher la facture réelle. Les montants ci-dessus sont estimés : 0,003 $ par minute transcrite, 15 $ par million de caractères lus.
                </div>
              ) : officiel.openai.erreur ? (
                <div className="text-[#C1683C]">{officiel.openai.erreur}</div>
              ) : (
                <div>
                  {fmtUsd(offOpenai)} facturés sur la période (toutes utilisations de l’organisation OpenAI)
                </div>
              )}
            </div>
          </div>
        </section>

        <p className="px-1 text-[11px] text-[#8A8474]">
          Le journal démarre le 18/12/2026 pour l’assistant et le 21/12/2026 pour les autres écrans et la voix. Tarifs utilisés ($ par million de tokens,
          entrée / sortie) : Haiku 0,10 / 0,50 · Sonnet 2 / 10 · Opus 4 / 20 ; lecture du cache à 10 % du prix d’entrée.
        </p>
      </div>
    </main>
  )
}
