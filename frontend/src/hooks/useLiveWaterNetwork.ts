import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiRequestError } from '../services/apiClient'
import {
  getRecoveryRuns,
  getSiteState,
  getSupplyEvents,
} from '../services/aqualoopApi'
import type {
  RecoveryRunOut,
  SiteStateResponse,
  SupplyEventOut,
} from '../types/api'
import { useAuth } from './useAuthContext'

const AUTO_REFRESH_MS = 15_000

export interface LiveWaterNetworkState {
  siteState: SiteStateResponse | null
  supplyEvents: SupplyEventOut[]
  recoveryRuns: RecoveryRunOut[]
  lastSyncedAt: string | null
  isLoading: boolean
  isRefreshing: boolean
  error: string | null
  errorStatus: number | null
  retry: () => void
}

export function useLiveWaterNetwork(): LiveWaterNetworkState {
  const { activeSite, session, syntheticPreviewMode } = useAuth()
  const [siteState, setSiteState] = useState<SiteStateResponse | null>(null)
  const [supplyEvents, setSupplyEvents] = useState<SupplyEventOut[]>([])
  const [recoveryRuns, setRecoveryRuns] = useState<RecoveryRunOut[]>([])
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null)
  const [isLoading, setIsLoading] = useState(false)
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [errorStatus, setErrorStatus] = useState<number | null>(null)
  const [reloadNonce, setReloadNonce] = useState(0)
  const loadedSiteRef = useRef<string | null>(null)

  const retry = useCallback(() => {
    setReloadNonce((n) => n + 1)
  }, [])

  useEffect(() => {
    if (syntheticPreviewMode || !activeSite || !session?.access_token) {
      return
    }

    let cancelled = false
    const siteId = activeSite.id
    const token = session.access_token

    async function load(silent: boolean) {
      const sameSite = loadedSiteRef.current === siteId
      if (silent && sameSite) {
        setIsRefreshing(true)
      } else {
        setIsLoading(true)
      }
      setError(null)
      setErrorStatus(null)
      try {
        const [stateRes, supplyRes, recoveryRes] = await Promise.all([
          getSiteState(siteId, token),
          getSupplyEvents(siteId, { limit: 10, offset: 0 }, token),
          getRecoveryRuns(siteId, { limit: 10, offset: 0 }, token),
        ])
        if (cancelled) return
        loadedSiteRef.current = siteId
        setSiteState(stateRes)
        setSupplyEvents(supplyRes.supply_events)
        setRecoveryRuns(recoveryRes.recovery_runs)
        setLastSyncedAt(new Date().toISOString())
      } catch (err) {
        if (cancelled) return
        if (err instanceof ApiRequestError) {
          setErrorStatus(err.status)
          if (err.status === 401) {
            setError('Your session has expired. Please sign in again.')
          } else if (err.status === 403) {
            setError('You do not have permission to view this water network.')
          } else {
            setError(err.message)
          }
        } else {
          setError(
            err instanceof Error ? err.message : 'Failed to load water network.',
          )
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false)
          setIsRefreshing(false)
        }
      }
    }

    void load(loadedSiteRef.current === siteId)

    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void load(true)
      }
    }, AUTO_REFRESH_MS)

    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [activeSite, session?.access_token, syntheticPreviewMode, reloadNonce])

  return {
    siteState,
    supplyEvents,
    recoveryRuns,
    lastSyncedAt,
    isLoading,
    isRefreshing,
    error,
    errorStatus,
    retry,
  }
}
