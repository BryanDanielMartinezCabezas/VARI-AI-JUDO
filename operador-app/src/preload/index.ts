import { contextBridge, ipcRenderer } from 'electron'

export interface InferenceResult {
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

contextBridge.exposeInMainWorld('api', {
  openVideo: (): Promise<string | null> =>
    ipcRenderer.invoke('dialog:openVideo'),

  cutClip: (args: { filePath: string; startSec: number; endSec: number; reencode?: boolean }): Promise<string> =>
    ipcRenderer.invoke('ffmpeg:cutClip', args),

  runInference: (clipPath: string, tatami: string): Promise<InferenceResult> =>
    ipcRenderer.invoke('inferencia:run', clipPath, tatami),

  openResultWindow: (veredicto: InferenceResult): Promise<void> =>
    ipcRenderer.invoke('result:openWindow', veredicto),

  openAnalyzingWindow: (): Promise<void> =>
    ipcRenderer.invoke('result:openAnalyzing'),

  closeResultWindow: (): Promise<void> =>
    ipcRenderer.invoke('result:close'),

  playIntro: (): Promise<boolean> =>
    ipcRenderer.invoke('intro:play'),

  saveVivoClip: (buffer: ArrayBuffer): Promise<string> =>
    ipcRenderer.invoke('vivo:saveBlob', buffer),

  saveVivoRaw: (buffer: ArrayBuffer): Promise<string> =>
    ipcRenderer.invoke('vivo:saveRaw', buffer),

  connectArbitroWs: (serverIp: string): Promise<void> =>
    ipcRenderer.invoke('arbitroWs:connect', serverIp),

  disconnectArbitroWs: (): Promise<void> =>
    ipcRenderer.invoke('arbitroWs:disconnect'),

  onArbitroSolicitud: (cb: (data: { nombre: string; descripcion: string; hora: string }) => void) => {
    ipcRenderer.on('arbitro:solicitud', (_e, data) => cb(data))
    return () => ipcRenderer.removeAllListeners('arbitro:solicitud')
  },
})

