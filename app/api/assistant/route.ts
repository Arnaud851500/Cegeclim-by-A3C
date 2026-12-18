// ============================================================================
// app/api/assistant/route.ts — Assistant Claude du compagnon (18/12/2026)
// ----------------------------------------------------------------------------
// GET  : état (clé API configurée, modèle, nb de fiches mémoire, conversations
//        récentes) — synchronise la mémoire embarquée si besoin.
// POST : une question → réponse en flux NDJSON (une ligne JSON par événement) :
//          {t:'conv', id}                         conversation créée / reprise
//          {t:'texte', d}                         morceau de réponse
//          {t:'outil_debut', id, nom, titre, sql} outil lancé (requête, mémoire…)
//          {t:'outil_fin', id, resume, erreur, tableau?}
//          {t:'fin', duree_ms, tokens_entree, tokens_sortie}
//          {t:'erreur', message}
//        Boucle d'outils côté serveur (API Anthropic, modèle ASSISTANT_MODEL,
//        défaut claude-opus-5-5). Données Supabase en lecture seule.
//
// Sécurité : jeton de session Supabase (Authorization: Bearer, contrôlé aussi
// par proxy.ts) + liste ASSISTANT_COMPTES_AUTORISES ; clé ANTHROPIC_API_KEY
// côté serveur uniquement ; requêtes via assistant_sql_lecture (lecture seule).
// ============================================================================

import { NextRequest, NextResponse } from 'next/server'
import Anthropic from '@anthropic-ai/sdk'
import { supabaseAdmin } from '@/lib/supabaseAdmin'
import { peutUtiliserAssistant } from '@/lib/assistant/acces'
import { OUTILS, executerOutil, promptSysteme, sommaireMemoire, synchroniserMemoire } from '@/lib/assistant/serveur'

export const runtime = 'nodejs'
export const maxDuration = 300

const MODELE = process.env.ASSISTANT_MODEL || 'claude-opus-5-5'
const TOURS_OUTILS_MAX = 14
const HISTORIQUE_MAX = 24 // messages précédents renvoyés au modèle

type MessageClient = { role: 'user' | 'assistant'; contenu: string }

async function emailDepuisJeton(req: NextRequest) {
  const auth = req.headers.get('authorization') || ''
  const token = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7).trim() : ''
  if (!token) return null
  const { data, error } = await supabaseAdmin.auth.getUser(token)
  if (error || !data?.user?.email) return null
  return data.user.email.toLowerCase().trim()
}

async function controler(req: NextRequest) {
  const email = await emailDepuisJeton(req)
  if (!email) return { erreur: NextResponse.json({ error: 'Session expirée, reconnectez-vous.' }, { status: 401 }) }
  if (!peutUtiliserAssistant(email)) return { erreur: NextResponse.json({ error: 'Assistant réservé (phase de test).' }, { status: 403 }) }
  return { email }
}

export async function GET(req: NextRequest) {
  const c = await controler(req)
  if ('erreur' in c) return c.erreur
  let synchro: unknown = null
  let erreurSynchro: string | null = null
  try {
    synchro = await synchroniserMemoire(supabaseAdmin, c.email, req.nextUrl.searchParams.get('synchro') === '1')
  } catch (e) {
    erreurSynchro = e instanceof Error ? e.message : String(e)
  }
  const [sommaire, conversations] = await Promise.all([
    sommaireMemoire(supabaseAdmin),
    supabaseAdmin
      .from('assistant_conversations')
      .select('id, titre, updated_at')
      .eq('email', c.email)
      .order('updated_at', { ascending: false })
      .limit(20),
  ])
  const conversationId = req.nextUrl.searchParams.get('conversation')
  let messages: unknown[] = []
  if (conversationId) {
    const { data } = await supabaseAdmin
      .from('assistant_messages')
      .select('role, contenu, outils, created_at, conversation_id, assistant_conversations!inner(email)')
      .eq('conversation_id', conversationId)
      .eq('assistant_conversations.email', c.email)
      .order('id')
    messages = (data || []).map((m) => ({ role: m.role, contenu: m.contenu, outils: m.outils }))
  }
  return NextResponse.json({
    configure: Boolean(process.env.ANTHROPIC_API_KEY),
    modele: MODELE,
    fiches: sommaire.length,
    fiches_compagnon: sommaire.filter((f) => f.source === 'compagnon').length,
    synchro,
    erreur_synchro: erreurSynchro,
    conversations: conversations.data || [],
    messages,
  })
}

