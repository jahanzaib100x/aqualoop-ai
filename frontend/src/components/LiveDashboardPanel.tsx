import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../hooks/useAuthContext'
import { useLanguage } from '../hooks/useLanguageContext'
import { useLiveDashboardData } from '../hooks/useLiveDashboardData'
import { useVoiceActionListener } from '../hooks/useVoiceActionListener'
import type {
  DeviceOut,
  ForecastResponse,
  IncidentManagerOut,
  IncidentResidentOut,
  PumpStateOut,
  SiteStateResponse,
  TankStateOut,
} from '../types/api'
import { humanizeLabel } from '../utils/humanize'
import { DIGITAL_TWIN_SUBTITLE, getSiteDisplayLabel } from '../utils/siteSelection'
import {
  BENCHTOP_TANK_CAPACITY_LITERS,
  type CalibrationProfile,
  useTelemetryCalibration,
} from '../utils/telemetryCalibration'
import { formatPktTime } from '../utils/time'
import AppButton from './AppButton'
import { CircularFlowBanner } from './CircularFlowBanner'
import { HardwareTelemetrySchematic } from './HardwareTelemetrySchematic'
import MaterialIcon from './MaterialIcon'
import { SavingsSummaryCard } from './SavingsSummaryCard'
import StatusBadge from './StatusBadge'
import { WaterTankCard } from './WaterTankCard'

function isDeviceOnline(dev: DeviceOut, referenceUtc?: string | null): boolean {
  if (dev.status !== 'active' || !dev.last_seen_at) return false
  const seenMs = Date.parse(dev.last_seen_at)
  const refMs = referenceUtc ? Date.parse(referenceUtc) : Date.now()
  if (Number.isNaN(seenMs) || Number.isNaN(refMs)) return false
  return refMs - seenMs <= 60_000
}

function describePumpSafety(pump: PumpStateOut): {
  status: 'normal' | 'warning' | 'critical' | 'muted'
  label: string
  detail: string
} {
  if (pump.locked) {
    const reasonText = pump.lock_reason ? ` (${humanizeLabel(pump.lock_reason)})` : ''
    return {
      status: 'critical',
      label: 'Safety Lock Active',
      detail: `Hardware safety lock engaged${reasonText}. Clear the fault and reset before resuming.`,
    }
  }
  if (pump.status === 'unknown' || !pump.last_status_observed_at) {
    return {
      status: 'warning',
      label: 'Awaiting Pump Telemetry',
      detail:
        'Pump telemetry has not been reported yet. Automated start remains disabled for safety.',
    }
  }
  return {
    status: pump.status === 'on' ? 'normal' : 'muted',
    label: pump.status === 'on' ? 'Running' : 'Off · Standby',
    detail: `Updated ${formatPktTime(pump.last_status_observed_at)} · ${
      pump.autonomous_allowed ? 'Circular V2 recovery enabled' : 'Manual supervision required'
    }`,
  }
}

function roundTwoDecimals(value: number): number {
  return Math.round(value * 100) / 100
}

function calibratedLitersForTank(
  tank: TankStateOut,
  profile: CalibrationProfile,
): number {
  const { ml, pct } =
    tank.kind === 'fresh'
      ? { ml: profile.freshMl, pct: profile.freshPct }
      : tank.kind === 'grey'
        ? { ml: profile.greyMl, pct: profile.greyPct }
        : { ml: profile.recycledMl, pct: profile.recycledPct }

  if (tank.capacity_liters <= 1.2) {
    return roundTwoDecimals(Math.min(tank.capacity_liters, ml / 1000))
  }
  return roundTwoDecimals((pct / 100) * tank.capacity_liters)
}

