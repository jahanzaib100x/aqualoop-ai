/**
 * AquaLoop API Client Stub (Contract: docs/API_CONTRACT.md & docs/ARCHITECTURE.md)
 * - Uses relative `/api/v1` for same-origin web PWA and local Vite proxy.
 * - Enforces `cache: 'no-store'` on operational requests.
 * - Never embeds credentials or fabricates live backend responses.
 */

export const API_BASE_URL: string = import.meta.env.VITE_API_BASE_URL || '/api/v1'

export interface ApiErrorEnvelope {
  error: {
    code: string
    message: string
    details?: Record<string, unknown>
  }
}

export async function fetchApiJson<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...options,
    cache: 'no-store',
    headers: {
      Accept: 'application/json',
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...options.headers,
    },
  })

  if (!response.ok) {
    const fallbackMessage = `API request failed with HTTP ${response.status}`
    let parsed: ApiErrorEnvelope | null = null
    try {
      parsed = (await response.json()) as ApiErrorEnvelope
    } catch {
      // Ignore JSON parse error on non-JSON error responses
    }
    throw new Error(parsed?.error?.message || fallbackMessage)
  }

  return (await response.json()) as T
}
