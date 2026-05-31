import { app, BrowserWindow, ipcMain, dialog } from 'electron'
import { join } from 'path'
import { spawn } from 'child_process'
import { existsSync, readFileSync, writeFileSync, unlinkSync } from 'fs'
import { mkdir } from 'fs/promises'
import { tmpdir } from 'os'
import { basename } from 'path'

let resultWindow: BrowserWindow | null = null

const CLASE_LABEL: Record<string, string> = {
  Ippon:            'IPPON',
  Waza_ari:         'WAZA-ARI',
  'Waza-ari':       'WAZA-ARI',
  Sin_Puntuacion:   'SIN PUNTUACIÓN',
  'Sin Puntuacion': 'SIN PUNTUACIÓN',
}
const CLASE_COLOR: Record<string, string> = {
  Ippon:            '#e63946',
  Waza_ari:         '#2a9d8f',
  'Waza-ari':       '#2a9d8f',
  Sin_Puntuacion:   '#888888',
  'Sin Puntuacion': '#888888',
}

function generateResultHtml(v: {
  clase: string; confianza: number; uke: string; maniqui_png?: string
}): string {
  const color   = CLASE_COLOR[v.clase]  ?? '#888'
  const label   = CLASE_LABEL[v.clase]  ?? v.clase.toUpperCase()
  const conf    = (v.confianza * 100).toFixed(1)
  const maniqui = v.maniqui_png
    ? `<div class="maniqui"><img src="${v.maniqui_png}" alt="SMPL-X"/></div>`
    : ''

  return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8"/>
  <title>VAR-IA-JUDO — Resultado</title>
  <style>
    *{margin:0;padding:0;box-sizing:border-box}
    body{
      background:#04040f;
      display:flex;align-items:center;justify-content:center;
      min-height:100vh;font-family:'Courier New',monospace;
      overflow:hidden;color:white;
    }

    /* ── Pantalla de análisis ── */
    #screen-analyzing{
      text-align:center;
      animation:fadeIn .3s ease both;
    }
    .analyzing-label{
      font-size:11px;letter-spacing:6px;color:#444;margin-bottom:32px;
    }
    .bar-wrap{
      width:320px;height:6px;background:#111;border-radius:3px;
      margin:0 auto 28px;overflow:hidden;
    }
    .bar-fill{
      height:100%;border-radius:3px;background:${color};width:0%;
      transition:width .05s linear;
      box-shadow:0 0 12px ${color}99;
    }
    .bar-pct{font-size:28px;font-weight:700;color:#333;margin-bottom:0}

    /* ── Countdown ── */
    #screen-countdown{
      display:none;text-align:center;
      animation:fadeIn .2s ease both;
    }
    .count-num{
      font-size:160px;font-weight:900;line-height:1;
      color:${color};
      text-shadow:0 0 60px ${color}88;
      animation:pulse 1s ease-in-out;
    }
    @keyframes pulse{
      0%  {transform:scale(1.4);opacity:0}
      40% {transform:scale(.95);opacity:1}
      70% {transform:scale(1.05)}
      100%{transform:scale(1)}
    }

    /* ── Resultado final ── */
    #screen-result{
      display:none;text-align:center;
      padding:44px 68px;
      border:2px solid ${color};border-radius:20px;
      box-shadow:0 0 80px ${color}55,0 0 160px ${color}22;
      position:relative;
    }
    body.flash{ animation:flashBg .35s ease; }
    @keyframes flashBg{
      0%  {background:${color}44}
      100%{background:#04040f}
    }
    .sup{font-size:10px;letter-spacing:6px;color:${color}80;margin-bottom:18px}
    .veredicto{
      font-size:82px;font-weight:900;color:${color};line-height:1;
      animation:crashIn .45s cubic-bezier(.16,1,.3,1) both, glow 2s 1s ease-in-out infinite alternate;
    }
    @keyframes crashIn{
      from{opacity:0;transform:scale(2.2) translateY(-20px)}
      to  {opacity:1;transform:scale(1)   translateY(0)}
    }
    @keyframes glow{
      from{text-shadow:0 0 30px ${color}66}
      to  {text-shadow:0 0 90px ${color}dd,0 0 150px ${color}44}
    }
    .conf-num{font-size:38px;font-weight:700;margin-top:16px}
    .conf-lbl{font-size:10px;letter-spacing:4px;color:#333;margin-top:4px}
    .divider{height:1px;background:${color}33;margin:18px 0}
    .uke{font-size:15px;color:#666}
    .uke span{color:#ccc;font-weight:bold}
    .maniqui{margin-top:18px}
    .maniqui img{width:145px;border-radius:10px}
    .cerrar{
      margin-top:28px;padding:10px 28px;background:transparent;
      border:1px solid ${color}55;color:${color};font-family:inherit;
      font-size:12px;letter-spacing:3px;cursor:pointer;border-radius:6px;
      transition:all .2s;
    }
    .cerrar:hover{background:${color}22;border-color:${color}}

    @keyframes fadeIn{from{opacity:0}to{opacity:1}}
  </style>
</head>
<body>

  <!-- Pantalla 1: barra de progreso -->
  <div id="screen-analyzing">
    <div class="analyzing-label">PROCESANDO ANÁLISIS</div>
    <div class="bar-wrap"><div class="bar-fill" id="bar"></div></div>
    <div class="bar-pct" id="pct">0%</div>
  </div>

  <!-- Pantalla 2: countdown -->
  <div id="screen-countdown">
    <div class="count-num" id="count-num">3</div>
  </div>

  <!-- Pantalla 3: resultado -->
  <div id="screen-result">
    <div class="sup">VAR · IA · JUDO</div>
    <div class="veredicto">${label}</div>
    <div class="conf-num">${conf}%</div>
    <div class="conf-lbl">CONFIANZA</div>
    <div class="divider"></div>
    <div class="uke">Uke — <span>${v.uke.toUpperCase()}</span></div>
    ${maniqui}
    <button class="cerrar" onclick="window.close()">CERRAR</button>
  </div>

<script>
  const BAR_DURATION = 1800   // ms para llenar la barra
  const STEP         = 30     // ms por tick

  const bar  = document.getElementById('bar')
  const pct  = document.getElementById('pct')
  const s1   = document.getElementById('screen-analyzing')
  const s2   = document.getElementById('screen-countdown')
  const s3   = document.getElementById('screen-result')
  const cnum = document.getElementById('count-num')

  let progress = 0
  const interval = setInterval(() => {
    progress = Math.min(100, progress + (100 / (BAR_DURATION / STEP)))
    bar.style.width = progress + '%'
    pct.textContent = Math.floor(progress) + '%'
    pct.style.color = progress > 60 ? '#fff' : '#333'
    if (progress >= 100) {
      clearInterval(interval)
      setTimeout(startCountdown, 300)
    }
  }, STEP)

  function startCountdown() {
    s1.style.display = 'none'
    s2.style.display = 'block'
    let n = 3
    cnum.textContent = n
    cnum.style.animation = 'none'
    void cnum.offsetWidth  // reflow para reiniciar animación
    cnum.style.animation = 'pulse 1s ease-in-out'

    const cd = setInterval(() => {
      n--
      if (n <= 0) {
        clearInterval(cd)
        setTimeout(showResult, 400)
      } else {
        cnum.textContent = n
        cnum.style.animation = 'none'
        void cnum.offsetWidth
        cnum.style.animation = 'pulse 1s ease-in-out'
      }
    }, 1000)
  }

  function showResult() {
    s2.style.display = 'none'
    s3.style.display = 'block'
    document.body.classList.add('flash')
  }
</script>
</body>
</html>`
}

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

// ── Enviar clip al backend FastAPI para inferencia ────────────────────────────
ipcMain.handle('inferencia:run', async (_event, clipPath: string) => {
  // Todos los errores se capturan y re-lanzan como Error simple (string solo)
  // para que Electron pueda serializarlos via IPC sin crashear el canal.
  try {
    const BACKEND_URL = 'http://localhost:8000/inferencia'

    const fileBuffer = readFileSync(clipPath)
    const blob = new Blob([fileBuffer], { type: 'video/mp4' })
    const form = new FormData()
    form.append('clip', blob, basename(clipPath))
    form.append('tatami', 'TATAMI_1')

    const res = await fetch(BACKEND_URL, { method: 'POST', body: form })
    if (!res.ok) {
      const text = await res.text()
      throw new Error(`Backend error ${res.status}: ${text.slice(0, 200)}`)
    }
    return await res.json()
  } catch (err: unknown) {
    // Extraer solo el mensaje para que structuredClone (IPC) no falle
    // con el cause chain de los errores de red de Node (ECONNREFUSED, etc.)
    const msg = err instanceof Error ? err.message : String(err)
    throw new Error(msg)
  }
})

// ── Ventana de resultado (veredicto separado) ─────────────────────────────────
ipcMain.handle('result:openWindow', (_event, veredicto: {
  clase: string; confianza: number; uke: string; maniqui_png?: string
}) => {
  if (resultWindow && !resultWindow.isDestroyed()) {
    resultWindow.close()
  }

  resultWindow = new BrowserWindow({
    width: 600,
    height: veredicto.maniqui_png ? 780 : 560,
    resizable: true,
    title: 'VAR-IA-JUDO — Resultado',
    backgroundColor: '#04040f',
    autoHideMenuBar: true,
    webPreferences: { nodeIntegration: false, contextIsolation: true },
  })

  const html     = generateResultHtml(veredicto)
  const tmpPath  = join(tmpdir(), `var-result-${Date.now()}.html`)
  writeFileSync(tmpPath, html, 'utf-8')
  resultWindow.loadFile(tmpPath)

  resultWindow.on('closed', () => {
    try { unlinkSync(tmpPath) } catch { /* ya fue borrado */ }
    resultWindow = null
  })
})
