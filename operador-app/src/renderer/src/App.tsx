import { useCallback, useEffect, useRef, useState } from 'react'
import useVideo from './hooks/useVideo'
import useKeyboard from './hooks/useKeyboard'
import { playProcessing, stopProcessing } from './hooks/useSounds'
import MenuScreen from './components/MenuScreen'
import VivoConfigScreen from './components/VivoConfigScreen'
import VivoScreen from './components/VivoScreen'
import VivoManager from './components/VivoManager'
import type { CameraDevice } from './hooks/useCameras'
import './App.css'

type AppState =
  | 'menu'
  | 'vivo-config'
  | 'vivo'
  | 'idle' | 'loaded' | 'marked' | 'cutting' | 'looping' | 'reviewing' | 'result'

interface InferenceResult {
  clase: string
  confianza: number
  uke: string
  maniqui_png?: string
  annotated_clip_path?: string
}

const SEEK_STEP = 5

const CLASE_COLOR: Record<string, string> = {
  Ippon:           '#e63946',
  Waza_ari:        '#2a9d8f',
  'Waza-ari':      '#2a9d8f',
  Sin_Puntuacion:  '#888888',
  'Sin Puntuacion':'#888888',
}

const CLASE_LABEL: Record<string, string> = {
  Ippon:           'IPPON',
  Waza_ari:        'WAZA-ARI',
  'Waza-ari':      'WAZA-ARI',
  Sin_Puntuacion:  'SIN PUNTUACIÓN',
  'Sin Puntuacion':'SIN PUNTUACIÓN',
}

function formatTime(secs: number): string {
  const m = Math.floor(secs / 60).toString().padStart(2, '0')
  const s = (secs % 60).toFixed(2).padStart(5, '0')
  return `${m}:${s}`
}

function toFileUrl(filePath: string): string {
  const normalized = filePath.replace(/\\/g, '/')
  const parts = normalized.split('/')
  const encoded = parts.map((seg, i) =>
    i === 0 && /^[A-Za-z]:$/.test(seg) ? seg : encodeURIComponent(seg)
  ).join('/')
  return `file:///${encoded}`
}

