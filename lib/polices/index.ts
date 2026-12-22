// ----------------------------------------------------------------------------
// Polices du compagnon, hébergées dans le projet (22/12/2026).
//
// Avant : next/font/google, qui télécharge les polices chez Google à CHAQUE
// build. Deux mises en production ont échoué (21 et 22/12/2026) parce que ce
// téléchargement avait raté. Les fichiers .woff2 de ce dossier sont ceux que
// Google servait (jeu « latin », accents français compris) : l'affichage ne
// change pas et le build ne dépend plus de Google.
//
// Space Grotesk, IBM Plex Sans et Caveat sont des polices « variables » : un
// seul fichier couvre toutes les graisses.
//
// Un seul fichier de définitions (recommandation Next) : chaque police n'est
// ainsi hébergée qu'une fois, quel que soit le nombre d'écrans qui l'importent.
// ----------------------------------------------------------------------------
import localFont from 'next/font/local'

export const fontDisplay = localFont({
  src: './space-grotesk-variable.woff2',
  weight: '300 700',
  style: 'normal',
  display: 'swap',
  variable: '--font-display',
})

export const fontBody = localFont({
  src: './ibm-plex-sans-variable.woff2',
  weight: '100 700',
  style: 'normal',
  display: 'swap',
  variable: '--font-body',
})

export const fontMono = localFont({
  src: [
    { path: './ibm-plex-mono-400.woff2', weight: '400', style: 'normal' },
    { path: './ibm-plex-mono-500.woff2', weight: '500', style: 'normal' },
    { path: './ibm-plex-mono-600.woff2', weight: '600', style: 'normal' },
  ],
  display: 'swap',
  variable: '--font-mono',
})

/** Police de lecture du fil d'actualité (components/actualites/ActualiteContent.tsx). */
export const fontReading = localFont({
  src: [
    { path: './ibm-plex-serif-400.woff2', weight: '400', style: 'normal' },
    { path: './ibm-plex-serif-600.woff2', weight: '600', style: 'normal' },
    { path: './ibm-plex-serif-400-italic.woff2', weight: '400', style: 'italic' },
    { path: './ibm-plex-serif-600-italic.woff2', weight: '600', style: 'italic' },
  ],
  display: 'swap',
  variable: '--font-reading',
})

/** Écriture manuscrite de la carte « Quand ça coince » (Démarrage BLG). */
export const fontCaveat = localFont({
  src: './caveat-variable.woff2',
  weight: '400 700',
  style: 'normal',
  display: 'swap',
  variable: '--font-caveat',
})
