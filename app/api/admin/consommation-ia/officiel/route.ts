// ============================================================================
// app/api/admin/consommation-ia/officiel/route.ts — relevés officiels (21/12/2026)
// ----------------------------------------------------------------------------
// GET ?jours=30 → { anthropic, openai } lus directement chez les fournisseurs,
// pour comparer avec le journal du compagnon (table ia_usage) :
//   - Anthropic : Usage API (organizations/usage_report/messages, par jour et
//     par modèle) — clé ANTHROPIC_ADMIN_KEY (sk-ant-admin…, organisation
//     Claude Console requise) ; coût calculé au tarif public (lib/ai/usage).
//   - OpenAI : Costs API (organization/costs, par jour) — clé OPENAI_ADMIN_KEY.
// Sans clé d'administration, la section renvoie { configure: false }.
// Accès : administrateurs du compagnon (peut_voir_consommation_ia).
// ============================================================================

import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { coutTokens } from '@/lib/ai/usage'

export const runtime = 'nodejs'
export const maxDuration = 60

async function estAdmin(req: NextRequest) {
  const auth = req.headers.get('authorization') || ''
  if (!auth.toLowerCase().startsWith('bearer ')) return false
  const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    global: { headers: { Authorization: auth } },
    auth: { persistSession: false },
  })
  const { data } = await sb.rpc('peut_voir_consommation_ia')
  return data === true
}

type JourModele = { jour: string; modele: string; tokens_entree: number; tokens_sortie: number; tokens_cache_lecture: number; tokens_cache_ecriture: number; cout_usd: number }

async function anthropicOfficiel(jours: number) {
  const cle = process.env.ANTHROPIC_ADMIN_KEY
  if (!cle) return { configure: false }
  const debut = new Date()
  debut.setUTCHours(0, 0, 0, 0)
  debut.setUTCDate(debut.getUTCDate() - (jours - 1))
  const lignes: JourModele[] = []
  let page: string | null = null
  for (let i = 0; i < 10; i++) {
    const p = new URLSearchParams({ starting_at: debut.toISOString(), bucket_width: '1d', limit: '31' })
    p.append('group_by[]', 'model')
    if (page) p.set('page', page)
    const res = await fetch(`https://api.anthropic.com/v1/organizations/usage_report/messages?${p}`, {
      headers: { 'x-api-key': cle, 'anthropic-version': '2023-06-01', 'User-Agent': 'CompagnonCEGECLIM/1.0' },
      cache: 'no-store',
    })
    if (!res.ok) return { configure: true, erreur: `Anthropic ${res.status} : ${(await res.text()).slice(0, 300)}` }
    const j = await res.json()
    for (const b of j.data || []) {
      for (const r of b.results || []) {
        const ecriture = (r.cache_creation?.ephemeral_5m_input_tokens || 0) + (r.cache_creation?.ephemeral_1h_input_tokens || 0)
        const l = {
          jour: String(b.starting_at).slice(0, 10),
          modele: r.model || '?',
          tokens_entree: r.uncached_input_tokens || 0,
          tokens_sortie: r.output_tokens || 0,
          tokens_cache_lecture: r.cache_read_input_tokens || 0,
          tokens_cache_ecriture: ecriture,
          cout_usd: 0,
        }
        l.cout_usd = coutTokens(l.modele, { entree: l.tokens_entree, sortie: l.tokens_sortie, lecture: l.tokens_cache_lecture, ecriture }) || 0
        if (l.tokens_entree + l.tokens_sortie + l.tokens_cache_lecture + ecriture > 0) lignes.push(l)
      }
    }
    if (!j.has_more || !j.next_page) break
    page = j.next_page
  }
  return { configure: true, lignes }
}

async function openaiOfficiel(jours: number) {
  const cle = process.env.OPENAI_ADMIN_KEY
  if (!cle) return { configure: false }
  const debut = Math.floor(Date.now() / 1000) - jours * 86400
  const res = await fetch(`https://api.openai.com/v1/organization/costs?start_time=${debut}&bucket_width=1d&limit=${Math.min(jours, 180)}`, {
    headers: { Authorization: `Bearer ${cle}` },
    cache: 'no-store',
  })
  if (!res.ok) return { configure: true, erreur: `OpenAI ${res.status} : ${(await res.text()).slice(0, 300)}` }
  const j = await res.json()
  const lignes = (j.data || []).map((b: { start_time: number; results?: { amount?: { value?: number } }[] }) => ({
    jour: new Date(b.start_time * 1000).toISOString().slice(0, 10),
    cout_usd: (b.results || []).reduce((s, r) => s + Number(r.amount?.value || 0), 0),
  }))
  return { configure: true, lignes }
}

export async function GET(req: NextRequest) {
  if (!(await estAdmin(req))) return NextResponse.json({ error: 'Accès réservé aux administrateurs.' }, { status: 403 })
  const jours = Math.min(Math.max(Number(req.nextUrl.searchParams.get('jours')) || 30, 1), 90)
  const [anthropic, openai] = await Promise.all([
    anthropicOfficiel(jours).catch((e) => ({ configure: true, erreur: String(e?.message || e) })),
    openaiOfficiel(jours).catch((e) => ({ configure: true, erreur: String(e?.message || e) })),
  ])
  return NextResponse.json({ anthropic, openai })
}
