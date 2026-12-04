import { useAuth } from '../hooks/useAuthContext'
import { useLanguage } from '../hooks/useLanguageContext'
import { useLiveWaterNetwork } from '../hooks/useLiveWaterNetwork'
import type { DeviceOut, PumpStateOut } from '../types/api'
import { formatPktTime } from '../utils/time'
import AppButton from './AppButton'
import StatusBadge from './StatusBadge'

function isDeviceOnline(dev: DeviceOut, referenceUtc?: string | null): boolean {
  if (dev.status !== 'active' || !dev.last_seen_at) return false
  const seenMs = Date.parse(dev.last_seen_at)
  const refMs = referenceUtc ? Date.parse(referenceUtc) : Date.now()
  if (Number.isNaN(seenMs) || Number.isNaN(refMs)) return false
  return refMs - seenMs <= 60_000
}

function getPumpDisplay(pump: PumpStateOut): {
  status: 'normal' | 'warning' | 'critical' | 'muted'
  label: string
  note: string
} {
  if (pump.locked) {
    return {
      status: 'critical',
      label: 'FAULT LOCKED',
      note: `Locked${pump.lock_reason ? `: ${pump.lock_reason}` : ''}. Physical reset required.`,
    }
  }
  if (pump.status === 'unknown' || !pump.last_status_observed_at) {
    return {
      status: 'warning',
      label: 'Unreported · Uncommissioned',
      note: 'Pump status not reported by device (not verified safe/unlocked). Autonomous START disabled.',
    }
  }
  return {
    status: pump.status === 'on' ? 'normal' : 'muted',
    label: `Reported: ${pump.status.toUpperCase()}`,
    note: `Last reported ${formatPktTime(pump.last_status_observed_at)} · ${
      pump.autonomous_allowed ? 'Autonomous recovery eligible' : 'Supervised manual only'
    }`,
  }
}

