import type { SitesListResponse } from '../types/api'
import { supabase } from './supabaseClient'

/**
 * AquaLoop API Client (Contract: docs/API_CONTRACT.md & docs/FRONTEND_INTEGRATION_GUIDE.md)
 * - Uses relative `/api/v1` for same-origin web PWA and local Vite proxy.
 * - Enforces `cache: 'no-store'` on all operational requests.
 * - Attaches `Authorization: Bearer <access_token>` when provided.
 */

export const API_BASE_URL: string = import.meta.env.VITE_API_BASE_URL || '/api/v1'

export interface ApiErrorEnvelope {
  error: {
    code: string
    message: string
    details?: Record<string, unknown>
  }
}

export class ApiRequestError extends Error {
  status: number
  code: string

  constructor(status: number, code: string, message: string) {
    super(message)
    this.name = 'ApiRequestError'
    this.status = status
    this.code = code
  }
}

export interface FetchApiOptions extends RequestInit {
  accessToken?: string | null
}

export async function fetchApiJson<T>(
  path: string,
  options: FetchApiOptions = {},
): Promise<T> {
  const { accessToken, headers, ...rest } = options
  let resolvedToken = accessToken
  if (resolvedToken === undefined && supabase) {
    const { data } = await supabase.auth.getSession()
    resolvedToken = data.session?.access_token ?? null
  }

  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...rest,
    cache: 'no-store',
    headers: {
      Accept: 'application/json',
      ...(rest.body ? { 'Content-Type': 'application/json' } : {}),
      ...(resolvedToken ? { Authorization: `Bearer ${resolvedToken}` } : {}),
      ...headers,
    },
  })

  if (!response.ok) {
    let parsed: ApiErrorEnvelope | null = null
    try {
      parsed = (await response.json()) as ApiErrorEnvelope
    } catch {
      // Ignore JSON parse error on non-JSON error responses
    }
    throw new ApiRequestError(
      response.status,
      parsed?.error?.code || `HTTP_${response.status}`,
      parsed?.error?.message || `API request failed with HTTP ${response.status}`,
    )
  }

  return (await response.json()) as T
}

export async function fetchUserSites(accessToken: string): Promise<SitesListResponse> {
  return fetchApiJson<SitesListResponse>('/sites', {
    method: 'GET',
    accessToken,
  })
}
