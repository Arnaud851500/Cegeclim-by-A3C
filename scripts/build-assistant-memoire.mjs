// ============================================================================
// scripts/build-assistant-memoire.mjs — Mémoire collective de l'assistant
// ----------------------------------------------------------------------------
// Lit les fiches assistant/memoire/*.md (export filtré CEGECLIM de la mémoire
// Claude d'Arnaud) et génère lib/assistant/memoireData.ts, embarqué dans la
// route /api/assistant. Au premier appel de l'assistant après un déploiement,
// la route compare l'empreinte et synchronise la table assistant_memoire.
//
// Mise à jour : modifier / ajouter des fiches .md, puis
//   node scripts/build-assistant-memoire.mjs
// et pousser. Format d'une fiche :
//   ---
//   titre: …
//   description: …
//   aliases: [a, b, c]
//   ---
//   - fait 1
//   - fait 2
// ============================================================================

import { readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const racine = join(dirname(fileURLToPath(import.meta.url)), '..')
const dossier = join(racine, 'assistant', 'memoire')
const sortie = join(racine, 'lib', 'assistant', 'memoireData.ts')

function lireFiche(nomFichier) {
  const brut = readFileSync(join(dossier, nomFichier), 'utf8').replace(/\r\n/g, '\n')
  const m = brut.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/)
  if (!m) throw new Error(`Fiche sans en-tête : ${nomFichier}`)
  const entete = {}
  for (const ligne of m[1].split('\n')) {
    const i = ligne.indexOf(':')
    if (i < 0) continue
    entete[ligne.slice(0, i).trim()] = ligne.slice(i + 1).trim()
  }
  const aliases = (entete.aliases || '')
    .replace(/^\[|\]$/g, '')
    .split(',')
    .map((a) => a.trim())
    .filter(Boolean)
  return {
    slug: nomFichier.replace(/\.md$/, ''),
    titre: entete.titre || nomFichier,
    description: entete.description || '',
    aliases,
    contenu: m[2].trim(),
  }
}

const fiches = readdirSync(dossier)
  .filter((f) => f.endsWith('.md'))
  .sort()
  .map(lireFiche)

const empreinte = createHash('sha256').update(JSON.stringify(fiches)).digest('hex').slice(0, 16)

mkdirSync(dirname(sortie), { recursive: true })
writeFileSync(
  sortie,
  `// Fichier généré par scripts/build-assistant-memoire.mjs — ne pas modifier à la main.\n` +
    `// Source : assistant/memoire/*.md (${fiches.length} fiches).\n\n` +
    `export type FicheMemoire = { slug: string; titre: string; description: string; aliases: string[]; contenu: string }\n\n` +
    `export const MEMOIRE_EMPREINTE = ${JSON.stringify(empreinte)}\n\n` +
    `export const MEMOIRE_FICHES: FicheMemoire[] = ${JSON.stringify(fiches, null, 2)}\n`
)
console.log(`${fiches.length} fiches → lib/assistant/memoireData.ts (empreinte ${empreinte})`)
