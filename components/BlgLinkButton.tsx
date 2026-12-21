'use client'

// ============================================================================
// components/BlgLinkButton.tsx — Accès direct à BLG Cloud depuis le bandeau PC (21/12/2026)
// ----------------------------------------------------------------------------
// Remplace le bouton « Nouveau dans votre compagnon » du bandeau supérieur.
// Jusqu'au 31/12/2026 inclus (heure de Paris) : environnement de test BLG
// (dakar-11-test) ; à partir du 01/01/2027 : production (dakar-11), démarrage BLG.
// ============================================================================

import React, { useEffect, useState } from 'react'

export const BLG_URL_TEST = 'https://app.blgcloud.com/dakar-11-test/'
export const BLG_URL_PROD = 'https://app.blgcloud.com/dakar-11/'
/** Premier jour (heure de Paris) où le lien pointe vers la production. */
const BASCULE_PROD = '2027-01-01'

function aujourdhuiParis(): string {
  // en-CA → AAAA-MM-JJ
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
}

export function lienBlg(): string {
  return aujourdhuiParis() >= BASCULE_PROD ? BLG_URL_PROD : BLG_URL_TEST
}

export default function BlgLinkButton() {
  // Calcul côté navigateur (date du poste) ; recalculé toutes les heures pour une
  // session restée ouverte au passage du 31/12 au 01/01.
  const [url, setUrl] = useState<string>(BLG_URL_TEST)
  useEffect(() => {
    const maj = () => setUrl(lienBlg())
    maj()
    const t = window.setInterval(maj, 3600_000)
    return () => window.clearInterval(t)
  }, [])
  const test = url === BLG_URL_TEST

  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      title={test ? 'Ouvrir BLG Cloud — environnement de test (jusqu’au 31/12)' : 'Ouvrir BLG Cloud'}
      className="cgcBlgLink"
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 8,
        height: 34,
        padding: '0 12px 0 10px',
        borderRadius: 999,
        background: '#ffffff',
        border: '1px solid rgba(255,255,255,0.35)',
        textDecoration: 'none',
        boxShadow: '0 2px 8px rgba(0,0,0,0.25)',
        whiteSpace: 'nowrap',
      }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/blg-logo.png" alt="BLG" style={{ height: 20, width: 'auto', display: 'block' }} />
      <span style={{ fontSize: 12.5, fontWeight: 700, color: '#1B2150', fontFamily: '"IBM Plex Sans", system-ui, sans-serif' }}>
        Ouvrir BLG
      </span>
      {test && (
        <span style={{ fontSize: 10, fontWeight: 700, letterSpacing: 0.4, padding: '2px 6px', borderRadius: 999, background: '#FFE9C7', color: '#8A4B00' }}>
          TEST
        </span>
      )}
      <span aria-hidden style={{ fontSize: 12, color: '#4A5BD6' }}>↗</span>
    </a>
  )
}
