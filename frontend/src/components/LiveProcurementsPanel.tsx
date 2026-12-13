import { useEffect, useState } from 'react'
import { useAuth } from '../hooks/useAuthContext'
import { useLanguage } from '../hooks/useLanguageContext'
import {
  type ProcurementStatusFilter,
  useLiveProcurements,
} from '../hooks/useLiveProcurements'
import { useVoiceActionListener } from '../hooks/useVoiceActionListener'
import { humanizeLabel } from '../utils/humanize'
import { DIGITAL_TWIN_SUBTITLE } from '../utils/siteSelection'
import {
  ISLAMABAD_CONTINGENCY_TANKERS,
  useTelemetryCalibration,
} from '../utils/telemetryCalibration'
import { formatPktTime } from '../utils/time'
import AppButton from './AppButton'
import { ManagerAccessOnlyCard } from './ManagerAccessOnlyCard'
import StatusBadge from './StatusBadge'

function formatPkr(amount: number): string {
  return `PKR ${Number(amount).toLocaleString('en-US')}`
}

function formatLiters(liters: number): string {
  return `${Number(liters).toLocaleString('en-US')} L`
}

const STATUS_TABS: { key: ProcurementStatusFilter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'draft', label: 'Pending Approval' },
  { key: 'approved', label: 'Approved' },
  { key: 'rejected', label: 'Rejected' },
  { key: 'superseded', label: 'Replaced' },
]

