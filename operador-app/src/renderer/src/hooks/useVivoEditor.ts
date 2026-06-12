import { useCallback, useEffect, useRef, useState } from 'react'
import type { RollingRecorder } from '../lib/RollingRecorder'
import { MseStreamer } from '../lib/MseStreamer'
import { playProcessing, stopProcessing } from './useSounds'
import { toFileUrl } from '../lib/videoUtils'

export type EditorState =
  | 'loading' | 'ready' | 'marked' | 'cutting'
  | 'looping' | 'reviewing' | 'result'

export interface InferenceResult {
  clase: string
  confianza: number
  uke: string
  maniqui_png?: string
  annotated_clip_path?: string
  logs?: string[]
}

const SEEK_STEP  = 5
const LIVE_DELAY = 2   // segundos detrás del borde en vivo — colchón contra stalls

/**
 * Editor del modo VIVO sobre MediaSource Extensions.
 *
 * El video del buffer se alimenta en continuo con los chunks del
 * RollingRecorder (ver MseStreamer). El timeline del video ES el tiempo de
 * grabación, así que las marcas I/O nunca se invalidan y el recorte usa
 * directamente `-ss markIn` sobre el snapshot remuxeado.
 */
export function useVivoEditor(
  recorder: RollingRecorder | null,
  stream:   MediaStream | null,
  onBack:   () => void,
  tatami:   string,
) {
  // ── Refs ─────────────────────────────────────────────────────────────────────
  const bufferVideoRef = useRef<HTMLVideoElement>(null)
  const liveVideoRef   = useRef<HTMLVideoElement>(null)
  const loopVideoRef   = useRef<HTMLVideoElement>(null)
  const streamerRef    = useRef<MseStreamer | null>(null)
  const stallTicksRef  = useRef(0)

  // ── Estado ───────────────────────────────────────────────────────────────────
  const [state,       setState]       = useState<EditorState>('loading')
  const [currentTime, setCurrentTime] = useState(0)
  const [duration,    setDuration]    = useState(0)
  const [bufferStart, setBufferStart] = useState(0)
  const [markIn,      setMarkIn]      = useState<number | null>(null)
  const [markOut,     setMarkOut]     = useState<number | null>(null)
  const [loopSrc,     setLoopSrc]     = useState<string | null>(null)
  const [clipPath,    setClipPath]    = useState<string | null>(null)
  const [errorMsg,    setErrorMsg]    = useState<string | null>(null)
  const [resultado,   setResultado]   = useState<InferenceResult | null>(null)
  const [bufferSecs,  setBufferSecs]  = useState(0)
  const [dbg,         setDbg]         = useState('')

  const loadingMsg = recorder ? 'Sincronizando buffer…' : 'Esperando cámara…'

  // Failsafe: si el editor se desmonta con el análisis en curso, matar el sonido
  useEffect(() => () => stopProcessing(), [])

  // ── Feed en vivo (panel derecho) ─────────────────────────────────────────────
  useEffect(() => {
    if (liveVideoRef.current && stream) liveVideoRef.current.srcObject = stream
  }, [stream])

  // ── MSE: conectar el recorder al video del buffer ────────────────────────────
  useEffect(() => {
    const v = bufferVideoRef.current
    if (!v || !recorder) return
    const streamer = new MseStreamer(v, recorder, msg => setErrorMsg(msg))
    streamerRef.current = streamer
    const onLoaded = () => {
      const b = v.buffered
      if (b.length > 0) v.currentTime = Math.max(b.start(0), b.end(b.length - 1) - LIVE_DELAY)
      v.play().catch(() => {})
      setState(s => (s === 'loading' ? 'ready' : s))
    }
    v.addEventListener('loadeddata', onLoaded, { once: true })
    return () => {
      v.removeEventListener('loadeddata', onLoaded)
      streamer.dispose()
      streamerRef.current = null
      v.removeAttribute('src')
      v.load()
    }
  }, [recorder])

  // ── Ticker: borde en vivo, contador de buffer y resync anti-atasco ───────────
  useEffect(() => {
    if (!recorder) return
    const iv = setInterval(() => {
      const v = bufferVideoRef.current
      if (!v) return
      setBufferSecs(recorder.durationSecs)
      const b = v.buffered
      if (b.length === 0) return
      const start = b.start(0)
      const edge  = b.end(b.length - 1)
      setBufferStart(start)
      setDuration(edge)
      // Resync: reproduciendo pero sin datos en la posición actual (hueco por
      // evicción o playhead pegado al borde) durante ≥3 ticks consecutivos
      if (!v.paused && v.readyState < 3 && edge - v.currentTime > LIVE_DELAY + 1) {
        if (++stallTicksRef.current >= 3) {
          stallTicksRef.current = 0
          v.currentTime = edge - LIVE_DELAY
        }
      } else {
        stallTicksRef.current = 0
      }
    }, 500)
    return () => clearInterval(iv)
  }, [recorder])

  // ── timeupdate ────────────────────────────────────────────────────────────────
  useEffect(() => {
    const v = bufferVideoRef.current
    if (!v) return
    const onTime = () => setCurrentTime(v.currentTime)
    v.addEventListener('timeupdate', onTime)
    return () => v.removeEventListener('timeupdate', onTime)
  }, [])

  // ── Panel de diagnóstico ──────────────────────────────────────────────────────
  useEffect(() => {
    const RS: Record<number, string> = { 0:'NOTHING', 1:'METADATA', 2:'CURRENT', 3:'FUTURE', 4:'ENOUGH' }
    const iv = setInterval(() => {
      const v = bufferVideoRef.current
      if (!v) return
      const err = v.error ? `ERR(${v.error.code})` : 'ok'
      const b = v.buffered
      const range = b.length > 0
        ? `${b.start(0).toFixed(1)}–${b.end(b.length - 1).toFixed(1)}`
        : '—'
      setDbg([
        `paused:${v.paused}`,
        `readyState:${RS[v.readyState] ?? v.readyState}`,
        `dim:${v.videoWidth}×${v.videoHeight}`,
        `decoder:${err}`,
        `buffered:${range}`,
        `cola:${streamerRef.current?.queueLength ?? 0}`,
        `chunks:${recorder?.chunkCount ?? '?'}`,
      ].join(' | '))
    }, 500)
    return () => clearInterval(iv)
  }, [recorder])

  // ── Helpers ───────────────────────────────────────────────────────────────────
  const jumpToLive = useCallback(() => {
    const v = bufferVideoRef.current
    if (!v) return
    const b = v.buffered
    if (b.length === 0) return
    v.currentTime = Math.max(b.start(0), b.end(b.length - 1) - LIVE_DELAY)
    v.play().catch(() => {})
  }, [])

  // ── Handlers ─────────────────────────────────────────────────────────────────
  const handlePresente = useCallback(() => {
    setMarkIn(null); setMarkOut(null)
    setState(s => (s === 'marked' || s === 'looping' || s === 'result' ? 'ready' : s))
    jumpToLive()
  }, [jumpToLive])

  const handleMarkIn = useCallback(() => {
    if (state === 'reviewing' || state === 'loading') return
    const t = bufferVideoRef.current?.currentTime ?? 0
    setMarkIn(t)
    if (markOut !== null && t >= markOut) { setMarkOut(null); setState('ready') }
    else if (markOut !== null)            setState('marked')
    else                                  setState('ready')
    setErrorMsg(null)
  }, [state, markOut])

  const handleMarkOut = useCallback(() => {
    if (state === 'reviewing' || state === 'loading') return
    const t = bufferVideoRef.current?.currentTime ?? 0
    if (markIn !== null && t <= markIn) { setErrorMsg('O debe ser posterior a I'); return }
    setMarkOut(t)
    if (markIn !== null) setState('marked')
    setErrorMsg(null)
  }, [state, markIn])

  const handleRecortar = useCallback(async () => {
    if (markIn === null || markOut === null || state !== 'marked' || !recorder) return
    setState('cutting'); setErrorMsg(null)
    try {
      // Las marcas están en tiempo de grabación; el snapshot remuxeado con
      // -c copy preserva esos timestamps, así que el corte es directo.
      const snap = await recorder.getSnapshot()
      const path = await window.api.saveVivoClip(await snap.arrayBuffer())
      const clip = await window.api.cutClip({ filePath: path, startSec: markIn, endSec: markOut, reencode: true })
      setClipPath(clip); setLoopSrc(toFileUrl(clip)); setState('looping')
    } catch (e: unknown) {
      setErrorMsg((e as Error).message ?? 'Error al recortar'); setState('marked')
    }
  }, [markIn, markOut, state, recorder])

  const handleRevision = useCallback(async () => {
    if (!clipPath || state !== 'looping') return
    setState('reviewing'); playProcessing(); setErrorMsg(null)
    window.api.openAnalyzingWindow()
    try {
      const res = await window.api.runInference(clipPath, tatami)
      // El bucle del operador se queda en crudo — la vista IA va en la
      // ventana de resultado con pestañas CRUDO / ANÁLISIS IA
      setResultado({ clase: res.clase, confianza: res.confianza, uke: res.uke, maniqui_png: res.maniqui_png, logs: res.logs })
      stopProcessing()
      window.api.openResultWindow({ ...res, raw_clip_path: clipPath })
      setState('result')
    } catch (e: unknown) {
      stopProcessing(); window.api.closeResultWindow()
      setErrorMsg((e as Error).message ?? 'Error de inferencia'); setState('looping')
    }
  }, [clipPath, state, tatami])

  const handleVolver = useCallback(() => {
    setResultado(null); setLoopSrc(null); setClipPath(null)
    setMarkIn(null); setMarkOut(null)
    setState('ready')
    jumpToLive()
  }, [jumpToLive])

  const handleBack = useCallback(() => { stopProcessing(); onBack() }, [onBack])

  const seek = useCallback((delta: number) => {
    const v = bufferVideoRef.current
    if (!v) return
    const b = v.buffered
    if (b.length === 0) return
    const lo = b.start(0)
    const hi = b.end(b.length - 1)
    v.currentTime = Math.max(lo, Math.min(hi, v.currentTime + delta))
  }, [])

  const handleTimelineClick = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    const v = bufferVideoRef.current
    if (!v) return
    const b = v.buffered
    if (b.length === 0) return
    const lo = b.start(0)
    const hi = b.end(b.length - 1)
    const rect = e.currentTarget.getBoundingClientRect()
    const pct = (e.clientX - rect.left) / rect.width
    v.currentTime = lo + Math.max(0, Math.min(1, pct)) * (hi - lo)
  }, [])

  // ── Teclado ───────────────────────────────────────────────────────────────────
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return
      switch (e.key) {
        case 'Escape':       handleBack();     break
        case 'i': case 'I': handleMarkIn();   break
        case 'o': case 'O': handleMarkOut();  break
        case 'r': case 'R': handleRecortar(); break
        case 'p': case 'P': handlePresente(); break
        case ',':            seek(-SEEK_STEP); break
        case '.':            seek(+SEEK_STEP); break
        case ' ': {
          e.preventDefault()
          const v = bufferVideoRef.current
          if (v) v.paused ? v.play() : v.pause()
          break
        }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [handleBack, handleMarkIn, handleMarkOut, handleRecortar, handlePresente, seek])

  return {
    bufferVideoRef, liveVideoRef, loopVideoRef,
    state, currentTime, duration, bufferStart, markIn, markOut,
    loopSrc, errorMsg, resultado, bufferSecs, loadingMsg, dbg,
    handleMarkIn, handleMarkOut, handleRecortar, handleRevision,
    handlePresente, handleBack, handleVolver, seek, handleTimelineClick,
  }
}
