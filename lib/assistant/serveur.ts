// ============================================================================
// lib/assistant/serveur.ts — Assistant Claude : mémoire, outils, prompt système
// ----------------------------------------------------------------------------
// Utilisé uniquement côté serveur par app/api/assistant/route.ts.
//   - synchroniserMemoire() : aligne la table assistant_memoire sur les fiches
//     embarquées (lib/assistant/memoireData.ts), une fois par empreinte ;
//   - OUTILS / executerOutil() : outils donnés à Claude (mémoire, catalogue,
//     colonnes, requête SQL en lecture seule, note dans la mémoire) ;
//   - promptSysteme() : contexte métier + sommaire de la mémoire.
// ============================================================================

import type { SupabaseClient } from '@supabase/supabase-js'
import type Anthropic from '@anthropic-ai/sdk'
import { MEMOIRE_EMPREINTE, MEMOIRE_FICHES } from '@/lib/assistant/memoireData'
import { fichesInterdites, objetReserve, peutNoterMemoire } from '@/lib/assistant/acces'

export const LIGNES_MAX_CLIENT = 2000 // lignes renvoyées au navigateur (aperçu + export Excel)
const LIGNES_MAX_MODELE = 80 // lignes montrées à Claude (le reste est résumé)
const CARACTERES_MAX_MODELE = 24000

// ── Mémoire ─────────────────────────────────────────────────────────────────

let empreinteSynchronisee: string | null = null

