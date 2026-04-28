import { contextBridge, ipcRenderer } from 'electron'

contextBridge.exposeInMainWorld('api', {
  openVideo: (): Promise<string | null> =>
    ipcRenderer.invoke('dialog:openVideo'),

  cutClip: (args: { filePath: string; startSec: number; endSec: number }): Promise<string> =>
    ipcRenderer.invoke('ffmpeg:cutClip', args),
})

declare global {
  interface Window {
    api: {
      openVideo: () => Promise<string | null>
      cutClip: (args: { filePath: string; startSec: number; endSec: number }) => Promise<string>
    }
  }
}
