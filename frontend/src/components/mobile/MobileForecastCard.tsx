import type { SyntheticSiteDataset } from '../../types/aqualoop'

type MobileForecastCardProps = {
  site: SyntheticSiteDataset
  eyebrow: string
  title: string
  detailed?: boolean
}

function formatNumber(n: number): string {
  return n.toLocaleString('en-US')
}

export default function MobileForecastCard({
  site,
  eyebrow,
  title,
  detailed = false,
}: MobileForecastCardProps) {
  const usableStr =
    site.measuredAvailableLiters !== null
      ? `${formatNumber(site.measuredAvailableLiters)} L`
      : 'Unavailable'

  return (
    <section className="rounded-xl bg-card-bg border border-card-border p-md flex flex-col gap-md">
      <header className="flex items-start justify-between gap-sm">
        <div className="flex flex-col gap-xs">
          <span className="font-mono text-mono-sm text-ink-secondary uppercase">{eyebrow}</span>
          <h2 className="font-headline text-headline-sm text-ink-primary">{title}</h2>
        </div>
        <span className="px-sm py-xs rounded-full bg-card-elevated border border-card-border font-label text-label-md text-status-cyan shrink-0">
          Moderate conf.
        </span>
      </header>

      {/* Compact Mobile Forecast Bars */}
      <div className="rounded-lg bg-shell-bg/70 border border-card-border p-sm flex flex-col gap-sm">
        <div className="grid grid-cols-5 gap-xs items-end h-28 pt-sm">
          {site.mobileFiveDayOutlook.map((pt) => {
            const isMeasured = pt.variant === 'measured'
            const isWarning = pt.variant === 'warning'
            return (
              <div
                key={pt.dayLabel}
                className="flex flex-col items-center gap-xs h-full justify-end"
              >
                <span
                  className={`font-mono text-[11px] tabular-nums ${
                    isMeasured
                      ? 'text-ink-primary'
                      : isWarning
                        ? 'text-pill-warning-ink'
                        : 'text-cta-surface'
                  }`}
                >
                  {pt.percentLabel}
                </span>
                <div
                  style={{ height: `${pt.heightPercent}%` }}
                  className={`w-full max-w-[32px] rounded-t-sm ${
                    isMeasured
                      ? 'bg-gradient-to-t from-nav-active to-status-cyan'
                      : isWarning
                        ? 'bg-pill-warning-bg border border-pill-warning-border'
                        : 'bg-nav-active/70 border border-status-cyan/40'
                  }`}
                />
                <span
                  className={`font-mono text-[11px] ${
                    isMeasured
                      ? 'text-ink-primary'
                      : isWarning
                        ? 'text-pill-warning-ink'
                        : 'text-ink-secondary'
                  }`}
                >
                  {pt.dayLabel}
                </span>
              </div>
            )
          })}
        </div>

        {detailed && (
          <div className="flex items-center justify-between gap-sm border-t border-card-border pt-xs">
            <span className="font-mono text-[11px] text-status-cyan">
              Solid: Measured ({site.mobileFiveDayOutlook[0]?.dayLabel || 'Today'})
            </span>
            <span className="font-mono text-[11px] text-ink-secondary">*Est. future reserve</span>
          </div>
        )}
      </div>

      <div className="flex flex-col gap-xs">
        {detailed && (
          <div className="flex items-center justify-between gap-sm">
            <span className="font-body text-sm text-cta-surface">Current measured reserve</span>
            <span className="font-mono text-sm text-ink-primary tabular-nums">
              ~{site.usableReservePercent}% ({usableStr})
            </span>
          </div>
        )}

        <div className="flex items-center justify-between gap-sm">
          <span className="font-body text-sm text-cta-surface">Preferred threshold</span>
          <span className="font-mono text-sm text-ink-primary tabular-nums">
            {site.preferredThresholdPercent}% ({formatNumber(site.preferredThresholdLiters)} L)
          </span>
        </div>

        <div className="flex items-center justify-between gap-sm">
          <span className="font-body text-sm text-cta-surface">
            {detailed ? 'Estimated Friday reserve (*est.)' : 'Friday estimate (*forecast)'}
          </span>
          <span className="font-mono text-sm text-pill-warning-ink tabular-nums">
            ~{site.fridayProjectedPercent}% (~{formatNumber(site.fridayProjectedLiters)} L
            {detailed ? '' : ' est.'})
          </span>
        </div>

        {detailed && (
          <div className="flex items-center justify-between gap-sm">
            <span className="font-body text-sm text-cta-surface">Daily forecast trend</span>
            <span className="font-mono text-sm text-ink-primary tabular-nums">
              ~{formatNumber(site.dailyDemandLiters)} L/day est.
            </span>
          </div>
        )}

        <p className="font-body text-body-sm text-ink-secondary text-pretty pt-xs">
          {detailed
            ? 'SYNTHETIC EXAMPLE — NOT LIVE. Estimates assume steady usage and exclude unconfirmed deliveries. Future water availability is not guaranteed.'
            : `Today (${site.usableReservePercent}%) is measured; future bars are synthetic estimates based on ~${formatNumber(
                site.dailyDemandLiters,
              )} L/day usage. Future availability is not guaranteed.`}
        </p>
      </div>
    </section>
  )
}
