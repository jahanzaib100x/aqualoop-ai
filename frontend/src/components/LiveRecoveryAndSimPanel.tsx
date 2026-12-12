import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../hooks/useAuthContext'
import { useLanguage } from '../hooks/useLanguageContext'
import {
  type DemoScenarioId,
  type SimulationEventType,
  useLiveRecoveryAndSim,
} from '../hooks/useLiveRecoveryAndSim'
import { useVoiceActionListener } from '../hooks/useVoiceActionListener'
import { humanizeLabel, humanizeRecord } from '../utils/humanize'
import { DIGITAL_TWIN_SUBTITLE, getSiteDisplayLabel } from '../utils/siteSelection'
import { formatPktTime } from '../utils/time'
import AppButton from './AppButton'
import { CircularFlowBanner } from './CircularFlowBanner'
import StatusBadge from './StatusBadge'
import { WaterTankCard } from './WaterTankCard'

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
    label: 'Refresh All Tanks',
    loadingLabel: 'Refreshing tanks…',
    description: 'Send fresh simulated readings to Fresh Water, Greywater, and Recovered tanks',
    variant: 'secondary',
  },
  {
    id: 'low_water_shortage',
    label: 'Low Water Shortage',
    loadingLabel: 'Applying shortage…',
    description: 'Lower Fresh Water tank below reserve for forecasting and tanker planning',
    variant: 'secondary',
  },
  {
    id: 'leak_detected',
    label: 'Leak Detected',
    loadingLabel: 'Triggering leak…',
    description: 'Trigger a simulated critical leak incident and engage the pump safety lock',
    variant: 'danger',
  },
  {
    id: 'recovery_ready',
    label: 'Recovery Ready',
    loadingLabel: 'Preparing tanks…',
    description: 'Fill Greywater tank (~80%) and keep Recovered tank ready (~20%)',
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

  useVoiceActionListener(
    {
      REFRESH_DATA: () => {
        retry()
      },
    },
    !syntheticPreviewMode,
  )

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

  const hasPrevPage = offset > 0
  const hasNextPage = recoveryRuns.length >= limit
  const showPagination = hasPrevPage || hasNextPage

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
      className="mb-6 overflow-x-hidden rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-bold text-slate-900">
              {t('liveRecovery')}
              {activeSite ? ` — ${getSiteDisplayLabel(activeSite)}` : ''}
            </h2>
            {activeSite && (
              <StatusBadge
                status={activeSite.mode === 'real' ? 'normal' : 'simulated'}
                label={
                  activeSite.mode === 'real'
                    ? 'Live Physical Prototype'
                    : 'Lab-Tested Simulation'
                }
                className={
                  activeSite.mode === 'real'
                    ? 'bg-emerald-50 border-emerald-200/90 text-emerald-700'
                    : 'bg-slate-100/90 border-slate-200/90 text-slate-700'
                }
              />
            )}
          </div>
          <p className="mt-1 text-xs text-slate-500">
            {activeSite?.mode === 'simulation'
              ? DIGITAL_TWIN_SUBTITLE
              : 'Live greywater recovery verification · Simulation controls disabled on physical hardware'}
          </p>
        </div>

        <AppButton variant="secondary" onClick={retry}>
          Refresh
        </AppButton>
      </div>

      {/* Circular V2 Animated Water Flow Visual (Real + Simulation) */}
      {tanks.length > 0 && (
        <div className="mt-5 space-y-4">
          <CircularFlowBanner
            tanks={tanks}
            pumps={pumps}
            mode={activeSite?.mode ?? 'simulation'}
          />
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {tanks.map((tank) => (
              <WaterTankCard key={tank.id} tank={tank} compact />
            ))}
          </div>
        </div>
      )}

      {/* Simulation Event & Circular Recovery Controls: strictly Manager + Simulation site only */}
      {canTriggerSim && (
        <div className="mt-5 space-y-4 rounded-2xl border border-indigo-100 bg-indigo-50/60 p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Digital Twin Controls &amp; Recovery Workflow
              </h3>
              <p className="text-xs text-slate-600">
                Simulation only — test water changes, leaks, and full recovery cycles in real time.
              </p>
            </div>
            {recoveryPump && (
              <div className="flex flex-wrap items-center gap-2">
                <AppButton
                  variant="secondary"
                  disabled={triggering}
                  onClick={() => void enqueueSimulatedRecoveryStart(recoveryPump.id, 60)}
                >
                  {triggering ? 'Starting…' : '1. Start Recovery Pump (60s)'}
                </AppButton>
                <AppButton variant="secondary" onClick={() => navigate('/ai-operations')}>
                  3. Verify in AI Operations
                </AppButton>
              </div>
            )}
          </div>

          {/* Quick Demo Scenarios Bar (Simulation Only) */}
          <div className="rounded-xl border border-indigo-200/80 bg-white/90 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="font-sans text-xs font-semibold tracking-normal text-indigo-950">
                  Quick Demo Scenarios
                </h4>
                <p className="mt-0.5 text-xs text-slate-600">
                  One-click simulated presets strictly isolated to this Digital Twin site.
                </p>
              </div>
              <StatusBadge
                status="simulated"
                label="Simulated"
                className="bg-slate-100/90 border-slate-200/90 text-slate-700"
              />
            </div>

            <div className="mt-3 flex flex-wrap gap-2">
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
              className="rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 text-xs text-emerald-900"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-semibold">
                  Scenario Applied: {scenarioFeedback.label}
                </span>
                <StatusBadge
                  status="simulated"
                  label="Simulated"
                  className="bg-white/90 border-emerald-200/90 text-emerald-800"
                />
              </div>
              <p className="mt-1.5 text-sm text-emerald-900">{scenarioFeedback.summary}</p>
              <p className="mt-1 text-xs text-emerald-800/80">
                {scenarioFeedback.stepsCompleted} simulated{' '}
                {scenarioFeedback.stepsCompleted === 1 ? 'update' : 'updates'} recorded ·{' '}
                {formatPktTime(scenarioFeedback.completedAtUtc)}
              </p>
              {scenarioFeedback.warningNote && (
                <p className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900">
                  {scenarioFeedback.warningNote}
                </p>
              )}
            </div>
          )}

          {lastPumpCommand && (
            <div className="rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-950">
              Recovery pump started. Next: complete the pump cycle below and verify in{' '}
              <strong>AI Operations</strong>.
            </div>
          )}

          <div className="flex flex-wrap items-end gap-3">
            <label className="text-xs font-semibold text-slate-700">
              Event Type
              <select
                aria-label="Simulation event type"
                value={eventType}
                onChange={(e) => {
                  setEventType(e.target.value as SimulationEventType)
                  setConfirmingSim(false)
                }}
                className="mt-1 block rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900"
              >
                {SIM_EVENT_TYPES.map((ev) => (
                  <option key={ev} value={ev}>
                    {humanizeLabel(ev)}
                  </option>
                ))}
              </select>
            </label>

            {needsTank && (
              <label className="text-xs font-semibold text-slate-700">
                Target Tank
                <select
                  aria-label="Simulation target tank"
                  value={effectiveTankId}
                  onChange={(e) => {
                    setSelectedTankId(e.target.value)
                    setConfirmingSim(false)
                  }}
                  className="mt-1 block max-w-[260px] rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900"
                >
                  {tanks.map((tk) => (
                    <option key={tk.id} value={tk.id}>
                      {tk.name} ({humanizeLabel(tk.kind)} · {tk.current_liters ?? '—'}/
                      {tk.capacity_liters} L)
                    </option>
                  ))}
                </select>
              </label>
            )}

            {needsPump && (
              <label className="text-xs font-semibold text-slate-700">
                Target Pump
                <select
                  aria-label="Simulation target pump"
                  value={effectivePumpId}
                  onChange={(e) => {
                    setSelectedPumpId(e.target.value)
                    setConfirmingSim(false)
                  }}
                  className="mt-1 block max-w-[260px] rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900"
                >
                  {pumps.map((pm) => (
                    <option key={pm.id} value={pm.id}>
                      {pm.name} ({humanizeLabel(pm.pump_role)})
                    </option>
                  ))}
                </select>
              </label>
            )}

            {allowsLiters && (
              <label className="text-xs font-semibold text-slate-700">
                Volume (Liters) {needsLiters ? '' : '(optional)'}
                <input
                  type="number"
                  min="1"
                  step="any"
                  value={litersInput}
                  onChange={(e) => setLitersInput(e.target.value)}
                  placeholder="e.g. 25"
                  className="mt-1 block w-32 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900"
                />
              </label>
            )}

            {!confirmingSim ? (
              <AppButton
                variant="primary"
                disabled={triggering || !canConfirm}
                onClick={() => setConfirmingSim(true)}
              >
                Run Event
              </AppButton>
            ) : (
              <div className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 p-2.5">
                <span className="text-xs font-semibold text-amber-950">
                  Confirm simulated {humanizeLabel(eventType)}?
                </span>
                <AppButton
                  variant="primary"
                  disabled={triggering || !canConfirm}
                  onClick={() => void handleConfirmSim()}
                >
                  {triggering ? 'Applying…' : 'Confirm'}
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
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
              {simError}
            </div>
          )}
          {simResult && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 text-xs text-emerald-900">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-semibold">
                  {humanizeLabel(simResult.type)} Recorded
                </span>
                <StatusBadge
                  status="simulated"
                  label="Simulated"
                  className="bg-white/90 border-emerald-200/90 text-emerald-800"
                />
              </div>
              <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1.5 sm:grid-cols-3">
                {lastSimTarget.tank && (
                  <div>
                    <dt className="text-[11px] text-emerald-800/70">Target Tank</dt>
                    <dd className="font-semibold">{lastSimTarget.tank}</dd>
                  </div>
                )}
                {lastSimTarget.pump && (
                  <div>
                    <dt className="text-[11px] text-emerald-800/70">Target Pump</dt>
                    <dd className="font-semibold">{lastSimTarget.pump}</dd>
                  </div>
                )}
                {lastSimTarget.liters !== null && (
                  <div>
                    <dt className="text-[11px] text-emerald-800/70">Volume</dt>
                    <dd className="font-semibold">{lastSimTarget.liters} L</dd>
                  </div>
                )}
                <div>
                  <dt className="text-[11px] text-emerald-800/70">Recorded At</dt>
                  <dd className="font-semibold">{formatPktTime(simResult.server_utc)}</dd>
                </div>
                {humanizeRecord(simResult.summary, 4, { pumps, tanks }).map((f) => (
                  <div key={f.label}>
                    <dt className="text-[11px] text-emerald-800/70">{f.label}</dt>
                    <dd className="font-semibold">{f.value}</dd>
                  </div>
                ))}
              </dl>
            </div>
          )}
        </div>
      )}

      {/* Recovery Runs History */}
      <div className="mt-6">
        <h3 className="mb-3 text-sm font-bold text-slate-900">
          Recovery Runs ({recoveryRuns.length})
        </h3>

        {isLoading && recoveryRuns.length === 0 && (
          <div className="space-y-2" aria-busy="true">
            <div className="h-16 animate-pulse rounded-xl bg-slate-100" />
            <div className="h-16 animate-pulse rounded-xl bg-slate-100" />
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
                Sign In Again
              </AppButton>
            ) : (
              <AppButton variant="secondary" onClick={retry}>
                Retry
              </AppButton>
            )}
          </div>
        )}

        {!isLoading && !error && recoveryRuns.length === 0 && (
          <p className="rounded-xl border border-dashed border-slate-200 bg-slate-50 p-5 text-center text-sm text-slate-500">
            {t('recEmptyRuns')}
          </p>
        )}

        {!error && recoveryRuns.length > 0 && (
          <div className="space-y-2.5">
            {recoveryRuns.map((run, idx) => (
              <div
                key={run.id}
                className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-700"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold text-slate-900">
                    Recovery Run #{offset + idx + 1}
                  </span>
                  <StatusBadge
                    status={
                      run.status === 'verified'
                        ? 'normal'
                        : run.status === 'failed' || run.status === 'unverified'
                          ? 'critical'
                          : 'warning'
                    }
                    label={humanizeLabel(run.status)}
                  />
                </div>
                <p className="mt-1.5 text-xs text-slate-600">
                  Started: {formatPktTime(run.created_at)}
                  {run.physical_completed_at
                    ? ` · Completed: ${formatPktTime(run.physical_completed_at)}`
                    : ''}
                  {run.verified_liters !== null
                    ? ` · Verified Volume: ${run.verified_liters} L`
                    : ''}
                </p>
                {(run.source_before_liters !== null || run.destination_before_liters !== null) && (
                  <p className="mt-1 text-xs text-slate-500 tabular-nums">
                    Greywater Tank: {run.source_before_liters ?? '—'} → {run.source_after_liters ?? '—'} L
                    {' · '}
                    Recovered Tank: {run.destination_before_liters ?? '—'} →{' '}
                    {run.destination_after_liters ?? '—'} L
                  </p>
                )}
                {run.verification_note && (
                  <p className="mt-1.5 text-xs text-slate-700">{run.verification_note}</p>
                )}
              </div>
            ))}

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
                  Showing {offset + 1}–{offset + recoveryRuns.length}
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
        )}
      </div>
    </section>
  )
}
