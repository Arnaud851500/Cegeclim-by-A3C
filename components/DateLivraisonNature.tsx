// ============================================================================
// components/DateLivraisonNature.tsx — Date de livraison ferme / estimée (02/01/2027)
// ----------------------------------------------------------------------------
// FERME   : date saisie dans BLG (ligne, sinon en-tête).
// ESTIMEE : reconstituée à partir de la date initiale des lignes, tant
//           qu'aucune date n'est saisie dans BLG.
// Seule la date estimée porte une pastille : c'est elle qui reste à confirmer.
// ============================================================================

export type NatureDateLivraison = 'FERME' | 'ESTIMEE' | null | undefined

const TITRE_ESTIMEE = 'Date estimée : reprise de la date initiale des lignes, aucune date de livraison n’est saisie dans BLG.'

export function libelleNatureDate(nature: NatureDateLivraison): string {
  return nature === 'FERME' ? 'Ferme' : nature === 'ESTIMEE' ? 'Estimée' : ''
}

export default function DateLivraisonNature({ nature }: { nature: NatureDateLivraison }) {
  if (nature !== 'ESTIMEE') return null
  return (
    <span
      title={TITRE_ESTIMEE}
      style={{
        display: 'inline-block', marginLeft: 4, padding: '0 5px', borderRadius: 999,
        border: '1px dashed currentColor', fontSize: 10, fontWeight: 600, lineHeight: '15px',
        opacity: 0.75, whiteSpace: 'nowrap', verticalAlign: 'middle',
      }}
    >
      estimée
    </span>
  )
}
