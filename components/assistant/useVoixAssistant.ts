'use client'

// ============================================================================
// components/assistant/useVoixAssistant.ts — la voix de l'assistant (18/12/2026)
// ----------------------------------------------------------------------------
// Écoute : micro (MediaRecorder) avec arrêt automatique au silence, conversion
// WAV (correctif Safari iOS repris de MobileHomeSummary), transcription par
// /api/atelier-ai/transcribe (OpenAI, seul usage OpenAI conservé avec la
// synthèse).
// Parole : la réponse est lue AU FIL DE L'EAU — chaque phrase complète reçue
// du flux part en synthèse (/api/atelier-ai/speak) pendant que la suivante
// s'écrit ; la phrase suivante est préchargée pendant la lecture de la
// précédente. Tableaux, blocs de code et mise en forme ne sont pas lus.
// Voix et vitesse : préférences vision_tci_preferences (voix_assistant,
// vitesse_lecture), comme le résumé vocal mobile.
// Verrou vocal partagé (lib/voiceSessionLock) pour ne pas chevaucher une autre
// session micro / audio de l'app.
// ============================================================================

import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '@/lib/supabaseClient'
import { acquerirVerrouVocal, libererVerrouVocal } from '@/lib/voiceSessionLock'

const SILENCE_FIN_MS = 1400 // silence après la parole → fin de la question
const ATTENTE_MAX_SANS_PAROLE_MS = 8000 // personne ne parle → on abandonne
const DUREE_MAX_MS = 90_000
const SEUIL_PAROLE = 0.018 // RMS
const AUDIO_SILENCIEUX =
  'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA='

async function convertirEnWav(blob: Blob): Promise<Blob> {
  try {
    const arrayBuffer = await blob.arrayBuffer()
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
    const ctx = new Ctx()
    const buf = await ctx.decodeAudioData(arrayBuffer.slice(0))
    void ctx.close()
    if (buf.duration < 0.3) return blob
    const data = buf.getChannelData(0) // mono suffit pour la transcription
    const rate = buf.sampleRate
    const longueur = data.length * 2
    const out = new ArrayBuffer(44 + longueur)
    const v = new DataView(out)
    const ecrire = (o: number, s: string) => {
      for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i))
    }
    ecrire(0, 'RIFF'); v.setUint32(4, 36 + longueur, true); ecrire(8, 'WAVE'); ecrire(12, 'fmt ')
    v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true)
    v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); ecrire(36, 'data'); v.setUint32(40, longueur, true)
    let o = 44
    for (let i = 0; i < data.length; i++, o += 2) {
      const s = Math.max(-1, Math.min(1, data[i]))
      v.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true)
    }
    return new Blob([out], { type: 'audio/wav' })
  } catch {
    return blob
  }
}

function typeMime() {
  if (typeof MediaRecorder === 'undefined') return ''
  if (MediaRecorder.isTypeSupported('audio/mp4')) return 'audio/mp4'
  if (MediaRecorder.isTypeSupported('audio/webm')) return 'audio/webm'
  return ''
}

