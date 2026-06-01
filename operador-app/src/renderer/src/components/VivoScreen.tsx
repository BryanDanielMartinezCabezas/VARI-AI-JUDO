import CameraTile from './CameraTile'
import type { CameraDevice } from '../hooks/useCameras'
import type { CameraSession } from '../hooks/useCameraSession'

interface Props {
  slots:      (CameraDevice | null)[]
  sessions:   CameraSession[]
  tatami:     string
  activeCam:  number | null
  onSelect:   (idx: number) => void
  onExit:     () => void
}

export default function VivoScreen({ slots, sessions, tatami, activeCam, onSelect, onExit }: Props) {
  const recording = sessions.some(s => s.recorder !== null)

  return (
    <div className="vivo-screen">
      <header className="header">
        <span className="logo">Var-AI-JUDO</span>
        <span className="vivo-tatami-badge">{tatami}</span>
        <span style={{ flex: 1 }} />
        <button className="btn-sm" onClick={onExit}>← Menú</button>
        <span className="mode-badge" style={{ marginLeft: 8 }}>MODO VIVO</span>
      </header>

      <div className="vivo-body">
        <div className="vivo-cam-grid">
          {slots.map((cam, idx) =>
            cam ? (
              <CameraTile
                key={cam.deviceId}
                camera={cam}
                stream={sessions[idx]?.stream ?? null}
                slot={idx + 1}
                isActive={activeCam === idx}
                onClick={() => onSelect(idx)}
              />
            ) : (
              <div key={`empty-${idx}`} className="vivo-cam-tile vivo-cam-tile--empty">
                <div className="vivo-cam-placeholder">
                  <div className="vivo-cam-pulse" />
                  <span className="vivo-cam-waiting">Sin cámara</span>
                </div>
                <div className="vivo-cam-label">
                  <span className="vivo-cam-key">{idx + 1}</span>—
                </div>
              </div>
            )
          )}
        </div>

        <div className="vivo-controls">
          {recording
            ? <div className="vivo-hint" style={{ color: '#2a9d8f' }}>
                ● Todas grabando en buffer<br />
                <span style={{ color: '#555', fontSize: 10, marginTop: 6, display: 'block' }}>
                  Presioná <kbd>1</kbd>–<kbd>6</kbd> para entrar a una cámara
                </span>
              </div>
            : <div className="vivo-hint">Conectando cámaras…</div>
          }
        </div>
      </div>

      <div className="shortcuts">
        <span><kbd>1–6</kbd> Entrar cámara</span>
        <span><kbd>I</kbd> Marcar inicio</span>
        <span><kbd>R</kbd> Recortar</span>
        <span><kbd>Esc</kbd> Volver al grid</span>
      </div>
    </div>
  )
}
