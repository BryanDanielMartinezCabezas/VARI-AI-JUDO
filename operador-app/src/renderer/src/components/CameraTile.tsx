import { useEffect, useRef } from 'react'
import type { CameraDevice } from '../hooks/useCameras'

interface Props {
  camera:   CameraDevice
  stream:   MediaStream | null   // ya abierto por useCameraSession
  slot:     number
  isActive: boolean
  onClick:  () => void
}

export default function CameraTile({ camera, stream, slot, isActive, onClick }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null)

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.srcObject = stream
    }
  }, [stream])

  return (
    <div
      className={`vivo-cam-tile ${isActive ? 'vivo-cam-tile--active' : ''}`}
      onClick={onClick}
    >
      <div className="vivo-cam-video-wrap">
        {stream ? (
          <video ref={videoRef} className="vivo-cam-video" autoPlay muted playsInline />
        ) : (
          <div className="vivo-cam-placeholder">
            <div className="vivo-cam-pulse" />
            <span className="vivo-cam-waiting">Conectando…</span>
          </div>
        )}
      </div>
      <div className="vivo-cam-label">
        <span className="vivo-cam-key">{slot}</span>
        {camera.label}
        {stream && (
          <span style={{ marginLeft: 'auto', color: '#2a9d8f', fontSize: 9 }}>● REC</span>
        )}
      </div>
    </div>
  )
}