/** Texte lisible à voix haute : sans tableaux, code, titres ni balises Markdown. */
export function textePourOral(md: string) {
  let dansCode = false
  return md
    .split('\n')
    .filter((l) => {
      if (/^\s*```/.test(l)) {
        dansCode = !dansCode
        return false
      }
      if (dansCode) return false
      if (/^\s*\|/.test(l)) return false // lignes de tableau
      if (/^\s*(---|\*\*\*)\s*$/.test(l)) return false
      return true
    })
    .map((l) =>
      l
        .replace(/^\s*#{1,6}\s+/, '')
        .replace(/^\s*([-*•]|\d+[.)])\s+/, '')
        .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
        .replace(/\*\*|__|`/g, '')
        .replace(/(^|\s)[*_]([^*_]+)[*_]/g, '$1$2')
        .replace(/\s+→\s+/g, ', ')
        .trim()
    )
    .filter(Boolean)
    .join('\n')
}

export function useVoixAssistant(email: string | null) {
  const idRef = useRef(Symbol('assistant-compagnon'))
  const [enEcoute, setEnEcoute] = useState(false)
  const [enTranscription, setEnTranscription] = useState(false)
  const [enLecture, setEnLecture] = useState(false)
  const [niveau, setNiveau] = useState(0)
  const prefs = useRef<{ voix: string; vitesse: number }>({ voix: 'nova', vitesse: 1.15 })

  const audioRef = useRef<HTMLAudioElement | null>(null)
  const recorderRef = useRef<MediaRecorder | null>(null)
  const annulerEcouteRef = useRef(false)

  // file de lecture
  const brutRef = useRef('') // texte reçu du flux, pas encore découpé
  const fileRef = useRef<string[]>([]) // phrases prêtes à synthétiser
  const prechargeRef = useRef<Map<string, Promise<Blob | null>>>(new Map())
  const lectureActiveRef = useRef(false)
  const termineRef = useRef(false)
  const generationRef = useRef(0)
  const finLectureRef = useRef<(() => void) | null>(null)

  useEffect(() => {
    if (!email) return
    void supabase
      .from('vision_tci_preferences')
      .select('voix_assistant, vitesse_lecture')
      .eq('user_email', email)
      .maybeSingle()
      .then(({ data }) => {
        if (data?.voix_assistant) prefs.current.voix = String(data.voix_assistant)
        if (data?.vitesse_lecture !== null && data?.vitesse_lecture !== undefined) prefs.current.vitesse = Number(data.vitesse_lecture) || 1.15
      })
  }, [email])

  /** À appeler dans le gestionnaire de clic (Safari bloque sinon la lecture différée). */
  const debloquer = useCallback(() => {
    if (audioRef.current) return
    try {
      const a = new Audio(AUDIO_SILENCIEUX)
      audioRef.current = a
      void a.play().catch(() => {})
    } catch {
      /* lecture classique en repli */
    }
  }, [])

  // ── Parole ────────────────────────────────────────────────────────────────

  const synthese = useCallback((texte: string) => {
    const deja = prechargeRef.current.get(texte)
    if (deja) return deja
    const p = (async () => {
      try {
        const res = await fetch('/api/atelier-ai/speak', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: texte, voice: prefs.current.voix, speed: prefs.current.vitesse }),
        })
        return res.ok ? await res.blob() : null
      } catch {
        return null
      }
    })()
    prechargeRef.current.set(texte, p)
    return p
  }, [])

  const jouer = useCallback(async (blob: Blob, generation: number) => {
    if (generation !== generationRef.current) return
    const url = URL.createObjectURL(blob)
    const a = audioRef.current || new Audio()
    audioRef.current = a
    a.src = url
    await new Promise<void>((resolve) => {
      a.onended = () => resolve()
      a.onerror = () => resolve()
      void a.play().catch(() => resolve())
    })
    URL.revokeObjectURL(url)
  }, [])

  const pomper = useCallback(async () => {
    if (lectureActiveRef.current) return
    lectureActiveRef.current = true
    const generation = generationRef.current
    setEnLecture(true)
    try {
      while (generation === generationRef.current) {
        const phrase = fileRef.current.shift()
        if (!phrase) break
        const blobP = synthese(phrase)
        const suivante = fileRef.current[0]
        if (suivante) void synthese(suivante) // préchargement
        const blob = await blobP
        prechargeRef.current.delete(phrase)
        if (blob) await jouer(blob, generation)
      }
    } finally {
      lectureActiveRef.current = false
      if (generation === generationRef.current && fileRef.current.length) {
        void pomper()
      } else if (generation === generationRef.current && termineRef.current) {
        setEnLecture(false)
        libererVerrouVocal(idRef.current)
        finLectureRef.current?.()
        finLectureRef.current = null
      } else if (generation !== generationRef.current) {
        setEnLecture(false)
      }
    }
  }, [jouer, synthese])

  /** Découpe le texte reçu en morceaux lisibles (phrases, ≥ 40 caractères si possible). */
  const decouper = useCallback(
    (forcer: boolean) => {
      const brut = brutRef.current
      // ne traite que les lignes complètes (sauf à la fin)
      const coupure = forcer ? brut.length : brut.lastIndexOf('\n') + 1
      if (coupure <= 0) {
        // phrase longue sans retour à la ligne : coupe à la dernière ponctuation forte
        const m = brut.match(/^[\s\S]*[.!?…](?=\s)/)
        if (!m || m[0].length < 80) return
        brutRef.current = brut.slice(m[0].length)
        const t = textePourOral(m[0])
        if (t) fileRef.current.push(t)
        void pomper()
        return
      }
      const pret = brut.slice(0, coupure)
      brutRef.current = brut.slice(coupure)
      const oral = textePourOral(pret)
      if (!oral) return
      // regroupe les phrases courtes pour une diction plus naturelle
      const phrases = oral.match(/[^.!?…\n]+[.!?…]*\s*/g) || [oral]
      let paquet = ''
      for (const p of phrases) {
        paquet += p
        if (paquet.trim().length >= 40) {
          fileRef.current.push(paquet.trim())
          paquet = ''
        }
      }
      if (paquet.trim()) fileRef.current.push(paquet.trim())
      void pomper()
    },
    [pomper]
  )

  /** Démarre une nouvelle réponse à lire. */
  const commencerLecture = useCallback(() => {
    generationRef.current++
    brutRef.current = ''
    fileRef.current = []
    termineRef.current = false
    acquerirVerrouVocal(idRef.current)
  }, [])

  const ajouterTexte = useCallback(
    (delta: string) => {
      brutRef.current += delta
      decouper(false)
    },
    [decouper]
  )

  /** Fin du flux : lit le reste ; la promesse se résout quand tout est dit. */
  const terminerLecture = useCallback(() => {
    decouper(true)
    termineRef.current = true
    return new Promise<void>((resolve) => {
      if (!lectureActiveRef.current && !fileRef.current.length) {
        setEnLecture(false)
        libererVerrouVocal(idRef.current)
        resolve()
        return
      }
      finLectureRef.current = resolve
    })
  }, [decouper])

  const arreterLecture = useCallback(() => {
    generationRef.current++
    fileRef.current = []
    brutRef.current = ''
    prechargeRef.current.clear()
    try {
      audioRef.current?.pause()
    } catch {
      /* rien */
    }
    setEnLecture(false)
    finLectureRef.current?.()
    finLectureRef.current = null
    libererVerrouVocal(idRef.current)
  }, [])

  // ── Écoute ────────────────────────────────────────────────────────────────

  /** Enregistre jusqu'au silence puis transcrit. null = rien dit / annulé. */
  const ecouter = useCallback(async (): Promise<string | null> => {
    if (!acquerirVerrouVocal(idRef.current)) throw new Error('Une autre écoute vocale est déjà en cours dans le compagnon.')
    annulerEcouteRef.current = false
    let flux: MediaStream
    try {
      flux = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })
    } catch {
      libererVerrouVocal(idRef.current)
      throw new Error('Micro inaccessible : autorisez le micro pour ce site dans le navigateur.')
    }
    const mime = typeMime()
    const rec = mime ? new MediaRecorder(flux, { mimeType: mime }) : new MediaRecorder(flux)
    recorderRef.current = rec
    const morceaux: Blob[] = []
    rec.ondataavailable = (e) => e.data.size && morceaux.push(e.data)

    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
    const ctx = new Ctx()
    const source = ctx.createMediaStreamSource(flux)
    const analyseur = ctx.createAnalyser()
    analyseur.fftSize = 1024
    source.connect(analyseur)
    const tampon = new Float32Array(analyseur.fftSize)

    setEnEcoute(true)
    let aParle = false
    const debut = Date.now()
    let dernierSon = Date.now()

    const fini = new Promise<void>((resolve) => {
      rec.onstop = () => resolve()
    })
    rec.start(250)

    await new Promise<void>((resolve) => {
      const boucle = () => {
        if (rec.state !== 'recording') return resolve()
        analyseur.getFloatTimeDomainData(tampon)
        let somme = 0
        for (let i = 0; i < tampon.length; i++) somme += tampon[i] * tampon[i]
        const rms = Math.sqrt(somme / tampon.length)
        setNiveau(Math.min(1, rms * 12))
        const maintenant = Date.now()
        if (rms > SEUIL_PAROLE) {
          aParle = true
          dernierSon = maintenant
        }
        const finSilence = aParle && maintenant - dernierSon > SILENCE_FIN_MS
        const personne = !aParle && maintenant - debut > ATTENTE_MAX_SANS_PAROLE_MS
        if (annulerEcouteRef.current || finSilence || personne || maintenant - debut > DUREE_MAX_MS) {
          if (personne) annulerEcouteRef.current = true
          return resolve()
        }
        requestAnimationFrame(boucle)
      }
      requestAnimationFrame(boucle)
    })

    if (rec.state === 'recording') rec.stop()
    await fini
    flux.getTracks().forEach((t) => t.stop())
    void ctx.close()
    setEnEcoute(false)
    setNiveau(0)
    recorderRef.current = null

    if (annulerEcouteRef.current || !aParle) {
      libererVerrouVocal(idRef.current)
      return null
    }
    setEnTranscription(true)
    try {
      const wav = await convertirEnWav(new Blob(morceaux, { type: rec.mimeType || 'audio/webm' }))
      const form = new FormData()
      form.append('audio', wav, 'audio.wav')
      const res = await fetch('/api/atelier-ai/transcribe', { method: 'POST', body: form })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data?.error || 'Transcription impossible.')
      const texte = String(data.transcript || '').trim()
      return texte || null
    } finally {
      setEnTranscription(false)
      libererVerrouVocal(idRef.current)
    }
  }, [])

  /** Termine l'écoute tout de suite (bouton) : envoie ce qui a été dit. */
  const finirEcoute = useCallback(() => {
    if (recorderRef.current?.state === 'recording') recorderRef.current.stop()
  }, [])

  /** Abandonne l'écoute sans rien envoyer. */
  const annulerEcoute = useCallback(() => {
    annulerEcouteRef.current = true
    if (recorderRef.current?.state === 'recording') recorderRef.current.stop()
  }, [])

  useEffect(
    () => () => {
      annulerEcouteRef.current = true
      try {
        recorderRef.current?.stop()
        audioRef.current?.pause()
      } catch {
        /* rien */
      }
      libererVerrouVocal(idRef.current)
    },
    []
  )

  return {
    enEcoute,
    enTranscription,
    enLecture,
    niveau,
    debloquer,
    ecouter,
    finirEcoute,
    annulerEcoute,
    commencerLecture,
    ajouterTexte,
    terminerLecture,
    arreterLecture,
  }
}
