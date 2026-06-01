import { useState } from 'react'
import { useCameras } from '../hooks/useCameras'
import type { CameraDevice } from '../hooks/useCameras'

const MAX_SLOTS = 6
const NO_USAR   = '__none__'

interface Props {
  tatami:   string
  onTatami: (v: string) => void
  onCrear:  (slots: (CameraDevice | null)[]) => void  // array de 6 posiciones, null = vacío
  onVolver: () => void
}

export default function VivoConfigScreen({ tatami, onTatami, onCrear, onVolver }: Props) {
  const { cameras, detect, detecting, error } = useCameras()
  const [editingTatami, setEditingTatami] = useState(false)

  // deviceId → slot asignado ("__none__" | "1" | "2" ... "6")
  const [asignacion, setAsignacion] = useState<Record<string, string>>({})

  const handleDetect = async () => {
    await detect()
    setAsignacion({})   // limpiar asignaciones previas al re-detectar
  }

  const getSlot = (deviceId: string) => asignacion[deviceId] ?? NO_USAR

  const setSlot = (deviceId: string, slot: string) => {
    setAsignacion(prev => {
      const next = { ...prev }
      // Si ese slot ya está ocupado por otra cámara, liberarlo
      if (slot !== NO_USAR) {
        Object.keys(next).forEach(id => {
          if (next[id] === slot && id !== deviceId) next[id] = NO_USAR
        })
      }
      next[deviceId] = slot
      return next
    })
  }

  // Slots ya ocupados (para marcar opciones como "en uso" en otros selects)
  const slotsOcupados = new Set(
    Object.values(asignacion).filter(v => v !== NO_USAR)
  )

  const handleCrear = () => {
    // Array de 6 posiciones — null donde no hay cámara asignada
    const slots: (CameraDevice | null)[] = Array(MAX_SLOTS).fill(null)
    cameras.forEach(cam => {
      const slot = asignacion[cam.deviceId]
      if (slot && slot !== NO_USAR) {
        slots[parseInt(slot) - 1] = cam
      }
    })
    if (slots.every(s => s === null)) return
    onCrear(slots)
  }

  const asignadasCount = Object.values(asignacion).filter(v => v !== NO_USAR).length

  return (
    <div className="vivo-config-screen">
      <div className="vivo-config-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
          <span className="logo">Var-AI-JUDO</span>
          <button className="btn-sm" onClick={onVolver}>← Menú</button>
        </div>
        <div className="vivo-config-tatami">
          <span className="vivo-config-tatami-label">Nombre de Red</span>
          {editingTatami ? (
            <input
              className="vivo-config-tatami-input"
              value={tatami}
              autoFocus
              onChange={e => onTatami(e.target.value)}
              onBlur={() => setEditingTatami(false)}
              onKeyDown={e => e.key === 'Enter' && setEditingTatami(false)}
            />
          ) : (
            <button className="vivo-config-tatami-btn" onClick={() => setEditingTatami(true)}>
              {tatami}
            </button>
          )}
        </div>
      </div>

      <div className="vivo-config-body">
        {cameras.length === 0 ? (
          <div style={{ textAlign: 'center' }}>
            <div className="vivo-config-title" style={{ marginBottom: 24 }}>
              DETECTAR CÁMARAS DISPONIBLES
            </div>
            <p style={{ color: '#444', fontSize: 12, marginBottom: 24, lineHeight: 1.8 }}>
              Conecta tus cámaras (USB, DroidCam, OBS Virtual Camera…)<br/>
              y presioná el botón para detectarlas.
            </p>
            <button
              className="btn-primary vivo-config-crear"
              onClick={handleDetect}
              disabled={detecting}
            >
              {detecting ? 'Detectando…' : '⟳  Detectar cámaras'}
            </button>
            {error && <p style={{ color: '#e63946', marginTop: 16, fontSize: 12 }}>{error}</p>}
          </div>
        ) : (
          <>
            <div className="vivo-config-detected">
              Cámaras detectadas: <strong>{cameras.length}</strong>
              <button
                className="btn-sm"
                style={{ marginLeft: 12 }}
                onClick={handleDetect}
                disabled={detecting}
              >
                {detecting ? '…' : '⟳'}
              </button>
            </div>

            <div className="vivo-config-title">ASIGNAR CÁMARA → SLOT</div>

            <div className="vivo-config-list">
              {cameras.map(cam => {
                const slotActual = getSlot(cam.deviceId)
                return (
                  <div className="vivo-config-row" key={cam.deviceId}>
                    {/* Indicador de estado */}
                    <div
                      className="vivo-config-status"
                      style={{
                        background: slotActual !== NO_USAR ? '#2a9d8f' : '#1a1a2e',
                      }}
                    />

                    {/* Nombre de la cámara */}
                    <span className="vivo-config-cam-name">{cam.label}</span>

                    <span className="vivo-config-arrow">→</span>

                    {/* Selector de slot */}
                    <select
                      className="vivo-config-select"
                      value={slotActual}
                      onChange={e => setSlot(cam.deviceId, e.target.value)}
                    >
                      <option value={NO_USAR}>No usar</option>
                      {Array.from({ length: MAX_SLOTS }, (_, i) => {
                        const n    = String(i + 1)
                        const busy = slotsOcupados.has(n) && slotActual !== n
                        return (
                          <option key={n} value={n} disabled={busy}>
                            {busy ? `Cam ${n} (en uso)` : `Cam ${n}`}
                          </option>
                        )
                      })}
                    </select>
                  </div>
                )
              })}
            </div>

            <div className="vivo-config-actions">
              <button className="btn-sm" onClick={handleDetect} disabled={detecting}>
                {detecting ? '…' : '⟳ Re-detectar'}
              </button>
              <button
                className="btn-primary vivo-config-crear"
                onClick={handleCrear}
                disabled={asignadasCount === 0}
                title={asignadasCount === 0 ? 'Asigná al menos una cámara' : ''}
              >
                Crear sesión ({asignadasCount}) →
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
