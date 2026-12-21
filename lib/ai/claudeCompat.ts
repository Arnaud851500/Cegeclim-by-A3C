// ============================================================================
// lib/ai/claudeCompat.ts — Bascule des appels IA « texte » d'OpenAI vers Claude
// ----------------------------------------------------------------------------
// 18/12/2026 : décision d'Arnaud — le compagnon s'appuie sur l'API Claude ;
// OpenAI ne reste que pour la retranscription vocale (audio/transcriptions) et
// la synthèse vocale (audio/speech).
//
// fetchIA(url, init) remplace fetch() pour les appels
//   https://api.openai.com/v1/chat/completions
//   https://api.openai.com/v1/responses
// Quand ANTHROPIC_API_KEY est présente, la requête est traduite vers l'API
// Claude (messages) et la réponse est renvoyée AU FORMAT OPENAI (choices[] ou
// output_text / output[]), si bien que le code des routes, leurs prompts et
// leur lecture de la réponse restent inchangés. Sans clé Claude, ou pour toute
// autre URL, l'appel part tel quel vers OpenAI ; la voix (audio/transcriptions,
// audio/speech) part aussi telle quel vers OpenAI, consommation journalisée (21/12/2026) : aucune régression
// tant que la clé n'est pas posée sur Vercel.
//
// Traductions prises en charge :
//   - system / instructions → system ; messages user / assistant ;
//   - texte, images (data URL ou https) → blocs image ; PDF (input_file en
//     data URL) → bloc document ;
//   - response_format json_object / text.format json → consigne « JSON seul »
//     + extraction du premier objet JSON de la réponse ;
//   - max_tokens / max_completion_tokens / max_output_tokens → max_tokens.
// Modèle : CLAUDE_COMPAT_MODEL (défaut claude-sonnet-5-5), quel que soit le
// modèle OpenAI demandé.
// ============================================================================

/* eslint-disable @typescript-eslint/no-explicit-any -- corps de requête OpenAI de formes variées, traduits champ par champ */

import Anthropic from '@anthropic-ai/sdk'
import { coutTokens, dureeAudioSecondes, journaliserIA, sourceDepuisPile, TARIF_SYNTHESE_MILLION_CAR, TARIF_TRANSCRIPTION_MINUTE } from '@/lib/ai/usage'

const MODELE = process.env.CLAUDE_COMPAT_MODEL || 'claude-sonnet-5-5'
const TOKENS_DEFAUT = 8000
const TOKENS_MAX = 32000

type Bloc = Anthropic.ContentBlockParam

export function claudeActif() {
  return Boolean(process.env.ANTHROPIC_API_KEY)
}

let client: Anthropic | null = null
function claude() {
  if (!client) client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, maxRetries: 2 })
  return client
}

const TYPES_IMAGE = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'] as const

function blocImage(url: string): Bloc | null {
  if (!url) return null
  const m = url.match(/^data:([^;,]+);base64,([\s\S]*)$/)
  if (m) {
    const media = m[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : m[1].toLowerCase()
    if (media === 'application/pdf') return { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: m[2] } }
    if (!(TYPES_IMAGE as readonly string[]).includes(media)) return null
    return { type: 'image', source: { type: 'base64', media_type: media as (typeof TYPES_IMAGE)[number], data: m[2] } }
  }
  if (/^https?:\/\//.test(url)) return { type: 'image', source: { type: 'url', url } }
  return null
}

function blocFichier(p: any): Bloc | null {
  const data = String(p?.file_data || '')
  const m = data.match(/^data:([^;,]+);base64,([\s\S]*)$/)
  if (m && m[1].toLowerCase() === 'application/pdf') {
    return { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: m[2] }, title: p?.filename || undefined }
  }
  if (m && m[1].toLowerCase().startsWith('text/')) {
    return { type: 'text', text: Buffer.from(m[2], 'base64').toString('utf8') }
  }
  if (typeof p?.file_url === 'string' && /^https?:\/\//.test(p.file_url)) {
    return { type: 'document', source: { type: 'url', url: p.file_url } }
  }
  return null
}

function blocsDepuisContenu(contenu: any): Bloc[] {
  if (typeof contenu === 'string') return contenu ? [{ type: 'text', text: contenu }] : []
  if (!Array.isArray(contenu)) return []
  const out: Bloc[] = []
  for (const p of contenu) {
    if (!p) continue
    if (typeof p === 'string') out.push({ type: 'text', text: p })
    else if (p.type === 'text' || p.type === 'input_text' || p.type === 'output_text') {
      if (p.text) out.push({ type: 'text', text: String(p.text) })
    } else if (p.type === 'image_url') {
      const b = blocImage(typeof p.image_url === 'string' ? p.image_url : p.image_url?.url)
      if (b) out.push(b)
    } else if (p.type === 'input_image') {
      const b = blocImage(typeof p.image_url === 'string' ? p.image_url : p.image_url?.url)
      if (b) out.push(b)
    } else if (p.type === 'input_file' || p.type === 'file') {
      const b = blocFichier(p.file || p)
      if (b) out.push(b)
    }
  }
  return out
}

