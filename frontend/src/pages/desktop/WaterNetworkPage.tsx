import { LiveWaterNetworkPanel } from '../../components/LiveWaterNetworkPanel'
import MaterialIcon from '../../components/MaterialIcon'
import PageHero from '../../components/PageHero'
import StatusBadge from '../../components/StatusBadge'
import SurfaceCard from '../../components/SurfaceCard'
import { useWorkspace } from '../../hooks/useWorkspaceContext'
import { useAuth } from '../../hooks/useAuthContext'
import { useLanguage } from '../../hooks/useLanguageContext'
import { translateSyntheticLabel } from '../../i18n/translations'

function formatNumber(n: number): string {
  return n.toLocaleString('en-US')
}

export default function WaterNetworkPage() {
  const { site } = useWorkspace()
  const { syntheticPreviewMode } = useAuth()
  const { t, language } = useLanguage()

  if (!syntheticPreviewMode) {
    return <LiveWaterNetworkPanel />
  }

  const healthyCount = site.assets.filter(
    (a) => a.currentLiters !== null && a.sensorHealth === 'ok' && !a.stale,
  ).length
  const staleCount = site.assets.filter(
    (a) => a.currentLiters !== null && a.stale,
  ).length
  const invalidCount = site.assets.filter((a) => a.sensorHealth === 'invalid').length
  const unavailableCount = site.assets.filter(
    (a) => a.currentLiters === null && a.sensorHealth !== 'invalid',
  ).length
  const verifyCount = staleCount + invalidCount

  const measuredStr =
    site.measuredAvailableLiters !== null ? formatNumber(site.measuredAvailableLiters) : 'Unavailable'
  const usableCapStr = formatNumber(site.usableCapacityLiters)
  const totalCapStr = formatNumber(site.totalInstalledCapacityLiters)

  return (
    <>
      <LiveWaterNetworkPanel />
      <PageHero
        eyebrow={t('heroNetworkEyebrow')}
        title={
          <>
            {site.assets.length} {t('wnMonitoredAssets')}
            <br />
            {verifyCount} {t('wnToVerify')} · {unavailableCount} {t('wnUnavailableLabel')}
          </>
        }
        subtitle={`${site.siteName} · ${t('wnSyntheticExample')} · ${measuredStr} L / ${usableCapStr} L`}
        badgeLabel={`${verifyCount} verify · ${unavailableCount} unavailable`}
        badgeIcon="error_outline"
        badgeTone="warning"
      />

      {/* Primary Focus: Illustrative Network View */}
      <SurfaceCard variant="networkHero" as="section" className="gap-lg">
        <header className="flex flex-wrap items-start justify-between gap-md">
          <div className="flex flex-col gap-xs">
            <div className="flex flex-wrap items-center gap-sm">
              <span className="font-mono text-mono-sm text-cta-surface uppercase">
                ILLUSTRATIVE NETWORK VIEW
              </span>
              <span className="px-sm py-xs rounded-full bg-shell-bg/60 border border-card-border-strong font-mono text-mono-sm text-ink-primary uppercase">
                {site.headerNoticeBadge}
              </span>
            </div>
            <h2 className="font-headline text-headline-sm text-ink-primary">
              {t('wnTankInventoryHeading')}
            </h2>
            <p className="font-body text-body-md text-ink-secondary text-pretty">
              {t('wnTankInventoryDesc')}
            </p>
          </div>
          <span className="inline-flex items-center justify-center w-9 h-9 rounded-md bg-card-elevated border border-card-border-strong text-ink-primary shrink-0">
            <MaterialIcon name="account_tree" className="text-[18px]" />
          </span>
        </header>

        {/* Schematic Asset Grid with Logical Dashed Connectors */}
        <div className="relative rounded-lg bg-shell-bg/70 border border-card-border p-lg">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-md items-stretch">
            {site.assets.map((asset) => {
              const isMeasured = asset.currentLiters !== null && asset.capacityLiters !== null
              const isInvalid = asset.sensorHealth === 'invalid'
              const cardStyle =
                asset.qualityTone === 'cyan'
                  ? 'bg-card-bg border border-card-border-strong'
                  : asset.qualityTone === 'warning'
                    ? 'bg-card-bg border border-pill-warning-border'
                    : 'bg-card-bg/60 border border-dashed border-card-border-strong'

              const badgeStatus =
                asset.qualityTone === 'cyan'
                  ? 'cyan'
                  : asset.qualityTone === 'warning'
                    ? 'warning'
                    : asset.qualityTone === 'rose'
                      ? 'rose'
                      : 'muted'

              return (
                <div
                  key={asset.id}
                  className={`rounded-lg p-md flex flex-col justify-between gap-sm ${cardStyle}`}
                >
                  <div className="flex items-center justify-between gap-sm">
                    <span className="font-title text-title-md text-ink-primary">{asset.name}</span>
                    <StatusBadge label={translateSyntheticLabel(asset.qualityBadge, language)} status={badgeStatus} />
                  </div>

                  <div className="flex items-center gap-sm">
                    {isMeasured ? (
                      <span
                        className="w-4 h-7 rounded-sm border border-card-border-strong bg-shell-bg flex items-end overflow-hidden shrink-0"
                        aria-hidden="true"
                      >
                        <span
                          className={`water-surface-shimmer w-full transition-all duration-700 ease-out ${
                            asset.qualityTone === 'cyan'
                              ? 'h-5 bg-status-cyan/80'
                              : 'h-2.5 bg-status-amber/80'
                          }`}
                        />
                      </span>
                    ) : (
                      <span
                        className="w-4 h-7 rounded-sm border border-dashed border-card-border-strong bg-shell-bg flex items-center justify-center shrink-0"
                        aria-hidden="true"
                      >
                        <span
                          className={`font-mono text-mono-sm ${
                            isInvalid ? 'text-status-rose' : 'text-ink-muted'
                          }`}
                        >
                          {isInvalid ? '!' : '?'}
                        </span>
                      </span>
                    )}

                    <div className="flex flex-col">
                      <span
                        className={`font-headline text-headline-sm tabular-nums ${
                          isMeasured
                            ? 'text-ink-primary'
                            : isInvalid
                              ? 'text-status-rose'
                              : 'text-ink-secondary'
                        }`}
                      >
                        {isMeasured
                          ? `${formatNumber(asset.currentLiters!)} L`
                          : isInvalid
                            ? 'Invalid reading'
                            : 'Unavailable'}
                      </span>
                      <span className="font-body text-body-md text-ink-secondary tabular-nums">
                        {isMeasured
                          ? `${asset.fillPercent}% of ${formatNumber(asset.capacityLiters!)} L`
                          : isInvalid
                            ? 'Flow unmeasured'
                            : `${formatNumber(asset.capacityLiters || 0)} L installed (excluded)`}
                      </span>
                    </div>
                  </div>

                  <span
                    className={`font-mono text-mono-sm ${
                      asset.qualityTone === 'warning' ? 'text-pill-warning-ink' : 'text-ink-secondary'
                    }`}
                  >
                    {translateSyntheticLabel(asset.sourceLabel, language)} · {asset.observedAtLocal}
                  </span>
                </div>
              )
            })}
          </div>

          {/* Logical Grouping Connector Bar (Non-flow) */}
          <div className="mt-md pt-md border-t border-dashed border-card-border-strong flex flex-wrap items-center justify-between gap-sm">
            <span className="font-body text-body-md text-ink-secondary">
              Dashed framing indicates unconfirmed topology · Flow direction and pipe connections are
              not inferred.
            </span>
            <span className="font-mono text-mono-sm text-cta-surface">
              MEASURED: {measuredStr} L / {usableCapStr} L USABLE ({totalCapStr} L TOTAL)
            </span>
          </div>
        </div>
      </SurfaceCard>

      {/* Two-Column Detail Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-md items-start">
        {/* Left Column: 4 Individual Tank Detail Cards + Reading Details Table */}
        <div className="lg:col-span-8 flex flex-col gap-md">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-md items-stretch">
            {site.assets.map((asset) => {
              const isMeasured = asset.currentLiters !== null && asset.capacityLiters !== null
              const isInvalid = asset.sensorHealth === 'invalid'
              const badgeStatus =
                asset.qualityTone === 'cyan'
                  ? 'cyan'
                  : asset.qualityTone === 'warning'
                    ? 'warning'
                    : asset.qualityTone === 'rose'
                      ? 'rose'
                      : 'muted'

              return (
                <SurfaceCard
                  key={asset.id}
                  variant={asset.qualityTone === 'warning' ? 'warning' : 'default'}
                  className="justify-between h-full"
                >
                  <header className="flex items-start justify-between gap-sm">
                    <div className="flex flex-col gap-xs">
                      <span
                        className={`font-mono text-mono-sm uppercase ${
                          asset.qualityTone === 'warning'
                            ? 'text-pill-warning-ink'
                            : 'text-ink-secondary'
                        }`}
                      >
                        {translateSyntheticLabel(asset.sourceLabel, language)}
                      </span>
                      <h3 className="font-headline text-headline-sm text-ink-primary">
                        {asset.name}
                      </h3>
                    </div>
                    <StatusBadge
                      label={translateSyntheticLabel(isInvalid ? 'Invalid' : asset.qualityBadge, language)}
                      status={badgeStatus}
                    />
                  </header>

                  <div className="flex items-center gap-md">
                    {isMeasured ? (
                      <div
                        className="w-8 h-14 rounded-sm border border-card-border-strong bg-shell-bg flex items-end overflow-hidden shrink-0"
                        aria-hidden="true"
                      >
                        <div
                          className={`w-full ${
                            asset.qualityTone === 'cyan'
                              ? 'h-10 bg-status-cyan/80'
                              : 'h-5 bg-status-amber/80'
                          }`}
                        />
                      </div>
                    ) : (
                      <div
                        className="w-8 h-14 rounded-sm border border-dashed border-card-border-strong bg-shell-bg flex items-center justify-center shrink-0"
                        aria-hidden="true"
                      >
                        <span
                          className={`font-mono text-mono-sm ${
                            isInvalid ? 'text-status-rose' : 'text-ink-muted'
                          }`}
                        >
                          {isInvalid ? '!' : '–'}
                        </span>
                      </div>
                    )}

                    <div className="flex flex-col gap-xs">
                      {isMeasured ? (
                        <>
                          <span className="font-headline text-headline-md text-ink-primary tabular-nums">
                            {formatNumber(asset.currentLiters!)} L{' '}
                            <span
                              className={`font-body text-body-md ${
                                asset.qualityTone === 'cyan'
                                  ? 'text-status-cyan'
                                  : 'text-status-amber'
                              }`}
                            >
                              ({asset.fillPercent}%)
                            </span>
                          </span>
                          <span className="font-body text-body-md text-ink-secondary tabular-nums">
                            Capacity: {formatNumber(asset.capacityLiters!)} L
                          </span>
                        </>
                      ) : isInvalid ? (
                        <>
                          <span className="font-headline text-headline-md text-status-rose">
                            Invalid reading
                          </span>
                          <span className="font-body text-body-md text-ink-secondary">
                            Out-of-range signal · No quantity
                          </span>
                        </>
                      ) : (
                        <>
                          <span className="font-headline text-headline-md text-ink-secondary">
                            Unavailable
                          </span>
                          <span className="font-body text-body-md text-ink-secondary tabular-nums">
                            Capacity: {formatNumber(asset.capacityLiters || 0)} L · Excluded
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  <footer className="pt-sm border-t border-card-border flex items-center justify-between gap-sm">
                    <span
                      className={`font-body text-body-md ${
                        asset.qualityTone === 'warning'
                          ? 'text-pill-warning-ink'
                          : 'text-ink-secondary'
                      }`}
                    >
                      {asset.freshnessNote}
                    </span>
                    <span className="font-mono text-mono-sm text-ink-secondary">
                      {isMeasured ? 'SYNTHETIC' : isInvalid ? 'EXCLUDED' : 'NOT 0 L'}
                    </span>
                  </footer>
                </SurfaceCard>
              )
            })}
          </div>

          {/* Reading Details Table */}
          <SurfaceCard>
            <header className="flex items-start justify-between gap-md">
              <div className="flex flex-col gap-xs">
                <span className="font-mono text-mono-sm text-ink-secondary uppercase">
                  READING DETAILS
                </span>
                <h2 className="font-headline text-headline-sm text-ink-primary">
                  {t('wnSensorHealthHeading')}
                </h2>
                <p className="font-body text-body-md text-ink-secondary">
                  {t('wnSensorHealthDesc')}
                </p>
              </div>
              <span className="inline-flex items-center justify-center w-8 h-8 rounded-md bg-card-elevated border border-card-border text-ink-secondary shrink-0">
                <MaterialIcon name="fact_check" className="text-[16px]" />
              </span>
            </header>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-card-border">
                    <th
                      scope="col"
                      className="py-sm pr-md font-mono text-mono-sm text-ink-secondary uppercase"
                    >
                      {t('wnColAsset')}
                    </th>
                    <th
                      scope="col"
                      className="py-sm px-md font-mono text-mono-sm text-ink-secondary uppercase"
                    >
                      {t('wnColLevel')}
                    </th>
                    <th
                      scope="col"
                      className="py-sm px-md font-mono text-mono-sm text-ink-secondary uppercase"
                    >
                      {t('wnColSource')}
                    </th>
                    <th
                      scope="col"
                      className="py-sm px-md font-mono text-mono-sm text-ink-secondary uppercase"
                    >
                      {t('wnColTimestamp')}
                    </th>
                    <th
                      scope="col"
                      className="py-sm pl-md font-mono text-mono-sm text-ink-secondary uppercase text-right"
                    >
                      {t('wnColStatus')}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-card-border">
                  {site.assets.map((asset) => {
                    const isMeasured = asset.currentLiters !== null
                    const isInvalid = asset.sensorHealth === 'invalid'
                    const qualityTextClass =
                      asset.qualityTone === 'cyan'
                        ? 'text-status-cyan'
                        : asset.qualityTone === 'warning'
                          ? 'text-pill-warning-ink'
                          : asset.qualityTone === 'rose'
                            ? 'text-status-rose'
                            : 'text-ink-secondary'

                    return (
                      <tr key={asset.id}>
                        <td className="py-md pr-md font-title text-title-md text-ink-primary">
                          {asset.name}
                        </td>
                        <td
                          className={`py-md px-md font-body text-body-md tabular-nums ${
                            isMeasured
                              ? 'text-ink-primary'
                              : isInvalid
                                ? 'text-status-rose'
                                : 'text-ink-secondary'
                          }`}
                        >
                          {isMeasured
                            ? `${formatNumber(asset.currentLiters!)} L (${asset.fillPercent}%)`
                            : isInvalid
                              ? 'Invalid reading'
                              : 'Unavailable'}
                        </td>
                        <td className="py-md px-md font-body text-body-md text-ink-secondary">
                          {translateSyntheticLabel(asset.sourceLabel, language)}
                        </td>
                        <td
                          className={`py-md px-md font-body text-body-md tabular-nums ${
                            asset.stale && isMeasured
                              ? 'text-pill-warning-ink'
                              : 'text-ink-secondary'
                          }`}
                        >
                          {asset.observedAtLocal}
                        </td>
                        <td className="py-md pl-md text-right">
                          <span className={`font-label text-label-md ${qualityTextClass}`}>
                            {translateSyntheticLabel(asset.qualityBadge, language)}
                          </span>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </SurfaceCard>
        </div>

        {/* Right Column: Network Health Panel + Pump Safety Boundary */}
        <div className="lg:col-span-4 flex flex-col gap-md">
          <SurfaceCard variant="elevated">
            <header className="flex items-start justify-between gap-sm">
              <div className="flex flex-col gap-xs">
                <span className="font-mono text-mono-sm text-ink-secondary uppercase">
                  TELEMETRY SUMMARY
                </span>
                <h2 className="font-headline text-headline-sm text-ink-primary">{t('wnNetworkHealthHeading')}</h2>
              </div>
              <span className="inline-flex items-center justify-center w-8 h-8 rounded-md bg-card-bg border border-card-border text-ink-secondary shrink-0">
                <MaterialIcon name="monitor_heart" className="text-[16px]" />
              </span>
            </header>

            <ul className="divide-y divide-card-border">
              <li className="py-sm flex items-center justify-between gap-md">
                <span className="font-body text-body-md text-ink-secondary">
                  {t('wnMetricTotalAssets')}
                </span>
                <span className="font-title text-title-md text-ink-primary tabular-nums">
                  {site.assets.length}
                </span>
              </li>
              <li className="py-sm flex items-center justify-between gap-md">
                <span className="font-body text-body-md text-ink-secondary">{t('wnMetricHealthy')}</span>
                <span className="font-title text-title-md text-status-cyan tabular-nums">
                  {healthyCount}
                </span>
              </li>
              <li className="py-sm flex items-center justify-between gap-md">
                <span className="font-body text-body-md text-ink-secondary">
                  {t('wnMetricVerify')} ({staleCount} · {invalidCount})
                </span>
                <span className="font-title text-title-md text-pill-warning-ink tabular-nums">
                  {verifyCount}
                </span>
              </li>
              <li className="py-sm flex items-center justify-between gap-md">
                <span className="font-body text-body-md text-ink-secondary">{t('wnMetricStale')}</span>
                <span className="font-title text-title-md text-pill-warning-ink tabular-nums">
                  {staleCount}
                </span>
              </li>
              <li className="py-sm flex items-center justify-between gap-md">
                <span className="font-body text-body-md text-ink-secondary">{t('wnMetricInvalid')}</span>
                <span className="font-title text-title-md text-status-rose tabular-nums">
                  {invalidCount}
                </span>
              </li>
              <li className="py-sm flex items-center justify-between gap-md">
                <span className="font-body text-body-md text-ink-secondary">
                  {t('wnMetricUnavailable')}
                </span>
                <span className="font-title text-title-md text-ink-secondary tabular-nums">
                  {unavailableCount}
                </span>
              </li>
            </ul>

            <div className="pt-sm border-t border-card-border flex flex-col gap-xs">
              <span className="font-mono text-mono-sm text-ink-secondary uppercase">
                LATEST TIMESTAMPS
              </span>
              <p className="font-body text-body-md text-ink-primary tabular-nums">
                Sensor: 09:55 · Manual: 05:55 · Fault: 09:42
              </p>
              <p className="font-body text-body-md text-ink-secondary">
                Unavailable and invalid readings are never counted as healthy or 0 L.
              </p>
            </div>
          </SurfaceCard>

          <SurfaceCard variant="safety">
            <header className="flex items-center justify-between gap-sm">
              <span className="font-mono text-mono-sm text-ink-secondary uppercase">
                PUMP SAFETY BOUNDARY
              </span>
              <span className="inline-flex items-center justify-center w-8 h-8 rounded-md bg-card-elevated/60 border border-card-border-strong text-ink-secondary">
                <MaterialIcon name="verified_user" className="text-[16px]" />
              </span>
            </header>
            <div className="flex flex-col gap-xs">
              <span className="font-headline text-headline-md text-status-rose">
                {site.pumpSafetyStatus}
              </span>
              <p className="font-body text-body-md text-cta-surface text-pretty">
                Physical interlocks remain active. This network view provides monitoring visibility
                only and cannot bypass pump safety or execute equipment commands.
              </p>
            </div>
          </SurfaceCard>
        </div>
      </div>
    </>
  )
}
