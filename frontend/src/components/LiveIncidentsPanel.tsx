import { useState } from 'react'
import { useAuth } from '../hooks/useAuthContext'
import { useLanguage } from '../hooks/useLanguageContext'
import {
  type IncidentStatusFilter,
  useLiveIncidents,
} from '../hooks/useLiveIncidents'
import { useVoiceActionListener } from '../hooks/useVoiceActionListener'
import type { IncidentManagerOut, IncidentResidentOut } from '../types/api'
import {
  buildIncidentExplanation,
  humanizeLabel,
  humanizeRecord,
} from '../utils/humanize'
import { formatPktTime } from '../utils/time'
import AppButton from './AppButton'
import MaterialIcon from './MaterialIcon'
import StatusBadge from './StatusBadge'

function isManagerIncident(
  inc: IncidentManagerOut | IncidentResidentOut,
): inc is IncidentManagerOut {
  return 'details' in inc
}

export function LiveIncidentsPanel() {
  const { activeSite, syntheticPreviewMode, signOut } = useAuth()
  const { t } = useLanguage()
  const {
    incidents,
    pumps,
    tanks,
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
  } = useLiveIncidents()

  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [resolutionNote, setResolutionNote] = useState('')
  const [confirmingResolve, setConfirmingResolve] = useState(false)

  useVoiceActionListener(
    {
      REFRESH_DATA: () => {
        retry()
      },
    },
    !syntheticPreviewMode,
  )

  if (syntheticPreviewMode) {
    return null
  }

  const isManager = activeSite?.role === 'manager'
  const selectedIncident =
    incidents.find((i) => i.id === selectedId) ?? incidents[0] ?? null

  const hasPrevPage = offset > 0
  const hasNextPage = incidents.length >= limit
  const showPagination = hasPrevPage || hasNextPage

  const handleConfirmResolve = async () => {
    if (!selectedIncident || !resolutionNote.trim()) return
    const ok = await submitResolution(selectedIncident.id, resolutionNote.trim())
    if (ok) {
      setResolutionNote('')
      setConfirmingResolve(false)
    }
  }

  const detailFields =
    selectedIncident && isManagerIncident(selectedIncident)
      ? humanizeRecord(selectedIncident.details, 6, { pumps, tanks })
      : []

  return (
    <section
      aria-label="Live Incidents"
      className="mb-6 rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-bold text-slate-900">
              {t('liveIncidents')}
            </h2>
            {activeSite && (
              <StatusBadge
                status={activeSite.mode === 'real' ? 'normal' : 'simulated'}
                label={activeSite.mode === 'real' ? 'Real Site' : 'Simulation Site'}
              />
            )}
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Operational alerts &amp; safety locks · Asia/Karachi (PKT) ·{' '}
            {isManager ? 'Operations Manager' : 'Household User (Read-Only)'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {(['all', 'open', 'resolved'] as IncidentStatusFilter[]).map((status) => (
            <button
              key={status}
              type="button"
              onClick={() => {
                setStatusFilter(status)
                clearFeedback()
              }}
              className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition cursor-pointer ${
                statusFilter === status
                  ? 'bg-slate-900 text-white'
                  : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              {status === 'all' ? 'All' : humanizeLabel(status)}
            </button>
          ))}
          <AppButton variant="secondary" onClick={retry}>
            Refresh
          </AppButton>
        </div>
      </div>

      {isLoading && (
        <div className="mt-5 grid gap-4 lg:grid-cols-12" aria-busy="true">
          <div className="h-52 animate-pulse rounded-2xl bg-slate-100 lg:col-span-8" />
          <div className="h-52 animate-pulse rounded-2xl bg-slate-100 lg:col-span-4" />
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

      {!isLoading && !error && incidents.length === 0 && (
        <div className="mt-5 rounded-xl border border-dashed border-slate-200 bg-slate-50 p-6 text-center">
          <p className="text-sm font-medium text-slate-700">
            No incidents found for the selected filter.
          </p>
          <p className="mt-1 text-xs text-slate-500">
            All monitored sensors, pumps, and water levels are operating normally.
          </p>
        </div>
      )}

      {!isLoading && !error && incidents.length > 0 && (
        <div className="mt-5 grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
          {/* Primary Hero Explanation Column (~67% desktop, top card on mobile) */}
          {selectedIncident && (
            <div className="lg:col-span-8 rounded-2xl border border-slate-200 bg-gradient-to-br from-slate-50 via-white to-slate-50/70 p-5 sm:p-6 shadow-2xs space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <span
                    className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                      selectedIncident.severity === 'critical'
                        ? 'bg-rose-100 text-rose-700'
                        : selectedIncident.severity === 'warning'
                          ? 'bg-amber-100 text-amber-700'
                          : 'bg-sky-100 text-sky-700'
                    }`}
                  >
                    <MaterialIcon
                      name={selectedIncident.status === 'resolved' ? 'check_circle' : 'warning'}
                      className="text-[20px]"
                    />
                  </span>
                  <div>
                    <h3 className="text-lg font-bold text-slate-900">
                      {humanizeLabel(selectedIncident.type)}
                    </h3>
                    <p className="text-xs text-slate-500">
                      Reported {formatPktTime(selectedIncident.created_at)}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <StatusBadge
                    status={
                      selectedIncident.severity === 'critical'
                        ? 'critical'
                        : selectedIncident.severity === 'warning'
                          ? 'warning'
                          : 'info'
                    }
                    label={humanizeLabel(selectedIncident.severity)}
                  />
                  <StatusBadge
                    status={selectedIncident.status === 'open' ? 'warning' : 'normal'}
                    label={humanizeLabel(selectedIncident.status)}
                  />
                </div>
              </div>

              {/* Plain-English Customer Explanation Hero Card */}
              <div className="rounded-xl border border-slate-200/90 bg-white p-5 shadow-2xs">
                <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  What Happened &amp; Next Step
                </p>
                <p className="mt-2 text-base leading-relaxed text-slate-900">
                  {buildIncidentExplanation(selectedIncident, {
                    formattedCreatedAt: formatPktTime(selectedIncident.created_at),
                    formattedResolvedAt: selectedIncident.resolved_at
                      ? formatPktTime(selectedIncident.resolved_at)
                      : null,
                    pumps,
                    tanks,
                  })}
                </p>
              </div>

              {/* Clean Structured Context Grid (Zero Raw UUIDs) */}
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-xl border border-slate-200/70 bg-white px-4 py-3">
                  <p className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                    Current Status
                  </p>
                  <p className="mt-0.5 text-sm font-semibold text-slate-900">
                    {humanizeLabel(selectedIncident.status)} ·{' '}
                    {humanizeLabel(selectedIncident.severity)} Priority
                  </p>
                </div>

                <div className="rounded-xl border border-slate-200/70 bg-white px-4 py-3">
                  <p className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                    {selectedIncident.resolved_at ? 'Resolved Time' : 'Reported Time'}
                  </p>
                  <p className="mt-0.5 text-sm font-semibold text-slate-900">
                    {formatPktTime(selectedIncident.resolved_at ?? selectedIncident.created_at)}
                  </p>
                </div>

                {detailFields.map((field) => (
                  <div
                    key={field.label}
                    className="rounded-xl border border-slate-200/70 bg-white px-4 py-3"
                  >
                    <p className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                      {field.label}
                    </p>
                    <p className="mt-0.5 text-sm font-semibold text-slate-900">{field.value}</p>
                  </div>
                ))}

                {isManagerIncident(selectedIncident) && selectedIncident.resolution_note && (
                  <div className="sm:col-span-2 rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-3">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-emerald-700">
                      Operations Manager Resolution Note
                    </p>
                    <p className="mt-1 text-sm text-emerald-950">
                      {selectedIncident.resolution_note}
                    </p>
                  </div>
                )}
              </div>

              {resolveSuccess && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
                  {resolveSuccess}
                </div>
              )}
              {resolveError && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
                  {resolveError}
                </div>
              )}

              {isManager && selectedIncident.status === 'open' && (
                <div className="border-t border-slate-200 pt-4">
                  <label className="block text-sm font-semibold text-slate-800">
                    Manager Resolution Note
                    <textarea
                      rows={2}
                      value={resolutionNote}
                      onChange={(e) => setResolutionNote(e.target.value)}
                      placeholder="Describe how the issue was inspected and resolved..."
                      className="mt-2 w-full rounded-xl border border-slate-200 bg-white p-3 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
                    />
                  </label>

                  {!confirmingResolve ? (
                    <div className="mt-3">
                      <AppButton
                        variant="primary"
                        disabled={!resolutionNote.trim() || resolving}
                        onClick={() => setConfirmingResolve(true)}
                      >
                        Resolve Incident
                      </AppButton>
                    </div>
                  ) : (
                    <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3">
                      <span className="text-sm font-medium text-amber-950">
                        Confirm marking this incident as resolved?
                      </span>
                      <AppButton
                        variant="primary"
                        disabled={resolving}
                        onClick={() => void handleConfirmResolve()}
                      >
                        {resolving ? 'Resolving…' : 'Confirm Resolve'}
                      </AppButton>
                      <AppButton
                        variant="secondary"
                        disabled={resolving}
                        onClick={() => setConfirmingResolve(false)}
                      >
                        Cancel
                      </AppButton>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Compact Incident History Sidebar (~33% desktop width) */}
          <div className="lg:col-span-4 space-y-2.5">
            <h3 className="px-1 text-xs font-semibold uppercase tracking-wider text-slate-500">
              Incident History ({incidents.length})
            </h3>
            <div className="space-y-2">
              {incidents.map((inc) => {
                const isSelected = selectedIncident?.id === inc.id
                return (
                  <button
                    key={inc.id}
                    type="button"
                    onClick={() => {
                      setSelectedId(inc.id)
                      setConfirmingResolve(false)
                      clearFeedback()
                    }}
                    className={`w-full rounded-xl border px-3.5 py-3 text-left transition cursor-pointer ${
                      isSelected
                        ? 'border-indigo-600 bg-indigo-50/70 shadow-2xs'
                        : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-semibold text-slate-900">
                        {humanizeLabel(inc.type)}
                      </span>
                      <div className="flex items-center gap-1 shrink-0">
                        <StatusBadge
                          status={
                            inc.severity === 'critical'
                              ? 'critical'
                              : inc.severity === 'warning'
                                ? 'warning'
                                : 'info'
                          }
                          label={humanizeLabel(inc.severity)}
                        />
                        <StatusBadge
                          status={inc.status === 'open' ? 'warning' : 'normal'}
                          label={humanizeLabel(inc.status)}
                        />
                      </div>
                    </div>
                    <p className="mt-1.5 text-xs text-slate-500">
                      {formatPktTime(inc.created_at)}
                    </p>
                  </button>
                )
              })}
            </div>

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
                  Showing {offset + 1}–{offset + incidents.length}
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
    </section>
  )
}
