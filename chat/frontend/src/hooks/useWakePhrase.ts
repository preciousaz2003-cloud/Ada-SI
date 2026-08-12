import { useEffect, useRef, useState } from 'react'

import {
  DEFAULT_WAKE_PHRASE,
  WAKE_COMMAND_TIMEOUT_MS,
  WAKE_NETWORK_ERROR_LIMIT,
  WAKE_RESTART_MAX_MS,
  WAKE_RESTART_MIN_MS,
} from '../constants'
import { isTtsSpeaking, subscribeTtsActivity } from '../lib/ttsPlayback'
import { useAppStore } from '../state/store'
import { matchWakeUtterance, normalizeWakePhrase } from '../utils/wakePhrase'

interface SpeechRecognitionEvent extends Event {
  resultIndex: number
  results: SpeechRecognitionResultList
}

interface SpeechRecognitionErrorEvent extends Event {
  error: string
  message?: string
}

interface SpeechRecognitionInstance extends EventTarget {
  continuous: boolean
  interimResults: boolean
  lang: string
  start: () => void
  stop: () => void
  abort: () => void
  onresult: ((event: SpeechRecognitionEvent) => void) | null
  onerror: ((event: SpeechRecognitionErrorEvent) => void) | null
  onend: (() => void) | null
}

type SpeechRecognitionConstructor = new () => SpeechRecognitionInstance

declare global {
  interface Window {
    SpeechRecognition?: SpeechRecognitionConstructor
    webkitSpeechRecognition?: SpeechRecognitionConstructor
  }
}

