import { useState } from 'react'
import { LiveIncidentsPanel } from '../../components/LiveIncidentsPanel'
import MaterialIcon from '../../components/MaterialIcon'
import { useAuth } from '../../hooks/useAuthContext'
import { useWorkspace } from '../../hooks/useWorkspaceContext'
import type { ResidentUpdateCategory } from '../../types/aqualoop'

type CategoryFilter = 'all' | ResidentUpdateCategory

const FILTER_CHIPS: { value: CategoryFilter; label: string }[] = [
  { value: 'all', label: 'All Updates' },
  { value: 'alerts', label: 'Water Alerts' },
  { value: 'supply', label: 'Supply Updates' },
  { value: 'incidents', label: 'Incidents' },
  { value: 'announcements', label: 'Announcements' },
]

export default function MobileUpdatesPage() {
  const { site } = useWorkspace()
  const { syntheticPreviewMode } = useAuth()
  const [activeFilter, setActiveFilter] = useState<CategoryFilter>('all')
  const [selectedId, setSelectedId] = useState<string>(
    site.residentNotifications[0]?.id || '',
  )

  if (!syntheticPreviewMode) {
    return <LiveIncidentsPanel />
  }

  const filteredItems =
    activeFilter === 'all'
      ? site.residentNotifications
      : site.residentNotifications.filter((item) => item.category === activeFilter)

  const selectedItem =
    site.residentNotifications.find((item) => item.id === selectedId) ||
    filteredItems[0] ||
    site.residentNotifications[0]

  const totalCount = site.residentNotifications.length
  const unreadCount = site.residentNotifications.filter((n) => n.unread).length
  const importantCount = site.residentNotifications.filter((n) => n.important).length

  return (
    <>
      {/* Page Context & Timestamp */}
      <div className="flex items-center justify-between gap-sm px-xs">
        <h1 className="font-headline text-headline-sm text-ink-primary">Household Updates</h1>
        <span className="font-mono text-[12px] text-ink-secondary tabular-nums">
          {site.mode === 'simulation' ? 'Latest 09:53' : 'Latest 14:59 PKT'}
        </span>
      </div>

      {/* Updates Overview */}
      <section className="rounded-xl bg-gradient-to-br from-hero-start via-hero-mid to-hero-end border border-card-border-strong p-md flex flex-col gap-md">
        <div className="flex items-start justify-between gap-sm">
          <div className="flex flex-col gap-xs">
            <span className="font-mono text-mono-sm text-cta-surface uppercase">
              UPDATES OVERVIEW
            </span>
            <span className="font-headline text-headline-sm text-ink-primary">
              Building notices &amp; alerts
            </span>
          </div>
          <span className="px-sm py-xs rounded-full bg-shell-bg/50 border border-cta-surface/25 font-mono text-mono-sm text-ink-primary uppercase shrink-0">
            EXAMPLE DATA
          </span>
        </div>

        <div className="grid grid-cols-3 gap-sm">
          <div className="rounded-lg bg-shell-bg/50 border border-cta-surface/20 p-sm flex flex-col gap-xs">
            <span className="font-mono text-[11px] text-cta-surface uppercase">Total</span>
            <span className="font-headline text-headline-sm text-ink-primary tabular-nums">
              {totalCount}
            </span>
          </div>
          <div className="rounded-lg bg-shell-bg/50 border border-cta-surface/20 p-sm flex flex-col gap-xs">
            <span className="font-mono text-[11px] text-cta-surface uppercase">Unread</span>
            <span className="font-headline text-headline-sm text-status-cyan tabular-nums">
              {unreadCount}
            </span>
          </div>
          <div className="rounded-lg bg-shell-bg/50 border border-cta-surface/20 p-sm flex flex-col gap-xs">
            <span className="font-mono text-[11px] text-cta-surface uppercase">Important</span>
            <span className="font-headline text-headline-sm text-pill-warning-ink tabular-nums">
              {importantCount}
            </span>
          </div>
        </div>

        <span className="font-mono text-[11px] text-cta-surface">
          SYNTHETIC EXAMPLE — NOT LIVE · Simulated read/unread states only.
        </span>
      </section>

      {/* Notification Categories */}
      <section className="flex flex-col gap-xs" aria-label="Notification categories">
        <div className="flex flex-wrap gap-xs">
          {FILTER_CHIPS.map((chip) => {
            const isActive = activeFilter === chip.value
            return (
              <button
                key={chip.value}
                type="button"
                onClick={() => setActiveFilter(chip.value)}
                className={`px-sm py-xs rounded-full border font-label text-label-md transition-colors duration-150 cursor-pointer ${
                  isActive
                    ? 'bg-nav-active border-nav-active text-ink-primary'
                    : 'bg-card-bg border-card-border text-ink-secondary hover:text-ink-primary'
                }`}
              >
                {chip.label}
              </button>
            )
          })}
        </div>
      </section>

      {/* Selected Notification Detail Panel */}
      {selectedItem && (
        <section className="rounded-xl bg-card-elevated border border-card-border-strong p-md flex flex-col gap-sm">
          <header className="flex items-start justify-between gap-sm">
            <div className="flex flex-col gap-xs">
              <span className="font-mono text-mono-sm text-status-cyan uppercase">
                SELECTED UPDATE DETAIL
              </span>
              <h2 className="font-headline text-headline-sm text-ink-primary">
                {selectedItem.title}
              </h2>
            </div>
            <span
              className={`px-sm py-xs rounded-full border font-mono text-[11px] uppercase shrink-0 ${
                selectedItem.badgeTone === 'rose'
                  ? 'bg-card-bg border-status-rose/50 text-status-rose'
                  : selectedItem.badgeTone === 'cyan'
                    ? 'bg-card-bg border-card-border text-status-cyan'
                    : 'bg-pill-warning-bg border-pill-warning-border text-pill-warning-ink'
              }`}
            >
              {selectedItem.detailStatusLabel}
            </span>
          </header>

          <p className="font-body text-body-md text-ink-primary text-pretty">
            {selectedItem.fullBody}
          </p>

          <div className="rounded-lg bg-shell-bg/70 border border-card-border p-sm flex flex-col gap-xs">
            <div className="flex items-center justify-between gap-sm">
              <span className="font-mono text-[11px] text-ink-secondary uppercase">
                Related asset
              </span>
              <span className="font-mono text-[12px] text-ink-primary">
                {selectedItem.relatedAsset}
              </span>
            </div>
            <div className="flex items-center justify-between gap-sm">
              <span className="font-mono text-[11px] text-ink-secondary uppercase">Timestamp</span>
              <span className="font-mono text-[12px] text-ink-primary tabular-nums">
                {selectedItem.timestampLocal}
              </span>
            </div>
          </div>

          <div className="flex flex-col gap-xs">
            <span className="font-mono text-[11px] text-status-cyan uppercase">
              Resident guidance
            </span>
            <p className="font-body text-body-sm text-cta-surface text-pretty">
              {selectedItem.guidance}
            </p>
          </div>
        </section>
      )}

      {/* Notification Feed */}
      <section className="flex flex-col gap-sm" aria-label="Notification feed">
        <header className="flex items-center justify-between gap-sm px-xs">
          <span className="font-mono text-mono-sm text-ink-secondary uppercase">
            CHRONOLOGICAL FEED
          </span>
          <span className="font-mono text-[11px] text-ink-secondary uppercase">READ-ONLY</span>
        </header>

        {filteredItems.length === 0 ? (
          <div className="rounded-xl bg-card-bg border border-card-border p-md font-body text-body-sm text-ink-secondary text-center">
            No synthetic updates in this category for {site.siteName}.
          </div>
        ) : (
          <div className="flex flex-col gap-sm">
            {filteredItems.map((item) => {
              const isSelected = selectedItem?.id === item.id
              const cardClasses = item.isNonPotableSafetyCard
                ? `bg-gradient-to-br from-safety-start to-safety-end border ${
                    isSelected ? 'border-nav-active' : 'border-card-border-strong'
                  }`
                : `bg-card-bg border ${
                    isSelected
                      ? 'border-nav-active'
                      : item.important
                        ? 'border-pill-warning-border'
                        : 'border-card-border hover:border-card-border-strong'
                  }`

              const iconColor =
                item.iconTone === 'warning'
                  ? 'text-pill-warning-ink'
                  : item.iconTone === 'rose'
                    ? 'text-status-rose'
                    : 'text-status-cyan'

              const badgeStyle =
                item.badgeTone === 'rose'
                  ? 'bg-card-elevated/80 border-status-rose/50 text-status-rose'
                  : item.badgeTone === 'cyan'
                    ? 'bg-card-elevated border-card-border text-status-cyan'
                    : 'bg-pill-warning-bg border-pill-warning-border text-pill-warning-ink'

              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSelectedId(item.id)}
                  className={`text-left rounded-xl p-md flex flex-col gap-xs transition-colors duration-150 cursor-pointer ${cardClasses}`}
                >
                  <div className="flex items-start justify-between gap-sm w-full">
                    <div className="flex items-center gap-sm">
                      <MaterialIcon name={item.icon} className={`text-[20px] shrink-0 ${iconColor}`} />
                      <span className="font-title text-title-md text-ink-primary">
                        {item.title}
                      </span>
                    </div>
                    <span
                      className={`px-sm py-xs rounded-full border font-mono text-[11px] uppercase shrink-0 ${badgeStyle}`}
                    >
                      {item.badgeLabel}
                    </span>
                  </div>

                  <p
                    className={`font-body text-body-sm text-pretty ${
                      item.isNonPotableSafetyCard ? 'text-ink-primary' : 'text-cta-surface'
                    }`}
                  >
                    {item.shortSummary}
                  </p>

                  <div className="flex items-center justify-between gap-sm w-full pt-xs">
                    <span
                      className={`font-mono text-[11px] tabular-nums ${
                        item.isNonPotableSafetyCard ? 'text-cta-surface' : 'text-ink-secondary'
                      }`}
                    >
                      {item.timestampLocal}
                    </span>
                    <span
                      className={`font-mono text-[11px] uppercase ${
                        item.unread
                          ? 'text-status-cyan'
                          : item.isNonPotableSafetyCard
                            ? 'text-cta-surface'
                            : 'text-ink-secondary'
                      }`}
                    >
                      {item.unread ? 'Unread' : 'Read'}
                    </span>
                  </div>
                </button>
              )
            })}
          </div>
        )}
      </section>

      {/* Prototype Disclaimer */}
      <p className="font-body text-body-sm text-ink-muted text-center px-sm">
        SYNTHETIC EXAMPLE — NOT LIVE · Read-only resident updates. Notifications shown are
        simulated examples.
      </p>
    </>
  )
}
