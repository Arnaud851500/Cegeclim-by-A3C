'use client'

import MobileNouveautes from '@/components/mobile/MobileNouveautes'
import TaskAssignmentBanner from '@/components/TaskAssignmentBanner'
import HotlineAssignmentBanner from '@/components/HotlineAssignmentBanner'

const LOGO_CEGECLIM =
  'https://gchwihltydsplarhveyv.supabase.co/storage/v1/object/sign/Agences/cegecilm%20officiel.jpg?token=eyJraWQiOiJzdG9yYWdlLXVybC1zaWduaW5nLWtleV8yZWU1N2MxYS05ZjJjLTQ1OTItYjE0Ny03ZGE2YzlmOTRmMDIiLCJhbGciOiJIUzI1NiJ9.eyJ1cmwiOiJBZ2VuY2VzL2NlZ2VjaWxtIG9mZmljaWVsLmpwZyIsImlhdCI6MTc3NDY1MTM3OSwiZXhwIjo0ODk2NzE1Mzc5fQ.ePcMFHir7RsvdR-cR7nwh83H03S8oihNKwVgK2eCmy0'

/**
 * Remplace intégralement le bandeau desktop (menus déroulants, réglette
 * d'alertes) quand on est sur mobile — celui-ci ne tient pas sur un petit
 * écran et fait doublon avec la navigation propre à MobileShell /
 * MobileStandaloneActivite. Ne garde que l'essentiel : identité + déconnexion,
 * toujours visible en haut de chaque écran mobile.
 *
 * ÉVOLUTION (2026-10-14) : icône « Nouveau dans votre compagnon » à côté de
 * « Déconnexion » (components/mobile/MobileNouveautes.tsx), masquée pour les
 * profils « aides financières » seuls.
 *
 * ÉVOLUTION (2026-10-15) : sous la barre, bandeau violet « une tâche vous a
 * été affectée » (components/TaskAssignmentBanner.tsx), reste collé en haut.
 *
 * ÉVOLUTION (22/12/2026) : « Bonjour, … » affiché dans la barre (sous un
 * petit « Le compagnon CEGECLIM ») au lieu d'un titre en tête de l'accueil
 * mobile, pour gagner de la hauteur.
 */
export default function MobileBrandBar({
  onLogout,
  showNouveautes = false,
  showTaskAlerts = false,
  salutation = '',
}: {
  onLogout: () => void
  showNouveautes?: boolean
  showTaskAlerts?: boolean
  /** Nom affiché après « Bonjour, » ; vide = libellé « Le compagnon CEGECLIM » seul. */
  salutation?: string
}) {
  return (
    <div style={{ position: 'sticky', top: 0, zIndex: 40 }}>
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 10,
        padding: '10px 14px',
        background: 'rgba(11,18,32,0.97)',
        backdropFilter: 'blur(10px)',
        WebkitBackdropFilter: 'blur(10px)',
        borderBottom: '1px solid rgba(255,255,255,0.10)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 9, minWidth: 0 }}>
        <img
          src={LOGO_CEGECLIM}
          alt="CEGECLIM"
          style={{
            width: 30,
            height: 30,
            objectFit: 'contain',
            background: '#fff',
            borderRadius: 7,
            padding: 3,
            flexShrink: 0,
          }}
        />
        {salutation ? (
          <span style={{ display: 'flex', flexDirection: 'column', minWidth: 0, lineHeight: 1.15 }}>
            <span
              style={{
                fontFamily: 'var(--font-mono)',
                fontSize: 9.5,
                letterSpacing: '0.14em',
                textTransform: 'uppercase',
                color: 'rgba(255,255,255,0.45)',
                whiteSpace: 'nowrap',
              }}
            >
              Le compagnon CEGECLIM
            </span>
            <span
              style={{
                fontFamily: 'var(--font-display)',
                fontWeight: 700,
                fontSize: 15.5,
                color: '#fff',
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
              }}
            >
              Bonjour, {salutation}
            </span>
          </span>
        ) : (
          <span
            style={{
              fontFamily: 'var(--font-display)',
              fontWeight: 700,
              fontSize: 14.5,
              color: '#fff',
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
          >
            Le compagnon CEGECLIM
          </span>
        )}
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
      {showNouveautes ? <MobileNouveautes /> : null}
      <button
        onClick={onLogout}
        style={{
          flexShrink: 0,
          border: '1px solid rgba(255,255,255,0.18)',
          background: 'transparent',
          color: 'rgba(255,255,255,0.75)',
          borderRadius: 9,
          padding: '6px 11px',
          fontFamily: 'var(--font-body)',
          fontSize: 12.5,
          fontWeight: 600,
        }}
      >
        Déconnexion
      </button>
      </div>
    </div>
    {showTaskAlerts ? <TaskAssignmentBanner variant="mobile" /> : null}
    {showTaskAlerts ? <HotlineAssignmentBanner variant="mobile" /> : null}
    </div>
  )
}
