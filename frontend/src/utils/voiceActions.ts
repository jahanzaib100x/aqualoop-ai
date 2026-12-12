export const VOICE_ACTION_EVENT = 'aqualoop:voice-action'

export const VOICE_UI_ACTIONS = [
  'RUN_AI_CHECK',
  'RUN_INTERACTIVE_DEMO',
  'RUN_IMPACT_TOUR',
  'SET_IMPACT_SCALE',
  'FILTER_SUPPLY_STATUS',
  'APPROVE_PROCUREMENT_REQUEST',
  'SWITCH_SITE_MODE',
  'REFRESH_DATA',
  'OPEN_WASA_REPORT',
  'OPEN_CIVIC_PLEDGE',
] as const

export type VoiceUiAction = (typeof VOICE_UI_ACTIONS)[number]

export type VoiceActionParams = Record<string, string>

export interface VoiceActionEventDetail {
  action: VoiceUiAction
  params?: VoiceActionParams
}

const SECTION_TARGETED_ACTIONS: ReadonlySet<string> = new Set([
  'OPEN_WASA_REPORT',
  'OPEN_CIVIC_PLEDGE',
])

export function isVoiceUiAction(value: string | null | undefined): value is VoiceUiAction {
  return Boolean(value && (VOICE_UI_ACTIONS as readonly string[]).includes(value))
}

export function isSectionTargetedVoiceAction(action: string | null | undefined): boolean {
  return Boolean(action && SECTION_TARGETED_ACTIONS.has(action))
}

export function scrollPageToTop(): void {
  if (typeof window === 'undefined') return
  try {
    window.scrollTo({ top: 0, behavior: 'smooth' })
  } catch {
    window.scrollTo(0, 0)
  }
  const mainEl = document.querySelector('main')
  if (mainEl && typeof mainEl.scrollTo === 'function') {
    try {
      mainEl.scrollTo({ top: 0, behavior: 'smooth' })
    } catch {
      mainEl.scrollTop = 0
    }
  }
}

export interface PendingVoiceActionPayload {
  action: VoiceUiAction
  params?: VoiceActionParams
}

interface PendingVoiceAction extends PendingVoiceActionPayload {
  expiresAt: number
}

let pendingAction: PendingVoiceAction | null = null

/**
 * Queue a short-lived pending voice action so lazy-loaded pages that finish mounting
 * slightly after navigation still execute the requested action once (never twice).
 */
export function queuePendingVoiceAction(
  action: VoiceUiAction,
  params?: VoiceActionParams,
  ttlMs = 3000,
): void {
  pendingAction = { action, params, expiresAt: Date.now() + ttlMs }
}

export function hasPendingSectionVoiceAction(): boolean {
  if (!pendingAction) return false
  if (Date.now() > pendingAction.expiresAt) {
    pendingAction = null
    return false
  }
  return isSectionTargetedVoiceAction(pendingAction.action)
}

export function markPendingVoiceActionHandled(action: VoiceUiAction): void {
  if (pendingAction && pendingAction.action === action) {
    pendingAction = null
  }
}

export function consumePendingVoiceAction(
  expectedActions: readonly VoiceUiAction[],
): PendingVoiceActionPayload | null {
  if (!pendingAction) return null
  if (Date.now() > pendingAction.expiresAt) {
    pendingAction = null
    return null
  }
  if (expectedActions.includes(pendingAction.action)) {
    const matched: PendingVoiceActionPayload = {
      action: pendingAction.action,
      params: pendingAction.params,
    }
    pendingAction = null
    return matched
  }
  return null
}

export function dispatchVoiceUiAction(
  action: VoiceUiAction,
  params?: VoiceActionParams,
): void {
  if (typeof window === 'undefined') return
  window.dispatchEvent(
    new CustomEvent<VoiceActionEventDetail>(VOICE_ACTION_EVENT, {
      detail: { action, params },
    }),
  )
}
