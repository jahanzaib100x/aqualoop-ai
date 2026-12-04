import { LiveWaterNetworkPanel } from '../../components/LiveWaterNetworkPanel'
import MobileForecastCard from '../../components/mobile/MobileForecastCard'
import MobileReserveCard from '../../components/mobile/MobileReserveCard'
import MobileSupplyCard from '../../components/mobile/MobileSupplyCard'
import StatusBadge from '../../components/StatusBadge'
import { useAuth } from '../../hooks/useAuthContext'
import { useWorkspace } from '../../hooks/useWorkspaceContext'

function formatNumber(n: number): string {
  return n.toLocaleString('en-US')
}

export default function MobileWaterPage() {
  const { site } = useWorkspace()
  const { syntheticPreviewMode } = useAuth()

  if (!syntheticPreviewMode) {
    return <LiveWaterNetworkPanel />
  }

  // Reading history ordered chronologically (09:55 -> 09:42 -> 07:10 -> 05:55 on North Residence)
  const chronologicalReadings =
    site.mode === 'simulation'
      ? [site.assets[0], site.assets[3], site.assets[2], site.assets[1]].filter(Boolean)
      : site.assets

  return (
    <>
      {/* Page Context & Timestamp */}
      <div className="flex items-center justify-between gap-sm px-xs">
        <h1 className="font-headline text-headline-sm text-ink-primary">Building Water</h1>
        <span className="font-mono text-[12px] text-ink-secondary tabular-nums">
          {site.mode === 'simulation' ? 'Updated 09:55' : 'Updated 14:59 PKT'}
        </span>
      </div>

      {/* Water Availability Summary */}
      <MobileReserveCard
        site={site}
        eyebrow="WATER AVAILABILITY"
        approximatePrefix
        availabilityVerb="available"
        footnoteOverride={
          site.mode === 'simulation'
            ? 'SYNTHETIC EXAMPLE — NOT LIVE · Utility tank excluded'
            : 'SYNTHETIC FIXTURE — NOT LIVE · Uncommissioned tank excluded'
        }
      />

      {/* Tank Status (Individual Asset Cards) */}
      <section className="flex flex-col gap-sm">
        <header className="flex items-center justify-between gap-sm px-xs">
          <div className="flex flex-col gap-xs">
            <span className="font-mono text-mono-sm text-ink-secondary uppercase">
              TANK &amp; LINE STATUS
            </span>
            <h2 className="font-headline text-headline-sm text-ink-primary">Monitored assets</h2>
          </div>
          <span className="font-mono text-[11px] text-ink-secondary uppercase">
            {site.assets.length} ASSETS
          </span>
        </header>

        <div className="grid grid-cols-1 gap-sm">
          {site.assets.map((asset) => {
            const isMeasured = asset.currentLiters !== null && asset.capacityLiters !== null
            const isInvalid = asset.sensorHealth === 'invalid'
            const cardBorder =
              asset.qualityTone === 'warning'
                ? 'border-pill-warning-border'
                : 'border-card-border'

            const badgeLabel =
              asset.qualityTone === 'cyan'
                ? 'Healthy'
                : asset.qualityTone === 'warning'
                  ? 'Verification required'
                  : isInvalid
                    ? 'Invalid reading'
                    : 'Unavailable'

            const badgeStatus =
              asset.qualityTone === 'cyan'
                ? 'cyan'
                : asset.qualityTone === 'warning'
                  ? 'warning'
                  : 'rose'

            return (
              <article
                key={asset.id}
                className={`rounded-xl bg-card-bg border ${cardBorder} p-md flex flex-col gap-sm`}
              >
                <div className="flex items-start justify-between gap-sm">
                  <div className="flex flex-col gap-xs">
                    <span className="font-title text-title-md text-ink-primary">{asset.name}</span>
                    <span className="font-mono text-[12px] text-cta-surface">
                      Source: {asset.sourceLabel} · {asset.observedAtLocal}
                    </span>
                  </div>
                  <StatusBadge label={badgeLabel} status={badgeStatus} />
                </div>

                <div className="flex items-baseline justify-between gap-sm">
                  {isMeasured ? (
                    <>
                      <span className="font-headline text-headline-sm text-ink-primary tabular-nums">
                        {formatNumber(asset.currentLiters!)} L
                      </span>
                      <span className="font-mono text-[12px] text-ink-secondary tabular-nums">
                        Capacity: {formatNumber(asset.capacityLiters!)} L ({asset.fillPercent}%)
                      </span>
                    </>
                  ) : isInvalid ? (
                    <>
                      <span className="font-headline text-headline-sm text-status-rose">
                        Invalid
                      </span>
                      <span className="font-mono text-[12px] text-ink-secondary">
                        Excluded from reserve totals
                      </span>
                    </>
                  ) : (
                    <>
                      <span className="font-headline text-headline-sm text-status-rose">
                        Unavailable
                      </span>
                      <span className="font-mono text-[12px] text-ink-secondary tabular-nums">
                        Capacity: {formatNumber(asset.capacityLiters || 0)} L (excluded)
                      </span>
                    </>
                  )}
                </div>

                {isMeasured && (
                  <div className="w-full h-1.5 rounded-full bg-shell-bg overflow-hidden">
                    <div
                      style={{ width: `${asset.fillPercent}%` }}
                      className={`h-full rounded-full ${
                        asset.qualityTone === 'cyan' ? 'bg-status-cyan' : 'bg-status-amber'
                      }`}
                    />
                  </div>
                )}
              </article>
            )
          })}
        </div>
      </section>

      {/* Water Consumption Forecast */}
      <MobileForecastCard
        site={site}
        eyebrow="CONSUMPTION FORECAST"
        title="Reserve trend & outlook"
        detailed
      />

      {/* Water Supply Information */}
      <MobileSupplyCard
        site={site}
        eyebrow="WATER SUPPLY SCHEDULE"
        sourceRowLabel="Next municipal supply"
        quantityRowValue="~25,000 L, if available"
        note="Scheduled municipal window only; delivery is not confirmed until water reaches building intake."
      />

      {/* Water Reading History */}
      <section className="rounded-xl bg-card-bg border border-card-border p-md flex flex-col gap-sm">
        <header className="flex items-center justify-between gap-sm">
          <div className="flex flex-col gap-xs">
            <span className="font-mono text-mono-sm text-ink-secondary uppercase">
              RECENT READINGS
            </span>
            <h2 className="font-headline text-headline-sm text-ink-primary">Reading history</h2>
          </div>
          <span className="font-mono text-[11px] text-ink-secondary uppercase">SYNTHETIC</span>
        </header>

        <ul className="divide-y divide-card-border">
          {chronologicalReadings.map((asset) => {
            const isMeasured = asset.currentLiters !== null
            const isInvalid = asset.sensorHealth === 'invalid'
            return (
              <li
                key={asset.id}
                className="py-sm first:pt-xs last:pb-xs flex items-start justify-between gap-sm"
              >
                <div className="flex flex-col gap-xs">
                  <span className="font-title text-title-md text-ink-primary">{asset.name}</span>
                  <span className="font-mono text-[12px] text-cta-surface">
                    {asset.sourceLabel} · {asset.observedAtLocal}
                  </span>
                </div>
                <div className="flex flex-col items-end gap-xs shrink-0">
                  {isMeasured ? (
                    <>
                      <span className="font-mono text-sm text-ink-primary tabular-nums">
                        {formatNumber(asset.currentLiters!)} L
                      </span>
                      <span
                        className={`font-label text-label-md ${
                          asset.stale ? 'text-pill-warning-ink' : 'text-status-cyan'
                        }`}
                      >
                        {asset.stale ? 'Stale · Verification req.' : 'Verified'}
                      </span>
                    </>
                  ) : isInvalid ? (
                    <>
                      <span className="font-mono text-sm text-status-rose">Invalid</span>
                      <span className="font-label text-label-md text-status-rose">
                        Invalid reading
                      </span>
                    </>
                  ) : (
                    <>
                      <span className="font-mono text-sm text-status-rose">Unavailable</span>
                      <span className="font-label text-label-md text-status-rose">Unavailable</span>
                    </>
                  )}
                </div>
              </li>
            )
          })}
        </ul>
      </section>

      {/* Prototype Disclaimer */}
      <p className="font-body text-body-sm text-ink-muted text-center px-sm">
        SYNTHETIC EXAMPLE — NOT LIVE · Read-only resident water view. No live equipment or
        deliveries are connected.
      </p>
    </>
  )
}
