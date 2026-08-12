import { synthesizeSpeech, synthesizeSpeechStream } from '../api/client'
import type { TtsProvider } from '../constants'
import { resolveBrowserVoice } from '../utils/browserVoices'
import { sanitizeTextForTts } from '../utils/ttsText'

let activeQueue: TtsSentenceQueue | null = null
let pageLifecycleBound = false
let standaloneAudio: HTMLAudioElement | null = null
let speaking = false
let audioUnlocked = false
const activityListeners = new Set<(active: boolean) => void>()

/** Tiny silent WAV — used to unlock iOS/Safari audio during a user gesture. */
const SILENT_WAV =
  'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA'

function notifyTtsActivity(): void {
  const active = computeTtsSpeaking()
  if (speaking === active) return
  speaking = active
  for (const listener of activityListeners) {
    listener(speaking)
  }
}

function computeTtsSpeaking(): boolean {
  if (standaloneAudio) return true
  if (!activeQueue) return false
  return activeQueue.isActive()
}

export function isTtsSpeaking(): boolean {
  return computeTtsSpeaking()
}

export function isTtsAudioUnlocked(): boolean {
  return audioUnlocked
}

export function isLikelyIosBrowser(): boolean {
  if (typeof navigator === 'undefined') return false
  const ua = navigator.userAgent || ''
  if (/iPad|iPhone|iPod/i.test(ua)) return true
  // iPadOS desktop UA
  return navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1
}

/**
 * Must run inside a user gesture (tap/send). Unlocks HTMLAudio and warms
 * speechSynthesis so later async reply playback is allowed on iPhone Safari.
 */
export function unlockTtsAudio(): void {
  if (typeof window === 'undefined') return

  try {
    const audio = new Audio(SILENT_WAV)
    audio.volume = 0.01
    const playResult = audio.play()
    if (playResult && typeof playResult.then === 'function') {
      void playResult
        .then(() => {
          audio.pause()
          audioUnlocked = true
        })
        .catch(() => {
          // Still mark attempted; a later Test Voice tap may succeed.
        })
    } else {
      audioUnlocked = true
    }
  } catch {
    // ignore
  }

  if (window.speechSynthesis) {
    try {
      window.speechSynthesis.cancel()
      const warm = new SpeechSynthesisUtterance(' ')
      warm.volume = 0
      warm.rate = 2
      warm.pitch = 1
      window.speechSynthesis.speak(warm)
      window.speechSynthesis.cancel()
    } catch {
      // ignore
    }
  }
}

export function subscribeTtsActivity(listener: (active: boolean) => void): () => void {
  activityListeners.add(listener)
  listener(computeTtsSpeaking())
  return () => {
    activityListeners.delete(listener)
  }
}

export type TtsQueueOptions = {
  provider: TtsProvider
  elevenLabsVoiceId?: string
  browserVoiceURI?: string
  rate?: number
  pitch?: number
  volume?: number
  onError?: (error: Error) => void
}

export class TtsSentenceQueue {
  private readonly queue: string[] = []
  private running = false
  private cancelled = false
  private abortController: AbortController | null = null
  private audioRef: HTMLAudioElement | null = null
  private objectUrlRef: string | null = null
  private utteranceRef: SpeechSynthesisUtterance | null = null
  private readonly provider: TtsProvider
  private readonly elevenLabsVoiceId?: string
  private readonly browserVoiceURI: string
  private readonly rate: number
  private readonly pitch: number
  private readonly volume: number
  private readonly onError?: (error: Error) => void

  constructor(options: TtsQueueOptions) {
    this.provider = options.provider
    this.elevenLabsVoiceId = options.elevenLabsVoiceId
    this.browserVoiceURI = options.browserVoiceURI?.trim() || ''
    this.rate = options.rate ?? 1
    this.pitch = options.pitch ?? 1
    this.volume = options.volume ?? 1
    this.onError = options.onError
  }

  isActive(): boolean {
    return (
      this.running ||
      this.queue.length > 0 ||
      this.audioRef !== null ||
      this.utteranceRef !== null ||
      this.abortController !== null
    )
  }

