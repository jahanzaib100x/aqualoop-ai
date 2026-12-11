import { useState } from 'react'
import { useAuth } from '../hooks/useAuthContext'
import { useLanguage } from '../hooks/useLanguageContext'
import {
  type IncidentStatusFilter,
  useLiveIncidents,
} from '../hooks/useLiveIncidents'
import type { IncidentManagerOut, IncidentResidentOut } from '../types/api'
import { formatPktTime } from '../utils/time'
import AppButton from './AppButton'
import { humanizeRecord } from '../utils/humanize'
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

  if (syntheticPreviewMode) {
    return null
  }

  const isManager = activeSite?.role === 'manager'
  const selectedIncident =
    incidents.find((i) => i.id === selectedId) ?? incidents[0] ?? null

  const handleConfirmResolve = async () => {
    if (!selectedIncident || !resolutionNote.trim()) return
    const ok = await submitResolution(selectedIncident.id, resolutionNote.trim())
    if (ok) {
      setResolutionNote('')
      setConfirmingResolve(false)
    }
  }

  return (
    <section
      aria-label="Live Incidents"
      className="mb-6 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-base font-semibold text-slate-900">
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
            Timestamps in Asia/Karachi PKT · {isManager ? 'Manager' : 'Resident (Read-only)'}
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
              className={`rounded-lg px-3 py-1.5 text-xs font-medium capitalize ${
                statusFilter === status
                  ? 'bg-slate-900 text-white'
                  : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              {status}
            </button>
          ))}
          <AppButton variant="secondary" onClick={retry}>
            Refresh
          </AppButton>
        </div>
      </div>

      {isLoading && (
        <div className="mt-4 space-y-2" aria-busy="true">
          <div className="h-14 animate-pulse rounded-xl bg-slate-100" />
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

      {!isLoading && !error && incidents.length === 0 && (
        <p className="mt-4 text-sm text-slate-500">
          No incidents found for the selected filter.
        </p>
      )}

      {!isLoading && !error && incidents.length > 0 && (
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <div className="space-y-2">
            {incidents.map((inc) => (
              <button
                key={inc.id}
                type="button"
                onClick={() => {
                  setSelectedId(inc.id)
                  setConfirmingResolve(false)
                  clearFeedback()
                }}
                className={`w-full rounded-xl border p-3 text-left transition ${
                  selectedIncident?.id === inc.id
                    ? 'border-slate-900 bg-slate-50'
                    : 'border-slate-200 hover:bg-slate-50'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-slate-900">
                    {inc.type.replace(/_/g, ' ')}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <StatusBadge
                      status={
                        inc.severity === 'critical'
                          ? 'critical'
                          : inc.severity === 'warning'
                            ? 'warning'
                            : 'info'
                      }
                      label={inc.severity}
                    />
                    <StatusBadge
                      status={inc.status === 'open' ? 'warning' : 'normal'}
                      label={inc.status}
                    />
                  </div>
                </div>
                <p className="mt-1 text-xs text-slate-500">
                  Created: {formatPktTime(inc.created_at)}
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
                Showing {offset + 1}–{offset + incidents.length}
              </span>
              <AppButton
                variant="secondary"
                disabled={incidents.length < limit}
                onClick={() => setOffset(offset + limit)}
              >
                Next
              </AppButton>
            </div>
          </div>

          {selectedIncident && (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
              <h3 className="text-sm font-semibold text-slate-900">
                Incident Details: {selectedIncident.type.replace(/_/g, ' ')}
              </h3>
              <dl className="mt-3 space-y-1.5 text-xs text-slate-600">
                <div>
                  <dt className="inline font-medium text-slate-800">ID: </dt>
                  <dd className="inline font-mono">{selectedIncident.id}</dd>
                </div>
                <div>
                  <dt className="inline font-medium text-slate-800">Severity: </dt>
                  <dd className="inline">{selectedIncident.severity}</dd>
                </div>
                <div>
                  <dt className="inline font-medium text-slate-800">Status: </dt>
                  <dd className="inline">{selectedIncident.status}</dd>
                </div>
                <div>
                  <dt className="inline font-medium text-slate-800">Created: </dt>
                  <dd className="inline">{formatPktTime(selectedIncident.created_at)}</dd>
                </div>
                {selectedIncident.resolved_at && (
                  <div>
                    <dt className="inline font-medium text-slate-800">Resolved: </dt>
                    <dd className="inline">
                      {formatPktTime(selectedIncident.resolved_at)}
                    </dd>
                  </div>
                )}
                {isManagerIncident(selectedIncident) && selectedIncident.resolution_note && (
                  <div>
                    <dt className="inline font-medium text-slate-800">
                      Resolution Note:{' '}
                    </dt>
                    <dd className="inline">{selectedIncident.resolution_note}</dd>
                  </div>
                )}
                {isManagerIncident(selectedIncident) &&
                  Object.keys(selectedIncident.details).length > 0 && (
                    <div className="pt-2">
                      <dt className="font-medium text-slate-800">Details:</dt>
                      <dd className="mt-1 space-y-0.5 rounded bg-white p-2 text-[11px]">
                        {humanizeRecord(selectedIncident.details, 8).map((f) => (
                          <div key={f.label}>
                            <span className="text-slate-500">{f.label}: </span>
                            <span>{f.value}</span>
                          </div>
                        ))}
                      </dd>
                    </div>
                  )}
              </dl>

              {resolveSuccess && (
                <div className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 p-2.5 text-xs text-emerald-800">
                  {resolveSuccess}
                </div>
              )}
              {resolveError && (
                <div className="mt-3 rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-xs text-rose-800">
                  {resolveError}
                </div>
              )}

              {isManager && selectedIncident.status === 'open' && (
                <div className="mt-4 border-t border-slate-200 pt-3">
                  <label className="block text-xs font-medium text-slate-700">
                    Resolution Note
                    <textarea
                      rows={2}
                      value={resolutionNote}
                      onChange={(e) => setResolutionNote(e.target.value)}
                      placeholder="Describe the verified resolution..."
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-white p-2 text-xs text-slate-900"
                    />
                  </label>

                  {!confirmingResolve ? (
                    <div className="mt-2">
                      <AppButton
                        variant="primary"
                        disabled={!resolutionNote.trim() || resolving}
                        onClick={() => setConfirmingResolve(true)}
                      >
                        Resolve Incident
                      </AppButton>
                    </div>
                  ) : (
                    <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 p-2.5">
                      <span className="text-xs font-medium text-amber-900">
                        Confirm resolving this incident?
                      </span>
                      <AppButton
                        variant="primary"
                        disabled={resolving}
                        onClick={() => void handleConfirmResolve()}
                      >
                        {resolving ? 'Resolving...' : 'Confirm Resolve'}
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
        </div>
      )}
    </section>
  )
}
