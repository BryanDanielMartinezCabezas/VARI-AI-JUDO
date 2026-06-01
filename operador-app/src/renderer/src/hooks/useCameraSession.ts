/**
 * useCameraSession — abre todos los streams y arranca un RollingRecorder
 * por cámara en cuanto la sesión comienza. Limpia todo al desmontar.
 */
import { useEffect, useRef, useState } from 'react'
import type { CameraDevice } from './useCameras'
import { RollingRecorder } from '../lib/RollingRecorder'

export interface CameraSession {
  stream:   MediaStream | null
  recorder: RollingRecorder | null
}

export function useCameraSession(
  slots: (CameraDevice | null)[]
): CameraSession[] {
  const [sessions, setSessions] = useState<CameraSession[]>(
    () => slots.map(() => ({ stream: null, recorder: null }))
  )
  const sessionsRef = useRef<CameraSession[]>(sessions)
  sessionsRef.current = sessions

  useEffect(() => {
    const active = true
    const built: CameraSession[] = slots.map(() => ({ stream: null, recorder: null }))

    const openAll = async () => {
      await Promise.all(
        slots.map(async (cam, idx) => {
          if (!cam) return
          try {
            const stream = await navigator.mediaDevices.getUserMedia({
              video: {
                deviceId: { exact: cam.deviceId },
                width:     { ideal: 1280, max: 1920 },
                height:    { ideal: 720,  max: 1080 },
                frameRate: { ideal: 25,   max: 30   },
              },
              audio: false,
            })
            built[idx] = {
              stream,
              recorder: new RollingRecorder(stream),
            }
          } catch {
            built[idx] = { stream: null, recorder: null }
          }
        })
      )
      if (active) setSessions([...built])
    }

    openAll()

    return () => {
      // Cleanup: parar todos los streams y recorders al salir del modo VIVO
      sessionsRef.current.forEach(s => {
        s.recorder?.stop()
        s.stream?.getTracks().forEach(t => t.stop())
      })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])   // solo al montar — los slots no cambian durante la sesión

  return sessions
}
