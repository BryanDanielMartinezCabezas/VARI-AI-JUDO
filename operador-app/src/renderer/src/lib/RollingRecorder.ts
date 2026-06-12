/**
 * RollingRecorder — graba un MediaStream en chunks WebM rolling.
 *
 * getSnapshot() → Blob WebM crudo (sin tabla de seek)
 *   El main process lo remuxea con ffmpeg -c copy → WebM con Cues (seekable).
 *
 * getSegment() → Blob para inferencia (backend lo procesa con ffmpeg).
 */
const MAX_CHUNKS   = 1200  // 20 min de buffer en RAM
const TIMESLICE_MS = 1000  // 1 chunk ≈ 1 segundo
const VIDEO_KBPS   = 600   // 600 Kbps ≈ 4.5 MB/min

export type ChunkCallback = (chunk: Blob) => void

export class RollingRecorder {
  private recorder:    MediaRecorder
  private chunks:      Blob[] = []
  private subs:        Set<ChunkCallback> = new Set()
  readonly mimeType:   string
  private chunkOffset  = 0
  private startTime    = 0      // Date.now() cuando arrancó la grabación
  private flushResolve: (() => void) | null = null

  constructor(stream: MediaStream) {
    // VP8 primero: misma estructura de chunks que VP9 pero 30-50% menos CPU.
    // H.264 MP4 en MediaRecorder no garantiza el átomo moov en el primer chunk.
    this.mimeType = ['video/webm;codecs=vp8', 'video/webm;codecs=vp9', 'video/webm']
      .find(t => MediaRecorder.isTypeSupported(t)) ?? 'video/webm'

    this.recorder = new MediaRecorder(stream, {
      mimeType: this.mimeType,
      videoBitsPerSecond: VIDEO_KBPS * 1000,
    })

    this.recorder.ondataavailable = (e: BlobEvent) => {
      if (e.data.size === 0) return
      this.chunks.push(e.data)
      if (this.chunks.length > MAX_CHUNKS + 1) {
        const removed = this.chunks.length - (MAX_CHUNKS + 1)
        this.chunkOffset += removed
        this.chunks = [this.chunks[0], ...this.chunks.slice(-(MAX_CHUNKS))]
      }
      this.subs.forEach(cb => cb(e.data))
      if (this.flushResolve) {
        const r = this.flushResolve; this.flushResolve = null; r()
      }
    }

    this.recorder.start(TIMESLICE_MS)
    this.startTime = Date.now()
  }

  subscribe(cb: ChunkCallback)   { this.subs.add(cb) }
  unsubscribe(cb: ChunkCallback) { this.subs.delete(cb) }

  /**
   * Re-emite sincrónicamente todos los chunks ya grabados y suscribe para
   * los siguientes (sin ventana de pérdida — JS es single-thread).
   * Devuelve la función de desuscripción. Usado por MseStreamer.
   */
  attach(cb: ChunkCallback): () => void {
    this.chunks.forEach(cb)
    this.subs.add(cb)
    return () => this.subs.delete(cb)
  }
  get chunkCount(): number { return this.chunks.length }
  /** Segundos grabados — basado en tiempo real, no en conteo de chunks.
   *  Con H.264 MP4, chunks.length no crece cada segundo por el flush de requestData. */
  get durationSecs(): number {
    return this.startTime > 0
      ? Math.floor((Date.now() - this.startTime) / 1000)
      : Math.max(0, this.chunks.length - 1)
  }

  /** Buffer completo como WebM crudo. El main process lo hace seekable con ffmpeg. */
  async getSnapshot(): Promise<Blob> {
    await this._flush()
    return new Blob(this.chunks, { type: this.mimeType })
  }

  /**
   * Últimos N chunks del buffer (índice de chunks, no de segundos).
   * Evita el bug de getSegment donde el ratio chunks/segundo varía y
   * el índice calculado por tiempo supera chunks.length.
   */
  async getRecentSegment(maxChunks: number): Promise<Blob> {
    await this._flush()
    if (this.chunks.length <= 1) return new Blob(this.chunks, { type: this.mimeType })
    const startIdx = Math.max(1, this.chunks.length - maxChunks)
    return new Blob([this.chunks[0], ...this.chunks.slice(startIdx)], { type: this.mimeType })
  }

  /** Segmento I→O por índice de chunk — solo para inferencia interna. */
  async getSegment(startSec: number, endSec: number): Promise<Blob> {
    await this._flush()
    const start = Math.max(1, Math.floor(startSec) - this.chunkOffset)
    const end   = Math.min(this.chunks.length, Math.ceil(endSec) - this.chunkOffset + 1)
    if (start >= end) return new Blob([this.chunks[0]], { type: this.mimeType })
    return new Blob([this.chunks[0], ...this.chunks.slice(start, end)], { type: this.mimeType })
  }

  stop(): void {
    if (this.recorder.state !== 'inactive') this.recorder.stop()
    this.subs.clear()
  }

  private _flush(): Promise<void> {
    return new Promise(resolve => {
      if (this.recorder.state !== 'recording') { resolve(); return }
      let done = false
      const finish = () => { if (!done) { done = true; resolve() } }
      this.flushResolve = finish
      this.recorder.requestData()
      setTimeout(finish, 500)
    })
  }
}
