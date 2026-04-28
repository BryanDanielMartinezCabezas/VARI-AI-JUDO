import { app, BrowserWindow, ipcMain, dialog } from 'electron'
import { join } from 'path'
import { spawn } from 'child_process'
import { existsSync } from 'fs'
import { mkdir } from 'fs/promises'
import { tmpdir } from 'os'

// ffmpeg empaquetado junto con LosslessCut
const FFMPEG_PATH = join(
  __dirname,
  '../../../../Referencias/LossesCut/resources/ffmpeg.exe'
)

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 900,
    minHeight: 500,
    backgroundColor: '#111111',
    title: 'Var-AI-JUDO',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      webSecurity: false,   // necesario para cargar file:// desde renderer
    },
  })

  if (process.env['ELECTRON_RENDERER_URL']) {
    win.loadURL(process.env['ELECTRON_RENDERER_URL'])
    win.webContents.openDevTools({ mode: 'detach' })
  } else {
    win.loadFile(join(__dirname, '../renderer/index.html'))
  }

  return win
}

app.whenReady().then(() => {
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

// ── Abrir selector de video ───────────────────────────────────────────────────
ipcMain.handle('dialog:openVideo', async () => {
  const result = await dialog.showOpenDialog({
    title: 'Seleccionar video',
    filters: [{ name: 'Video', extensions: ['mp4', 'mov', 'avi', 'mkv', 'webm'] }],
    properties: ['openFile'],
  })
  return result.canceled ? null : result.filePaths[0]
})

// ── Cortar clip I→O con ffmpeg ────────────────────────────────────────────────
ipcMain.handle(
  'ffmpeg:cutClip',
  async (
    _event,
    { filePath, startSec, endSec }: { filePath: string; startSec: number; endSec: number }
  ) => {
    const duration = endSec - startSec
    if (duration <= 0) throw new Error('Segmento inválido: O debe ser posterior a I')

    const tmpDir = join(tmpdir(), 'var-ia-judo')
    await mkdir(tmpDir, { recursive: true })
    const outPath = join(tmpDir, `clip_${Date.now()}.mp4`)

    const ffmpegBin = existsSync(FFMPEG_PATH) ? FFMPEG_PATH : 'ffmpeg'

    // Patrón LosslessCut: -ss antes de -i = seeking rápido, -c copy = sin re-encode
    const args = [
      '-y',
      '-ss', String(startSec),
      '-i', filePath,
      '-t', String(duration),
      '-c', 'copy',
      '-avoid_negative_ts', 'make_zero',
      outPath,
    ]

    return new Promise<string>((resolve, reject) => {
      const proc = spawn(ffmpegBin, args)
      const errLines: string[] = []

      proc.stderr.on('data', (chunk: Buffer) => errLines.push(chunk.toString()))

      proc.on('close', (code) => {
        if (code === 0) resolve(outPath)
        else reject(new Error(`ffmpeg error (código ${code}):\n${errLines.slice(-3).join('')}`))
      })

      proc.on('error', (err) =>
        reject(new Error(`No se pudo ejecutar ffmpeg: ${err.message}`))
      )
    })
  }
)
