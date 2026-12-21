'use client'

// ============================================================================
// components/guides/QuizResultats.tsx — Guides BLG › Quiz : enregistrement et
// consultation des résultats (21/12/2026, demandé par Arnaud)
// ----------------------------------------------------------------------------
//  - injecterPontQuiz(html) : ajoute au quiz HTML (fichier OneDrive, non modifié) un
//    petit script qui, à l'écran « Votre score », envoie le résultat à la page du
//    compagnon (postMessage). Compatible avec « Quiz Antiseches BLG.html » (fonctions
//    start / pick / end, variables Q, order, i, score, answers) ; un autre quiz peut
//    aussi envoyer lui-même { type: 'cgc-quiz-result', score, total, reponses }.
//  - enregistrerResultatQuiz(...) : insertion dans guides_blg_quiz_resultats
//    (identité posée par trigger côté base).
//  - <ResultatsQuiz /> : panneau des résultats. Arnaud V., Marie-Laure B. et Laure V.
//    (table guides_blg_quiz_lecteurs) voient tout le monde ; les autres leurs propres
//    passages. Vues par personne et par question, export CSV (Excel).
// Migration : 20261221b_guides_blg_quiz_resultats.sql
// ============================================================================

import React, { useEffect, useMemo, useState } from 'react'
import { supabase } from '@/lib/supabaseClient'
import { themed, tc } from '@/lib/theme'

export const QUIZ_MESSAGE = 'cgc-quiz-result'

export type ReponseQuiz = { question: string; theme: string | null; choisie: string | null; bonne: string | null; correcte: boolean }
export type ResultatQuizMessage = { type: typeof QUIZ_MESSAGE; score: number; total: number; duree_s: number | null; reponses: ReponseQuiz[] }

type ResultatRow = {
  id: number
  created_at: string
  user_email: string
  user_nom: string | null
  quiz_chemin: string
  score: number
  total: number
  pourcentage: number
  duree_s: number | null
  reponses: ReponseQuiz[]
}

// ── Pont injecté dans le quiz ────────────────────────────────────────────────
const PONT = `<script>
(function () {
  var MSG = '${QUIZ_MESSAGE}';
  var debut = Date.now();
  var choix = [];
  function envoyer(res) { try { parent.postMessage(res, '*'); } catch (e) {} }
  try {
    if (typeof start === 'function') {
      var _start = start;
      start = function () { debut = Date.now(); choix = []; return _start.apply(this, arguments); };
    }
    if (typeof pick === 'function') {
      var _pick = pick;
      pick = function (n) {
        try {
          var q = order[i];
          var bonne = q.opts.find(function (o) { return o.good; });
          choix.push({ question: q.q, theme: q.t || null, choisie: q.opts[n] ? q.opts[n].t : null, bonne: bonne ? bonne.t : null, correcte: !!(q.opts[n] && q.opts[n].good) });
        } catch (e) {}
        return _pick.apply(this, arguments);
      };
    }
    if (typeof end === 'function') {
      var _end = end;
      end = function () {
        var r = _end.apply(this, arguments);
        try {
          envoyer({ type: MSG, score: score, total: Q.length, duree_s: Math.round((Date.now() - debut) / 1000), reponses: choix.slice() });
        } catch (e) {}
        return r;
      };
    }
  } catch (e) {}
})();
</script>`

/** Ajoute le pont de résultats à la fin du document HTML du quiz. */
export function injecterPontQuiz(html: string): string {
  const idx = html.toLowerCase().lastIndexOf('</body>')
  return idx >= 0 ? html.slice(0, idx) + PONT + html.slice(idx) : html + PONT
}

