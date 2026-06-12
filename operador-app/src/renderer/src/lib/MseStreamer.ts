/**
 * MseStreamer — alimenta un <video> con los chunks WebM del RollingRecorder
 * vía MediaSource Extensions.
 *
 * Los clusters WebM de MediaRecorder traen timestamps absolutos desde el
 * inicio de la grabación, así que el timeline del video ES el tiempo de
 * grabación: las marcas I/O nunca se invalidan y `ffmpeg -ss <marca>` sobre
 * el snapshot remuxeado corta exactamente ese instante.
 */
import type { RollingRecorder } from './RollingRecorder'

const MAX_BUFFERED_SECS = 1200  // espejo de MAX_CHUNKS del recorder (20 min)
const QUOTA_TRIM_SECS   = 60    // cuánto liberar ante QuotaExceededError

export class MseStreamer {
  private ms: MediaSource
  private sb: SourceBuffer | null = null
  private queue: Blob[] = []
  private busy = false
  private disposed = false
  private detach: (() => void) | null = null
  private readonly objectUrl: string

  constructor(
    video: HTMLVideoElement,
    private recorder: RollingRecorder,
    private onError: (msg: string) => void,
  ) {
    this.ms = new MediaSource()
    this.objectUrl = URL.createObjectURL(this.ms)
    this.ms.addEventListener('sourceopen', this.onSourceOpen, { once: true })
    video.src = this.objectUrl
  }

  get queueLength(): number { return this.queue.length }

  private onSourceOpen = (): void => {
    if (this.disposed) return
    try {
      this.sb = this.ms.addSourceBuffer(this.recorder.mimeType)
    } catch (e) {
      this.onError(`MSE no soporta ${this.recorder.mimeType}: ${e}`)
      return
    }
    this.sb.mode = 'segments'
    this.sb.addEventListener('updateend', this.pump)
    this.sb.addEventListener('error', () => this.onError('SourceBuffer error de decode'))
    this.detach = this.recorder.attach(this.enqueue)
  }

  private enqueue = (chunk: Blob): void => {
    if (this.disposed) return
    this.queue.push(chunk)
    this.pump()
  }

  // Un solo pump serializa todo: el orden de bytes del stream WebM es crítico.
  private pump = (): void => {
    if (this.disposed || !this.sb || this.sb.updating || this.busy) return

    // Evicción antes de anexar — remove() también dispara updateend → pump
    const b = this.sb.buffered
    if (b.length > 0) {
      const span = b.end(b.length - 1) - b.start(0)
      if (span > MAX_BUFFERED_SECS) {
        this.sb.remove(0, b.end(b.length - 1) - MAX_BUFFERED_SECS)
        return
      }
    }

    const blob = this.queue.shift()
    if (!blob) return
    this.busy = true
    blob.arrayBuffer().then(buf => {
      this.busy = false
      if (this.disposed || !this.sb) return
      try {
        this.sb.appendBuffer(buf)
      } catch (e) {
        if ((e as DOMException).name === 'QuotaExceededError') {
          this.queue.unshift(new Blob([buf], { type: blob.type }))
          const bb = this.sb.buffered
          if (bb.length > 0) this.sb.remove(0, bb.start(0) + QUOTA_TRIM_SECS)
        } else {
          this.onError(`MSE append: ${e}`)
        }
      }
    }).catch(() => { this.busy = false })
  }

  dispose(): void {
    this.disposed = true
    this.detach?.()
    this.queue = []
    if (this.sb) this.sb.removeEventListener('updateend', this.pump)
    if (this.ms.readyState === 'open') { try { this.ms.endOfStream() } catch { /**/ } }
    URL.revokeObjectURL(this.objectUrl)
  }
}