  enqueue(sentence: string): void {
    const trimmed = sanitizeTextForTts(sentence)
    if (!trimmed || this.cancelled) return
    this.queue.push(trimmed)
    notifyTtsActivity()
    void this.runWorker()
  }

  flush(tail: string): void {
    const trimmed = sanitizeTextForTts(tail)
    if (trimmed) {
      this.enqueue(trimmed)
    }
  }

  cancel(): void {
    this.cancelled = true
    this.queue.length = 0
    this.abortController?.abort()
    this.abortController = null
    this.cleanupAudio()
    this.cancelBrowserSpeech()
    notifyTtsActivity()
  }

  private cancelBrowserSpeech(): void {
    this.utteranceRef = null
    if (typeof window !== 'undefined' && window.speechSynthesis) {
      window.speechSynthesis.cancel()
    }
  }

  private cleanupAudio(): void {
    if (this.audioRef) {
      this.audioRef.pause()
      this.audioRef = null
    }
    if (this.objectUrlRef) {
      URL.revokeObjectURL(this.objectUrlRef)
      this.objectUrlRef = null
    }
  }

  private async runWorker(): Promise<void> {
    if (this.running) return
    this.running = true
    notifyTtsActivity()

    while (this.queue.length > 0 && !this.cancelled) {
      const sentence = this.queue.shift()
      if (!sentence) continue

      try {
        if (this.provider === 'browser') {
          await this.speakBrowser(sentence)
        } else {
          this.abortController = new AbortController()
          notifyTtsActivity()
          const blob = await synthesizeSpeechStream(
            sentence,
            this.elevenLabsVoiceId,
            this.abortController.signal,
          )
          if (this.cancelled) break
          await this.playBlob(blob)
        }
      } catch (error) {
        if (this.cancelled || (error as Error).name === 'AbortError') {
          break
        }
        this.onError?.(error as Error)
      } finally {
        this.abortController = null
        notifyTtsActivity()
      }
    }

    this.running = false
    notifyTtsActivity()
  }

  private speakBrowser(sentence: string): Promise<void> {
    return new Promise((resolve, reject) => {
      if (this.cancelled) {
        resolve()
        return
      }
      if (typeof window === 'undefined' || !window.speechSynthesis) {
        reject(new Error('Browser speech synthesis is not available.'))
        return
      }

      // iOS Safari can leave speechSynthesis stuck in a paused state.
      try {
        window.speechSynthesis.resume()
      } catch {
        // ignore
      }

      const utterance = new SpeechSynthesisUtterance(sentence)
      const voice = resolveBrowserVoice(this.browserVoiceURI)
      if (voice) {
        utterance.voice = voice
        utterance.lang = voice.lang
      }
      utterance.rate = this.rate
      utterance.pitch = this.pitch
      utterance.volume = this.volume
      this.utteranceRef = utterance
      notifyTtsActivity()

      // iOS workaround: speechSynthesis sometimes pauses itself mid-utterance.
      const keepAlive = window.setInterval(() => {
        if (this.cancelled || this.utteranceRef !== utterance) {
          window.clearInterval(keepAlive)
          return
        }
        if (!window.speechSynthesis.speaking) {
          window.clearInterval(keepAlive)
          return
        }
        try {
          window.speechSynthesis.pause()
          window.speechSynthesis.resume()
        } catch {
          // ignore
        }
      }, 8000)

      const finish = (cb: () => void) => {
        window.clearInterval(keepAlive)
        cb()
      }

      utterance.onend = () => {
        if (this.utteranceRef === utterance) {
          this.utteranceRef = null
        }
        notifyTtsActivity()
        finish(() => resolve())
      }
      utterance.onerror = (event) => {
        if (this.utteranceRef === utterance) {
          this.utteranceRef = null
        }
        notifyTtsActivity()
        if (
          this.cancelled ||
          event.error === 'canceled' ||
          event.error === 'interrupted'
        ) {
          finish(() => resolve())
          return
        }
        finish(() =>
          reject(new Error(`Speech synthesis failed: ${event.error || 'unknown error'}`)),
        )
      }

      window.speechSynthesis.speak(utterance)
      try {
        window.speechSynthesis.resume()
      } catch {
        // ignore
      }
    })
  }

