import { useAuth } from '../hooks/useAuthContext'
import { useLanguage } from '../hooks/useLanguageContext'
import { useLiveWaterNetwork } from '../hooks/useLiveWaterNetwork'
import { useVoiceActionListener } from '../hooks/useVoiceActionListener'
import type { DeviceOut, PumpStateOut } from '../types/api'
import { humanizeLabel } from '../utils/humanize'
import { formatPktTime } from '../utils/time'
import AppButton from './AppButton'
import { CircularFlowBanner } from './CircularFlowBanner'
import StatusBadge from './StatusBadge'
import { WaterTankCard } from './WaterTankCard'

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
      label: 'Safety Lock Active',
      note: `Locked${pump.lock_reason ? `: ${humanizeLabel(pump.lock_reason)}` : ''}. Physical or manager safety reset required.`,
    }
  }
  if (pump.status === 'unknown' || !pump.last_status_observed_at) {
    return {
      status: 'warning',
      label: 'Awaiting Pump Telemetry',
      note: 'Pump telemetry has not been reported yet. Automated start remains disabled.',
    }
  }
  return {
    status: pump.status === 'on' ? 'normal' : 'muted',
    label: pump.status === 'on' ? 'Running' : 'Off · Standby',
    note: `Last reported ${formatPktTime(pump.last_status_observed_at)} · ${
      pump.autonomous_allowed ? 'Autonomous recovery enabled' : 'Supervised manual control'
    }`,
  }
}

export function LiveWaterNetworkPanel() {
  const { activeSite, session, syntheticPreviewMode, signOut } = useAuth()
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

  useVoiceActionListener(
    {
      REFRESH_DATA: () => {
        retry()
      },
    },
    Boolean(session && activeSite),
  )

  if (syntheticPreviewMode || !session || !activeSite) {
    return null
  }

  const isManager = activeSite.role === 'manager'
  const isSim = activeSite.mode === 'simulation'

  return (
    <section
      aria-label="Live Water Network"
      className="mb-6 overflow-x-hidden rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-bold text-slate-900">
              {t('liveWaterNetwork')} — {activeSite.name}
            </h2>
            <StatusBadge
              status={isSim ? 'simulated' : 'normal'}
              label={isSim ? 'Digital Twin (Simulation)' : 'Physical Prototype (Real)'}
            />
            <StatusBadge
              status={isManager ? 'info' : 'muted'}
              label={isManager ? 'Operations Manager' : 'Household User (Read-Only)'}
            />
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Live network telemetry · Auto-refreshes every 15s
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
              Sign In Again
            </AppButton>
          ) : (
            <AppButton variant="secondary" onClick={retry}>
              Retry
            </AppButton>
          )}
        </div>
      )}

      {!isLoading && !error && siteState && (
        <div className="mt-5 space-y-6">
          {/* Circular V2 Flow Indicator */}
          <CircularFlowBanner
            tanks={siteState.tanks}
            pumps={siteState.pumps}
            mode={activeSite.mode}
          />

          {/* Tanks with real-time animated level fills */}
          <div>
            <h3 className="mb-3 text-sm font-bold text-slate-900">
              Water Tanks ({siteState.tanks.length})
            </h3>
            {siteState.tanks.length === 0 ? (
              <p className="text-sm text-slate-500">No tanks registered.</p>
            ) : (
              <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
                {siteState.tanks.map((tank) => (
                  <WaterTankCard key={tank.id} tank={tank} />
                ))}
              </div>
            )}
          </div>

          {/* Pumps */}
          <div>
            <h3 className="mb-3 text-sm font-bold text-slate-900">
              Pumps ({siteState.pumps.length})
            </h3>
            {siteState.pumps.length === 0 ? (
              <p className="text-sm text-slate-500">No pumps registered.</p>
            ) : (
              <div className="grid gap-3.5 sm:grid-cols-2">
                {siteState.pumps.map((pump) => {
                  const display = getPumpDisplay(pump)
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
                        <StatusBadge status={display.status} label={display.label} />
                      </div>
                      <p
                        className={`mt-2 text-sm leading-relaxed ${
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
              <h3 className="mb-3 text-sm font-bold text-slate-900">
                Registered Controllers ({siteState.devices.length})
              </h3>
              {siteState.devices.length === 0 ? (
                <p className="text-sm text-slate-500">No controllers registered.</p>
              ) : (
                <div className="grid gap-3.5 sm:grid-cols-2">
                  {siteState.devices.map((dev) => {
                    const online = isDeviceOnline(dev, siteState.utc_now)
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
                          <div>
                            <span className="text-sm font-semibold text-slate-900">
                              {dev.name}
                            </span>
                            <span className="ml-2 text-xs text-slate-500">
                              {humanizeLabel(dev.device_kind)}
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <StatusBadge
                              status={online ? 'normal' : 'warning'}
                              label={online ? 'Online' : 'Offline'}
                            />
                            {leakNow && <StatusBadge status="critical" label="Leak Active" />}
                          </div>
                        </div>
                        <p className="mt-2 text-slate-600">
                          Last update:{' '}
                          <strong>
                            {dev.last_seen_at ? formatPktTime(dev.last_seen_at) : 'Never'}
                          </strong>
                          {dev.firmware_version ? ` · Firmware ${dev.firmware_version}` : ''}
                        </p>
                        <p className="mt-1 text-slate-600">
                          Leak sensor: <strong>{leakNow ? 'Wet (Leak Detected)' : 'Dry'}</strong> ·
                          Active faults:{' '}
                          <strong>{faults.length > 0 ? faults.join(', ') : 'None'}</strong>
                        </p>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          )}

          {/* Supply Events & Recovery Runs Summary */}
          <div className="grid gap-3.5 sm:grid-cols-2">
            <div className="rounded-xl border border-slate-200/80 bg-slate-50 p-4 text-xs">
              <p className="text-sm font-bold text-slate-900">
                Scheduled Water Deliveries ({supplyEvents.length})
              </p>
              {supplyEvents.length === 0 ? (
                <p className="mt-2 text-slate-500">No upcoming supply deliveries.</p>
              ) : (
                <ul className="mt-2.5 space-y-2 text-slate-700">
                  {supplyEvents.slice(0, 5).map((ev) => (
                    <li
                      key={ev.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200/70 bg-white px-3 py-2"
                    >
                      <span>
                        <strong>{Number(ev.expected_liters).toLocaleString('en-US')} L</strong> ·{' '}
                        {humanizeLabel(ev.status)}
                      </span>
                      <span className="text-slate-500">{formatPktTime(ev.expected_at)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="rounded-xl border border-slate-200/80 bg-slate-50 p-4 text-xs">
              <p className="text-sm font-bold text-slate-900">
                Recent Recovery Runs ({recoveryRuns.length})
              </p>
              {recoveryRuns.length === 0 ? (
                <p className="mt-2 text-slate-500">No recovery runs recorded yet.</p>
              ) : (
                <ul className="mt-2.5 space-y-2 text-slate-700">
                  {recoveryRuns.slice(0, 5).map((run, idx) => (
                    <li
                      key={run.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200/70 bg-white px-3 py-2"
                    >
                      <span>
                        <strong>Recovery Run #{idx + 1}</strong> · {humanizeLabel(run.status)}
                        {run.verified_liters !== null ? ` (${run.verified_liters} L)` : ''}
                      </span>
                      <span className="text-slate-500">{formatPktTime(run.created_at)}</span>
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
