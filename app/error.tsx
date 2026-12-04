'use client'

/**
 * (04/12/2026) Écran d'erreur du compagnon.
 *
 * Avant : aucune error boundary — une exception côté navigateur (session
 * expirée, réponse inattendue…) laissait une page vide, noire en mode sombre
 * (« page noire » remontée par la hotline le 01/12/2026). Désormais :
 *  - un message clair avec « Réessayer » et « Recharger la page » ;
 *  - l'erreur est journalisée dans user_activity_log (event_type « client_error »,
 *    page, message, pile tronquée, navigateur) pour pouvoir diagnostiquer.
 */

import { useEffect } from 'react'
import { journaliserErreurClient } from '@/lib/erreurClient'

export default function ErreurPage({ error, unstable_retry }: { error: Error & { digest?: string }; unstable_retry: () => void }) {
  useEffect(() => {
    void journaliserErreurClient(error, 'page')
  }, [error])

  return (
    <div style={{ minHeight: '60vh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24, background: '#F5F3EC', color: '#0B1220' }}>
      <div style={{ maxWidth: 520, width: '100%', background: '#fff', border: '1px solid #E2DFD8', borderRadius: 16, padding: 24, fontFamily: 'IBM Plex Sans, system-ui, sans-serif' }}>
        <div style={{ fontSize: 12, fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', color: '#C1683C' }}>Incident d’affichage</div>
        <h2 style={{ margin: '6px 0 8px', fontSize: 20, fontWeight: 700 }}>Cet écran n’a pas pu s’afficher</h2>
        <p style={{ margin: 0, fontSize: 14, color: '#475569', lineHeight: 1.5 }}>
          Les données déjà enregistrées ne sont pas perdues. Réessayez ; si le problème continue, rechargez la page (votre session sera vérifiée et, au besoin,
          vous serez invité à vous reconnecter). L’incident a été signalé automatiquement.
        </p>
        <p style={{ margin: '10px 0 0', fontSize: 12, color: '#94a3b8', fontFamily: 'IBM Plex Mono, monospace', wordBreak: 'break-word' }}>
          {error?.message ? error.message.slice(0, 200) : 'Erreur inconnue'}
          {error?.digest ? ` · ${error.digest}` : ''}
        </p>
        <div style={{ display: 'flex', gap: 8, marginTop: 18, flexWrap: 'wrap' }}>
          <button type="button" onClick={() => unstable_retry()} style={{ height: 40, padding: '0 16px', borderRadius: 10, border: 'none', background: '#0B1220', color: '#fff', fontWeight: 700, cursor: 'pointer' }}>
            Réessayer
          </button>
          <button type="button" onClick={() => window.location.reload()} style={{ height: 40, padding: '0 16px', borderRadius: 10, border: '1px solid #D8D3C8', background: '#fff', color: '#0B1220', fontWeight: 600, cursor: 'pointer' }}>
            Recharger la page
          </button>
        </div>
      </div>
    </div>
  )
}