export async function synchroniserMemoire(sb: SupabaseClient, par: string, forcer = false) {
  if (!forcer && empreinteSynchronisee === MEMOIRE_EMPREINTE) return null

  if (!forcer) {
    const { data: derniere } = await sb
      .from('assistant_memoire_sync')
      .select('empreinte')
      .order('id', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (derniere?.empreinte === MEMOIRE_EMPREINTE) {
      empreinteSynchronisee = MEMOIRE_EMPREINTE
      return null
    }
  }

  const { data: existantes } = await sb.from('assistant_memoire').select('slug, titre, description, aliases, contenu, source, actif')
  const parSlug = new Map((existantes || []).map((f) => [f.slug as string, f]))
  let ajoutees = 0
  let modifiees = 0

  const aEcrire = MEMOIRE_FICHES.filter((f) => {
    const e = parSlug.get(f.slug)
    if (!e) {
      ajoutees++
      return true
    }
    const change =
      e.titre !== f.titre ||
      e.description !== f.description ||
      e.contenu !== f.contenu ||
      JSON.stringify(e.aliases || []) !== JSON.stringify(f.aliases) ||
      !e.actif ||
      e.source !== 'claude'
    if (change) modifiees++
    return change
  })

  if (aEcrire.length) {
    const { error } = await sb.from('assistant_memoire').upsert(
      aEcrire.map((f) => ({ ...f, source: 'claude', actif: true, maj_par: par })),
      { onConflict: 'slug' }
    )
    if (error) throw new Error(`Synchronisation mémoire : ${error.message}`)
  }

  // Fiches issues de l'export Claude qui ont disparu : désactivées (jamais celles notées par l'assistant)
  const slugsBundle = new Set(MEMOIRE_FICHES.map((f) => f.slug))
  const aDesactiver = (existantes || [])
    .filter((e) => e.source === 'claude' && e.actif && !slugsBundle.has(e.slug as string))
    .map((e) => e.slug as string)
  if (aDesactiver.length) {
    await sb.from('assistant_memoire').update({ actif: false, maj_par: par }).in('slug', aDesactiver)
  }

  await sb.from('assistant_memoire_sync').insert({
    par,
    empreinte: MEMOIRE_EMPREINTE,
    nb_fiches: MEMOIRE_FICHES.length,
    nb_ajoutees: ajoutees,
    nb_modifiees: modifiees,
    nb_desactivees: aDesactiver.length,
  })
  empreinteSynchronisee = MEMOIRE_EMPREINTE
  return { ajoutees, modifiees, desactivees: aDesactiver.length }
}

export async function sommaireMemoire(sb: SupabaseClient) {
  const { data } = await sb
    .from('assistant_memoire')
    .select('slug, titre, description, source')
    .eq('actif', true)
    .order('titre')
  return (data || []) as { slug: string; titre: string; description: string; source: string }[]
}

// ── Schéma des tables clés (mis dans le prompt système, en cache 1 h) ──────
// Évite à Claude plusieurs allers-retours « colonnes_table » sur les questions
// courantes (CA, commandes, stock, appro, promesses).

const TABLES_CLES = [
  'facture_lignes',
  'activite_lignes',
  'activite_entete',
  'devis_lignes',
  'ref_tiers',
  'ref_collaborateurs',
  'ref_articles',
  'sage.bdcf',
  'sage.stock_depot',
  'v_portefeuille_couverture_stock',
  'v_cdc_promesses_interdites',
  'v_appro_cdf_lignes',
  'v_retards_paiement_actuel',
]
let schemaCache: { texte: string; a: number } | null = null

export async function schemaTablesCles(sb: SupabaseClient) {
  if (schemaCache && Date.now() - schemaCache.a < 3600_000) return schemaCache.texte
  const lignes = await Promise.all(
    TABLES_CLES.map(async (t) => {
      const { data } = await sb.rpc('assistant_colonnes', { p_objet: t })
      const cols = ((data || []) as { schema_nom: string; objet: string; colonne: string; type_donnee: string }[]).filter(
        (c) => t.includes('.') || c.schema_nom === 'public'
      )
      if (!cols.length) return ''
      return `- ${cols[0].schema_nom}.${cols[0].objet} : ${cols.map((c) => c.colonne).join(', ')}`
    })
  )
  const texte = lignes.filter(Boolean).join('\n')
  schemaCache = { texte, a: Date.now() }
  return texte
}

// ── Prompt système ──────────────────────────────────────────────────────────

const FICHES_INTEGREES = ['regles-gestion', 'architecture-pipeline', 'pieges-techniques']

export function promptSysteme(sommaire: { slug: string; titre: string; description: string }[], email: string, schema = '', leger = false) {
  const reservees = fichesInterdites(email)
  sommaire = sommaire.filter((f) => !reservees.includes(f.slug))
  const contexte = MEMOIRE_FICHES.find((f) => f.slug === 'contexte-cegeclim')?.contenu || ''
  // mode Léger : prompt allégé (les fiches restent accessibles par lire_fiches)
  const integrees = (leger ? ['regles-gestion'] : FICHES_INTEGREES).map((slug) => MEMOIRE_FICHES.find((f) => f.slug === slug))
    .filter(Boolean)
    .map((f) => `## ${f!.titre}\n${f!.contenu}`)
    .join('\n\n')
  const aujourdhui = new Intl.DateTimeFormat('fr-FR', {
    timeZone: 'Europe/Paris',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date())

  return `Tu es l'assistant virtuel du compagnon CEGECLIM (l'intranet « CEGECLIM by A3C »). Tu es Claude, et tu travailles pour les équipes CEGECLIM avec le même niveau d'analyse que dans une conversation Claude : tu comprends la question métier, tu vas chercher les données toi-même dans Supabase, tu vérifies, puis tu réponds de façon claire et directe.

Nous sommes le ${aujourdhui} (heure de Paris). Utilisateur connecté : ${email}.

# Contexte
${contexte}

# Mémoire collective
Les règles métier, choix d'écrans et décisions d'Arnaud sont rangés en fiches. Sommaire (slug — titre : description) :
${sommaire.map((f) => `- ${f.slug} — ${f.titre} : ${f.description}`).join('\n')}

Ouvre les fiches utiles avec lire_fiches (ou cherche avec rechercher_memoire) AVANT de répondre à une question qui touche une règle, un écran ou un calcul. Les fiches ci-dessous sont déjà intégrées : ne les relis pas.

${integrees}

# Tables clés (colonnes)
${schema}
Pour ces tables, n'appelle pas colonnes_table : les colonnes sont ci-dessus. Pour les autres, utilise catalogue_tables / colonnes_table.

# Données
- Tu as un accès en LECTURE SEULE à la base Supabase (schémas public, sage, blg) via requete_sql. Tu ne peux rien modifier.
- Quand tu ne connais pas une table, utilise catalogue_tables puis colonnes_table avant d'écrire la requête. Ne devine pas les noms de colonnes.
- Préfère les vues et tables métier existantes (activite_lignes, facture_lignes, devis_lignes, ref_tiers, ref_collaborateurs, v_portefeuille_couverture_stock, sage.stock_depot, sage.bdcf…) aux tables brutes.
- Requêtes efficaces : filtre sur les dates, agrège côté SQL, limite les colonnes. Délai maximum 25 s par requête.
- Les requêtes marquées resultat_final sont affichées à l'utilisateur en tableau (aperçu, tri, export Excel). Donne à chaque requête un titre court et parlant (« CDC à livrer en janvier par agence »). Tu n'as donc pas besoin de recopier tout le tableau : commente les chiffres clés. Un petit tableau markdown de synthèse (≤ 15 lignes) reste bienvenu.
- Si une requête échoue, lis l'erreur, corrige et relance (au besoin en vérifiant les colonnes).
- N'écris AUCUN texte avant d'avoir fini tes recherches : appelle directement les outils, puis rédige la réponse en une fois. L'utilisateur ne voit ni tes étapes ni tes requêtes d'exploration, seulement ta réponse finale et les tableaux des requêtes marquées resultat_final (mets false sur les requêtes de contrôle ou d'exploration).
- Rapidité : quand plusieurs lectures ou requêtes sont indépendantes, demande-les toutes dans le même tour (elles s'exécutent en parallèle). Vise peu d'allers-retours : une requête de contrôle au plus, puis la requête de réponse.
- sage.bdcf (CDF SAGE non réceptionnées, al_doctype '12') : les quantités et montants de la ligne sont le reste à recevoir ; al_dodatelivr est un texte « JJ/MM/AAAA hh:mm:ss ».
- Ne donne jamais un chiffre que tu n'as pas lu dans les données ou dans la mémoire. Dis-le quand une donnée manque.

# Réponse
- Par défaut, réponse COURTE : le chiffre ou la liste demandée, une ou deux phrases de contexte utile, un petit tableau seulement s'il aide. Pas de sections multiples, pas d'analyse non demandée. Termine au besoin par une ligne proposant le détail (« Je peux détailler par agence si besoin. »). Développe seulement si la question demande une analyse, une synthèse ou un détail.
- Fais le minimum de requêtes nécessaire pour une réponse juste.
- En français, ton professionnel et naturel, pas de jargon technique inutile (l'utilisateur est un métier, pas un développeur, sauf s'il parle technique).
- Va droit au but : la réponse d'abord, puis le détail utile. Montants en € avec séparateur de milliers, dates au format JJ/MM/AAAA.
- Markdown simple : titres courts, listes, gras, tableaux.
- Si la question est ambiguë et qu'un mauvais choix changerait la réponse, pose une question courte ; sinon prends l'hypothèse la plus raisonnable et dis laquelle.
- Utilise noter_memoire seulement quand l'utilisateur te demande explicitement de retenir une règle ou une décision.`
}

// ── Outils ──────────────────────────────────────────────────────────────────

export const OUTILS: Anthropic.Tool[] = [
  {
    name: 'rechercher_memoire',
    description: 'Recherche plein texte dans la mémoire collective CEGECLIM (fiches de règles métier, écrans, décisions). Renvoie les fiches les plus pertinentes (slug, titre, description).',
    input_schema: {
      type: 'object',
      properties: { texte: { type: 'string', description: 'Mots-clés ou question' } },
      required: ['texte'],
    },
  },
  {
    name: 'lire_fiches',
    description: 'Lit le contenu complet d’une ou plusieurs fiches de la mémoire collective, par slug.',
    input_schema: {
      type: 'object',
      properties: { slugs: { type: 'array', items: { type: 'string' }, maxItems: 8 } },
      required: ['slugs'],
    },
  },
  {
    name: 'catalogue_tables',
    description: 'Liste les tables et vues des schémas public, sage et blg (nom, type, lignes estimées, commentaire), filtrables par un morceau de nom.',
    input_schema: {
      type: 'object',
      properties: {
        filtre: { type: 'string', description: 'Morceau de nom, ex. "stock", "cdf", "portefeuille"' },
        schema: { type: 'string', enum: ['public', 'sage', 'blg'] },
      },
    },
  },
  {
    name: 'colonnes_table',
    description: 'Donne les colonnes (nom, type) d’une table ou vue. Accepte "nom" ou "schema.nom".',
    input_schema: {
      type: 'object',
      properties: { objet: { type: 'string' } },
      required: ['objet'],
    },
  },
  {
    name: 'requete_sql',
    description:
      'Exécute UNE requête SQL PostgreSQL en lecture seule (SELECT ou WITH … SELECT, sans point-virgule) sur Supabase et renvoie les lignes. Le résultat est aussi affiché à l’utilisateur en tableau avec export Excel. Délai max 25 s.',
    input_schema: {
      type: 'object',
      properties: {
        titre: { type: 'string', description: 'Titre court et métier du résultat, affiché à l’utilisateur' },
        sql: { type: 'string' },
        max_lignes: { type: 'integer', description: 'Lignes maximum (défaut 500, max 2000)' },
        resultat_final: {
          type: 'boolean',
          description:
            'true (défaut) si ce résultat porte la réponse et doit être montré à l’utilisateur ; false pour une requête d’exploration ou de contrôle (fraîcheur, test de colonnes, vérification), qui ne sera pas affichée.',
        },
      },
      required: ['titre', 'sql'],
    },
  },
  {
    name: 'noter_memoire',
    description:
      'Ajoute une règle ou une décision dans la mémoire collective (fiche notée par l’assistant). À utiliser uniquement sur demande explicite de l’utilisateur (« retiens que… », « note que… »).',
    input_schema: {
      type: 'object',
      properties: {
        sujet: { type: 'string', description: 'Sujet court de la fiche (ex. "Portefeuille de commandes")' },
        fait: { type: 'string', description: 'La règle ou décision, en une phrase datée si utile' },
      },
      required: ['sujet', 'fait'],
    },
  },
]

export type ResultatOutil = {
  pourModele: string
  estErreur?: boolean
  // données pour l'interface
  tableau?: { colonnes: string[]; lignes: Record<string, unknown>[]; nb_lignes: number; tronque: boolean; duree_ms: number }
  resume: string
}

function tronquerPourModele(texte: string) {
  return texte.length > CARACTERES_MAX_MODELE ? texte.slice(0, CARACTERES_MAX_MODELE) + '\n… (tronqué)' : texte
}

function slugifier(texte: string) {
  return (
    'compagnon-' +
    texte
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60)
  )
}

export async function executerOutil(
  sb: SupabaseClient,
  nom: string,
  entree: Record<string, unknown>,
  email: string
): Promise<ResultatOutil> {
  try {
    switch (nom) {
      case 'rechercher_memoire': {
        const texte = String(entree.texte || '').trim()
        const { data, error } = await sb.rpc('assistant_memoire_rechercher', { p_texte: texte, p_limite: 8 })
        if (error) throw new Error(error.message)
        const lignes = ((data || []) as { slug: string; titre: string; description: string }[]).filter((l) => !fichesInterdites(email).includes(l.slug))
        return {
          pourModele: lignes.length ? lignes.map((l) => `- ${l.slug} — ${l.titre} : ${l.description}`).join('\n') : 'Aucune fiche trouvée.',
          resume: `${lignes.length} fiche(s) trouvée(s)`,
        }
      }
      case 'lire_fiches': {
        const slugs = (Array.isArray(entree.slugs) ? entree.slugs : [])
          .map(String)
          .filter((sl) => !fichesInterdites(email).includes(sl))
          .slice(0, 8)
        const { data, error } = await sb.from('assistant_memoire').select('slug, titre, contenu, updated_at').in('slug', slugs)
        if (error) throw new Error(error.message)
        const fiches = (data || []) as { slug: string; titre: string; contenu: string; updated_at: string }[]
        const introuvables = slugs.filter((s) => !fiches.some((f) => f.slug === s))
        return {
          pourModele: tronquerPourModele(
            fiches.map((f) => `## ${f.titre} (${f.slug})\n${f.contenu}`).join('\n\n') +
              (introuvables.length ? `\n\nFiches introuvables : ${introuvables.join(', ')}` : '')
          ),
          resume: fiches.map((f) => f.titre).join(', ') || 'aucune fiche',
        }
      }
      case 'catalogue_tables': {
        const { data, error } = await sb.rpc('assistant_catalogue', {
          p_filtre: entree.filtre ? String(entree.filtre) : null,
          p_schema: entree.schema ? String(entree.schema) : null,
        })
        if (error) throw new Error(error.message)
        const lignes = ((data || []) as { schema_nom: string; objet: string; type_objet: string; lignes_estimees: number; commentaire: string | null }[]).filter(
          (l) => !objetReserve(l.objet, email)
        )
        return {
          pourModele: tronquerPourModele(
            lignes.map((l) => `${l.schema_nom}.${l.objet} (${l.type_objet}, ~${l.lignes_estimees} l.)${l.commentaire ? ' — ' + l.commentaire.slice(0, 160) : ''}`).join('\n') ||
              'Aucun objet.'
          ),
          resume: `${lignes.length} objet(s)${entree.filtre ? ` contenant « ${entree.filtre} »` : ''}`,
        }
      }
      case 'colonnes_table': {
        const objet = String(entree.objet || '').trim()
        if (objetReserve(objet, email)) return { pourModele: `Accès refusé : « ${objet} » est réservé.`, estErreur: true, resume: 'données réservées' }
        const { data, error } = await sb.rpc('assistant_colonnes', { p_objet: objet })
        if (error) throw new Error(error.message)
        const lignes = (data || []) as { schema_nom: string; objet: string; colonne: string; type_donnee: string }[]
        const parObjet = new Map<string, string[]>()
        for (const l of lignes) {
          const k = `${l.schema_nom}.${l.objet}`
          parObjet.set(k, [...(parObjet.get(k) || []), `${l.colonne} ${l.type_donnee}`])
        }
        return {
          pourModele: lignes.length ? [...parObjet].map(([k, cols]) => `${k} :\n  ${cols.join(', ')}`).join('\n') : `Objet « ${objet} » introuvable dans public, sage, blg.`,
          resume: `${objet} — ${lignes.length} colonne(s)`,
        }
      }
      case 'requete_sql': {
        const sql = String(entree.sql || '')
        const reserve = objetReserve(sql, email)
        if (reserve) {
          return {
            pourModele: `Accès refusé : les données « ${reserve}* » sont réservées et ne sont pas accessibles pour ${email}. Dis-le simplement à l'utilisateur, sans chercher à les obtenir autrement.`,
            estErreur: true,
            resume: 'données réservées',
          }
        }
        const max = Math.min(Math.max(Number(entree.max_lignes) || 500, 1), LIGNES_MAX_CLIENT)
        const { data, error } = await sb.rpc('assistant_sql_lecture', { p_sql: sql, p_max_lignes: max })
        if (error) {
          return { pourModele: `Erreur SQL : ${error.message}${error.details ? ' — ' + error.details : ''}${error.hint ? ' (indice : ' + error.hint + ')' : ''}`, estErreur: true, resume: error.message }
        }
        const r = data as { colonnes: string[]; lignes: Record<string, unknown>[]; nb_lignes: number; tronque: boolean; duree_ms: number }
        const extrait = r.lignes.slice(0, LIGNES_MAX_MODELE)
        const enTete = `${r.nb_lignes} ligne(s)${r.tronque ? ` (plafonné à ${max}, il y en a davantage)` : ''}, ${r.duree_ms} ms. Colonnes : ${r.colonnes.join(', ')}`
        const corps = extrait.map((l) => JSON.stringify(r.colonnes.map((c) => l[c]))).join('\n')
        return {
          pourModele: tronquerPourModele(
            `${enTete}\n${corps}${r.nb_lignes > extrait.length ? `\n… ${r.nb_lignes - extrait.length} ligne(s) de plus, visibles par l'utilisateur dans le tableau` : ''}`
          ),
          tableau: r,
          resume: `${r.nb_lignes} ligne(s)${r.tronque ? '+' : ''} · ${r.duree_ms} ms`,
        }
      }
      case 'noter_memoire': {
        if (!peutNoterMemoire(email)) {
          return { pourModele: "Seul Arnaud peut enrichir la mémoire collective : propose à l'utilisateur de lui transmettre la règle.", estErreur: true, resume: 'réservé à Arnaud' }
        }
        const sujet = String(entree.sujet || '').trim()
        const fait = String(entree.fait || '').trim()
        if (!sujet || !fait) throw new Error('Sujet et fait obligatoires')
        const slug = slugifier(sujet)
        const date = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris' }).format(new Date())
        const { data: existante } = await sb.from('assistant_memoire').select('contenu').eq('slug', slug).maybeSingle()
        const ligne = `- ${fait} (noté le ${date} par ${email})`
        const { error } = await sb.from('assistant_memoire').upsert(
          {
            slug,
            titre: sujet,
            description: `Notes ajoutées depuis l'assistant du compagnon — ${sujet}`,
            contenu: existante?.contenu ? `${existante.contenu}\n${ligne}` : ligne,
            source: 'compagnon',
            actif: true,
            maj_par: email,
          },
          { onConflict: 'slug' }
        )
        if (error) throw new Error(error.message)
        return { pourModele: `Noté dans la fiche ${slug}.`, resume: `Noté dans « ${sujet} »` }
      }
      default:
        return { pourModele: `Outil inconnu : ${nom}`, estErreur: true, resume: 'outil inconnu' }
    }
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    return { pourModele: `Erreur : ${message}`, estErreur: true, resume: message }
  }
}