const LEADING_STRIP = /^[\s.,!?;:'"([{…—–-]+/u

function getSpeechRecognitionCtor(): SpeechRecognitionConstructor | null {
  if (typeof window === 'undefined') return null
  return window.SpeechRecognition ?? window.webkitSpeechRecognition ?? null
}

export type WakePhase = 'off' | 'listening' | 'awaiting_command' | 'paused'

type UseWakePhraseOptions = {
  /** True while push-to-talk owns the microphone. */
  pushToTalkActive: boolean
  onCommand: (command: string) => void
}

export function useWakePhrase({ pushToTalkActive, onCommand }: UseWakePhraseOptions) {
  const wakePhraseEnabled = useAppStore((s) => s.wakePhraseEnabled)
  const wakePhrase = useAppStore((s) => s.wakePhrase)
  const isSending = useAppStore((s) => s.isSending)
  const setWakePhraseEnabled = useAppStore((s) => s.setWakePhraseEnabled)
  const setStatus = useAppStore((s) => s.setStatus)

  const Ctor = getSpeechRecognitionCtor()
  const isSupported = Ctor !== null

  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null)
  const wantListeningRef = useRef(false)
  const isStartingRef = useRef(false)
  const isRecognizingRef = useRef(false)
  const awaitingCommandRef = useRef(false)
  const commandTimerRef = useRef<number | null>(null)
  const restartTimerRef = useRef<number | null>(null)
  const restartDelayRef = useRef(WAKE_RESTART_MIN_MS)
  const networkErrorsRef = useRef(0)
  const fatalStopRef = useRef(false)
  const pushToTalkActiveRef = useRef(pushToTalkActive)
  const isSendingRef = useRef(isSending)
  const ttsSpeakingRef = useRef(isTtsSpeaking())
  const onCommandRef = useRef(onCommand)
  const wakePhraseRef = useRef(wakePhrase)
  const enabledRef = useRef(wakePhraseEnabled)
  const ctorRef = useRef(Ctor)
  const syncRef = useRef<() => void>(() => undefined)

  const [phase, setPhase] = useState<WakePhase>('off')
  const [ttsSpeaking, setTtsSpeaking] = useState(isTtsSpeaking())
  const [tabVisible, setTabVisible] = useState(
    typeof document === 'undefined' ? true : document.visibilityState === 'visible',
  )

  useEffect(() => {
    pushToTalkActiveRef.current = pushToTalkActive
    isSendingRef.current = isSending
    onCommandRef.current = onCommand
    wakePhraseRef.current = wakePhrase
    enabledRef.current = wakePhraseEnabled
    ctorRef.current = Ctor
  }, [pushToTalkActive, isSending, onCommand, wakePhrase, wakePhraseEnabled, Ctor])

  const clearCommandTimer = () => {
    if (commandTimerRef.current != null) {
      window.clearTimeout(commandTimerRef.current)
      commandTimerRef.current = null
    }
  }

  const clearRestartTimer = () => {
    if (restartTimerRef.current != null) {
      window.clearTimeout(restartTimerRef.current)
      restartTimerRef.current = null
    }
  }

  const exitCommandMode = () => {
    awaitingCommandRef.current = false
    clearCommandTimer()
  }

  const updatePhase = () => {
    if (!enabledRef.current || !ctorRef.current || fatalStopRef.current) {
      setPhase('off')
      return
    }
    if (
      pushToTalkActiveRef.current ||
      isSendingRef.current ||
      ttsSpeakingRef.current ||
      (typeof document !== 'undefined' && document.visibilityState !== 'visible')
    ) {
      setPhase('paused')
      return
    }
    if (awaitingCommandRef.current) {
      setPhase('awaiting_command')
      return
    }
    setPhase(wantListeningRef.current || isRecognizingRef.current ? 'listening' : 'paused')
  }

  const canListenNow = (): boolean => {
    if (!enabledRef.current) return false
    if (fatalStopRef.current) return false
    if (!ctorRef.current) return false
    if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return false
    if (pushToTalkActiveRef.current) return false
    if (isSendingRef.current) return false
    if (ttsSpeakingRef.current) return false
    return true
  }

  const hardStopRecognition = () => {
    clearRestartTimer()
    wantListeningRef.current = false
    isStartingRef.current = false
    const recognition = recognitionRef.current
    if (!recognition) {
      isRecognizingRef.current = false
      return
    }
    try {
      recognition.abort()
    } catch {
      // ignore
    }
    isRecognizingRef.current = false
  }

  const scheduleRestart = () => {
    clearRestartTimer()
    if (!wantListeningRef.current || !canListenNow() || fatalStopRef.current) {
      updatePhase()
      return
    }
    const delay = restartDelayRef.current
    restartDelayRef.current = Math.min(delay * 2, WAKE_RESTART_MAX_MS)
    restartTimerRef.current = window.setTimeout(() => {
      restartTimerRef.current = null
      startRecognition()
    }, delay)
    updatePhase()
  }

  const ensureRecognition = (): SpeechRecognitionInstance | null => {
    const ctor = ctorRef.current
    if (!ctor) return null
    if (recognitionRef.current) return recognitionRef.current

    const recognition = new ctor()
    recognition.continuous = true
    recognition.interimResults = true
    recognition.lang = navigator.language || 'en-US'

    recognition.onresult = (event: SpeechRecognitionEvent) => {
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i]
        if (!result.isFinal) continue
        const transcript = (result[0]?.transcript ?? '').trim()
        if (!transcript) continue

        if (awaitingCommandRef.current) {
          exitCommandMode()
          const command = transcript.replace(LEADING_STRIP, '').trim()
          if (!command) {
            updatePhase()
            continue
          }
          wantListeningRef.current = false
          hardStopRecognition()
          updatePhase()
          onCommandRef.current(command)
          return
        }

        const match = matchWakeUtterance(transcript, wakePhraseRef.current || DEFAULT_WAKE_PHRASE)
        if (match.kind === 'none') {
          continue
        }

        if (match.kind === 'wake_only') {
          awaitingCommandRef.current = true
          clearCommandTimer()
          commandTimerRef.current = window.setTimeout(() => {
            commandTimerRef.current = null
            awaitingCommandRef.current = false
            updatePhase()
          }, WAKE_COMMAND_TIMEOUT_MS)
          updatePhase()
          continue
        }

        exitCommandMode()
        wantListeningRef.current = false
        hardStopRecognition()
        updatePhase()
        onCommandRef.current(match.command)
        return
      }
    }

    recognition.onerror = (event: SpeechRecognitionErrorEvent) => {
      isStartingRef.current = false
      if (event.error === 'aborted') return

      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        fatalStopRef.current = true
        wantListeningRef.current = false
        isRecognizingRef.current = false
        clearRestartTimer()
        exitCommandMode()
        setStatus(
          event.error === 'not-allowed'
            ? 'Microphone access denied for wake phrase.'
            : 'Speech recognition is not allowed in this browser.',
          true,
        )
        setWakePhraseEnabled(false)
        updatePhase()
        return
      }

      if (event.error === 'network') {
        networkErrorsRef.current += 1
        if (networkErrorsRef.current >= WAKE_NETWORK_ERROR_LIMIT) {
          fatalStopRef.current = true
          wantListeningRef.current = false
          isRecognizingRef.current = false
          clearRestartTimer()
          exitCommandMode()
          setStatus('Wake phrase stopped after repeated network errors.', true)
          setWakePhraseEnabled(false)
          updatePhase()
          return
        }
      } else if (event.error !== 'no-speech') {
        networkErrorsRef.current = 0
      }

      isRecognizingRef.current = false
    }

    recognition.onend = () => {
      isStartingRef.current = false
      isRecognizingRef.current = false
      if (!wantListeningRef.current || !canListenNow() || fatalStopRef.current) {
        updatePhase()
        return
      }
      scheduleRestart()
    }

    recognitionRef.current = recognition
    return recognition
  }

  const startRecognition = () => {
    if (!wantListeningRef.current || !canListenNow() || fatalStopRef.current) {
      updatePhase()
      return
    }
    if (isRecognizingRef.current || isStartingRef.current) return

    const recognition = ensureRecognition()
    if (!recognition) return

    isStartingRef.current = true
    try {
      recognition.start()
      isRecognizingRef.current = true
      isStartingRef.current = false
      restartDelayRef.current = WAKE_RESTART_MIN_MS
      networkErrorsRef.current = 0
      updatePhase()
    } catch {
      isStartingRef.current = false
      isRecognizingRef.current = false
      if (wantListeningRef.current && canListenNow() && !fatalStopRef.current) {
        scheduleRestart()
      } else {
        updatePhase()
      }
    }
  }

  const syncListeningDesire = () => {
    if (!enabledRef.current || !ctorRef.current || fatalStopRef.current) {
      wantListeningRef.current = false
      exitCommandMode()
      hardStopRecognition()
      updatePhase()
      return
    }

    if (!canListenNow()) {
      wantListeningRef.current = false
      if (
        pushToTalkActiveRef.current ||
        isSendingRef.current ||
        ttsSpeakingRef.current ||
        (typeof document !== 'undefined' && document.visibilityState !== 'visible')
      ) {
        exitCommandMode()
      }
      hardStopRecognition()
      updatePhase()
      return
    }

    wantListeningRef.current = true
    clearRestartTimer()
    startRecognition()
  }

  useEffect(() => {
    syncRef.current = syncListeningDesire
  })

  const abortForPushToTalk = () => {
    wantListeningRef.current = false
    exitCommandMode()
    hardStopRecognition()
    updatePhase()
  }

  const stopListening = () => {
    fatalStopRef.current = false
    wantListeningRef.current = false
    exitCommandMode()
    hardStopRecognition()
    setWakePhraseEnabled(false)
    updatePhase()
  }

  useEffect(() => {
    return subscribeTtsActivity((active) => {
      ttsSpeakingRef.current = active
      setTtsSpeaking(active)
    })
  }, [])

  useEffect(() => {
    const onVisibility = () => {
      const visible = document.visibilityState === 'visible'
      setTabVisible(visible)
      if (!visible) {
        wantListeningRef.current = false
        exitCommandMode()
        hardStopRecognition()
        updatePhase()
      }
    }
    const onPageHide = () => {
      wantListeningRef.current = false
      exitCommandMode()
      hardStopRecognition()
      updatePhase()
    }
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pagehide', onPageHide)
    window.addEventListener('beforeunload', onPageHide)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pagehide', onPageHide)
      window.removeEventListener('beforeunload', onPageHide)
      wantListeningRef.current = false
      exitCommandMode()
      hardStopRecognition()
      recognitionRef.current = null
    }
    // Stable mount/unmount lifecycle for page visibility and mic release.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (!wakePhraseEnabled) {
      fatalStopRef.current = false
      networkErrorsRef.current = 0
    }
    syncRef.current()
  }, [wakePhraseEnabled, wakePhrase, pushToTalkActive, isSending, ttsSpeaking, tabVisible, isSupported])

  const phraseLabel = normalizeWakePhrase(wakePhrase) || DEFAULT_WAKE_PHRASE

  return {
    isSupported,
    phase,
    phraseLabel,
    abortForPushToTalk,
    stopListening,
  }
}
