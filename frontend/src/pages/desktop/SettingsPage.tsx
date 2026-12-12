import { useState } from 'react'
import { LiveSettingsPanel } from '../../components/LiveSettingsPanel'
import MaterialIcon from '../../components/MaterialIcon'
import PageHero from '../../components/PageHero'
import StatusBadge from '../../components/StatusBadge'
import SurfaceCard from '../../components/SurfaceCard'
import { VoiceMicModeCard } from '../../components/VoiceMicModeCard'
import { useWorkspace } from '../../hooks/useWorkspaceContext'
import { useAuth } from '../../hooks/useAuthContext'
import { useLanguage } from '../../hooks/useLanguageContext'

interface NotificationSettingItem {
  id: string
  label: string
  enabled: boolean
  lockedOn?: boolean
}

const INITIAL_NOTIFICATIONS: NotificationSettingItem[] = [
  { id: 'low-reserve', label: 'Low water reserve alerts', enabled: true },
  { id: 'stale-sensor', label: 'Stale sensor readings', enabled: true },
  { id: 'invalid-reading', label: 'Invalid readings', enabled: true },
  { id: 'leak-warning', label: 'Water leakage warnings', enabled: true },
  {
    id: 'pump-lock',
    label: 'Pump safety lock notifications',
    enabled: true,
    lockedOn: true,
  },
  { id: 'pending-approval', label: 'Pending manager approvals', enabled: true },
  { id: 'supply-updates', label: 'Supply schedule updates', enabled: false },
]

