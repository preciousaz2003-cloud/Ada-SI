import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { MAX_TEXTAREA_ROWS } from '../../constants'
import { useChatStream } from '../../hooks/useChatStream'
import { useSpeechRecognition } from '../../hooks/useSpeechRecognition'
import { useTtsPlayback } from '../../hooks/useTtsPlayback'
import { useWakePhrase } from '../../hooks/useWakePhrase'
import { isTtsSpeaking, isLikelyIosBrowser, isTtsAudioUnlocked, subscribeTtsActivity } from '../../lib/ttsPlayback'
import { runHasActiveStep, useAppStore } from '../../state/store'

const DEFAULT_PLACEHOLDER = 'Send a message to ADA...'
const LISTENING_PLACEHOLDER = 'Listening...'

export function Composer() {
  const [input, setInput] = useState('')
  const [pttHeld, setPttHeld] = useState(false)
  const [ttsSpeaking, setTtsSpeaking] = useState(isTtsSpeaking)
  const [iphoneSoundReady, setIphoneSoundReady] = useState(isTtsAudioUnlocked)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const prefixRef = useRef('')
  const isSending = useAppStore((s) => s.isSending)
  const activeRunId = useAppStore((s) => s.activeRunId)
  const processRuns = useAppStore((s) => s.processRuns)
  const status = useAppStore((s) => s.status)
  const statusIsError = useAppStore((s) => s.statusIsError)
  const personaBootstrapActive = useAppStore((s) => s.personaBootstrapActive)
  const openSettings = useAppStore((s) => s.openSettings)
  const setStatus = useAppStore((s) => s.setStatus)
  const { sendMessage, stopGeneration } = useChatStream()
  const { stopPlayback, unlockAudio } = useTtsPlayback()
  const speech = useSpeechRecognition()
  const ttsEnabled = useAppStore((s) => s.ttsEnabled)

  useEffect(() => subscribeTtsActivity(setTtsSpeaking), [])

  const questBusy = useMemo(() => {
    if (activeRunId && runHasActiveStep(activeRunId)) return true
    return processRuns.some((run) => run.steps.some((step) => step.status === 'active'))
  }, [activeRunId, processRuns])

  // Show stop whenever Ada is generating, mid-quest, or speaking aloud.
  const showStopControl = isSending || questBusy || ttsSpeaking

  const handleStop = () => {
    stopPlayback()
    if (isSending || questBusy) {
      stopGeneration()
      return
    }
  }

  const enableIphoneSound = () => {
    unlockAudio()
    setIphoneSoundReady(true)
    setStatus('iPhone sound unlocked — send a message to hear Ada.')
  }

  const showIphoneSoundBanner =
    ttsEnabled && isLikelyIosBrowser() && !iphoneSoundReady

  const autoResize = () => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    const lineHeight = parseFloat(getComputedStyle(el).lineHeight) || 22
    const maxHeight = lineHeight * MAX_TEXTAREA_ROWS
    el.style.height = `${Math.min(el.scrollHeight, maxHeight)}px`
  }

  const resetTextarea = () => {
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto'
      textareaRef.current.rows = 1
    }
  }

  const submitContent = useCallback(
    async (content: string) => {
      if (useAppStore.getState().isSending) return
      const trimmed = content.trim()
      if (!trimmed) return
      // Unlock iOS audio during the tap/send gesture before any await.
      if (useAppStore.getState().ttsEnabled) {
        unlockAudio()
        setIphoneSoundReady(true)
      }
      setInput('')
      resetTextarea()
      await sendMessage(trimmed)
      textareaRef.current?.focus()
    },
    [sendMessage, unlockAudio],
  )

  const wake = useWakePhrase({
    pushToTalkActive: speech.isListening || pttHeld,
    onCommand: (command) => {
      void submitContent(command)
    },
  })

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (showStopControl) return
    await submitContent(input)
  }

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      if (!showStopControl && !speech.isListening) {
        void handleSubmit(e as unknown as FormEvent)
      }
    }
  }

  useEffect(() => {
    if (!speech.isListening) return
    const combined = prefixRef.current + speech.transcript
    setInput(combined)
    requestAnimationFrame(autoResize)
  }, [speech.isListening, speech.transcript])

  useEffect(() => {
    if (!speech.error) return
    setStatus(speech.error, true)
  }, [speech.error, setStatus])

  // Release the PTT gate if recognition fails to stay active after we claimed the mic.
  useEffect(() => {
    if (!pttHeld || speech.isListening || !speech.error) return
    // eslint-disable-next-line react-hooks/set-state-in-effect -- release PTT mic lock after recognition error
    setPttHeld(false)
  }, [pttHeld, speech.isListening, speech.error])

  const toggleMic = () => {
    if (showStopControl) return

    if (speech.isListening) {
      speech.stop({
        onEnd: (transcript) => {
          const content = (prefixRef.current + transcript).trim()
          prefixRef.current = ''
          setPttHeld(false)
          if (!content) {
            setInput('')
            resetTextarea()
            setStatus('No speech detected.', true)
            return
          }
          void submitContent(content)
        },
      })
      return
    }

    // Push-to-talk always takes priority: fully end wake before starting PTT.
    wake.abortForPushToTalk()
    setPttHeld(true)
    prefixRef.current = input
    speech.start()
  }

  const placeholder = speech.isListening ? LISTENING_PLACEHOLDER : DEFAULT_PLACEHOLDER
  const showWakeBanner = wake.phase === 'listening' || wake.phase === 'awaiting_command'

  return (
    <footer className="composer">
      {personaBootstrapActive ? (
        <p className="persona-bootstrap-banner">
          Bootstrap ritual active — follow the conversation to define Scout&apos;s identity.
        </p>
      ) : null}
      {showWakeBanner ? (
        <div className="wake-listening-banner" role="status" aria-live="polite">
          <span className="wake-listening-dot" aria-hidden="true" />
          <span className="wake-listening-text">
            {wake.phase === 'awaiting_command'
              ? 'Wake phrase heard — say your command…'
              : `Listening for “${wake.phraseLabel}”…`}
          </span>
          <button
            type="button"
            className="btn-secondary btn-sm wake-stop-btn"
            onClick={wake.stopListening}
          >
            Stop listening
          </button>
        </div>
      ) : null}
      {showIphoneSoundBanner ? (
        <div className="tts-speaking-banner" role="status">
          <span className="tts-speaking-text">
            iPhone: unmute the side switch, then tap Enable sound before chatting.
          </span>
          <button
            type="button"
            className="btn-secondary btn-sm tts-stop-btn"
            onClick={enableIphoneSound}
          >
            Enable iPhone sound
          </button>
        </div>
      ) : null}
      <form className="composer-form" onSubmit={handleSubmit}>
        <div className="composer-input-wrap">
          <textarea
            ref={textareaRef}
            rows={1}
            placeholder={placeholder}
            value={input}
            disabled={showStopControl || speech.isListening}
            onChange={(e) => {
              if (speech.isListening) return
              setInput(e.target.value)
              autoResize()
            }}
            onKeyDown={onKeyDown}
            required={!showStopControl}
          />
          {speech.isSupported && (
            <button
              type="button"
              className={`btn-mic${speech.isListening ? ' recording' : ''}`}
              title={speech.isListening ? 'Stop and send' : 'Start voice input'}
              aria-label={speech.isListening ? 'Stop recording and send' : 'Start voice input'}
              aria-pressed={speech.isListening}
              disabled={showStopControl}
              onClick={toggleMic}
            >
              {speech.isListening ? (
                <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
                  <rect x="6" y="6" width="12" height="12" rx="1" />
                </svg>
              ) : (
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z" />
                  <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
                  <line x1="12" y1="19" x2="12" y2="23" />
                  <line x1="8" y1="23" x2="16" y2="23" />
                </svg>
              )}
            </button>
          )}
        </div>
        {showStopControl ? (
          <button
            type="button"
            className="btn-stop-talking"
            title="Stop talking"
            aria-label="Stop talking"
            data-testid="stop-talking-button"
            onClick={handleStop}
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <rect x="6" y="6" width="12" height="12" rx="1" />
            </svg>
            <span>Stop talking</span>
          </button>
        ) : (
          <button
            type="submit"
            className="btn-send"
            title="Launch message"
            aria-label="Launch message"
            data-testid="send-button"
            disabled={speech.isListening}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              <path d="M12 19V5M5 12l7-7 7 7" />
            </svg>
          </button>
        )}
      </form>
      <div className="composer-status-row">
        <p className={`status${statusIsError ? ' error' : ''}`}>{status}</p>
        {statusIsError && status.toLowerCase().includes('api key') ? (
          <button
            type="button"
            className="btn-secondary btn-sm composer-api-keys-btn"
            onClick={() => openSettings('api-keys')}
          >
            Open API keys
          </button>
        ) : null}
      </div>
    </footer>
  )
}
