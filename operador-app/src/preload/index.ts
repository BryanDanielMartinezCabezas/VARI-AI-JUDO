import { contextBridge, ipcRenderer } from 'electron'

export interface InferenceResult {
  id: string
  tatami: string
  clase: string
  confianza: number
  uke: string
  maniqui_png?: string
  annotated_clip_path?: string
  logs: string[]
}

contextBridge.exposeInMainWorld('api', {
  openVideo: (): Promise<string | null> =>
    ipcRenderer.invoke('dialog:openVideo'),

  cutClip: (args: { filePath: string; startSec: number; endSec: number; reencode?: boolean }): Promise<string> =>
    ipcRenderer.invoke('ffmpeg:cutClip', args),

  runInference: (clipPath: string): Promise<InferenceResult> =>
    ipcRenderer.invoke('inferencia:run', clipPath),

  openResultWindow: (veredicto: InferenceResult): Promise<void> =>
    ipcRenderer.invoke('result:openWindow', veredicto),

  saveVivoClip: (buffer: ArrayBuffer): Promise<string> =>
    ipcRenderer.invoke('vivo:saveBlob', buffer),

  saveVivoRaw: (buffer: ArrayBuffer): Promise<string> =>
    ipcRenderer.invoke('vivo:saveRaw', buffer),
})

