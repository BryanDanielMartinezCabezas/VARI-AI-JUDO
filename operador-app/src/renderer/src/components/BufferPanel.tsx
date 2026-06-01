import type { RefObject } from 'react'
import { fmt } from '../lib/videoUtils'
import VivoDebugBar from './VivoDebugBar'

function LoadingScreen({ msg }: { msg: string }) {
  return (
    <div style={{
      width: '100%', height: '100%', background: '#000',
      display: 'flex', flexDirection: 'column',
      alignItems: 'center', justifyContent: 'center', gap: 24,
    }}>
      <div style={{
        fontSize: 52, fontWeight: 900, color: '#e63946',
        fontFamily: 'monospace', letterSpacing: 8,
        textShadow: '0 0 40px #e6394655',
        animation: 'varPulse 1.2s ease-in-out infinite',
      }}>
        VAR
      </div>
      <div style={{ fontSize: 11, letterSpacing: 5, color: '#444', fontFamily: 'monospace' }}>
        {msg}
      </div>
      <style>{`@keyframes varPulse { 0%,100%{opacity:.4} 50%{opacity:1} }`}</style>
    </div>
  )
}

interface Props {
  bufferVideoRef:     RefObject<HTMLVideoElement>
  stream:             MediaStream | null
  isRefreshing:       boolean
  state:              string
  loadingMsg:         string
  currentTime:        number
  duration:           number
  bufferSecs:         number
  markIn:             number | null
  markOut:            number | null
  canCut:             boolean
  errorMsg:           string | null
  onRecortar:         () => void
  onTimelineClick:    (e: React.MouseEvent<HTMLDivElement>) => void
}

export default function BufferPanel({
  bufferVideoRef, stream, isRefreshing, state, loadingMsg,
  currentTime, duration, bufferSecs,
  markIn, markOut, canCut, errorMsg,
  onRecortar, onTimelineClick,
}: Props) {
  const dur         = duration || 0.001
  const timelinePct = Math.min((currentTime / dur) * 100, 100)
  const inPct       = markIn  !== null ? (markIn  / dur) * 100 : null
  const outPct      = markOut !== null ? (markOut / dur) * 100 : null

  return (
    <div className="panel-main">
      <div className="video-wrap" style={{ position: 'relative' }}>
        <video
          ref={bufferVideoRef}
          className="video-el"
          style={{ display: state === 'loading' ? 'none' : 'block' }}
        />
        {state === 'loading' && <LoadingScreen msg={loadingMsg} />}

        {/* Overlay live feed durante el re-encode de silentRefresh (~1s) */}
        {isRefreshing && state === 'ready' && (
          <div style={{ position: 'absolute', inset: 0 }}>
            <video
              autoPlay muted playsInline
              style={{ width: '100%', height: '100%', objectFit: 'cover' }}
              ref={el => { if (el && stream) el.srcObject = stream }}
            />
            <div style={{
              position: 'absolute', bottom: 6, right: 8,
              fontSize: 9, color: '#ffffff66', fontFamily: 'monospace', letterSpacing: 2,
            }}>
              ↻
            </div>
          </div>
        )}
      </div>

      <div className="timeline" onClick={onTimelineClick}>
        {inPct !== null && outPct !== null && (
          <div className="seg-fill" style={{ left: `${inPct}%`, width: `${Math.max(0, outPct - inPct)}%` }} />
        )}
        {inPct  !== null && <div className="marker marker-i" style={{ left: `${inPct}%`  }} />}
        {outPct !== null && <div className="marker marker-o" style={{ left: `${outPct}%` }} />}
        <div className="live-marker" style={{ left: '100%' }} />
        <div className="playhead"   style={{ left: `${timelinePct}%` }} />
      </div>

      <div className="timecodes">
        <span>{fmt(currentTime)}</span>
        <span style={{ color: '#2a9d8f', fontSize: 10 }}>
          -{fmt(duration - currentTime)} EN VIVO
        </span>
        <span>{fmt(duration)}</span>
      </div>

      <div className="controls">
        <button className="btn-recortar" onClick={onRecortar} disabled={!canCut}>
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
        <span><kbd>Esc</kbd> Grid</span>
      </div>
    </div>
  )
}
