import { useCallback, useRef, useState } from 'react'
import useVideo from './hooks/useVideo'
import useKeyboard from './hooks/useKeyboard'
import './App.css'

type AppState = 'idle' | 'loaded' | 'marked' | 'cutting' | 'looping'

const SEEK_STEP = 5

function formatTime(secs: number): string {
  const m = Math.floor(secs / 60).toString().padStart(2, '0')
  const s = (secs % 60).toFixed(2).padStart(5, '0')
  return `${m}:${s}`
}

// Convierte ruta Windows a file URL válida (maneja espacios y backslashes)
function toFileUrl(filePath: string): string {
  const normalized = filePath.replace(/\\/g, '/')
  const parts = normalized.split('/')
  const encoded = parts.map((seg, i) =>
    // No encodear la letra de unidad ej. "D:"
    i === 0 && /^[A-Za-z]:$/.test(seg) ? seg : encodeURIComponent(seg)
  ).join('/')
  return `file:///${encoded}`
}

export default function App() {
  const [appState, setAppState]   = useState<AppState>('idle')
  const [filePath, setFilePath]   = useState<string | null>(null)
  const [markIn, setMarkIn]       = useState<number | null>(null)
  const [markOut, setMarkOut]     = useState<number | null>(null)
  const [loopSrc, setLoopSrc]       = useState<string | null>(null)
  const [errorMsg, setErrorMsg]     = useState<string | null>(null)
  const [liveTime, setLiveTime]     = useState<number>(0)  // posición del video en vivo
  const liveVideoRef                = useRef<HTMLVideoElement>(null)

  const { videoRef, currentTime, duration, seekAbs, seekRel, togglePlay, videoProps } = useVideo()

  // ── Cargar video ────────────────────────────────────────────────────────────
  const handleOpenVideo = useCallback(async () => {
    const path = await window.api.openVideo()
    if (!path) return
    setFilePath(path)
    setMarkIn(null)
    setMarkOut(null)
    setLoopSrc(null)
    setErrorMsg(null)
    setAppState('loaded')
  }, [])

  // ── Marcar I / O ────────────────────────────────────────────────────────────
  const handleMarkIn = useCallback(() => {
    if (!filePath) return
    setErrorMsg(null)
    setMarkIn(currentTime)
    // Si ya hay un O pero ahora I quedó después, invalidar O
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

  // ── Recortar → bucle ────────────────────────────────────────────────────────
  const handleRecortar = useCallback(async () => {
    if (!filePath || markIn === null || markOut === null) return
    if (markOut <= markIn) {
      setErrorMsg('El punto O debe ser posterior al punto I')
      return
    }

    setErrorMsg(null)
    setAppState('cutting')
    setLoopSrc(null)

    try {
      const clipPath = await window.api.cutClip({
        filePath,
        startSec: markIn,
        endSec: markOut,
      })
      setLoopSrc(toFileUrl(clipPath))
      setAppState('looping')
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : String(err))
      setAppState('marked')
    }
  }, [filePath, markIn, markOut])

  // ── P: sincronizar al punto en vivo ─────────────────────────────────────────
  const handlePresente = useCallback(() => {
    const livePos = liveVideoRef.current?.currentTime
    if (livePos != null) seekAbs(livePos)
  }, [seekAbs])

  // ── Teclado ─────────────────────────────────────────────────────────────────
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

  // ── Valores derivados ────────────────────────────────────────────────────────
  const timelinePct = duration > 0 ? (currentTime / duration) * 100 : 0
  const livePct  = duration > 0 ? (liveTime / duration) * 100 : null
  const inPct    = markIn  != null && duration > 0 ? (markIn  / duration) * 100 : null
  const outPct   = markOut != null && duration > 0 ? (markOut / duration) * 100 : null
  const canCut   = appState === 'marked' || appState === 'looping'

  const videoSrc = filePath ? toFileUrl(filePath) : undefined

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
          {/* Video */}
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

          {/* Timeline */}
          <div
            className="timeline"
            onClick={(e) => {
              if (!duration) return
              const rect = e.currentTarget.getBoundingClientRect()
              seekAbs(((e.clientX - rect.left) / rect.width) * duration)
            }}
          >
            {/* Segmento marcado */}
            {inPct != null && outPct != null && (
              <div
                className="seg-fill"
                style={{ left: `${inPct}%`, width: `${Math.max(0, outPct - inPct)}%` }}
              />
            )}
            {/* Marcador I */}
            {inPct != null && (
              <div className="marker marker-i" style={{ left: `${inPct}%` }} />
            )}
            {/* Marcador O */}
            {outPct != null && (
              <div className="marker marker-o" style={{ left: `${outPct}%` }} />
            )}
            {/* Marcador EN VIVO */}
            {livePct != null && (
              <div className="live-marker" style={{ left: `${livePct}%` }} />
            )}
            {/* Cabezal de edición */}
            <div className="playhead" style={{ left: `${timelinePct}%` }} />
          </div>

          <div className="timecodes">
            <span>{formatTime(currentTime)}</span>
            <span>{formatTime(duration)}</span>
          </div>

          {/* Controles */}
          <div className="controls">
            {filePath && (
              <button className="btn-sm" onClick={handleOpenVideo}>Abrir video</button>
            )}

            <button
              className="btn-recortar"
              onClick={handleRecortar}
              disabled={!canCut || appState === 'cutting'}
            >
              {appState === 'cutting' ? 'Recortando...' : 'recortar'}
            </button>
          </div>

          {errorMsg && <div className="error-msg">{errorMsg}</div>}

          {/* Atajos */}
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
          {/* Continuación de la pelea en vivo */}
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

          {/* Clip Recortado BUCLE */}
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
        </div>
      </div>
    </div>
  )
}
