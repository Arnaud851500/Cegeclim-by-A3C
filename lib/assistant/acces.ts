// ============================================================================
// lib/assistant/acces.ts — Qui peut ouvrir l'assistant Claude du compagnon,
// et ce que chacun peut lui faire lire
// ----------------------------------------------------------------------------
// 18/12/2026 : phase 1, réservé à Arnaud.
// 20/12/2026 : ouvert par Arnaud à Marie-Laure B., Laure V., Jean-Marc L.,
//              Stéphane C., Julien I., Philippe V. et Laetitia C.
// 21/12/2026 : ouvert par Arnaud à Gil Arnaud P.
// 28/12/2026 : ouvert par Arnaud à Camille A. et Lydia D.
// 29/12/2026 : ouvert par Arnaud à Lucie N., Nathalie L. et Carole F.
//
// L'assistant lit Supabase en lecture seule avec un rôle serveur (il ne suit
// pas le RLS de l'utilisateur). Les données réservées sont donc bornées ici :
//   - objectifs commerciaux, contrats d'objectifs, primes et suivi agences /
//     commerciaux (tables, vues et fonctions dont le nom contient obj_contrat,
//     objectif, suivi_agence, suivi_contrat, obj_prime, et la fiche mémoire
//     suivi-agences-objectifs) : Laetitia C., Stéphane C., Jean-Marc L. et
//     Arnaud seulement (règle d'Arnaud du 20/12/2026) ;
//   - réunions des Piliers (piliers_*) : membres des Piliers ;
//   - droits des utilisateurs et conversations de l'assistant : Arnaud seul ;
//   - noter dans la mémoire collective : Arnaud seul.
// La liste est lue par la route serveur et par l'accueil (affichage du bouton).
// ============================================================================

const ARNAUD = 'a.valanchauskas@cegeclim-energies.com'

export const ASSISTANT_COMPTES_AUTORISES = [
  ARNAUD,
  'ml.bourbon@cegeclim-energies.com', // Marie-Laure B.
  'l.valdovinos@cegeclim-energies.com', // Laure V.
  'jm.ladeuix@cegeclim-energies.com', // Jean-Marc L. (DG)
  's.chanteau@cegeclim-energies.com', // Stéphane C. (directeur)
  'j.ithurbide@cegeclim-energies.com', // Julien I.
  'p.verges@cegeclim-energies.com', // Philippe V.
  'l.carrere@cegeclim-energies.com', // Laetitia C.
  'ga.perrin@cegeclim-energies.com', // Gil Arnaud P.
  'c.alegre@cegeclim-energies.com', // Camille A.
  'l.duval@cegeclim-energies.com', // Lydia D.
  'l.nicod@cegeclim-energies.com', // Lucie N.
  'n.lasserre@cegeclim-energies.com', // Nathalie L.
  'c.fagalde@cegeclim-energies.com', // Carole F.
]

const DIRECTION = [ARNAUD, 'jm.ladeuix@cegeclim-energies.com', 's.chanteau@cegeclim-energies.com', 'l.carrere@cegeclim-energies.com']

const PILIERS = [
  ARNAUD,
  'jm.ladeuix@cegeclim-energies.com',
  's.chanteau@cegeclim-energies.com',
  'l.carrere@cegeclim-energies.com',
  'l.valdovinos@cegeclim-energies.com',
  'j.ithurbide@cegeclim-energies.com',
  'p.verges@cegeclim-energies.com',
]

function norm(email: string | null | undefined) {
  return String(email || '').toLowerCase().trim()
}

export function peutUtiliserAssistant(email: string | null | undefined) {
  const e = norm(email)
  return e !== '' && ASSISTANT_COMPTES_AUTORISES.includes(e)
}

export function peutNoterMemoire(email: string | null | undefined) {
  return norm(email) === ARNAUD
}

/** Morceaux de noms (tables, vues, fonctions) que ce compte ne peut pas faire lire à l'assistant. */
export function tablesInterdites(email: string | null | undefined): string[] {
  const e = norm(email)
  const interdites: string[] = []
  if (e !== ARNAUD) interdites.push('user_page_access', 'access_profiles', 'assistant_')
  if (!DIRECTION.includes(e)) interdites.push('obj_contrat', 'objectif', 'suivi_agence', 'suivi_contrat', 'obj_prime')
  if (!PILIERS.includes(e)) interdites.push('piliers_')
  return interdites
}

/** Fiches de la mémoire collective réservées. */
export function fichesInterdites(email: string | null | undefined): string[] {
  return DIRECTION.includes(norm(email)) ? [] : ['suivi-agences-objectifs']
}

/** Renvoie le morceau de nom réservé trouvé dans un identifiant du texte (SQL ou nom d'objet), sinon null. */
export function objetReserve(texte: string, email: string | null | undefined): string | null {
  const identifiants = texte.toLowerCase().match(/[a-z0-9_]+/g) || []
  for (const morceau of tablesInterdites(email)) {
    if (identifiants.some((id) => id.includes(morceau))) return morceau
  }
  return null
}
