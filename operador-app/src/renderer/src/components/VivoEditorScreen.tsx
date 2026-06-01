import type { CameraDevice } from '../hooks/useCameras'
import type { RollingRecorder } from '../lib/RollingRecorder'
import { useVivoEditor } from '../hooks/useVivoEditor'
import { fmt } from '../lib/videoUtils'
import BufferPanel from './BufferPanel'
import LivePanel from './LivePanel'

interface Props {
  camera:   CameraDevice
  stream:   MediaStream | null
  recorder: RollingRecorder | null
  tatami:   string
  onBack:   () => void
}

export default function VivoEditorScreen({ camera, stream, recorder, tatami, onBack }: Props) {
  const ed = useVivoEditor(recorder, stream, onBack)

  return (
    <div className="app">
      <header className="header">
        <span className="logo">Var-AI-JUDO</span>
        <span className="vivo-tatami-badge" style={{ marginLeft: 10 }}>{tatami}</span>
        <span style={{ flex: 1 }} />
        <span style={{ fontSize: 11, color: '#555', marginRight: 8, fontFamily: 'monospace' }}>
          {camera.label}
        </span>
        <span style={{
          fontSize: 10, fontFamily: 'monospace', marginRight: 12,
          color: ed.bufferSecs > 10 ? '#2a9d8f' : '#666',
          border: '1px solid', borderColor: ed.bufferSecs > 10 ? '#2a9d8f55' : '#333',
          padding: '2px 8px', borderRadius: 4,
        }}>
          ● BUFFER {fmt(ed.bufferSecs)}
        </span>
        <button className="btn-sm" onClick={ed.handlePresente} title="Actualizar al presente (P)">
          ⟳ Presente
        </button>
        <button className="btn-sm" style={{ marginLeft: 6 }} onClick={ed.handleBack}>
          ← Grid <kbd>Esc</kbd>
        </button>
      </header>

      <div className="workspace">
        <BufferPanel
          bufferVideoRef={ed.bufferVideoRef}
          stream={stream}
          isRefreshing={ed.isRefreshing}
          state={ed.state}
          loadingMsg={ed.loadingMsg}
          currentTime={ed.currentTime}
          duration={ed.duration}
          bufferSecs={ed.bufferSecs}
          markIn={ed.markIn}
          markOut={ed.markOut}
          canCut={ed.state === 'marked'}
          errorMsg={ed.errorMsg}
          onRecortar={ed.handleRecortar}
          onTimelineClick={ed.handleTimelineClick}
        />
        <LivePanel
          liveVideoRef={ed.liveVideoRef}
          loopVideoRef={ed.loopVideoRef}
          state={ed.state}
          loopSrc={ed.loopSrc}
          resultado={ed.resultado}
          onRevision={ed.handleRevision}
          onVolver={ed.handleVolver}
        />
      </div>
    </div>
  )
}