/** Vérifie et normalise un message reçu du quiz. */
export function lireMessageQuiz(data: unknown): ResultatQuizMessage | null {
  if (!data || typeof data !== 'object') return null
  const d = data as Record<string, unknown>
  if (d.type !== QUIZ_MESSAGE) return null
  const score = Number(d.score)
  const total = Number(d.total)
  if (!Number.isFinite(score) || !Number.isFinite(total) || total <= 0 || score < 0 || score > total) return null
  const reponses = Array.isArray(d.reponses)
    ? (d.reponses as Record<string, unknown>[]).slice(0, 500).map((r) => ({
        question: String(r.question ?? '').slice(0, 1000),
        theme: r.theme == null ? null : String(r.theme).slice(0, 200),
        choisie: r.choisie == null ? null : String(r.choisie).slice(0, 1000),
        bonne: r.bonne == null ? null : String(r.bonne).slice(0, 1000),
        correcte: Boolean(r.correcte),
      }))
    : []
  const duree = Number(d.duree_s)
  return { type: QUIZ_MESSAGE, score: Math.round(score), total: Math.round(total), duree_s: Number.isFinite(duree) && duree >= 0 ? Math.round(duree) : null, reponses }
}

export async function enregistrerResultatQuiz(quizChemin: string, quizHash: string | null, r: ResultatQuizMessage): Promise<string | null> {
  const { error } = await supabase.from('guides_blg_quiz_resultats').insert({
    user_email: '-', // remplacé par le trigger (session)
    quiz_chemin: quizChemin,
    quiz_hash: quizHash,
    score: r.score,
    total: r.total,
    duree_s: r.duree_s,
    reponses: r.reponses,
  })
  return error ? error.message : null
}

// ── Panneau des résultats ───────────────────────────────────────────────────
const s = themed({
  panel: { borderRadius: 14, border: '1px solid rgba(255,255,255,0.12)', background: 'rgba(255,255,255,0.03)', padding: 16, marginBottom: 18 },
  head: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, marginBottom: 12 },
  title: { margin: 0, fontFamily: '"Space Grotesk", system-ui, sans-serif', fontSize: 18, fontWeight: 700, color: '#ffffff' },
  muted: { fontSize: 12, color: 'rgba(245,243,236,0.55)' },
  tabs: { display: 'flex', gap: 6 },
  tab: { background: 'rgba(255,255,255,0.06)', color: '#F5F3EC', border: '1px solid rgba(255,255,255,0.14)', borderRadius: 999, padding: '6px 12px', fontSize: 12.5, cursor: 'pointer' },
  tabOn: { background: '#A6A181', color: '#0B1220', border: '1px solid #A6A181', borderRadius: 999, padding: '6px 12px', fontSize: 12.5, fontWeight: 600, cursor: 'pointer' },
  btn: { background: 'rgba(255,255,255,0.08)', color: '#F5F3EC', border: '1px solid rgba(255,255,255,0.16)', borderRadius: 8, padding: '6px 12px', fontSize: 12.5, cursor: 'pointer', whiteSpace: 'nowrap' },
  kpis: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10, marginBottom: 14 },
  kpi: { borderRadius: 12, background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.08)', padding: '10px 12px' },
  kpiVal: { fontFamily: '"Space Grotesk", system-ui, sans-serif', fontSize: 22, fontWeight: 700, color: '#ffffff' },
  kpiLab: { fontSize: 11.5, color: 'rgba(245,243,236,0.6)', marginTop: 2 },
  table: { width: '100%', borderCollapse: 'collapse', fontSize: 13 },
  th: { textAlign: 'left', padding: '8px 10px', fontSize: 11.5, textTransform: 'uppercase', letterSpacing: 0.4, color: 'rgba(245,243,236,0.6)', borderBottom: '1px solid rgba(255,255,255,0.12)', whiteSpace: 'nowrap' },
  td: { padding: '8px 10px', borderBottom: '1px solid rgba(255,255,255,0.06)', color: '#F5F3EC', verticalAlign: 'top' },
  detail: { padding: '8px 10px 12px 28px', background: 'rgba(255,255,255,0.03)', fontSize: 12.5, color: '#E8E4D2' },
  error: { padding: '10px 12px', borderRadius: 10, background: 'rgba(193,104,60,0.15)', border: '1px solid rgba(193,104,60,0.5)', color: '#E07A4E', fontSize: 13 },
})

