import { ipcMain } from 'electron'
import { readFileSync } from 'fs'
import { basename } from 'path'

const BACKEND_URL = 'http://localhost:8000/inferencia'

ipcMain.handle('inferencia:run', async (_e, clipPath: string, tatami = 'TATAMI_1') => {
  try {
    const fileBuffer = readFileSync(clipPath)
    const mimeType   = clipPath.endsWith('.webm') ? 'video/webm' : 'video/mp4'
    const form       = new FormData()
    form.append('clip', new Blob([fileBuffer], { type: mimeType }), basename(clipPath))
    form.append('tatami', tatami)

    const res = await fetch(BACKEND_URL, { method: 'POST', body: form })
    if (!res.ok) {
      const text = await res.text()
      throw new Error(`Backend error ${res.status}: ${text.slice(0, 200)}`)
    }
    return await res.json()
  } catch (err: unknown) {
    // IPC solo puede serializar mensajes planos — extraer antes de relanzar
    throw new Error(err instanceof Error ? err.message : String(err))
  }
})