  private playBlob(blob: Blob): Promise<void> {
    return new Promise((resolve, reject) => {
      if (this.cancelled) {
        resolve()
        return
      }

      this.cleanupAudio()
      const url = URL.createObjectURL(blob)
      this.objectUrlRef = url
      const audio = new Audio(url)
      this.audioRef = audio
      notifyTtsActivity()
      audio.onended = () => {
        this.cleanupAudio()
        notifyTtsActivity()
        resolve()
      }
      audio.onerror = () => {
        this.cleanupAudio()
        notifyTtsActivity()
        reject(new Error('Audio playback failed.'))
      }
      void audio.play().then(() => {
        audioUnlocked = true
      }).catch((error) => {
        this.cleanupAudio()
        notifyTtsActivity()
        const name = (error as Error)?.name || ''
        if (name === 'NotAllowedError') {
          reject(
            new Error(
              'iPhone blocked sound. Tap “Enable iPhone sound” under the chat box, unmute the side switch, then send again.',
            ),
          )
          return
        }
        reject(error)
      })
    })
  }
}

function bindPageLifecycleStop(): void {
  if (pageLifecycleBound || typeof window === 'undefined') return
  pageLifecycleBound = true
  const stop = () => stopTtsPlayback()
  window.addEventListener('pagehide', stop)
  window.addEventListener('beforeunload', stop)
}

export function startTtsQueue(options: TtsQueueOptions): TtsSentenceQueue {
  bindPageLifecycleStop()
  stopTtsPlayback()
  activeQueue = new TtsSentenceQueue(options)
  notifyTtsActivity()
  return activeQueue
}

export function getTtsQueue(): TtsSentenceQueue | null {
  return activeQueue
}

export function stopTtsPlayback(): void {
  activeQueue?.cancel()
  activeQueue = null
  if (standaloneAudio) {
    standaloneAudio.pause()
    standaloneAudio = null
  }
  if (typeof window !== 'undefined' && window.speechSynthesis) {
    window.speechSynthesis.cancel()
  }
  notifyTtsActivity()
}

export async function playTtsText(text: string, voiceId?: string): Promise<void> {
  const trimmed = sanitizeTextForTts(text)
  if (!trimmed) return

  stopTtsPlayback()
  const blob = await synthesizeSpeech(trimmed, voiceId)
  const url = URL.createObjectURL(blob)
  const audio = new Audio(url)
  standaloneAudio = audio
  notifyTtsActivity()
  audio.onended = () => {
    URL.revokeObjectURL(url)
    if (standaloneAudio === audio) {
      standaloneAudio = null
    }
    notifyTtsActivity()
  }
  audio.onerror = () => {
    URL.revokeObjectURL(url)
    if (standaloneAudio === audio) {
      standaloneAudio = null
    }
    notifyTtsActivity()
  }
  await audio.play()
  audioUnlocked = true
}

/** Immediate browser speak inside a user gesture (for Test voice / iPhone unlock). */
export function speakBrowserTestPhrase(
  text = 'Ada voice is ready.',
  options?: { voiceURI?: string; rate?: number; pitch?: number; volume?: number },
): void {
  if (typeof window === 'undefined' || !window.speechSynthesis) {
    throw new Error('Browser speech synthesis is not available.')
  }
  unlockTtsAudio()
  window.speechSynthesis.cancel()
  const utterance = new SpeechSynthesisUtterance(text)
  const voice = resolveBrowserVoice(options?.voiceURI || '')
  if (voice) {
    utterance.voice = voice
    utterance.lang = voice.lang
  }
  utterance.rate = options?.rate ?? 1
  utterance.pitch = options?.pitch ?? 1
  utterance.volume = options?.volume ?? 1
  window.speechSynthesis.speak(utterance)
  try {
    window.speechSynthesis.resume()
  } catch {
    // ignore
  }
}
