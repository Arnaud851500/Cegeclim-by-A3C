import { supabase } from '@/lib/supabaseClient'
import { logUserEvent } from '@/lib/audit'

/**
 * (04/12/2026) Journalise une erreur d'affichage côté navigateur dans
 * user_activity_log (event_type « client_error »). Aucune exception ne sort
 * d'ici : le journal ne doit jamais aggraver l'incident.
 * Lecture : select * from user_activity_log where event_type = 'client_error' order by created_at desc;
 */
export async function journaliserErreurClient(error: Error & { digest?: string }, portee: 'page' | 'global') {
  try {
    let utilisateur: string | null = null
    let session = 'inconnue'
    try {
      const { data } = await supabase.auth.getSession()
      utilisateur = data.session?.user?.email ?? null
      session = data.session ? (data.session.expires_at && data.session.expires_at * 1000 < Date.now() ? 'expirée' : 'active') : 'absente'
    } catch {
      session = 'illisible'
    }
    await logUserEvent({
      user_email: utilisateur,
      event_type: 'client_error',
      pathname: typeof window !== 'undefined' ? window.location.pathname + window.location.search : null,
      entity_label: String(error?.message || 'Erreur inconnue').slice(0, 500),
      metadata: {
        portee,
        digest: error?.digest ?? null,
        nom: error?.name ?? null,
        pile: String(error?.stack || '').slice(0, 2000),
        session,
        navigateur: typeof navigator !== 'undefined' ? navigator.userAgent : null,
      },
    })
  } catch {
    // ignoré
  }
}
