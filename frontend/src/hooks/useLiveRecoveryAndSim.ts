import { useCallback, useEffect, useState } from 'react'
import { ApiRequestError } from '../services/apiClient'
import { getRecoveryRuns, triggerSimulationEvent } from '../services/aqualoopApi'
import type {
  RecoveryRunOut,
  SimulationEventRequest,
  SimulationEventResponse,
} from '../types/api'
import { useAuth } from './useAuthContext'

export type SimulationEventType = SimulationEventRequest['type']

export interface LiveRecoveryAndSimState {
  recoveryRuns: RecoveryRunOut[]
  isLoading: boolean
  error: string | null
  errorStatus: number | null
  limit: number
  offset: number
  setOffset: (offset: number) => void
  retry: () => void
  triggering: boolean
  simError: string | null
  simResult: SimulationEventResponse | null
  submitSimulationEvent: (payload: SimulationEventRequest) => Promise<boolean>
}

export function useLiveRecoveryAndSim(): LiveRecoveryAndSimState {
  const { activeSite, session, syntheticPreviewMode } = useAuth()
  const [recoveryRuns, setRecoveryRuns] = useState<RecoveryRunOut[]>([])
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [errorStatus, setErrorStatus] = useState<number | null>(null)
  const [offset, setOffset] = useState(0)
  const limit = 20
  const [reloadNonce, setReloadNonce] = useState(0)

  const [triggering, setTriggering] = useState(false)
  const [simError, setSimError] = useState<string | null>(null)
  const [simResult, setSimResult] = useState<SimulationEventResponse | null>(null)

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
        const res = await getRecoveryRuns(siteId, { limit, offset }, token)
        if (cancelled) return
        setRecoveryRuns(res.recovery_runs)
      } catch (err) {
        if (cancelled) return
        if (err instanceof ApiRequestError) {
          setErrorStatus(err.status)
          if (err.status === 401) {
            setError('Your session has expired (401). Please sign in again.')
          } else if (err.status === 403) {
            setError('You do not have permission to view recovery runs (403).')
          } else {
            setError(err.message)
          }
        } else {
          setError(
            err instanceof Error ? err.message : 'Failed to load recovery runs.',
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
  }, [activeSite, session?.access_token, syntheticPreviewMode, offset, reloadNonce])

  const submitSimulationEvent = useCallback(
    async (payload: SimulationEventRequest): Promise<boolean> => {
      if (
        !activeSite ||
        !session?.access_token ||
        activeSite.role !== 'manager' ||
        activeSite.mode !== 'simulation'
      ) {
        return false
      }
      setTriggering(true)
      setSimError(null)
      try {
        const res = await triggerSimulationEvent(
          activeSite.id,
          payload,
          session.access_token,
        )
        setSimResult(res)
        setReloadNonce((n) => n + 1)
        return true
      } catch (err) {
        if (err instanceof ApiRequestError) {
          setSimError(err.message)
        } else {
          setSimError(
            err instanceof Error ? err.message : 'Failed to trigger simulation event.',
          )
        }
        return false
      } finally {
        setTriggering(false)
      }
    },
    [activeSite, session],
  )

  return {
    recoveryRuns,
    isLoading,
    error,
    errorStatus,
    limit,
    offset,
    setOffset,
    retry,
    triggering,
    simError,
    simResult,
    submitSimulationEvent,
  }
}