export default function App() {
  const [appState, setAppState]     = useState<AppState>('menu')
  const [filePath, setFilePath]     = useState<string | null>(null)
  const [markIn, setMarkIn]         = useState<number | null>(null)
  const [markOut, setMarkOut]       = useState<number | null>(null)
  const [loopSrc, setLoopSrc]       = useState<string | null>(null)
  const [clipRawPath, setClipRawPath] = useState<string | null>(null)
  const [errorMsg, setErrorMsg]     = useState<string | null>(null)
  const [liveTime, setLiveTime]     = useState<number>(0)
  const [resultado, setResultado]   = useState<InferenceResult | null>(null)
  const liveVideoRef                = useRef<HTMLVideoElement>(null)

  // Modo VIVO
  const [tatami,    setTatami]    = useState('TÁTAMI 1')
  const [camSlots,  setCamSlots]  = useState<(CameraDevice | null)[]>(Array(6).fill(null))

  const { videoRef, currentTime, duration, seekAbs, seekRel, togglePlay, videoProps } = useVideo()

  // ── *: video de presentación de los judocas a pantalla completa ─────────────
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return
      if (e.key === '*') window.api.playIntro()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // ── Cargar video ─────────────────────────────────────────────────────────────
  const handleOpenVideo = useCallback(async () => {
    const path = await window.api.openVideo()
    if (!path) return
    setFilePath(path)
    setMarkIn(null)
    setMarkOut(null)
    setLoopSrc(null)
    setClipRawPath(null)
    setErrorMsg(null)
    setResultado(null)
    setAppState('loaded')
  }, [])

  // ── Marcar I / O ─────────────────────────────────────────────────────────────
  const handleMarkIn = useCallback(() => {
    if (!filePath) return
    setErrorMsg(null)
    setMarkIn(currentTime)
    if (markOut !== null && currentTime >= markOut) {
      setMarkOut(null)
      setAppState('loaded')
    } else if (markOut !== null) {
      setAppState('marked')
    } else {
      setAppState('loaded')
    }
  }, [filePath, currentTime, markOut])

  const handleMarkOut = useCallback(() => {
    if (!filePath) return
    if (markIn !== null && currentTime <= markIn) {
      setErrorMsg('O no puede estar antes o en el mismo punto que I')
      return
    }
    setErrorMsg(null)
    setMarkOut(currentTime)
    if (markIn !== null) setAppState('marked')
    else setAppState('loaded')
  }, [filePath, currentTime, markIn])

  // ── Recortar → bucle ─────────────────────────────────────────────────────────
  const handleRecortar = useCallback(async () => {
    if (!filePath || markIn === null || markOut === null) return
    if (markOut <= markIn) {
      setErrorMsg('El punto O debe ser posterior al punto I')
      return
    }
    setErrorMsg(null)
    setAppState('cutting')
    setLoopSrc(null)
    setClipRawPath(null)
    setResultado(null)

    try {
      const rawPath = await window.api.cutClip({ filePath, startSec: markIn, endSec: markOut })
      setClipRawPath(rawPath)
      setLoopSrc(toFileUrl(rawPath))
      setAppState('looping')
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : String(err))
      setAppState('marked')
    }
  }, [filePath, markIn, markOut])

  // ── REVISIÓN → inferencia ─────────────────────────────────────────────────────
  const handleRevision = useCallback(async () => {
    if (!clipRawPath) return
    setErrorMsg(null)
    setAppState('reviewing')
    playProcessing()
    window.api.openAnalyzingWindow()

    try {
      const res = await window.api.runInference(clipRawPath)
      // El bucle del operador se queda en crudo — la vista IA va en la
      // ventana de resultado con pestañas CRUDO / ANÁLISIS IA
      const r = {
        clase: res.clase, confianza: res.confianza, uke: res.uke,
        maniqui_png: res.maniqui_png, annotated_clip_path: res.annotated_clip_path,
        raw_clip_path: clipRawPath,
      }
      stopProcessing()
      setResultado(r)
      window.api.openResultWindow(r)
      setAppState('result')
    } catch (err: unknown) {
      // Volver al bucle sin perder el clip — solo mostrar el error
      const msg = (err as { message?: string })?.message ?? String(err)
      stopProcessing()
      window.api.closeResultWindow()
      setErrorMsg(
        msg.includes('fetch failed') || msg.includes('ECONNREFUSED')
          ? 'Backend no disponible — inicia el servidor (run.bat)'
          : msg
      )
      setAppState('looping')
    }
  }, [clipRawPath])

  // ── Volver al bucle desde resultado ──────────────────────────────────────────
  const handleVolver = useCallback(() => {
    setResultado(null)
    setAppState('looping')
  }, [])

  // ── P: sincronizar al punto en vivo ──────────────────────────────────────────
  const handlePresente = useCallback(() => {
    const livePos = liveVideoRef.current?.currentTime
    if (livePos != null) seekAbs(livePos)
  }, [seekAbs])

  // ── Teclado ───────────────────────────────────────────────────────────────────
  useKeyboard({
    onMarkIn:     handleMarkIn,
    onMarkOut:    handleMarkOut,
    onTogglePlay: togglePlay,
    onSeekBack:   () => seekRel(-SEEK_STEP),
    onSeekFwd:    () => seekRel(+SEEK_STEP),
    onSelectCam:  () => {},
    onExitCam:    () => {},
    onPresente:   handlePresente,
    onRecortar:   handleRecortar,
  })

  // ── Valores derivados ─────────────────────────────────────────────────────────
  const timelinePct = duration > 0 ? (currentTime / duration) * 100 : 0
  const livePct  = duration > 0 ? (liveTime / duration) * 100 : null
  const inPct    = markIn  != null && duration > 0 ? (markIn  / duration) * 100 : null
  const outPct   = markOut != null && duration > 0 ? (markOut / duration) * 100 : null
  const canCut   = appState === 'marked' || appState === 'looping'
  const videoSrc = filePath ? toFileUrl(filePath) : undefined

  const claseColor = resultado ? (CLASE_COLOR[resultado.clase] ?? '#888') : '#888'
  const claseLabel = resultado ? (CLASE_LABEL[resultado.clase] ?? resultado.clase) : ''

  // ── Pantallas de navegación ────────────────────────────────────────────────
  if (appState === 'menu')
    return <MenuScreen onDebug={() => setAppState('idle')} onVivo={() => setAppState('vivo-config')} />

  if (appState === 'vivo-config')
    return (
      <VivoConfigScreen
        tatami={tatami}
        onTatami={setTatami}
        onCrear={(slots) => { setCamSlots(slots); setAppState('vivo') }}
        onVolver={() => setAppState('menu')}
      />
    )

  if (appState === 'vivo')
    return (
      <VivoManager
        slots={camSlots}
        tatami={tatami}
        onExit={() => setAppState('menu')}
      />
    )

  return (
    <div className="app">
      {/* ── Header ── */}
      <header className="header">
        <span className="logo">Var-AI-JUDO</span>
        <span className="mode-badge">MODO DEBUG</span>
      </header>

      <div className="workspace">
        {/* ══ Panel izquierdo: video principal ══ */}
        <div className="panel-main">
          <div className="video-wrap">
            {videoSrc ? (
              <video
                ref={videoRef}
                src={videoSrc}
                className="video-el"
                autoPlay
                {...videoProps}
              />
            ) : (
              <div className="placeholder">
                <button className="btn-primary" onClick={handleOpenVideo}>
                  SUBIR VIDEO
                </button>
              </div>
            )}
          </div>

          <div
            className="timeline"
            onClick={(e) => {
              if (!duration) return
              const rect = e.currentTarget.getBoundingClientRect()
              seekAbs(((e.clientX - rect.left) / rect.width) * duration)
            }}
          >
            {inPct != null && outPct != null && (
              <div className="seg-fill" style={{ left: `${inPct}%`, width: `${Math.max(0, outPct - inPct)}%` }} />
            )}
            {inPct  != null && <div className="marker marker-i" style={{ left: `${inPct}%` }} />}
            {outPct != null && <div className="marker marker-o" style={{ left: `${outPct}%` }} />}
            {livePct != null && <div className="live-marker" style={{ left: `${livePct}%` }} />}
            <div className="playhead" style={{ left: `${timelinePct}%` }} />
          </div>

          <div className="timecodes">
            <span>{formatTime(currentTime)}</span>
            <span>{formatTime(duration)}</span>
          </div>

          <div className="controls">
            {filePath && (
              <button className="btn-sm" onClick={handleOpenVideo}>Abrir video</button>
            )}
            <button
              className="btn-recortar"
              onClick={handleRecortar}
              disabled={!canCut}
            >
              recortar
            </button>
          </div>

          {errorMsg && <div className="error-msg">{errorMsg}</div>}

          <div className="shortcuts">
            <span><kbd>I</kbd> Entrada</span>
            <span><kbd>O</kbd> Salida</span>
            <span><kbd>,</kbd> –5s</span>
            <span><kbd>.</kbd> +5s</span>
            <span><kbd>Space</kbd> Play/Pause</span>
            <span><kbd>P</kbd> Presente</span>
            <span><kbd>R</kbd> Recortar</span>
          </div>
        </div>

        {/* ══ Panel derecho ══ */}
        <div className="panel-right">

          {appState === 'result' && resultado && (
            <div style={{
              padding: '12px 16px', display: 'flex', alignItems: 'center',
              justifyContent: 'space-between', gap: 12,
              borderBottom: `1px solid ${claseColor}44`
            }}>
              <div style={{ fontFamily: 'monospace', fontSize: 13 }}>
                <span style={{ color: claseColor, fontWeight: 700 }}>{claseLabel}</span>
                <span style={{ color: '#555', marginLeft: 10 }}>
                  {(resultado.confianza * 100).toFixed(1)}% · uke: {resultado.uke}
                </span>
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button className="btn-enviar" disabled title="Sprint 2">ENVIAR</button>
                <button className="btn-volver" onClick={handleVolver}>volver</button>
              </div>
            </div>
          )}

          {/* ── Sub-paneles: siempre visibles — el operador debe seguir viendo
               la pelea en vivo y el clip aun durante el análisis ── */}
          <div style={{ display: 'contents' }}>
            <div className="sub-panel">
              <div className="sub-label">Continuacion de la pelea en vivo</div>
              <div className="sub-video-wrap">
                {videoSrc ? (
                  <video
                    ref={liveVideoRef}
                    src={videoSrc}
                    className="sub-video"
                    autoPlay
                    muted
                    loop
                    onTimeUpdate={() => {
                      if (liveVideoRef.current) setLiveTime(liveVideoRef.current.currentTime)
                    }}
                  />
                ) : (
                  <div className="sub-empty" />
                )}
              </div>
            </div>

            <div className="sub-panel">
              <div className="sub-label">Clip Recortado BUCLE</div>
              <div className="sub-video-wrap">
                {loopSrc ? (
                  <video
                    key={loopSrc}
                    src={loopSrc}
                    className="sub-video"
                    autoPlay
                    loop
                    muted={false}
                  />
                ) : (
                  <div className="sub-empty">
                    {appState === 'cutting' && <span className="cutting-hint">Recortando...</span>}
                  </div>
                )}
              </div>
            </div>

            {loopSrc && appState !== 'reviewing' && (
              <button className="btn-revision" onClick={handleRevision}>
                REVISIÓN
              </button>
            )}

            {appState === 'reviewing' && (
              <div className="analyzing-bar">
                <div className="spinner spinner-sm" />
                <span className="reviewing-label">Analizando...</span>
              </div>
            )}
          </div>

        </div>
      </div>
    </div>
  )
}
