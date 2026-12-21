// ============================================================================
// lib/ai/usage.ts — Journal de consommation des API d'IA (21/12/2026)
// ----------------------------------------------------------------------------
// Chaque appel aux API Claude (Anthropic) et OpenAI (voix) est noté dans la
// table ia_usage, lue par l'écran Admin « Consommation IA ».
//   - TARIFS : $ / million de tokens (Claude, platform.claude.com, 19/12/2026) ;
//     OpenAI : transcription gpt-4o-mini-transcribe 0,003 $ / minute,
//     synthèse tts-1 15 $ / million de caractères (tarifs publics OpenAI,
//     à vérifier sur la facture OpenAI : les montants restent des estimations).
//   - journaliserIA() n'échoue jamais : une erreur de journal ne bloque pas
//     l'appel métier.
//   - sourceDepuisPile() retrouve la route appelante (app/api/<…>/route) pour
//     ranger l'appel par fonctionnalité sans toucher aux routes.
// ============================================================================

import { supabaseAdmin } from '@/lib/supabaseAdmin'

/** [entrée, sortie, lecture cache, écriture cache] en $ par million de tokens. */
export const TARIFS_TOKENS: Record<string, [number, number, number, number]> = {
  'claude-opus-5-5': [4, 20, 0.2, 5],
  'claude-sonnet-5-5': [2, 10, 0.1, 2.5],
  'claude-haiku-5-5': [0.1, 0.5, 0.01, 0.125],
  // repli OpenAI quand la clé Claude n'est pas posée (estimation)
  'gpt-4o-mini': [0.15, 0.6, 0.075, 0.15],
  'gpt-4o': [2.5, 10, 1.25, 2.5],
  'gpt-4.1-mini': [0.4, 1.6, 0.1, 0.4],
}
export const TARIF_TRANSCRIPTION_MINUTE = 0.003 // $ / minute (gpt-4o-mini-transcribe)
export const TARIF_SYNTHESE_MILLION_CAR = 15 // $ / million de caractères (tts-1)

export function coutTokens(modele: string | null | undefined, t: { entree?: number; sortie?: number; lecture?: number; ecriture?: number }) {
  const cle = Object.keys(TARIFS_TOKENS).find((k) => String(modele || '').startsWith(k))
  if (!cle) return null
  const p = TARIFS_TOKENS[cle]
  return ((t.entree || 0) * p[0] + (t.sortie || 0) * p[1] + (t.lecture || 0) * p[2] + (t.ecriture || 0) * p[3]) / 1e6
}

export type LigneUsage = {
  fournisseur: 'anthropic' | 'openai'
  source?: string
  modele?: string | null
  email?: string | null
  tokens_entree?: number | null
  tokens_sortie?: number | null
  tokens_cache_lecture?: number | null
  tokens_cache_ecriture?: number | null
  audio_secondes?: number | null
  caracteres?: number | null
  cout_usd?: number | null
  duree_ms?: number | null
  ok?: boolean
}

export async function journaliserIA(l: LigneUsage) {
  try {
    await supabaseAdmin.from('ia_usage').insert({
      ...l,
      source: l.source || sourceDepuisPile(),
      cout_usd: l.cout_usd === undefined || l.cout_usd === null ? null : Math.round(l.cout_usd * 1e6) / 1e6,
    })
  } catch {
    /* le journal ne doit jamais faire échouer l'appel */
  }
}

/** Route appelante d'après la pile (ex. « financement/controle-pieces »). */
export function sourceDepuisPile(): string {
  const pile = new Error().stack || ''
  const m = pile.match(/app[\\/]api[\\/]([\w\-/\\[\]]+?)[\\/]route/)
  return m ? m[1].replace(/\\/g, '/') : 'inconnu'
}

/** Durée d'un WAV d'après son en-tête ; sinon estimation sur la taille (≈ 16 ko/s). */
export function dureeAudioSecondes(buf: ArrayBuffer | null, taille: number): number {
  try {
    if (buf && buf.byteLength > 44) {
      const v = new DataView(buf)
      const riff = String.fromCharCode(v.getUint8(0), v.getUint8(1), v.getUint8(2), v.getUint8(3))
      if (riff === 'RIFF') {
        const octetsParSeconde = v.getUint32(28, true)
        if (octetsParSeconde > 0) return Math.max(0, (buf.byteLength - 44) / octetsParSeconde)
      }
    }
  } catch {
    /* estimation ci-dessous */
  }
  return taille / 16000
}