function ajouterMessage(messages: Anthropic.MessageParam[], role: 'user' | 'assistant', blocs: Bloc[]) {
  if (!blocs.length) return
  const dernier = messages[messages.length - 1]
  if (dernier && dernier.role === role) {
    dernier.content = [...(Array.isArray(dernier.content) ? dernier.content : [{ type: 'text', text: dernier.content } as Bloc]), ...blocs]
  } else {
    messages.push({ role, content: blocs })
  }
}

function demandeJson(corps: any) {
  const rf = corps?.response_format?.type
  const tf = corps?.text?.format?.type
  return rf === 'json_object' || rf === 'json_schema' || tf === 'json_object' || tf === 'json_schema'
}

const CONSIGNE_JSON =
  "Réponds uniquement avec un objet JSON valide (RFC 8259), sans texte avant ni après et sans bloc de code ```."

/** Isole l'objet JSON d'une réponse (retire d'éventuels ``` ou un préambule). */
function nettoyerJson(texte: string) {
  const t = texte.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim()
  if (t.startsWith('{') || t.startsWith('[')) return t
  const debut = t.indexOf('{')
  const fin = t.lastIndexOf('}')
  return debut >= 0 && fin > debut ? t.slice(debut, fin + 1) : t
}

export function traduire(chemin: 'chat' | 'responses', corps: any) {
  const systemes: string[] = []
  const messages: Anthropic.MessageParam[] = []

  if (chemin === 'chat') {
    for (const m of Array.isArray(corps?.messages) ? corps.messages : []) {
      if (m?.role === 'system' || m?.role === 'developer') {
        const t = blocsDepuisContenu(m.content).filter((b): b is Anthropic.TextBlockParam => b.type === 'text').map((b) => b.text).join('\n')
        if (t) systemes.push(t)
      } else ajouterMessage(messages, m?.role === 'assistant' ? 'assistant' : 'user', blocsDepuisContenu(m?.content))
    }
  } else {
    if (typeof corps?.instructions === 'string' && corps.instructions.trim()) systemes.push(corps.instructions)
    const input = corps?.input
    if (typeof input === 'string') ajouterMessage(messages, 'user', blocsDepuisContenu(input))
    else if (Array.isArray(input)) {
      for (const m of input) {
        if (m?.role === 'system' || m?.role === 'developer') {
          const t = blocsDepuisContenu(m.content).filter((b): b is Anthropic.TextBlockParam => b.type === 'text').map((b) => b.text).join('\n')
          if (t) systemes.push(t)
        } else if (m?.role) ajouterMessage(messages, m.role === 'assistant' ? 'assistant' : 'user', blocsDepuisContenu(m.content))
        else ajouterMessage(messages, 'user', blocsDepuisContenu([m]))
      }
    }
  }

  while (messages.length && messages[0].role !== 'user') messages.shift()
  if (!messages.length) messages.push({ role: 'user', content: [{ type: 'text', text: '(vide)' }] })

  const json = demandeJson(corps)
  if (json) {
    systemes.push(CONSIGNE_JSON)
    const schema = corps?.response_format?.json_schema?.schema || corps?.text?.format?.schema
    if (schema) systemes.push(`Schéma attendu :\n${JSON.stringify(schema)}`)
  }

  const demandes = Number(corps?.max_tokens || corps?.max_completion_tokens || corps?.max_output_tokens) || TOKENS_DEFAUT
  return {
    json,
    params: {
      model: MODELE,
      max_tokens: Math.min(Math.max(demandes, 256), TOKENS_MAX),
      ...(systemes.length ? { system: systemes.join('\n\n') } : {}),
      messages,
    } satisfies Anthropic.MessageCreateParamsNonStreaming,
  }
}

function reponseJson(status: number, corps: unknown) {
  return new Response(JSON.stringify(corps), { status, headers: { 'Content-Type': 'application/json' } })
}

/**
 * Remplace fetch() pour les appels OpenAI « texte ». Voir l'en-tête du fichier.
 */
