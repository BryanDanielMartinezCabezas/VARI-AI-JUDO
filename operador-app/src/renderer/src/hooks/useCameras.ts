import { useState, useCallback } from 'react'

export interface CameraDevice {
  deviceId: string
  label:    string
}

export function useCameras() {
  const [cameras,   setCameras]   = useState<CameraDevice[]>([])
  const [detecting, setDetecting] = useState(false)
  const [error,     setError]     = useState<string | null>(null)

  const detect = useCallback(async () => {
    setDetecting(true)
    setError(null)
    try {
      // Primero pedir permiso para que los labels aparezcan
      const tmp = await navigator.mediaDevices.getUserMedia({ video: true, audio: false })
      tmp.getTracks().forEach(t => t.stop())

      const all = await navigator.mediaDevices.enumerateDevices()
      const video = all
        .filter(d => d.kind === 'videoinput')
        .map((d, i) => ({
          deviceId: d.deviceId,
          label:    d.label || `Cámara ${i + 1}`,
        }))

      setCameras(video)
      if (video.length === 0) setError('No se detectaron cámaras.')
    } catch {
      setError('Permiso denegado o sin cámaras disponibles.')
    } finally {
      setDetecting(false)
    }
  }, [])

  return { cameras, detect, detecting, error }
}
