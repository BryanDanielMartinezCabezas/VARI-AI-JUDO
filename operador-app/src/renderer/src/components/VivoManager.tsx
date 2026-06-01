/**
 * VivoManager — dueño del ciclo de vida de las sesiones de cámara.
 * useCameraSession vive aquí para que los streams y buffers persistan
 * mientras el operador alterna entre el grid y la vista de cámara individual.
 *
 * Renderiza:
 *   activeCam === null  →  VivoScreen  (grid de cámaras)
 *   activeCam !== null  →  VivoEditorScreen  (vista inmersiva)
 */
import { useState, useEffect } from 'react'
import { useCameraSession } from '../hooks/useCameraSession'
import VivoScreen from './VivoScreen'
import VivoEditorScreen from './VivoEditorScreen'
import type { CameraDevice } from '../hooks/useCameras'

interface Props {
  slots:   (CameraDevice | null)[]
  tatami:  string
  onExit:  () => void   // salir del modo VIVO completamente
}

export default function VivoManager({ slots, tatami, onExit }: Props) {
  const sessions    = useCameraSession(slots)      // streams vivos durante todo el modo VIVO
  const [activeCam, setActiveCam] = useState<number | null>(null)

  const selectedCam  = activeCam !== null ? slots[activeCam]    : null
  const selectedSess = activeCam !== null ? sessions[activeCam] : null

  // Teclas 1-6 desde el grid → entrar rápido a una cámara
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return
      if (activeCam !== null) return   // ya dentro de una cámara, Esc lo maneja VivoEditorScreen
      const n = parseInt(e.key)
      if (n >= 1 && n <= 6 && slots[n - 1] !== null) setActiveCam(n - 1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [activeCam, slots])

  if (selectedCam && selectedSess) {
    return (
      <VivoEditorScreen
        camera={selectedCam}
        stream={selectedSess.stream}
        recorder={selectedSess.recorder}
        tatami={tatami}
        onBack={() => setActiveCam(null)}   // vuelve al grid — sesiones intactas
      />
    )
  }

  return (
    <VivoScreen
      slots={slots}
      sessions={sessions}
      tatami={tatami}
      activeCam={activeCam}
      onSelect={setActiveCam}
      onExit={onExit}
    />
  )
}
