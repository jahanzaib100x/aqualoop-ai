import { useNavigate } from 'react-router-dom'
import { LiveDashboardPanel } from '../../components/LiveDashboardPanel'
import MaterialIcon from '../../components/MaterialIcon'
import MobileForecastCard from '../../components/mobile/MobileForecastCard'
import MobileReserveCard from '../../components/mobile/MobileReserveCard'
import MobileSupplyCard from '../../components/mobile/MobileSupplyCard'
import { useWorkspace } from '../../hooks/useWorkspaceContext'
import { useAuth } from '../../hooks/useAuthContext'
import { useLanguage } from '../../hooks/useLanguageContext'

function formatNumber(n: number): string {
  return n.toLocaleString('en-US')
}

export default function MobileHomePage() {
  const navigate = useNavigate()
  const { site } = useWorkspace()
  const { syntheticPreviewMode } = useAuth()
  const { t } = useLanguage()

  if (!syntheticPreviewMode) {
    return <LiveDashboardPanel />
  }

  const unreadCount = site.residentNotifications.filter((n) => n.unread).length
  const topNotifications = site.residentNotifications.slice(0, 3)

  return (
    <>
      <LiveDashboardPanel />
      {/* Last Updated & Account Row */}
      <div className="flex items-center justify-between gap-sm px-xs">
        <span className="font-body text-sm text-cta-surface">
          {t('mobileResidentLabel')} · {site.siteName}
        </span>
        <span className="font-mono text-[12px] text-ink-secondary tabular-nums">
          {site.mode === 'simulation' ? 'Updated 09:55' : 'Updated 14:59 PKT'}
        </span>
      </div>

      {/* Prominent Water Reserve Card */}
      <MobileReserveCard site={site} eyebrow="USABLE WATER RESERVE" />

      {/* Water Availability & Forecast */}
      <MobileForecastCard
        site={site}
        eyebrow="AVAILABILITY & FORECAST"
        title="5-day reserve outlook"
      />

      {/* Upcoming Water Supply */}
      <MobileSupplyCard
        site={site}
        eyebrow="UPCOMING WATER SUPPLY"
        sourceRowLabel="Municipal Trunk B (Estimated)"
        quantityRowValue="~25,000 L est."
      />

      {/* Tank Status */}
      <section className="rounded-xl bg-card-bg border border-card-border p-md flex flex-col gap-sm">
        <header className="flex items-center justify-between gap-sm">
          <div className="flex flex-col gap-xs">
            <span className="font-mono text-mono-sm text-ink-secondary uppercase">TANK STATUS</span>
            <h2 className="font-headline text-headline-sm text-ink-primary">Building storage</h2>
          </div>
          <MaterialIcon name="water" className="text-[18px] text-status-cyan" />
        </header>

        <ul className="divide-y divide-card-border">
          {site.assets.map((asset) => {
            const isMeasured = asset.currentLiters !== null && asset.capacityLiters !== null
            const isInvalid = asset.sensorHealth === 'invalid'
            const sourceText =
              asset.readingSource === 'manual'
                ? 'Manual reading · Synthetic · 05:55'
                : asset.readingSource === 'simulated'
                  ? 'Sensor measured · Synthetic · 09:55'
                  : asset.readingSource === 'sensor'
                    ? `Sensor fixture · ${asset.observedAtLocal}`
                    : isInvalid
                      ? 'Flow sensor · 09:42'
                      : `Sensor missing · ${asset.observedAtLocal}`

            return (
              <li
                key={asset.id}
                className="py-sm first:pt-xs last:pb-xs flex items-start justify-between gap-sm"
              >
                <div className="flex flex-col gap-xs">
                  <span className="font-title text-title-md text-ink-primary">{asset.name}</span>
                  <span className="font-mono text-[12px] text-cta-surface">{sourceText}</span>
                </div>
                <div className="flex flex-col items-end gap-xs shrink-0">
                  {isMeasured ? (
                    <>
                      <span className="font-mono text-sm text-ink-primary tabular-nums">
                        {formatNumber(asset.currentLiters!)} / {formatNumber(asset.capacityLiters!)} L
                      </span>
                      <span
                        className={`font-label text-label-md ${
                          asset.stale ? 'text-pill-warning-ink' : 'text-status-cyan'
                        }`}
                      >
                        {asset.stale ? 'Stale (4h)' : 'Healthy'}
                      </span>
                    </>
                  ) : isInvalid ? (
                    <>
                      <span className="font-mono text-sm text-status-rose">Invalid reading</span>
                      <span className="font-label text-label-md text-status-rose">Excluded</span>
                    </>
                  ) : (
                    <>
                      <span className="font-mono text-sm text-status-rose">Unavailable</span>
                      <span className="font-label text-label-md text-status-rose">
                        {asset.capacityLiters
                          ? `${formatNumber(asset.capacityLiters)} L cap.`
                          : 'Excluded'}
                      </span>
                    </>
                  )}
                </div>
              </li>
            )
          })}
        </ul>
      </section>

      {/* Resident Alerts */}
      <section className="rounded-xl bg-card-bg border border-card-border p-md flex flex-col gap-sm">
        <header className="flex items-center justify-between gap-sm">
          <div className="flex flex-col gap-xs">
            <span className="font-mono text-mono-sm text-ink-secondary uppercase">
              RESIDENT ALERTS
            </span>
            <h2 className="font-headline text-headline-sm text-ink-primary">Notifications</h2>
          </div>
          <button
            type="button"
            onClick={() => navigate('/home/updates')}
            className="px-sm py-xs rounded-full bg-pill-warning-bg border border-pill-warning-border font-mono text-mono-sm text-pill-warning-ink cursor-pointer"
          >
            {unreadCount} UNREAD
          </button>
        </header>

        <ul className="divide-y divide-card-border">
          {topNotifications.map((notif) => (
            <li key={notif.id} className="py-sm first:pt-xs last:pb-xs flex flex-col gap-xs">
              <div className="flex items-center justify-between gap-sm">
                <span className="font-title text-title-md text-ink-primary">{notif.title}</span>
                <span
                  className={`font-mono text-[11px] uppercase ${
                    notif.important
                      ? 'text-pill-warning-ink'
                      : notif.unread
                        ? 'text-status-cyan'
                        : 'text-ink-secondary'
                  }`}
                >
                  {notif.unread ? (notif.important ? 'Unread · High' : 'Unread · Info') : 'Read · Notice'}
                </span>
              </div>
              <p className="font-body text-sm text-cta-surface">{notif.shortSummary}</p>
              <span className="font-mono text-[11px] text-ink-secondary">
                {notif.timeShortLocal}
              </span>
            </li>
          ))}
        </ul>
      </section>

      {/* Public Incident Updates */}
      <section className="rounded-xl bg-card-bg border border-card-border p-md flex flex-col gap-sm">
        <header className="flex items-center justify-between gap-sm">
          <div className="flex flex-col gap-xs">
            <span className="font-mono text-mono-sm text-ink-secondary uppercase">
              PUBLIC INCIDENT UPDATES
            </span>
            <h2 className="font-headline text-headline-sm text-ink-primary">Building status</h2>
          </div>
          <MaterialIcon name="campaign" className="text-[18px] text-pill-warning-ink" />
        </header>

        <ul className="divide-y divide-card-border">
          {site.publicBuildingStatus.map((pub) => (
            <li key={pub.id} className="py-sm first:pt-xs last:pb-xs flex flex-col gap-xs">
              <div className="flex items-center justify-between gap-sm">
                <span className="font-title text-title-md text-ink-primary">{pub.title}</span>
                <span
                  className={`font-label text-label-md ${
                    pub.statusTone === 'warning'
                      ? 'text-pill-warning-ink'
                      : pub.statusTone === 'cyan'
                        ? 'text-status-cyan'
                        : 'text-status-rose'
                  }`}
                >
                  {pub.statusLabel}
                </span>
              </div>
              <p className="font-body text-sm text-cta-surface">{pub.summary}</p>
              <span className="font-mono text-[11px] text-ink-secondary">{pub.updatedLabel}</span>
            </li>
          ))}
        </ul>
      </section>

      {/* Circular Recovery Information — Strictly NON-POTABLE */}
      <section className="rounded-xl bg-gradient-to-br from-safety-start to-safety-end border border-card-border-strong p-md flex flex-col gap-sm">
        <header className="flex items-start justify-between gap-sm">
          <div className="flex flex-col gap-xs">
            <span className="font-mono text-mono-sm text-cta-surface uppercase">
              CIRCULAR RECOVERY · NON-POTABLE
            </span>
            <h2 className="font-headline text-headline-sm text-ink-primary">
              {site.recoveredNonPotableLitersLabel}
            </h2>
          </div>
          <span className="px-sm py-xs rounded-full bg-card-elevated/70 border border-status-rose/50 font-mono text-mono-sm text-status-rose uppercase shrink-0">
            NON-POTABLE
          </span>
        </header>

        <p className="font-body text-sm text-cta-surface text-pretty">
          {site.recoveredNonPotableStatusNote}
        </p>
        <p className="font-body text-sm text-ink-primary text-pretty">
          Recovered greywater is NOT part of the drinking-water reserve and is NOT suitable for
          drinking.
        </p>
      </section>

      {/* Resident Profile Preview */}
      <section className="rounded-xl bg-card-bg border border-card-border p-md flex items-center justify-between gap-md">
        <div className="flex items-center gap-sm">
          <div className="w-10 h-10 rounded-full bg-card-elevated border border-card-border flex items-center justify-center shrink-0">
            <MaterialIcon name="person" className="text-[20px] text-status-cyan" />
          </div>
          <div className="flex flex-col">
            <span className="font-title text-title-md text-ink-primary">Household User Account</span>
            <span className="font-body text-sm text-cta-surface">
              {site.siteName} · Read-only access
            </span>
          </div>
        </div>
        <button
          type="button"
          onClick={() => navigate('/home/profile')}
          className="px-md py-xs rounded-full bg-card-elevated border border-card-border hover:border-card-border-strong font-label text-label-md text-ink-primary shrink-0 cursor-pointer transition-colors"
        >
          Account
        </button>
      </section>

      {/* Prototype Disclaimer */}
      <p className="font-body text-body-sm text-ink-muted text-center px-sm">
        SYNTHETIC EXAMPLE · NOT LIVE · Read-only household user preview. No live equipment or
        deliveries are connected.
      </p>
    </>
  )
}