export async function fetchIA(url: string, init?: RequestInit, sourceAppel?: string): Promise<Response> {
  // 21/12/2026 : chaque appel est noté dans ia_usage (écran Admin « Consommation IA ») ;
  // la fonctionnalité est passée par la route (la pile d'appels ne la donne pas en production)
  const source = sourceAppel || sourceDepuisPile()
  const debut = Date.now()
  if (url.includes('/v1/audio/transcriptions') || url.includes('/v1/audio/speech')) return fetchAudioJournalise(url, init, source, debut)

  const chemin = url.includes('/v1/chat/completions') ? 'chat' : url.includes('/v1/responses') ? 'responses' : null
  if (!chemin || !claudeActif()) {
    const res = await fetch(url, init)
    if (chemin) void journaliserReponseOpenAI(res.clone(), source, debut)
    return res
  }

  let corps: any = null
  try {
    corps = typeof init?.body === 'string' ? JSON.parse(init.body) : null
  } catch {
    corps = null
  }
  if (!corps) return fetch(url, init)

  const { json, params } = traduire(chemin, corps)
  try {
    // flux côté serveur : évite les coupures sur les réponses longues
    const message = await claude().messages.stream(params).finalMessage()
    let texte = message.content
      .filter((b): b is Anthropic.TextBlock => b.type === 'text')
      .map((b) => b.text)
      .join('')
    if (json) texte = nettoyerJson(texte)
    const usage = { prompt_tokens: message.usage.input_tokens, completion_tokens: message.usage.output_tokens }
    const lecture = message.usage.cache_read_input_tokens || 0
    const ecriture = message.usage.cache_creation_input_tokens || 0
    void journaliserIA({
      fournisseur: 'anthropic',
      source,
      modele: message.model,
      tokens_entree: usage.prompt_tokens,
      tokens_sortie: usage.completion_tokens,
      tokens_cache_lecture: lecture,
      tokens_cache_ecriture: ecriture,
      cout_usd: coutTokens(message.model, { entree: usage.prompt_tokens, sortie: usage.completion_tokens, lecture, ecriture }),
      duree_ms: Date.now() - debut,
    })

    if (chemin === 'chat') {
      return reponseJson(200, {
        id: message.id,
        object: 'chat.completion',
        model: message.model,
        choices: [{ index: 0, message: { role: 'assistant', content: texte }, finish_reason: message.stop_reason === 'max_tokens' ? 'length' : 'stop' }],
        usage: { ...usage, total_tokens: usage.prompt_tokens + usage.completion_tokens },
        fournisseur: 'claude',
      })
    }
    return reponseJson(200, {
      id: message.id,
      object: 'response',
      model: message.model,
      status: message.stop_reason === 'max_tokens' ? 'incomplete' : 'completed',
      output_text: texte,
      output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: texte }] }],
      usage: { input_tokens: usage.prompt_tokens, output_tokens: usage.completion_tokens },
      fournisseur: 'claude',
    })
  } catch (e) {
    const status = e instanceof Anthropic.APIError && e.status ? e.status : 502
    const message = e instanceof Error ? e.message : String(e)
    void journaliserIA({ fournisseur: 'anthropic', source, modele: params.model, ok: false, duree_ms: Date.now() - debut })
    return reponseJson(status, { error: { message: `API Claude : ${message}`, code: status === 429 ? 'rate_limit' : 'claude_error' } })
  }
}

/** Réponse OpenAI texte (repli sans clé Claude) : tokens lus dans usage. */
async function journaliserReponseOpenAI(res: Response, source: string, debut: number) {
  try {
    const j: any = await res.json()
    const entree = Number(j?.usage?.prompt_tokens ?? j?.usage?.input_tokens) || 0
    const sortie = Number(j?.usage?.completion_tokens ?? j?.usage?.output_tokens) || 0
    const lecture = Number(j?.usage?.prompt_tokens_details?.cached_tokens ?? j?.usage?.input_tokens_details?.cached_tokens) || 0
    await journaliserIA({
      fournisseur: 'openai',
      source,
      modele: j?.model || null,
      tokens_entree: entree - lecture,
      tokens_sortie: sortie,
      tokens_cache_lecture: lecture,
      cout_usd: coutTokens(j?.model, { entree: entree - lecture, sortie, lecture }),
      duree_ms: Date.now() - debut,
      ok: res.ok,
    })
  } catch {
    /* rien */
  }
}

/** Voix OpenAI (transcription, synthèse) : appel inchangé, consommation notée. */
async function fetchAudioJournalise(url: string, init: RequestInit | undefined, source: string, debut: number) {
  const transcription = url.includes('/v1/audio/transcriptions')
  let modele: string | null = null
  let secondes: number | null = null
  let caracteres: number | null = null
  try {
    if (transcription && init?.body instanceof FormData) {
      modele = String(init.body.get('model') || '') || null
      const fichier = init.body.get('file')
      if (fichier && typeof fichier !== 'string') secondes = dureeAudioSecondes(await fichier.arrayBuffer(), fichier.size)
    } else if (!transcription && typeof init?.body === 'string') {
      const c = JSON.parse(init.body)
      modele = c?.model || null
      caracteres = String(c?.input || '').length
    }
  } catch {
    /* estimation impossible : l'appel part quand même */
  }
  const res = await fetch(url, init)
  void journaliserIA({
    fournisseur: 'openai',
    source,
    modele,
    audio_secondes: secondes === null ? null : Math.round(secondes * 10) / 10,
    caracteres,
    cout_usd: transcription
      ? secondes === null ? null : (secondes / 60) * TARIF_TRANSCRIPTION_MINUTE
      : caracteres === null ? null : (caracteres / 1e6) * TARIF_SYNTHESE_MILLION_CAR,
    duree_ms: Date.now() - debut,
    ok: res.ok,
  })
  return res
}
