import { useAuth } from '../hooks/useAuthContext'
import { useLanguage } from '../hooks/useLanguageContext'
import { useLiveDashboardData } from '../hooks/useLiveDashboardData'
import { formatPktTime } from '../utils/time'
import AppButton from './AppButton'
import StatusBadge from './StatusBadge'

export function LiveDashboardPanel() {
  const {
    sites,
    activeSite,
    setActiveSiteId,
    syntheticPreviewMode,
    signOut,
    refreshSites,
  } = useAuth()
  const { t } = useLanguage()
  const { state, tanks, forecast, reports, isLoading, error, errorStatus, retry } =
    useLiveDashboardData()

  if (syntheticPreviewMode) {
    return null
  }

  return (
    <section
      aria-label="Live Site Dashboard"
      className="mb-6 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-base font-semibold text-slate-900">
              {activeSite ? activeSite.name : 'No Site Selected'}
            </h2>
            {activeSite && (
              <>
                <StatusBadge
                  status={activeSite.mode === 'real' ? 'normal' : 'simulated'}
                  label={activeSite.mode === 'real' ? 'Real Site' : 'Simulation Site'}
                />
                <StatusBadge
                  status={activeSite.role === 'manager' ? 'info' : 'muted'}
                  label={activeSite.role === 'manager' ? 'Manager' : 'Resident'}
                />
              </>
            )}
          </div>
          <p className="mt-1 text-xs text-slate-500">
            {t('liveDashboardTitle')}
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
          <AppButton variant="secondary" onClick={() => void refreshSites()}>
            {t('refreshSites')}
          </AppButton>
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
                    ? `${forecast.hours_to_reserve} h`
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

          {/* Tank Levels & Readings */}
          <div>
            <h3 className="mb-2 text-sm font-semibold text-slate-800">
              Tanks ({state?.tanks.length ?? tanks?.tanks.length ?? 0})
            </h3>
            {(!state || state.tanks.length === 0) ? (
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
                          : 'Reading unavailable'}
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
                : 'Unavailable'}
            </div>
          )}
        </div>
      )}
    </section>
  )
}