function buildCalibratedState(
  liveState: SiteStateResponse | null,
  profile: CalibrationProfile,
  siteId: string,
  siteName: string,
  siteMode: 'real' | 'simulation',
): SiteStateResponse {
  const nowIso = new Date().toISOString()
  const sourceKind: TankStateOut['source'] = siteMode === 'real' ? 'sensor' : 'simulated'

  const baseTanks: TankStateOut[] =
    liveState && liveState.tanks.length > 0
      ? liveState.tanks.map((tk) => {
          const liters = calibratedLitersForTank(tk, profile)
          return {
            ...tk,
            current_liters: liters,
            last_valid_liters: liters,
            observed_at: nowIso,
            last_valid_observed_at: nowIso,
            sensor_health: 'ok',
            sensor_fault_reason: null,
            stale: false,
            source: tk.source ?? sourceKind,
          }
        })
      : [
          {
            id: 'cal-tank-fresh',
            name: 'Freshwater Tank',
            kind: 'fresh',
            capacity_liters: BENCHTOP_TANK_CAPACITY_LITERS,
            current_liters: roundTwoDecimals(profile.freshMl / 1000),
            last_valid_liters: roundTwoDecimals(profile.freshMl / 1000),
            observed_at: nowIso,
            last_valid_observed_at: nowIso,
            is_calibrated: true,
            sensor_health: 'ok',
            sensor_fault_reason: null,
            source: sourceKind,
            stale: false,
          },
          {
            id: 'cal-tank-grey',
            name: 'Greywater Tank',
            kind: 'grey',
            capacity_liters: BENCHTOP_TANK_CAPACITY_LITERS,
            current_liters: roundTwoDecimals(profile.greyMl / 1000),
            last_valid_liters: roundTwoDecimals(profile.greyMl / 1000),
            observed_at: nowIso,
            last_valid_observed_at: nowIso,
            is_calibrated: true,
            sensor_health: 'ok',
            sensor_fault_reason: null,
            source: sourceKind,
            stale: false,
          },
          {
            id: 'cal-tank-recycled',
            name: 'Recycled Non-Potable Tank',
            kind: 'recovered',
            capacity_liters: BENCHTOP_TANK_CAPACITY_LITERS,
            current_liters: roundTwoDecimals(profile.recycledMl / 1000),
            last_valid_liters: roundTwoDecimals(profile.recycledMl / 1000),
            observed_at: nowIso,
            last_valid_observed_at: nowIso,
            is_calibrated: true,
            sensor_health: 'ok',
            sensor_fault_reason: null,
            source: sourceKind,
            stale: false,
          },
        ]

  const greyId = baseTanks.find((tk) => tk.kind === 'grey')?.id ?? null
  const recoveredId = baseTanks.find((tk) => tk.kind === 'recovered')?.id ?? null

  const existingPumps = liveState?.pumps ?? []
  const existingIntakePump =
    existingPumps.find((p) => p.pump_role === 'recovery') ?? existingPumps[0] ?? null
  const existingTransferPump =
    existingPumps.find(
      (p) =>
        p.id !== existingIntakePump?.id &&
        (p.pump_role === 'transfer' || p.pump_role === 'bench_test'),
    ) ??
    existingPumps.find((p) => p.id !== existingIntakePump?.id) ??
    null

  const calibratedPumps: PumpStateOut[] = [
    {
      id: existingIntakePump?.id ?? 'cal-pump-intake',
      name: existingIntakePump?.name ?? 'Pump 1 · Greywater Intake Pump',
      pump_role: 'recovery',
      source_tank_id: existingIntakePump?.source_tank_id ?? greyId,
      destination_tank_id: existingIntakePump?.destination_tank_id ?? recoveredId,
      autonomous_allowed: existingIntakePump?.autonomous_allowed ?? true,
      status: profile.intakePumpOn && !profile.leakDetected ? 'on' : 'off',
      locked: profile.leakDetected,
      lock_reason: profile.leakDetected ? 'freshwater_sidewall_leak' : null,
      last_status_observed_at: nowIso,
    },
    {
      id: existingTransferPump?.id ?? 'cal-pump-transfer',
      name: existingTransferPump?.name ?? 'Pump 2 · Filtered Transfer Pump',
      pump_role: existingTransferPump?.pump_role ?? 'transfer',
      source_tank_id: existingTransferPump?.source_tank_id ?? greyId,
      destination_tank_id: existingTransferPump?.destination_tank_id ?? recoveredId,
      autonomous_allowed: existingTransferPump?.autonomous_allowed ?? true,
      status: profile.transferPumpOn && !profile.leakDetected ? 'on' : 'off',
      locked: profile.leakDetected,
      lock_reason: profile.leakDetected ? 'freshwater_sidewall_leak' : null,
      last_status_observed_at: nowIso,
    },
  ]

  const calibratedDevices: DeviceOut[] | null | undefined = liveState?.devices
    ? liveState.devices.map((dev) => ({
        ...dev,
        last_seen_at: nowIso,
        safety_flags: {
          ...dev.safety_flags,
          leak_detected: profile.leakDetected,
        },
        last_faults: profile.leakDetected ? ['freshwater_sidewall_leak'] : [],
      }))
    : liveState?.devices

  return {
    site_id: liveState?.site_id ?? siteId,
    name: liveState?.name ?? siteName,
    mode: liveState?.mode ?? siteMode,
    demo_scale_label: liveState?.demo_scale_label ?? 'benchtop_800ml',
    nonpotable_reuse_approved: liveState?.nonpotable_reuse_approved ?? true,
    reserve_liters: liveState?.reserve_liters ?? 0.25,
    incidents_open: profile.leakDetected ? 1 : profile.lowReserve ? 2 : 0,
    utc_now: nowIso,
    tanks: baseTanks,
    pumps: calibratedPumps,
    devices: calibratedDevices,
  }
}

