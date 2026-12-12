import { useEffect, useRef } from 'react'
import {
  consumePendingVoiceAction,
  markPendingVoiceActionHandled,
  VOICE_ACTION_EVENT,
  type VoiceActionEventDetail,
  type VoiceActionParams,
  type VoiceUiAction,
} from '../utils/voiceActions'

type VoiceActionHandler = (params?: VoiceActionParams) => void
type VoiceActionHandlers = Partial<Record<VoiceUiAction, VoiceActionHandler>>

/**
 * Subscribe a mounted page or live data panel to `aqualoop:voice-action` events.
 * Automatically consumes any matching pending action queued right before a lazy route mount,
 * keeps callbacks fresh without re-binding listeners, and cleans up on unmount.
 */
export function useVoiceActionListener(
  handlers: VoiceActionHandlers,
  enabled = true,
): void {
  const handlersRef = useRef<VoiceActionHandlers>(handlers)
  handlersRef.current = handlers

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return

    const onVoiceAction = (event: Event) => {
      const customEvent = event as CustomEvent<VoiceActionEventDetail>
      const action = customEvent.detail?.action
      if (!action) return
      const fn = handlersRef.current[action]
      if (fn) {
        markPendingVoiceActionHandled(action)
        fn(customEvent.detail?.params)
      }
    }

    window.addEventListener(VOICE_ACTION_EVENT, onVoiceAction)

    // Catch any action queued just before a lazy-loaded screen finished mounting.
    const supportedActions = Object.keys(handlersRef.current) as VoiceUiAction[]
    if (supportedActions.length > 0) {
      const pending = consumePendingVoiceAction(supportedActions)
      if (pending) {
        const fn = handlersRef.current[pending.action]
        if (fn) {
          fn(pending.params)
        }
      }
    }

    return () => {
      window.removeEventListener(VOICE_ACTION_EVENT, onVoiceAction)
    }
  }, [enabled])
}
