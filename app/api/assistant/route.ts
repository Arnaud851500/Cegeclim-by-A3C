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
//          {t:'sources', d}                       liste des sources internet (ajoutée au texte, non lue à voix haute)
//          {t:'fin', duree_ms, tokens_entree, tokens_sortie, cout_usd, modele}
//          {t:'erreur', message}
//        Boucle d'outils côté serveur (API Anthropic, modèle ASSISTANT_MODEL,
//        défaut claude-opus-5-5). Données Supabase en lecture seule.
//        21/12/2026 : recherche internet (web_search / web_fetch, exécutés par
//        l'API Claude) pour les questions de marché ; sources citées sous la
//        réponse. Coupure possible : variable ASSISTANT_WEB=0 sur Vercel.
//        28/12/2026 : captures d'écran jointes à la question (lib/assistant/captures.ts),
//        gardées avec la conversation et relues aux questions suivantes.
//        24/12/2026 : consignes système figées pendant toute la question.
//
// Sécurité : jeton de session Supabase (Authorization: Bearer, contrôlé aussi
// par proxy.ts) + liste ASSISTANT_COMPTES_AUTORISES ; clé ANTHROPIC_API_KEY
// côté serveur uniquement ; requêtes via assistant_sql_lecture (lecture seule).
// ============================================================================

import { NextRequest, NextResponse } from 'next/server'
import Anthropic from '@anthropic-ai/sdk'
import { supabaseAdmin } from '@/lib/supabaseAdmin'
import { peutUtiliserAssistant } from '@/lib/assistant/acces'
import { journaliserIA } from '@/lib/ai/usage'
import { lireCaptures, blocsCaptures, enregistrerCaptures, tracesCaptures, relireCapture, liensCaptures, CONSIGNES_CAPTURES, type TraceCapture } from '@/lib/assistant/captures'
import { CAPTURES_MAX } from '@/lib/assistant/capturesCommun'
import { OUTILS, executerOutil, promptSysteme, sommaireMemoire, synchroniserMemoire, schemaTablesCles, outilsWeb, listeSources, COUT_RECHERCHE_WEB, type ResultatOutil, type SourceWeb } from '@/lib/assistant/serveur'

export const runtime = 'nodejs'
export const maxDuration = 300

// lignes de chaque tableau final enregistrées avec la conversation (rechargement depuis l'historique)
const LIGNES_HISTORIQUE_MAX = 500

const MODELE = process.env.ASSISTANT_MODEL || 'claude-opus-5-5' // mode « Approfondi »
const MODELE_RAPIDE = process.env.ASSISTANT_MODEL_RAPIDE || 'claude-sonnet-5-5' // mode « Rapide »
const MODELE_LEGER = process.env.ASSISTANT_MODEL_LEGER || 'claude-haiku-5-5' // mode « Léger » (défaut depuis le 19/12/2026)

// Tarifs API en $ par million de tokens (platform.claude.com/docs/en/about-claude/pricing, 19/12/2026)
// [entrée, sortie, lecture cache, écriture cache 5 min]
const TARIFS: Record<string, [number, number, number, number]> = {
  'claude-opus-5-5': [4, 20, 0.2, 5],
  'claude-sonnet-5-5': [2, 10, 0.1, 2.5],
  'claude-haiku-5-5': [0.1, 0.5, 0.01, 0.125], // jusqu'à 100 k tokens de prompt
}
const TOURS_OUTILS_MAX = 14
const HISTORIQUE_MAX = 24 // messages précédents renvoyés au modèle

