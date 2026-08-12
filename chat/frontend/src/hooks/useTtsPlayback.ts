import { useCallback } from 'react'

import {
  startTtsQueue,
  stopTtsPlayback,
  unlockTtsAudio,
  type TtsSentenceQueue,
} from '../lib/ttsPlayback'
import { useAppStore } from '../state/store'
import { resolveTtsVoiceId } from '../utils/ttsVoice'

export function useTtsPlayback() {
  const stopPlayback = useCallback(() => {
    stopTtsPlayback()
  }, [])

  const unlockAudio = useCallback(() => {
    unlockTtsAudio()
  }, [])

  const createQueue = useCallback((onError?: (error: Error) => void): TtsSentenceQueue => {
    const state = useAppStore.getState()
    return startTtsQueue({
      provider: state.ttsProvider,
      elevenLabsVoiceId: resolveTtsVoiceId(state.ttsVoiceId),
      browserVoiceURI: state.ttsBrowserVoiceURI,
      rate: state.ttsBrowserRate,
      pitch: state.ttsBrowserPitch,
      volume: state.ttsBrowserVolume,
      onError,
    })
  }, [])

  return { createQueue, stopPlayback, unlockAudio }
}
