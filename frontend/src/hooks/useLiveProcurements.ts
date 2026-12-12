import { useCallback, useEffect, useMemo, useState } from 'react'
import { ApiRequestError } from '../services/apiClient'
import {
  decideProcurement,
  getProcurements,
  getSiteForecast,
  getSuppliers,
} from '../services/aqualoopApi'
import type {
  ProcurementOut,
  SupplierComparisonOut,
  SupplierOut,
} from '../types/api'
import { useAuth } from './useAuthContext'

export type ProcurementStatusFilter =
  | 'all'
  | 'draft'
  | 'approved'
  | 'rejected'
  | 'superseded'

export interface LiveProcurementsState {
  procurements: ProcurementOut[]
  totalFilteredCount: number
  statusCounts: Record<ProcurementStatusFilter, number>
  suppliers: SupplierOut[]
  comparison: SupplierComparisonOut[]
  comparisonLiters: number | null
  isLoading: boolean
  error: string | null
  errorStatus: number | null
  statusFilter: ProcurementStatusFilter
  setStatusFilter: (status: ProcurementStatusFilter) => void
  limit: number
  offset: number
  setOffset: (offset: number) => void
  retry: () => void
  deciding: boolean
  decisionError: string | null
  decisionSuccess: string | null
  submitDecision: (
    procurementId: string,
    decision: 'approve' | 'reject',
    note?: string,
  ) => Promise<boolean>
  clearFeedback: () => void
}

export function useLiveProcurements(): LiveProcurementsState {
  const { activeSite, session, syntheticPreviewMode } = useAuth()
  const [allProcurements, setAllProcurements] = useState<ProcurementOut[]>([])
  const [suppliers, setSuppliers] = useState<SupplierOut[]>([])
  const [comparison, setComparison] = useState<SupplierComparisonOut[]>([])
  const [comparisonLiters, setComparisonLiters] = useState<number | null>(null)
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [errorStatus, setErrorStatus] = useState<number | null>(null)
  const [statusFilter, setStatusFilterState] =
    useState<ProcurementStatusFilter>('all')
  const [offset, setOffset] = useState(0)
  const limit = 20
  const [reloadNonce, setReloadNonce] = useState(0)

  const [deciding, setDeciding] = useState(false)
  const [decisionError, setDecisionError] = useState<string | null>(null)
  const [decisionSuccess, setDecisionSuccess] = useState<string | null>(null)

  const setStatusFilter = useCallback((status: ProcurementStatusFilter) => {
    setStatusFilterState(status)
    setOffset(0)
  }, [])

  const retry = useCallback(() => {
    setReloadNonce((n) => n + 1)
  }, [])

  const clearFeedback = useCallback(() => {
    setDecisionError(null)
    setDecisionSuccess(null)
  }, [])

  useEffect(() => {
    if (
      syntheticPreviewMode ||
      !activeSite ||
      !session?.access_token ||
      activeSite.role !== 'manager'
    ) {
      setAllProcurements([])
      setSuppliers([])
      setComparison([])
      setComparisonLiters(null)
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
        const [res, fcRes] = await Promise.all([
          getProcurements(
            siteId,
            {
              limit: 200,
              offset: 0,
            },
            token,
          ),
          getSiteForecast(siteId, undefined, token).catch(() => null),
        ])
        const shortfall =
          fcRes && fcRes.shortfall_liters !== null && fcRes.shortfall_liters > 0
            ? fcRes.shortfall_liters
            : undefined
        const supRes = await getSuppliers(siteId, shortfall, token)
        if (cancelled) return
        setAllProcurements(res.procurements)
        setSuppliers(supRes.suppliers)
        setComparison(supRes.comparison ?? [])
        setComparisonLiters(shortfall ?? null)
      } catch (err) {
        if (cancelled) return
        if (err instanceof ApiRequestError) {
          setErrorStatus(err.status)
          if (err.status === 401) {
            setError('Your session has expired. Please sign in again.')
          } else if (err.status === 403) {
            setError('Manager access is required to manage tanker requests.')
          } else {
            setError(err.message)
          }
        } else {
          setError(
            err instanceof Error ? err.message : 'Failed to load procurements.',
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

  const statusCounts = useMemo<Record<ProcurementStatusFilter, number>>(() => {
    const counts: Record<ProcurementStatusFilter, number> = {
      all: allProcurements.length,
      draft: 0,
      approved: 0,
      rejected: 0,
      superseded: 0,
    }
    for (const item of allProcurements) {
      if (item.status in counts) {
        counts[item.status] += 1
      }
    }
    return counts
  }, [allProcurements])

  const filteredProcurements = useMemo(() => {
    if (statusFilter === 'all') return allProcurements
    return allProcurements.filter((p) => p.status === statusFilter)
  }, [allProcurements, statusFilter])

  const pagedProcurements = useMemo(
    () => filteredProcurements.slice(offset, offset + limit),
    [filteredProcurements, offset, limit],
  )

  const submitDecision = useCallback(
    async (
      procurementId: string,
      decision: 'approve' | 'reject',
      note?: string,
    ): Promise<boolean> => {
      if (!activeSite || !session?.access_token || activeSite.role !== 'manager') {
        return false
      }
      setDeciding(true)
      setDecisionError(null)
      setDecisionSuccess(null)
      try {
        await decideProcurement(
          activeSite.id,
          procurementId,
          {
            decision,
            note: note?.trim() ? note.trim() : null,
          },
          session.access_token,
        )
        setDecisionSuccess(
          decision === 'approve'
            ? 'Procurement approved (manager intent recorded — no automatic external order placed).'
            : 'Procurement rejected.',
        )
        setReloadNonce((n) => n + 1)
        return true
      } catch (err) {
        if (err instanceof ApiRequestError) {
          setDecisionError(err.message)
        } else {
          setDecisionError(
            err instanceof Error ? err.message : 'Failed to submit decision.',
          )
        }
        return false
      } finally {
        setDeciding(false)
      }
    },
    [activeSite, session],
  )

  return {
    procurements: pagedProcurements,
    totalFilteredCount: filteredProcurements.length,
    statusCounts,
    suppliers,
    comparison,
    comparisonLiters,
    isLoading,
    error,
    errorStatus,
    statusFilter,
    setStatusFilter,
    limit,
    offset,
    setOffset,
    retry,
    deciding,
    decisionError,
    decisionSuccess,
    submitDecision,
    clearFeedback,
  }
}
