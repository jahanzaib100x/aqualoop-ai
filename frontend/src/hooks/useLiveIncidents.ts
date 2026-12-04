import { useCallback, useEffect, useState } from 'react'
import { ApiRequestError } from '../services/apiClient'
import { getIncidents, resolveIncident } from '../services/aqualoopApi'
import type { IncidentManagerOut, IncidentResidentOut } from '../types/api'
import { useAuth } from './useAuthContext'

export type IncidentStatusFilter = 'all' | 'open' | 'resolved'

export interface LiveIncidentsState {
  incidents: (IncidentManagerOut | IncidentResidentOut)[]
  isLoading: boolean
  error: string | null
  errorStatus: number | null
  statusFilter: IncidentStatusFilter
  setStatusFilter: (status: IncidentStatusFilter) => void
  limit: number
  offset: number
  setOffset: (offset: number) => void
  retry: () => void
  resolving: boolean
  resolveError: string | null
  resolveSuccess: string | null
  submitResolution: (incidentId: string, note: string) => Promise<boolean>
  clearFeedback: () => void
}

export function useLiveIncidents(): LiveIncidentsState {
  const { activeSite, session, syntheticPreviewMode } = useAuth()
  const [incidents, setIncidents] = useState<(IncidentManagerOut | IncidentResidentOut)[]>([])
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [errorStatus, setErrorStatus] = useState<number | null>(null)
  const [statusFilter, setStatusFilterState] = useState<IncidentStatusFilter>('all')
  const [offset, setOffset] = useState(0)
  const limit = 20
  const [reloadNonce, setReloadNonce] = useState(0)

  const [resolving, setResolving] = useState(false)
  const [resolveError, setResolveError] = useState<string | null>(null)
  const [resolveSuccess, setResolveSuccess] = useState<string | null>(null)

  const setStatusFilter = useCallback((status: IncidentStatusFilter) => {
    setStatusFilterState(status)
    setOffset(0)
  }, [])

  const retry = useCallback(() => {
    setReloadNonce((n) => n + 1)
  }, [])

  const clearFeedback = useCallback(() => {
    setResolveError(null)
    setResolveSuccess(null)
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
        const res = await getIncidents(
          siteId,
          {
            status: statusFilter === 'all' ? undefined : statusFilter,
            limit,
            offset,
          },
          token,
        )
        if (cancelled) return
        setIncidents(res.incidents)
      } catch (err) {
        if (cancelled) return
        if (err instanceof ApiRequestError) {
          setErrorStatus(err.status)
          if (err.status === 401) {
            setError('Your session has expired (401). Please sign in again.')
          } else if (err.status === 403) {
            setError('You do not have permission to view incidents (403).')
          } else {
            setError(err.message)
          }
        } else {
          setError(err instanceof Error ? err.message : 'Failed to load incidents.')
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false)
        }
      }
    }

    void load()

    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void load()
      }
    }, 15_000)

    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [activeSite, session?.access_token, syntheticPreviewMode, statusFilter, offset, reloadNonce])

  const submitResolution = useCallback(
    async (incidentId: string, note: string): Promise<boolean> => {
      if (!activeSite || !session?.access_token || activeSite.role !== 'manager') {
        return false
      }
      setResolving(true)
      setResolveError(null)
      setResolveSuccess(null)
      try {
        await resolveIncident(activeSite.id, incidentId, { note }, session.access_token)
        setResolveSuccess('Incident resolved successfully.')
        setReloadNonce((n) => n + 1)
        return true
      } catch (err) {
        if (err instanceof ApiRequestError) {
          setResolveError(err.message)
        } else {
          setResolveError(
            err instanceof Error ? err.message : 'Failed to resolve incident.',
          )
        }
        return false
      } finally {
        setResolving(false)
      }
    },
    [activeSite, session],
  )

  return {
    incidents,
    isLoading,
    error,
    errorStatus,
    statusFilter,
    setStatusFilter,
    limit,
    offset,
    setOffset,
    retry,
    resolving,
    resolveError,
    resolveSuccess,
    submitResolution,
    clearFeedback,
  }
}
