import { useAuth } from '../hooks/useAuthContext'
import { useLanguage } from '../hooks/useLanguageContext'
import { type ReportRangePreset, useLiveReports } from '../hooks/useLiveReports'
import { humanizeLabel } from '../utils/humanize'
import { DIGITAL_TWIN_SUBTITLE, getSiteDisplayLabel } from '../utils/siteSelection'
import { formatPktTime } from '../utils/time'
import AppButton from './AppButton'
import { SavingsSummaryCard } from './SavingsSummaryCard'
import StatusBadge from './StatusBadge'
import { WaterProjectionCharts } from './WaterProjectionCharts'

const RANGE_OPTIONS: {
  id: ReportRangePreset
  labelKey: 'repToday' | 'repLast7Days' | 'repLast30Days' | 'repCustomRange'
  plainLabel: string
}[] = [
  { id: 'today', labelKey: 'repToday', plainLabel: 'Today' },
  { id: '7d', labelKey: 'repLast7Days', plainLabel: 'Last 7 Days' },
  { id: '30d', labelKey: 'repLast30Days', plainLabel: 'Last 30 Days' },
  { id: 'custom', labelKey: 'repCustomRange', plainLabel: 'Custom Range' },
]

export function LiveReportsPanel() {
  const { activeSite, session, signOut } = useAuth()
  const { t } = useLanguage()
  const {
    report,
    siteState,
    forecast,
    suppliers,
    isLoading,
    error,
    errorStatus,
    range,
    setRange,
    customFrom,
    setCustomFrom,
    customTo,
    setCustomTo,
    retry,
  } = useLiveReports()

  if (!session || !activeSite) {
    return null
  }

  const activeRangeLabel =
    RANGE_OPTIONS.find((opt) => opt.id === range)?.plainLabel ?? 'Selected Period'

  return (
    <section
      aria-label="Live Site Reports"
      className="mb-6 overflow-x-hidden rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-bold text-slate-900">
              {t('liveReport')} — {getSiteDisplayLabel(activeSite)}
            </h2>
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
          </div>
          <p className="mt-1 text-xs text-slate-500">
            {activeSite.mode === 'simulation'
              ? DIGITAL_TWIN_SUBTITLE
              : 'Live backend aggregates · Timestamps in Asia/Karachi (PKT)'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {RANGE_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setRange(opt.id)}
              className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition cursor-pointer ${
                range === opt.id
                  ? 'bg-slate-900 text-white'
                  : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              {t(opt.labelKey)}
            </button>
          ))}
        </div>
      </div>

      {range === 'custom' && (
        <div className="mt-3 flex flex-wrap items-end gap-3 rounded-xl border border-slate-100 bg-slate-50 p-3">
          <label className="text-xs font-medium text-slate-700">
            From (UTC date)
            <input
              type="date"
              value={customFrom}
              onChange={(e) => setCustomFrom(e.target.value)}
              className="mt-1 block rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-900"
            />
          </label>
          <label className="text-xs font-medium text-slate-700">
            To (UTC date)
            <input
              type="date"
              value={customTo}
              onChange={(e) => setCustomTo(e.target.value)}
              className="mt-1 block rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-900"
            />
          </label>
        </div>
      )}

      {isLoading && (
        <div className="mt-4 grid gap-3 sm:grid-cols-4" aria-busy="true">
          <div className="h-24 animate-pulse rounded-xl bg-slate-100" />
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

      {!isLoading && !error && !report && (
        <p className="mt-4 text-sm text-slate-500">
          Select a valid date range to load the live site report.
        </p>
      )}

      {!isLoading && !error && report && (
        <div className="mt-5 space-y-6">
          <SavingsSummaryCard
            report={report}
            suppliers={suppliers}
            windowLabel={activeRangeLabel}
          />

          {/* Past, Current & Future Water Projection Visual Charts */}
          <WaterProjectionCharts
            report={report}
            siteState={siteState}
            forecast={forecast}
            rangeLabel={activeRangeLabel}
          />

          <p className="text-xs text-slate-500">
            Period: {formatPktTime(report.period_start)} –{' '}
            {formatPktTime(report.period_end)} · Profile: {humanizeLabel(report.demo_scale_label)}
          </p>

          <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-slate-200/80 bg-slate-50 p-4">
              <p className="text-xs font-medium text-slate-500">{t('freshConsumption')}</p>
              <p className="mt-1 font-sans text-lg font-bold text-slate-900 tabular-nums">
                {report.fresh_consumption_liters !== null
                  ? `${Number(report.fresh_consumption_liters).toLocaleString('en-US')} L`
                  : t('unavailable')}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200/80 bg-slate-50 p-4">
              <p className="text-xs font-medium text-slate-500">{t('verifiedRecovered')}</p>
              <p className="mt-1 font-sans text-lg font-bold text-slate-900 tabular-nums">
                {Number(report.verified_recovered_liters).toLocaleString('en-US')} L
              </p>
              <p className="mt-0.5 text-xs text-slate-500">
                Unverified attempts: {report.unverified_recovery_attempts}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200/80 bg-slate-50 p-4">
              <p className="text-xs font-medium text-slate-500">Incidents</p>
              <p className="mt-1 font-sans text-lg font-bold text-slate-900 tabular-nums">
                {report.open_incidents} Open · {report.resolved_incidents} Resolved
              </p>
            </div>
            <div className="rounded-xl border border-slate-200/80 bg-slate-50 p-4">
              <p className="text-xs font-medium text-slate-500">{t('approvedProcurements')}</p>
              <p className="mt-1 font-sans text-lg font-bold text-slate-900 tabular-nums">
                {report.procurements_approved_count} (
                {Number(report.procurements_approved_liters).toLocaleString('en-US')} L)
              </p>
              <p className="mt-0.5 text-xs text-slate-500 tabular-nums">
                Est. PKR {Number(report.procurements_estimated_pkr).toLocaleString('en-US')}
              </p>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200/70 bg-slate-50 px-4 py-3 text-xs text-slate-700">
            <span className="font-semibold text-slate-900">{t('dataProvenance')}:</span>{' '}
            Sensor readings: {report.data_provenance.sensor_readings} · Manual readings:{' '}
            {report.data_provenance.manual_readings} · Simulated readings:{' '}
            {report.data_provenance.simulated_readings}
          </div>
        </div>
      )}
    </section>
  )
}