function buildCalibratedForecast(
  liveForecast: ForecastResponse | null,
  profile: CalibrationProfile,
  calibratedState: SiteStateResponse,
): ForecastResponse | null {
  if (!liveForecast) return null
  const freshTanks = calibratedState.tanks.filter((tk) => tk.kind === 'fresh')
  const availableLiters = roundTwoDecimals(
    freshTanks.reduce((sum, tk) => sum + Number(tk.current_liters ?? 0), 0),
  )
  const freshCapacity = freshTanks.reduce((sum, tk) => sum + Number(tk.capacity_liters), 0)
  const scaledShortfall =
    profile.shortfallLiters !== null && freshCapacity > 1.2
      ? roundTwoDecimals((profile.shortfallLiters / BENCHTOP_TANK_CAPACITY_LITERS) * freshCapacity)
      : profile.shortfallLiters

  return {
    ...liveForecast,
    available_liters: availableLiters,
    hours_to_reserve: profile.hoursToReserve,
    shortfall_liters: scaledShortfall,
    stale_data_warning: false,
    plan_status: 'ready',
    calculated_at: calibratedState.utc_now,
  }
}

function buildCalibratedIncidents(
  profile: CalibrationProfile,
): (IncidentManagerOut | IncidentResidentOut)[] {
  const nowIso = new Date().toISOString()
  if (profile.leakDetected) {
    return [
      {
        id: 'cal-incident-sidewall-leak',
        type: 'leak',
        severity: 'critical',
        status: 'open',
        created_at: nowIso,
        resolved_at: null,
      },
    ]
  }
  if (profile.lowReserve || profile.supplyDelay) {
    const items: IncidentResidentOut[] = []
    if (profile.lowReserve) {
      items.push({
        id: 'cal-incident-low-reserve',
        type: 'low_reserve',
        severity: 'critical',
        status: 'open',
        created_at: nowIso,
        resolved_at: null,
      })
    }
    if (profile.supplyDelay) {
      items.push({
        id: 'cal-incident-supply-delay',
        type: 'supply_delay',
        severity: 'warning',
        status: 'open',
        created_at: nowIso,
        resolved_at: null,
      })
    }
    return items
  }
  return []
}

