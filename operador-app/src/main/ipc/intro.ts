/**
 * Intro screamer — reproduce download.mp4 (raíz del proyecto) a pantalla
 * completa al presionar la tecla * EN CUALQUIER MOMENTO, sin importar qué
 * ventana o app tenga el foco (atajo GLOBAL del sistema).
 * Presentación épica de los judocas antes de la pelea en vivo.
 * La ventana se cierra sola al terminar el video, o con Esc / clic.
 */
import { app, ipcMain, globalShortcut, BrowserWindow } from 'electron'
import { existsSync, writeFileSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'

// __dirname compilado = operador-app/out/main → ../../.. = raíz del repo
const INTRO_VIDEO = join(__dirname, '../../../download.mp4')

let introWindow: BrowserWindow | null = null

function toFileUrl(p: string): string {
  return 'file:///' + p.replace(/\\/g, '/').split('/')
    .map((s, i) => i === 0 && /^[A-Za-z]:$/.test(s) ? s : encodeURIComponent(s))
    .join('/')
}

function playIntro(): boolean {
  if (!existsSync(INTRO_VIDEO)) return false
  if (introWindow && !introWindow.isDestroyed()) introWindow.close()

  introWindow = new BrowserWindow({
    fullscreen: true,
    frame: false,
    alwaysOnTop: true,
    backgroundColor: '#000000',
    autoHideMenuBar: true,
    webPreferences: { nodeIntegration: false, contextIsolation: true },
  })

  const html = `<!DOCTYPE html>
<html><head><meta charset="UTF-8"><style>
  *{margin:0;padding:0}
  body{background:#000;overflow:hidden;cursor:none}
  video{width:100vw;height:100vh;object-fit:cover}
</style></head>
<body>
  <video src="${toFileUrl(INTRO_VIDEO)}" autoplay
         onended="window.close()" onerror="window.close()"></video>
  <script>
    addEventListener('keydown', e => { if (e.key === 'Escape') window.close() })
    addEventListener('click', () => window.close())
  </script>
</body></html>`

  const tmpPath = join(tmpdir(), 'var-intro.html')
  writeFileSync(tmpPath, html, 'utf-8')
  introWindow.loadFile(tmpPath)
  introWindow.on('closed', () => { introWindow = null })
  return true
}

ipcMain.handle('intro:play', () => playIntro())

// Atajo GLOBAL: funciona aunque el foco esté en la app del árbitro o donde sea.
// Se registran las variantes de * según el teclado (numérico y Shift+Plus).
app.whenReady().then(() => {
  for (const acc of ['*', 'nummult', 'Shift+Plus']) {
    try { globalShortcut.register(acc, playIntro) } catch { /* accelerator no válido en esta plataforma */ }
  }
})

app.on('will-quit', () => globalShortcut.unregisterAll())
