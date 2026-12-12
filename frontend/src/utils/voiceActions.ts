export const VOICE_ACTION_EVENT = 'aqualoop:voice-action'

export const VOICE_UI_ACTIONS = [
  'RUN_AI_CHECK',
  'RUN_INTERACTIVE_DEMO',
  'RUN_IMPACT_TOUR',
  'REFRESH_DATA',
  'OPEN_WASA_REPORT',
  'OPEN_CIVIC_PLEDGE',
] as const

export type VoiceUiAction = (typeof VOICE_UI_ACTIONS)[number]

export interface VoiceActionEventDetail {
  action: VoiceUiAction
}

export function isVoiceUiAction(value: string | null | undefined): value is VoiceUiAction {
  return Boolean(value && (VOICE_UI_ACTIONS as readonly string[]).includes(value))
}

interface PendingVoiceAction {
  action: VoiceUiAction
  expiresAt: number
}

let pendingAction: PendingVoiceAction | null = null

/**
 * Queue a short-lived pending voice action so lazy-loaded pages that finish mounting
 * slightly after navigation still execute the requested action once (never twice).
 */
export function queuePendingVoiceAction(action: VoiceUiAction, ttlMs = 3000): void {
  pendingAction = { action, expiresAt: Date.now() + ttlMs }
}

export function markPendingVoiceActionHandled(action: VoiceUiAction): void {
  if (pendingAction && pendingAction.action === action) {
    pendingAction = null
  }
}

export function consumePendingVoiceAction(expectedActions: readonly VoiceUiAction[]): VoiceUiAction | null {
  if (!pendingAction) return null
  if (Date.now() > pendingAction.expiresAt) {
    pendingAction = null
    return null
  }
  if (expectedActions.includes(pendingAction.action)) {
    const matched = pendingAction.action
    pendingAction = null
    return matched
  }
  return null
}

export function dispatchVoiceUiAction(action: VoiceUiAction): void {
  if (typeof window === 'undefined') return
  window.dispatchEvent(
    new CustomEvent<VoiceActionEventDetail>(VOICE_ACTION_EVENT, {
      detail: { action },
    }),
  )
}
