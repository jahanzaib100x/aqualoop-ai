import { useCallback, useEffect, useState } from 'react'
import { ApiRequestError } from '../services/apiClient'
import {
  getSiteForecast,
  getSiteReports,
  getSiteState,
  getSuppliers,
} from '../services/aqualoopApi'
import type {
  ForecastResponse,
  SiteReportResponse,
  SiteStateResponse,
  SupplierOut,
} from '../types/api'
import { useAuth } from './useAuthContext'

export type ReportRangePreset = 'today' | '7d' | '30d' | 'custom'

export interface LiveReportsState {
  report: SiteReportResponse | null
  siteState: SiteStateResponse | null
  forecast: ForecastResponse | null
  suppliers: SupplierOut[]
  isLoading: boolean
  error: string | null
  errorStatus: number | null
  range: ReportRangePreset
  setRange: (range: ReportRangePreset) => void
  customFrom: string
  setCustomFrom: (val: string) => void
  customTo: string
  setCustomTo: (val: string) => void
  retry: () => void
}

function computeUtcRange(
  range: ReportRangePreset,
  customFrom: string,
  customTo: string,
): { from?: string; to?: string } {
  const now = new Date()
  if (range === 'today') {
    const start = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 0, 0),
    )
    return { from: start.toISOString(), to: now.toISOString() }
  }
  if (range === '7d') {
    const start = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000)
    return { from: start.toISOString(), to: now.toISOString() }
  }
  if (range === '30d') {
    const start = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000)
    return { from: start.toISOString(), to: now.toISOString() }
  }
  const fromIso = customFrom ? new Date(`${customFrom}T00:00:00Z`).toISOString() : undefined
  const toIso = customTo ? new Date(`${customTo}T23:59:59Z`).toISOString() : undefined
  return { from: fromIso, to: toIso }
}

export function useLiveReports(): LiveReportsState {
  const { activeSite, session, syntheticPreviewMode } = useAuth()
  const [report, setReport] = useState<SiteReportResponse | null>(null)
  const [siteState, setSiteState] = useState<SiteStateResponse | null>(null)
  const [forecast, setForecast] = useState<ForecastResponse | null>(null)
  const [suppliers, setSuppliers] = useState<SupplierOut[]>([])
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [errorStatus, setErrorStatus] = useState<number | null>(null)
  const [range, setRange] = useState<ReportRangePreset>('7d')
  const [customFrom, setCustomFrom] = useState('')
  const [customTo, setCustomTo] = useState('')
  const [reloadNonce, setReloadNonce] = useState(0)

  const retry = useCallback(() => {
    setReloadNonce((n) => n + 1)
  }, [])

  useEffect(() => {
    if (syntheticPreviewMode || !activeSite || !session?.access_token) {
      return
    }
    if (range === 'custom' && (!customFrom || !customTo)) {
      return
    }

    let cancelled = false
    const siteId = activeSite.id
    const isManager = activeSite.role === 'manager'
    const token = session.access_token
    const params = computeUtcRange(range, customFrom, customTo)

    async function load() {
      setIsLoading(true)
      setError(null)
      setErrorStatus(null)
      try {
        const [res, stateRes, forecastRes, suppliersRes] = await Promise.all([
          getSiteReports(siteId, params, token),
          getSiteState(siteId, token).catch(() => null),
          getSiteForecast(siteId, undefined, token).catch(() => null),
          isManager
            ? getSuppliers(siteId, undefined, token).catch(() => null)
            : Promise.resolve(null),
        ])
        if (cancelled) return
        setReport(res)
        setSiteState(stateRes)
        setForecast(forecastRes)
        setSuppliers(suppliersRes?.suppliers ?? [])
      } catch (err) {
        if (cancelled) return
        if (err instanceof ApiRequestError) {
          setErrorStatus(err.status)
          if (err.status === 401) {
            setError('Your session has expired. Please sign in again.')
          } else if (err.status === 403) {
            setError('You do not have permission to view site reports.')
          } else {
            setError(err.message)
          }
        } else {
          setError(
            err instanceof Error ? err.message : 'Failed to load site report.',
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
  }, [activeSite, session?.access_token, syntheticPreviewMode, range, customFrom, customTo, reloadNonce])

  return {
    report,
    siteState,
    forecast,
    suppliers,
    isLoading,
    error,
    errorStatus,
    range,
    setRange,
    customFrom,
    setCustomFrom,
    customTo,
    setCustomTo,
    retry,
  }
}
