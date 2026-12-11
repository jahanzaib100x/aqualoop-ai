import { useNavigate } from 'react-router-dom'
import { useAuth } from '../hooks/useAuthContext'
import { useLanguage } from '../hooks/useLanguageContext'
import { useLiveDashboardData } from '../hooks/useLiveDashboardData'
import type { DeviceOut, PumpStateOut } from '../types/api'
import { formatPktTime } from '../utils/time'
import AppButton from './AppButton'
import { SavingsSummaryCard } from './SavingsSummaryCard'
import StatusBadge from './StatusBadge'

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
    return {
      status: 'critical',
      label: 'FAULT LOCKED',
      detail: `Hardware interlock active${pump.lock_reason ? ` (${pump.lock_reason})` : ''}. Physical reset required.`,
    }
  }
  if (pump.status === 'unknown' || !pump.last_status_observed_at) {
    return {
      status: 'warning',
      label: 'Unreported · Uncommissioned',
      detail:
        'Pump telemetry not reported by edge node (not verified safe/unlocked). Autonomous START disabled.',
    }
  }
  return {
    status: pump.status === 'on' ? 'normal' : 'muted',
    label: `Reported: ${pump.status.toUpperCase()}`,
    detail: `Observed ${formatPktTime(pump.last_status_observed_at)} · ${
      pump.autonomous_allowed ? 'Circular V2 autonomous eligible' : 'Supervised manual control only'
    }`,
  }
}

