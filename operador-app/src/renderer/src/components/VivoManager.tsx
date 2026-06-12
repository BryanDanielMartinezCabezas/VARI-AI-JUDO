/**
 * VivoManager — dueño del ciclo de vida de las sesiones de cámara.
 * useCameraSession vive aquí para que los streams y buffers persistan
 * mientras el operador alterna entre el grid y la vista de cámara individual.
 *
 * Renderiza:
 *   activeCam === null  →  VivoScreen  (grid de cámaras)
 *   activeCam !== null  →  VivoEditorScreen  (vista inmersiva)
 */
import { useState, useEffect, useRef } from 'react'
import { useCameraSession } from '../hooks/useCameraSession'
import VivoScreen from './VivoScreen'
import VivoEditorScreen from './VivoEditorScreen'
import type { CameraDevice } from '../hooks/useCameras'

interface Props {
  slots:   (CameraDevice | null)[]
  tatami:  string
  onExit:  () => void
}

interface Solicitud { nombre: string; descripcion: string; hora: string }

export default function VivoManager({ slots, tatami, onExit }: Props) {
  const sessions    = useCameraSession(slots)
  const [activeCam, setActiveCam] = useState<number | null>(null)
  const [solicitud, setSolicitud] = useState<Solicitud | null>(null)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Conectar WS para recibir notificaciones de árbitros
  useEffect(() => {
    window.api.connectArbitroWs('localhost')
    const unsub = window.api.onArbitroSolicitud((data) => {
      setSolicitud(data)
      if (timerRef.current) clearTimeout(timerRef.current)
      timerRef.current = setTimeout(() => setSolicitud(null), 8000)
    })
    return () => {
      unsub()
      window.api.disconnectArbitroWs()
      if (timerRef.current) clearTimeout(timerRef.current)
    }
  }, [])

  // Teclas 1-6 desde el grid → entrar rápido a una cámara
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return
      if (activeCam !== null) return
      const n = parseInt(e.key)
      if (n >= 1 && n <= 6 && slots[n - 1] !== null) setActiveCam(n - 1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [activeCam, slots])

  const selectedCam  = activeCam !== null ? slots[activeCam]    : null
  const selectedSess = activeCam !== null ? sessions[activeCam] : null

  const bannerEl = solicitud && (
    <div style={{
      position: 'fixed', top: 0, left: 0, right: 0, zIndex: 9999,
      background: '#1a3a5c', borderBottom: '2px solid #e63946',
      padding: '10px 20px', display: 'flex', alignItems: 'center', gap: 12,
      fontFamily: 'monospace', fontSize: 13, color: '#fff',
    }}>
      <span style={{ color: '#f4a261', fontWeight: 700 }}>⚑ REVISIÓN SOLICITADA</span>
      <span style={{ color: '#aaa' }}>·</span>
      <span><b>{solicitud.nombre}</b>{solicitud.descripcion ? ` — "${solicitud.descripcion}"` : ''}</span>
      <span style={{ color: '#555', marginLeft: 'auto' }}>{solicitud.hora}</span>
      <button
        onClick={() => setSolicitud(null)}
        style={{ background: 'none', border: 'none', color: '#666', cursor: 'pointer', fontSize: 16 }}
      >✕</button>
    </div>
  )

  if (selectedCam && selectedSess) {
    return (
      <>
        {bannerEl}
        <VivoEditorScreen
          camera={selectedCam}
          stream={selectedSess.stream}
          recorder={selectedSess.recorder}
          tatami={tatami}
          onBack={() => setActiveCam(null)}
        />
      </>
    )
  }

  return (
    <>
      {bannerEl}
      <VivoScreen
        slots={slots}
        sessions={sessions}
        tatami={tatami}
        activeCam={activeCam}
        onSelect={setActiveCam}
        onExit={onExit}
      />
    </>
  )
}
