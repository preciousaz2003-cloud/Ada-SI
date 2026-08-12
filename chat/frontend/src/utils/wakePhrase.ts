/** Normalize a wake phrase: trim and collapse internal whitespace. */
export function normalizeWakePhrase(phrase: string): string {
  return phrase.trim().replace(/\s+/g, ' ')
}

const LEADING_NOISE = /^[\s.,!?;:'"([{…—–-]+/u
const TRAILING_SEPARATOR = /^[\s.,!?;:'")\]}…—–-]+/u

export type WakeMatchResult =
  | { kind: 'none' }
  | { kind: 'wake_only' }
  | { kind: 'wake_command'; command: string }

/**
 * Exact wake-phrase match at the start of an utterance.
 * Trims leading punctuation/whitespace, then requires an exact case-insensitive
 * prefix of the normalized wake phrase. Rejects continuation into another word
 * (e.g. "Hey Adam" does not match "Hey Ada"). No fuzzy matching.
 */
export function matchWakeUtterance(utterance: string, wakePhrase: string): WakeMatchResult {
  const phrase = normalizeWakePhrase(wakePhrase)
  if (!phrase) return { kind: 'none' }

  const text = utterance.trim().replace(LEADING_NOISE, '')
  if (!text) return { kind: 'none' }

  const lower = text.toLowerCase()
  const phraseLower = phrase.toLowerCase()
  if (!lower.startsWith(phraseLower)) return { kind: 'none' }

  const after = text.slice(phrase.length)
  if (!after) return { kind: 'wake_only' }

  // Exact phrase only — next character must not continue an alphanumeric token.
  if (/^[a-z0-9]/i.test(after)) return { kind: 'none' }

  const command = after.replace(TRAILING_SEPARATOR, '').trim()
  if (!command) return { kind: 'wake_only' }
  return { kind: 'wake_command', command }
}
