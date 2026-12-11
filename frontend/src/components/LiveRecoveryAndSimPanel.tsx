import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../hooks/useAuthContext'
import { useLanguage } from '../hooks/useLanguageContext'
import {
  type DemoScenarioId,
  type SimulationEventType,
  useLiveRecoveryAndSim,
} from '../hooks/useLiveRecoveryAndSim'
import { humanizeRecord } from '../utils/humanize'
import { formatPktTime } from '../utils/time'
import AppButton from './AppButton'
import StatusBadge from './StatusBadge'

const SIM_EVENT_TYPES: SimulationEventType[] = [
  'consume',
  'refill',
  'pump_complete',
  'pump_fail',
  'leak',
  'clear_fault',
  'supply_delay',
  'sensor_disconnect',
]

const TANK_EVENTS = new Set<SimulationEventType>(['consume', 'refill', 'sensor_disconnect'])
const PUMP_EVENTS = new Set<SimulationEventType>([
  'pump_complete',
  'pump_fail',
  'clear_fault',
  'leak',
])
const LITERS_REQUIRED_EVENTS = new Set<SimulationEventType>(['consume', 'refill'])
const LITERS_OPTIONAL_EVENTS = new Set<SimulationEventType>(['pump_complete'])

const QUICK_DEMO_SCENARIOS: {
  id: DemoScenarioId
  label: string
  loadingLabel: string
  description: string
  variant: 'secondary' | 'danger'
}[] = [
  {
    id: 'refresh_all_tanks',
    label: 'Refresh All Tanks (Clear Stale)',
    loadingLabel: 'Refreshing tanks…',
    description: 'Send fresh simulated readings to Fresh, Grey & Recovered tanks',
    variant: 'secondary',
  },
  {
    id: 'low_water_shortage',
    label: 'Low Water Shortage',
    loadingLabel: 'Applying shortage…',
    description: 'Drop Fresh tank below reserve for forecasting & supplier planning',
    variant: 'secondary',
  },
  {
    id: 'leak_detected',
    label: 'Leak Detected',
    loadingLabel: 'Triggering leak…',
    description: 'Create critical simulated leak incident & engage safety lock',
    variant: 'danger',
  },
  {
    id: 'recovery_ready',
    label: 'Recovery Ready',
    loadingLabel: 'Preparing tanks…',
    description: 'Fill Grey tank (~80%) & ensure Recovered tank headroom (~20%)',
    variant: 'secondary',
  },
]

