import type { RefObject } from 'react'
import type { InferenceResult } from '../hooks/useVivoEditor'

const CLASE_COLOR: Record<string, string> = {
  Ippon: '#e63946', Waza_ari: '#2a9d8f', 'Waza-ari': '#2a9d8f',
  Sin_Puntuacion: '#888', 'Sin Puntuacion': '#888',
}
const CLASE_LABEL: Record<string, string> = {
  Ippon: 'IPPON', Waza_ari: 'WAZA-ARI', 'Waza-ari': 'WAZA-ARI',
  Sin_Puntuacion: 'SIN PUNTUACIÓN', 'Sin Puntuacion': 'SIN PUNTUACIÓN',
}

interface Props {
  liveVideoRef: RefObject<HTMLVideoElement>
  loopVideoRef: RefObject<HTMLVideoElement>
  state:        string
  loopSrc:      string | null
  resultado:    InferenceResult | null
  onRevision:   () => void
  onVolver:     () => void
}

export default function LivePanel({
  liveVideoRef, loopVideoRef, state, loopSrc, resultado, onRevision, onVolver,
}: Props) {
  const claseColor = resultado ? (CLASE_COLOR[resultado.clase] ?? '#888') : '#888'
  const claseLabel = resultado ? (CLASE_LABEL[resultado.clase] ?? resultado.clase) : ''

  return (
    <div className="panel-right">
      {state === 'result' && resultado && (
        <>
          <div style={{
            padding: '12px 16px', display: 'flex', alignItems: 'center',
            justifyContent: 'space-between', gap: 12,
            borderBottom: `1px solid ${claseColor}44`,
          }}>
            <div style={{ fontFamily: 'monospace', fontSize: 13 }}>
              <span style={{ color: claseColor, fontWeight: 700 }}>{claseLabel}</span>
              <span style={{ color: '#555', marginLeft: 10 }}>
                {(resultado.confianza * 100).toFixed(1)}% · uke: {resultado.uke}
              </span>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button className="btn-enviar" disabled>ENVIAR</button>
              <button className="btn-volver" onClick={onVolver}>volver</button>
            </div>
          </div>
          {resultado.logs && resultado.logs.length > 0 && (
            <div style={{
              maxHeight: 120, overflowY: 'auto', padding: '6px 12px',
              background: '#0a0a0a', borderBottom: '1px solid #1a1a1a',
              fontFamily: 'monospace', fontSize: 10, color: '#4a4a4a',
              lineHeight: 1.6,
            }}>
              {resultado.logs.map((l, i) => (
                <div key={i} style={{ color: l.startsWith('Paso') ? '#2a9d8f' : '#444' }}>{l}</div>
              ))}
            </div>
          )}
        </>
      )}

      <div className="sub-panel">
        <div className="sub-label">Continuación en vivo</div>
        <div className="sub-video-wrap">
          <video ref={liveVideoRef} className="sub-video" autoPlay muted playsInline />
        </div>
      </div>

      <div className="sub-panel">
        <div className="sub-label">Clip Recortado BUCLE</div>
        <div className="sub-video-wrap">
          {loopSrc
            ? <video key={loopSrc} ref={loopVideoRef} src={loopSrc} className="sub-video" autoPlay loop />
            : <div className="sub-empty">
                {state === 'cutting' && <span className="cutting-hint">Recortando...</span>}
              </div>
          }
        </div>
      </div>

      {loopSrc && state === 'looping' && (
        <button className="btn-revision" onClick={onRevision}>REVISIÓN</button>
      )}

      {state === 'reviewing' && (
        <div className="analyzing-bar">
          <div className="spinner spinner-sm" />
          <span className="reviewing-label">Analizando...</span>
        </div>
      )}
    </div>
  )
}