type MessageClient = { role: 'user' | 'assistant'; contenu: string; captures?: TraceCapture[] }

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
    const liens = await liensCaptures(supabaseAdmin, (data || []).flatMap((m) => tracesCaptures(m.outils)))
    messages = (data || []).map((m) => {
      const traces = tracesCaptures(m.outils)
      return {
        role: m.role,
        contenu: m.contenu,
        outils: traces.length ? [] : m.outils,
        captures: traces.map((t) => liens.get(t.chemin)).filter(Boolean),
      }
    })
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

  const corps = (await req.json().catch(() => null)) as { question?: string; historique?: MessageClient[]; conversation_id?: string | null; mode?: string; oral?: boolean; captures?: unknown } | null
  const modele = corps?.mode === 'approfondi' ? MODELE : corps?.mode === 'rapide' ? MODELE_RAPIDE : MODELE_LEGER
  const leger = modele === MODELE_LEGER
  const lues = lireCaptures(corps?.captures)
  if ('erreur' in lues) return NextResponse.json({ error: lues.erreur }, { status: 400 })
  const captures = lues.captures
  const question = String(corps?.question || '').trim().slice(0, 20000) || (captures.length ? 'Explique-moi cette capture d’écran.' : '')
  if (!question) return NextResponse.json({ error: 'Question vide.' }, { status: 400 })
  const historique = (Array.isArray(corps?.historique) ? corps!.historique : [])
    .filter((m) => (m.role === 'user' || m.role === 'assistant') && typeof m.contenu === 'string' && m.contenu.trim())
    .map((m): MessageClient => ({ role: m.role, contenu: m.contenu }))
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

      // 21/12/2026 : battement toutes les 8 s pour que les proxys et réseaux mobiles ne coupent pas
      // une connexion silencieuse pendant que Claude réfléchit ou qu'une requête tourne
      const battement = setInterval(() => envoyer({ t: 'ping' }), 8000)

      let conversationId = corps?.conversation_id || null
      const journalOutils: Record<string, unknown>[] = []
      let texteFinal = ''
      let tokensEntree = 0
      let tokensSortie = 0
      let tokensCacheLecture = 0
      let tokensCacheEcriture = 0
      let coutUsd = 0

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
        // Historique : relu en base (source de vérité, inclut les requêtes lancées),
        // le navigateur ne sert que pour une conversation pas encore enregistrée.
        let historiqueEffectif: MessageClient[] = historique
        if (conversationId) {
          const { data: anciens } = await supabaseAdmin
            .from('assistant_messages')
            .select('role, contenu, outils, created_at')
            .eq('conversation_id', conversationId)
            .order('id', { ascending: false })
            .limit(HISTORIQUE_MAX)
          const liste = (anciens || []).reverse()
          const dernier = liste[liste.length - 1]
          if (dernier?.role === 'user' && Date.now() - new Date(dernier.created_at).getTime() < 6 * 60 * 1000) {
            envoyer({ t: 'erreur', message: 'Une réponse est encore en cours dans cette conversation : attendez la fin ou ouvrez une nouvelle conversation (＋).' })
            return
          }
          historiqueEffectif = liste
            .filter((m) => String(m.contenu || '').trim())
            .map((m) => {
              const sqls = (Array.isArray(m.outils) ? m.outils : []).filter((o: { sql?: string }) => o?.sql) as { titre?: string; sql?: string }[]
              return {
                role: m.role as 'user' | 'assistant',
                captures: m.role === 'user' ? tracesCaptures(m.outils) : [],
                contenu: sqls.length ? `${m.contenu}\n\n[Requêtes lancées : ${sqls.map((o) => `${o.titre} → ${o.sql}`).join(' | ')}]` : String(m.contenu),
              }
            })
        }
        envoyer({ t: 'conv', id: conversationId })
        if (conversationId) {
          const traces = captures.length ? await enregistrerCaptures(supabaseAdmin, conversationId, captures) : []
          await supabaseAdmin.from('assistant_messages').insert({ conversation_id: conversationId, role: 'user', contenu: question, ...(traces.length ? { outils: traces } : {}) })
        }

        await synchroniserMemoire(supabaseAdmin, email).catch(() => null)
        const sommaire = await sommaireMemoire(supabaseAdmin)
        const schema = await schemaTablesCles(supabaseAdmin)
        let avecWeb = process.env.ASSISTANT_WEB !== '0'

        // messages alternés user / assistant (deux messages de même rôle sont fusionnés)
        const messages: Anthropic.MessageParam[] = []
        // captures des questions précédentes : les plus récentes seulement, pour borner le coût
        const aRelire = new Set(historiqueEffectif.flatMap((m) => m.captures || []).slice(-CAPTURES_MAX).map((t) => t.chemin))
        const enBlocs = (contenu: Anthropic.MessageParam['content']): Anthropic.ContentBlockParam[] => (typeof contenu === 'string' ? [{ type: 'text', text: contenu }] : contenu)
        const ajouter = (role: 'user' | 'assistant', images: Anthropic.ImageBlockParam[], texte: string) => {
          const content: Anthropic.MessageParam['content'] = images.length ? [...images, { type: 'text', text: texte }] : texte
          const precedent = messages[messages.length - 1]
          if (precedent && precedent.role === role) precedent.content = [...enBlocs(precedent.content), ...enBlocs(content)]
          else messages.push({ role, content })
        }
        for (const m of historiqueEffectif) {
          const relues = await Promise.all((m.captures || []).filter((t) => aRelire.has(t.chemin)).map((t) => relireCapture(supabaseAdmin, t)))
          ajouter(m.role, blocsCaptures(relues.filter((x) => x !== null)), m.contenu)
        }
        ajouter('user', blocsCaptures(captures), question)
        const avecCaptures = captures.length > 0 || aRelire.size > 0
        // l'historique doit commencer par un message utilisateur
        while (messages.length && messages[0].role !== 'user') messages.shift()

        // Cache de prompt glissant : un point de cache sur le dernier bloc du dernier message,
        // pour que chaque tour d'outils ne repaie pas tout le début de l'échange.
        const avecCache = (liste: Anthropic.MessageParam[]): Anthropic.MessageParam[] => {
          const dernierUtilisateur = liste.map((x) => x.role).lastIndexOf('user')
          return liste.map((m, i) => {
            // dernier message utilisateur : une réponse en pause (pause_turn) doit être renvoyée telle quelle
            if (i !== dernierUtilisateur) return m
            const blocs: Anthropic.ContentBlockParam[] = typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : [...m.content]
            const d = blocs.length - 1
            if (d >= 0 && (blocs[d].type === 'text' || blocs[d].type === 'tool_result')) {
              blocs[d] = { ...blocs[d], cache_control: { type: 'ephemeral' } } as Anthropic.ContentBlockParam
            }
            return { ...m, content: blocs } as Anthropic.MessageParam
          })
        }

        // Internet : recherches en cours (le résultat peut arriver au tour suivant) et sources de la réponse
        const appelsWeb = new Map<string, { nom: string; titre: string }>()
        const pagesLues: SourceWeb[] = []
        let citations: SourceWeb[] = []
        const suivreWeb = (bloc: Anthropic.ContentBlock) => {
          if (bloc.type === 'text') {
            for (const c of bloc.citations || []) if (c.type === 'web_search_result_location') citations.push({ url: c.url, titre: c.title || '' })
          } else if (bloc.type === 'server_tool_use') {
            // texte écrit avant une recherche : provisoire, comme avant un outil interne
            envoyer({ t: 'tour' })
            texteFinal = ''
            citations = []
            const entree = (bloc.input || {}) as Record<string, unknown>
            const titre = bloc.name === 'web_search' ? `Recherche internet : ${entree.query || ''}` : `Lecture de ${entree.url || 'page'}`
            appelsWeb.set(bloc.id, { nom: bloc.name, titre })
            envoyer({ t: 'outil_debut', id: bloc.id, nom: bloc.name, titre })
          } else if (bloc.type === 'web_search_tool_result' || bloc.type === 'web_fetch_tool_result') {
            const contenu = bloc.content
            let resume = ''
            let erreur = false
            if (Array.isArray(contenu)) resume = `${contenu.length} résultat(s)`
            else if (contenu.type === 'web_fetch_result') {
              const titrePage = contenu.content.title || ''
              pagesLues.push({ url: contenu.url, titre: titrePage })
              resume = titrePage || contenu.url
            } else {
              resume = `indisponible (${contenu.error_code})`
              erreur = true
            }
            envoyer({ t: 'outil_fin', id: bloc.tool_use_id, resume, erreur, final: false })
            journalOutils.push({ ...appelsWeb.get(bloc.tool_use_id), resume, erreur, final: false })
          }
        }

        // 24/12/2026 : consignes figées pour toute la question. Elles contiennent l'heure à la minute près ;
        // les reconstruire à chaque tour les changeait en cours de réponse, et l'API refuse alors
        // les blocs de réflexion des tours précédents (400 « Invalid signature in thinking block »).
        const consignes = (): Anthropic.TextBlockParam[] => [
          { type: 'text', text: promptSysteme(sommaire, email, schema, leger, avecWeb), cache_control: { type: 'ephemeral' } },
          ...(avecCaptures ? [{ type: 'text' as const, text: CONSIGNES_CAPTURES }] : []),
          ...(corps?.oral
            ? [
                {
                  type: 'text' as const,
                  text:
                    "# Réponse lue à voix haute\nL'utilisateur écoute ta réponse (synthèse vocale) et pose ses questions à l'oral (transcription : des mots peuvent être mal reconnus, interprète au plus probable). Commence par la réponse en une ou deux phrases parlées, naturelles, sans symboles : arrondis les montants (« environ 408 000 euros »), dis les pourcentages en toutes lettres si besoin. Les tableaux et le détail viennent ensuite pour l'écran (ils ne sont pas lus). Reste concis : pas de longue introduction ni de récapitulatif final.",
                },
              ]
            : []),
        ]
        let systeme = consignes()

        for (let tour = 0; tour < TOURS_OUTILS_MAX; tour++) {
          const stream = client.messages.stream({
            model: modele,
            max_tokens: 16000,
            system: systeme,
            tools: avecWeb ? [...OUTILS, ...outilsWeb(leger)] : OUTILS,
            ...(leger ? {} : { thinking: { type: 'adaptive' as const } }),
            messages: avecCache(messages),
          })
          // 20/12/2026 (Arnaud) : seul le texte de la réponse finale est conservé ;
          // un texte écrit avant un tour d'outils est provisoire et effacé à l'écran.
          envoyer({ t: 'tour' })
          texteFinal = ''
          citations = []
          stream.on('contentBlock', suivreWeb)
          stream.on('text', (delta: string) => {
            texteFinal += delta
            envoyer({ t: 'texte', d: delta })
          })
          let reponse: Anthropic.Message
          try {
            reponse = await stream.finalMessage()
          } catch (e) {
            // recherche internet désactivée dans la Console Anthropic : l'assistant continue sans elle
            if (avecWeb && tour === 0 && e instanceof Anthropic.BadRequestError && /web[ _]?(search|fetch)/i.test(e.message)) {
              console.warn('[assistant] recherche internet refusée par l’API, reprise sans :', e.message)
              avecWeb = false
              systeme = consignes() // aucun bloc de réflexion à ce stade (premier tour)
              tour--
              continue
            }
            throw e
          }
          const u = reponse.usage
          const entree = u?.input_tokens || 0
          const lecture = u?.cache_read_input_tokens || 0
          const ecriture = u?.cache_creation_input_tokens || 0
          const sortie = u?.output_tokens || 0
          tokensEntree += entree + lecture + ecriture
          tokensCacheLecture += lecture
          tokensCacheEcriture += ecriture
          tokensSortie += sortie
          const t = TARIFS[modele]
          if (t) coutUsd += (entree * t[0] + sortie * t[1] + lecture * t[2] + ecriture * t[3]) / 1e6
          coutUsd += (u?.server_tool_use?.web_search_requests || 0) * COUT_RECHERCHE_WEB

          const appels = reponse.content.filter((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use')
          messages.push({ role: 'assistant', content: reponse.content })
          const limiteAtteinte = () => {
            if (tour !== TOURS_OUTILS_MAX - 1) return
            const fin = "\n\n_(J'ai atteint le nombre maximum d'étapes pour cette question : reformulez ou précisez pour que je poursuive.)_"
            texteFinal += fin
            envoyer({ t: 'texte', d: fin })
          }
          // recherche internet longue mise en pause par l'API : on renvoie la réponse telle quelle pour qu'elle reprenne
          if (reponse.stop_reason === 'pause_turn') {
            limiteAtteinte()
            continue
          }
          if (reponse.stop_reason !== 'tool_use' || appels.length === 0) break

          const titreOutil = (nom: string, entree: Record<string, unknown>) =>
            nom === 'requete_sql' || nom === 'graphique'
              ? String(entree.titre || (nom === 'graphique' ? 'Graphique' : 'Requête'))
              : nom === 'lire_fiches'
                ? `Lecture mémoire : ${(Array.isArray(entree.slugs) ? entree.slugs : []).join(', ')}`
                : nom === 'rechercher_memoire'
                  ? `Recherche mémoire : ${entree.texte}`
                  : nom === 'catalogue_tables'
                    ? `Tables${entree.filtre ? ` « ${entree.filtre} »` : ''}${entree.schema ? ` (${entree.schema})` : ''}`
                    : nom === 'colonnes_table'
                      ? `Colonnes de ${entree.objet}`
                      : nom === 'noter_memoire'
                        ? `Note mémoire : ${entree.sujet}`
                        : nom

          // Outils d'un même tour lancés en parallèle (plus rapide quand Claude en demande plusieurs)
          const executions: ResultatOutil[] = await Promise.all(
            appels.map(async (appel) => {
              const entree = (appel.input || {}) as Record<string, unknown>
              envoyer({ t: 'outil_debut', id: appel.id, nom: appel.name, titre: titreOutil(appel.name, entree), sql: appel.name === 'requete_sql' ? String(entree.sql || '') : undefined })
              const r = await executerOutil(supabaseAdmin, appel.name, entree, email)
              // le tableau n'est montré que pour les requêtes qui portent la réponse (resultat_final ≠ false)
              envoyer({
                t: 'outil_fin',
                id: appel.id,
                resume: r.resume,
                erreur: Boolean(r.estErreur),
                final: appel.name === 'requete_sql' && entree.resultat_final !== false && !r.estErreur,
                tableau: r.tableau,
                graphique: r.graphique,
              })
              return r
            })
          )
          const resultats: Anthropic.ToolResultBlockParam[] = appels.map((appel, i) => {
            const entree = (appel.input || {}) as Record<string, unknown>
            const r = executions[i]
            journalOutils.push({
              nom: appel.name,
              titre: titreOutil(appel.name, entree),
              sql: appel.name === 'requete_sql' ? entree.sql : undefined,
              resume: r.resume,
              erreur: Boolean(r.estErreur),
              nb_lignes: r.tableau?.nb_lignes,
              final: appel.name === 'requete_sql' && entree.resultat_final !== false && !r.estErreur,
              // tableau des requêtes finales conservé (plafonné) pour le réafficher quand on rouvre la conversation
              tableau:
                appel.name === 'requete_sql' && entree.resultat_final !== false && !r.estErreur && r.tableau
                  ? { ...r.tableau, lignes: r.tableau.lignes.slice(0, LIGNES_HISTORIQUE_MAX), tronque: r.tableau.tronque || r.tableau.lignes.length > LIGNES_HISTORIQUE_MAX }
                  : undefined,
              graphique: r.graphique,
            })
            return { type: 'tool_result', tool_use_id: appel.id, content: r.pourModele, is_error: r.estErreur || undefined }
          })
          messages.push({ role: 'user', content: resultats })
          limiteAtteinte()
        }

        const sources = texteFinal.trim() ? listeSources([...citations, ...pagesLues]) : ''
        if (sources) {
          texteFinal += sources
          envoyer({ t: 'sources', d: sources })
        }

        const duree = Date.now() - debut
        void journaliserIA({
          fournisseur: 'anthropic',
          source: 'assistant',
          modele,
          email,
          tokens_entree: tokensEntree - tokensCacheLecture - tokensCacheEcriture,
          tokens_sortie: tokensSortie,
          tokens_cache_lecture: tokensCacheLecture,
          tokens_cache_ecriture: tokensCacheEcriture,
          cout_usd: coutUsd,
          duree_ms: duree,
        })
        if (conversationId) {
          await supabaseAdmin.from('assistant_messages').insert({
            conversation_id: conversationId,
            role: 'assistant',
            contenu: texteFinal,
            outils: journalOutils,
            modele,
            tokens_entree: tokensEntree,
            tokens_sortie: tokensSortie,
            tokens_cache_lecture: tokensCacheLecture,
            tokens_cache_ecriture: tokensCacheEcriture,
            cout_usd: Math.round(coutUsd * 10000) / 10000,
            duree_ms: duree,
          })
          await supabaseAdmin.from('assistant_conversations').update({ updated_at: new Date().toISOString() }).eq('id', conversationId)
        }
        envoyer({ t: 'fin', duree_ms: duree, tokens_entree: tokensEntree, tokens_sortie: tokensSortie, cout_usd: Math.round(coutUsd * 10000) / 10000, modele })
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
            .insert({ conversation_id: conversationId, role: 'assistant', contenu: texteFinal + `\n\n[Erreur : ${message}]`, outils: journalOutils, modele })
            .then(() => null, () => null)
        }
      } finally {
        clearInterval(battement)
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
