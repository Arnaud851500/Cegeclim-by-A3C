// Réglages des captures d'écran de Comp’, partagés par le navigateur et le serveur (28/12/2026).

export const CAPTURES_MAX = 4
/** Une requête Vercel est limitée à 4,5 Mo : 4 captures de 750 Ko font 4 Mo une fois encodées. */
const OCTETS_CIBLE = 750 * 1024
const COTE_MAX = 2000

export type CaptureLocale = { id: string; apercu: string; data: string }

/** Réduit une image (JPEG, 2 000 px au plus) en gardant le texte lisible. */
export async function preparerCapture(fichier: Blob): Promise<CaptureLocale> {
  const url = URL.createObjectURL(fichier)
  try {
    const img = new Image()
    await new Promise<void>((ok, ko) => {
      img.onload = () => ok()
      img.onerror = () => ko(new Error('Image illisible : utilisez une capture PNG ou JPEG.'))
      img.src = url
    })
    let echelle = Math.min(1, COTE_MAX / Math.max(img.naturalWidth, img.naturalHeight))
    for (let essai = 0; essai < 8; essai++) {
      const toile = document.createElement('canvas')
      toile.width = Math.max(1, Math.round(img.naturalWidth * echelle))
      toile.height = Math.max(1, Math.round(img.naturalHeight * echelle))
      const ctx = toile.getContext('2d')
      if (!ctx) break
      ctx.fillStyle = '#fff'
      ctx.fillRect(0, 0, toile.width, toile.height)
      ctx.drawImage(img, 0, 0, toile.width, toile.height)
      for (const qualite of [0.9, 0.8, 0.7]) {
        const apercu = toile.toDataURL('image/jpeg', qualite)
        const data = apercu.slice(apercu.indexOf(',') + 1)
        if (data.length * 0.75 <= OCTETS_CIBLE) return { id: `${Date.now()}-${Math.random()}`, apercu, data }
      }
      echelle *= 0.8
    }
    throw new Error('Capture trop lourde.')
  } finally {
    URL.revokeObjectURL(url)
  }
}
