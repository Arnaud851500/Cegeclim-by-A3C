'use client'

/**
 * components/transport/OngletContraintes.tsx — Organisation du transport, onglet
 * « Contraintes de livraison » (30/12/2026).
 *
 * Téléphones, horaires et consignes d'accès par client et par lieu de livraison
 * (table transport_contraintes) : consultation, création, modification, import Excel
 * (colonnes « Nom Prénom », « Adresse », « Tel / Infos », « CP + Ville »).
 * Le n° de client est trouvé par rapprochement avec les fiches BLG ; un cas douteux
 * reste « à vérifier », avec ses candidats à choisir d'un clic.
 *
 * SQL : supabase/migrations/20261230b_transport_contraintes_livraison.sql
 */

import React, { useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '@/lib/supabaseClient'
import type { Contrainte } from '@/lib/transport'

type Client = { numero: string; nom: string; ville: string | null }
type Saisie = { lieu: string; adresse: string; code_postal: string; ville: string; info: string; actif: boolean; client: Client | null; clientModifie: boolean }
type LigneFichier = { lieu: string; adresse: string; code_postal: string; ville: string; info: string }

const ETATS: Record<Contrainte['rapprochement'], { l: string; bg: string; fg: string; aide: string }> = {
  auto: { l: 'Rapproché', bg: '#E9F5EA', fg: '#2F6F33', aide: 'Client trouvé automatiquement (nom, code postal, téléphone, rue)' },
  manuel: { l: 'Choisi', bg: '#E8F0FB', fg: '#1D4F91', aide: 'Client choisi à la main' },
  a_verifier: { l: 'À vérifier', bg: '#FFF3DC', fg: '#8A5A00', aide: 'Un ou plusieurs clients possibles : choisissez le bon' },
  aucun: { l: 'Sans client', bg: '#F6DCD0', fg: '#8B3A1C', aide: 'Aucun client ressemblant : la contrainte ne s’applique à aucun BL' },
}
const VIDE: Saisie = { lieu: '', adresse: '', code_postal: '', ville: '', info: '', actif: true, client: null, clientModifie: false }
const CHAMP = 'w-full rounded border border-[#D6D1C3] px-1.5 py-1 text-[12px]'

const sansAccent = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
const nettoyer = (t: string) => t.replace(/\s+/g, ' ').trim()
/** Téléphone seul, sans consigne d'accès ni horaire. */
const telSeul = (info: string) => !/[a-z]{3,}/i.test(info.replace(/\btel\b/gi, ''))

/** Lit la première feuille : les colonnes sont retrouvées par leur titre. */
async function lireFichier(fichier: File): Promise<LigneFichier[]> {
  const ExcelJS = (await import('exceljs')).default
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(await fichier.arrayBuffer())
  const ws = wb.worksheets[0]
  if (!ws) throw new Error('aucune feuille')
  const titres = new Map<number, string>()
  ws.getRow(1).eachCell((c, i) => titres.set(i, sansAccent(nettoyer(c.text))))
  const col = (re: RegExp) => Array.from(titres.entries()).find(([, t]) => re.test(t))?.[0]
  const cNom = col(/^nom/), cAdr = col(/^adresse/), cInfo = col(/tel|info/), cVille = col(/^cp|ville/)
  if (!cNom || !cInfo || !cVille) throw new Error('colonnes attendues en ligne 1 : « Nom Prénom », « Adresse », « Tel / Infos », « CP + Ville »')
  const lignes: LigneFichier[] = []
  ws.eachRow((r, n) => {
    if (n === 1) return
    const t = (c?: number) => (c ? nettoyer(r.getCell(c).text || '') : '')
    const cpVille = t(cVille)
    const m = cpVille.match(/^(\d{5})\s*(.*)$/)
    const l = { lieu: t(cNom), adresse: t(cAdr), code_postal: m ? m[1] : '', ville: m ? m[2] : cpVille, info: t(cInfo) }
    if (l.lieu) lignes.push(l)
  })
  return lignes
}

function ChoixClient({ valeur, onChange }: { valeur: Client | null; onChange: (c: Client | null) => void }) {
  const [q, setQ] = useState('')
  const [res, setRes] = useState<Client[] | null>(null)
  useEffect(() => {
    const v = q.trim()
    if (v.length < 2) return
    let courant = true
    const t = setTimeout(async () => {
      const { data } = await supabase.rpc('transport_clients_chercher', { p_recherche: v })
      if (courant) setRes((data || []) as Client[])
    }, 250)
    return () => { courant = false; clearTimeout(t) }
  }, [q])
  if (valeur) {
    return <div className="text-[12px]"><b>{valeur.numero}</b> {valeur.nom} <button type="button" className="ml-1 text-[#2F6FB0] underline" onClick={() => { setQ(''); setRes(null); onChange(null) }}>changer</button></div>
  }
  return (
    <div className="relative">
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="N°, nom ou ville du client" aria-label="Chercher un client" className={CHAMP} />
      {q.trim().length >= 2 && res && (
        <div className="absolute z-30 mt-1 max-h-56 w-72 overflow-auto rounded border border-[#D6D1C3] bg-white p-1 shadow-lg">
          {res.map((c) => <button type="button" key={c.numero} onClick={() => onChange(c)} className="block w-full rounded px-1.5 py-1 text-left text-[12px] hover:bg-[#F3EFFA]"><b>{c.numero}</b> {c.nom} <span className="text-[#8A8474]">{c.ville}</span></button>)}
          {!res.length && <div className="px-1.5 py-1 text-[11px] text-[#8A8474]">Aucun client</div>}
        </div>
      )}
    </div>
  )
}

export default function OngletContraintes({ lignes, recharger, setErreur, setMessage }: {
  lignes: Contrainte[]
  recharger: () => Promise<void>
  setErreur: (m: string | null) => void
  setMessage: (m: string | null) => void
}) {
  const [recherche, setRecherche] = useState('')
  const [etat, setEtat] = useState<Contrainte['rapprochement'] | 'tous'>('tous')
  const [consignes, setConsignes] = useState(false)
  const [edition, setEdition] = useState<number | 'nouvelle' | null>(null)
  const [saisie, setSaisie] = useState<Saisie>(VIDE)
  const [occupe, setOccupe] = useState(false)
  const [nb, setNb] = useState(200)
  const [aImporter, setAImporter] = useState<{ nom: string; lignes: LigneFichier[] } | null>(null)
  const [remplacer, setRemplacer] = useState(false)
  const refFichier = useRef<HTMLInputElement>(null)

  const comptes = useMemo(() => {
    const m: Record<string, number> = {}
    lignes.forEach((l) => { m[l.rapprochement] = (m[l.rapprochement] || 0) + 1 })
    return m
  }, [lignes])

  const visibles = useMemo(() => {
    const mots = sansAccent(recherche).split(/\s+/).filter(Boolean)
    return lignes.filter((l) => {
      if (l.id === edition) return true
      if (etat !== 'tous' && l.rapprochement !== etat) return false
      if (consignes && telSeul(l.info)) return false
      if (!mots.length) return true
      const t = sansAccent([l.numero_client, l.client_nom, l.lieu, l.adresse, l.code_postal, l.ville, l.info].join(' '))
      return mots.every((m) => t.includes(m))
    })
  }, [lignes, recherche, etat, consignes, edition])

  /** Exécute une écriture, affiche l'erreur éventuelle, puis relit la table. */
  async function ecrire(action: () => PromiseLike<{ error: { message: string; code?: string } | null }>, ok: string) {
    setOccupe(true)
    setErreur(null)
    const { error } = await action()
    if (error) {
      setOccupe(false)
      setErreur(error.code === '23505' ? 'Ce lieu existe déjà à cette adresse : modifiez la ligne existante.' : error.message)
      return false
    }
    await recharger()
    setOccupe(false)
    setMessage(ok)
    return true
  }

  function editer(l: Contrainte | null) {
    setEdition(l ? l.id : 'nouvelle')
    setSaisie(l
      ? { lieu: l.lieu, adresse: l.adresse || '', code_postal: l.code_postal || '', ville: l.ville || '', info: l.info, actif: l.actif, client: l.numero_client ? { numero: l.numero_client, nom: l.client_nom || '', ville: null } : null, clientModifie: false }
      : VIDE)
  }

  async function enregistrer() {
    if (!saisie.lieu.trim() || !saisie.info.trim()) { setErreur('Le lieu et l’info de livraison sont obligatoires.'); return }
    const champs = {
      lieu: saisie.lieu, adresse: saisie.adresse.trim() || null, code_postal: saisie.code_postal.trim() || null, ville: saisie.ville.trim() || null, info: saisie.info, actif: saisie.actif,
      ...(saisie.clientModifie ? { numero_client: saisie.client?.numero || null, client_nom: saisie.client?.nom || null, rapprochement: saisie.client ? 'manuel' : 'aucun', candidats: [] } : {}),
    }
    const ok = await ecrire(async () => {
      if (edition !== 'nouvelle') return supabase.from('transport_contraintes').update(champs).eq('id', edition as number)
      const res = await supabase.from('transport_contraintes').insert(champs)
      // Sans client choisi, le rapprochement automatique est tenté.
      if (res.error || saisie.client) return res
      return supabase.rpc('transport_contraintes_rapprocher')
    }, edition === 'nouvelle' ? 'Contrainte ajoutée.' : 'Contrainte enregistrée.')
    if (ok) setEdition(null)
  }

  const choisir = (l: Contrainte, c: Client) => ecrire(
    () => supabase.from('transport_contraintes').update({ numero_client: c.numero, client_nom: c.nom, rapprochement: 'manuel' }).eq('id', l.id),
    `${l.lieu} rattaché au client ${c.numero}.`)

  async function supprimer(l: Contrainte) {
    if (!window.confirm(`Supprimer la contrainte de « ${l.lieu} » ?\n\nPour la suspendre sans la perdre, décochez plutôt « Active ».`)) return
    if (await ecrire(() => supabase.from('transport_contraintes').delete().eq('id', l.id), 'Contrainte supprimée.')) setEdition(null)
  }

  async function ouvrirFichier(f: File | undefined) {
    if (refFichier.current) refFichier.current.value = ''
    if (!f) return
    setErreur(null)
    try {
      const lues = await lireFichier(f)
      if (!lues.length) throw new Error('aucune ligne')
      setRemplacer(false)
      setAImporter({ nom: f.name, lignes: lues })
    } catch (e) {
      setErreur(`Fichier illisible : ${e instanceof Error ? e.message : String(e)}`)
    }
  }

  async function importer() {
    if (!aImporter) return
    setOccupe(true)
    setErreur(null)
    const { data, error } = await supabase.rpc('transport_contraintes_importer', { p_lignes: aImporter.lignes, p_remplacer: remplacer })
    if (error) { setOccupe(false); setErreur(`Import : ${error.message}`); return }
    const r = data as { lues: number; retenues: number; nouvelles: number; modifiees: number; conservees: number }
    await recharger()
    setOccupe(false)
    setAImporter(null)
    setMessage(`Import terminé : ${r.lues} lignes lues, ${r.nouvelles} ajoutées, ${r.modifiees} modifiées${r.conservees ? `, ${r.conservees} déjà présentes avec une info différente (non remplacées)` : ''}${r.lues > r.retenues ? `, ${r.lues - r.retenues} écartées (doublons ou sans info)` : ''}.`)
  }

  const formulaire = (l: Contrainte | null) => (
    <tr key={l?.id ?? 'nouvelle'} className="border-t border-[#E7E4D8] bg-[#FBF9F2] align-top">
      <td className="px-2 py-2"><ChoixClient valeur={saisie.client} onChange={(client) => setSaisie((s) => ({ ...s, client, clientModifie: true }))} />{!l && !saisie.client && <div className="mt-1 text-[10.5px] text-[#8A8474]">Laissé vide : recherche automatique</div>}</td>
      <td className="px-2 py-2"><input aria-label="Lieu" placeholder="Nom du lieu" className={CHAMP} value={saisie.lieu} onChange={(e) => setSaisie({ ...saisie, lieu: e.target.value })} /></td>
      <td className="px-2 py-2">
        <input aria-label="Adresse" placeholder="Adresse" className={CHAMP} value={saisie.adresse} onChange={(e) => setSaisie({ ...saisie, adresse: e.target.value })} />
        <div className="mt-1 flex gap-1">
          <input aria-label="Code postal" placeholder="CP" className={`${CHAMP} !w-16`} value={saisie.code_postal} onChange={(e) => setSaisie({ ...saisie, code_postal: e.target.value })} />
          <input aria-label="Ville" placeholder="Ville" className={CHAMP} value={saisie.ville} onChange={(e) => setSaisie({ ...saisie, ville: e.target.value })} />
        </div>
      </td>
      <td className="px-2 py-2"><textarea aria-label="Info / Tel" placeholder="Téléphone, horaires, accès…" rows={3} className={CHAMP} value={saisie.info} onChange={(e) => setSaisie({ ...saisie, info: e.target.value })} /></td>
      <td className="px-2 py-2"><label className="flex items-center gap-1"><input type="checkbox" checked={saisie.actif} onChange={(e) => setSaisie({ ...saisie, actif: e.target.checked })} /> Active</label></td>
      <td className="whitespace-nowrap px-2 py-2 text-right">
        <button disabled={occupe} onClick={() => void enregistrer()} className="rounded bg-[#3D8B5F] px-2 py-1 font-semibold text-white disabled:opacity-50">Enregistrer</button>
        <button onClick={() => setEdition(null)} className="ml-1 rounded border border-[#D6D1C3] bg-white px-2 py-1">Annuler</button>
        {l && <div className="mt-1"><button disabled={occupe} onClick={() => void supprimer(l)} className="text-[11px] text-[#C1683C] underline">Supprimer</button></div>}
      </td>
    </tr>
  )

  return (
    <section className="rounded-lg bg-white p-3 shadow-sm">
      <p className="mb-2 text-[12px] text-[#6B6656]">
        L’info d’un client est ajoutée à la consigne de livraison de ses BL : liste, tournées, PDF, Excel et portail transporteur. Si le client a plusieurs lieux, celui de l’adresse livrée est retenu ; à défaut, l’info est précédée du lieu concerné. Une tournée déjà validée n’est pas modifiée.
      </p>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <input value={recherche} onChange={(e) => { setRecherche(e.target.value); setNb(200) }} placeholder="Client, lieu, ville, info…" aria-label="Rechercher une contrainte" className="w-64 rounded border border-[#D6D1C3] px-2 py-1 text-[12px]" />
        {(['tous', 'auto', 'manuel', 'a_verifier', 'aucun'] as const).map((k) => (
          <button key={k} onClick={() => { setEtat(k); setNb(200) }} title={k === 'tous' ? undefined : ETATS[k].aide} className={`rounded border px-2 py-1 text-[12px] ${etat === k ? 'border-[#5B3A8E] bg-[#F3EFFA] font-semibold text-[#5B3A8E]' : 'border-[#D6D1C3] bg-white'}`}>
            {k === 'tous' ? 'Toutes' : ETATS[k].l} <span className="text-[#8A8474]">{k === 'tous' ? lignes.length : comptes[k] || 0}</span>
          </button>
        ))}
        <label className="flex items-center gap-1 text-[12px]"><input type="checkbox" checked={consignes} onChange={(e) => setConsignes(e.target.checked)} /> avec consigne (hors téléphone seul)</label>
        <div className="ml-auto flex gap-2">
          <button disabled={occupe} onClick={() => void ecrire(() => supabase.rpc('transport_contraintes_rapprocher'), 'Rapprochement relancé sur les lignes sans client.')} title="Recherche à nouveau un client pour les lignes « À vérifier » et « Sans client »" className="rounded border border-[#D6D1C3] bg-white px-2 py-1 text-[12px] disabled:opacity-50">↻ Relancer le rapprochement</button>
          <input ref={refFichier} type="file" accept=".xlsx" className="hidden" aria-label="Fichier Excel des contraintes" onChange={(e) => void ouvrirFichier(e.target.files?.[0])} />
          <button disabled={occupe} onClick={() => refFichier.current?.click()} className="rounded border border-[#5B3A8E] bg-white px-2 py-1 text-[12px] font-semibold text-[#5B3A8E] disabled:opacity-50">Importer un fichier Excel</button>
          <button onClick={() => editer(null)} className="rounded bg-[#5B3A8E] px-2 py-1 text-[12px] font-semibold text-white">+ Nouvelle contrainte</button>
        </div>
      </div>

      {aImporter && (
        <div className="mb-2 flex flex-wrap items-center gap-3 rounded border border-[#D9CFEA] bg-[#F3EFFA] p-2 text-[12px]">
          <span><b>{aImporter.nom}</b> : {aImporter.lignes.length} lignes lues.</span>
          <label className="flex items-center gap-1"><input type="checkbox" checked={remplacer} onChange={(e) => setRemplacer(e.target.checked)} /> remplacer l’info des lieux déjà présents par celle du fichier</label>
          <button disabled={occupe} onClick={() => void importer()} className="rounded bg-[#5B3A8E] px-3 py-1 font-semibold text-white disabled:opacity-50">{occupe ? 'Import en cours…' : 'Importer'}</button>
          <button disabled={occupe} onClick={() => setAImporter(null)} className="underline">Annuler</button>
        </div>
      )}

      <div className="overflow-x-auto">
        <table className="w-full min-w-[1000px] text-[12px]">
          <thead><tr className="bg-[#F4F3F0] text-left text-[11px]"><th className="w-[230px] px-2 py-2">Client</th><th className="w-[190px] px-2">Lieu</th><th className="w-[250px] px-2">Adresse</th><th className="px-2">Info / Tel</th><th className="w-[90px] px-2">État</th><th className="w-[160px] px-2"></th></tr></thead>
          <tbody>
            {edition === 'nouvelle' && formulaire(null)}
            {visibles.slice(0, nb).map((l) => (edition === l.id ? formulaire(l) : (
              <tr key={l.id} className={`border-t border-[#F0EDE4] align-top ${l.actif ? '' : 'opacity-50'}`}>
                <td className="px-2 py-1">
                  {l.numero_client ? <><b>{l.numero_client}</b><div className="text-[#6B6656]">{l.client_nom}</div></> : l.candidats.length ? l.candidats.map((c) => (
                    <button key={c.numero} disabled={occupe} onClick={() => void choisir(l, c)} title={`Choisir ce client — ${c.motifs.join(', ')}`} className="mb-0.5 block w-full rounded border border-[#E6CF9C] bg-[#FFFAF0] px-1.5 py-0.5 text-left hover:bg-[#FFF3DC] disabled:opacity-50"><b>{c.numero}</b> {c.nom}<span className="block text-[10.5px] text-[#8A8474]">{[c.ville, c.motifs.join(', ')].filter(Boolean).join(' · ')}</span></button>
                  )) : <span className="text-[#8A8474]">—</span>}
                </td>
                <td className="px-2 py-1 font-semibold">{l.lieu}</td>
                <td className="px-2 py-1">{l.adresse}<div className="text-[#6B6656]">{l.code_postal} {l.ville}</div></td>
                <td className="px-2 py-1">{l.info}</td>
                <td className="px-2 py-1"><span title={ETATS[l.rapprochement].aide} style={{ background: ETATS[l.rapprochement].bg, color: ETATS[l.rapprochement].fg }} className="whitespace-nowrap rounded px-1.5 py-0.5 text-[10.5px] font-semibold">{ETATS[l.rapprochement].l}</span>{!l.actif && <div className="mt-0.5 text-[10.5px]">inactive</div>}</td>
                <td className="px-2 py-1 text-right"><button onClick={() => editer(l)} aria-label={`Modifier ${l.lieu}`} className="rounded border border-[#D6D1C3] bg-white px-2 py-0.5">Modifier</button></td>
              </tr>
            )))}
            {!visibles.length && edition !== 'nouvelle' && <tr><td colSpan={6} className="px-3 py-8 text-center text-[#8A8474]">{lignes.length ? 'Aucune contrainte pour ces filtres.' : 'Aucune contrainte : importez le fichier Excel ou ajoutez une ligne.'}</td></tr>}
          </tbody>
        </table>
      </div>
      {visibles.length > nb && <button onClick={() => setNb((n) => n + 300)} className="mt-2 text-[12px] text-[#2F6FB0] underline">Afficher plus ({visibles.length - nb} restantes)</button>}
    </section>
  )
}
