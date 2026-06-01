import { ipcMain, BrowserWindow } from 'electron'
import { writeFileSync, unlinkSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { generateResultHtml } from '../resultHtml'

let resultWindow: BrowserWindow | null = null

ipcMain.handle('result:openWindow', (_e, veredicto: {
  clase: string; confianza: number; uke: string; maniqui_png?: string
}) => {
  if (resultWindow && !resultWindow.isDestroyed()) resultWindow.close()

  resultWindow = new BrowserWindow({
    width: 600,
    height: veredicto.maniqui_png ? 780 : 560,
    resizable: true,
    title: 'VAR-IA-JUDO — Resultado',
    backgroundColor: '#04040f',
    autoHideMenuBar: true,
    webPreferences: { nodeIntegration: false, contextIsolation: true },
  })

  const tmpPath = join(tmpdir(), `var-result-${Date.now()}.html`)
  writeFileSync(tmpPath, generateResultHtml(veredicto), 'utf-8')
  resultWindow.loadFile(tmpPath)

  resultWindow.on('closed', () => {
    try { unlinkSync(tmpPath) } catch { /**/ }
    resultWindow = null
  })
})
