// ============================================================================
// lib/assistant/acces.ts — Qui peut ouvrir l'assistant Claude du compagnon
// ----------------------------------------------------------------------------
// 18/12/2026 : phase 1, réservé à Arnaud. Pour ouvrir à d'autres comptes,
// ajouter les adresses ici (la route serveur et l'accueil lisent la même liste).
// ============================================================================

export const ASSISTANT_COMPTES_AUTORISES = ['a.valanchauskas@cegeclim-energies.com']

export function peutUtiliserAssistant(email: string | null | undefined) {
  const e = String(email || '').toLowerCase().trim()
  return e !== '' && ASSISTANT_COMPTES_AUTORISES.includes(e)
}
