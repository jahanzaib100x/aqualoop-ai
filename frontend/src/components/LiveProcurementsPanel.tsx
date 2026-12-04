import { useState } from 'react'
import { useAuth } from '../hooks/useAuthContext'
import { useLanguage } from '../hooks/useLanguageContext'
import {
  type ProcurementStatusFilter,
  useLiveProcurements,
} from '../hooks/useLiveProcurements'
import { formatPktTime } from '../utils/time'
import AppButton from './AppButton'
import StatusBadge from './StatusBadge'

export function LiveProcurementsPanel() {
  const { activeSite, syntheticPreviewMode, signOut } = useAuth()
  const { t } = useLanguage()
  const {
    procurements,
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
  } = useLiveProcurements()

  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [decisionNote, setDecisionNote] = useState('')
  const [pendingDecision, setPendingDecision] = useState<'approve' | 'reject' | null>(
    null,
  )

  if (syntheticPreviewMode) {
    return null
  }

  if (activeSite && activeSite.role !== 'manager') {
    return (
      <section
        aria-label="Live Procurements"
        className="mb-6 rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900"
      >
        403 — Procurement approvals are restricted to Manager accounts.
      </section>
    )
  }

  const selectedProcurement =
    procurements.find((p) => p.id === selectedId) ?? procurements[0] ?? null

  const handleConfirmDecision = async () => {
    if (!selectedProcurement || !pendingDecision) return
    const ok = await submitDecision(
      selectedProcurement.id,
      pendingDecision,
      decisionNote,
    )
    if (ok) {
      setDecisionNote('')
      setPendingDecision(null)
    }
  }

  return (
    <section
      aria-label="Live Procurements"
      className="mb-6 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-base font-semibold text-slate-900">
              {t('liveProcurements')}
            </h2>
            {activeSite && (
              <StatusBadge
                status={activeSite.mode === 'real' ? 'normal' : 'simulated'}
                label={activeSite.mode === 'real' ? 'Real Site' : 'Simulation Site'}
              />
            )}
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Manager-only · Fictional supplier intent · Timestamps in Asia/Karachi PKT
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {(
            ['all', 'draft', 'approved', 'rejected', 'superseded'] as ProcurementStatusFilter[]
          ).map((status) => (
            <button
              key={status}
              type="button"
              onClick={() => {
                setStatusFilter(status)
                clearFeedback()
              }}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium capitalize ${
                statusFilter === status
                  ? 'bg-slate-900 text-white'
                  : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              {status}
            </button>
          ))}
        </div>
      </div>

      {isLoading && (
        <div className="mt-4 space-y-2" aria-busy="true">
          <div className="h-14 animate-pulse rounded-xl bg-slate-100" />
          <div className="h-14 animate-pulse rounded-xl bg-slate-100" />
        </div>
      )}

      {!isLoading && error && (
        <div
          role="alert"
          className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800"
        >
          <span>{error}</span>
          {errorStatus === 401 ? (
            <AppButton variant="primary" onClick={() => void signOut()}>
              Sign in again
            </AppButton>
          ) : (
            <AppButton variant="secondary" onClick={retry}>
              Retry
            </AppButton>
          )}
        </div>
      )}

      {!isLoading && !error && comparison.length > 0 && (
        <div className="mt-4 rounded-xl border border-indigo-100 bg-indigo-50/50 p-3">
          <h3 className="text-xs font-semibold text-slate-900">
            Ranked Tanker Comparison for Projected Shortfall ({comparisonLiters} L) · Fictional Suppliers
          </h3>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            {comparison.map((opt, idx) => (
              <div
                key={opt.supplier_id}
                className="rounded-lg border border-slate-200 bg-white p-2.5 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-slate-900">
                    #{idx + 1} {opt.name}
                  </span>
                  <div className="flex items-center gap-1">
                    <StatusBadge
                      status={
                        opt.arrival_feasibility === 'feasible'
                          ? 'normal'
                          : opt.arrival_feasibility === 'too_late'
                            ? 'critical'
                            : 'muted'
                      }
                      label={opt.arrival_feasibility}
                    />
                    <StatusBadge status="muted" label="Fictional" />
                  </div>
                </div>
                <p className="mt-1 text-slate-700">
                  Order: <strong>{opt.order_liters} L</strong> · Est.{' '}
                  <strong>PKR {opt.estimated_cost_pkr}</strong> · Lead: {opt.lead_hours}h
                </p>
                <p className="mt-0.5 text-[11px] text-slate-500">{opt.ranking_reason}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {!isLoading && !error && suppliers.length > 0 && (
        <div className="mt-4 rounded-xl border border-slate-100 bg-slate-50 p-3">
          <h3 className="text-xs font-semibold text-slate-800">
            Fictional Tanker Suppliers ({suppliers.length})
          </h3>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            {suppliers.map((sup) => (
              <div
                key={sup.id}
                className="rounded-lg border border-slate-200 bg-white p-2.5 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-900">{sup.name}</span>
                  <StatusBadge status="muted" label="Fictional" />
                </div>
                <p className="mt-1 text-slate-600">
                  PKR {sup.price_pkr_per_liter}/L · {sup.min_liters}–{sup.max_liters} L · Lead:{' '}
                  {sup.lead_hours}h · Fee: PKR {sup.delivery_fee_pkr}
                </p>
              </div>
            ))}
          </div>
        </div>
      )}

      {!isLoading && !error && procurements.length === 0 && (
        <p className="mt-4 text-sm text-slate-500">
          No procurement records found for the selected filter.
        </p>
      )}

      {!isLoading && !error && procurements.length > 0 && (
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <div className="space-y-2">
            {procurements.map((proc) => (
              <button
                key={proc.id}
                type="button"
                onClick={() => {
                  setSelectedId(proc.id)
                  setPendingDecision(null)
                  clearFeedback()
                }}
                className={`w-full rounded-xl border p-3 text-left transition ${
                  selectedProcurement?.id === proc.id
                    ? 'border-slate-900 bg-slate-50'
                    : 'border-slate-200 hover:bg-slate-50'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-slate-900">
                    {proc.supplier_name ? `${proc.supplier_name} · ` : ''}
                    {proc.liters} L · PKR {proc.estimated_cost_pkr}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <StatusBadge
                      status={
                        proc.arrival_feasibility === 'feasible'
                          ? 'normal'
                          : proc.arrival_feasibility === 'too_late'
                            ? 'critical'
                            : 'muted'
                      }
                      label={proc.arrival_feasibility}
                    />
                    <StatusBadge
                      status={
                        proc.status === 'approved'
                          ? 'normal'
                          : proc.status === 'rejected'
                            ? 'critical'
                            : proc.status === 'draft'
                              ? 'warning'
                              : 'muted'
                      }
                      label={proc.status}
                    />
                  </div>
                </div>
                <p className="mt-1 text-xs text-slate-500">
                  Created: {formatPktTime(proc.created_at)}
                </p>
              </button>
            ))}

            <div className="flex items-center justify-between pt-2">
              <AppButton
                variant="secondary"
                disabled={offset === 0}
                onClick={() => setOffset(Math.max(0, offset - limit))}
              >
                Previous
              </AppButton>
              <span className="text-xs text-slate-500">
                Showing {offset + 1}–{offset + procurements.length}
              </span>
              <AppButton
                variant="secondary"
                disabled={procurements.length < limit}
                onClick={() => setOffset(offset + limit)}
              >
                Next
              </AppButton>
            </div>
          </div>

          {selectedProcurement && (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
              <h3 className="text-sm font-semibold text-slate-900">
                Procurement Details
              </h3>
              <dl className="mt-3 space-y-1.5 text-xs text-slate-600">
                <div>
                  <dt className="inline font-medium text-slate-800">ID: </dt>
                  <dd className="inline font-mono">{selectedProcurement.id}</dd>
                </div>
                <div>
                  <dt className="inline font-medium text-slate-800">Volume: </dt>
                  <dd className="inline">{selectedProcurement.liters} L</dd>
                </div>
                <div>
                  <dt className="inline font-medium text-slate-800">
                    Estimated Cost:{' '}
                  </dt>
                  <dd className="inline">
                    PKR {selectedProcurement.estimated_cost_pkr}
                  </dd>
                </div>
                <div>
                  <dt className="inline font-medium text-slate-800">
                    Shortfall Snapshot:{' '}
                  </dt>
                  <dd className="inline">
                    {selectedProcurement.shortfall_snapshot_liters} L
                  </dd>
                </div>
                <div>
                  <dt className="inline font-medium text-slate-800">Status: </dt>
                  <dd className="inline">{selectedProcurement.status}</dd>
                </div>
                <div>
                  <dt className="inline font-medium text-slate-800">Created: </dt>
                  <dd className="inline">
                    {formatPktTime(selectedProcurement.created_at)}
                  </dd>
                </div>
                {selectedProcurement.approved_at && (
                  <div>
                    <dt className="inline font-medium text-slate-800">
                      Decision At:{' '}
                    </dt>
                    <dd className="inline">
                      {formatPktTime(selectedProcurement.approved_at)}
                    </dd>
                  </div>
                )}
                {selectedProcurement.rationale && (
                  <div>
                    <dt className="inline font-medium text-slate-800">
                      Rationale:{' '}
                    </dt>
                    <dd className="inline">{selectedProcurement.rationale}</dd>
                  </div>
                )}
                {selectedProcurement.decision_note && (
                  <div>
                    <dt className="inline font-medium text-slate-800">
                      Decision Note:{' '}
                    </dt>
                    <dd className="inline">{selectedProcurement.decision_note}</dd>
                  </div>
                )}
              </dl>

              {decisionSuccess && (
                <div className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 p-2.5 text-xs text-emerald-800">
                  {decisionSuccess}
                </div>
              )}
              {decisionError && (
                <div className="mt-3 rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-xs text-rose-800">
                  {decisionError}
                </div>
              )}

              {selectedProcurement.status === 'draft' && (
                <div className="mt-4 border-t border-slate-200 pt-3">
                  <label className="block text-xs font-medium text-slate-700">
                    Decision Note (optional)
                    <textarea
                      rows={2}
                      value={decisionNote}
                      onChange={(e) => setDecisionNote(e.target.value)}
                      placeholder="Add manager approval or rejection note..."
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-white p-2 text-xs text-slate-900"
                    />
                  </label>

                  {!pendingDecision ? (
                    <div className="mt-2 flex flex-wrap gap-2">
                      <AppButton
                        variant="primary"
                        disabled={deciding}
                        onClick={() => setPendingDecision('approve')}
                      >
                        Approve
                      </AppButton>
                      <AppButton
                        variant="secondary"
                        disabled={deciding}
                        onClick={() => setPendingDecision('reject')}
                      >
                        Reject
                      </AppButton>
                    </div>
                  ) : (
                    <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 p-2.5">
                      <span className="text-xs font-medium text-amber-900">
                        Confirm {pendingDecision} decision?
                      </span>
                      <AppButton
                        variant="primary"
                        disabled={deciding}
                        onClick={() => void handleConfirmDecision()}
                      >
                        {deciding ? 'Submitting...' : `Confirm ${pendingDecision}`}
                      </AppButton>
                      <AppButton
                        variant="secondary"
                        disabled={deciding}
                        onClick={() => setPendingDecision(null)}
                      >
                        Cancel
                      </AppButton>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  )
}
