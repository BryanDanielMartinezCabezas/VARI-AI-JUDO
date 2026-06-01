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

// Secuencia de beeps ascendentes en bucle durante el análisis
function _playProcessingSequence() {
  const ctx    = getCtx()
  const now    = ctx.currentTime
  const freqs  = [440, 494, 523, 587, 659, 698, 784, 880]
  const step   = 0.07
  freqs.forEach((f, i) => beep(ctx, f, now + i * step, step * 0.8, 0.10, 'square'))
  _processingTimer = setTimeout(_playProcessingSequence, freqs.length * step * 1000 + 200)
}

export function playProcessing() {
  stopProcessing()
  _playProcessingSequence()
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
