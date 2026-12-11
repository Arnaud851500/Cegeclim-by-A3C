'use client'

/**
 * Écran « Équivalences articles » (menu Stocks & logistique, /stock/equivalences). Créé le 11/12/2026.
 * ---------------------------------------------------------------------------
 * Références de remplacement pour toutes les familles (ex. RAM-G85N5HCE → RAM-Y85N5HAE) :
 * pour chaque référence demandée, des équivalences classées par rang (1 = préférée), avec un
 * commentaire (écarts de prix, d'installation… à valider avec le client) et la dispo de chacune
 * pour 1 unité (même calcul que « Quand puis-je livrer »).
 *
 * Données : table stock_equivalences (aussi alimentée par l'écran « Équivalences R/O AirH2O »,
 * groupe RO_AIRH2O) ; les saisies de cet écran vont dans le groupe GENERAL. « Quand puis-je
 * livrer » propose toutes les équivalences, tous groupes confondus, avec un bouton Basculer.
 * Lecture : droit Stocks. Modification : droits Appro ou Administrateur, verrouillée en base
 * (equivalences_peut_modifier, RLS). Migration 20261211g_equivalences_articles.sql.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { supabase } from '@/lib/supabaseClient'

type Statut = 'DISPO' | 'DATE_FUTURE' | 'SUR_DELAI_APPRO' | 'BLOQUE_APPRO'

type Lien = {
  id: string
  groupe: string
  cible: string
  backup: string
  rang: number
  origine: 'auto' | 'manuel'
  commentaire: string | null
  par: string | null
  le: string | null
}

type Article = {
  designation: string | null
  famille: string | null
  sommeil: boolean
  stock_dispo: number | null
  qte_immediate: number | null
  statut: Statut | null
  date_dispo_complete: string | null
}

type Resultat = { ref: string; designation: string | null; famille: string | null; prix: number | null; stock_disponible: number | null }

const LIB_GROUPE: Record<string, string> = { RO_AIRH2O: 'R/O AirH2O', GENERAL: 'Général' }

function fmtDate(iso: string | null) {
  if (!iso) return '—'
  const [a, m, j] = iso.slice(0, 10).split('-')
  return `${j}/${m}/${a.slice(2)}`
}

function fmtQte(n: number | null | undefined) {
  if (n === null || n === undefined) return '—'
  return new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 }).format(n)
}

function messageErreur(e: { message?: string; code?: string } | null) {
  if (!e) return 'Erreur inconnue'
  if (e.code === '42501' || /row-level security/i.test(e.message || '')) return 'Modification réservée aux droits Appro ou Administrateur.'
  if (e.code === '23505') return 'Cette équivalence existe déjà.'
  return e.message || 'Erreur inconnue'
}

function PastilleDispo({ a }: { a: Article | undefined }) {
  if (!a || !a.statut) return <span className="eqPill neutre">dispo inconnue</span>
  switch (a.statut) {
    case 'DISPO':
      return <span className="eqPill vert" title={`Stock dispo ${fmtQte(a.stock_dispo)}`}>dispo · {fmtQte(a.qte_immediate)} promettables</span>
    case 'DATE_FUTURE':
      return <span className="eqPill orange" title={`Stock dispo ${fmtQte(a.stock_dispo)}`}>dépôt le {fmtDate(a.date_dispo_complete)}</span>
    case 'SUR_DELAI_APPRO':
      return <span className="eqPill rouge">appro à passer · {fmtDate(a.date_dispo_complete)}</span>
    case 'BLOQUE_APPRO':
      return <span className="eqPill rouge">bloqué appro</span>
  }
}

/** Recherche d'article dans toute la base SAGE (rpc rechercher_article_equivalence). */
function ChoixArticle({ placeholder, exclure, onChoix, desactive }: {
  placeholder: string
  exclure: Set<string>
  onChoix: (r: Resultat) => void
  desactive?: boolean
}) {
  const [q, setQ] = useState('')
  const [res, setRes] = useState<Resultat[]>([])
  const [ouvert, setOuvert] = useState(false)

  useEffect(() => {
    const t0 = q.trim()
    if (t0.length < 2) return
    let annule = false
    const t = setTimeout(async () => {
      const { data } = await supabase.rpc('rechercher_article_equivalence', { p_q: t0 })
      if (!annule) setRes(((data || []) as Resultat[]).filter((r) => !exclure.has(r.ref.toUpperCase())))
    }, 250)
    return () => { annule = true; clearTimeout(t) }
  }, [q, exclure])

  return (
    <div className="eqChoix">
      <input
        className="eqInput"
        value={q}
        disabled={desactive}
        placeholder={placeholder}
        onChange={(e) => { setQ(e.target.value); setOuvert(true); if (e.target.value.trim().length < 2) setRes([]) }}
        onFocus={() => setOuvert(true)}
        onBlur={() => setTimeout(() => setOuvert(false), 150)}
      />
      {ouvert && res.length > 0 && (
        <div className="eqSuggest">
          {res.slice(0, 12).map((r) => (
            <button
              key={r.ref}
              type="button"
              className="eqSuggestItem"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => { onChoix(r); setQ(''); setRes([]); setOuvert(false) }}
            >
              <span className="eqMono">{r.ref}</span>
              <span className="eqSuggestDesign">{r.designation}</span>
              <span className="eqDoux">stock {fmtQte(r.stock_disponible)}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

export default function EquivalencesArticlesPage() {
  const [liens, setLiens] = useState<Lien[]>([])
  const [articles, setArticles] = useState<Record<string, Article>>({})
  const [peutModifier, setPeutModifier] = useState(false)
  const [chargement, setChargement] = useState(true)
  const [enCours, setEnCours] = useState(false)
  const [erreur, setErreur] = useState<string | null>(null)
  const [filtre, setFiltre] = useState('')
  const [nonDispoSeules, setNonDispoSeules] = useState(false)
  const [groupe, setGroupe] = useState<string>('')
  // Références demandées ajoutées à l'écran, sans équivalence enregistrée pour l'instant.
  const [nouvelles, setNouvelles] = useState<Resultat[]>([])

  const charger = useCallback(async () => {
    const { data, error } = await supabase.rpc('get_equivalences_articles')
    setChargement(false)
    if (error) { setErreur(messageErreur(error)); return }
    const d = (data || {}) as { liens?: Lien[]; articles?: Record<string, Article>; peut_modifier?: boolean }
    setLiens((d.liens || []).map((l) => ({ ...l, rang: Number(l.rang) || 0 })))
    setArticles(d.articles || {})
    setPeutModifier(Boolean(d.peut_modifier))
  }, [])

  useEffect(() => {
    let actif = true
    void supabase.rpc('get_equivalences_articles').then(({ data, error }) => {
      if (!actif) return
      setChargement(false)
      if (error) { setErreur(messageErreur(error)); return }
      const d = (data || {}) as { liens?: Lien[]; articles?: Record<string, Article>; peut_modifier?: boolean }
      setLiens((d.liens || []).map((l) => ({ ...l, rang: Number(l.rang) || 0 })))
      setArticles(d.articles || {})
      setPeutModifier(Boolean(d.peut_modifier))
    })
    return () => { actif = false }
  }, [])

  const executer = useCallback(async (action: () => Promise<{ error: { message?: string; code?: string } | null }>) => {
    setEnCours(true)
    setErreur(null)
    const { error } = await action()
    if (error) setErreur(messageErreur(error))
    await charger()
    setEnCours(false)
  }, [charger])

  // ── Regroupement par référence demandée ──────────────────────────────
  const cibles = useMemo(() => {
    const m = new Map<string, Lien[]>()
    for (const l of liens) {
      const t = m.get(l.cible) || []
      t.push(l)
      m.set(l.cible, t)
    }
    for (const n of nouvelles) if (!m.has(n.ref)) m.set(n.ref, [])
    const f = filtre.trim().toUpperCase()
    return Array.from(m.entries())
      .map(([cible, ls]) => ({ cible, liens: ls.sort((a, b) => a.rang - b.rang || a.backup.localeCompare(b.backup)) }))
      .filter((c) => !groupe || c.liens.some((l) => l.groupe === groupe) || (groupe === 'GENERAL' && c.liens.length === 0))
      .filter((c) => !nonDispoSeules || articles[c.cible]?.statut !== 'DISPO')
      .filter((c) => !f || c.cible.includes(f) || (articles[c.cible]?.designation || '').toUpperCase().includes(f)
        || c.liens.some((l) => l.backup.includes(f) || (articles[l.backup]?.designation || '').toUpperCase().includes(f)))
      .sort((a, b) => a.cible.localeCompare(b.cible))
  }, [liens, nouvelles, articles, filtre, nonDispoSeules, groupe])

  const groupes = useMemo(() => Array.from(new Set(liens.map((l) => l.groupe))).sort(), [liens])
  const toutesCibles = useMemo(() => new Set([...liens.map((l) => l.cible), ...nouvelles.map((n) => n.ref)]), [liens, nouvelles])

  // ── Actions ──────────────────────────────────────────────────────────
  const ajouterEquivalence = (cible: string, ls: Lien[], r: Resultat) => {
    const ref = r.ref.toUpperCase()
    if (ref === cible) { setErreur('Une référence ne peut pas être sa propre équivalence.'); return }
    if (ls.some((l) => l.backup === ref)) { setErreur(`${ref} est déjà une équivalence de ${cible}.`); return }
    const rang = ls.reduce((m, l) => Math.max(m, l.rang), 0) + 1
    void executer(async () => {
      const res = await supabase.from('stock_equivalences').insert({ groupe: 'GENERAL', ref_cible: cible, ref_backup: ref, rang, origine: 'manuel' })
      if (!res.error) setNouvelles((p) => p.filter((n) => n.ref !== cible))
      return res
    })
  }

  const deplacer = (ls: Lien[], i: number, sens: -1 | 1) => {
    const a = ls[i]
    const b = ls[i + sens]
    if (!a || !b) return
    // Renumérote 1..n dans le nouvel ordre (les rangs saisis à l'écran R/O peuvent avoir des trous).
    const ordre = [...ls]
    ordre[i] = b
    ordre[i + sens] = a
    void executer(async () => {
      for (let k = 0; k < ordre.length; k++) {
        const l = ordre[k]
        if (l.rang === k + 1 && l !== a && l !== b) continue
        const res = await supabase.from('stock_equivalences').update({ rang: k + 1, origine: 'manuel' }).eq('id', l.id)
        if (res.error) return res
      }
      return { error: null }
    })
  }

  const enregistrerCommentaire = (l: Lien, texte: string) => {
    const v = texte.trim() || null
    if (v === (l.commentaire || null)) return
    void executer(async () => await supabase.from('stock_equivalences').update({ commentaire: v, origine: 'manuel' }).eq('id', l.id))
  }

  const supprimer = (l: Lien) => {
    if (!window.confirm(`Retirer ${l.backup} des équivalences de ${l.cible} ?`)) return
    void executer(async () => await supabase.from('stock_equivalences').delete().eq('id', l.id))
  }

  const nbNonDispo = useMemo(() => Array.from(toutesCibles).filter((c) => articles[c] && articles[c].statut !== 'DISPO').length, [toutesCibles, articles])

  return (
    <div className="eq">
      <style>{CSS}</style>
      <header className="eqHead">
        <div className="eqKicker">STOCKS &amp; LOGISTIQUE</div>
        <h1 className="eqTitre">Équivalences articles</h1>
        <p className="eqLead">
          Références de remplacement à proposer quand une référence n’est pas disponible, classées par rang (1 = préférée).
          Elles apparaissent dans <Link href="/quand-livrer">Quand puis-je livrer ?</Link> sur les lignes concernées, avec un bouton « Basculer ».
          Dispo affichée pour 1 unité, au même calcul que « Quand puis-je livrer ». Les équivalences de pompes à chaleur AirH2O 600 / 800
          se gèrent aussi dans <Link href="/stock/equivalences-ro">Équivalences R/O AirH2O</Link> (solutions complètes et primes).
        </p>
      </header>

      <div className="eqBarre">
        <input className="eqInput eqFiltre" value={filtre} onChange={(e) => setFiltre(e.target.value)} placeholder="Filtrer : référence ou désignation" />
        <select className="eqInput eqSelect" value={groupe} onChange={(e) => setGroupe(e.target.value)}>
          <option value="">Tous les groupes</option>
          {groupes.map((g) => <option key={g} value={g}>{LIB_GROUPE[g] ?? g}</option>)}
        </select>
        <label className="eqCase">
          <input type="checkbox" checked={nonDispoSeules} onChange={(e) => setNonDispoSeules(e.target.checked)} />
          Références demandées non dispo seulement ({nbNonDispo})
        </label>
        {enCours && <span className="eqDoux">Enregistrement…</span>}
      </div>

      {peutModifier ? (
        <div className="eqAjout">
          <span className="eqAjoutLib">Nouvelle référence demandée :</span>
          <ChoixArticle
            placeholder="Chercher la référence à remplacer (ex. RAM-G85)"
            exclure={toutesCibles}
            desactive={enCours}
            onChoix={(r) => { setNouvelles((p) => [...p, { ...r, ref: r.ref.toUpperCase() }]); setFiltre(r.ref.toUpperCase()) }}
          />
        </div>
      ) : (
        !chargement && <div className="eqMsg">Consultation seule : la saisie des équivalences est réservée aux droits Appro ou Administrateur.</div>
      )}

      {erreur && <div className="eqMsg eqErr">{erreur}</div>}
      {chargement && <div className="eqMsg">Chargement…</div>}

      <div className="eqListe">
        {cibles.map(({ cible, liens: ls }) => {
          const a = articles[cible]
          const nouvelle = nouvelles.find((n) => n.ref === cible)
          return (
            <section key={cible} className="eqCarte">
              <div className="eqCarteTete">
                <span className="eqMono eqCible">{cible}</span>
                <span className="eqDesign">{a?.designation ?? nouvelle?.designation ?? '—'}</span>
                {a?.sommeil && <span className="eqBadge err">sommeil</span>}
                {a ? <PastilleDispo a={a} /> : <span className="eqDoux">dispo calculée après enregistrement</span>}
                <Link className="eqLien" href={`/quand-livrer?liste=${encodeURIComponent(`${cible};1`)}`} title="Ouvrir dans « Quand puis-je livrer ? » pour 1 unité">Quand livrer ↗</Link>
              </div>
              {ls.length === 0 && <div className="eqVide">Aucune équivalence : ajoutez-en une ci-dessous.</div>}
              {ls.map((l, i) => {
                const b = articles[l.backup]
                return (
                  <div key={l.id} className="eqLigne">
                    <span className="eqRang">
                      {peutModifier && (
                        <span className="eqFleches">
                          <button type="button" disabled={enCours || i === 0} onClick={() => deplacer(ls, i, -1)} title="Monter">▲</button>
                          <button type="button" disabled={enCours || i === ls.length - 1} onClick={() => deplacer(ls, i, 1)} title="Descendre">▼</button>
                        </span>
                      )}
                      rang {i + 1}
                    </span>
                    <span className="eqMono">{l.backup}</span>
                    <span className="eqDesign" title={b?.designation ?? ''}>{b?.designation ?? '—'}</span>
                    <span className="eqDispo">
                      {b?.sommeil && <span className="eqBadge err">sommeil</span>}
                      <PastilleDispo a={b} />
                    </span>
                    {peutModifier ? (
                      <input
                        key={`${l.id}-${l.commentaire ?? ''}`}
                        className="eqInput eqCom"
                        defaultValue={l.commentaire ?? ''}
                        placeholder="Commentaire (écart de prix, d’installation…)"
                        disabled={enCours}
                        onBlur={(e) => enregistrerCommentaire(l, e.target.value)}
                        onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
                      />
                    ) : (
                      <span className="eqCom eqDoux">{l.commentaire ?? ''}</span>
                    )}
                    <span className="eqMeta" title={l.par ? `Modifiée par ${l.par}${l.le ? ` le ${fmtDate(l.le)}` : ''}` : ''}>
                      {LIB_GROUPE[l.groupe] ?? l.groupe} · {l.origine === 'auto' ? 'auto' : 'saisie'}
                    </span>
                    {peutModifier && (
                      <button type="button" className="eqSuppr" disabled={enCours} onClick={() => supprimer(l)} title="Retirer cette équivalence">✕</button>
                    )}
                  </div>
                )
              })}
              {peutModifier && (
                <div className="eqLigneAjout">
                  <ChoixArticle
                    placeholder={`Ajouter une équivalence à ${cible}`}
                    exclure={new Set([cible, ...ls.map((l) => l.backup)])}
                    desactive={enCours}
                    onChoix={(r) => ajouterEquivalence(cible, ls, r)}
                  />
                </div>
              )}
            </section>
          )
        })}
        {!chargement && cibles.length === 0 && <div className="eqMsg">Aucune équivalence ne correspond au filtre.</div>}
      </div>
    </div>
  )
}

const CSS = `
.eq { color: var(--cg-ink); max-width: 1500px; margin: 0 auto; padding: 14px 22px 40px; }
.eqHead { margin-bottom: 12px; }
.eqKicker { font-size: 11px; letter-spacing: 0.18em; font-weight: 700; color: var(--cg-sauge); }
.eqTitre { font-size: 26px; font-weight: 700; margin: 0 0 4px; }
.eqLead { margin: 0; font-size: 13px; line-height: 1.5; color: rgba(var(--cg-ink-rgb),0.65); max-width: 1100px; }
.eqLead a, .eqLien { color: var(--cg-accent); text-decoration: underline; text-underline-offset: 3px; }
.eqBarre { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 14px; margin: 10px 0; }
.eqInput { font: inherit; font-size: 14px; color: var(--cg-ink); background: rgba(var(--cg-ink-rgb),0.05); border: 1px solid rgba(var(--cg-ink-rgb),0.2); border-radius: 10px; padding: 7px 11px; outline: none; }
.eqInput:focus { border-color: var(--cg-accent); }
.eqFiltre { width: 320px; max-width: 100%; }
.eqSelect { padding: 7px 8px; }
.eqCase { display: flex; align-items: center; gap: 6px; font-size: 13px; }
.eqAjout { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; margin: 6px 0 12px; padding: 10px 12px; border-radius: 12px; border: 1px dashed rgba(var(--cg-ink-rgb),0.3); }
.eqAjoutLib { font-weight: 700; font-size: 14px; }
.eqChoix { position: relative; flex: 1 1 360px; max-width: 520px; }
.eqChoix .eqInput { width: 100%; }
.eqSuggest { position: absolute; z-index: 30; top: calc(100% + 4px); left: 0; right: 0; background: var(--cg-surface); border: 1px solid rgba(var(--cg-ink-rgb),0.16); border-radius: 10px; box-shadow: 0 14px 34px rgba(0,0,0,0.25); max-height: 340px; overflow: auto; padding: 4px; }
.eqSuggestItem { display: grid; grid-template-columns: 170px 1fr auto; gap: 10px; width: 100%; text-align: left; border: 0; background: transparent; color: var(--cg-ink); font: inherit; font-size: 13px; padding: 7px 8px; border-radius: 7px; cursor: pointer; }
.eqSuggestItem:hover { background: rgba(var(--cg-ink-rgb),0.08); }
.eqSuggestDesign { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.eqMono { font-family: 'IBM Plex Mono', ui-monospace, monospace; font-weight: 600; white-space: nowrap; }
.eqDoux { font-size: 12px; color: rgba(var(--cg-ink-rgb),0.55); }
.eqMsg { margin: 8px 0; padding: 9px 12px; border-radius: 10px; background: rgba(var(--cg-ink-rgb),0.06); font-size: 13.5px; }
.eqErr { background: var(--cg-danger-bg); color: var(--cg-danger-text); border: 1px solid var(--cg-danger-border); }
.eqListe { display: flex; flex-direction: column; gap: 10px; }
.eqCarte { border: 1px solid rgba(var(--cg-ink-rgb),0.12); border-radius: 12px; overflow: visible; background: rgba(var(--cg-ink-rgb),0.02); }
.eqCarteTete { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 12px; padding: 8px 14px; background: rgba(var(--cg-ink-rgb),0.06); border-radius: 12px 12px 0 0; }
.eqCible { font-size: 15.5px; }
.eqCarteTete .eqDesign { flex: 1 1 260px; }
.eqDesign { font-size: 13px; color: rgba(var(--cg-ink-rgb),0.65); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
.eqVide { padding: 8px 14px; font-size: 13px; color: rgba(var(--cg-ink-rgb),0.55); }
.eqLigne { display: grid; grid-template-columns: 96px 170px minmax(160px, 1fr) minmax(190px, 230px) minmax(200px, 1fr) 130px 30px; gap: 10px; align-items: center; padding: 5px 14px; border-top: 1px solid rgba(var(--cg-ink-rgb),0.07); font-size: 13.5px; }
.eqRang { display: flex; align-items: center; gap: 6px; font-weight: 700; font-size: 12.5px; color: rgba(var(--cg-ink-rgb),0.75); }
.eqFleches { display: inline-flex; flex-direction: column; }
.eqFleches button { border: 0; background: transparent; color: rgba(var(--cg-ink-rgb),0.6); font-size: 10px; line-height: 1; padding: 1px 3px; cursor: pointer; }
.eqFleches button:disabled { opacity: 0.25; cursor: default; }
.eqDispo { display: flex; align-items: center; gap: 6px; }
.eqCom { width: 100%; font-size: 13px; padding: 5px 9px; }
.eqMeta { font-size: 11.5px; color: rgba(var(--cg-ink-rgb),0.5); white-space: nowrap; }
.eqSuppr { border: 0; background: transparent; color: var(--cg-danger-text); font-size: 15px; cursor: pointer; }
.eqSuppr:disabled { opacity: 0.4; }
.eqLigneAjout { padding: 6px 14px 10px 120px; border-top: 1px solid rgba(var(--cg-ink-rgb),0.07); }
.eqPill { display: inline-block; font-size: 12px; font-weight: 700; padding: 2px 9px; border-radius: 999px; white-space: nowrap; color: #fff; }
.eqPill.vert { background: #2E8B57; }
.eqPill.orange { background: #D9861C; }
.eqPill.rouge { background: #C8372D; }
.eqPill.neutre { background: rgba(var(--cg-ink-rgb),0.12); color: rgba(var(--cg-ink-rgb),0.7); }
.eqBadge { font-size: 11px; font-weight: 700; padding: 1px 7px; border-radius: 999px; }
.eqBadge.err { background: var(--cg-danger-bg); color: var(--cg-danger-text); }
@media (max-width: 1000px) {
  .eqLigne { grid-template-columns: 90px 1fr auto; }
  .eqLigne .eqDesign, .eqLigne .eqCom, .eqLigne .eqMeta { grid-column: 2 / -1; }
  .eqLigneAjout { padding-left: 14px; }
}
`
