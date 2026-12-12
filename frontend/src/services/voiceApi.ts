import { API_BASE_URL, ApiRequestError, type ApiErrorEnvelope } from './apiClient'
import { supabase } from './supabaseClient'

export interface VoiceToolCall {
  name: string
  args: Record<string, unknown>
  result: Record<string, unknown>
}

export interface VoiceAssistantResponse {
  reply: string
  ui_action: string | null
  ui_action_params?: Record<string, string>
  route: string | null
  tool_calls: VoiceToolCall[]
  latency_ms: number
}

export interface FrontendLogPayload {
  event: string
  route?: string
  details?: string
  level?: 'INFO' | 'WARNING' | 'ERROR'
}

export function getVoiceAssistantUrl(): string {
  const trimmed = API_BASE_URL.replace(/\/+$/, '')
  if (trimmed.endsWith('/api/v1')) {
    return `${trimmed.slice(0, -3)}/voice-assistant`
  }
  return `${trimmed}/voice-assistant`
}

export async function sendVoiceAssistantAudio(params: {
  audioBlob: Blob
  siteId?: string | null
  currentRoute?: string
  language?: string
  accessToken?: string | null
}): Promise<VoiceAssistantResponse> {
  const { audioBlob, siteId, currentRoute, language, accessToken } = params

  let resolvedToken = accessToken
  if (resolvedToken === undefined && supabase) {
    try {
      const { data } = await supabase.auth.getSession()
      resolvedToken = data.session?.access_token ?? null
    } catch {
      resolvedToken = null
    }
  }

  const formData = new FormData()
  const mime = (audioBlob.type || 'audio/webm').toLowerCase()
  const ext =
    mime.includes('mp4') || mime.includes('m4a') || mime.includes('aac')
      ? 'mp4'
      : mime.includes('ogg')
        ? 'ogg'
        : mime.includes('wav')
          ? 'wav'
          : 'webm'
  formData.append('audio', audioBlob, `command.${ext}`)
  if (siteId) {
    formData.append('site_id', siteId)
  }
  if (currentRoute) {
    formData.append('current_route', currentRoute)
  }
  if (language) {
    formData.append('language', language)
  }

  const response = await fetch(getVoiceAssistantUrl(), {
    method: 'POST',
    cache: 'no-store',
    headers: {
      Accept: 'application/json',
      ...(resolvedToken ? { Authorization: `Bearer ${resolvedToken}` } : {}),
    },
    body: formData,
  })

  if (!response.ok) {
    let parsed: ApiErrorEnvelope | null = null
    try {
      parsed = (await response.json()) as ApiErrorEnvelope
    } catch {
      // Ignore non-JSON error responses
    }
    throw new ApiRequestError(
      response.status,
      parsed?.error?.code || `HTTP_${response.status}`,
      parsed?.error?.message || `Voice assistant request failed with HTTP ${response.status}`,
    )
  }

  return (await response.json()) as VoiceAssistantResponse
}

export async function recordFrontendExecutionLog(payload: FrontendLogPayload): Promise<void> {
  try {
    await fetch(`${API_BASE_URL.replace(/\/+$/, '')}/logs/frontend`, {
      method: 'POST',
      cache: 'no-store',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        event: payload.event,
        route: payload.route,
        details: payload.details,
        level: payload.level ?? 'INFO',
      }),
    })
  } catch {
    // Non-blocking telemetry: never disrupt UI interactions if logging fails
  }
}
