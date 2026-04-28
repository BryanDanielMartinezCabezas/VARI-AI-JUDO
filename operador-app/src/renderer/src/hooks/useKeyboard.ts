/**
 * useKeyboard — atajos de teclado del Operador
 * Adaptado de LosslessCut/src/renderer/src/hooks/useKeyboard.ts
 * Solo los atajos definidos en el EAS v1.1:
 *   I       → marcar entrada
 *   O       → marcar salida
 *   Space   → play/pause
 *   ,       → retroceder 5 s
 *   .       → avanzar 5 s
 *   1–6     → seleccionar cámara (futuro Modo Vivo)
 *   Q       → salir de cámara activa
 */
import { useEffect } from 'react'

interface KeyboardHandlers {
  onMarkIn:     () => void
  onMarkOut:    () => void
  onTogglePlay: () => void
  onSeekBack:   () => void
  onSeekFwd:    () => void
  onSelectCam:  (n: number) => void
  onExitCam:    () => void
  onPresente:   () => void   // P → sincronizar al punto en vivo
  onRecortar:   () => void   // R → recortar clip I→O
}

export default function useKeyboard(handlers: KeyboardHandlers) {
  useEffect(() => {
    const handle = (e: KeyboardEvent) => {
      // No disparar atajos si el foco está en un input/textarea
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement
      ) return

      switch (e.code) {
        case 'KeyI':
          e.preventDefault()
          handlers.onMarkIn()
          break
        case 'KeyO':
          e.preventDefault()
          handlers.onMarkOut()
          break
        case 'Space':
          e.preventDefault()
          handlers.onTogglePlay()
          break
        case 'Comma':
          e.preventDefault()
          handlers.onSeekBack()
          break
        case 'Period':
          e.preventDefault()
          handlers.onSeekFwd()
          break
        case 'Digit1': case 'Digit2': case 'Digit3':
        case 'Digit4': case 'Digit5': case 'Digit6':
          e.preventDefault()
          handlers.onSelectCam(parseInt(e.code.replace('Digit', ''), 10))
          break
        case 'KeyQ':
          e.preventDefault()
          handlers.onExitCam()
          break
        case 'KeyP':
          e.preventDefault()
          handlers.onPresente()
          break
        case 'KeyR':
          e.preventDefault()
          handlers.onRecortar()
          break
      }
    }

    document.addEventListener('keydown', handle)
    return () => document.removeEventListener('keydown', handle)
  }, [handlers])
}
