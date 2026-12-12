import { useCallback, useEffect, useState } from 'react'
import { ApiRequestError } from '../services/apiClient'
import { getSiteSettings, getSiteState } from '../services/aqualoopApi'
import type { SiteSettingsOut, SiteStateResponse } from '../types/api'
import { useAuth } from './useAuthContext'

export interface LiveSettingsState {
  settings: SiteSettingsOut | null
  siteState: SiteStateResponse | null
  isLoading: boolean
  error: string | null
  errorStatus: number | null
  retry: () => void
}

export function useLiveSettings(): LiveSettingsState {
  const { activeSite, session, syntheticPreviewMode } = useAuth()
  const [settings, setSettings] = useState<SiteSettingsOut | null>(null)
  const [siteState, setSiteState] = useState<SiteStateResponse | null>(null)
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [errorStatus, setErrorStatus] = useState<number | null>(null)
  const [reloadNonce, setReloadNonce] = useState(0)

  const retry = useCallback(() => {
    setReloadNonce((n) => n + 1)
  }, [])

  useEffect(() => {
    if (
      syntheticPreviewMode ||
      !activeSite ||
      !session?.access_token ||
      activeSite.role !== 'manager'
    ) {
      setSettings(null)
      setSiteState(null)
      setError(null)
      setErrorStatus(null)
      setIsLoading(false)
      return
    }

    let cancelled = false
    const siteId = activeSite.id
    const token = session.access_token

    async function load() {
      setIsLoading(true)
      setError(null)
      setErrorStatus(null)
      try {
        const [settingsRes, stateRes] = await Promise.all([
          getSiteSettings(siteId, token),
          getSiteState(siteId, token),
        ])
        if (cancelled) return
        setSettings(settingsRes)
        setSiteState(stateRes)
      } catch (err) {
        if (cancelled) return
        if (err instanceof ApiRequestError) {
          setErrorStatus(err.status)
          if (err.status === 401) {
            setError('Your session has expired. Please sign in again.')
          } else if (err.status === 403) {
            setError('Manager access is required to view site settings.')
          } else {
            setError(err.message)
          }
        } else {
          setError(
            err instanceof Error ? err.message : 'Failed to load site settings.',
          )
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false)
        }
      }
    }

    void load()
    return () => {
      cancelled = true
    }
  }, [activeSite, session?.access_token, syntheticPreviewMode, reloadNonce])

  return {
    settings,
    siteState,
    isLoading,
    error,
    errorStatus,
    retry,
  }
}
