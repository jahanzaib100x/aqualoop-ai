import type { SyntheticSiteDataset } from '../../types/aqualoop'

type MobileReserveCardProps = {
  site: SyntheticSiteDataset
  eyebrow: string
  approximatePrefix?: boolean
  availabilityVerb?: 'measured' | 'available'
  footnoteOverride?: string
}

function formatNumber(n: number): string {
  return n.toLocaleString('en-US')
}

export default function MobileReserveCard({
  site,
  eyebrow,
  approximatePrefix = false,
  availabilityVerb = 'measured',
  footnoteOverride,
}: MobileReserveCardProps) {
  const usableStr =
    site.measuredAvailableLiters !== null
      ? `${formatNumber(site.measuredAvailableLiters)} L`
      : 'Unavailable'
  const capStr = formatNumber(site.usableCapacityLiters)
  const percent = site.usableReservePercent

  return (
    <section className="rounded-xl bg-gradient-to-br from-hero-start via-hero-mid to-hero-end border border-card-border-strong p-lg flex flex-col gap-md">
      <div className="flex items-start justify-between gap-sm">
        <div className="flex flex-col gap-xs">
          <span className="font-mono text-mono-sm text-cta-surface uppercase">{eyebrow}</span>
          <div className="flex items-baseline gap-sm">
            <span className="font-display text-display-lg-mobile text-ink-primary tabular-nums">
              {percent !== null ? `${approximatePrefix ? '~' : ''}${percent}%` : '—'}
            </span>
            <span className="font-headline text-headline-sm text-status-cyan tabular-nums">
              {usableStr}
            </span>
          </div>
        </div>
        <span className="px-sm py-xs rounded-full bg-shell-bg/50 border border-cta-surface/25 font-mono text-mono-sm text-ink-primary uppercase shrink-0">
          {site.estimatedDaysRemaining.toUpperCase()}
        </span>
      </div>

      <div className="w-full h-2.5 rounded-full bg-shell-bg/60 overflow-hidden">
        <div
          style={{ width: `${percent ?? 0}%` }}
          className="water-surface-shimmer h-full rounded-full bg-gradient-to-r from-nav-active to-status-cyan transition-all duration-700 ease-out"
        />
      </div>

      <div className="flex flex-col gap-xs">
        <span className="font-body text-sm text-ink-primary tabular-nums">
          {usableStr} {availabilityVerb} of {capStr} L usable capacity
        </span>
        <span className="font-mono text-[12px] text-cta-surface">
          {site.mode === 'simulation'
            ? 'Source: Simulated sensor (09:55) + Manual log (05:55, 4h stale)'
            : `Source: Synthetic bench fixture (14:59 PKT · scale: ${site.demoScaleLabel})`}
        </span>
        <span className="font-mono text-[12px] text-cta-surface">
          {footnoteOverride ||
            (site.mode === 'simulation'
              ? 'Utility tank (20,000 L) is unavailable and excluded.'
              : 'Uncommissioned Circular V2 tank is Unavailable and excluded (never 0 L).')}
        </span>
      </div>
    </section>
  )
}