const dateHeure = (v: string) => new Date(v).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
const duree = (sec: number | null) => (sec == null ? '—' : sec < 60 ? `${sec} s` : `${Math.floor(sec / 60)} min ${String(sec % 60).padStart(2, '0')}`)
const couleurPct = (p: number) => (p >= 75 ? '#5FBF7F' : p >= 50 ? '#E0B04E' : '#E07A4E')

type Personne = { email: string; nom: string; passages: ResultatRow[]; dernier: ResultatRow; meilleur: number }

export function ResultatsQuiz({ quizChemin, version }: { quizChemin: string | null; version: number }) {
  const [rows, setRows] = useState<ResultatRow[] | null>(null)
  const [lecteur, setLecteur] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [vue, setVue] = useState<'personnes' | 'questions' | 'passages'>('personnes')
  const [ouvert, setOuvert] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    void (async () => {
      let req = supabase
        .from('guides_blg_quiz_resultats')
        .select('id, created_at, user_email, user_nom, quiz_chemin, score, total, pourcentage, duree_s, reponses')
        .order('created_at', { ascending: false })
        .limit(5000)
      if (quizChemin) req = req.eq('quiz_chemin', quizChemin)
      const [res, droit] = await Promise.all([req, supabase.rpc('peut_voir_resultats_quiz')])
      if (!active) return
      if (res.error) setError(`Lecture des résultats : ${res.error.message}`)
      else setError(null)
      setRows(((res.data ?? []) as ResultatRow[]).map((r) => ({ ...r, pourcentage: Number(r.pourcentage), reponses: Array.isArray(r.reponses) ? r.reponses : [] })))
      setLecteur(Boolean(droit.data))
    })()
    return () => {
      active = false
    }
  }, [quizChemin, version])

  const personnes = useMemo<Personne[]>(() => {
    const map = new Map<string, Personne>()
    for (const r of rows ?? []) {
      const p = map.get(r.user_email)
      if (!p) map.set(r.user_email, { email: r.user_email, nom: r.user_nom || r.user_email, passages: [r], dernier: r, meilleur: r.pourcentage })
      else {
        p.passages.push(r)
        p.meilleur = Math.max(p.meilleur, r.pourcentage)
      }
    }
    return Array.from(map.values()).sort((a, b) => a.nom.localeCompare(b.nom, 'fr'))
  }, [rows])

  const questions = useMemo(() => {
    const map = new Map<string, { question: string; theme: string | null; bonne: string | null; n: number; ok: number; erreurs: Map<string, number> }>()
    for (const r of rows ?? []) {
      for (const q of r.reponses) {
        const e = map.get(q.question) ?? { question: q.question, theme: q.theme, bonne: q.bonne, n: 0, ok: 0, erreurs: new Map<string, number>() }
        e.n++
        if (q.correcte) e.ok++
        else if (q.choisie) e.erreurs.set(q.choisie, (e.erreurs.get(q.choisie) ?? 0) + 1)
        map.set(q.question, e)
      }
    }
    return Array.from(map.values()).sort((a, b) => a.ok / a.n - b.ok / b.n || b.n - a.n)
  }, [rows])

  const exporter = () => {
    const sep = ';'
    const esc = (v: unknown) => {
      const t = v == null ? '' : String(v)
      return /[";\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t
    }
    const lignes = [['Date', 'Nom', 'E-mail', 'Quiz', 'Score', 'Total', '%', 'Durée (s)', 'Question', 'Thème', 'Réponse donnée', 'Bonne réponse', 'Correcte'].join(sep)]
    for (const r of rows ?? []) {
      const base = [dateHeure(r.created_at), r.user_nom, r.user_email, r.quiz_chemin, r.score, r.total, String(r.pourcentage).replace('.', ','), r.duree_s ?? '']
      if (!r.reponses.length) lignes.push([...base, '', '', '', '', ''].map(esc).join(sep))
      for (const q of r.reponses) lignes.push([...base, q.question, q.theme, q.choisie, q.bonne, q.correcte ? 'oui' : 'non'].map(esc).join(sep))
    }
    const blob = new Blob(['\ufeff' + lignes.join('\r\n')], { type: 'text/csv;charset=utf-8' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `resultats-quiz-blg-${new Date().toISOString().slice(0, 10)}.csv`
    a.click()
    URL.revokeObjectURL(a.href)
  }

  if (error) return <div style={{ ...s.panel }}><div style={s.error}>{error}</div></div>
  if (!rows) return <div style={s.panel}><div style={s.muted}>Chargement des résultats…</div></div>

  const nb = rows.length
  const moy = nb ? rows.reduce((t, r) => t + r.pourcentage, 0) / nb : 0
  const sansFaute = rows.filter((r) => r.score === r.total).length

  return (
    <div style={s.panel}>
      <div style={s.head}>
        <h2 style={s.title}>📊 {lecteur ? 'Résultats du quiz' : 'Mes résultats'}</h2>
        <span style={s.muted}>{lecteur ? 'Tous les participants (visible par Arnaud V., Marie-Laure B. et Laure V.)' : 'Vos passages enregistrés'}</span>
        <span style={{ flex: 1 }} />
        {lecteur && (
          <div style={s.tabs}>
            <button type="button" style={vue === 'personnes' ? s.tabOn : s.tab} onClick={() => setVue('personnes')}>Par personne</button>
            <button type="button" style={vue === 'questions' ? s.tabOn : s.tab} onClick={() => setVue('questions')}>Par question</button>
            <button type="button" style={vue === 'passages' ? s.tabOn : s.tab} onClick={() => setVue('passages')}>Tous les passages</button>
          </div>
        )}
        {nb > 0 && <button type="button" style={s.btn} onClick={exporter}>Exporter (Excel)</button>}
      </div>

      {!nb ? (
        <div style={s.muted}>Aucun quiz terminé pour le moment : le résultat est enregistré automatiquement à l’écran « Votre score ».</div>
      ) : (
        <>
          <div style={s.kpis}>
            {lecteur && <Kpi val={String(personnes.length)} lab="Participants" />}
            <Kpi val={String(nb)} lab="Quiz terminés" />
            <Kpi val={`${moy.toFixed(0)} %`} lab="Score moyen" couleur={couleurPct(moy)} />
            <Kpi val={String(sansFaute)} lab="Sans faute" />
          </div>

          {(!lecteur || vue === 'passages') && (
            <TablePassages rows={rows} avecNom={lecteur} ouvert={ouvert} setOuvert={setOuvert} />
          )}

          {lecteur && vue === 'personnes' && (
            <div style={{ overflowX: 'auto' }}>
              <table style={s.table}>
                <thead>
                  <tr>
                    <th style={s.th}>Participant</th>
                    <th style={s.th}>Passages</th>
                    <th style={s.th}>Dernier score</th>
                    <th style={s.th}>Meilleur</th>
                    <th style={s.th}>Dernier passage</th>
                    <th style={s.th}>À revoir (dernier passage)</th>
                  </tr>
                </thead>
                <tbody>
                  {personnes.map((p) => {
                    const ratees = p.dernier.reponses.filter((q) => !q.correcte)
                    const estOuvert = ouvert === `p:${p.email}`
                    return (
                      <React.Fragment key={p.email}>
                        <tr style={{ cursor: 'pointer' }} onClick={() => setOuvert(estOuvert ? null : `p:${p.email}`)}>
                          <td style={s.td}>{estOuvert ? '▾' : '▸'} <b>{p.nom}</b><div style={s.muted}>{p.email}</div></td>
                          <td style={s.td}>{p.passages.length}</td>
                          <td style={{ ...s.td, color: tc(couleurPct(p.dernier.pourcentage)), fontWeight: 700 }}>{p.dernier.score} / {p.dernier.total} ({p.dernier.pourcentage.toFixed(0)} %)</td>
                          <td style={s.td}>{p.meilleur.toFixed(0)} %</td>
                          <td style={s.td}>{dateHeure(p.dernier.created_at)}</td>
                          <td style={s.td}>{ratees.length ? `${ratees.length} question${ratees.length > 1 ? 's' : ''}` : '—'}</td>
                        </tr>
                        {estOuvert && (
                          <tr>
                            <td colSpan={6} style={s.detail}>
                              {p.passages.map((r) => (
                                <div key={r.id} style={{ marginBottom: 8 }}>
                                  <b>{dateHeure(r.created_at)}</b> — {r.score} / {r.total} ({r.pourcentage.toFixed(0)} %) · {duree(r.duree_s)}
                                  <Erreurs reponses={r.reponses} />
                                </div>
                              ))}
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}

          {lecteur && vue === 'questions' && (
            <div style={{ overflowX: 'auto' }}>
              <table style={s.table}>
                <thead>
                  <tr>
                    <th style={s.th}>Question (les plus ratées en premier)</th>
                    <th style={s.th}>Thème</th>
                    <th style={s.th}>Réussite</th>
                    <th style={s.th}>Réponses</th>
                    <th style={s.th}>Erreur la plus fréquente</th>
                  </tr>
                </thead>
                <tbody>
                  {questions.map((q) => {
                    const pct = (q.ok / q.n) * 100
                    const top = Array.from(q.erreurs.entries()).sort((a, b) => b[1] - a[1])[0]
                    return (
                      <tr key={q.question}>
                        <td style={s.td}>{q.question}<div style={s.muted}>Bonne réponse : {q.bonne ?? '—'}</div></td>
                        <td style={s.td}>{q.theme ?? '—'}</td>
                        <td style={{ ...s.td, color: tc(couleurPct(pct)), fontWeight: 700 }}>{pct.toFixed(0)} %</td>
                        <td style={s.td}>{q.n}</td>
                        <td style={s.td}>{top ? `${top[0]} (${top[1]})` : '—'}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  )
}

function Kpi({ val, lab, couleur }: { val: string; lab: string; couleur?: string }) {
  return (
    <div style={s.kpi}>
      <div style={{ ...s.kpiVal, ...(couleur ? { color: tc(couleur) } : {}) }}>{val}</div>
      <div style={s.kpiLab}>{lab}</div>
    </div>
  )
}

function Erreurs({ reponses }: { reponses: ReponseQuiz[] }) {
  const ko = reponses.filter((q) => !q.correcte)
  if (!reponses.length) return null
  if (!ko.length) return <div style={{ ...s.muted, marginTop: 2 }}>Sans faute.</div>
  return (
    <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
      {ko.map((q, k) => (
        <li key={k} style={{ marginBottom: 3 }}>
          {q.question}
          <div style={s.muted}>Réponse donnée : {q.choisie ?? '—'} · Bonne réponse : {q.bonne ?? '—'}</div>
        </li>
      ))}
    </ul>
  )
}

function TablePassages({ rows, avecNom, ouvert, setOuvert }: { rows: ResultatRow[]; avecNom: boolean; ouvert: string | null; setOuvert: (v: string | null) => void }) {
  return (
    <div style={{ overflowX: 'auto' }}>
      <table style={s.table}>
        <thead>
          <tr>
            <th style={s.th}>Date</th>
            {avecNom && <th style={s.th}>Participant</th>}
            <th style={s.th}>Score</th>
            <th style={s.th}>Durée</th>
            <th style={s.th}>Erreurs</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const cle = `r:${r.id}`
            const estOuvert = ouvert === cle
            const ko = r.reponses.filter((q) => !q.correcte).length
            return (
              <React.Fragment key={r.id}>
                <tr style={{ cursor: 'pointer' }} onClick={() => setOuvert(estOuvert ? null : cle)}>
                  <td style={s.td}>{estOuvert ? '▾' : '▸'} {dateHeure(r.created_at)}</td>
                  {avecNom && <td style={s.td}>{r.user_nom || r.user_email}</td>}
                  <td style={{ ...s.td, color: tc(couleurPct(r.pourcentage)), fontWeight: 700 }}>{r.score} / {r.total} ({r.pourcentage.toFixed(0)} %)</td>
                  <td style={s.td}>{duree(r.duree_s)}</td>
                  <td style={s.td}>{ko || '—'}</td>
                </tr>
                {estOuvert && (
                  <tr>
                    <td colSpan={avecNom ? 5 : 4} style={s.detail}>
                      <Erreurs reponses={r.reponses} />
                    </td>
                  </tr>
                )}
              </React.Fragment>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