export function LiveWaterNetworkPanel() {
  const { activeSite, session, signOut } = useAuth()
  const { t } = useLanguage()
  const {
    siteState,
    supplyEvents,
    recoveryRuns,
    lastSyncedAt,
    isLoading,
    isRefreshing,
    error,
    errorStatus,
    retry,
  } = useLiveWaterNetwork()

  if (!session || !activeSite) {
    return null
  }

  const isManager = activeSite.role === 'manager'
  const isSim = activeSite.mode === 'simulation'

  return (
    <section
      aria-label="Live Water Network"
      className="mb-6 overflow-x-hidden rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-semibold text-slate-900">
              {t('liveWaterNetwork')} — {activeSite.name}
            </h2>
            <StatusBadge
              status={isSim ? 'simulated' : 'normal'}
              label={isSim ? 'Digital Twin / Simulation' : 'Physical Prototype / Real'}
            />
            <StatusBadge
              status={isManager ? 'info' : 'muted'}
              label={isManager ? 'Manager' : 'Resident'}
            />
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Live backend state · Auto-refreshes every 15s
            {lastSyncedAt ? ` · Last synced: ${formatPktTime(lastSyncedAt)}` : ''}
          </p>
        </div>

        <AppButton variant="secondary" onClick={retry}>
          {isRefreshing ? 'Refreshing…' : 'Refresh Network'}
        </AppButton>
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

      {!isLoading && !error && siteState && (
        <div className="mt-4 space-y-5">
          {/* Tanks */}
          <div>
            <h3 className="mb-2 text-sm font-semibold text-slate-800">
              Tanks ({siteState.tanks.length})
            </h3>
            {siteState.tanks.length === 0 ? (
              <p className="text-xs text-slate-500">No tanks registered.</p>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {siteState.tanks.map((tank) => {
                  const hasValidReading =
                    tank.current_liters !== null &&
                    tank.sensor_health !== 'invalid' &&
                    tank.sensor_health !== 'disconnected'
                  return (
                    <div
                      key={tank.id}
                      className="rounded-xl border border-slate-200 p-3 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-slate-900">
                          {tank.name} ({tank.kind})
                        </span>
                        <StatusBadge
                          status={hasValidReading ? 'normal' : 'warning'}
                          label={tank.sensor_health}
                        />
                      </div>
                      <p className="mt-1.5 text-base font-bold text-slate-900">
                        {hasValidReading
                          ? `${tank.current_liters} / ${tank.capacity_liters} L`
                          : `Reading unavailable (Cap: ${tank.capacity_liters} L)`}
                      </p>
                      <p className="mt-1 text-slate-500">
                        Source: {tank.source ?? 'none'} ·{' '}
                        {tank.observed_at
                          ? formatPktTime(tank.observed_at)
                          : 'No timestamp'}
                      </p>
                    </div>
                  )
                })}
              </div>
            )}
          </div>

          {/* Pumps */}
          <div>
            <h3 className="mb-2 text-sm font-semibold text-slate-800">
              Pumps ({siteState.pumps.length})
            </h3>
            {siteState.pumps.length === 0 ? (
              <p className="text-xs text-slate-500">No pumps registered.</p>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                {siteState.pumps.map((pump) => {
                  const display = getPumpDisplay(pump)
                  return (
                    <div
                      key={pump.id}
                      className="rounded-xl border border-slate-200 p-3 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-slate-900">
                          {pump.name} ({pump.pump_role})
                        </span>
                        <StatusBadge status={display.status} label={display.label} />
                      </div>
                      <p
                        className={`mt-1.5 ${
                          pump.locked ? 'font-medium text-rose-700' : 'text-slate-600'
                        }`}
                      >
                        {display.note}
                      </p>
                    </div>
                  )
                })}
              </div>
            )}
          </div>

          {/* Manager-only Registered Devices */}
          {isManager && siteState.devices && (
            <div>
              <h3 className="mb-2 text-sm font-semibold text-slate-800">
                Registered Devices ({siteState.devices.length}) · Manager Only
              </h3>
              {siteState.devices.length === 0 ? (
                <p className="text-xs text-slate-500">No devices registered.</p>
              ) : (
                <div className="grid gap-3 sm:grid-cols-2">
                  {siteState.devices.map((dev) => {
                    const online = isDeviceOnline(dev, siteState.utc_now)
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
                          <span className="font-semibold text-slate-900">
                            {dev.name} ({dev.device_kind})
                          </span>
                          <div className="flex items-center gap-1.5">
                            <StatusBadge
                              status={online ? 'normal' : 'warning'}
                              label={online ? 'Online (Live)' : 'Stale / Offline'}
                            />
                            {leakNow && <StatusBadge status="critical" label="LEAK ACTIVE" />}
                          </div>
                        </div>
                        <p className="mt-1 text-slate-600">
                          Last seen:{' '}
                          <strong>
                            {dev.last_seen_at ? formatPktTime(dev.last_seen_at) : 'Never'}
                          </strong>
                          {dev.firmware_version ? ` · FW ${dev.firmware_version}` : ''}
                          {` · boot #${dev.last_boot_id} / seq #${dev.last_sequence}`}
                        </p>
                        <p className="mt-1 text-slate-600">
                          Leak probe: <strong>{leakNow ? 'WET (LEAK)' : 'DRY'}</strong> · Faults:{' '}
                          <strong>{faults.length > 0 ? faults.join(', ') : 'none'}</strong>
                        </p>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          )}

          {/* Supply Events & Recovery Runs Summary */}
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-slate-100 bg-slate-50 p-3 text-xs">
              <p className="font-semibold text-slate-900">
                Supply Events ({supplyEvents.length})
              </p>
              {supplyEvents.length === 0 ? (
                <p className="mt-1 text-slate-500">No supply events.</p>
              ) : (
                <ul className="mt-1.5 space-y-1 text-slate-600">
                  {supplyEvents.slice(0, 5).map((ev) => (
                    <li key={ev.id}>
                      {ev.expected_liters} L · <strong>{ev.status}</strong> ·{' '}
                      {formatPktTime(ev.expected_at)}
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="rounded-xl border border-slate-100 bg-slate-50 p-3 text-xs">
              <p className="font-semibold text-slate-900">
                Recovery Runs ({recoveryRuns.length})
              </p>
              {recoveryRuns.length === 0 ? (
                <p className="mt-1 text-slate-500">No recovery runs.</p>
              ) : (
                <ul className="mt-1.5 space-y-1 text-slate-600">
                  {recoveryRuns.slice(0, 5).map((run) => (
                    <li key={run.id}>
                      <strong>{run.status.replace(/_/g, ' ')}</strong>
                      {run.verified_liters !== null ? ` (${run.verified_liters} L verified)` : ''} ·{' '}
                      {formatPktTime(run.created_at)}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  )
}
