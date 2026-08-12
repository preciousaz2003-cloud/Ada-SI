import { useCallback, useEffect, useMemo, useState } from 'react'

import { fetchSecrets, fetchTtsVoices } from '../../api/client'
import {
  DEFAULT_TTS_VOICE_ID,
  DEFAULT_WAKE_PHRASE,
  ELEVENLABS_TTS_MODEL_ID,
  type TtsProvider,
} from '../../constants'
import {
  isLikelyIosBrowser,
  speakBrowserTestPhrase,
  unlockTtsAudio,
} from '../../lib/ttsPlayback'
import { useAppStore } from '../../state/store'
import {
  resolveBrowserVoice,
  subscribeBrowserVoices,
} from '../../utils/browserVoices'
import { resolveTtsVoiceId } from '../../utils/ttsVoice'

export function VoiceSettings() {
  const ttsEnabled = useAppStore((s) => s.ttsEnabled)
  const ttsProvider = useAppStore((s) => s.ttsProvider)
  const ttsVoiceId = useAppStore((s) => s.ttsVoiceId)
  const ttsBrowserVoiceURI = useAppStore((s) => s.ttsBrowserVoiceURI)
  const ttsBrowserRate = useAppStore((s) => s.ttsBrowserRate)
  const ttsBrowserPitch = useAppStore((s) => s.ttsBrowserPitch)
  const ttsBrowserVolume = useAppStore((s) => s.ttsBrowserVolume)
  const setTtsEnabled = useAppStore((s) => s.setTtsEnabled)
  const setTtsProvider = useAppStore((s) => s.setTtsProvider)
  const setTtsVoiceId = useAppStore((s) => s.setTtsVoiceId)
  const setTtsBrowserVoiceURI = useAppStore((s) => s.setTtsBrowserVoiceURI)
  const setTtsBrowserRate = useAppStore((s) => s.setTtsBrowserRate)
  const setTtsBrowserPitch = useAppStore((s) => s.setTtsBrowserPitch)
  const setTtsBrowserVolume = useAppStore((s) => s.setTtsBrowserVolume)
  const wakePhraseEnabled = useAppStore((s) => s.wakePhraseEnabled)
  const wakePhrase = useAppStore((s) => s.wakePhrase)
  const setWakePhraseEnabled = useAppStore((s) => s.setWakePhraseEnabled)
  const setWakePhrase = useAppStore((s) => s.setWakePhrase)

  const [elevenLabsConfigured, setElevenLabsConfigured] = useState(false)
  const [voices, setVoices] = useState<Array<{ voice_id: string; name: string }>>([])
  const [loadingVoices, setLoadingVoices] = useState(false)
  const [voiceError, setVoiceError] = useState('')
  const [browserVoices, setBrowserVoices] = useState<SpeechSynthesisVoice[]>([])
  const [testStatus, setTestStatus] = useState('')

  const effectiveVoiceId = resolveTtsVoiceId(ttsVoiceId)
  const usingDefaultVoice = !ttsVoiceId.trim()
  const browserSpeechAvailable =
    typeof window !== 'undefined' && Boolean(window.speechSynthesis)
  const wakeSpeechAvailable =
    typeof window !== 'undefined' &&
    Boolean(window.SpeechRecognition || window.webkitSpeechRecognition)
  const canEnableVoice =
    ttsProvider === 'browser' ? browserSpeechAvailable : elevenLabsConfigured
  const onIphone = isLikelyIosBrowser()

  const resolvedBrowserVoice = useMemo(
    () => resolveBrowserVoice(ttsBrowserVoiceURI, browserVoices),
    [ttsBrowserVoiceURI, browserVoices],
  )

  const refreshKeyStatus = useCallback(async () => {
    try {
      const secrets = await fetchSecrets()
      const configured = secrets.ELEVENLABS_API_KEY?.configured ?? false
      setElevenLabsConfigured(configured)
      // iPhone / no-key: default to browser voice so "Read replies aloud" can be enabled.
      if (!configured && useAppStore.getState().ttsProvider === 'elevenlabs') {
        setTtsProvider('browser')
      }
    } catch {
      setElevenLabsConfigured(false)
      if (useAppStore.getState().ttsProvider === 'elevenlabs') {
        setTtsProvider('browser')
      }
    }
  }, [setTtsProvider])

  const loadVoices = useCallback(async () => {
    setLoadingVoices(true)
    setVoiceError('')
    try {
      const list = await fetchTtsVoices()
      setVoices(list)
    } catch (error) {
      setVoiceError((error as Error).message)
      setVoices([])
    } finally {
      setLoadingVoices(false)
    }
  }, [])

  useEffect(() => {
    // Match other settings panels: refresh remote key status when Voice opens.
    // eslint-disable-next-line react-hooks/set-state-in-effect -- async secrets fetch on mount
    void refreshKeyStatus()
  }, [refreshKeyStatus])

  useEffect(() => {
    if (elevenLabsConfigured && ttsProvider === 'elevenlabs') {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- async ElevenLabs voice list fetch
      void loadVoices()
    }
  }, [elevenLabsConfigured, loadVoices, ttsProvider])

  useEffect(() => {
    if (ttsProvider !== 'browser') return undefined
    return subscribeBrowserVoices((nextVoices) => {
      setBrowserVoices(nextVoices)
      const resolved = resolveBrowserVoice(ttsBrowserVoiceURI, nextVoices)
      if (resolved && resolved.voiceURI !== ttsBrowserVoiceURI) {
        setTtsBrowserVoiceURI(resolved.voiceURI)
      }
    })
  }, [ttsProvider, ttsBrowserVoiceURI, setTtsBrowserVoiceURI])

  const onProviderChange = (provider: TtsProvider) => {
    setTtsProvider(provider)
    if (provider === 'elevenlabs' && !elevenLabsConfigured && ttsEnabled) {
      setTtsEnabled(false)
    }
  }

  const onToggleEnabled = (enabled: boolean) => {
    if (enabled) {
      unlockTtsAudio()
    }
    setTtsEnabled(enabled)
    setTestStatus(
      enabled
        ? onIphone
          ? 'Voice on. Tap Test voice, unmute iPhone, then chat.'
          : 'Voice on.'
        : '',
    )
  }

  const onTestVoice = () => {
    setTestStatus('')
    try {
      unlockTtsAudio()
      if (ttsProvider === 'browser') {
        speakBrowserTestPhrase('Ada voice is ready.', {
          voiceURI: ttsBrowserVoiceURI,
          rate: ttsBrowserRate,
          pitch: ttsBrowserPitch,
          volume: ttsBrowserVolume,
        })
        setTestStatus('Playing test phrase…')
      } else {
        setTestStatus('Switch to Browser voice to test without an API key.')
      }
    } catch (error) {
      setTestStatus((error as Error).message)
    }
  }

  return (
    <div className="voice-settings">
      <div className="settings-section-header">
        <div>
          <h3>Voice output</h3>
          <p className="settings-section-desc">
            Read completed assistant reply sentences aloud. Markdown and code are stripped before
            synthesis. User messages, reasoning, tool output, and search sources are never spoken.
          </p>
        </div>
      </div>

      <div className="settings-fields">
        <div className="settings-field">
          <label htmlFor="settings-tts-provider">Voice engine</label>
          <select
            id="settings-tts-provider"
            value={ttsProvider}
            onChange={(event) => onProviderChange(event.target.value as TtsProvider)}
          >
            <option value="elevenlabs">ElevenLabs (optional API key)</option>
            <option value="browser">Browser voice (iPhone / Android / PC)</option>
          </select>
          <p className="forger-guidance-hint">
            {ttsProvider === 'browser'
              ? onIphone
                ? 'Uses iPhone’s built-in voice. Tap Test voice after enabling. Unmute the Silent switch.'
                : 'Uses your system voices through the browser Speech Synthesis API. No API key required.'
              : `Uses ElevenLabs Turbo v2.5 (${ELEVENLABS_TTS_MODEL_ID}) when an API key is configured.`}
          </p>
        </div>

        <div className="settings-field">
          <label className="settings-checkbox-label" htmlFor="settings-tts-enabled">
            <input
              id="settings-tts-enabled"
              type="checkbox"
              checked={ttsEnabled}
              disabled={!canEnableVoice}
              onChange={(event) => onToggleEnabled(event.target.checked)}
            />
            Read replies aloud
          </label>
          <p className="forger-guidance-hint">
            {ttsProvider === 'browser'
              ? browserSpeechAvailable
                ? 'Scout receives a voice-output flag and completed sentences are spoken while the reply streams.'
                : 'This browser does not expose speechSynthesis voices.'
              : elevenLabsConfigured
                ? 'Scout receives a voice-output flag and replies are synthesized after each completed sentence.'
                : 'Add an ElevenLabs API key in the API Keys section first, or switch to Browser voice.'}
          </p>
          {canEnableVoice ? (
            <div className="settings-inline-actions" style={{ marginTop: '0.5rem' }}>
              <button type="button" className="btn-secondary btn-sm" onClick={onTestVoice}>
                Test voice
              </button>
              {testStatus ? <span className="forger-guidance-hint">{testStatus}</span> : null}
            </div>
          ) : null}
        </div>

        {ttsProvider === 'browser' && browserSpeechAvailable ? (
          <>
            <div className="settings-field">
              <label htmlFor="settings-tts-browser-voice">System voice</label>
              <select
                id="settings-tts-browser-voice"
                value={resolvedBrowserVoice?.voiceURI || ''}
                disabled={browserVoices.length === 0}
                onChange={(event) => setTtsBrowserVoiceURI(event.target.value)}
              >
                {browserVoices.length === 0 ? (
                  <option value="">Loading system voices...</option>
                ) : (
                  browserVoices.map((voice) => (
                    <option key={voice.voiceURI} value={voice.voiceURI}>
                      {voice.name} ({voice.lang})
                    </option>
                  ))
                )}
              </select>
              <p className="forger-guidance-hint">
                Voices come from speechSynthesis.getVoices(). If a saved voice is missing, Ada falls
                back to an available English voice.
              </p>
            </div>

            <div className="settings-field">
              <label htmlFor="settings-tts-browser-rate">
                Rate <span className="settings-range-value">{ttsBrowserRate.toFixed(2)}</span>
              </label>
              <input
                id="settings-tts-browser-rate"
                type="range"
                min={0.5}
                max={2}
                step={0.05}
                value={ttsBrowserRate}
                onChange={(event) => setTtsBrowserRate(Number(event.target.value))}
              />
            </div>

            <div className="settings-field">
              <label htmlFor="settings-tts-browser-pitch">
                Pitch <span className="settings-range-value">{ttsBrowserPitch.toFixed(2)}</span>
              </label>
              <input
                id="settings-tts-browser-pitch"
                type="range"
                min={0.5}
                max={2}
                step={0.05}
                value={ttsBrowserPitch}
                onChange={(event) => setTtsBrowserPitch(Number(event.target.value))}
              />
            </div>

            <div className="settings-field">
              <label htmlFor="settings-tts-browser-volume">
                Volume <span className="settings-range-value">{ttsBrowserVolume.toFixed(2)}</span>
              </label>
              <input
                id="settings-tts-browser-volume"
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={ttsBrowserVolume}
                onChange={(event) => setTtsBrowserVolume(Number(event.target.value))}
              />
            </div>
          </>
        ) : null}

        {ttsProvider === 'elevenlabs' && elevenLabsConfigured ? (
          <>
            <div className="settings-field">
              <label htmlFor="settings-tts-voice-id">Voice ID</label>
              <p className="forger-guidance-hint">
                Default voice: <code>{DEFAULT_TTS_VOICE_ID}</code>. Enter any ElevenLabs voice ID
                to override.
              </p>
              <input
                id="settings-tts-voice-id"
                type="text"
                spellCheck={false}
                autoComplete="off"
                placeholder={DEFAULT_TTS_VOICE_ID}
                value={ttsVoiceId}
                onChange={(event) => setTtsVoiceId(event.target.value)}
              />
              <div className="settings-inline-actions">
                <button
                  type="button"
                  className="btn-secondary btn-sm"
                  onClick={() => setTtsVoiceId('')}
                >
                  Use default voice
                </button>
              </div>
              <p className="forger-guidance-hint">
                {usingDefaultVoice
                  ? `Using default voice ID ${DEFAULT_TTS_VOICE_ID}.`
                  : `Using custom voice ID ${effectiveVoiceId}.`}
              </p>
            </div>

            <div className="settings-field">
              <label htmlFor="settings-tts-voice-pick">Pick from your ElevenLabs account</label>
              <select
                id="settings-tts-voice-pick"
                value=""
                disabled={loadingVoices || voices.length === 0}
                onChange={(event) => {
                  if (event.target.value) {
                    setTtsVoiceId(event.target.value)
                  }
                }}
              >
                <option value="">
                  {loadingVoices
                    ? 'Loading voices...'
                    : voices.length === 0
                      ? 'No voices loaded'
                      : 'Select a voice to fill the ID field'}
                </option>
                {voices.map((voice) => (
                  <option key={voice.voice_id} value={voice.voice_id}>
                    {voice.name} ({voice.voice_id})
                  </option>
                ))}
              </select>
              {voiceError ? <p className="forger-guidance-hint">{voiceError}</p> : null}
            </div>
          </>
        ) : null}

        <div className="settings-section-header settings-subsection-header">
          <div>
            <h3>Wake phrase</h3>
            <p className="settings-section-desc">
              Listen for an exact wake phrase while this tab is open and visible. Only final
              transcripts that begin with the phrase are used; everything else is ignored.
            </p>
          </div>
        </div>

        <div className="settings-field">
          <label className="settings-checkbox-label" htmlFor="settings-wake-phrase-enabled">
            <input
              id="settings-wake-phrase-enabled"
              type="checkbox"
              checked={wakePhraseEnabled}
              disabled={!wakeSpeechAvailable}
              onChange={(event) => setWakePhraseEnabled(event.target.checked)}
            />
            Enable wake phrase
          </label>
          <p className="forger-guidance-hint">
            {wakeSpeechAvailable
              ? 'Uses the same Web Speech API as push-to-talk. Wake listening pauses while Ada is processing or speaking, and never runs at the same time as the mic button.'
              : 'This browser does not support SpeechRecognition for wake phrase listening.'}
          </p>
        </div>

        <div className="settings-field">
          <label htmlFor="settings-wake-phrase-text">Wake phrase</label>
          <input
            id="settings-wake-phrase-text"
            type="text"
            spellCheck={false}
            autoComplete="off"
            placeholder={DEFAULT_WAKE_PHRASE}
            value={wakePhrase}
            disabled={!wakeSpeechAvailable}
            onChange={(event) => setWakePhrase(event.target.value)}
            onBlur={() => {
              if (!wakePhrase.trim()) setWakePhrase(DEFAULT_WAKE_PHRASE)
            }}
          />
          <p className="forger-guidance-hint">
            Default: “{DEFAULT_WAKE_PHRASE}”. Example: “{DEFAULT_WAKE_PHRASE}, what time is it?”
            submits only “what time is it?”.
          </p>
        </div>
      </div>
    </div>
  )
}
