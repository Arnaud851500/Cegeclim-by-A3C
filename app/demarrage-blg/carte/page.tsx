/**
 * Démarrage BLG — carte « Quand ça coince » (/demarrage-blg/carte). Créée le 10/12/2026.
 * Entrée du bloc « Démarrage BLG » de l'accueil (NavBloc.entree) : la carte en
 * plein écran, imprimable sur une page A4 paysage, avec en tête les liens vers
 * la création de ticket, les tickets et le monitoring.
 */

import { Caveat } from 'next/font/google'
import CarteQuandCaCoince from '@/components/demarrage/CarteQuandCaCoince'

const caveat = Caveat({ subsets: ['latin'], weight: ['500', '700'], variable: '--font-caveat' })

export default function CarteDemarragePage() {
  return <CarteQuandCaCoince classePolice={caveat.variable} />
}
