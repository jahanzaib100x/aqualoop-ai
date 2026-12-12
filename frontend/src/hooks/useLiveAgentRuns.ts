import { useCallback, useEffect, useState } from 'react'
import { ApiRequestError } from '../services/apiClient'
import {
  createAgentRun,
  getAgentRunDetail,
  getAgentRuns,
} from '../services/aqualoopApi'
import type {
  AgentActionOut,
  AgentRunCreateRequest,
  AgentRunOut,
} from '../types/api'
import { humanizeLabel } from '../utils/humanize'
import { useAuth } from './useAuthContext'

export type AgentTrigger = AgentRunCreateRequest['trigger']

export interface LiveAgentRunsState {
  runs: AgentRunOut[]
  selectedRun: AgentRunOut | null
  selectedActions: AgentActionOut[]
  isLoading: boolean
  detailLoading: boolean
  error: string | null
  errorStatus: number | null
  limit: number
  offset: number
  setOffset: (offset: number) => void
  retry: () => void
  selectRun: (runId: string) => Promise<void>
  creating: boolean
  createError: string | null
  createSuccess: string | null
  triggerRun: (trigger: AgentTrigger) => Promise<boolean>
}

export function useLiveAgentRuns(): LiveAgentRunsState {
  const { activeSite, session, syntheticPreviewMode } = useAuth()
  const [runs, setRuns] = useState<AgentRunOut[]>([])
  const [selectedRun, setSelectedRun] = useState<AgentRunOut | null>(null)
  const [selectedActions, setSelectedActions] = useState<AgentActionOut[]>([])
  const [isLoading, setIsLoading] = useState(false)
  const [detailLoading, setDetailLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [errorStatus, setErrorStatus] = useState<number | null>(null)
  const [offset, setOffset] = useState(0)
  const limit = 20
  const [reloadNonce, setReloadNonce] = useState(0)

  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)
  const [createSuccess, setCreateSuccess] = useState<string | null>(null)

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
      setRuns([])
      setSelectedRun(null)
      setSelectedActions([])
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
        const res = await getAgentRuns(siteId, { limit, offset }, token)
        if (cancelled) return
        setRuns(res.runs)
        if (res.runs.length === 0) {
          setSelectedRun(null)
          setSelectedActions([])
        } else {
          const newest = res.runs[0]
          setSelectedRun((prev) => {
            if (prev && prev.site_id === siteId) return prev
            setSelectedActions([])
            setCreateError(null)
            setCreateSuccess(null)
            void getAgentRunDetail(siteId, newest.id, token)
              .then((detail) => {
                if (!cancelled) {
                  setSelectedRun(detail.run)
                  setSelectedActions(detail.actions)
                }
              })
              .catch(() => {
                // Keep list usable even if detail auto-load fails
              })
            return newest
          })
        }
      } catch (err) {
        if (cancelled) return
        if (err instanceof ApiRequestError) {
          setErrorStatus(err.status)
          if (err.status === 401) {
            setError('Your session has expired. Please sign in again.')
          } else if (err.status === 403) {
            setError('Manager access is required to view AI operations.')
          } else {
            setError(err.message)
          }
        } else {
          setError(
            err instanceof Error ? err.message : 'Failed to load agent runs.',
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

  const selectRun = useCallback(
    async (runId: string) => {
      if (!activeSite || !session?.access_token || activeSite.role !== 'manager') {
        return
      }
      setDetailLoading(true)
      try {
        const detail = await getAgentRunDetail(
          activeSite.id,
          runId,
          session.access_token,
        )
        setSelectedRun(detail.run)
        setSelectedActions(detail.actions)
      } catch (err) {
        if (err instanceof ApiRequestError) {
          setError(err.message)
          setErrorStatus(err.status)
        }
      } finally {
        setDetailLoading(false)
      }
    },
    [activeSite, session],
  )

  const triggerRun = useCallback(
    async (trigger: AgentTrigger): Promise<boolean> => {
      if (!activeSite || !session?.access_token || activeSite.role !== 'manager') {
        return false
      }
      setCreating(true)
      setCreateError(null)
      setCreateSuccess(null)
      try {
        const idempotencyKey =
          typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
            ? crypto.randomUUID()
            : `run-${Date.now()}`
        const res = await createAgentRun(
          activeSite.id,
          { idempotency_key: idempotencyKey, trigger },
          session.access_token,
        )
        setSelectedRun(res.run)
        setSelectedActions(res.actions)
        setCreateSuccess(
          `${humanizeLabel(trigger)} check ${humanizeLabel(res.run.status).toLowerCase()} (${res.run.tool_calls_count} ${res.run.tool_calls_count === 1 ? 'step' : 'steps'} completed).`,
        )
        setReloadNonce((n) => n + 1)
        return true
      } catch (err) {
        if (err instanceof ApiRequestError) {
          setCreateError(err.message)
        } else {
          setCreateError(
            err instanceof Error ? err.message : 'Failed to create agent run.',
          )
        }
        return false
      } finally {
        setCreating(false)
      }
    },
    [activeSite, session],
  )

  return {
    runs,
    selectedRun,
    selectedActions,
    isLoading,
    detailLoading,
    error,
    errorStatus,
    limit,
    offset,
    setOffset,
    retry,
    selectRun,
    creating,
    createError,
    createSuccess,
    triggerRun,
  }
}
