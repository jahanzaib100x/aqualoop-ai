import { useState } from 'react'
import AppButton from '../../components/AppButton'
import KpiSummaryCard from '../../components/KpiSummaryCard'
import { LiveReportsPanel } from '../../components/LiveReportsPanel'
import MaterialIcon from '../../components/MaterialIcon'
import PageHero from '../../components/PageHero'
import StatusBadge from '../../components/StatusBadge'
import SurfaceCard from '../../components/SurfaceCard'
import { useWorkspace } from '../../hooks/useWorkspaceContext'
import { useAuth } from '../../hooks/useAuthContext'
import { useLanguage } from '../../hooks/useLanguageContext'

type RangeOption = 'Today' | 'Last 7 days' | 'Last 30 days' | 'Custom range'

function formatNumber(n: number): string {
  return n.toLocaleString('en-US')
}

export default function ReportsPage() {
  const { site, planApprovalState } = useWorkspace()
  const { syntheticPreviewMode } = useAuth()
  const { t } = useLanguage()
  const [selectedRange, setSelectedRange] = useState<RangeOption>('Last 7 days')
  const [exportFormat, setExportFormat] = useState<'PDF report' | 'CSV data'>('PDF report')
  const [exportPreviewShown, setExportPreviewShown] = useState(false)

  const usableLitersStr =
    site.measuredAvailableLiters !== null ? formatNumber(site.measuredAvailableLiters) : 'Unavailable'

  if (!syntheticPreviewMode) {
    return <LiveReportsPanel />
  }

  return (
    <>
      <LiveReportsPanel />
      <PageHero
        eyebrow={t('heroReportsEyebrow')}
        title={
          <>
            {t('heroReportsTitle1')}
            <br />
            {t('heroReportsTitle2')}
          </>
        }
        subtitle={`${site.siteName} · synthetic example · 2026-11-24 to 2026-11-30 (${selectedRange}) · measured, manual & simulated sources separated`}
        badgeLabel="Design prototype · No live export"
        badgeIcon="description"
        badgeTone="warning"
      />

      {/* Date Range & Filters */}
      <section className="rounded-xl bg-card-bg border border-card-border p-md flex flex-wrap items-center justify-between gap-md">
        <div
          className="flex flex-wrap items-center gap-xs"
          role="group"
          aria-label="Reporting date range"
        >
          {(['Today', 'Last 7 days', 'Last 30 days', 'Custom range'] as const).map((range) => {
            const active = selectedRange === range
            return (
              <button
                key={range}
                type="button"
                onClick={() => setSelectedRange(range)}
                className={`px-md py-xs rounded-full font-label text-label-md transition-colors duration-150 ease-out cursor-pointer ${
                  active
                    ? 'bg-nav-active text-ink-primary'
                    : 'bg-shell-bg border border-card-border text-ink-secondary hover:text-ink-primary'
                }`}
              >
                {range}
              </button>
            )
          })}
        </div>

        <div className="flex flex-wrap items-center gap-sm">
          <span className="px-md py-xs rounded-md bg-shell-bg border border-card-border font-mono text-mono-sm text-cta-surface">
            Asset: All monitored
          </span>
          <span className="px-md py-xs rounded-md bg-shell-bg border border-card-border font-mono text-mono-sm text-cta-surface">
            Source: Real / Manual / Sim
          </span>
          <span className="px-md py-xs rounded-full bg-card-elevated border border-card-border font-mono text-mono-sm text-status-cyan uppercase">
            MODE: {site.mode.toUpperCase()}
          </span>
        </div>
      </section>

      {/* Reporting Overview (6 Summary Cards) */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-md items-stretch">
        <KpiSummaryCard
          label="CONSUMPTION (7D)"
          badgeLabel="ESTIMATED"
          badgeClassName="bg-card-elevated border-card-border text-ink-primary"
          value="198,100 L"
          subtitle="7-day synthetic total (2026-11-24–30)"
          subtitleClassName="text-cta-surface"
        />
        <KpiSummaryCard
          label="AVERAGE DAILY USAGE"
          badgeLabel="ESTIMATED"
          badgeClassName="bg-card-elevated border-card-border text-ink-primary"
          value={`${formatNumber(site.dailyDemandLiters)} L / day`}
          subtitle="7-day rolling curve · Moderate confidence"
          subtitleClassName="text-cta-surface"
        />
        <KpiSummaryCard
          label="USABLE POTABLE RESERVE"
          labelClassName="text-cta-surface"
          variant="heroSubtle"
          badgeLabel="MEASURED + MANUAL"
          badgeClassName="bg-shell-bg/60 border-cta-surface/25 text-status-cyan"
          value={`${usableLitersStr} L (${site.usableReservePercent}%)`}
          subtitle={`Of ${formatNumber(site.usableCapacityLiters)} L usable · Unavailable excluded`}
          subtitleClassName="text-cta-surface"
        />
        <KpiSummaryCard
          label="RECORDED SUPPLY (7D)"
          badgeLabel="SYNTHETIC LOG"
          badgeClassName="bg-card-elevated border-card-border text-ink-primary"
          value="115,000 L"
          subtitle="Municipal logs · 0 confirmed tankers"
          subtitleClassName="text-cta-surface"
        />
        <KpiSummaryCard
          label="RECORDED INCIDENTS"
          labelClassName="text-pill-warning-ink"
          variant="warning"
          badgeLabel="9 LOGGED"
          badgeClassName="bg-pill-warning-bg border-pill-warning-border text-pill-warning-ink"
          value="5 active · 3 resolved"
          subtitle="1 historical unresolved · 2 investigating"
          subtitleClassName="text-cta-surface"
        />
        <KpiSummaryCard
          label="RECOVERED NON-POTABLE"
          labelClassName="text-cta-surface"
          variant="safety"
          badgeLabel="NON-POTABLE"
          badgeClassName="bg-card-elevated/70 border-cta-surface/25 text-status-cyan"
          value="4,800 L available"
          subtitle={`Separate from ${usableLitersStr} L drinking reserve`}
          subtitleClassName="text-cta-surface"
        />
      </section>

      {/* Water Consumption Report (7-Day Chart) */}
      <SurfaceCard>
        <header className="flex flex-wrap items-start justify-between gap-md">
          <div className="flex flex-col gap-xs">
            <div className="flex flex-wrap items-center gap-sm">
              <span className="font-mono text-mono-sm text-ink-secondary uppercase">
                WATER CONSUMPTION REPORT
              </span>
              <span className="px-sm py-xs rounded-full bg-card-elevated border border-card-border font-mono text-mono-sm text-ink-primary uppercase">
                2026-11-24 – 2026-11-30
              </span>
            </div>
            <h2 className="font-headline text-headline-sm text-ink-primary">
              Daily consumption trend (Synthetic)
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-md">
            <span className="font-mono text-sm text-cta-surface tabular-nums">
              Avg: 28,300 L/day est.
            </span>
            <span className="font-mono text-sm text-status-cyan tabular-nums">
              Peak: 31,400 L est. (Thu 27)
            </span>
            <span className="font-mono text-sm text-ink-secondary">Prev period: Unavailable</span>
          </div>
        </header>

        <div className="rounded-lg bg-shell-bg/70 border border-card-border p-md overflow-x-auto">
          <div className="grid grid-cols-7 gap-sm items-end h-44 pt-md min-w-[460px]">
            {site.dailyConsumption.map((bar) => (
              <div
                key={bar.dayLabel}
                className="flex flex-col items-center gap-xs h-full justify-end"
              >
                <span
                  className={`font-mono text-[12px] tabular-nums ${
                    bar.isPeak
                      ? 'text-status-cyan'
                      : bar.isInProgress
                        ? 'text-pill-warning-ink'
                        : 'text-cta-surface'
                  }`}
                >
                  {bar.litersLabel}
                </span>
                <div
                  style={{ height: `${bar.heightPercent}%` }}
                  className={`w-full max-w-[44px] rounded-t-md ${
                    bar.isInProgress
                      ? 'bg-pill-warning-bg border border-pill-warning-border'
                      : bar.isPeak
                        ? 'bg-gradient-to-t from-hero-start to-status-cyan border border-status-cyan/60'
                        : 'bg-gradient-to-t from-nav-active to-status-cyan'
                  }`}
                />
                <span
                  className={`font-mono text-[12px] ${
                    bar.isPeak
                      ? 'text-ink-primary'
                      : bar.isInProgress
                        ? 'text-pill-warning-ink'
                        : 'text-ink-secondary'
                  }`}
                >
                  {bar.dayLabel}
                </span>
              </div>
            ))}
          </div>
        </div>

        <p className="font-body text-sm text-cta-surface">
          Mon–Sat values are simulated daily totals; *Sun 30 (27,200 L) is estimated in progress.
          Prior-period comparison is unavailable because historical baseline telemetry was not
          recorded.
        </p>
      </SurfaceCard>

      {/* Tank Performance Report */}
      <SurfaceCard>
        <header className="flex flex-wrap items-start justify-between gap-md">
          <div className="flex flex-col gap-xs">
            <span className="font-mono text-mono-sm text-ink-secondary uppercase">
              TANK PERFORMANCE REPORT
            </span>
            <h2 className="font-headline text-headline-sm text-ink-primary">
              Monitored asset comparison
            </h2>
          </div>
          <span className="inline-flex items-center justify-center w-8 h-8 rounded-md bg-card-elevated border border-card-border text-ink-secondary shrink-0">
            <MaterialIcon name="water" className="text-[16px]" />
          </span>
        </header>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-card-border">
                <th className="py-sm pr-md font-mono text-[13px] text-ink-secondary uppercase">
                  ASSET
                </th>
                <th className="py-sm pr-md font-mono text-[13px] text-ink-secondary uppercase">
                  CAPACITY
                </th>
                <th className="py-sm pr-md font-mono text-[13px] text-ink-secondary uppercase">
                  LATEST READING
                </th>
                <th className="py-sm pr-md font-mono text-[13px] text-ink-secondary uppercase">
                  SOURCE
                </th>
                <th className="py-sm pr-md font-mono text-[13px] text-ink-secondary uppercase">
                  SENSOR HEALTH
                </th>
                <th className="py-sm pr-md font-mono text-[13px] text-ink-secondary uppercase">
                  FRESHNESS
                </th>
                <th className="py-sm font-mono text-[13px] text-ink-secondary uppercase">
                  STATUS
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-card-border">
              {site.assets.map((asset) => {
                const isMeasured = asset.currentLiters !== null
                const isInvalid = asset.sensorHealth === 'invalid'
                return (
                  <tr key={asset.id}>
                    <td className="py-sm pr-md font-title text-title-md text-ink-primary">
                      {asset.name}
                    </td>
                    <td className="py-sm pr-md font-mono text-sm text-cta-surface tabular-nums whitespace-nowrap">
                      {asset.capacityLiters !== null
                        ? `${formatNumber(asset.capacityLiters)} L`
                        : '— (Flow)'}
                    </td>
                    <td
                      className={`py-sm pr-md font-mono text-sm tabular-nums whitespace-nowrap ${
                        isMeasured ? 'text-ink-primary' : 'text-status-rose'
                      }`}
                    >
                      {isMeasured
                        ? `${formatNumber(asset.currentLiters!)} L (${asset.fillPercent}%)`
                        : isInvalid
                          ? 'Invalid reading'
                          : 'Unavailable'}
                    </td>
                    <td className="py-sm pr-md font-body text-[15px] text-cta-surface">
                      {asset.sourceLabel}
                    </td>
                    <td
                      className={`py-sm pr-md font-body text-[15px] ${
                        asset.qualityTone === 'cyan'
                          ? 'text-status-cyan'
                          : asset.qualityTone === 'warning'
                            ? 'text-pill-warning-ink'
                            : 'text-status-rose'
                      }`}
                    >
                      {asset.qualityTone === 'cyan'
                        ? 'Healthy'
                        : asset.qualityTone === 'warning'
                          ? 'Manual only'
                          : isInvalid
                            ? 'Out of range'
                            : 'Offline'}
                    </td>
                    <td
                      className={`py-sm pr-md font-mono text-sm whitespace-nowrap ${
                        asset.qualityTone === 'cyan'
                          ? 'text-cta-surface'
                          : asset.qualityTone === 'warning'
                            ? 'text-pill-warning-ink'
                            : 'text-status-rose'
                      }`}
                    >
                      {asset.observedAtLocal}
                    </td>
                    <td className="py-sm">
                      <StatusBadge
                        label={
                          asset.qualityTone === 'cyan'
                            ? 'Available'
                            : asset.qualityTone === 'warning'
                              ? 'Stale'
                              : isInvalid
                                ? 'Invalid'
                                : 'Unavailable'
                        }
                        status={
                          asset.qualityTone === 'cyan'
                            ? 'cyan'
                            : asset.qualityTone === 'warning'
                              ? 'warning'
                              : 'rose'
                        }
                      />
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </SurfaceCard>

      {/* Main Two-Column Reports Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-md items-start">
        {/* Left Column: Supply Performance Report + Incident Report */}
        <div className="lg:col-span-7 flex flex-col gap-md">
          <SurfaceCard>
            <header className="flex items-start justify-between gap-md">
              <div className="flex flex-col gap-xs">
                <span className="font-mono text-mono-sm text-ink-secondary uppercase">
                  SUPPLY PERFORMANCE REPORT
                </span>
                <h2 className="font-headline text-headline-sm text-ink-primary">
                  Municipal &amp; tanker summary
                </h2>
              </div>
              <span className="inline-flex items-center justify-center w-8 h-8 rounded-md bg-card-elevated border border-card-border text-ink-secondary shrink-0">
                <MaterialIcon name="local_shipping" className="text-[16px]" />
              </span>
            </header>

            <ul className="divide-y divide-card-border">
              <li className="py-sm first:pt-xs flex flex-wrap items-center justify-between gap-sm">
                <div className="flex flex-col gap-xs">
                  <span className="font-title text-title-md text-ink-primary">
                    Municipal Trunk B (Scheduled)
                  </span>
                  <span className="font-mono text-sm text-cta-surface tabular-nums">
                    Tomorrow 06:00–09:00 · ~25,000 L est. · Scheduled, not confirmed
                  </span>
                </div>
                <StatusBadge label="Scheduled" status="warning" />
              </li>
              <li className="py-sm flex flex-wrap items-center justify-between gap-sm">
                <div className="flex flex-col gap-xs">
                  <span className="font-title text-title-md text-ink-primary">
                    Prior 7d municipal deliveries
                  </span>
                  <span className="font-mono text-sm text-cta-surface tabular-nums">
                    115,000 L recorded (4 manual log entries · 2026-11-24–29)
                  </span>
                </div>
                <StatusBadge label="Manual log" status="cyan" />
              </li>
              <li className="py-sm flex flex-wrap items-center justify-between gap-sm">
                <div className="flex flex-col gap-xs">
                  <span className="font-title text-title-md text-ink-primary">
                    Crescent Water Logistics (Fictional)
                  </span>
                  <span className="font-mono text-sm text-cta-surface tabular-nums">
                    {site.contingencyPlan.id} · 15,000 L est. · PKR 14,500 est.
                  </span>
                </div>
                <StatusBadge
                  label={
                    planApprovalState === 'Pending'
                      ? 'Pending approval'
                      : `${planApprovalState} (intent)`
                  }
                  status={planApprovalState === 'Pending' ? 'warning' : 'cyan'}
                />
              </li>
              <li className="py-sm last:pb-xs flex flex-wrap items-center justify-between gap-sm">
                <div className="flex flex-col gap-xs">
                  <span className="font-title text-title-md text-ink-primary">
                    Confirmed tanker deliveries
                  </span>
                  <span className="font-mono text-sm text-cta-surface tabular-nums">
                    0 confirmed · Fictional suppliers are not connected
                  </span>
                </div>
                <StatusBadge label="None" status="muted" />
              </li>
            </ul>
          </SurfaceCard>

          {/* Incident Report */}
          <SurfaceCard>
            <header className="flex items-start justify-between gap-md">
              <div className="flex flex-col gap-xs">
                <span className="font-mono text-mono-sm text-ink-secondary uppercase">
                  INCIDENT REPORT · 9 TOTAL
                </span>
                <h2 className="font-headline text-headline-sm text-ink-primary">
                  Incident summary &amp; log
                </h2>
              </div>
              <span className="px-sm py-xs rounded-full bg-pill-warning-bg border border-pill-warning-border font-mono text-mono-sm text-pill-warning-ink shrink-0">
                1 CRIT · 3 HIGH
              </span>
            </header>

            <p className="font-body text-sm text-cta-surface">
              5 active (2 investigating, 3 pending) · 3 resolved · 1 historical unresolved (counts
              match active &amp; historical records).
            </p>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-card-border">
                    <th className="py-sm pr-md font-mono text-[13px] text-ink-secondary uppercase">
                      DATE
                    </th>
                    <th className="py-sm pr-md font-mono text-[13px] text-ink-secondary uppercase">
                      INCIDENT
                    </th>
                    <th className="py-sm pr-md font-mono text-[13px] text-ink-secondary uppercase">
                      ASSET
                    </th>
                    <th className="py-sm pr-md font-mono text-[13px] text-ink-secondary uppercase">
                      SEVERITY
                    </th>
                    <th className="py-sm font-mono text-[13px] text-ink-secondary uppercase">
                      STATUS
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-card-border">
                  <tr>
                    <td className="py-sm pr-md font-mono text-sm text-ink-primary tabular-nums whitespace-nowrap">
                      2026-11-30
                    </td>
                    <td className="py-sm pr-md font-body text-[15px] text-cta-surface">
                      Pump safety lock active
                    </td>
                    <td className="py-sm pr-md font-body text-[15px] text-cta-surface">
                      Main Pump
                    </td>
                    <td className="py-sm pr-md font-label text-sm text-status-rose">Critical</td>
                    <td className="py-sm font-label text-sm text-pill-warning-ink">
                      Investigating
                    </td>
                  </tr>
                  <tr>
                    <td className="py-sm pr-md font-mono text-sm text-ink-primary tabular-nums whitespace-nowrap">
                      2026-11-30
                    </td>
                    <td className="py-sm pr-md font-body text-[15px] text-cta-surface">
                      Return line invalid reading
                    </td>
                    <td className="py-sm pr-md font-body text-[15px] text-cta-surface">
                      Return line
                    </td>
                    <td className="py-sm pr-md font-label text-sm text-status-rose">High</td>
                    <td className="py-sm font-label text-sm text-pill-warning-ink">
                      Investigating
                    </td>
                  </tr>
                  <tr>
                    <td className="py-sm pr-md font-mono text-sm text-ink-primary tabular-nums whitespace-nowrap">
                      2026-11-30
                    </td>
                    <td className="py-sm pr-md font-body text-[15px] text-cta-surface">
                      Leakage alert (unverified)
                    </td>
                    <td className="py-sm pr-md font-body text-[15px] text-cta-surface">
                      Utility tank
                    </td>
                    <td className="py-sm pr-md font-label text-sm text-status-rose">High</td>
                    <td className="py-sm font-label text-sm text-pill-warning-ink">Pending</td>
                  </tr>
                  <tr>
                    <td className="py-sm pr-md font-mono text-sm text-ink-primary tabular-nums whitespace-nowrap">
                      2026-11-28
                    </td>
                    <td className="py-sm pr-md font-body text-[15px] text-cta-surface">
                      Manual dipstick overdue
                    </td>
                    <td className="py-sm pr-md font-body text-[15px] text-cta-surface">
                      Roof tank
                    </td>
                    <td className="py-sm pr-md font-label text-sm text-pill-warning-ink">Medium</td>
                    <td className="py-sm font-label text-sm text-status-cyan">Resolved</td>
                  </tr>
                  <tr>
                    <td className="py-sm pr-md font-mono text-sm text-ink-primary tabular-nums whitespace-nowrap">
                      2026-11-21
                    </td>
                    <td className="py-sm pr-md font-body text-[15px] text-cta-surface">
                      Utility telemetry dropout
                    </td>
                    <td className="py-sm pr-md font-body text-[15px] text-cta-surface">
                      Utility tank
                    </td>
                    <td className="py-sm pr-md font-label text-sm text-status-rose">High</td>
                    <td className="py-sm font-label text-sm text-status-rose">Unresolved</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </SurfaceCard>
        </div>

        {/* Right Column: Circular Recovery Report + Report Export Section */}
        <div className="lg:col-span-5 flex flex-col gap-md">
          <SurfaceCard variant="hero">
            <header className="flex items-start justify-between gap-sm">
              <div className="flex flex-col gap-xs">
                <span className="font-mono text-mono-sm text-cta-surface uppercase">
                  CIRCULAR RECOVERY · NON-POTABLE
                </span>
                <h2 className="font-headline text-headline-sm text-ink-primary">
                  Non-potable recovery
                </h2>
              </div>
              <span className="px-sm py-xs rounded-full bg-shell-bg/60 border border-cta-surface/25 font-mono text-mono-sm text-status-cyan uppercase shrink-0">
                NON-POTABLE
              </span>
            </header>

            <ul className="divide-y divide-cta-surface/20">
              <li className="py-sm first:pt-xs flex items-center justify-between gap-md">
                <span className="font-body text-sm text-cta-surface">
                  Greywater collected (est.)
                </span>
                <span className="font-title text-title-md text-ink-primary tabular-nums">
                  6,400 L
                </span>
              </li>
              <li className="py-sm flex items-center justify-between gap-md">
                <span className="font-body text-sm text-cta-surface">Water processed (sim.)</span>
                <span className="font-title text-title-md text-ink-primary tabular-nums">
                  5,900 L
                </span>
              </li>
              <li className="py-sm flex items-center justify-between gap-md">
                <span className="font-body text-sm text-cta-surface">Water recovered (manual)</span>
                <span className="font-title text-title-md text-ink-primary tabular-nums">
                  5,900 L est.
                </span>
              </li>
              <li className="py-sm flex items-center justify-between gap-md">
                <span className="font-body text-sm text-cta-surface">
                  Approved non-potable usage
                </span>
                <span className="font-title text-title-md text-ink-primary tabular-nums">
                  1,100 L
                </span>
              </li>
              <li className="py-sm last:pb-xs flex items-center justify-between gap-md">
                <span className="font-body text-sm text-cta-surface">
                  Remaining NON-POTABLE volume
                </span>
                <span className="font-title text-title-md text-status-cyan tabular-nums">
                  4,800 L
                </span>
              </li>
            </ul>

            <p className="font-body text-sm text-cta-surface text-pretty">
              Strictly NON-POTABLE. Excluded from drinking-water consumption and the{' '}
              {usableLitersStr} L potable reserve.
            </p>
          </SurfaceCard>

          {/* Report Export Section */}
          <SurfaceCard variant="elevated">
            <header className="flex items-start justify-between gap-sm">
              <div className="flex flex-col gap-xs">
                <span className="font-mono text-mono-sm uppercase text-pill-warning-ink">
                  REPORT EXPORT (DESIGN ONLY)
                </span>
                <h2 className="font-headline text-headline-sm text-ink-primary">Export preview</h2>
              </div>
              <StatusBadge label="Preview only" status="warning" />
            </header>

            <div className="flex flex-col gap-xs">
              <span className="font-mono text-mono-sm text-cta-surface uppercase">FORMAT</span>
              <div className="grid grid-cols-2 gap-sm">
                {(['PDF report', 'CSV data'] as const).map((fmt) => (
                  <button
                    key={fmt}
                    type="button"
                    onClick={() => setExportFormat(fmt)}
                    className={`px-md py-sm rounded-md font-label text-label-md transition-colors cursor-pointer ${
                      exportFormat === fmt
                        ? 'bg-nav-active text-ink-primary'
                        : 'bg-shell-bg border border-card-border text-ink-secondary hover:text-ink-primary'
                    }`}
                  >
                    {fmt}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-col gap-xs">
              <span className="font-mono text-mono-sm text-cta-surface uppercase">
                PERIOD &amp; CATEGORIES
              </span>
              <div className="rounded-md bg-shell-bg border border-card-border p-md flex flex-col gap-xs">
                <span className="font-mono text-[13px] text-ink-primary">
                  Range: {selectedRange} (2026-11-24 – 2026-11-30) · Format: {exportFormat}
                </span>
                <span className="font-body text-sm text-cta-surface">
                  Included: Consumption, Tank Performance, Supply, Incidents, Circular Recovery
                  (Non-potable)
                </span>
              </div>
            </div>

            <AppButton
              variant="cta"
              className="w-full"
              onClick={() => setExportPreviewShown((prev) => !prev)}
            >
              <span>{exportPreviewShown ? 'Hide export summary' : 'Preview export summary'}</span>
              <MaterialIcon name="visibility" className="text-[16px]" />
            </AppButton>

            {exportPreviewShown && (
              <div className="rounded-md bg-shell-bg border border-card-border-strong p-sm font-mono text-mono-sm text-status-cyan">
                SYNTHETIC PREVIEW ({exportFormat}) · Site: {site.siteName} · Mode:{' '}
                {site.mode.toUpperCase()} · No live file generated.
              </div>
            )}

            <p className="font-body text-sm text-cta-surface text-pretty">
              Design-only controls. No actual PDF or CSV file is generated or downloaded from this
              prototype.
            </p>
          </SurfaceCard>
        </div>
      </div>
    </>
  )
}
