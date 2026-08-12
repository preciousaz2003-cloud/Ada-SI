export const PROGRESSION_STORAGE_KEY = 'ada-player-progress'

export const THINKING_EFFORT_STORAGE_KEY = 'ada-thinking-effort'

export const CHAT_MODEL_STORAGE_KEY = 'ada-si-chat-model'
export const SECOND_MODEL_STORAGE_KEY = 'ada-si-second-model'
export const GEMINI_GOOGLE_SEARCH_STORAGE_KEY = 'ada-si-gemini-google-search'
export const TTS_ENABLED_STORAGE_KEY = 'ada-si-tts-enabled'
export const TTS_VOICE_ID_STORAGE_KEY = 'ada-si-tts-voice-id'
export const TTS_PROVIDER_STORAGE_KEY = 'ada-si-tts-provider'
export const TTS_BROWSER_VOICE_URI_STORAGE_KEY = 'ada-si-tts-browser-voice-uri'
export const TTS_BROWSER_RATE_STORAGE_KEY = 'ada-si-tts-browser-rate'
export const TTS_BROWSER_PITCH_STORAGE_KEY = 'ada-si-tts-browser-pitch'
export const TTS_BROWSER_VOLUME_STORAGE_KEY = 'ada-si-tts-browser-volume'
export const DEFAULT_TTS_VOICE_ID = 'pFZP5JQG7iQjIQuC4Bku'
export const ELEVENLABS_TTS_MODEL_ID = 'eleven_turbo_v2_5'
export type TtsProvider = 'elevenlabs' | 'browser'
export const DEFAULT_TTS_PROVIDER: TtsProvider = 'elevenlabs'
export const DEFAULT_TTS_BROWSER_RATE = 1
export const DEFAULT_TTS_BROWSER_PITCH = 1
export const DEFAULT_TTS_BROWSER_VOLUME = 1

export const WAKE_PHRASE_ENABLED_STORAGE_KEY = 'ada-si-wake-phrase-enabled'
export const WAKE_PHRASE_STORAGE_KEY = 'ada-si-wake-phrase'
export const DEFAULT_WAKE_PHRASE = 'Hey Ada'
export const WAKE_COMMAND_TIMEOUT_MS = 10_000
export const WAKE_RESTART_MIN_MS = 500
export const WAKE_RESTART_MAX_MS = 8_000
export const WAKE_NETWORK_ERROR_LIMIT = 3

export type SettingsSection = 'agents' | 'api-keys' | 'voice' | 'persona' | 'prompts' | 'progress'
export const SCROLL_THRESHOLD = 80
export const MAX_TEXTAREA_ROWS = 6

export const BUILD_STEPS = [
  { step_id: 'generate_code', label: 'Blueprint skill code' },
  { step_id: 'validate_code', label: 'Inspect module structure' },
  { step_id: 'sandbox_test', label: 'Trial in test venv' },
  { step_id: 'validate_ui', label: 'Validate app UI' },
  { step_id: 'contract_test', label: 'Test skill API contract' },
  { step_id: 'preview_review', label: 'Automated app review' },
  { step_id: 'ui_preview', label: 'Preview interactive app' },
  { step_id: 'pip_review', label: 'Review supply packages' },
  { step_id: 'runtime_verify', label: 'Verify skill runtime' },
  { step_id: 'install_tool', label: 'Unlock skill' },
] as const

export const VIEWER_PHASES = [
  { id: 'generate_code', label: 'Blueprint' },
  { id: 'validate_code', label: 'Inspect' },
  { id: 'sandbox_test', label: 'Trial' },
  { id: 'validate_ui', label: 'UI check' },
  { id: 'contract_test', label: 'Contract' },
  { id: 'preview_review', label: 'Review' },
  { id: 'ui_preview', label: 'Preview' },
  { id: 'pip_review', label: 'Supplies' },
  { id: 'runtime_verify', label: 'Runtime' },
  { id: 'install_tool', label: 'Unlock' },
] as const