export function LiveRecoveryAndSimPanel() {
  const navigate = useNavigate()
  const { activeSite, syntheticPreviewMode, signOut } = useAuth()
  const { t } = useLanguage()
  const {
    recoveryRuns,
    tanks,
    pumps,
    isLoading,
    error,
    errorStatus,
    limit,
    offset,
    setOffset,
    retry,
    triggering,
    activeScenario,
    simError,
    simResult,
    scenarioFeedback,
    lastPumpCommand,
    submitSimulationEvent,
    runDemoScenario,
    enqueueSimulatedRecoveryStart,
  } = useLiveRecoveryAndSim()

  const [eventType, setEventType] = useState<SimulationEventType>('consume')
  const [selectedTankId, setSelectedTankId] = useState<string>('')
  const [selectedPumpId, setSelectedPumpId] = useState<string>('')
  const [litersInput, setLitersInput] = useState('25')
  const [confirmingSim, setConfirmingSim] = useState(false)
  const [lastSimTarget, setLastSimTarget] = useState<{
    tank: string | null
    pump: string | null
    liters: number | null
  }>({ tank: null, pump: null, liters: null })

  if (syntheticPreviewMode) {
    return null
  }

  const canTriggerSim =
    activeSite?.mode === 'simulation' && activeSite?.role === 'manager'

  const effectiveTankId =
    tanks.some((tk) => tk.id === selectedTankId) ? selectedTankId : (tanks[0]?.id ?? '')
  const effectivePumpId =
    pumps.some((pm) => pm.id === selectedPumpId) ? selectedPumpId : (pumps[0]?.id ?? '')
  const recoveryPump =
    pumps.find((pm) => pm.id === effectivePumpId && pm.pump_role === 'recovery') ??
    pumps.find((pm) => pm.pump_role === 'recovery') ??
    null

  const needsTank = TANK_EVENTS.has(eventType)
  const needsPump = PUMP_EVENTS.has(eventType)
  const needsLiters = LITERS_REQUIRED_EVENTS.has(eventType)
  const allowsLiters = needsLiters || LITERS_OPTIONAL_EVENTS.has(eventType)

  const parsedLiters =
    litersInput.trim() !== '' && !Number.isNaN(Number(litersInput)) && Number(litersInput) > 0
      ? Number(litersInput)
      : null

  const canConfirm =
    (!needsTank || Boolean(effectiveTankId)) &&
    (!needsPump || eventType === 'leak' || Boolean(effectivePumpId)) &&
    (!needsLiters || parsedLiters !== null)

  const handleConfirmSim = async () => {
    if (!canConfirm) return
    setLastSimTarget({
      tank: needsTank ? (tanks.find((tk) => tk.id === effectiveTankId)?.name ?? null) : null,
      pump: needsPump ? (pumps.find((pm) => pm.id === effectivePumpId)?.name ?? null) : null,
      liters: allowsLiters ? parsedLiters : null,
    })
    const ok = await submitSimulationEvent({
      type: eventType,
      tank_id: needsTank ? effectiveTankId || null : null,
      pump_id: needsPump ? effectivePumpId || null : null,
      liters: allowsLiters ? parsedLiters : null,
      details: eventType === 'pump_complete' ? { settlement_seconds: 0 } : {},
    })
    if (ok) {
      setConfirmingSim(false)
    }
  }

  return (
    <section
      aria-label="Live Recovery & Simulation"
      className="mb-6 overflow-x-hidden rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-semibold text-slate-900">
              {t('liveRecovery')}
              {activeSite?.mode === 'simulation' ? ' & Simulation' : ''} — {activeSite?.name ?? ''}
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

        <AppButton variant="secondary" onClick={retry}>
          Refresh
        </AppButton>
      </div>

      {/* Simulation Event & Circular Recovery Controls: strictly Manager + Simulation site only */}
      {canTriggerSim && (
        <div className="mt-4 space-y-3 rounded-xl border border-indigo-100 bg-indigo-50/60 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-slate-900">
              Digital Twin Simulation &amp; Circular Recovery Controls (Simulation Only)
            </h3>
            {recoveryPump && (
              <div className="flex flex-wrap items-center gap-2">
                <AppButton
                  variant="secondary"
                  disabled={triggering}
                  onClick={() => void enqueueSimulatedRecoveryStart(recoveryPump.id, 60)}
                >
                  {triggering ? 'Working…' : '1. Enqueue Recovery START (60s)'}
                </AppButton>
                <AppButton variant="secondary" onClick={() => navigate('/ai-operations')}>
                  3. Verify via AI Operations
                </AppButton>
              </div>
            )}
          </div>

          {/* Quick Demo Scenarios Bar (Simulation Only) */}
          <div className="rounded-xl border border-indigo-200/80 bg-white/80 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-xs font-semibold uppercase tracking-wide text-indigo-950">
                  Quick Demo Scenarios (Simulation Only)
                </h4>
                <p className="mt-0.5 text-[11px] text-slate-600">
                  1-click simulated telemetry presets — strictly isolated to this simulation site.
                </p>
              </div>
              <StatusBadge status="simulated" label="Simulated" />
            </div>

            <div className="mt-2.5 flex flex-wrap gap-2">
              {QUICK_DEMO_SCENARIOS.map((sc) => {
                const isRunningThis = activeScenario === sc.id
                return (
                  <AppButton
                    key={sc.id}
                    variant={sc.variant}
                    disabled={triggering}
                    title={sc.description}
                    onClick={() => {
                      setConfirmingSim(false)
                      void runDemoScenario(sc.id)
                    }}
                  >
                    {isRunningThis ? sc.loadingLabel : sc.label}
                  </AppButton>
                )
              })}
            </div>
          </div>

          {scenarioFeedback && (
            <div
              role="status"
              className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold">
                  Scenario applied: {scenarioFeedback.label}
                </span>
                <StatusBadge status="simulated" label="Simulated" />
              </div>
              <p className="mt-1.5 text-emerald-900">{scenarioFeedback.summary}</p>
              <p className="mt-1 text-[11px] text-emerald-800/80">
                {scenarioFeedback.stepsCompleted} simulated event
                {scenarioFeedback.stepsCompleted === 1 ? '' : 's'} recorded ·{' '}
                {formatPktTime(scenarioFeedback.completedAtUtc)}
              </p>
              {scenarioFeedback.warningNote && (
                <p className="mt-1.5 rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] font-medium text-amber-900">
                  {scenarioFeedback.warningNote}
                </p>
              )}
            </div>
          )}

          {lastPumpCommand && (
            <div className="rounded-lg border border-sky-200 bg-sky-50 p-2.5 text-xs text-sky-900">
              Enqueued simulated recovery command{' '}
              <span className="font-mono font-semibold">{lastPumpCommand.id.slice(0, 8)}</span> (
              {lastPumpCommand.action.toUpperCase()} · {lastPumpCommand.status}). Next: trigger{' '}
              <strong>pump complete</strong> below, then run <strong>verify_recovery</strong> in AI
              Operations.
            </div>
          )}

          <div className="flex flex-wrap items-end gap-3">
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
                {SIM_EVENT_TYPES.map((ev) => (
                  <option key={ev} value={ev}>
                    {ev.replace(/_/g, ' ')}
                  </option>
                ))}
              </select>
            </label>

            {needsTank && (
              <label className="text-xs font-medium text-slate-700">
                Target Tank
                <select
                  aria-label="Simulation target tank"
                  value={effectiveTankId}
                  onChange={(e) => {
                    setSelectedTankId(e.target.value)
                    setConfirmingSim(false)
                  }}
                  className="mt-1 block max-w-[240px] rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900"
                >
                  {tanks.map((tk) => (
                    <option key={tk.id} value={tk.id}>
                      {tk.name} ({tk.kind} · {tk.current_liters ?? '—'}/{tk.capacity_liters} L)
                    </option>
                  ))}
                </select>
              </label>
            )}

            {needsPump && (
              <label className="text-xs font-medium text-slate-700">
                Target Pump
                <select
                  aria-label="Simulation target pump"
                  value={effectivePumpId}
                  onChange={(e) => {
                    setSelectedPumpId(e.target.value)
                    setConfirmingSim(false)
                  }}
                  className="mt-1 block max-w-[240px] rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900"
                >
                  {pumps.map((pm) => (
                    <option key={pm.id} value={pm.id}>
                      {pm.name} ({pm.pump_role})
                    </option>
                  ))}
                </select>
              </label>
            )}

            {allowsLiters && (
              <label className="text-xs font-medium text-slate-700">
                Liters {needsLiters ? '(required)' : '(optional)'}
                <input
                  type="number"
                  min="1"
                  step="any"
                  value={litersInput}
                  onChange={(e) => setLitersInput(e.target.value)}
                  placeholder="e.g. 25"
                  className="mt-1 block w-28 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900"
                />
              </label>
            )}

            {!confirmingSim ? (
              <AppButton
                variant="primary"
                disabled={triggering || !canConfirm}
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
                  disabled={triggering || !canConfirm}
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
            <div className="rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-xs text-rose-800">
              {simError}
            </div>
          )}
          {simResult && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold capitalize">
                  {simResult.type.replace(/_/g, ' ')} accepted
                </span>
                <StatusBadge status="simulated" label="Simulated" />
              </div>
              <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1">
                {lastSimTarget.tank && (
                  <div>
                    <dt className="text-[11px] text-emerald-800/70">Target tank</dt>
                    <dd className="font-medium">{lastSimTarget.tank}</dd>
                  </div>
                )}
                {lastSimTarget.pump && (
                  <div>
                    <dt className="text-[11px] text-emerald-800/70">Target pump</dt>
                    <dd className="font-medium">{lastSimTarget.pump}</dd>
                  </div>
                )}
                {lastSimTarget.liters !== null && (
                  <div>
                    <dt className="text-[11px] text-emerald-800/70">Liters</dt>
                    <dd className="font-medium">{lastSimTarget.liters} L</dd>
                  </div>
                )}
                <div>
                  <dt className="text-[11px] text-emerald-800/70">Time</dt>
                  <dd className="font-medium">{formatPktTime(simResult.server_utc)}</dd>
                </div>
                {humanizeRecord(simResult.summary, 6).map((f) => (
                  <div key={f.label}>
                    <dt className="text-[11px] text-emerald-800/70">{f.label}</dt>
                    <dd className="font-medium">{f.value}</dd>
                  </div>
                ))}
              </dl>
            </div>
          )}
        </div>
      )}

      {/* Recovery Runs */}
      <div className="mt-5">
        <h3 className="mb-2 text-sm font-semibold text-slate-800">
          {t('liveRecovery')} ({recoveryRuns.length})
        </h3>

        {isLoading && recoveryRuns.length === 0 && (
          <div className="space-y-2" aria-busy="true">
            <div className="h-14 animate-pulse rounded-xl bg-slate-100" />
            <div className="h-14 animate-pulse rounded-xl bg-slate-100" />
          </div>
        )}

        {!(isLoading && recoveryRuns.length === 0) && error && (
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
          <p className="text-sm text-slate-500">{t('recEmptyRuns')}</p>
        )}

        {!error && recoveryRuns.length > 0 && (
          <div className="space-y-2">
            {recoveryRuns.map((run) => (
              <div
                key={run.id}
                className="rounded-xl border border-slate-200 bg-white p-3 text-xs text-slate-700"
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
