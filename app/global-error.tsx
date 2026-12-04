'use client'

/**
 * (04/12/2026) Erreur dans la mise en page racine (bandeau, session…) : sans ce
 * fichier, l'écran restait vide. Même principe que app/error.tsx.
 */

import { useEffect } from 'react'
import { journaliserErreurClient } from '@/lib/erreurClient'

export default function ErreurGlobale({ error, unstable_retry }: { error: Error & { digest?: string }; unstable_retry: () => void }) {
  useEffect(() => {
    void journaliserErreurClient(error, 'global')
  }, [error])

  return (
    <html lang="fr">
      <body style={{ margin: 0, minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#F5F3EC', color: '#0B1220', fontFamily: 'system-ui, sans-serif' }}>
        <div style={{ maxWidth: 520, width: '100%', margin: 24, background: '#fff', border: '1px solid #E2DFD8', borderRadius: 16, padding: 24 }}>
          <h2 style={{ margin: '0 0 8px', fontSize: 20 }}>Le compagnon n’a pas pu s’afficher</h2>
          <p style={{ margin: 0, fontSize: 14, color: '#475569', lineHeight: 1.5 }}>
            Les données déjà enregistrées ne sont pas perdues. Rechargez la page ; si votre session a expiré, vous serez invité à vous reconnecter.
          </p>
          <div style={{ display: 'flex', gap: 8, marginTop: 18 }}>
            <button type="button" onClick={() => window.location.reload()} style={{ height: 40, padding: '0 16px', borderRadius: 10, border: 'none', background: '#0B1220', color: '#fff', fontWeight: 700, cursor: 'pointer' }}>
              Recharger la page
            </button>
            <button type="button" onClick={() => unstable_retry()} style={{ height: 40, padding: '0 16px', borderRadius: 10, border: '1px solid #D8D3C8', background: '#fff', fontWeight: 600, cursor: 'pointer' }}>
              Réessayer
            </button>
          </div>
        </div>
      </body>
    </html>
  )
}