export function LiveDashboardPanel() {
  const navigate = useNavigate()
  const {
    sites,
    activeSite,
    setActiveSiteId,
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

  if (syntheticPreviewMode) {
    return null
  }

  const isManager = activeSite?.role === 'manager'

  const greyAvailableLiters = state
    ? state.tanks
        .filter((tk) => tk.kind === 'grey' && tk.current_liters !== null)
        .reduce((sum, tk) => sum + Number(tk.current_liters ?? 0), 0)
    : null

  const handleRefreshAll = () => {
    retry()
    void refreshSites()
  }

  return (
    <section
      aria-label="Live Site Dashboard"
      className="mb-6 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-semibold text-slate-900">
              {activeSite ? activeSite.name : 'No Site Selected'}
            </h2>
            {activeSite && (
              <>
                <StatusBadge
                  status={activeSite.mode === 'real' ? 'normal' : 'simulated'}
                  label={activeSite.mode === 'real' ? 'Physical Prototype (Real)' : 'Digital Twin (Simulation)'}
                />
                <StatusBadge
                  status={activeSite.role === 'manager' ? 'info' : 'muted'}
                  label={activeSite.role === 'manager' ? 'Manager' : 'Resident (Read-Only)'}
                />
              </>
            )}
          </div>
          <p className="mt-1 text-xs text-slate-500">
            {t('liveDashboardTitle')} · Auto-refreshes every 15s
            {lastSyncedAt ? ` · Last synced: ${formatPktTime(lastSyncedAt)}` : ''}
            {isRefreshing ? ' · Syncing…' : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {sites.length > 0 && (
            <select
              aria-label="Select site"
              value={activeSite?.id ?? ''}
              onChange={(e) => setActiveSiteId(e.target.value)}
              className="max-w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900"
            >
              {sites.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.mode === 'real' ? 'Real' : 'Simulation'} · {s.role})
                </option>
              ))}
            </select>
          )}
          <AppButton variant="secondary" onClick={handleRefreshAll}>
            {isRefreshing ? 'Refreshing…' : 'Refresh Data'}
          </AppButton>
          {isManager && (
            <AppButton variant="primary" onClick={() => navigate('/ai-operations')}>
              Run Vertex AI Agent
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
                Sign in again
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
        <div className="mt-4 space-y-5">
          {/* Active Open Incidents Alert Strip (surfaces real ESP32 critical leak immediately) */}
          {openIncidents.length > 0 && (
            <div
              role="alert"
              className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-900"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-semibold text-rose-950">
                  Open Operational Incidents ({openIncidents.length})
                </span>
                <AppButton variant="secondary" onClick={() => navigate('/incidents')}>
                  Inspect Incidents
                </AppButton>
              </div>
              <ul className="mt-2 space-y-1.5">
                {openIncidents.slice(0, 5).map((inc) => {
                  const eventId =
                    'details' in inc && typeof inc.details?.event_id === 'string'
                      ? inc.details.event_id
                      : null
                  return (
                    <li
                      key={inc.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-200/80 bg-white px-3 py-2"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <StatusBadge
                          status={inc.severity === 'critical' ? 'critical' : 'warning'}
                          label={inc.severity}
                        />
                        <span className="font-semibold uppercase text-slate-900">
                          {inc.type.replace(/_/g, ' ')}
                        </span>
                        {eventId && (
                          <span className="font-mono text-[11px] text-slate-600">
                            event: {eventId}
                          </span>
                        )}
                      </div>
                      <span className="text-slate-600">
                        {formatPktTime(inc.created_at)}
                      </span>
                    </li>
                  )
                })}
              </ul>
            </div>
          )}

          {/* Forecast & Shortage Summary */}
          {forecast && (
            <div className="grid gap-3 sm:grid-cols-4">
              <div className="rounded-xl border border-slate-100 bg-slate-50 p-3">
                <p className="text-xs text-slate-500">{t('planStatus')}</p>
                <p className="mt-1 text-sm font-semibold text-slate-900">
                  {forecast.plan_status}
                </p>
                <p className="mt-0.5 text-xs text-slate-500">
                  {forecast.confidence} ({forecast.method})
                </p>
              </div>
              <div className="rounded-xl border border-slate-100 bg-slate-50 p-3">
                <p className="text-xs text-slate-500">{t('availableWater')}</p>
                <p className="mt-1 text-sm font-semibold text-slate-900">
                  {forecast.available_liters !== null
                    ? `${forecast.available_liters} L`
                    : t('unavailable')}
                </p>
                <p className="mt-0.5 text-xs text-slate-500">
                  {t('reserveThreshold')}: {forecast.reserve_liters} L
                </p>
              </div>
              <div className="rounded-xl border border-slate-100 bg-slate-50 p-3">
                <p className="text-xs text-slate-500">
                  {t('shortfall')} ({forecast.horizon_hours}h)
                </p>
                <p className="mt-1 text-sm font-semibold text-slate-900">
                  {forecast.shortfall_liters !== null
                    ? `${forecast.shortfall_liters} L`
                    : t('unavailable')}
                </p>
                <p className="mt-0.5 text-xs text-slate-500">
                  {forecast.hours_to_reserve !== null
                    ? `${forecast.hours_to_reserve} h to reserve`
                    : t('unavailable')}
                </p>
              </div>
              <div className="rounded-xl border border-slate-100 bg-slate-50 p-3">
                <p className="text-xs text-slate-500">{t('calculatedAt')}</p>
                <p className="mt-1 text-sm font-semibold text-slate-900">
                  {formatPktTime(forecast.calculated_at)}
                </p>
                {forecast.stale_data_warning && (
                  <p className="mt-0.5 text-xs font-medium text-amber-700">
                    Stale data warning
                  </p>
                )}
              </div>
            </div>
          )}

          {/* Water Saved / Recovered & Estimated Financial Savings Summary */}
          {reports && (
            <SavingsSummaryCard
              report={reports}
              suppliers={suppliers}
              windowLabel="Last 24 hours"
              greyAvailableLiters={greyAvailableLiters}
            />
          )}

          {/* Live Registered Hardware Devices (Manager-only) */}
          {isManager && state?.devices && state.devices.length > 0 && (
            <div>
              <h3 className="mb-2 text-sm font-semibold text-slate-800">
                Edge Devices &amp; Hardware Telemetry ({state.devices.length})
              </h3>
              <div className="grid gap-3 sm:grid-cols-2">
                {state.devices.map((dev) => {
                  const online = isDeviceOnline(dev, state.utc_now)
                  const leakNow = dev.safety_flags?.leak_detected === true
                  const faults = Array.isArray(dev.last_faults)
                    ? dev.last_faults.map((f) => String(f))
                    : []
                  return (
                    <div
                      key={dev.id}
                      className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-slate-900">
                          {dev.name}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <StatusBadge
                            status={online ? 'normal' : 'warning'}
                            label={online ? 'Online (Live)' : 'Stale / Offline'}
                          />
                          {leakNow && <StatusBadge status="critical" label="LEAK ACTIVE" />}
                        </div>
                      </div>
                      <p className="mt-1.5 text-slate-700">
                        Last telemetry:{' '}
                        <strong>
                          {dev.last_seen_at ? formatPktTime(dev.last_seen_at) : 'Never'}
                        </strong>
                        {dev.firmware_version ? ` · FW ${dev.firmware_version}` : ''}
                        {` · boot #${dev.last_boot_id} / seq #${dev.last_sequence}`}
                      </p>
                      <p className="mt-1 text-slate-600">
                        Leak probe: <strong>{leakNow ? 'WET (LEAK DETECTED)' : 'DRY'}</strong>
                        {' · '}Fault flags:{' '}
                        <strong>{faults.length > 0 ? faults.join(', ') : 'none'}</strong>
                      </p>
                    </div>
                  )
                })}
              </div>
            </div>
          )}

          {/* Live Pumps & Hardware Interlock Status */}
          {state && state.pumps.length > 0 && (
            <div>
              <h3 className="mb-2 text-sm font-semibold text-slate-800">
                Pump Safety &amp; Interlock Status ({state.pumps.length})
              </h3>
              <div className="grid gap-3 sm:grid-cols-2">
                {state.pumps.map((pump) => {
                  const desc = describePumpSafety(pump)
                  return (
                    <div
                      key={pump.id}
                      className="rounded-xl border border-slate-200 p-3 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-slate-900">
                          {pump.name} ({pump.pump_role})
                        </span>
                        <StatusBadge status={desc.status} label={desc.label} />
                      </div>
                      <p className="mt-1.5 text-slate-600">{desc.detail}</p>
                    </div>
                  )
                })}
              </div>
            </div>
          )}

          {/* Tank Levels & Readings */}
          <div>
            <h3 className="mb-2 text-sm font-semibold text-slate-800">
              Tanks ({state?.tanks.length ?? tanks?.tanks.length ?? 0})
            </h3>
            {!state || state.tanks.length === 0 ? (
              <p className="text-sm text-slate-500">No tank readings available yet.</p>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {state.tanks.map((tank) => {
                  const hasValidReading =
                    tank.current_liters !== null &&
                    tank.sensor_health !== 'invalid' &&
                    tank.sensor_health !== 'disconnected'
                  return (
                    <div
                      key={tank.id}
                      className="rounded-xl border border-slate-200 p-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-slate-900">
                          {tank.name}
                        </span>
                        <StatusBadge
                          status={hasValidReading ? 'normal' : 'warning'}
                          label={tank.sensor_health}
                        />
                      </div>
                      <p className="mt-2 text-lg font-bold text-slate-900">
                        {hasValidReading
                          ? `${tank.current_liters} / ${tank.capacity_liters} L`
                          : `Reading unavailable (Cap: ${tank.capacity_liters} L)`}
                      </p>
                      <p className="mt-1 text-xs text-slate-500">
                        Source: {tank.source ?? 'none'} ·{' '}
                        {tank.observed_at
                          ? formatPktTime(tank.observed_at)
                          : 'No timestamp'}
                      </p>
                      {tank.stale && (
                        <p className="mt-1 text-xs font-medium text-amber-700">
                          Stale reading
                        </p>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </div>

          {/* Consumption Report Summary */}
          {reports && (
            <div className="rounded-xl border border-slate-100 bg-slate-50 p-3 text-xs text-slate-600">
              Report window: {formatPktTime(reports.period_start)} –{' '}
              {formatPktTime(reports.period_end)} · Fresh consumption:{' '}
              {reports.fresh_consumption_liters !== null
                ? `${reports.fresh_consumption_liters} L`
                : 'Unavailable'}{' '}
              · Open incidents: {reports.open_incidents} · Approved procurements:{' '}
              {reports.procurements_approved_count}
            </div>
          )}
        </div>
      )}
    </section>
  )
}
