// ============================================================================
// app/api/stock/transferts/lire/route.ts — lecture IA d'un mouvement de transfert
// (07/12/2026, écran « Contrôle des transferts agence », demandé par Arnaud)
// ----------------------------------------------------------------------------
// Capture d'écran, photo ou page de PDF scanné d'un « Mouvement de transfert » SAGE
// (ou d'une liste de demande de transfert d'agence). L'IA relève l'en-tête (n° de
// mouvement, référence, date, dépôts d'origine et de destination) et toutes les lignes
// avec leur quantité SIGNÉE ; l'écran ne garde que les lignes positives (SAGE imprime la
// sortie −Q du dépôt d'origine et l'entrée +Q du dépôt destination). Un PDF SAGE avec
// texte est lu dans le navigateur, sans passer par ici.
// Même circuit que /api/quand-livrer/photo : session obligatoire (proxy.ts), clé OpenAI
// côté serveur (callOpenAIResponses partagé), une image par appel en détail « high ».
// ============================================================================

/* eslint-disable @typescript-eslint/no-explicit-any -- réponse JSON de l'IA filtrée champ par champ */
import { NextRequest, NextResponse } from 'next/server'
import {
  AiRouteError,
  callOpenAIResponses,
  extractOutputText,
  tryParseJsonObject,
  type OpenAIContentPart,
} from '../../../financement/controle-pieces/_shared'

export const runtime = 'nodejs'
export const maxDuration = 120

const PROMPT = `Tu lis une capture d'écran, une photo ou un scan d'un « Mouvement de transfert » de stock du logiciel SAGE 100 (ou d'une demande de transfert de stock) d'un distributeur français de génie climatique (CEGECLIM).

EN-TÊTE (cadres gris en haut du document) :
- "numero" : le « N° de mouvement » (ex. « 29019 ») ;
- "reference" : la « Référence » de l'en-tête (ex. « STOCK ») ;
- "date" : la date du mouvement, recopiée telle qu'écrite (ex. « 01/12/26 ») ;
- "depot_origine" : le « Dépôt d'origine » (ex. « FMS ») ;
- "depot_destination" : le « Dépôt destination » recopié exactement, même tronqué (ex. « TRANSIT ANGOULEME C »).
Chaîne vide si absent.

LIGNES (tableau « Référence | Désignation | Qtés ») : relève CHAQUE ligne d'article, dans l'ordre, sans en sauter aucune :
- "ref" : la référence article (1re colonne), recopiée caractère par caractère (attention I / L / 1, O / 0) ;
- "designation" : la désignation complète ;
- "qte" : la quantité de la colonne « Qtés » AVEC SON SIGNE (ex. « -6,00 » → -6, « 6,00 » → 6). Dans SAGE, chaque article apparaît deux fois (une ligne négative puis une ligne positive) : relève les deux.
Ignore les en-têtes de colonnes, les lignes « TOTAL DEPOT », les pieds de page.

Réponds uniquement avec ce JSON :
{"entete": {"numero": "", "reference": "", "date": "", "depot_origine": "", "depot_destination": ""},
 "lignes": [{"ref": "", "designation": "", "qte": 0}]}`

function texte(v: any, max = 200): string {
  return v === null || v === undefined ? '' : String(v).replace(/\s+/g, ' ').trim().slice(0, max)
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => null)
    const image = typeof body?.image === 'string' && body.image.startsWith('data:image/') ? body.image : ''
    if (!image) return NextResponse.json({ error: 'Aucune image reçue.' }, { status: 400 })

    const content: OpenAIContentPart[] = [
      { type: 'input_text', text: PROMPT },
      { type: 'input_image', image_url: image, detail: 'high' },
    ]
    const data = await callOpenAIResponses(content, { maxOutputTokens: 6000, source: 'stock/transferts/lire' })
    const json = tryParseJsonObject(extractOutputText(data))
    if (!json) return NextResponse.json({ error: 'Lecture de l’image impossible. Réessayer avec une capture plus nette.' }, { status: 502 })

    const e = json.entete || {}
    const entete = {
      numero: texte(e.numero, 30),
      reference: texte(e.reference, 60),
      date: texte(e.date, 20),
      depot_origine: texte(e.depot_origine, 80),
      depot_destination: texte(e.depot_destination, 80),
    }
    const lignes = (Array.isArray(json.lignes) ? json.lignes : [])
      .map((l: any) => {
        const q = Number(String(l?.qte ?? '').replace(/[\s ]/g, '').replace(',', '.'))
        return {
          ref: texte(l?.ref, 40).toUpperCase().replace(/\s+/g, ''),
          designation: texte(l?.designation, 200),
          qte: Number.isFinite(q) ? q : 0,
        }
      })
      .filter((l: { ref: string }) => l.ref.length >= 2)

    return NextResponse.json({ entete, lignes })
  } catch (error: any) {
    const status = error instanceof AiRouteError ? error.status : 500
    return NextResponse.json({ error: error?.message || 'Erreur serveur.', code: error?.code }, { status })
  }
}
