/**
 * useVideo — manejo del player HTML5
 * Adaptado de LosslessCut/src/renderer/src/hooks/useVideo.ts
 * Solo lo que necesita VAR-IA-JUDO: seek, play/pause, currentTime.
 */
import { useCallback, useRef, useState } from 'react'

export default function useVideo() {
  const videoRef = useRef<HTMLVideoElement>(null)
  const [playing, setPlaying] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(0)

  // Smooth seek: evita glitches si el usuario busca mientras está seeking
  // (patrón directo de LosslessCut useVideo.ts)
  const seekingRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const seekToRef  = useRef<number | undefined>(undefined)

  const smoothSeek = useCallback((t: number) => {
    const video = videoRef.current
    if (!video) return
    if (seekingRef.current) {
      seekToRef.current = t
    } else {
      video.currentTime = t
      seekingRef.current = setTimeout(() => {
        seekingRef.current = undefined
      }, 500)
    }
  }, [])

  const onSeeked = useCallback(() => {
    if (seekToRef.current != null) {
      videoRef.current!.currentTime = seekToRef.current
      seekToRef.current = undefined
    } else {
      clearTimeout(seekingRef.current)
      seekingRef.current = undefined
    }
  }, [])

  const seekAbs = useCallback((t: number) => {
    const video = videoRef.current
    if (!video || isNaN(t)) return
    const clamped = Math.max(0, Math.min(t, video.duration || 0))
    smoothSeek(clamped)
    setCurrentTime(clamped)
  }, [smoothSeek])

  const seekRel = useCallback((deltaSec: number) => {
    const video = videoRef.current
    if (!video) return
    seekAbs(video.currentTime + deltaSec)
  }, [seekAbs])

  const togglePlay = useCallback(() => {
    const video = videoRef.current
    if (!video) return
    if (video.paused) { video.play(); setPlaying(true) }
    else              { video.pause(); setPlaying(false) }
  }, [])

  const onTimeUpdate = useCallback(() => {
    if (videoRef.current) setCurrentTime(videoRef.current.currentTime)
  }, [])

  const onLoadedMetadata = useCallback(() => {
    if (videoRef.current) setDuration(videoRef.current.duration)
  }, [])

  const onEnded = useCallback(() => setPlaying(false), [])
  const onPlay  = useCallback(() => setPlaying(true), [])
  const onPause = useCallback(() => setPlaying(false), [])

  return {
    videoRef,
    playing,
    currentTime,
    duration,
    seekAbs,
    seekRel,
    togglePlay,
    // Props para pasar directamente al <video>
    videoProps: {
      onTimeUpdate,
      onLoadedMetadata,
      onSeeked,
      onEnded,
      onPlay,
      onPause,
    },
  }
}
