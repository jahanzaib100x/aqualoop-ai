import { useCallback, useEffect, useState } from 'react'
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

export interface LiveWaterNetworkState {
  siteState: SiteStateResponse | null
  supplyEvents: SupplyEventOut[]
  recoveryRuns: RecoveryRunOut[]
  isLoading: boolean
  error: string | null
  errorStatus: number | null
  retry: () => void
}

export function useLiveWaterNetwork(): LiveWaterNetworkState {
  const { activeSite, session } = useAuth()
  const [siteState, setSiteState] = useState<SiteStateResponse | null>(null)
  const [supplyEvents, setSupplyEvents] = useState<SupplyEventOut[]>([])
  const [recoveryRuns, setRecoveryRuns] = useState<RecoveryRunOut[]>([])
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [errorStatus, setErrorStatus] = useState<number | null>(null)
  const [reloadNonce, setReloadNonce] = useState(0)

  const retry = useCallback(() => {
    setReloadNonce((n) => n + 1)
  }, [])

  useEffect(() => {
    if (!activeSite || !session?.access_token) {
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
        const [stateRes, supplyRes, recoveryRes] = await Promise.all([
          getSiteState(siteId, token),
          getSupplyEvents(siteId, { limit: 10, offset: 0 }, token),
          getRecoveryRuns(siteId, { limit: 10, offset: 0 }, token),
        ])
        if (cancelled) return
        setSiteState(stateRes)
        setSupplyEvents(supplyRes.supply_events)
        setRecoveryRuns(recoveryRes.recovery_runs)
      } catch (err) {
        if (cancelled) return
        if (err instanceof ApiRequestError) {
          setErrorStatus(err.status)
          if (err.status === 401) {
            setError('Your session has expired (401). Please sign in again.')
          } else if (err.status === 403) {
            setError('You do not have permission to view this water network (403).')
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
        }
      }
    }

    void load()
    return () => {
      cancelled = true
    }
  }, [activeSite, session?.access_token, reloadNonce])

  return {
    siteState,
    supplyEvents,
    recoveryRuns,
    isLoading,
    error,
    errorStatus,
    retry,
  }
}
