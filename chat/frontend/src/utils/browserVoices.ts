/** List voices from the browser Speech Synthesis API only. */
export function listBrowserVoices(): SpeechSynthesisVoice[] {
  if (typeof window === 'undefined' || !window.speechSynthesis) return []
  return window.speechSynthesis.getVoices()
}

/**
 * Resolve a saved voiceURI against currently available voices.
 * Falls back to an English voice, then the first available voice.
 */
export function resolveBrowserVoice(
  voiceURI: string,
  voices: SpeechSynthesisVoice[] = listBrowserVoices(),
): SpeechSynthesisVoice | null {
  if (voices.length === 0) return null

  const trimmed = voiceURI.trim()
  if (trimmed) {
    const exact = voices.find((voice) => voice.voiceURI === trimmed)
    if (exact) return exact
  }

  const english =
    voices.find((voice) => voice.lang.toLowerCase().startsWith('en-')) ||
    voices.find((voice) => voice.lang.toLowerCase().startsWith('en'))
  return english ?? voices[0] ?? null
}

/** Subscribe to voice list updates (Chrome often loads voices asynchronously). */
export function subscribeBrowserVoices(
  onVoices: (voices: SpeechSynthesisVoice[]) => void,
): () => void {
  if (typeof window === 'undefined' || !window.speechSynthesis) {
    onVoices([])
    return () => undefined
  }

  const emit = () => onVoices(listBrowserVoices())
  emit()
  window.speechSynthesis.addEventListener('voiceschanged', emit)
  // Some browsers only fire voiceschanged after getVoices() is called once.
  void window.speechSynthesis.getVoices()
  return () => {
    window.speechSynthesis.removeEventListener('voiceschanged', emit)
  }
}

export function clampSpeechRate(value: number): number {
  if (!Number.isFinite(value)) return 1
  return Math.min(2, Math.max(0.5, value))
}

export function clampSpeechPitch(value: number): number {
  if (!Number.isFinite(value)) return 1
  return Math.min(2, Math.max(0.5, value))
}

export function clampSpeechVolume(value: number): number {
  if (!Number.isFinite(value)) return 1
  return Math.min(1, Math.max(0, value))
}
