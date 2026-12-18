'use client'

// ============================================================================
// components/assistant/Markdown.tsx — rendu Markdown léger pour l'assistant
// ----------------------------------------------------------------------------
// Titres, paragraphes, listes, tableaux, blocs de code, gras / italique /
// code / liens. Aucun HTML injecté : tout est construit en éléments React.
// ============================================================================

import type { ReactNode } from 'react'

function inline(texte: string, cle: string): ReactNode[] {
  const out: ReactNode[] = []
  // ordre : code, lien, gras, italique
  const re = /(`[^`]+`)|(\[([^\]]+)\]\(([^)\s]+)\))|(\*\*([^*]+)\*\*)|(\*([^*\s][^*]*)\*)|(_([^_\s][^_]*)_)/g
  let dernier = 0
  let m: RegExpExecArray | null
  let i = 0
  while ((m = re.exec(texte))) {
    if (m.index > dernier) out.push(texte.slice(dernier, m.index))
    const k = `${cle}-${i++}`
    if (m[1]) out.push(<code key={k} className="amd-code">{m[1].slice(1, -1)}</code>)
    else if (m[2]) {
      const href = m[4]
      const sur = /^(https?:\/\/|\/)/.test(href)
      out.push(
        sur ? (
          <a key={k} href={href} target={href.startsWith('/') ? undefined : '_blank'} rel="noreferrer" className="amd-lien">
            {m[3]}
          </a>
        ) : (
          m[3]
        )
      )
    } else if (m[5]) out.push(<strong key={k}>{m[6]}</strong>)
    else if (m[7]) out.push(<em key={k}>{m[8]}</em>)
    else if (m[9]) out.push(<em key={k}>{m[10]}</em>)
    dernier = re.lastIndex
  }
  if (dernier < texte.length) out.push(texte.slice(dernier))
  return out
}

function cellules(ligne: string) {
  return ligne
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim())
}

export default function Markdown({ texte }: { texte: string }) {
  const lignes = texte.replace(/\r\n/g, '\n').split('\n')
  const blocs: ReactNode[] = []
  let i = 0
  let n = 0
  while (i < lignes.length) {
    const ligne = lignes[i]
    const k = `b${n++}`

    if (/^```/.test(ligne)) {
      const corps: string[] = []
      i++
      while (i < lignes.length && !/^```/.test(lignes[i])) corps.push(lignes[i++])
      i++
      blocs.push(
        <pre key={k} className="amd-pre">
          <code>{corps.join('\n')}</code>
        </pre>
      )
      continue
    }

    const titre = ligne.match(/^(#{1,4})\s+(.*)$/)
    if (titre) {
      const niveau = titre[1].length
      blocs.push(
        <div key={k} className={`amd-h amd-h${niveau}`}>
          {inline(titre[2], k)}
        </div>
      )
      i++
      continue
    }

    if (/^\s*\|.*\|\s*$/.test(ligne) && i + 1 < lignes.length && /^\s*\|?\s*:?-{2,}/.test(lignes[i + 1])) {
      const entete = cellules(ligne)
      const alignements = cellules(lignes[i + 1]).map((c) => (c.endsWith(':') ? 'right' : 'left'))
      i += 2
      const corps: string[][] = []
      while (i < lignes.length && /^\s*\|.*\|\s*$/.test(lignes[i])) corps.push(cellules(lignes[i++]))
      blocs.push(
        <div key={k} className="amd-table-wrap">
          <table className="amd-table">
            <thead>
              <tr>
                {entete.map((c, j) => (
                  <th key={j} style={{ textAlign: alignements[j] as 'left' | 'right' }}>
                    {inline(c, `${k}h${j}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {corps.map((r, ri) => (
                <tr key={ri}>
                  {r.map((c, j) => (
                    <td key={j} style={{ textAlign: (alignements[j] || (/^[-+]?[\d\s .,]+(%|€|k€|M€)?$/.test(c) ? 'right' : 'left')) as 'left' | 'right' }}>
                      {inline(c, `${k}r${ri}c${j}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )
      continue
    }

    if (/^\s*([-*•]|\d+[.)])\s+/.test(ligne)) {
      const ordonnee = /^\s*\d+[.)]\s+/.test(ligne)
      const items: { texte: string; retrait: number }[] = []
      while (i < lignes.length && /^\s*([-*•]|\d+[.)])\s+/.test(lignes[i])) {
        const retrait = (lignes[i].match(/^\s*/)?.[0].length || 0) >= 2 ? 1 : 0
        items.push({ texte: lignes[i].replace(/^\s*([-*•]|\d+[.)])\s+/, ''), retrait })
        i++
      }
      const Liste = ordonnee ? 'ol' : 'ul'
      blocs.push(
        <Liste key={k} className="amd-liste">
          {items.map((it, j) => (
            <li key={j} style={it.retrait ? { marginLeft: 16 } : undefined}>
              {inline(it.texte, `${k}-${j}`)}
            </li>
          ))}
        </Liste>
      )
      continue
    }

    if (/^\s*(---|\*\*\*)\s*$/.test(ligne)) {
      blocs.push(<hr key={k} className="amd-hr" />)
      i++
      continue
    }

    if (!ligne.trim()) {
      i++
      continue
    }

    const para: string[] = []
    while (
      i < lignes.length &&
      lignes[i].trim() &&
      !/^(#{1,4})\s/.test(lignes[i]) &&
      !/^```/.test(lignes[i]) &&
      !/^\s*([-*•]|\d+[.)])\s+/.test(lignes[i]) &&
      !/^\s*\|.*\|\s*$/.test(lignes[i])
    ) {
      para.push(lignes[i++])
    }
    blocs.push(
      <p key={k} className="amd-p">
        {para.flatMap((p, j) => (j ? [<br key={`br${j}`} />, ...inline(p, `${k}-${j}`)] : inline(p, `${k}-${j}`)))}
      </p>
    )
  }
  return <div className="amd">{blocs}</div>
}
