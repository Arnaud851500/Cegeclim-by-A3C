/**
 * Démarrage BLG — carte « Quand ça coince » (/demarrage-blg/carte). Créée le 10/12/2026.
 * Entrée du bloc « Démarrage BLG » de l'accueil (NavBloc.entree) : la carte en
 * plein écran, imprimable sur une page A4 paysage, avec en tête les liens vers
 * la création de ticket, les tickets et le monitoring.
 */

import { fontCaveat as caveat } from '@/lib/polices'
import CarteQuandCaCoince from '@/components/demarrage/CarteQuandCaCoince'


export default function CarteDemarragePage() {
  return <CarteQuandCaCoince classePolice={caveat.variable} />
}
