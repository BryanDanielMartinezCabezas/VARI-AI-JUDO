import { ipcMain } from 'electron'
import { join } from 'path'
import { spawn } from 'child_process'
import { existsSync, writeFileSync, unlinkSync } from 'fs'
import { mkdir } from 'fs/promises'
import { tmpdir } from 'os'

// __dirname compilado = operador-app/out/main (electron-vite bundlea todo ahí)
const FFMPEG_PATH = join(__dirname, '../../../Referencias/LossesCut/resources/ffmpeg.exe')
const TMP_DIR     = join(tmpdir(), 'var-ia-judo')

export function ffmpegBin(): string {
  return existsSync(FFMPEG_PATH) ? FFMPEG_PATH : 'ffmpeg'
}

// ── Cortar clip I→O ──────────────────────────────────────────────────────────
// reencode=true  → libx264 ultrafast — frame-accurate (modo VIVO)
// reencode=false → -c copy           — rápido pero puede incluir frames extra (modo clásico)
ipcMain.handle(
  'ffmpeg:cutClip',
  async (_e, { filePath, startSec, endSec, reencode = false }:
    { filePath: string; startSec: number; endSec: number; reencode?: boolean }) => {
    const duration = endSec - startSec
    if (duration <= 0) throw new Error('Segmento inválido: O debe ser posterior a I')

    await mkdir(TMP_DIR, { recursive: true })
    const outPath = join(TMP_DIR, `clip_${Date.now()}.mp4`)

    const codecArgs = reencode
      ? ['-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '18', '-an', '-movflags', '+faststart']
      : ['-c', 'copy', '-avoid_negative_ts', 'make_zero']

    return new Promise<string>((resolve, reject) => {
      const proc = spawn(ffmpegBin(), [
        '-y', '-ss', String(startSec), '-i', filePath,
        '-t', String(duration), ...codecArgs,
        outPath,
      ])
      const errs: string[] = []
      proc.stderr.on('data', (d: Buffer) => errs.push(d.toString()))
      proc.on('close', code =>
        code === 0
          ? resolve(outPath)
          : reject(new Error(`ffmpeg error (${code}):\n${errs.slice(-3).join('')}`))
      )
      proc.on('error', err => reject(new Error(`No se pudo ejecutar ffmpeg: ${err.message}`)))
    })
  }
)

// ── Guardar blob crudo sin re-encode (para cutClip posterior) ─────────────────
ipcMain.handle('vivo:saveRaw', async (_e, buffer: ArrayBuffer) => {
  await mkdir(TMP_DIR, { recursive: true })
  const outPath = join(TMP_DIR, `vivo_${Date.now()}.webm`)
  writeFileSync(outPath, Buffer.from(buffer))
  return outPath
})

// ── Guardar blob → archivo seekable (remux -c copy, sin re-encode) ───────────
// El WebM de MediaRecorder no trae Cues ni duración; el remux los agrega en
// ~0.1s. Re-encodear a H.264 tomaba segundos por refresh y congelaba el VIVO.
ipcMain.handle('vivo:saveBlob', async (_e, buffer: ArrayBuffer) => {
  await mkdir(TMP_DIR, { recursive: true })

  const ts    = Date.now()
  const bytes = Buffer.from(buffer)
  const isMP4 = bytes.length > 8 && bytes.slice(4, 8).toString('ascii') === 'ftyp'

  const rawExt  = isMP4 ? '.mp4' : '.webm'
  const rawPath = join(TMP_DIR, `vivo_raw_${ts}${rawExt}`)
  const outPath = join(TMP_DIR, `vivo_${ts}${rawExt}`)
  writeFileSync(rawPath, bytes)

  const muxArgs = isMP4
    ? ['-c:v', 'copy', '-an', '-movflags', '+faststart']
    : ['-c:v', 'copy', '-an']

  await new Promise<void>((resolve, reject) => {
    const proc = spawn(ffmpegBin(), ['-y', '-i', rawPath, ...muxArgs, outPath])
    const errs: string[] = []
    proc.stderr.on('data', (d: Buffer) => errs.push(d.toString()))
    proc.on('close', code => {
      try { unlinkSync(rawPath) } catch { /**/ }
      code === 0 ? resolve() : reject(new Error(`ffmpeg remux error ${code}: ${errs.slice(-3).join('')}`))
    })
    proc.on('error', err => reject(new Error(`ffmpeg no encontrado: ${err.message}`)))
  })

  return outPath
})
