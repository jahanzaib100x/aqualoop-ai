import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiRequestError } from '../services/apiClient'
import {
  getIncidents,
  getSiteForecast,
  getSiteReports,
  getSiteState,
  getSiteTanks,
  getSuppliers,
} from '../services/aqualoopApi'
import type {
  ForecastResponse,
  IncidentManagerOut,
  IncidentResidentOut,
  SiteReportResponse,
  SiteStateResponse,
  SupplierOut,
  TanksListResponse,
} from '../types/api'
import { useAuth } from './useAuthContext'

const AUTO_REFRESH_MS = 15_000

export interface LiveDashboardDataState {
  state: SiteStateResponse | null
  tanks: TanksListResponse | null
  forecast: ForecastResponse | null
  reports: SiteReportResponse | null
  suppliers: SupplierOut[]
  openIncidents: (IncidentManagerOut | IncidentResidentOut)[]
  lastSyncedAt: string | null
  isLoading: boolean
  isRefreshing: boolean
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
  const [suppliers, setSuppliers] = useState<SupplierOut[]>([])
  const [openIncidents, setOpenIncidents] = useState<
    (IncidentManagerOut | IncidentResidentOut)[]
  >([])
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
    const isManager = activeSite.role === 'manager'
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
        const [siteState, siteTanks, siteForecast, siteReports, incRes, suppliersRes] =
          await Promise.all([
            getSiteState(siteId, token),
            getSiteTanks(siteId, token),
            getSiteForecast(siteId, undefined, token),
            getSiteReports(siteId, undefined, token),
            getIncidents(siteId, { status: 'open', limit: 10, offset: 0 }, token),
            isManager
              ? getSuppliers(siteId, undefined, token).catch(() => null)
              : Promise.resolve(null),
          ])
        if (cancelled) return
        loadedSiteRef.current = siteId
        setState(siteState)
        setTanks(siteTanks)
        setForecast(siteForecast)
        setReports(siteReports)
        setSuppliers(suppliersRes?.suppliers ?? [])
        setOpenIncidents(incRes.incidents)
        setLastSyncedAt(new Date().toISOString())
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
    state,
    tanks,
    forecast,
    reports,
    suppliers,
    openIncidents,
    lastSyncedAt,
    isLoading,
    isRefreshing,
    error,
    errorStatus,
    retry,
  }
}
