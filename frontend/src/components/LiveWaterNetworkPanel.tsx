import { useAuth } from '../hooks/useAuthContext'
import { useLanguage } from '../hooks/useLanguageContext'
import { useLiveWaterNetwork } from '../hooks/useLiveWaterNetwork'
import { formatPktTime } from '../utils/time'
import AppButton from './AppButton'
import StatusBadge from './StatusBadge'

export function LiveWaterNetworkPanel() {
  const { activeSite, session, signOut } = useAuth()
  const { t } = useLanguage()
  const {
    siteState,
    supplyEvents,
    recoveryRuns,
    isLoading,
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
          <div className="flex items-center gap-2">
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
            Live backend state · Timestamps in Asia/Karachi PKT
          </p>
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
                {siteState.pumps.map((pump) => (
                  <div
                    key={pump.id}
                    className="rounded-xl border border-slate-200 p-3 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900">
                        {pump.name}
                      </span>
                      <StatusBadge
                        status={
                          pump.status === 'on'
                            ? 'normal'
                            : pump.lock_reason
                              ? 'critical'
                              : 'muted'
                        }
                        label={pump.status}
                      />
                    </div>
                    {pump.lock_reason && (
                      <p className="mt-1 text-rose-700">
                        Locked: {pump.lock_reason}
                      </p>
                    )}
                  </div>
                ))}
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
                <div className="grid gap-2 sm:grid-cols-2">
                  {siteState.devices.map((dev) => (
                    <div
                      key={dev.id}
                      className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs"
                    >
                      <p className="font-semibold text-slate-900">
                        {dev.name} ({dev.status})
                      </p>
                      <p className="mt-0.5 text-slate-500">
                        Last seen:{' '}
                        {dev.last_seen_at
                          ? formatPktTime(dev.last_seen_at)
                          : 'Never'}
                      </p>
                    </div>
                  ))}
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
                  {supplyEvents.slice(0, 3).map((ev) => (
                    <li key={ev.id}>
                      {ev.expected_liters} L · {ev.status} ·{' '}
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
                  {recoveryRuns.slice(0, 3).map((run) => (
                    <li key={run.id}>
                      {run.status.replace(/_/g, ' ')} ·{' '}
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