export async function POST(req: NextRequest) {
  const c = await controler(req)
  if ('erreur' in c) return c.erreur
  const email = c.email

  if (!process.env.ANTHROPIC_API_KEY) {
    return NextResponse.json(
      { error: "La clé de l'API Claude (ANTHROPIC_API_KEY) n'est pas encore configurée sur Vercel." },
      { status: 503 }
    )
  }

  const corps = (await req.json().catch(() => null)) as { question?: string; historique?: MessageClient[]; conversation_id?: string | null } | null
  const question = String(corps?.question || '').trim().slice(0, 20000)
  if (!question) return NextResponse.json({ error: 'Question vide.' }, { status: 400 })
  const historique = (Array.isArray(corps?.historique) ? corps!.historique : [])
    .filter((m) => (m.role === 'user' || m.role === 'assistant') && typeof m.contenu === 'string' && m.contenu.trim())
    .slice(-HISTORIQUE_MAX)

  const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY })
  const encodeur = new TextEncoder()
  const debut = Date.now()

  const flux = new ReadableStream<Uint8Array>({
    async start(controller) {
      const envoyer = (evt: Record<string, unknown>) => {
        try {
          controller.enqueue(encodeur.encode(JSON.stringify(evt) + '\n'))
        } catch {
          /* navigateur parti */
        }
      }

      let conversationId = corps?.conversation_id || null
      const journalOutils: Record<string, unknown>[] = []
      let texteFinal = ''
      let tokensEntree = 0
      let tokensSortie = 0

      try {
        // Conversation
        if (conversationId) {
          const { data } = await supabaseAdmin.from('assistant_conversations').select('id').eq('id', conversationId).eq('email', email).maybeSingle()
          if (!data) conversationId = null
        }
        if (!conversationId) {
          const { data } = await supabaseAdmin
            .from('assistant_conversations')
            .insert({ email, titre: question.slice(0, 90) })
            .select('id')
            .single()
          conversationId = data?.id || null
        }
        envoyer({ t: 'conv', id: conversationId })
        if (conversationId) {
          await supabaseAdmin.from('assistant_messages').insert({ conversation_id: conversationId, role: 'user', contenu: question })
        }

        await synchroniserMemoire(supabaseAdmin, email).catch(() => null)
        const sommaire = await sommaireMemoire(supabaseAdmin)
        const systeme = promptSysteme(sommaire, email)

        const messages: Anthropic.MessageParam[] = [
          ...historique.map((m) => ({ role: m.role, content: m.contenu }) as Anthropic.MessageParam),
          { role: 'user', content: question },
        ]
        // l'historique doit commencer par un message utilisateur
        while (messages.length && messages[0].role !== 'user') messages.shift()

        for (let tour = 0; tour < TOURS_OUTILS_MAX; tour++) {
          const stream = client.messages.stream({
            model: MODELE,
            max_tokens: 16000,
            system: [{ type: 'text', text: systeme, cache_control: { type: 'ephemeral' } }],
            tools: OUTILS,
            thinking: { type: 'adaptive' },
            messages,
          })
          stream.on('text', (delta: string) => {
            texteFinal += delta
            envoyer({ t: 'texte', d: delta })
          })
          const reponse = await stream.finalMessage()
          tokensEntree += (reponse.usage?.input_tokens || 0) + (reponse.usage?.cache_read_input_tokens || 0) + (reponse.usage?.cache_creation_input_tokens || 0)
          tokensSortie += reponse.usage?.output_tokens || 0

          const appels = reponse.content.filter((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use')
          messages.push({ role: 'assistant', content: reponse.content })
          if (reponse.stop_reason !== 'tool_use' || appels.length === 0) break

          // séparation visuelle entre deux passages de texte
          if (texteFinal && !texteFinal.endsWith('\n')) {
            texteFinal += '\n\n'
            envoyer({ t: 'texte', d: '\n\n' })
          }

          const resultats: Anthropic.ToolResultBlockParam[] = []
          for (const appel of appels) {
            const entree = (appel.input || {}) as Record<string, unknown>
            const titre =
              appel.name === 'requete_sql'
                ? String(entree.titre || 'Requête')
                : appel.name === 'lire_fiches'
                  ? `Lecture mémoire : ${(Array.isArray(entree.slugs) ? entree.slugs : []).join(', ')}`
                  : appel.name === 'rechercher_memoire'
                    ? `Recherche mémoire : ${entree.texte}`
                    : appel.name === 'catalogue_tables'
                      ? `Tables${entree.filtre ? ` « ${entree.filtre} »` : ''}${entree.schema ? ` (${entree.schema})` : ''}`
                      : appel.name === 'colonnes_table'
                        ? `Colonnes de ${entree.objet}`
                        : appel.name === 'noter_memoire'
                          ? `Note mémoire : ${entree.sujet}`
                          : appel.name
            envoyer({ t: 'outil_debut', id: appel.id, nom: appel.name, titre, sql: appel.name === 'requete_sql' ? String(entree.sql || '') : undefined })
            const r = await executerOutil(supabaseAdmin, appel.name, entree, email)
            envoyer({ t: 'outil_fin', id: appel.id, resume: r.resume, erreur: Boolean(r.estErreur), tableau: r.tableau })
            journalOutils.push({
              nom: appel.name,
              titre,
              sql: appel.name === 'requete_sql' ? entree.sql : undefined,
              resume: r.resume,
              erreur: Boolean(r.estErreur),
              nb_lignes: r.tableau?.nb_lignes,
            })
            resultats.push({ type: 'tool_result', tool_use_id: appel.id, content: r.pourModele, is_error: r.estErreur || undefined })
          }
          messages.push({ role: 'user', content: resultats })

          if (tour === TOURS_OUTILS_MAX - 1) {
            const fin = "\n\n_(J'ai atteint le nombre maximum d'étapes pour cette question : reformulez ou précisez pour que je poursuive.)_"
            texteFinal += fin
            envoyer({ t: 'texte', d: fin })
          }
        }

        const duree = Date.now() - debut
        if (conversationId) {
          await supabaseAdmin.from('assistant_messages').insert({
            conversation_id: conversationId,
            role: 'assistant',
            contenu: texteFinal,
            outils: journalOutils,
            modele: MODELE,
            tokens_entree: tokensEntree,
            tokens_sortie: tokensSortie,
            duree_ms: duree,
          })
          await supabaseAdmin.from('assistant_conversations').update({ updated_at: new Date().toISOString() }).eq('id', conversationId)
        }
        envoyer({ t: 'fin', duree_ms: duree, tokens_entree: tokensEntree, tokens_sortie: tokensSortie })
      } catch (e) {
        const message =
          e instanceof Anthropic.APIError
            ? `API Claude (${e.status ?? '?'}) : ${e.message}`
            : e instanceof Error
              ? e.message
              : String(e)
        envoyer({ t: 'erreur', message })
        if (conversationId) {
          await supabaseAdmin
            .from('assistant_messages')
            .insert({ conversation_id: conversationId, role: 'assistant', contenu: texteFinal + `\n\n[Erreur : ${message}]`, outils: journalOutils, modele: MODELE })
            .then(() => null, () => null)
        }
      } finally {
        controller.close()
      }
    },
  })

  return new Response(flux, {
    headers: {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Cache-Control': 'no-store, no-transform',
      'X-Accel-Buffering': 'no',
    },
  })
}