export default function SettingsPage() {
  const { t } = useLanguage()
  const { syntheticPreviewMode } = useAuth()
  const { site, role } = useWorkspace()
  const [notifications, setNotifications] =
    useState<NotificationSettingItem[]>(INITIAL_NOTIFICATIONS)

  const toggleNotification = (id: string) => {
    if (role === 'resident') return
    setNotifications((prev) =>
      prev.map((item) =>
        item.id === id && !item.lockedOn ? { ...item, enabled: !item.enabled } : item,
      ),
    )
  }

  if (!syntheticPreviewMode) {
    return <LiveSettingsPanel />
  }

  return (
    <>
      <LiveSettingsPanel />
      <PageHero
        eyebrow="FACILITY / SETTINGS"
        title={
          <>
            {t('setSiteConfig')}
            <br />
            {site.mode === 'simulation' ? t('setSimModeActive') : t('setBenchModeActive')}
          </>
        }
        subtitle={`${site.siteName} · ${site.location} · ${site.timezone} · synthetic example · environment & hardware safety locks enforced`}
        badgeLabel={`${
          site.mode === 'simulation' ? 'SIMULATION MODE' : 'BENCH FIXTURE'
        } · Restricted`}
        badgeIcon="lock"
        badgeTone="warning"
      />

      <VoiceMicModeCard theme="dark" />

      {/* Top Two-Column Row: Site Information + Site Mode & Data Environment */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-md items-stretch">
        <SurfaceCard className="lg:col-span-6 justify-between h-full">
          <header className="flex items-start justify-between gap-sm">
            <div className="flex flex-col gap-xs">
              <span className="font-mono text-mono-sm text-ink-secondary uppercase">
                SITE INFORMATION (SYNTHETIC)
              </span>
              <h2 className="font-headline text-headline-sm text-ink-primary">Facility profile</h2>
            </div>
            <span className="inline-flex items-center justify-center w-8 h-8 rounded-md bg-card-elevated border border-card-border text-ink-secondary shrink-0">
              <MaterialIcon name="apartment" className="text-[16px]" />
            </span>
          </header>

          <ul className="divide-y divide-card-border">
            <li className="py-sm first:pt-xs flex items-center justify-between gap-md">
              <span className="font-body text-sm text-cta-surface">Site name</span>
              <span className="font-title text-title-md text-ink-primary">{site.siteName}</span>
            </li>
            <li className="py-sm flex items-center justify-between gap-md">
              <span className="font-body text-sm text-cta-surface">Site type</span>
              <span className="font-body text-sm text-ink-primary">{site.siteType}</span>
            </li>
            <li className="py-sm flex items-center justify-between gap-md">
              <span className="font-body text-sm text-cta-surface">Location</span>
              <span className="font-body text-sm text-ink-primary">{site.location}</span>
            </li>
            <li className="py-sm flex items-center justify-between gap-md">
              <span className="font-body text-sm text-cta-surface">Time zone</span>
              <span className="font-mono text-sm text-ink-primary">{site.timezone}</span>
            </li>
            <li className="py-sm flex items-center justify-between gap-md">
              <span className="font-body text-sm text-cta-surface">Measurement units</span>
              <span className="font-mono text-sm text-ink-primary">Liters (L) · PKR</span>
            </li>
            <li className="py-sm last:pb-xs flex items-center justify-between gap-md">
              <span className="font-body text-sm text-cta-surface">Site status</span>
              <StatusBadge label="Synthetic · Not live" status="cyan" />
            </li>
          </ul>
        </SurfaceCard>

        <SurfaceCard variant="hero" className="lg:col-span-6 justify-between h-full">
          <header className="flex items-start justify-between gap-sm">
            <div className="flex flex-col gap-xs">
              <span className="font-mono text-mono-sm text-cta-surface uppercase">
                DATA ENVIRONMENT
              </span>
              <h2 className="font-headline text-headline-sm text-ink-primary">
                Environment &amp; isolation
              </h2>
            </div>
            <span className="px-sm py-xs rounded-full bg-shell-bg/60 border border-cta-surface/25 font-mono text-mono-sm text-status-cyan uppercase shrink-0">
              {site.mode === 'simulation' ? 'SIMULATION MODE' : `BENCH FIXTURE (${site.demoScaleLabel})`}
            </span>
          </header>

          <ul className="divide-y divide-cta-surface/20">
            <li className="py-sm first:pt-xs flex items-center justify-between gap-md">
              <span className="font-body text-sm text-cta-surface">Current mode</span>
              <span className="font-title text-title-md text-status-cyan">
                {site.mode === 'simulation' ? 'SIMULATION MODE' : 'REAL FIXTURE PREVIEW'}
              </span>
            </li>
            <li className="py-sm flex items-center justify-between gap-md">
              <span className="font-body text-sm text-cta-surface">Environment status</span>
              <span className="font-body text-sm text-ink-primary text-right">
                Isolated from real hardware
              </span>
            </li>
            <li className="py-sm flex items-center justify-between gap-md">
              <span className="font-body text-sm text-cta-surface">Last updated</span>
              <span className="font-mono text-sm text-ink-primary">
                2026-11-30 09:50 Asia/Karachi
              </span>
            </li>
          </ul>

          <p className="font-body text-sm text-cta-surface text-pretty">
            Real telemetry reads live physical sensors; Simulation mode uses synthetic scenarios
            only and never mixes with real readings. Site mode (`sites.mode`) is immutable in the
            database.
          </p>
        </SurfaceCard>
      </section>

      {role === 'resident' ? (
        <SurfaceCard variant="elevated">
          <div className="flex items-center justify-between gap-sm">
            <span className="font-mono text-mono-sm text-ink-secondary uppercase">
              OPERATIONS MANAGER CONFIGURATION &amp; DIAGNOSTICS RESTRICTED
            </span>
            <StatusBadge label="Household User · Read-Only" status="cyan" />
          </div>
          <p className="font-body text-body-md text-cta-surface">
            Membership management (`GET /memberships`), device diagnostics (`GET /devices`),
            monitoring threshold updates (`PATCH /settings`), and audit logs are restricted to
            operations managers.
          </p>
        </SurfaceCard>
      ) : (
        <>
          {/* Main Two-Column Settings Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-md items-start">
            {/* Left Column: User & Access, Monitoring Preferences, Device & Sensor Overview */}
            <div className="lg:col-span-7 flex flex-col gap-md">
              <SurfaceCard>
                <header className="flex items-start justify-between gap-md">
                  <div className="flex flex-col gap-xs">
                    <span className="font-mono text-mono-sm text-ink-secondary uppercase">
                      USER &amp; ACCESS MANAGEMENT
                    </span>
                    <h2 className="font-headline text-headline-sm text-ink-primary">
                      Role boundaries (Example identities)
                    </h2>
                  </div>
                  <span className="inline-flex items-center justify-center w-8 h-8 rounded-md bg-card-elevated border border-card-border text-ink-secondary shrink-0">
                    <MaterialIcon name="group" className="text-[16px]" />
                  </span>
                </header>

                <ul className="divide-y divide-card-border">
                  <li className="py-sm first:pt-xs flex flex-wrap items-start justify-between gap-sm">
                    <div className="flex flex-col gap-xs">
                      <span className="font-title text-title-md text-ink-primary">
                        Operations Manager (Example #01)
                      </span>
                      <span className="font-body text-sm text-cta-surface">
                        Role: Operations Manager · Access: Authorized management &amp; approval
                        functions
                      </span>
                    </div>
                    <StatusBadge label="Active" status="cyan" />
                  </li>
                  <li className="py-sm flex flex-wrap items-start justify-between gap-sm">
                    <div className="flex flex-col gap-xs">
                      <span className="font-title text-title-md text-ink-primary">
                        Household Users Group (Example #02)
                      </span>
                      <span className="font-body text-sm text-cta-surface">
                        Role: Household Users · Access: Read-only overview, forecast, schedule,
                        high-level reports &amp; public incidents
                      </span>
                    </div>
                    <StatusBadge label="Read-only" status="info" />
                  </li>
                  <li className="py-sm last:pb-xs flex flex-wrap items-start justify-between gap-sm">
                    <div className="flex flex-col gap-xs">
                      <span className="font-title text-title-md text-ink-primary">
                        Technical Diagnostics (Example #03)
                      </span>
                      <span className="font-body text-sm text-cta-surface">
                        Role: Authorized technical staff · Access: Explicitly authorized technical
                        diagnostics only
                      </span>
                    </div>
                    <StatusBadge label="Restricted" status="warning" />
                  </li>
                </ul>
              </SurfaceCard>

              <SurfaceCard>
                <header className="flex items-start justify-between gap-md">
                  <div className="flex flex-col gap-xs">
                    <span className="font-mono text-mono-sm text-ink-secondary uppercase">
                      MONITORING PREFERENCES
                    </span>
                    <h2 className="font-headline text-headline-sm text-ink-primary">
                      Thresholds &amp; display
                    </h2>
                  </div>
                  <span className="inline-flex items-center justify-center w-8 h-8 rounded-md bg-card-elevated border border-card-border text-ink-secondary shrink-0">
                    <MaterialIcon name="tune" className="text-[16px]" />
                  </span>
                </header>

                <ul className="divide-y divide-card-border">
                  <li className="py-sm first:pt-xs flex items-center justify-between gap-md">
                    <span className="font-body text-sm text-cta-surface">
                      Water reserve preference
                    </span>
                    <span className="font-mono text-sm text-ink-primary tabular-nums">
                      {site.preferredThresholdPercent}% (
                      {site.preferredThresholdLiters.toLocaleString('en-US')} L)
                    </span>
                  </li>
                  <li className="py-sm flex items-center justify-between gap-md">
                    <span className="font-body text-sm text-cta-surface">
                      Low-reserve alert threshold
                    </span>
                    <span className="font-mono text-sm text-ink-primary tabular-nums">
                      35% (42,000 L)
                    </span>
                  </li>
                  <li className="py-sm flex items-center justify-between gap-md">
                    <span className="font-body text-sm text-cta-surface">
                      Tank monitoring cadence
                    </span>
                    <span className="font-body text-sm text-ink-primary">
                      15 min simulated poll
                    </span>
                  </li>
                  <li className="py-sm flex items-center justify-between gap-md">
                    <span className="font-body text-sm text-cta-surface">
                      Sensor freshness warning
                    </span>
                    <span className="font-mono text-sm text-ink-primary">
                      After 2h without update
                    </span>
                  </li>
                  <li className="py-sm last:pb-xs flex items-center justify-between gap-md">
                    <span className="font-body text-sm text-cta-surface">
                      Forecast display preference
                    </span>
                    <span className="font-body text-sm text-ink-primary">
                      7-day curve · Show confidence
                    </span>
                  </li>
                </ul>

                <p className="font-body text-sm text-ink-secondary text-pretty">
                  Dashboard preferences affect alerts and display only. They never alter physical
                  pump behavior or hardware safety settings.
                </p>
              </SurfaceCard>

              <SurfaceCard>
                <header className="flex items-start justify-between gap-md">
                  <div className="flex flex-col gap-xs">
                    <span className="font-mono text-mono-sm text-ink-secondary uppercase">
                      DEVICE &amp; SENSOR OVERVIEW
                    </span>
                    <h2 className="font-headline text-headline-sm text-ink-primary">
                      Connected assets &amp; pump safety
                    </h2>
                  </div>
                  <span className="inline-flex items-center justify-center w-8 h-8 rounded-md bg-card-elevated border border-card-border text-ink-secondary shrink-0">
                    <MaterialIcon name="sensors" className="text-[16px]" />
                  </span>
                </header>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-card-border">
                        <th className="py-sm pr-md font-mono text-[13px] text-ink-secondary uppercase">
                          DEVICE / ASSET
                        </th>
                        <th className="py-sm pr-md font-mono text-[13px] text-ink-secondary uppercase">
                          AVAILABILITY
                        </th>
                        <th className="py-sm pr-md font-mono text-[13px] text-ink-secondary uppercase">
                          LAST REPORTED
                        </th>
                        <th className="py-sm pr-md font-mono text-[13px] text-ink-secondary uppercase">
                          HEALTH
                        </th>
                        <th className="py-sm font-mono text-[13px] text-ink-secondary uppercase">
                          SOURCE
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-card-border">
                      <tr>
                        <td className="py-sm pr-md font-body text-[15px] text-ink-primary">
                          Main tank sensor
                        </td>
                        <td className="py-sm pr-md font-label text-sm text-status-cyan">
                          Available
                        </td>
                        <td className="py-sm pr-md font-mono text-sm text-cta-surface whitespace-nowrap">
                          09:55
                        </td>
                        <td className="py-sm pr-md font-body text-sm text-status-cyan">Healthy</td>
                        <td className="py-sm font-body text-sm text-cta-surface">Simulated</td>
                      </tr>
                      <tr>
                        <td className="py-sm pr-md font-body text-[15px] text-ink-primary">
                          Roof tank sensor
                        </td>
                        <td className="py-sm pr-md font-label text-sm text-pill-warning-ink">
                          Stale
                        </td>
                        <td className="py-sm pr-md font-mono text-sm text-cta-surface whitespace-nowrap">
                          05:55
                        </td>
                        <td className="py-sm pr-md font-body text-sm text-pill-warning-ink">
                          Manual only
                        </td>
                        <td className="py-sm font-body text-sm text-cta-surface">
                          Manual dipstick
                        </td>
                      </tr>
                      <tr>
                        <td className="py-sm pr-md font-body text-[15px] text-ink-primary">
                          Utility tank sensor
                        </td>
                        <td className="py-sm pr-md font-label text-sm text-status-rose">
                          Unavailable
                        </td>
                        <td className="py-sm pr-md font-mono text-sm text-status-rose whitespace-nowrap">
                          Since 07:10
                        </td>
                        <td className="py-sm pr-md font-body text-sm text-status-rose">Offline</td>
                        <td className="py-sm font-body text-sm text-cta-surface">Telemetry</td>
                      </tr>
                      <tr>
                        <td className="py-sm pr-md font-body text-[15px] text-ink-primary">
                          Return line sensor
                        </td>
                        <td className="py-sm pr-md font-label text-sm text-status-rose">Invalid</td>
                        <td className="py-sm pr-md font-mono text-sm text-status-rose whitespace-nowrap">
                          09:42
                        </td>
                        <td className="py-sm pr-md font-body text-sm text-status-rose">
                          Out of range
                        </td>
                        <td className="py-sm font-body text-sm text-cta-surface">Flow sensor</td>
                      </tr>
                      <tr>
                        <td className="py-sm pr-md font-body text-[15px] text-ink-primary">
                          Booster pump safety
                        </td>
                        <td className="py-sm pr-md font-label text-sm text-status-rose">Locked</td>
                        <td className="py-sm pr-md font-mono text-sm text-cta-surface whitespace-nowrap">
                          08:30
                        </td>
                        <td className="py-sm pr-md font-body text-sm text-status-rose">
                          STOP only
                        </td>
                        <td className="py-sm font-body text-sm text-cta-surface">Hardware lock</td>
                      </tr>
                    </tbody>
                  </table>
                </div>

                <p className="font-body text-sm text-ink-secondary text-pretty">
                  Pump safety interlocks are enforced in hardware and cannot be edited or bypassed
                  through settings. No device credentials or tokens are shown.
                </p>
              </SurfaceCard>
            </div>

            {/* Right Column: Notification Settings + Security & App Info */}
            <div className="lg:col-span-5 flex flex-col gap-md">
              <SurfaceCard>
                <header className="flex items-start justify-between gap-sm">
                  <div className="flex flex-col gap-xs">
                    <span className="font-mono text-mono-sm text-ink-secondary uppercase">
                      NOTIFICATION SETTINGS
                    </span>
                    <h2 className="font-headline text-headline-sm text-ink-primary">
                      Alert routing (Simulated)
                    </h2>
                  </div>
                  <span className="inline-flex items-center justify-center w-8 h-8 rounded-md bg-card-elevated border border-card-border text-ink-secondary shrink-0">
                    <MaterialIcon name="notifications" className="text-[16px]" />
                  </span>
                </header>

                <ul className="divide-y divide-card-border">
                  {notifications.map((item) => (
                    <li
                      key={item.id}
                      className="py-sm first:pt-xs last:pb-xs flex items-center justify-between gap-md"
                    >
                      <span className="font-body text-sm text-cta-surface">{item.label}</span>
                      {item.lockedOn ? (
                        <StatusBadge label="Restricted · On" status="warning" />
                      ) : (
                        <button
                          type="button"
                          onClick={() => toggleNotification(item.id)}
                          className={`px-sm py-xs rounded-full border font-label text-label-md shrink-0 cursor-pointer transition-colors ${
                            item.enabled
                              ? 'bg-card-elevated border-card-border text-status-cyan'
                              : 'bg-shell-bg border-card-border text-ink-secondary'
                          }`}
                        >
                          {item.enabled ? 'Enabled' : 'Disabled'}
                        </button>
                      )}
                    </li>
                  ))}
                </ul>

                <p className="font-body text-sm text-ink-secondary text-pretty">
                  Synthetic preference states only. No live SMS, email, or push notifications are
                  dispatched.
                </p>
              </SurfaceCard>

              <SurfaceCard variant="safety">
                <header className="flex items-start justify-between gap-sm">
                  <div className="flex flex-col gap-xs">
                    <span className="font-mono text-mono-sm text-cta-surface uppercase">
                      SECURITY &amp; APPLICATION
                    </span>
                    <h2 className="font-headline text-headline-sm text-ink-primary">
                      Platform &amp; session info
                    </h2>
                  </div>
                  <span className="inline-flex items-center justify-center w-8 h-8 rounded-md bg-card-elevated/60 border border-card-border-strong text-status-cyan shrink-0">
                    <MaterialIcon name="verified_user" className="text-[16px]" />
                  </span>
                </header>

                <ul className="divide-y divide-card-border">
                  <li className="py-sm first:pt-xs flex items-center justify-between gap-md">
                    <span className="font-body text-sm text-cta-surface">
                      Authentication provider
                    </span>
                    <span className="font-mono text-sm text-ink-primary">
                      Supabase (Placeholder)
                    </span>
                  </li>
                  <li className="py-sm flex items-center justify-between gap-md">
                    <span className="font-body text-sm text-cta-surface">
                      Application environment
                    </span>
                    <span className="font-mono text-sm text-ink-primary">
                      Simulation / Prototype
                    </span>
                  </li>
                  <li className="py-sm flex items-center justify-between gap-md">
                    <span className="font-body text-sm text-cta-surface">
                      API connection status
                    </span>
                    <span className="font-mono text-sm text-status-rose">
                      Disconnected (Not live)
                    </span>
                  </li>
                  <li className="py-sm flex items-center justify-between gap-md">
                    <span className="font-body text-sm text-cta-surface">Last successful sync</span>
                    <span className="font-mono text-sm text-ink-secondary">Unavailable</span>
                  </li>
                  <li className="py-sm flex items-center justify-between gap-md">
                    <span className="font-body text-sm text-cta-surface">Session</span>
                    <span className="font-mono text-sm text-ink-primary">Synthetic Manager</span>
                  </li>
                  <li className="py-sm last:pb-xs flex items-center justify-between gap-md">
                    <span className="font-body text-sm text-cta-surface">Version</span>
                    <span className="font-mono text-sm text-ink-primary">v0.1.0-prototype</span>
                  </li>
                </ul>

                <p className="font-body text-sm text-cta-surface text-pretty">
                  Safe placeholder metadata only. No secret keys, passwords, JWTs, or backend
                  credentials are exposed.
                </p>
              </SurfaceCard>
            </div>
          </div>

          {/* Settings Activity History */}
          <SurfaceCard>
            <header className="flex flex-wrap items-start justify-between gap-md">
              <div className="flex flex-col gap-xs">
                <div className="flex flex-wrap items-center gap-sm">
                  <span className="font-mono text-mono-sm text-ink-secondary uppercase">
                    SETTINGS ACTIVITY HISTORY
                  </span>
                  <span className="px-sm py-xs rounded-full bg-card-elevated border border-card-border font-mono text-mono-sm text-ink-primary uppercase">
                    {site.headerNoticeBadge}
                  </span>
                </div>
                <h2 className="font-headline text-headline-sm text-ink-primary">
                  Configuration audit log
                </h2>
              </div>
              <span className="inline-flex items-center justify-center w-8 h-8 rounded-md bg-card-elevated border border-card-border text-ink-secondary shrink-0">
                <MaterialIcon name="history" className="text-[16px]" />
              </span>
            </header>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-card-border">
                    <th className="py-sm pr-md font-mono text-[13px] text-ink-secondary uppercase">
                      ACTIVITY
                    </th>
                    <th className="py-sm pr-md font-mono text-[13px] text-ink-secondary uppercase">
                      USER ROLE
                    </th>
                    <th className="py-sm pr-md font-mono text-[13px] text-ink-secondary uppercase">
                      TIMESTAMP (ASIA/KARACHI)
                    </th>
                    <th className="py-sm font-mono text-[13px] text-ink-secondary uppercase">
                      STATUS
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-card-border">
                  <tr>
                    <td className="py-sm pr-md font-body text-[15px] text-cta-surface">
                      Site preference reviewed
                    </td>
                    <td className="py-sm pr-md font-body text-[15px] text-ink-primary">
                      Building Manager
                    </td>
                    <td className="py-sm pr-md font-mono text-sm text-cta-surface tabular-nums whitespace-nowrap">
                      2026-11-30 09:40
                    </td>
                    <td className="py-sm">
                      <StatusBadge label="Reviewed (Synthetic)" status="cyan" />
                    </td>
                  </tr>
                  <tr>
                    <td className="py-sm pr-md font-body text-[15px] text-cta-surface">
                      Notification preference updated
                    </td>
                    <td className="py-sm pr-md font-body text-[15px] text-ink-primary">
                      Building Manager
                    </td>
                    <td className="py-sm pr-md font-mono text-sm text-cta-surface tabular-nums whitespace-nowrap">
                      2026-11-29 16:15
                    </td>
                    <td className="py-sm">
                      <StatusBadge label="Simulated" status="cyan" />
                    </td>
                  </tr>
                  <tr>
                    <td className="py-sm pr-md font-body text-[15px] text-cta-surface">
                      User access reviewed
                    </td>
                    <td className="py-sm pr-md font-body text-[15px] text-ink-primary">
                      Building Manager
                    </td>
                    <td className="py-sm pr-md font-mono text-sm text-cta-surface tabular-nums whitespace-nowrap">
                      2026-11-28 11:20
                    </td>
                    <td className="py-sm">
                      <StatusBadge label="Reviewed (Synthetic)" status="cyan" />
                    </td>
                  </tr>
                  <tr>
                    <td className="py-sm pr-md font-body text-[15px] text-cta-surface">
                      Monitoring configuration reviewed
                    </td>
                    <td className="py-sm pr-md font-body text-[15px] text-ink-primary">
                      Authorized Tech Staff
                    </td>
                    <td className="py-sm pr-md font-mono text-sm text-cta-surface tabular-nums whitespace-nowrap">
                      2026-11-27 14:05
                    </td>
                    <td className="py-sm">
                      <StatusBadge label="Reviewed (Synthetic)" status="cyan" />
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </SurfaceCard>
        </>
      )}
    </>
  )
}
