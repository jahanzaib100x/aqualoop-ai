import { useAuth } from '../hooks/useAuthContext'
import { useLanguage } from '../hooks/useLanguageContext'
import { useLiveSettings } from '../hooks/useLiveSettings'
import { formatPktTime } from '../utils/time'
import AppButton from './AppButton'
import { LanguageSelector } from './LanguageSelector'
import StatusBadge from './StatusBadge'

export function LiveSettingsPanel() {
  const { activeSite, session, user, signOut } = useAuth()
  const { t } = useLanguage()
  const { settings, siteState, isLoading, error, errorStatus, retry } =
    useLiveSettings()

  if (!session || !activeSite) {
    return null
  }

  const isManager = activeSite.role === 'manager'
  const isSim = activeSite.mode === 'simulation'

  return (
    <section
      aria-label="Live Site Settings"
      className="mb-6 overflow-x-hidden rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-base font-semibold text-slate-900">
              {t('liveSettings')} — {activeSite.name}
            </h2>
            <StatusBadge
              status={isSim ? 'simulated' : 'normal'}
              label={isSim ? 'Simulation Site' : 'Real Site'}
            />
            <StatusBadge
              status={isManager ? 'info' : 'muted'}
              label={isManager ? 'Manager' : 'Resident'}
            />
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Read-only live configuration · Account: {user?.email ?? 'Unknown'} (ID:{' '}
            <span className="font-mono">{user?.id ?? 'N/A'}</span>)
          </p>
        </div>
        <LanguageSelector />
      </div>

      {isLoading && (
        <div className="mt-4 grid gap-3 sm:grid-cols-3" aria-busy="true">
          <div className="h-20 animate-pulse rounded-xl bg-slate-100" />
          <div className="h-20 animate-pulse rounded-xl bg-slate-100" />
          <div className="h-20 animate-pulse rounded-xl bg-slate-100" />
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

      {!isLoading && !error && settings && (
        <div className="mt-4 space-y-5">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-slate-100 bg-slate-50 p-3 text-xs">
              <p className="text-slate-500">Reserve Threshold</p>
              <p className="mt-1 text-sm font-semibold text-slate-900">
                {settings.reserve_liters} L
              </p>
            </div>
            <div className="rounded-xl border border-slate-100 bg-slate-50 p-3 text-xs">
              <p className="text-slate-500">Forecast Horizon / Lookback</p>
              <p className="mt-1 text-sm font-semibold text-slate-900">
                {settings.forecast_horizon_hours} h / {settings.forecast_lookback_hours} h
              </p>
            </div>
            <div className="rounded-xl border border-slate-100 bg-slate-50 p-3 text-xs">
              <p className="text-slate-500">Stale Threshold</p>
              <p className="mt-1 text-sm font-semibold text-slate-900">
                {settings.stale_threshold_seconds} s
              </p>
            </div>
            <div className="rounded-xl border border-slate-100 bg-slate-50 p-3 text-xs">
              <p className="text-slate-500">Fallback Demand</p>
              <p className="mt-1 text-sm font-semibold text-slate-900">
                {settings.fallback_demand_liters_per_hour !== null
                  ? `${settings.fallback_demand_liters_per_hour} L/h`
                  : 'Unavailable'}
              </p>
            </div>
            <div className="rounded-xl border border-slate-100 bg-slate-50 p-3 text-xs">
              <p className="text-slate-500">Nonpotable Reuse</p>
              <p className="mt-1 text-sm font-semibold text-slate-900">
                {settings.nonpotable_reuse_approved ? 'Approved' : 'Not approved'} (Cap:{' '}
                {settings.approved_nonpotable_daily_cap_liters} L/day)
              </p>
            </div>
            <div className="rounded-xl border border-slate-100 bg-slate-50 p-3 text-xs">
              <p className="text-slate-500">Demo Scale Label</p>
              <p className="mt-1 text-sm font-semibold text-slate-900">
                {settings.demo_scale_label}
              </p>
            </div>
          </div>

          {isManager && siteState?.devices && (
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

          <p className="text-xs text-slate-500">
            Note: Notification preference toggles below are preview/demo only (no
            backend notification-preferences endpoint exists).
          </p>
        </div>
      )}
    </section>
  )
}
