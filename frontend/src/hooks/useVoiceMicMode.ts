import { useCallback, useEffect, useState } from 'react'

export type VoiceMicMode = 'toggle' | 'hold'

export const VOICE_MIC_MODE_STORAGE_KEY = 'aqualoop_voice_mic_mode'
export const VOICE_MIC_MODE_EVENT = 'aqualoop:voice-mic-mode-change'

function parseVoiceMicMode(raw: string | null): VoiceMicMode {
  return raw === 'hold' ? 'hold' : 'toggle'
}

export function getStoredVoiceMicMode(): VoiceMicMode {
  if (typeof window === 'undefined') return 'toggle'
  try {
    return parseVoiceMicMode(window.localStorage.getItem(VOICE_MIC_MODE_STORAGE_KEY))
  } catch {
    return 'toggle'
  }
}

export function setStoredVoiceMicMode(mode: VoiceMicMode): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(VOICE_MIC_MODE_STORAGE_KEY, mode)
  } catch {
    // Ignore storage quota or private-mode restrictions
  }
  window.dispatchEvent(
    new CustomEvent<{ mode: VoiceMicMode }>(VOICE_MIC_MODE_EVENT, {
      detail: { mode },
    }),
  )
}

export function useVoiceMicMode(): {
  mode: VoiceMicMode
  setMode: (nextMode: VoiceMicMode) => void
} {
  const [mode, setModeState] = useState<VoiceMicMode>(() => getStoredVoiceMicMode())

  useEffect(() => {
    if (typeof window === 'undefined') return

    const onCustomChange = (event: Event) => {
      const detail = (event as CustomEvent<{ mode?: VoiceMicMode }>).detail
      if (detail?.mode === 'hold' || detail?.mode === 'toggle') {
        setModeState(detail.mode)
      } else {
        setModeState(getStoredVoiceMicMode())
      }
    }

    const onStorageChange = (event: StorageEvent) => {
      if (event.key === VOICE_MIC_MODE_STORAGE_KEY) {
        setModeState(parseVoiceMicMode(event.newValue))
      }
    }

    window.addEventListener(VOICE_MIC_MODE_EVENT, onCustomChange)
    window.addEventListener('storage', onStorageChange)
    return () => {
      window.removeEventListener(VOICE_MIC_MODE_EVENT, onCustomChange)
      window.removeEventListener('storage', onStorageChange)
    }
  }, [])

  const setMode = useCallback((nextMode: VoiceMicMode) => {
    setModeState(nextMode)
    setStoredVoiceMicMode(nextMode)
  }, [])

  return { mode, setMode }
}
