import { useNavigate } from 'react-router-dom'
import AppButton from '../../components/AppButton'
import { HardwareTelemetrySchematic } from '../../components/HardwareTelemetrySchematic'
import { LiveDashboardPanel } from '../../components/LiveDashboardPanel'
import MaterialIcon from '../../components/MaterialIcon'
import PageHero from '../../components/PageHero'
import StatusBadge from '../../components/StatusBadge'
import SurfaceCard from '../../components/SurfaceCard'
import { useWorkspace } from '../../hooks/useWorkspaceContext'
import { useAuth } from '../../hooks/useAuthContext'
import { useLanguage } from '../../hooks/useLanguageContext'
import { BENCHTOP_TANK_CAPACITY_ML } from '../../utils/telemetryCalibration'

function formatNumber(n: number): string {
  return n.toLocaleString('en-US')
}

export default function OverviewPage() {
  const navigate = useNavigate()
  const { site, role, planApprovalState } = useWorkspace()
  const { syntheticPreviewMode } = useAuth()
  const { t } = useLanguage()

  if (!syntheticPreviewMode) {
    return <LiveDashboardPanel />
  }

  const usableLitersStr =
    site.measuredAvailableLiters !== null ? formatNumber(site.measuredAvailableLiters) : 'Unavailable'
  const usableCapStr = formatNumber(site.usableCapacityLiters)
  const totalCapStr = formatNumber(site.totalInstalledCapacityLiters)

  const freshPct = site.usableReservePercent !== null ? Number(site.usableReservePercent) : null
  const freshFallback =
    freshPct !== null
      ? {
          percent: Math.round(freshPct * 10) / 10,
          ml: Math.round((freshPct / 100) * BENCHTOP_TANK_CAPACITY_ML),
        }
      : { percent: null, ml: null }

  const greyAsset = site.assets.find((a) => a.kind === 'grey' && a.fillPercent !== null)
  const recoveredAsset = site.assets.find((a) => a.kind === 'recovered' && a.fillPercent !== null)

  return (
    <>
      <LiveDashboardPanel />
      <HardwareTelemetrySchematic
        mode={site.mode}
        fallbackReadings={{
          fresh: freshFallback,
          grey: greyAsset?.fillPercent != null
            ? {
                percent: Math.round(greyAsset.fillPercent * 10) / 10,
                ml: Math.round((greyAsset.fillPercent / 100) * BENCHTOP_TANK_CAPACITY_ML),
              }
            : { percent: null, ml: null },
          recycled: recoveredAsset?.fillPercent != null
            ? {
                percent: Math.round(recoveredAsset.fillPercent * 10) / 10,
                ml: Math.round((recoveredAsset.fillPercent / 100) * BENCHTOP_TANK_CAPACITY_ML),
              }
            : { percent: null, ml: null },
        }}
      />
      <PageHero
        eyebrow={t('heroOverviewEyebrow')}
        title={
          <>
            {t('heroOverviewTitle1')}
            <br />
            {t('heroOverviewTitle2')}
          </>
        }
        subtitle={`${site.siteName} · synthetic operational brief · ${usableLitersStr} L measured (${site.estimatedDaysRemaining} est.) · projected dip below ${site.preferredThresholdPercent}% preference by Friday`}
        badgeLabel="Review recommended"
        badgeIcon="error_outline"
        badgeTone="warning"
      />

      {/* Asymmetric 2-Column Bento Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-md items-start">
        {/* Left Column (A, B, C, D, E) */}
        <div className="lg:col-span-7 flex flex-col gap-md">
          {/* A. Available Building Water Hero Card */}
          <SurfaceCard variant="hero" className="relative overflow-hidden">
            {/* Decorative concentric arcs */}
            <svg
              className="pointer-events-none absolute -right-12 -bottom-16 w-72 h-72 opacity-20"
              viewBox="0 0 240 240"
              fill="none"
              aria-hidden="true"
            >
              <circle cx="150" cy="150" r="55" stroke="#E5E8FF" strokeWidth="22" strokeOpacity="0.35" />
              <circle cx="150" cy="150" r="105" stroke="#E5E8FF" strokeWidth="22" strokeOpacity="0.22" />
              <circle cx="150" cy="150" r="155" stroke="#E5E8FF" strokeWidth="22" strokeOpacity="0.12" />
            </svg>

            <header className="relative flex items-start justify-between gap-md">
              <div className="flex flex-col gap-xs">
                <div className="flex flex-wrap items-center gap-sm">
                  <span className="font-mono text-mono-sm text-cta-surface uppercase">
                    AVAILABLE BUILDING WATER
                  </span>
                  <span className="px-sm py-xs rounded-full bg-shell-bg/40 border border-cta-surface/25 font-mono text-mono-sm text-ink-primary uppercase">
                    {site.subHeaderModeLabel}
                  </span>
                </div>
                <h2 className="font-headline text-headline-sm text-ink-primary">
                  Shared usable reserve
                </h2>
              </div>
              <span className="inline-flex items-center justify-center w-9 h-9 rounded-full bg-cta-surface/10 border border-cta-surface/20 text-ink-primary shrink-0">
                <MaterialIcon name="water_drop" className="text-[18px]" />
              </span>
            </header>

            <div className="relative flex flex-col gap-sm">
              <div className="flex flex-wrap items-center gap-md">
                <span className="font-display text-display-lg-mobile lg:text-display-lg text-ink-primary tabular-nums">
                  {site.usableReservePercent !== null ? site.usableReservePercent : '—'}
                  {site.usableReservePercent !== null && (
                    <span className="font-headline text-headline-md">%</span>
                  )}
                </span>
                <div className="flex flex-col gap-xs">
                  <span className="font-title text-title-md text-ink-primary tabular-nums">
                    {usableLitersStr} L measured available (of {usableCapStr} L usable capacity)
                  </span>
                  <span className="font-body text-body-md text-cta-surface tabular-nums">
                    Total installed capacity: {totalCapStr} L
                    {site.totalInstalledCapacityLiters > site.usableCapacityLiters
                      ? ` (includes unavailable ${formatNumber(
                          site.totalInstalledCapacityLiters - site.usableCapacityLiters,
                        )} L utility tank)`
                      : ` (scale: ${site.demoScaleLabel})`}
                  </span>
                </div>
              </div>
              <p className="font-body text-body-md text-cta-surface max-w-prose text-pretty">
                {site.mode === 'simulation'
                  ? '57% reserve = 68,000 L measured water (Main 54,400 L + Roof 13,600 L) ÷ 120,000 L usable capacity. The unavailable 20,000 L utility tank is excluded from measured available water. ~2.4 days estimated at 28,300 L/day demand.'
                  : `${usableLitersStr} L measured from synthetic bench fixture (scale: ${site.demoScaleLabel}). Uncommissioned Circular V2 tanks remain Unavailable and are never counted as 0 L.`}
              </p>
            </div>

            <footer className="relative flex items-end justify-between gap-md pt-xs">
              <div className="flex flex-col gap-xs">
                <span className="font-title text-title-md text-ink-primary">
                  Measured · Updated 09:55 local (PKT)
                </span>
                <span className="font-body text-body-md text-cta-surface">
                  Real, manual, and simulated sources kept separate
                </span>
              </div>
              <div className="flex items-end gap-xs h-6 shrink-0" aria-hidden="true">
                <span className="w-1.5 h-2 rounded-sm bg-cta-surface/70" />
                <span className="w-1.5 h-3 rounded-sm bg-cta-surface/80" />
                <span className="w-1.5 h-4 rounded-sm bg-cta-surface/90" />
                <span className="w-1.5 h-5 rounded-sm bg-cta-surface" />
                <span className="w-1.5 h-6 rounded-sm bg-cta-surface" />
              </div>
            </footer>
          </SurfaceCard>

          {/* B. Friday Outlook & C. Pump Safety */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-md items-stretch">
            <SurfaceCard className="justify-between h-full">
              <header className="flex items-center justify-between gap-sm">
                <div className="flex items-center gap-sm">
                  <span className="font-mono text-mono-sm text-ink-secondary uppercase">
                    FRIDAY OUTLOOK
                  </span>
                  <span className="px-sm py-xs rounded-full bg-card-elevated border border-card-border font-mono text-mono-sm text-status-amber uppercase">
                    ESTIMATED
                  </span>
                </div>
                <span className="inline-flex items-center justify-center w-8 h-8 rounded-md bg-card-elevated border border-card-border text-ink-secondary">
                  <MaterialIcon name="trending_down" className="text-[16px]" />
                </span>
              </header>
              <div className="flex flex-col gap-xs">
                <div className="flex items-center gap-sm">
                  <span className="font-headline text-headline-lg-mobile lg:text-headline-lg text-ink-primary tabular-nums">
                    ~{site.fridayProjectedPercent}
                    <span className="font-headline text-headline-sm">%</span>
                  </span>
                  <span className="font-body text-body-md text-ink-secondary tabular-nums">
                    (~{formatNumber(site.fridayProjectedLiters)} L est.)
                  </span>
                </div>
                <p className="font-body text-body-md text-ink-secondary">
                  Below preferred {site.preferredThresholdPercent}% threshold (
                  {formatNumber(site.preferredThresholdLiters)} L of {usableCapStr} L usable capacity)
                </p>
              </div>
            </SurfaceCard>

            <SurfaceCard variant="safety" className="justify-between h-full">
              <header className="flex items-center justify-between gap-sm">
                <span className="font-mono text-mono-sm text-ink-secondary uppercase">
                  PUMP SAFETY
                </span>
                <span className="inline-flex items-center justify-center w-8 h-8 rounded-md bg-card-elevated/60 border border-card-border-strong text-ink-secondary">
                  <MaterialIcon name="verified_user" className="text-[16px]" />
                </span>
              </header>
              <div className="flex flex-col gap-xs">
                <span className="font-headline text-headline-lg-mobile lg:text-headline-lg text-status-rose">
                  {site.pumpSafetyStatus}
                </span>
                <p className="font-body text-body-md text-cta-surface">{site.pumpSafetyNote}</p>
              </div>
            </SurfaceCard>
          </div>

          {/* D. Availability Outlook */}
          <SurfaceCard>
            <header className="flex items-start justify-between gap-md">
              <div className="flex flex-col gap-xs">
                <span className="font-mono text-mono-sm text-ink-secondary uppercase">
                  AVAILABILITY OUTLOOK
                </span>
                <h2 className="font-headline text-headline-sm text-ink-primary">
                  Plan for the next window.
                </h2>
                <p className="font-body text-body-md text-ink-secondary">
                  Measured start ({site.usableReservePercent}% · {usableLitersStr} L) → estimated
                  trajectory (~{site.fridayProjectedPercent}% · ~
                  {formatNumber(site.fridayProjectedLiters)} L by Fri)
                </p>
              </div>
              <span className="inline-flex items-center justify-center w-8 h-8 rounded-md bg-card-elevated border border-card-border text-ink-secondary shrink-0">
                <MaterialIcon name="show_chart" className="text-[16px]" />
              </span>
            </header>

            <div className="w-full pt-xs">
              <svg
                viewBox="0 0 560 158"
                className="w-full h-auto overflow-visible"
                role="img"
                aria-label={`Availability outlook trajectory dropping from ${site.usableReservePercent}% measured today to ~${site.fridayProjectedPercent}% estimated Friday`}
              >
                <line x1="16" y1="22" x2="544" y2="22" stroke="#2A3370" strokeWidth="1" />
                <line x1="16" y1="62" x2="544" y2="62" stroke="#2A3370" strokeWidth="1" />
                <line x1="16" y1="126" x2="544" y2="126" stroke="#2A3370" strokeWidth="1" />

                <line
                  x1="16"
                  y1="92"
                  x2="544"
                  y2="92"
                  stroke="#9AA5D6"
                  strokeWidth="1.2"
                  strokeDasharray="4 4"
                />
                <text
                  x="350"
                  y="84"
                  fill="#E5E8FF"
                  fontSize="12"
                  fontFamily="Instrument Sans, sans-serif"
                >
                  {site.preferredThresholdPercent}% preferred (
                  {formatNumber(site.preferredThresholdLiters)} L)
                </text>

                <defs>
                  <linearGradient id="overviewTrajectoryGrad" x1="0%" y1="0%" x2="100%" y2="0%">
                    <stop offset="0%" stopColor="#7AD3FF" />
                    <stop offset="65%" stopColor="#7AD3FF" />
                    <stop offset="100%" stopColor="#F5B864" />
                  </linearGradient>
                </defs>
                <path
                  d="M 38 44 C 160 52, 300 74, 514 114"
                  fill="none"
                  stroke="url(#overviewTrajectoryGrad)"
                  strokeWidth="2.5"
                  strokeDasharray="5 5"
                />

                <circle cx="38" cy="44" r="4.5" fill="#7AD3FF" />
                <text
                  x="48"
                  y="37"
                  fill="#F4F6FF"
                  fontSize="12"
                  fontWeight="600"
                  fontFamily="Instrument Sans, sans-serif"
                >
                  {site.usableReservePercent}% measured ({usableLitersStr} L)
                </text>

                <circle cx="514" cy="114" r="4.5" fill="#F5B864" />
                <text
                  x="412"
                  y="138"
                  fill="#E5E8FF"
                  fontSize="12"
                  fontFamily="Instrument Sans, sans-serif"
                >
                  ~{site.fridayProjectedPercent}% est. (~{formatNumber(site.fridayProjectedLiters)} L)
                </text>

                <text x="16" y="154" fill="#CBD2F0" fontSize="12" fontFamily="Instrument Sans, sans-serif">
                  Today
                </text>
                <text x="140" y="154" fill="#CBD2F0" fontSize="12" fontFamily="Instrument Sans, sans-serif">
                  Tomorrow
                </text>
                <text x="275" y="154" fill="#CBD2F0" fontSize="12" fontFamily="Instrument Sans, sans-serif">
                  Wed
                </text>
                <text x="398" y="154" fill="#CBD2F0" fontSize="12" fontFamily="Instrument Sans, sans-serif">
                  Thu
                </text>
                <text x="524" y="154" fill="#CBD2F0" fontSize="12" fontFamily="Instrument Sans, sans-serif">
                  Fri
                </text>
              </svg>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-sm pt-xs border-t border-card-border">
              <span className="px-sm py-xs rounded-full bg-card-elevated border border-card-border font-mono text-mono-sm text-ink-primary uppercase">
                CONFIDENCE: {site.forecastConfidence}
              </span>
              <span className="font-body text-body-md text-ink-secondary">
                Method: {site.forecastMethod}
              </span>
            </div>
          </SurfaceCard>

          {/* E. Tank Conditions */}
          <SurfaceCard>
            <header className="flex items-start justify-between gap-md">
              <div className="flex flex-col gap-xs">
                <span className="font-mono text-mono-sm text-ink-secondary uppercase">
                  NETWORK TELEMETRY
                </span>
                <h2 className="font-headline text-headline-sm text-ink-primary">Tank conditions</h2>
                <p className="font-body text-body-md text-ink-secondary">
                  Measured volume, capacity, source channel, timestamp &amp; sensor health
                </p>
              </div>
              <span className="inline-flex items-center justify-center w-8 h-8 rounded-md bg-card-elevated border border-card-border text-ink-secondary shrink-0">
                <MaterialIcon name="storage" className="text-[16px]" />
              </span>
            </header>

            <ul className="divide-y divide-card-border">
              {site.assets.map((asset) => {
                const hasVolume = asset.currentLiters !== null && asset.capacityLiters !== null
                const barFillClass =
                  asset.qualityTone === 'cyan'
                    ? 'h-4 bg-status-cyan/80'
                    : asset.qualityTone === 'warning'
                      ? 'h-2 bg-status-amber/80'
                      : ''
                const badgeStatus =
                  asset.qualityTone === 'cyan'
                    ? 'cyan'
                    : asset.qualityTone === 'warning'
                      ? 'warning'
                      : asset.qualityTone === 'rose'
                        ? 'rose'
                        : 'muted'

                return (
                  <li
                    key={asset.id}
                    className="py-md first:pt-xs last:pb-xs flex items-center justify-between gap-md"
                  >
                    <div className="flex items-center gap-md">
                      {hasVolume && (
                        <span
                          className="w-5 h-6 rounded-sm border border-card-border-strong bg-shell-bg flex items-end overflow-hidden shrink-0"
                          aria-hidden="true"
                        >
                          <span className={`w-full ${barFillClass}`} />
                        </span>
                      )}
                      <div className="flex flex-col gap-xs">
                        <span className="font-title text-title-md text-ink-primary tabular-nums">
                          {hasVolume
                            ? `${asset.name} · ${asset.fillPercent}% (${formatNumber(
                                asset.currentLiters!,
                              )} / ${formatNumber(asset.capacityLiters!)} L)`
                            : asset.sensorHealth === 'invalid'
                              ? `${asset.name} · Invalid reading`
                              : `${asset.name} · Unavailable (${
                                  asset.capacityLiters
                                    ? `${formatNumber(asset.capacityLiters)} L installed cap.`
                                    : 'excluded'
                                })`}
                        </span>
                        <span className="font-body text-body-md text-ink-secondary">
                          {asset.excludedReason
                            ? asset.excludedReason
                            : `${asset.sourceLabel} · ${asset.observedAtLocal}${
                                asset.stale ? ' (Stale, 4h ago)' : ' · Healthy'
                              }`}
                        </span>
                      </div>
                    </div>
                    <StatusBadge
                      label={asset.qualityTone === 'cyan' ? 'Normal' : asset.qualityBadge}
                      status={badgeStatus}
                    />
                  </li>
                )
              })}
            </ul>
          </SurfaceCard>
        </div>

        {/* Right Column (F, G, H, I) */}
        <div className="lg:col-span-5 flex flex-col gap-md">
          {/* F. Manager Review (Read-only notice when Resident) */}
          <SurfaceCard variant="elevated">
            <header className="flex flex-col gap-xs">
              <span className="font-mono text-mono-sm uppercase text-ink-secondary">
                {role === 'manager' ? 'AI / MANAGER REVIEW REQUIRED' : 'CONTINGENCY PLANNING STATUS'}
              </span>
              <h2 className="font-headline text-headline-sm text-ink-primary text-balance">
                Prepare a contingency supply plan.
              </h2>
            </header>
            <div className="flex flex-col gap-sm">
              <p className="font-body text-body-md text-ink-secondary text-pretty">
                Estimated reserve approaches the {site.preferredThresholdPercent}% preferred threshold
                before Friday. Compare tanker options; do not place an order automatically.
              </p>
              <p className="font-body text-body-sm text-ink-secondary text-pretty">
                Status: <strong className="text-ink-primary">{planApprovalState}</strong> · Approval
                authorizes planning intent only and does not place an order or payment.
              </p>
            </div>
            <footer className="flex flex-col gap-sm">
              {role === 'manager' ? (
                <AppButton
                  variant="cta"
                  className="w-full"
                  onClick={() => navigate('/supply')}
                >
                  <span>Review recommendation</span>
                  <MaterialIcon name="arrow_forward" className="text-[16px]" />
                </AppButton>
              ) : (
                <div className="rounded-md bg-shell-bg border border-card-border px-md py-sm font-body text-body-sm text-cta-surface">
                  Household User read-only view — only authorized operations managers can review or record procurement intent.
                </div>
              )}
              <span className="font-body text-body-sm text-ink-secondary">
                Planning suggestion · not executed · action not yet taken.
              </span>
            </footer>
          </SurfaceCard>

          {/* G. Next Municipal Supply */}
          <SurfaceCard>
            <header className="flex items-start justify-between gap-sm">
              <div className="flex flex-col gap-xs">
                <span className="font-mono text-mono-sm uppercase text-ink-muted">
                  SUPPLY TIMING
                </span>
                <h2 className="font-headline text-headline-sm text-ink-primary">
                  Next municipal supply
                </h2>
              </div>
              <span className="inline-flex items-center justify-center w-8 h-8 rounded-md bg-card-elevated border border-card-border text-ink-secondary shrink-0">
                <MaterialIcon name="calendar_today" className="text-[16px]" />
              </span>
            </header>
            <div className="flex flex-col gap-xs">
              <p className="font-headline text-headline-md text-ink-primary tabular-nums">
                {site.nextMunicipalWindow}
              </p>
              <p className="font-body text-body-sm text-ink-secondary">
                Scheduled window (Estimated) · Delivery not yet confirmed · synthetic example.
              </p>
            </div>
          </SurfaceCard>

          {/* H. Operational Attention */}
          <SurfaceCard>
            <header className="flex items-start justify-between gap-sm">
              <div className="flex flex-col gap-xs">
                <span className="font-mono text-mono-sm uppercase text-ink-muted">
                  INCIDENTS &amp; ACTIVITY
                </span>
                <h2 className="font-headline text-headline-sm text-ink-primary">
                  Operational attention
                </h2>
              </div>
              <span className="inline-flex items-center justify-center w-8 h-8 rounded-md bg-card-elevated border border-card-border text-ink-secondary shrink-0">
                <MaterialIcon name="warning" className="text-[16px]" />
              </span>
            </header>

            <ul className="divide-y divide-card-border">
              <li className="py-md first:pt-xs flex items-center justify-between gap-md">
                <div className="flex flex-col">
                  <span className="font-title text-title-md text-ink-primary">
                    Roof tank below preferred level
                  </span>
                  <span className="font-body text-body-sm text-ink-secondary">
                    Roof Tank B · Medium · Verification needed
                  </span>
                </div>
                <span className="font-label text-label-md text-pill-warning-ink shrink-0">
                  Review
                </span>
              </li>

              <li className="py-md flex items-center justify-between gap-md">
                <div className="flex flex-col">
                  <span className="font-title text-title-md text-ink-primary">
                    Pump safety lock active
                  </span>
                  <span className="font-body text-body-sm text-ink-secondary">
                    {role === 'manager'
                      ? 'Main Booster Pump · High · No bypass'
                      : 'Building Pump Safety · Protected state'}
                  </span>
                </div>
                <span className="font-label text-label-md text-status-rose shrink-0">Locked</span>
              </li>

              <li className="py-md last:pb-xs flex items-center justify-between gap-md">
                <div className="flex flex-col">
                  <span className="font-title text-title-md text-ink-primary">
                    {site.contingencyPlan.id} awaiting review
                  </span>
                  <span className="font-body text-body-sm text-ink-secondary">
                    Procurement · {planApprovalState === 'Pending' ? 'Pending manager sign-off' : `${planApprovalState} (intent only)`}
                  </span>
                </div>
                <span className="font-label text-label-md text-ink-secondary shrink-0">
                  {planApprovalState === 'Pending' ? 'Not executed' : `${planApprovalState} · Intent`}
                </span>
              </li>
            </ul>

            <p className="font-body text-body-sm text-ink-secondary">
              A command acknowledgment would not prove physical completion.
            </p>
          </SurfaceCard>

          {/* I. Circular Recovery */}
          <SurfaceCard>
            <header className="flex items-start justify-between gap-sm">
              <div className="flex flex-col gap-xs">
                <span className="font-mono text-mono-sm uppercase text-ink-muted">
                  RESOURCE BOUNDARY
                </span>
                <h2 className="font-headline text-headline-sm text-ink-primary">
                  Circular recovery
                </h2>
              </div>
              <span className="inline-flex items-center justify-center w-8 h-8 rounded-md bg-card-elevated border border-card-border text-ink-secondary shrink-0">
                <MaterialIcon name="recycling" className="text-[16px]" />
              </span>
            </header>
            <p className="font-body text-body-md text-ink-secondary text-pretty">
              Recovered greywater (4,200 L/day est.) is restricted to approved non-potable uses
              (irrigation &amp; cooling) and excluded from drinking-water reserve.
            </p>
          </SurfaceCard>
        </div>
      </div>
    </>
  )
}
