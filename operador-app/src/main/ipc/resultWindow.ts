import { ipcMain, BrowserWindow } from 'electron'
import { writeFileSync, unlinkSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { generateResultHtml, generateAnalyzingHtml } from '../resultHtml'

let resultWindow: BrowserWindow | null = null
let lastTmp: string | null = null

function loadHtml(win: BrowserWindow, html: string): void {
  const tmpPath = join(tmpdir(), `var-result-${Date.now()}.html`)
  writeFileSync(tmpPath, html, 'utf-8')
  win.loadFile(tmpPath)
  if (lastTmp) { try { unlinkSync(lastTmp) } catch { /**/ } }
  lastTmp = tmpPath
}

// Reutiliza la ventana si sigue abierta — la transición ANALIZANDO → veredicto
// ocurre dentro de la misma ventana, sin parpadeo ni robo extra de foco.
function ensureWindow(width: number, height: number): BrowserWindow {
  if (resultWindow && !resultWindow.isDestroyed()) {
    resultWindow.setSize(width, height)
    return resultWindow
  }
  resultWindow = new BrowserWindow({
    width,
    height,
    resizable: true,
    title: 'VAR-IA-JUDO — Resultado',
    backgroundColor: '#04040f',
    autoHideMenuBar: true,
    webPreferences: { nodeIntegration: false, contextIsolation: true },
  })
  resultWindow.on('closed', () => {
    if (lastTmp) { try { unlinkSync(lastTmp) } catch { /**/ } }
    lastTmp = null
    resultWindow = null
  })
  return resultWindow
}

// Se abre al presionar REVISIÓN — animación en vivo mientras la IA procesa
ipcMain.handle('result:openAnalyzing', () => {
  loadHtml(ensureWindow(600, 560), generateAnalyzingHtml())
})

ipcMain.handle('result:openWindow', (_e, veredicto: {
  clase: string; confianza: number; uke: string; maniqui_png?: string
  annotated_clip_path?: string; raw_clip_path?: string
}) => {
  const hasClip  = Boolean(veredicto.annotated_clip_path || veredicto.raw_clip_path)
  const hasMedia = Boolean(veredicto.maniqui_png || hasClip)
  const width    = hasClip ? 780 : 600
  const height   = hasMedia ? 860 : 560
  loadHtml(ensureWindow(width, height), generateResultHtml(veredicto))
})

// Cierra la ventana si la inferencia falló
ipcMain.handle('result:close', () => {
  if (resultWindow && !resultWindow.isDestroyed()) resultWindow.close()
})
