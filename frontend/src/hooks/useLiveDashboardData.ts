import { useCallback, useEffect, useState } from 'react'
import { ApiRequestError } from '../services/apiClient'
import {
  getSiteForecast,
  getSiteReports,
  getSiteState,
  getSiteTanks,
} from '../services/aqualoopApi'
import type {
  ForecastResponse,
  SiteReportResponse,
  SiteStateResponse,
  TanksListResponse,
} from '../types/api'
import { useAuth } from './useAuthContext'

export interface LiveDashboardDataState {
  state: SiteStateResponse | null
  tanks: TanksListResponse | null
  forecast: ForecastResponse | null
  reports: SiteReportResponse | null
  isLoading: boolean
  error: string | null
  errorStatus: number | null
  retry: () => void
}

export function useLiveDashboardData(): LiveDashboardDataState {
  const { activeSite, session, syntheticPreviewMode } = useAuth()
  const [state, setState] = useState<SiteStateResponse | null>(null)
  const [tanks, setTanks] = useState<TanksListResponse | null>(null)
  const [forecast, setForecast] = useState<ForecastResponse | null>(null)
  const [reports, setReports] = useState<SiteReportResponse | null>(null)
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [errorStatus, setErrorStatus] = useState<number | null>(null)
  const [reloadNonce, setReloadNonce] = useState(0)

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

    async function load() {
      setIsLoading(true)
      setError(null)
      setErrorStatus(null)
      try {
        const [siteState, siteTanks, siteForecast, siteReports] = await Promise.all([
          getSiteState(siteId, token),
          getSiteTanks(siteId, token),
          getSiteForecast(siteId, undefined, token),
          getSiteReports(siteId, undefined, token),
        ])
        if (cancelled) return
        setState(siteState)
        setTanks(siteTanks)
        setForecast(siteForecast)
        setReports(siteReports)
      } catch (err) {
        if (cancelled) return
        if (err instanceof ApiRequestError) {
          setErrorStatus(err.status)
          if (err.status === 401) {
            setError('Your session has expired (401). Please sign in again.')
          } else if (err.status === 403) {
            setError('You do not have permission to view this site resource (403).')
          } else {
            setError(err.message)
          }
        } else {
          setError(err instanceof Error ? err.message : 'Failed to load live dashboard data.')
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
    state,
    tanks,
    forecast,
    reports,
    isLoading,
    error,
    errorStatus,
    retry,
  }
}