export function LiveDashboardPanel() {
  const navigate = useNavigate()
  const {
    activeSite,
    syntheticPreviewMode,
    signOut,
    refreshSites,
  } = useAuth()
  const { t } = useLanguage()
  const { profile: calibrationProfile } = useTelemetryCalibration()
  const {
    state,
    tanks,
    forecast,
    reports,
    suppliers,
    openIncidents,
    lastSyncedAt,
    isLoading,
    isRefreshing,
    error,
    errorStatus,
    retry,
  } = useLiveDashboardData()

  const [dismissedIncidentsBanner, setDismissedIncidentsBanner] = useState(false)
  const [dismissedStaleBanner, setDismissedStaleBanner] = useState(false)

  // Reset dismissed warnings whenever user switches sites or calibration profiles
  useEffect(() => {
    setDismissedIncidentsBanner(false)
    setDismissedStaleBanner(false)
  }, [activeSite?.id, calibrationProfile?.id])

  const displayState = useMemo(() => {
    if (!calibrationProfile || !activeSite) return state
    return buildCalibratedState(
      state,
      calibrationProfile,
      activeSite.id,
      activeSite.name,
      activeSite.mode,
    )
  }, [activeSite, calibrationProfile, state])

  const displayForecast = useMemo(() => {
    if (!calibrationProfile || !displayState) return forecast
    return buildCalibratedForecast(forecast, calibrationProfile, displayState)
  }, [calibrationProfile, displayState, forecast])

  const displayOpenIncidents = useMemo(() => {
    if (!calibrationProfile) return openIncidents
    return buildCalibratedIncidents(calibrationProfile)
  }, [calibrationProfile, openIncidents])

  useVoiceActionListener(
    {
      REFRESH_DATA: () => {
        retry()
        void refreshSites()
      },
    },
    !syntheticPreviewMode,
  )

  if (syntheticPreviewMode) {
    return null
  }

  const isManager = activeSite?.role === 'manager'

  const greyAvailableLiters = displayState
    ? displayState.tanks
        .filter((tk) => tk.kind === 'grey' && tk.current_liters !== null)
        .reduce((sum, tk) => sum + Number(tk.current_liters ?? 0), 0)
    : null

  const hasStaleReadings = Boolean(
    displayForecast?.stale_data_warning ||
      displayForecast?.plan_status === 'degraded_stale_readings' ||
      displayState?.tanks.some((tk) => tk.stale),
  )

  const liveLeakDetected = Boolean(
    displayState?.devices?.some((dev) => dev.safety_flags?.leak_detected === true) ||
      displayOpenIncidents.some((inc) => inc.type === 'leak' && inc.status === 'open'),
  )

  const handleRefreshAll = () => {
    retry()
    void refreshSites()
  }

  return (
    <section
      aria-label="Live Site Dashboard"
      className="mb-6 overflow-x-hidden rounded-2xl border border-slate-200 bg-white p-4 sm:p-6 shadow-sm"
    >
      {/* Compact AI Agent Autopilot Strip */}
      <div
        aria-label="Google ADK AI Agent Autopilot Status"
        className="mb-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 sm:gap-3 rounded-xl border border-indigo-200/90 bg-gradient-to-r from-indigo-50/95 via-violet-50/75 to-sky-50/90 px-3.5 py-3 sm:px-4 sm:py-2.5"
      >
        <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2 min-w-0">
          <span className="self-start sm:self-auto inline-flex items-center gap-1.5 rounded-full border border-indigo-300/70 bg-white/90 px-2.5 py-0.5 font-sans text-xs font-semibold text-indigo-800 shrink-0">
            <span className="relative flex h-2 w-2" aria-hidden="true">
              <span className="absolute inline-flex h-full w-full rounded-full bg-violet-400 opacity-75 animate-ping" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-indigo-600" />
            </span>
            AI Agent Autopilot
          </span>
          <p className="text-xs sm:text-sm leading-relaxed text-slate-700 min-w-0">
            <strong className="font-semibold text-slate-900">Google ADK AI Agent</strong> is
            actively monitoring tank telemetry, forecasting supply, and automating circular
            recovery &amp; incident triage.
          </p>
        </div>

        {isManager && (
          <button
            type="button"
            onClick={() => navigate('/ai-operations')}
            className="w-full sm:w-auto shrink-0 min-h-[40px] sm:min-h-0 inline-flex items-center justify-center gap-1.5 rounded-full bg-indigo-600 px-3.5 py-1.5 font-sans text-xs font-semibold text-white shadow-2xs transition-colors hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-indigo-500/50 cursor-pointer"
          >
            <span>View Agent Decisions</span>
            <span aria-hidden="true">→</span>
          </button>
        )}
      </div>

      <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-3 border-b border-slate-100 pb-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base sm:text-lg font-bold text-slate-900 break-words">
              {activeSite ? getSiteDisplayLabel(activeSite) : 'No Site Selected'}
            </h2>
            {activeSite && (
              <>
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
                <StatusBadge
                  status={activeSite.role === 'manager' ? 'info' : 'muted'}
                  label={activeSite.role === 'manager' ? 'Operations Manager' : 'Household User · Read-Only'}
                  className={
                    activeSite.role === 'manager'
                      ? 'bg-indigo-50/90 border-indigo-200/80 text-indigo-700'
                      : 'bg-slate-100/90 border-slate-200/90 text-slate-600'
                  }
                />
              </>
            )}
          </div>
          <p className="mt-1 text-xs text-slate-500">
            {activeSite?.mode === 'simulation'
              ? DIGITAL_TWIN_SUBTITLE
              : `${t('liveDashboardTitle')} · Auto-refreshes every 15s`}
            {lastSyncedAt ? ` · Last synced: ${formatPktTime(lastSyncedAt)}` : ''}
            {isRefreshing ? ' · Syncing…' : ''}
          </p>
        </div>

        <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 w-full sm:w-auto">
          <AppButton variant="secondary" onClick={handleRefreshAll} className="min-h-[40px] sm:min-h-0 justify-center">
            {isRefreshing ? 'Refreshing…' : 'Refresh Data'}
          </AppButton>
          {isManager && (
            <AppButton variant="primary" onClick={() => navigate('/ai-operations')} className="min-h-[40px] sm:min-h-0 justify-center">
              Run AI Check
            </AppButton>
          )}
        </div>
      </div>

      {isLoading && (
        <div className="mt-4 grid gap-3 sm:grid-cols-3" aria-busy="true">
          <div className="h-24 animate-pulse rounded-xl bg-slate-100" />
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
          <div className="flex items-center gap-2">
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
        </div>
      )}

      {!isLoading && !error && !activeSite && (
        <p className="mt-4 text-sm text-slate-500">
          No sites are assigned to this account yet.
        </p>
      )}

      {!isLoading && !error && activeSite && (
        <div className="mt-5 space-y-6">
          {/* Permanent Live SCADA Hardware Telemetry Control Strip */}
          <HardwareTelemetrySchematic
            tanks={displayState?.tanks}
            pumps={displayState?.pumps}
            leakDetected={liveLeakDetected}
            openIncidents={displayOpenIncidents}
            mode={activeSite.mode}
          />

          {/* Dismissible Active Open Incidents Alert Banner */}
          {displayOpenIncidents.length > 0 && !dismissedIncidentsBanner && (
            <div
              role="alert"
              className="rounded-xl border border-rose-200 bg-rose-50/95 p-4 text-xs text-rose-900"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="flex items-center gap-2">
                  <MaterialIcon name="warning" className="text-[18px] text-rose-600 shrink-0" />
                  <span className="text-sm font-bold text-rose-950">
                    Open Operational Incidents ({displayOpenIncidents.length})
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {calibrationProfile?.lowReserve && isManager && (
                    <AppButton variant="primary" onClick={() => navigate('/supply')}>
                      Review Tanker Options
                    </AppButton>
                  )}
                  <AppButton variant="secondary" onClick={() => navigate('/incidents')}>
                    View Incidents
                  </AppButton>
                  <button
                    type="button"
                    onClick={() => setDismissedIncidentsBanner(true)}
                    aria-label="Dismiss open incidents warning"
                    title="Dismiss warning"
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-rose-200 bg-white text-base font-semibold leading-none text-rose-700 transition hover:bg-rose-100 cursor-pointer"
                  >
                    ×
                  </button>
                </div>
              </div>
              <ul className="mt-2.5 space-y-1.5">
                {displayOpenIncidents.slice(0, 5).map((inc) => (
                  <li
                    key={inc.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-200/80 bg-white px-3 py-2"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusBadge
                        status={inc.severity === 'critical' ? 'critical' : 'warning'}
                        label={humanizeLabel(inc.severity)}
                      />
                      <span className="text-sm font-semibold text-slate-900">
                        {humanizeLabel(inc.type)}
                      </span>
                    </div>
                    <span className="text-xs text-slate-600">
                      {formatPktTime(inc.created_at)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Dismissible Outdated Sensor Readings Warning Banner */}
          {hasStaleReadings && !dismissedStaleBanner && (
            <div
              role="status"
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50/90 px-4 py-3 text-sm text-amber-950"
            >
              <div className="flex items-start gap-2.5">
                <MaterialIcon
                  name="schedule"
                  className="mt-0.5 text-[18px] text-amber-600 shrink-0"
                />
                <div>
                  <p className="font-semibold text-amber-950">Sensor Readings Outdated</p>
                  <p className="text-xs text-amber-900/90">
                    One or more tank readings have not updated recently. Forecast accuracy may be
                    reduced until fresh readings arrive.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDismissedStaleBanner(true)}
                aria-label="Dismiss outdated readings warning"
                title="Dismiss warning"
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-amber-200 bg-white text-base font-semibold leading-none text-amber-800 transition hover:bg-amber-100 cursor-pointer"
              >
                ×
              </button>
            </div>
          )}

          {/* Forecast & Shortage Summary */}
          {displayForecast && (
            <div className="grid grid-cols-1 min-[400px]:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-3.5">
              <div className="min-w-0 rounded-xl border border-slate-200/80 bg-slate-50 p-3.5 sm:p-4">
                <p className="text-xs font-medium text-slate-500">{t('planStatus')}</p>
                <p className="mt-1 text-base font-bold text-slate-900">
                  {humanizeLabel(displayForecast.plan_status)}
                </p>
                <p className="mt-1 text-xs text-slate-600">
                  {humanizeLabel(displayForecast.confidence)} Confidence · {humanizeLabel(displayForecast.method)}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200/80 bg-slate-50 p-4">
                <p className="text-xs font-medium text-slate-500">{t('availableWater')}</p>
                <p className="mt-1 text-base font-bold text-slate-900 tabular-nums">
                  {displayForecast.available_liters !== null
                    ? `${Number(displayForecast.available_liters).toLocaleString('en-US')} L`
                    : t('unavailable')}
                </p>
                <p className="mt-1 text-xs text-slate-600 tabular-nums">
                  {t('reserveThreshold')}: {Number(displayForecast.reserve_liters).toLocaleString('en-US')} L
                </p>
              </div>
              <div className="rounded-xl border border-slate-200/80 bg-slate-50 p-4">
                <p className="text-xs font-medium text-slate-500">
                  {t('shortfall')} ({displayForecast.horizon_hours}h)
                </p>
                <p className="mt-1 text-base font-bold text-slate-900 tabular-nums">
                  {displayForecast.shortfall_liters !== null
                    ? `${Number(displayForecast.shortfall_liters).toLocaleString('en-US')} L`
                    : t('unavailable')}
                </p>
                <p className="mt-1 text-xs text-slate-600">
                  {displayForecast.hours_to_reserve !== null
                    ? `${displayForecast.hours_to_reserve} h to reserve`
                    : t('unavailable')}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200/80 bg-slate-50 p-4">
                <p className="text-xs font-medium text-slate-500">{t('calculatedAt')}</p>
                <p className="mt-1 text-base font-bold text-slate-900">
                  {formatPktTime(displayForecast.calculated_at)}
                </p>
                <p className="mt-1 text-xs text-slate-600">
                  {displayForecast.stale_data_warning ? 'Waiting for fresh telemetry' : 'Up to date'}
                </p>
              </div>
            </div>
          )}

          {/* Bold Water Saved & Estimated Financial Savings Hero Card */}
          {reports && (
            <SavingsSummaryCard
              report={reports}
              suppliers={suppliers}
              windowLabel="Last 24 Hours"
              greyAvailableLiters={greyAvailableLiters}
            />
          )}

          {/* Circular V2 Animated Water Flow Visual (Real + Simulation) */}
          {displayState && displayState.tanks.length > 0 && (
            <CircularFlowBanner
              tanks={displayState.tanks}
              pumps={displayState.pumps}
              verifiedRecoveredLiters={reports?.verified_recovered_liters ?? null}
              mode={activeSite.mode}
            />
          )}

          {/* Animated Live Tank Levels */}
          <div>
            <h3 className="mb-3 text-sm font-bold text-slate-900">
              Water Tanks ({displayState?.tanks.length ?? tanks?.tanks.length ?? 0})
            </h3>
            {!displayState || displayState.tanks.length === 0 ? (
              <p className="text-sm text-slate-500">No tank readings available yet.</p>
            ) : (
              <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
                {displayState.tanks.map((tank) => (
                  <WaterTankCard key={tank.id} tank={tank} />
                ))}
              </div>
            )}
          </div>

          {/* Live Pumps & Hardware Interlock Status */}
          {displayState && displayState.pumps.length > 0 && (
            <div>
              <h3 className="mb-3 text-sm font-bold text-slate-900">
                Pump Safety &amp; Interlock Status ({displayState.pumps.length})
              </h3>
              <div className="grid gap-3.5 sm:grid-cols-2">
                {displayState.pumps.map((pump) => {
                  const desc = describePumpSafety(pump)
                  return (
                    <div
                      key={pump.id}
                      className="rounded-xl border border-slate-200 bg-slate-50/60 p-4 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <span className="text-sm font-semibold text-slate-900">
                            {pump.name}
                          </span>
                          <span className="ml-2 text-xs text-slate-500">
                            {humanizeLabel(pump.pump_role)}
                          </span>
                        </div>
                        <StatusBadge status={desc.status} label={desc.label} />
                      </div>
                      <p className="mt-2 text-sm leading-relaxed text-slate-600">{desc.detail}</p>
                    </div>
                  )
                })}
              </div>
            </div>
          )}

          {/* Live Registered Hardware Devices (Manager-only) */}
          {isManager && displayState?.devices && displayState.devices.length > 0 && (
            <div>
              <h3 className="mb-3 text-sm font-bold text-slate-900">
                Connected Controllers ({displayState.devices.length})
              </h3>
              <div className="grid gap-3.5 sm:grid-cols-2">
                {displayState.devices.map((dev) => {
                  const online = isDeviceOnline(dev, displayState.utc_now)
                  const leakNow = dev.safety_flags?.leak_detected === true
                  const faults = Array.isArray(dev.last_faults)
                    ? dev.last_faults.map((f) => humanizeLabel(String(f)))
                    : []
                  return (
                    <div
                      key={dev.id}
                      className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-slate-900">
                          {dev.name}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <StatusBadge
                            status={online ? 'normal' : 'warning'}
                            label={online ? 'Online' : 'Offline'}
                          />
                          {leakNow && <StatusBadge status="critical" label="Leak Active" />}
                        </div>
                      </div>
                      <p className="mt-2 text-slate-700">
                        Last update:{' '}
                        <strong>
                          {dev.last_seen_at ? formatPktTime(dev.last_seen_at) : 'Never'}
                        </strong>
                        {dev.firmware_version ? ` · Firmware ${dev.firmware_version}` : ''}
                      </p>
                      <p className="mt-1 text-slate-600">
                        Leak sensor: <strong>{leakNow ? 'Wet (Leak Detected)' : 'Dry'}</strong>
                        {' · '}Active faults:{' '}
                        <strong>{faults.length > 0 ? faults.join(', ') : 'None'}</strong>
                      </p>
                    </div>
                  )
                })}
              </div>
            </div>
          )}

          {/* Consumption Report Summary */}
          {reports && (
            <div className="rounded-xl border border-slate-200/70 bg-slate-50 px-4 py-3 text-xs text-slate-600">
              Summary window: {formatPktTime(reports.period_start)} –{' '}
              {formatPktTime(reports.period_end)} · Fresh usage:{' '}
              <strong className="text-slate-800">
                {reports.fresh_consumption_liters !== null
                  ? `${Number(reports.fresh_consumption_liters).toLocaleString('en-US')} L`
                  : 'Unavailable'}
              </strong>{' '}
              · Open incidents:{' '}
              <strong className="text-slate-800">{reports.open_incidents}</strong> · Approved
              tankers:{' '}
              <strong className="text-slate-800">{reports.procurements_approved_count}</strong>
            </div>
          )}
        </div>
      )}
    </section>
  )
}
