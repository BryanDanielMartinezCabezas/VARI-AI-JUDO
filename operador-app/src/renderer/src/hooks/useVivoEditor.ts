import { useCallback, useEffect, useRef, useState } from 'react'
import type { RollingRecorder } from '../lib/RollingRecorder'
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
}

const MIN_BUFFER_SECS   = 3
const SNAPSHOT_CHUNKS   = 200   // full history para P (scrubbing ~120s)
const REFRESH_CHUNKS    = 90    // chunks para silentRefresh (encode más rápido)
const SEEK_STEP         = 5
const LIVE_OFFSET       = 5     // segundos antes del final — salto cubierto por overlay

export function useVivoEditor(
  recorder: RollingRecorder | null,
  stream:   MediaStream | null,
  onBack:   () => void,
) {
  // ── Refs ─────────────────────────────────────────────────────────────────────
  const bufferVideoRef = useRef<HTMLVideoElement>(null)
  const liveVideoRef   = useRef<HTMLVideoElement>(null)
  const loopVideoRef   = useRef<HTMLVideoElement>(null)
  const lastPathRef    = useRef<string>('—')
  const refreshingRef  = useRef(false)
  const isMountedRef   = useRef(true)
  const retryTimerRef  = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Cleanup al desmontar — cancela timers y bloquea callbacks async huérfanos
  useEffect(() => {
    isMountedRef.current = true
    return () => {
      isMountedRef.current = false
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current)
      // Limpiar callbacks del video para no disparar setState después del unmount
      const v = bufferVideoRef.current
      if (v) { v.onloadedmetadata = null; v.onerror = null }
    }
  }, [])

  // ── Estado ───────────────────────────────────────────────────────────────────
  const [state,        setState]        = useState<EditorState>('loading')
  const [currentTime,  setCurrentTime]  = useState(0)
  const [duration,     setDuration]     = useState(0)
  const [markIn,       setMarkIn]       = useState<number | null>(null)
  const [markOut,      setMarkOut]      = useState<number | null>(null)
  const [loopSrc,      setLoopSrc]      = useState<string | null>(null)
  const [clipPath,     setClipPath]     = useState<string | null>(null)
  const [errorMsg,     setErrorMsg]     = useState<string | null>(null)
  const [resultado,    setResultado]    = useState<InferenceResult | null>(null)
  const [bufferSecs,   setBufferSecs]   = useState(0)
  const [loadingMsg,   setLoadingMsg]   = useState('Iniciando…')
  const [dbg,          setDbg]          = useState('')
  const [isRefreshing, setIsRefreshing] = useState(false)

  // ── Feed en vivo ─────────────────────────────────────────────────────────────
  useEffect(() => {
    if (liveVideoRef.current && stream) liveVideoRef.current.srcObject = stream
  }, [stream])

  // ── Contador de buffer ────────────────────────────────────────────────────────
  useEffect(() => {
    if (!recorder) return
    const iv = setInterval(() => {
      const d = recorder.durationSecs
      setBufferSecs(d)
      const v = bufferVideoRef.current
      if (v && (!isFinite(v.duration) || v.duration === 0) && d > 0) setDuration(d)
    }, 1000)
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
    const NS: Record<number, string> = { 0:'EMPTY', 1:'IDLE', 2:'LOADING', 3:'NO_SRC' }
    const iv = setInterval(() => {
      const v = bufferVideoRef.current
      if (!v) return
      const err = v.error ? `ERR(${v.error.code})` : 'ok'
      setDbg([
        `paused:${v.paused}`,
        `readyState:${RS[v.readyState] ?? v.readyState}`,
        `netState:${NS[v.networkState] ?? v.networkState}`,
        `dim:${v.videoWidth}×${v.videoHeight}`,
        `decoder:${err}`,
        `refreshing:${refreshingRef.current}`,
        `chunks:${recorder?.chunkCount ?? '?'}`,
        `path:…${lastPathRef.current.slice(-28)}`,
      ].join(' | '))
    }, 500)
    return () => clearInterval(iv)
  }, [recorder])

  // ── Helpers internos ─────────────────────────────────────────────────────────
  function applyVideo(v: HTMLVideoElement, path: string, recSecs: number, offset: number, autoplay: boolean) {
    v.onerror = () => { setErrorMsg(`VIDEO ERROR code=${v.error?.code}`); refreshingRef.current = false; setIsRefreshing(false) }
    v.onloadedmetadata = () => {
      const dur = isFinite(v.duration) && v.duration > 0 ? v.duration : recSecs
      setDuration(dur)
      v.currentTime = Math.max(0, dur - offset)
      refreshingRef.current = false
      setIsRefreshing(false)
      if (autoplay) v.play().catch(() => {})
    }
    v.src = toFileUrl(path)
    v.load()
  }

  // ── loadSnapshot: carga completa CON overlay (P button y carga inicial) ───────
  const loadSnapshot = useCallback(async (jumpToEnd = true) => {
    if (!recorder) return
    const recSecs = recorder.durationSecs
    if (recSecs < MIN_BUFFER_SECS) {
      if (!isMountedRef.current) return
      setLoadingMsg(`Buffer: ${recSecs}/${MIN_BUFFER_SECS}s`)
      retryTimerRef.current = setTimeout(() => loadSnapshot(jumpToEnd), 500)
      return
    }
    setState('loading')
    setLoadingMsg(`Procesando ${recorder.chunkCount} chunks…`)
    try {
      const blob = await recorder.getRecentSegment(SNAPSHOT_CHUNKS)
      const path = await window.api.saveVivoClip(await blob.arrayBuffer())
      if (!isMountedRef.current) return
      lastPathRef.current = path
      const v = bufferVideoRef.current
      if (!v) return
      v.onerror = () => { if (isMountedRef.current) setErrorMsg(`VIDEO ERROR code=${v.error?.code}`) }
      v.onloadedmetadata = () => {
        if (!isMountedRef.current) return
        const dur = isFinite(v.duration) && v.duration > 0 ? v.duration : recSecs
        setDuration(dur)
        v.currentTime = jumpToEnd ? Math.max(0, dur - LIVE_OFFSET) : 0
        setState('ready')
        setErrorMsg(null)
        if (jumpToEnd) v.play().catch(() => {})
      }
      v.src = toFileUrl(path)
      v.load()
    } catch (e) { if (isMountedRef.current) { setErrorMsg(String(e)); setState('ready') } }
  }, [recorder])

  // ── silentRefresh: swap SIN overlay, usa menos chunks para encode rápido ──────
  const silentRefresh = useCallback(async () => {
    if (!recorder || refreshingRef.current) return
    refreshingRef.current = true
    setIsRefreshing(true)
    try {
      const recSecs = recorder.durationSecs
      const blob    = await recorder.getRecentSegment(REFRESH_CHUNKS)
      const path    = await window.api.saveVivoClip(await blob.arrayBuffer())
      if (!isMountedRef.current) { refreshingRef.current = false; return }
      lastPathRef.current = path
      const v = bufferVideoRef.current
      if (!v) { refreshingRef.current = false; setIsRefreshing(false); return }
      applyVideo(v, path, recSecs, LIVE_OFFSET, true)
    } catch { if (isMountedRef.current) { refreshingRef.current = false; setIsRefreshing(false) } }
  }, [recorder])

  // ── Auto-refresh solo en ended (sin timeupdate — evita el bucle) ──────────────
  useEffect(() => {
    const v = bufferVideoRef.current
    if (!v) return
    const onEnded = () => { if (state === 'ready') silentRefresh() }
    v.addEventListener('ended', onEnded)
    return () => v.removeEventListener('ended', onEnded)
  }, [state, silentRefresh])

  // ── Backup: si está pausado al final y hay ≥20s nuevos ───────────────────────
  useEffect(() => {
    const iv = setInterval(() => {
      if (state !== 'ready') return
      const v = bufferVideoRef.current
      if (!v || !v.duration || !v.paused) return
      const atEnd = v.duration - v.currentTime < 3
      if (atEnd && recorder && recorder.durationSecs - v.duration > 20) silentRefresh()
    }, 20_000)
    return () => clearInterval(iv)
  }, [state, recorder, silentRefresh])

  // Carga inicial
  useEffect(() => { loadSnapshot() }, [loadSnapshot])

  // ── Handlers ─────────────────────────────────────────────────────────────────
  const handlePresente = useCallback(() => {
    setMarkIn(null); setMarkOut(null)
    loadSnapshot(true)
  }, [loadSnapshot])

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
    if (markIn === null || markOut === null || state !== 'marked') return
    if (!lastPathRef.current || lastPathRef.current === '—') {
      setErrorMsg('Snapshot no disponible'); return
    }
    setState('cutting'); setErrorMsg(null)
    try {
      const path = await window.api.cutClip({ filePath: lastPathRef.current, startSec: markIn, endSec: markOut, reencode: true })
      setClipPath(path); setLoopSrc(toFileUrl(path)); setState('looping')
    } catch (e: unknown) {
      setErrorMsg((e as Error).message ?? 'Error al recortar'); setState('marked')
    }
  }, [markIn, markOut, state])

  const handleRevision = useCallback(async () => {
    if (!clipPath || state !== 'looping') return
    setState('reviewing'); playProcessing(); setErrorMsg(null)
    try {
      const res = await window.api.runInference(clipPath)
      if (res.annotated_clip_path) setLoopSrc(toFileUrl(res.annotated_clip_path))
      setResultado({ clase: res.clase, confianza: res.confianza, uke: res.uke, maniqui_png: res.maniqui_png })
      stopProcessing(); window.api.openResultWindow(res); setState('result')
    } catch (e: unknown) {
      stopProcessing(); setErrorMsg((e as Error).message ?? 'Error de inferencia'); setState('looping')
    }
  }, [clipPath, state])

  const handleVolver = useCallback(() => {
    setResultado(null); setLoopSrc(null); setClipPath(null)
    setMarkIn(null); setMarkOut(null)
    loadSnapshot(true)
  }, [loadSnapshot])

  const handleBack = useCallback(() => { stopProcessing(); onBack() }, [onBack])

  const seek = useCallback((delta: number) => {
    const v = bufferVideoRef.current
    if (!v || !v.duration) return
    v.currentTime = Math.max(0, Math.min(v.duration, v.currentTime + delta))
  }, [])

  const handleTimelineClick = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    const v = bufferVideoRef.current
    if (!v || !v.duration) return
    const rect = e.currentTarget.getBoundingClientRect()
    v.currentTime = ((e.clientX - rect.left) / rect.width) * v.duration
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
    state, currentTime, duration, markIn, markOut,
    loopSrc, errorMsg, resultado, bufferSecs, loadingMsg, dbg,
    isRefreshing,
    handleMarkIn, handleMarkOut, handleRecortar, handleRevision,
    handlePresente, handleBack, handleVolver, seek, handleTimelineClick,
  }
}
