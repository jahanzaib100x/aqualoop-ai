import { useAuth } from '../hooks/useAuthContext'
import { useLanguage } from '../hooks/useLanguageContext'
import { useLiveSettings } from '../hooks/useLiveSettings'
import { useVoiceActionListener } from '../hooks/useVoiceActionListener'
import { humanizeLabel } from '../utils/humanize'
import { formatPktTime } from '../utils/time'
import AppButton from './AppButton'
import { ManagerAccessOnlyCard } from './ManagerAccessOnlyCard'
import StatusBadge from './StatusBadge'
import { VoiceMicModeCard } from './VoiceMicModeCard'

interface LiveSettingsPanelProps {
  hideVoiceMicCard?: boolean
}

export function LiveSettingsPanel({ hideVoiceMicCard = false }: LiveSettingsPanelProps = {}) {
  const { activeSite, session, user, syntheticPreviewMode, signOut } = useAuth()
  const { t } = useLanguage()
  const { settings, siteState, isLoading, error, errorStatus, retry } =
    useLiveSettings()

  useVoiceActionListener(
    {
      REFRESH_DATA: () => {
        retry()
      },
    },
    Boolean(session && activeSite && activeSite.role === 'manager'),
  )

  if (syntheticPreviewMode || !session || !activeSite) {
    return null
  }

  const isManager = activeSite.role === 'manager'
  const isSim = activeSite.mode === 'simulation'

  if (!isManager) {
    return (
      <ManagerAccessOnlyCard
        sectionName="Settings"
        description="Operations Managers control facility thresholds, device configurations, and site settings. Household User accounts have read-only access to water availability, recovery updates, incidents, and reports."
      />
    )
  }

  return (
    <section
      aria-label="Live Site Settings"
      className="mb-6 overflow-x-hidden rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-bold text-slate-900">
              {t('liveSettings')} — {activeSite.name}
            </h2>
            <StatusBadge
              status={isSim ? 'simulated' : 'normal'}
              label={isSim ? 'Simulation Site' : 'Real Site'}
            />
            <StatusBadge status="info" label="Operations Manager" />
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Live site configuration · Signed in as{' '}
            <span className="font-medium text-slate-700">{user?.email ?? 'Operations Manager'}</span>
          </p>
        </div>
        <AppButton variant="secondary" onClick={retry}>
          Refresh
        </AppButton>
      </div>

      {!hideVoiceMicCard && (
        <div className="mt-5">
          <VoiceMicModeCard theme="light" />
        </div>
      )}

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
              Sign In Again
            </AppButton>
          ) : (
            <AppButton variant="secondary" onClick={retry}>
              Retry
            </AppButton>
          )}
        </div>
      )}

      {!isLoading && !error && settings && (
        <div className="mt-5 space-y-6">
          <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
            <div className="rounded-xl border border-slate-200/80 bg-slate-50 p-4">
              <p className="text-xs font-medium text-slate-500">Reserve Safety Threshold</p>
              <p className="mt-1 text-base font-bold text-slate-900 tabular-nums">
                {settings.reserve_liters.toLocaleString('en-US')} L
              </p>
            </div>
            <div className="rounded-xl border border-slate-200/80 bg-slate-50 p-4">
              <p className="text-xs font-medium text-slate-500">Forecast Window / Lookback</p>
              <p className="mt-1 text-base font-bold text-slate-900 tabular-nums">
                {settings.forecast_horizon_hours} h / {settings.forecast_lookback_hours} h
              </p>
            </div>
            <div className="rounded-xl border border-slate-200/80 bg-slate-50 p-4">
              <p className="text-xs font-medium text-slate-500">Outdated Reading Threshold</p>
              <p className="mt-1 text-base font-bold text-slate-900 tabular-nums">
                {settings.stale_threshold_seconds} s
              </p>
            </div>
            <div className="rounded-xl border border-slate-200/80 bg-slate-50 p-4">
              <p className="text-xs font-medium text-slate-500">Baseline Water Demand</p>
              <p className="mt-1 text-base font-bold text-slate-900 tabular-nums">
                {settings.fallback_demand_liters_per_hour !== null
                  ? `${settings.fallback_demand_liters_per_hour} L/h`
                  : 'Unavailable'}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200/80 bg-slate-50 p-4">
              <p className="text-xs font-medium text-slate-500">Non-Potable Reuse Policy</p>
              <p className="mt-1 text-base font-bold text-slate-900">
                {settings.nonpotable_reuse_approved ? 'Approved' : 'Not Approved'}
              </p>
              <p className="mt-0.5 text-xs text-slate-500">
                Daily cap: {settings.approved_nonpotable_daily_cap_liters.toLocaleString('en-US')} L/day
              </p>
            </div>
            <div className="rounded-xl border border-slate-200/80 bg-slate-50 p-4">
              <p className="text-xs font-medium text-slate-500">Site Scale Profile</p>
              <p className="mt-1 text-base font-bold text-slate-900">
                {humanizeLabel(settings.demo_scale_label)}
              </p>
            </div>
          </div>

          {siteState?.devices && (
            <div>
              <h3 className="mb-3 text-sm font-semibold text-slate-800">
                Registered Controllers ({siteState.devices.length})
              </h3>
              {siteState.devices.length === 0 ? (
                <p className="text-sm text-slate-500">No controllers registered for this site.</p>
              ) : (
                <div className="grid gap-3 sm:grid-cols-2">
                  {siteState.devices.map((dev) => (
                    <div
                      key={dev.id}
                      className="rounded-xl border border-slate-200 bg-slate-50 p-4"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-sm font-semibold text-slate-900">{dev.name}</p>
                        <StatusBadge
                          status={dev.status === 'active' ? 'normal' : 'critical'}
                          label={humanizeLabel(dev.status)}
                        />
                      </div>
                      <p className="mt-1.5 text-xs text-slate-600">
                        Type: {humanizeLabel(dev.device_kind)} · Last seen:{' '}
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
        </div>
      )}
    </section>
  )
}
