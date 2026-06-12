/**
 * useSounds — síntesis de audio con Web Audio API (sin archivos externos).
 * - playProcessing() / stopProcessing(): beeps de computadora durante el análisis
 * - playVerdict(clase): sonido dramático al mostrar el resultado
 */

let _processingTimer: ReturnType<typeof setTimeout> | null = null
let _ctx: AudioContext | null = null

function getCtx(): AudioContext {
  if (!_ctx || _ctx.state === 'closed') {
    _ctx = new AudioContext()
  }
  return _ctx
}

function beep(ctx: AudioContext, freq: number, startTime: number,
              duration: number, volume = 0.18, type: OscillatorType = 'sine') {
  const osc  = ctx.createOscillator()
  const gain = ctx.createGain()
  osc.connect(gain)
  gain.connect(ctx.destination)
  osc.type = type
  osc.frequency.setValueAtTime(freq, startTime)
  gain.gain.setValueAtTime(0, startTime)
  gain.gain.linearRampToValueAtTime(volume, startTime + 0.01)
  gain.gain.setValueAtTime(volume, startTime + duration - 0.02)
  gain.gain.linearRampToValueAtTime(0, startTime + duration)
  osc.start(startTime)
  osc.stop(startTime + duration)
}

// Ping suave tipo sonar en bucle durante el análisis.
// Los tonos se agendan sobre el reloj de audio (_nextPing) — el setTimeout solo
// dispara la planificación, así el lag de CPU durante la inferencia no
// distorsiona ni encima los beeps.
const PING_LOOP_SECS = 1.6
let _nextPing = 0

function _scheduleProcessingPing() {
  const ctx = getCtx()
  if (_nextPing < ctx.currentTime) _nextPing = ctx.currentTime + 0.05
  beep(ctx, 660, _nextPing,        0.12, 0.06, 'sine')
  beep(ctx, 880, _nextPing + 0.18, 0.10, 0.04, 'sine')
  _nextPing += PING_LOOP_SECS
  const waitMs = Math.max(100, (_nextPing - ctx.currentTime - 0.4) * 1000)
  _processingTimer = setTimeout(_scheduleProcessingPing, waitMs)
}

export function playProcessing() {
  stopProcessing()
  _nextPing = 0
  _scheduleProcessingPing()
}

export function stopProcessing() {
  if (_processingTimer !== null) {
    clearTimeout(_processingTimer)
    _processingTimer = null
  }
  if (_ctx && _ctx.state !== 'closed') {
    _ctx.close()
    _ctx = null
  }
}

// Sonido por veredicto
export function playVerdict(clase: string) {
  stopProcessing()
  const ctx = getCtx()
  const now = ctx.currentTime

  if (clase === 'Ippon') {
    // Bass BOOM + tono de victoria ascendente
    beep(ctx, 80,  now,        0.6, 0.9, 'sawtooth')
    beep(ctx, 50,  now + 0.05, 0.8, 0.7, 'sine')
    beep(ctx, 523, now + 0.3,  0.15, 0.4, 'sine')
    beep(ctx, 659, now + 0.45, 0.15, 0.4, 'sine')
    beep(ctx, 784, now + 0.6,  0.25, 0.5, 'sine')
    beep(ctx, 1046,now + 0.85, 0.5,  0.45, 'sine')
    // Brillo final
    beep(ctx, 1568, now + 1.1, 0.3, 0.3, 'sine')

  } else if (clase === 'Waza_ari' || clase === 'Waza-ari') {
    // Doble ding de confirmación
    beep(ctx, 660, now,       0.2, 0.45, 'sine')
    beep(ctx, 880, now + 0.25, 0.3, 0.45, 'sine')
    beep(ctx, 990, now + 0.55, 0.35, 0.35, 'sine')

  } else {
    // Sin Puntuación: tono descendente neutro
    beep(ctx, 440, now,       0.15, 0.25, 'sine')
    beep(ctx, 330, now + 0.2, 0.2,  0.2,  'sine')
    beep(ctx, 220, now + 0.45, 0.3, 0.15, 'sine')
  }
}
