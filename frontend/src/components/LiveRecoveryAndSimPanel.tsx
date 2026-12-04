import { useState } from 'react'
import { useAuth } from '../hooks/useAuthContext'
import { useLanguage } from '../hooks/useLanguageContext'
import {
  type SimulationEventType,
  useLiveRecoveryAndSim,
} from '../hooks/useLiveRecoveryAndSim'
import { formatPktTime } from '../utils/time'
import AppButton from './AppButton'
import StatusBadge from './StatusBadge'

const SIM_EVENT_TYPES: SimulationEventType[] = [
  'consume',
  'refill',
  'leak',
  'clear_fault',
  'supply_delay',
  'sensor_disconnect',
  'pump_complete',
  'pump_fail',
]

export function LiveRecoveryAndSimPanel() {
  const { activeSite, syntheticPreviewMode, signOut } = useAuth()
  const { t } = useLanguage()
  const {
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
  } = useLiveRecoveryAndSim()

  const [eventType, setEventType] = useState<SimulationEventType>('consume')
  const [litersInput, setLitersInput] = useState('')
  const [confirmingSim, setConfirmingSim] = useState(false)

  if (syntheticPreviewMode) {
    return null
  }

  const canTriggerSim =
    activeSite?.mode === 'simulation' && activeSite?.role === 'manager'

  const handleConfirmSim = async () => {
    const parsedLiters =
      litersInput.trim() !== '' && !Number.isNaN(Number(litersInput))
        ? Number(litersInput)
        : null
    const ok = await submitSimulationEvent({
      type: eventType,
      liters: parsedLiters,
    })
    if (ok) {
      setConfirmingSim(false)
      setLitersInput('')
    }
  }

  return (
    <section
      aria-label="Live Recovery & Simulation"
      className="mb-6 overflow-x-hidden rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-base font-semibold text-slate-900">
              {t('liveRecovery')}{activeSite?.mode === 'simulation' ? ' & Simulation' : ''}
            </h2>
            {activeSite && (
              <StatusBadge
                status={activeSite.mode === 'real' ? 'normal' : 'simulated'}
                label={activeSite.mode === 'real' ? 'Real Site' : 'Simulation Site'}
              />
            )}
          </div>
          <p className="mt-1 text-xs text-slate-500">
            {activeSite?.mode === 'simulation'
              ? 'Simulation-only events do not operate physical hardware · Timestamps in Asia/Karachi PKT'
              : 'Real site recovery verification runs · Simulation controls disabled on real sites'}
          </p>
        </div>
      </div>

      {/* Simulation Event Controls: strictly Manager + Simulation site only */}
      {canTriggerSim && (
        <div className="mt-4 rounded-xl border border-indigo-100 bg-indigo-50/60 p-4">
          <h3 className="text-sm font-semibold text-slate-900">
            Trigger Simulation Event (Simulation Only)
          </h3>
          <div className="mt-3 flex flex-wrap items-end gap-3">
            <label className="text-xs font-medium text-slate-700">
              Event Type
              <select
                aria-label="Simulation event type"
                value={eventType}
                onChange={(e) => {
                  setEventType(e.target.value as SimulationEventType)
                  setConfirmingSim(false)
                }}
                className="mt-1 block rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900"
              >
                {SIM_EVENT_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t.replace(/_/g, ' ')}
                  </option>
                ))}
              </select>
            </label>

            <label className="text-xs font-medium text-slate-700">
              Liters (optional)
              <input
                type="number"
                min="0"
                step="any"
                value={litersInput}
                onChange={(e) => setLitersInput(e.target.value)}
                placeholder="e.g. 50"
                className="mt-1 block w-28 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900"
              />
            </label>

            {!confirmingSim ? (
              <AppButton
                variant="primary"
                disabled={triggering}
                onClick={() => setConfirmingSim(true)}
              >
                Trigger Event
              </AppButton>
            ) : (
              <div className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 p-2">
                <span className="text-xs font-medium text-amber-900">
                  Confirm simulated {eventType.replace(/_/g, ' ')}?
                </span>
                <AppButton
                  variant="primary"
                  disabled={triggering}
                  onClick={() => void handleConfirmSim()}
                >
                  {triggering ? 'Submitting...' : 'Confirm'}
                </AppButton>
                <AppButton
                  variant="secondary"
                  disabled={triggering}
                  onClick={() => setConfirmingSim(false)}
                >
                  Cancel
                </AppButton>
              </div>
            )}
          </div>

          {simError && (
            <div className="mt-3 rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-xs text-rose-800">
              {simError}
            </div>
          )}
          {simResult && (
            <div className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 p-2.5 text-xs text-emerald-800">
              Event <span className="font-semibold">{simResult.type}</span> accepted at{' '}
              {formatPktTime(simResult.server_utc)} (mode: {simResult.mode ?? 'simulation'}).
            </div>
          )}
        </div>
      )}

      {/* Recovery Runs */}
      <div className="mt-5">
        <h3 className="mb-2 text-sm font-semibold text-slate-800">
          {t('liveRecovery')} ({recoveryRuns.length})
        </h3>

        {isLoading && (
          <div className="space-y-2" aria-busy="true">
            <div className="h-14 animate-pulse rounded-xl bg-slate-100" />
            <div className="h-14 animate-pulse rounded-xl bg-slate-100" />
          </div>
        )}

        {!isLoading && error && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800"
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

        {!isLoading && !error && recoveryRuns.length === 0 && (
          <p className="text-sm text-slate-500">
            {t('recEmptyRuns')}
          </p>
        )}

        {!isLoading && !error && recoveryRuns.length > 0 && (
          <div className="space-y-2">
            {recoveryRuns.map((run) => (
              <div
                key={run.id}
                className="rounded-xl border border-slate-200 p-3 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono font-semibold text-slate-900">
                    Run {run.id.slice(0, 8)}
                  </span>
                  <StatusBadge
                    status={
                      run.status === 'verified'
                        ? 'normal'
                        : run.status === 'failed' || run.status === 'unverified'
                          ? 'critical'
                          : 'warning'
                    }
                    label={run.status.replace(/_/g, ' ')}
                  />
                </div>
                <p className="mt-1 text-slate-600">
                  Created: {formatPktTime(run.created_at)}
                  {run.physical_completed_at
                    ? ` · Completed: ${formatPktTime(run.physical_completed_at)}`
                    : ''}
                  {run.verified_liters !== null ? ` · Verified: ${run.verified_liters} L` : ''}
                </p>
                {(run.source_before_liters !== null || run.destination_before_liters !== null) && (
                  <p className="mt-0.5 text-[11px] text-slate-500">
                    Source: {run.source_before_liters ?? '—'} → {run.source_after_liters ?? '—'} L ·
                    Destination: {run.destination_before_liters ?? '—'} →{' '}
                    {run.destination_after_liters ?? '—'} L
                  </p>
                )}
                {run.verification_note && (
                  <p className="mt-1 text-slate-700">{run.verification_note}</p>
                )}
              </div>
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
                Showing {offset + 1}–{offset + recoveryRuns.length}
              </span>
              <AppButton
                variant="secondary"
                disabled={recoveryRuns.length < limit}
                onClick={() => setOffset(offset + limit)}
              >
                Next
              </AppButton>
            </div>
          </div>
        )}
      </div>
    </section>
  )
}