export function LiveProcurementsPanel() {
  const { activeSite, syntheticPreviewMode, signOut } = useAuth()
  const { t } = useLanguage()
  const { profile: calibrationProfile } = useTelemetryCalibration()
  const {
    procurements,
    totalFilteredCount,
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
  } = useLiveProcurements()

  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [decisionNote, setDecisionNote] = useState('')
  const [pendingDecision, setPendingDecision] = useState<'approve' | 'reject' | null>(
    null,
  )
  const [contingencyIntent, setContingencyIntent] = useState<'pending' | 'approved' | 'rejected'>(
    'pending',
  )

  useEffect(() => {
    setContingencyIntent('pending')
  }, [calibrationProfile?.id, activeSite?.id])

  useVoiceActionListener(
    {
      APPROVE_PROCUREMENT_REQUEST: (params) => {
        setStatusFilter('approved')
        setSelectedId(params?.procurement_id ?? null)
        setPendingDecision(null)
        setDecisionNote('')
        clearFeedback()
        retry()
      },
      FILTER_SUPPLY_STATUS: (params) => {
        const rawStatus = (params?.status ?? params?.option ?? '').trim() as ProcurementStatusFilter
        const validStatuses = STATUS_TABS.map((t) => t.key)
        if (validStatuses.includes(rawStatus)) {
          setStatusFilter(rawStatus)
          setSelectedId(null)
          setPendingDecision(null)
          clearFeedback()
        }
      },
      REFRESH_DATA: () => {
        retry()
      },
    },
    !syntheticPreviewMode && (!activeSite || activeSite.role === 'manager'),
  )

  if (syntheticPreviewMode) {
    return null
  }

  if (activeSite && activeSite.role !== 'manager') {
    return (
      <ManagerAccessOnlyCard
        sectionName="Supply & Tankers"
        description="Operations Managers compare water tanker suppliers and approve or reject tanker purchase requests here. Household User accounts can check water availability and recovery updates on Overview."
      />
    )
  }

  const selectedIndex = procurements.findIndex((p) => p.id === selectedId)
  const effectiveIndex = selectedIndex >= 0 ? selectedIndex : 0
  const selectedProcurement = procurements[effectiveIndex] ?? null

  const hasPrevPage = offset > 0
  const hasNextPage = offset + procurements.length < totalFilteredCount
  const showPagination = hasPrevPage || hasNextPage

  const handleTabChange = (nextStatus: ProcurementStatusFilter) => {
    setStatusFilter(nextStatus)
    setSelectedId(null)
    setPendingDecision(null)
    clearFeedback()
  }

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

  const activeTabLabel =
    STATUS_TABS.find((tab) => tab.key === statusFilter)?.label ?? 'Selected'

  const showIslamabadContingency = Boolean(
    calibrationProfile?.id === 'low_reserve_delay' &&
      activeSite?.mode === 'real' &&
      statusCounts.draft === 0,
  )

  const primaryContingency = ISLAMABAD_CONTINGENCY_TANKERS[0]

  return (
    <section
      aria-label="Live Procurements"
      className="mb-6 overflow-x-hidden rounded-2xl border border-slate-200 bg-white p-4 sm:p-6 shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-bold text-slate-900">
              {t('liveProcurements')}
            </h2>
            {activeSite && (
              <StatusBadge
                status={activeSite.mode === 'real' ? 'normal' : 'simulated'}
                label={
                  activeSite.mode === 'real'
                    ? 'Live Physical Prototype'
                    : 'Lab-Tested Simulation'
                }
              />
            )}
          </div>
          <p className="mt-1 text-xs text-slate-500">
            {activeSite?.mode === 'simulation'
              ? DIGITAL_TWIN_SUBTITLE
              : 'Operations Manager approvals record purchase intent only (no automatic external ordering) · Asia/Karachi (PKT)'}
          </p>
        </div>

        <AppButton variant="secondary" onClick={retry}>
          Refresh
        </AppButton>
      </div>

      {/* Status Filter Tabs with Accurate Live Counts */}
      <div
        role="tablist"
        aria-label="Filter tanker requests by status"
        className="mt-4 flex flex-wrap items-center gap-2"
      >
        {STATUS_TABS.map((tab) => {
          const isActive = statusFilter === tab.key
          const count = statusCounts[tab.key]
          return (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => handleTabChange(tab.key)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition cursor-pointer ${
                isActive
                  ? 'bg-slate-900 text-white shadow-2xs'
                  : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <span>{tab.label}</span>
              <span
                className={`rounded-full px-1.5 py-0.5 text-[11px] font-bold tabular-nums ${
                  isActive
                    ? 'bg-white/20 text-white'
                    : 'bg-slate-100 text-slate-600'
                }`}
              >
                {count}
              </span>
            </button>
          )
        })}
      </div>

      {isLoading && (
        <div className="mt-5 space-y-3" aria-busy="true">
          <div className="h-24 animate-pulse rounded-xl bg-slate-100" />
          <div className="h-24 animate-pulse rounded-xl bg-slate-100" />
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
              Sign In Again
            </AppButton>
          ) : (
            <AppButton variant="secondary" onClick={retry}>
              Retry
            </AppButton>
          )}
        </div>
      )}

      {/* Calibrated Low-Reserve + Supply Delay Islamabad Tanker Contingency (only when no live backend draft exists) */}
      {!isLoading && !error && showIslamabadContingency && primaryContingency && (
        <div
          aria-label="Islamabad Tanker Contingency Briefing"
          className="mt-5 rounded-2xl border border-amber-300/90 bg-gradient-to-br from-amber-50/90 via-white to-sky-50/70 p-4 sm:p-5 shadow-2xs"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge status="warning" label="Low Reserve · Supply Delay" />
                <StatusBadge
                  status={
                    contingencyIntent === 'approved'
                      ? 'normal'
                      : contingencyIntent === 'rejected'
                        ? 'critical'
                        : 'info'
                  }
                  label={
                    contingencyIntent === 'approved'
                      ? 'Contingency Intent Recorded'
                      : contingencyIntent === 'rejected'
                        ? 'Contingency Deferred'
                        : 'Pending Manager Review'
                  }
                />
              </div>
              <h3 className="mt-2 text-base sm:text-lg font-bold text-slate-900 break-words">
                {primaryContingency.supplierName} — {primaryContingency.serviceArea}
              </h3>
              <p className="mt-1 text-xs sm:text-sm leading-relaxed text-slate-600">
                Freshwater reserve fell to{' '}
                <strong className="text-slate-900">138 mL (17.3% of 800 mL)</strong> during an
                unconfirmed municipal supply delay while Pump 2 (Filtered Transfer) finishes
                replenishing the Recycled Water Tank (318 mL · 39.8%) to sustain non-potable Reuse
                Output.
              </p>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-1 min-[420px]:grid-cols-3 gap-3">
            <div className="rounded-xl border border-slate-200 bg-white p-3.5">
              <p className="text-xs text-slate-500">Recommended Bowser</p>
              <p className="mt-1 font-sans text-base sm:text-lg font-bold text-slate-900 tabular-nums">
                {formatLiters(primaryContingency.orderLiters)}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-3.5">
              <p className="text-xs text-slate-500">Estimated Cost</p>
              <p className="mt-1 font-sans text-base sm:text-lg font-bold text-slate-900 tabular-nums">
                {formatPkr(primaryContingency.estimatedCostPkr)}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-3.5">
              <p className="text-xs text-slate-500">Dispatch ETA</p>
              <p className="mt-1 font-sans text-base sm:text-lg font-bold text-emerald-700 tabular-nums">
                {primaryContingency.leadHours}h · Feasible
              </p>
            </div>
          </div>

          <div className="mt-3 rounded-xl border border-slate-200 bg-white p-3.5 text-xs sm:text-sm text-slate-700">
            <p className="font-semibold text-slate-900">Ranked Islamabad Tanker Options</p>
            <div className="mt-2 grid gap-2.5 sm:grid-cols-2">
              {ISLAMABAD_CONTINGENCY_TANKERS.map((opt, idx) => (
                <div
                  key={opt.id}
                  className="rounded-lg border border-slate-200/90 bg-slate-50/75 p-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <span className="text-xs font-bold text-indigo-700">Option #{idx + 1}</span>
                    <StatusBadge status="normal" label="Feasible" />
                  </div>
                  <p className="mt-1 text-sm font-bold text-slate-900">{opt.supplierName}</p>
                  <p className="text-xs text-slate-600">{opt.serviceArea}</p>
                  <p className="mt-1.5 text-xs font-semibold text-slate-900 tabular-nums">
                    {formatPkr(opt.estimatedCostPkr)} · {formatLiters(opt.orderLiters)} ·{' '}
                    {opt.leadHours}h ETA
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-slate-500">{opt.rationale}</p>
                </div>
              ))}
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-2.5 border-t border-amber-200/80 pt-3.5">
            <span className="text-xs text-slate-600">
              Planning intent only · No external tanker order or payment is placed automatically.
            </span>
            <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
              <AppButton
                variant="primary"
                onClick={() => setContingencyIntent('approved')}
                className="flex-1 sm:flex-none min-h-[40px] sm:min-h-0 justify-center"
              >
                {contingencyIntent === 'approved' ? 'Intent Recorded' : 'Stage Contingency Intent'}
              </AppButton>
              {contingencyIntent !== 'pending' ? (
                <AppButton
                  variant="secondary"
                  onClick={() => setContingencyIntent('pending')}
                  className="flex-1 sm:flex-none min-h-[40px] sm:min-h-0 justify-center"
                >
                  Reset Status
                </AppButton>
              ) : (
                <AppButton
                  variant="secondary"
                  onClick={() => setContingencyIntent('rejected')}
                  className="flex-1 sm:flex-none min-h-[40px] sm:min-h-0 justify-center"
                >
                  Defer
                </AppButton>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Primary Filtered Tanker Order Requests Queue (immediately below filter tabs) */}
      {!isLoading && !error && (
        <div className="mt-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-slate-900">
              {statusFilter === 'all'
                ? `All Tanker Requests (${totalFilteredCount})`
                : `${activeTabLabel} Requests (${totalFilteredCount})`}
            </h3>
          </div>

          {procurements.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50 px-6 py-8 text-center">
              <p className="text-sm font-semibold text-slate-700">
                {statusFilter === 'all'
                  ? 'No tanker order requests yet.'
                  : `No ${activeTabLabel.toLowerCase()} tanker requests.`}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {statusFilter === 'all'
                  ? 'When water reserves drop below threshold, AI Operations can draft a supplier request for operations manager approval.'
                  : 'Switch to another status tab above to view requests in other states.'}
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
              {/* Request Detail Hero Card */}
              {selectedProcurement && (
                <div className="lg:col-span-7 rounded-2xl border border-slate-200 bg-slate-50/70 p-5 sm:p-6 space-y-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                        Tanker Request #{offset + effectiveIndex + 1}
                      </p>
                      <h4 className="mt-0.5 text-lg font-bold text-slate-900">
                        {selectedProcurement.supplier_name ?? 'Tanker Supplier'}
                      </h4>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <StatusBadge
                        status={
                          selectedProcurement.arrival_feasibility === 'feasible'
                            ? 'normal'
                            : selectedProcurement.arrival_feasibility === 'too_late'
                              ? 'critical'
                              : 'muted'
                        }
                        label={humanizeLabel(selectedProcurement.arrival_feasibility)}
                      />
                      <StatusBadge
                        status={
                          selectedProcurement.status === 'approved'
                            ? 'normal'
                            : selectedProcurement.status === 'rejected'
                              ? 'critical'
                              : selectedProcurement.status === 'draft'
                                ? 'warning'
                                : 'muted'
                        }
                        label={humanizeLabel(selectedProcurement.status)}
                      />
                    </div>
                  </div>

                  {/* Key Numbers */}
                  <div className="grid gap-3 sm:grid-cols-3">
                    <div className="rounded-xl border border-slate-200 bg-white p-3.5">
                      <p className="text-xs text-slate-500">Order Volume</p>
                      <p className="mt-1 font-sans text-lg font-bold text-slate-900 tabular-nums">
                        {formatLiters(selectedProcurement.liters)}
                      </p>
                    </div>
                    <div className="rounded-xl border border-slate-200 bg-white p-3.5">
                      <p className="text-xs text-slate-500">Estimated Cost</p>
                      <p className="mt-1 font-sans text-lg font-bold text-slate-900 tabular-nums">
                        {formatPkr(selectedProcurement.estimated_cost_pkr)}
                      </p>
                    </div>
                    <div className="rounded-xl border border-slate-200 bg-white p-3.5">
                      <p className="text-xs text-slate-500">Projected Shortfall</p>
                      <p className="mt-1 font-sans text-lg font-bold text-slate-900 tabular-nums">
                        {formatLiters(selectedProcurement.shortfall_snapshot_liters)}
                      </p>
                    </div>
                  </div>

                  {selectedProcurement.rationale && (
                    <div className="rounded-xl border border-slate-200 bg-white p-4">
                      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                        Recommendation Rationale
                      </p>
                      <p className="mt-1.5 text-sm leading-relaxed text-slate-800">
                        {selectedProcurement.rationale}
                      </p>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                    <span>Created: {formatPktTime(selectedProcurement.created_at)}</span>
                    {selectedProcurement.approved_at && (
                      <span>Decision: {formatPktTime(selectedProcurement.approved_at)}</span>
                    )}
                  </div>

                  {selectedProcurement.decision_note && (
                    <div className="rounded-xl border border-slate-200 bg-white p-3.5 text-sm text-slate-700">
                      <span className="font-semibold text-slate-900">Operations Manager Note: </span>
                      {selectedProcurement.decision_note}
                    </div>
                  )}

                  {decisionSuccess && (
                    <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
                      {decisionSuccess}
                    </div>
                  )}
                  {decisionError && (
                    <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
                      {decisionError}
                    </div>
                  )}

                  {selectedProcurement.status === 'draft' && (
                    <div className="border-t border-slate-200 pt-4">
                      <label className="block text-sm font-semibold text-slate-800">
                        Operations Manager Decision Note (Optional)
                        <textarea
                          rows={2}
                          value={decisionNote}
                          onChange={(e) => setDecisionNote(e.target.value)}
                          placeholder="Add an approval or rejection note..."
                          className="mt-2 w-full rounded-xl border border-slate-200 bg-white p-3 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
                        />
                      </label>

                      {!pendingDecision ? (
                        <div className="mt-3 flex flex-wrap gap-2">
                          <AppButton
                            variant="primary"
                            disabled={deciding}
                            onClick={() => setPendingDecision('approve')}
                          >
                            Approve Request
                          </AppButton>
                          <AppButton
                            variant="secondary"
                            disabled={deciding}
                            onClick={() => setPendingDecision('reject')}
                          >
                            Reject Request
                          </AppButton>
                        </div>
                      ) : (
                        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3">
                          <span className="text-sm font-medium text-amber-950">
                            Confirm {pendingDecision === 'approve' ? 'approving' : 'rejecting'} this
                            tanker request?
                          </span>
                          <AppButton
                            variant="primary"
                            disabled={deciding}
                            onClick={() => void handleConfirmDecision()}
                          >
                            {deciding
                              ? 'Submitting…'
                              : pendingDecision === 'approve'
                                ? 'Confirm Approval'
                                : 'Confirm Rejection'}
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

              {/* Filtered Request List */}
              <div className="lg:col-span-5 space-y-2.5">
                {procurements.map((proc, idx) => {
                  const isSelected = selectedProcurement?.id === proc.id
                  return (
                    <button
                      key={proc.id}
                      type="button"
                      onClick={() => {
                        setSelectedId(proc.id)
                        setPendingDecision(null)
                        clearFeedback()
                      }}
                      className={`w-full rounded-xl border p-4 text-left transition cursor-pointer ${
                        isSelected
                          ? 'border-indigo-600 bg-indigo-50/70 shadow-2xs'
                          : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-bold text-slate-900">
                            {proc.supplier_name ?? `Tanker Request #${offset + idx + 1}`}
                          </p>
                          <p className="mt-0.5 text-sm font-semibold text-slate-700 tabular-nums">
                            {formatLiters(proc.liters)} · {formatPkr(proc.estimated_cost_pkr)}
                          </p>
                        </div>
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
                          label={humanizeLabel(proc.status)}
                        />
                      </div>
                      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                        <span>{formatPktTime(proc.created_at)}</span>
                        <span>{humanizeLabel(proc.arrival_feasibility)}</span>
                      </div>
                    </button>
                  )
                })}

                {showPagination && (
                  <div className="flex items-center justify-between pt-2">
                    <AppButton
                      variant="secondary"
                      disabled={!hasPrevPage}
                      onClick={() => setOffset(Math.max(0, offset - limit))}
                    >
                      Previous
                    </AppButton>
                    <span className="text-xs text-slate-500">
                      Showing {offset + 1}–{offset + procurements.length} of {totalFilteredCount}
                    </span>
                    <AppButton
                      variant="secondary"
                      disabled={!hasNextPage}
                      onClick={() => setOffset(offset + limit)}
                    >
                      Next
                    </AppButton>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Ranked Tanker Comparison for Projected Shortfall */}
      {!isLoading && !error && comparison.length > 0 && (
        <div className="mt-6 rounded-2xl border border-indigo-100 bg-indigo-50/50 p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Recommended Tanker Options for {comparisonLiters ? formatLiters(comparisonLiters) : ''}{' '}
                Projected Shortfall
              </h3>
              <p className="mt-0.5 text-xs text-slate-600">
                Ranked by on-time arrival, delivery capacity, and lowest total cost.
              </p>
            </div>
            <StatusBadge status="muted" label="Demo Suppliers" />
          </div>

          <div className="mt-3.5 grid gap-3 sm:grid-cols-2">
            {comparison.map((opt, idx) => (
              <div
                key={opt.supplier_id}
                className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-4 shadow-2xs"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <span className="text-xs font-bold uppercase tracking-wide text-indigo-700">
                      Option #{idx + 1}
                    </span>
                    <p className="mt-0.5 text-base font-bold text-slate-900">{opt.name}</p>
                  </div>
                  <StatusBadge
                    status={
                      opt.arrival_feasibility === 'feasible'
                        ? 'normal'
                        : opt.arrival_feasibility === 'too_late'
                          ? 'critical'
                          : 'muted'
                    }
                    label={humanizeLabel(opt.arrival_feasibility)}
                  />
                </div>

                <div className="mt-3 flex flex-wrap items-baseline justify-between gap-2 border-t border-slate-100 pt-3">
                  <div>
                    <p className="font-sans text-lg font-bold text-slate-950 tabular-nums">
                      {formatPkr(opt.estimated_cost_pkr)}
                    </p>
                    <p className="text-xs text-slate-600">
                      {formatLiters(opt.order_liters)} · Delivery in {opt.lead_hours}h
                    </p>
                  </div>
                  {opt.is_fictional && <StatusBadge status="muted" label="Demo Supplier" />}
                </div>
                {opt.ranking_reason && (
                  <p className="mt-2 text-xs leading-relaxed text-slate-500">
                    {opt.ranking_reason}
                  </p>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Tanker Supplier Directory */}
      {!isLoading && !error && suppliers.length > 0 && (
        <div className="mt-5 rounded-2xl border border-slate-200/80 bg-slate-50 p-4 sm:p-5">
          <h3 className="text-sm font-bold text-slate-900">
            Available Tanker Suppliers ({suppliers.length})
          </h3>
          <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {suppliers.map((sup) => (
              <div
                key={sup.id}
                className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs"
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="text-sm font-bold text-slate-900">{sup.name}</span>
                  {sup.is_fictional && <StatusBadge status="muted" label="Demo" />}
                </div>
                <p className="mt-2 font-sans text-base font-bold text-slate-900 tabular-nums">
                  PKR {sup.price_pkr_per_liter}/L
                </p>
                <p className="mt-1 text-xs text-slate-600">
                  Order size: {sup.min_liters.toLocaleString('en-US')}–
                  {sup.max_liters.toLocaleString('en-US')} L
                </p>
                <p className="mt-0.5 text-xs text-slate-500">
                  Delivery time: {sup.lead_hours}h · Delivery fee: {formatPkr(sup.delivery_fee_pkr)}
                </p>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  )
}
