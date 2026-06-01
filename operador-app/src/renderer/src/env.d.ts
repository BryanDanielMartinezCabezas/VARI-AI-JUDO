/// <reference types="vite/client" />

interface InferenceResult {
  id: string
  tatami: string
  clase: string
  confianza: number
  uke: string
  maniqui_png?: string
  annotated_clip_path?: string
  logs: string[]
}

interface Window {
  api: {
    openVideo: () => Promise<string | null>
    cutClip: (args: { filePath: string; startSec: number; endSec: number; reencode?: boolean }) => Promise<string>
    runInference: (clipPath: string) => Promise<InferenceResult>
    openResultWindow: (v: Omit<InferenceResult, 'id' | 'tatami' | 'logs'>) => Promise<void>
    saveVivoClip: (buffer: ArrayBuffer) => Promise<string>
    saveVivoRaw:  (buffer: ArrayBuffer) => Promise<string>
  }
}
