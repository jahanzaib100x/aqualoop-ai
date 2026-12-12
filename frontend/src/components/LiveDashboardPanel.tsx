import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../hooks/useAuthContext'
import { useLanguage } from '../hooks/useLanguageContext'
import { useLiveDashboardData } from '../hooks/useLiveDashboardData'
import { useVoiceActionListener } from '../hooks/useVoiceActionListener'
import type { DeviceOut, PumpStateOut } from '../types/api'
import { humanizeLabel } from '../utils/humanize'
import { DIGITAL_TWIN_SUBTITLE, getSiteDisplayLabel } from '../utils/siteSelection'
import { formatPktTime } from '../utils/time'
import AppButton from './AppButton'
import { CircularFlowBanner } from './CircularFlowBanner'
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

export function LiveDashboardPanel() {
  const navigate = useNavigate()
  const {
    activeSite,
    syntheticPreviewMode,
    signOut,
    refreshSites,
  } = useAuth()
  const { t } = useLanguage()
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

  // Reset dismissed warnings whenever user switches sites
  useEffect(() => {
    setDismissedIncidentsBanner(false)
    setDismissedStaleBanner(false)
  }, [activeSite?.id])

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

  const greyAvailableLiters = state
    ? state.tanks
        .filter((tk) => tk.kind === 'grey' && tk.current_liters !== null)
        .reduce((sum, tk) => sum + Number(tk.current_liters ?? 0), 0)
    : null

  const hasStaleReadings = Boolean(
    forecast?.stale_data_warning ||
      forecast?.plan_status === 'degraded_stale_readings' ||
      state?.tanks.some((tk) => tk.stale),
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
          {/* Dismissible Active Open Incidents Alert Banner */}
          {openIncidents.length > 0 && !dismissedIncidentsBanner && (
            <div
              role="alert"
              className="rounded-xl border border-rose-200 bg-rose-50/95 p-4 text-xs text-rose-900"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="flex items-center gap-2">
                  <MaterialIcon name="warning" className="text-[18px] text-rose-600 shrink-0" />
                  <span className="text-sm font-bold text-rose-950">
                    Open Operational Incidents ({openIncidents.length})
                  </span>
                </div>
                <div className="flex items-center gap-2">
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
                {openIncidents.slice(0, 5).map((inc) => (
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
          {forecast && (
            <div className="grid grid-cols-1 min-[400px]:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-3.5">
              <div className="min-w-0 rounded-xl border border-slate-200/80 bg-slate-50 p-3.5 sm:p-4">
                <p className="text-xs font-medium text-slate-500">{t('planStatus')}</p>
                <p className="mt-1 text-base font-bold text-slate-900">
                  {humanizeLabel(forecast.plan_status)}
                </p>
                <p className="mt-1 text-xs text-slate-600">
                  {humanizeLabel(forecast.confidence)} Confidence · {humanizeLabel(forecast.method)}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200/80 bg-slate-50 p-4">
                <p className="text-xs font-medium text-slate-500">{t('availableWater')}</p>
                <p className="mt-1 text-base font-bold text-slate-900 tabular-nums">
                  {forecast.available_liters !== null
                    ? `${Number(forecast.available_liters).toLocaleString('en-US')} L`
                    : t('unavailable')}
                </p>
                <p className="mt-1 text-xs text-slate-600 tabular-nums">
                  {t('reserveThreshold')}: {Number(forecast.reserve_liters).toLocaleString('en-US')} L
                </p>
              </div>
              <div className="rounded-xl border border-slate-200/80 bg-slate-50 p-4">
                <p className="text-xs font-medium text-slate-500">
                  {t('shortfall')} ({forecast.horizon_hours}h)
                </p>
                <p className="mt-1 text-base font-bold text-slate-900 tabular-nums">
                  {forecast.shortfall_liters !== null
                    ? `${Number(forecast.shortfall_liters).toLocaleString('en-US')} L`
                    : t('unavailable')}
                </p>
                <p className="mt-1 text-xs text-slate-600">
                  {forecast.hours_to_reserve !== null
                    ? `${forecast.hours_to_reserve} h to reserve`
                    : t('unavailable')}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200/80 bg-slate-50 p-4">
                <p className="text-xs font-medium text-slate-500">{t('calculatedAt')}</p>
                <p className="mt-1 text-base font-bold text-slate-900">
                  {formatPktTime(forecast.calculated_at)}
                </p>
                <p className="mt-1 text-xs text-slate-600">
                  {forecast.stale_data_warning ? 'Waiting for fresh telemetry' : 'Up to date'}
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
          {state && state.tanks.length > 0 && (
            <CircularFlowBanner
              tanks={state.tanks}
              pumps={state.pumps}
              verifiedRecoveredLiters={reports?.verified_recovered_liters ?? null}
              mode={activeSite.mode}
            />
          )}

          {/* Animated Live Tank Levels */}
          <div>
            <h3 className="mb-3 text-sm font-bold text-slate-900">
              Water Tanks ({state?.tanks.length ?? tanks?.tanks.length ?? 0})
            </h3>
            {!state || state.tanks.length === 0 ? (
              <p className="text-sm text-slate-500">No tank readings available yet.</p>
            ) : (
              <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
                {state.tanks.map((tank) => (
                  <WaterTankCard key={tank.id} tank={tank} />
                ))}
              </div>
            )}
          </div>

          {/* Live Pumps & Hardware Interlock Status */}
          {state && state.pumps.length > 0 && (
            <div>
              <h3 className="mb-3 text-sm font-bold text-slate-900">
                Pump Safety &amp; Interlock Status ({state.pumps.length})
              </h3>
              <div className="grid gap-3.5 sm:grid-cols-2">
                {state.pumps.map((pump) => {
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
          {isManager && state?.devices && state.devices.length > 0 && (
            <div>
              <h3 className="mb-3 text-sm font-bold text-slate-900">
                Connected Controllers ({state.devices.length})
              </h3>
              <div className="grid gap-3.5 sm:grid-cols-2">
                {state.devices.map((dev) => {
                  const online = isDeviceOnline(dev, state.utc_now)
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
