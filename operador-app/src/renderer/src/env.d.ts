/// <reference types="vite/client" />

interface InferenceResult {
  id: string
  tatami: string
  clase: string
  confianza: number
  uke: string
  maniqui_png?: string
  annotated_clip_path?: string
  raw_clip_path?: string
  logs: string[]
}

interface Window {
  api: {
    openVideo: () => Promise<string | null>
    cutClip: (args: { filePath: string; startSec: number; endSec: number; reencode?: boolean }) => Promise<string>
    runInference: (clipPath: string, tatami: string) => Promise<InferenceResult>
    openResultWindow: (v: Omit<InferenceResult, 'id' | 'tatami' | 'logs'>) => Promise<void>
    openAnalyzingWindow: () => Promise<void>
    closeResultWindow: () => Promise<void>
    playIntro: () => Promise<boolean>
    saveVivoClip: (buffer: ArrayBuffer) => Promise<string>
    saveVivoRaw:  (buffer: ArrayBuffer) => Promise<string>
    connectArbitroWs:    (serverIp: string) => Promise<void>
    disconnectArbitroWs: () => Promise<void>
    onArbitroSolicitud:  (cb: (data: { nombre: string; descripcion: string; hora: string }) => void) => () => void
  }
}
