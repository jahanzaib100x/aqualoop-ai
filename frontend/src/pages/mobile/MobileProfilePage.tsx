import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { LiveSettingsPanel } from '../../components/LiveSettingsPanel'
import MaterialIcon from '../../components/MaterialIcon'
import { VoiceMicModeCard } from '../../components/VoiceMicModeCard'
import { useAuth } from '../../hooks/useAuthContext'
import { useWorkspace } from '../../hooks/useWorkspaceContext'

const RESIDENTS_CAN = [
  'View water availability & tank status',
  'View forecasts & upcoming supply schedules',
  'Read public incident updates',
  'View non-potable recovery information',
]

const RESIDENTS_CANNOT = [
  'Approve purchases or manage suppliers',
  'Control pumps or modify tank configurations',
  'Manage building users or execute AI operations',
  'Access restricted technical settings',
]

export default function MobileProfilePage() {
  const { syntheticPreviewMode } = useAuth()
  const navigate = useNavigate()
  const { site, setReadingGuideOpen } = useWorkspace()
  const [waterNotificationsPreview, setWaterNotificationsPreview] = useState(true)
  const [announcementsPreview, setAnnouncementsPreview] = useState(true)
  const [infoNotice, setInfoNotice] = useState<string | null>(null)

  if (!syntheticPreviewMode) {
    return (
      <div className="flex flex-col gap-md">
        <VoiceMicModeCard theme="dark" />
        <LiveSettingsPanel hideVoiceMicCard />
      </div>
    )
  }

  return (
    <>
      {/* Page Context */}
      <div className="flex items-center justify-between gap-sm px-xs">
        <h1 className="font-headline text-headline-sm text-ink-primary">Household User Profile</h1>
        <span className="font-mono text-[12px] text-ink-secondary uppercase">EXAMPLE ACCOUNT</span>
      </div>

      {/* Resident Account Card */}
      <section className="rounded-xl bg-gradient-to-br from-hero-start via-hero-mid to-hero-end border border-card-border-strong p-lg flex flex-col gap-md">
        <div className="flex items-center gap-md">
          <div className="w-14 h-14 rounded-full bg-shell-bg/60 border border-cta-surface/30 flex items-center justify-center shrink-0">
            <span className="font-headline text-headline-sm text-ink-primary">ER</span>
          </div>
          <div className="flex flex-col gap-xs min-w-0">
            <span className="font-headline text-headline-sm text-ink-primary">
              Example Household User
            </span>
            <span className="font-body text-sm text-cta-surface">
              {site.siteName} · Household User
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-xs">
          <span className="px-sm py-xs rounded-full bg-shell-bg/50 border border-cta-surface/25 font-mono text-[11px] text-status-cyan uppercase">
            READ ONLY
          </span>
          <span className="px-sm py-xs rounded-full bg-shell-bg/50 border border-cta-surface/25 font-mono text-[11px] text-ink-primary uppercase">
            Status: Active (Example)
          </span>
        </div>

        <span className="font-mono text-[11px] text-cta-surface">
          SYNTHETIC EXAMPLE — Fictional profile for household user preview only.
        </span>
      </section>

      {/* Voice Assistant Input Mode */}
      <VoiceMicModeCard theme="dark" />

      {/* Building Information */}
      <section className="rounded-xl bg-card-bg border border-card-border p-md flex flex-col gap-sm">
        <header className="flex items-center justify-between gap-sm">
          <div className="flex flex-col gap-xs">
            <span className="font-mono text-mono-sm text-ink-secondary uppercase">
              BUILDING INFORMATION
            </span>
            <h2 className="font-headline text-headline-sm text-ink-primary">Site details</h2>
          </div>
          <span className="font-mono text-[11px] text-ink-secondary uppercase">SYNTHETIC</span>
        </header>

        <dl className="divide-y divide-card-border">
          <div className="py-sm first:pt-xs flex items-center justify-between gap-sm">
            <dt className="font-body text-sm text-cta-surface">Building name</dt>
            <dd className="font-mono text-sm text-ink-primary">{site.siteName}</dd>
          </div>
          <div className="py-sm flex items-center justify-between gap-sm">
            <dt className="font-body text-sm text-cta-surface">Location</dt>
            <dd className="font-mono text-sm text-ink-primary">{site.location}</dd>
          </div>
          <div className="py-sm flex items-center justify-between gap-sm">
            <dt className="font-body text-sm text-cta-surface">Site time zone</dt>
            <dd className="font-mono text-sm text-ink-primary">{site.timezone}</dd>
          </div>
          <div className="py-sm flex items-center justify-between gap-sm">
            <dt className="font-body text-sm text-cta-surface">Water measurement unit</dt>
            <dd className="font-mono text-sm text-ink-primary">Liters</dd>
          </div>
          <div className="py-sm last:pb-xs flex items-center justify-between gap-sm">
            <dt className="font-body text-sm text-cta-surface">Site access</dt>
            <dd className="font-mono text-sm text-status-cyan">Resident overview</dd>
          </div>
        </dl>
      </section>

      {/* Account Preferences */}
      <section className="rounded-xl bg-card-bg border border-card-border p-md flex flex-col gap-sm">
        <header className="flex items-center justify-between gap-sm">
          <div className="flex flex-col gap-xs">
            <span className="font-mono text-mono-sm text-ink-secondary uppercase">PREFERENCES</span>
            <h2 className="font-headline text-headline-sm text-ink-primary">Account preferences</h2>
          </div>
          <span className="font-mono text-[11px] text-ink-secondary uppercase">EXAMPLE UI</span>
        </header>

        <div className="divide-y divide-card-border">
          <button
            type="button"
            onClick={() => navigate('/home/updates')}
            className="w-full py-sm first:pt-xs flex items-center justify-between gap-sm text-left cursor-pointer"
          >
            <div className="flex flex-col gap-xs">
              <span className="font-title text-title-md text-ink-primary">
                Notification preferences
              </span>
              <span className="font-body text-body-sm text-cta-surface">
                All resident water notices
              </span>
            </div>
            <MaterialIcon name="chevron_right" className="text-[18px] text-ink-secondary" />
          </button>

          <div className="py-sm flex items-center justify-between gap-sm">
            <div className="flex flex-col gap-xs">
              <span className="font-title text-title-md text-ink-primary">Language preference</span>
              <span className="font-body text-body-sm text-cta-surface">English</span>
            </div>
            <MaterialIcon name="chevron_right" className="text-[18px] text-ink-secondary" />
          </div>

          <div className="py-sm flex items-center justify-between gap-sm">
            <div className="flex flex-col gap-xs">
              <span className="font-title text-title-md text-ink-primary">
                Application appearance
              </span>
              <span className="font-body text-body-sm text-cta-surface">Deep Navy (Default)</span>
            </div>
            <MaterialIcon name="chevron_right" className="text-[18px] text-ink-secondary" />
          </div>

          <div className="py-sm flex items-center justify-between gap-sm">
            <div className="flex flex-col gap-xs">
              <span className="font-title text-title-md text-ink-primary">
                Water update notifications
              </span>
              <span className="font-body text-body-sm text-cta-surface">
                Reserve &amp; supply alerts
              </span>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={waterNotificationsPreview}
              aria-label="Water update notifications visual preview"
              onClick={() => setWaterNotificationsPreview((v) => !v)}
              className={`w-11 h-6 rounded-full p-0.5 flex items-center shrink-0 transition-colors cursor-pointer ${
                waterNotificationsPreview
                  ? 'bg-nav-active justify-end'
                  : 'bg-shell-bg border border-card-border justify-start'
              }`}
            >
              <span className="w-5 h-5 rounded-full bg-ink-primary" />
            </button>
          </div>

          <div className="py-sm last:pb-xs flex items-center justify-between gap-sm">
            <div className="flex flex-col gap-xs">
              <span className="font-title text-title-md text-ink-primary">
                Building announcements
              </span>
              <span className="font-body text-body-sm text-cta-surface">
                Important service notices
              </span>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={announcementsPreview}
              aria-label="Important building announcements visual preview"
              onClick={() => setAnnouncementsPreview((v) => !v)}
              className={`w-11 h-6 rounded-full p-0.5 flex items-center shrink-0 transition-colors cursor-pointer ${
                announcementsPreview
                  ? 'bg-nav-active justify-end'
                  : 'bg-shell-bg border border-card-border justify-start'
              }`}
            >
              <span className="w-5 h-5 rounded-full bg-ink-primary" />
            </button>
          </div>
        </div>

        <p className="font-body text-body-sm text-ink-secondary text-pretty">
          Design example only — preferences shown are visual previews and are not saved to a live
          account.
        </p>
      </section>

      {/* Privacy and Access */}
      <section className="rounded-xl bg-gradient-to-br from-safety-start to-safety-end border border-card-border-strong p-md flex flex-col gap-sm">
        <header className="flex items-start justify-between gap-sm">
          <div className="flex flex-col gap-xs">
            <span className="font-mono text-mono-sm text-cta-surface uppercase">
              PRIVACY &amp; ACCESS
            </span>
            <h2 className="font-headline text-headline-sm text-ink-primary">
              Household User permissions
            </h2>
          </div>
          <span className="px-sm py-xs rounded-full bg-card-elevated/80 border border-status-cyan/40 font-mono text-[11px] text-status-cyan uppercase shrink-0">
            READ-ONLY ACCESS
          </span>
        </header>

        <div className="flex flex-col gap-xs">
          <span className="font-mono text-[11px] text-status-cyan uppercase">
            Household Users can
          </span>
          <ul className="flex flex-col gap-xs font-body text-body-sm text-ink-primary">
            {RESIDENTS_CAN.map((line) => (
              <li key={line} className="flex items-center gap-xs">
                <MaterialIcon
                  name="check_circle"
                  className="text-[16px] text-status-cyan shrink-0"
                />
                <span>{line}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="flex flex-col gap-xs pt-xs border-t border-card-border">
          <span className="font-mono text-[11px] text-status-rose uppercase">
            Household Users cannot
          </span>
          <ul className="flex flex-col gap-xs font-body text-body-sm text-cta-surface">
            {RESIDENTS_CANNOT.map((line) => (
              <li key={line} className="flex items-center gap-xs">
                <MaterialIcon name="block" className="text-[16px] text-status-rose shrink-0" />
                <span>{line}</span>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* Help and Support */}
      <section className="rounded-xl bg-card-bg border border-card-border p-md flex flex-col gap-sm">
        <header className="flex items-center justify-between gap-sm">
          <div className="flex flex-col gap-xs">
            <span className="font-mono text-mono-sm text-ink-secondary uppercase">
              HELP &amp; SUPPORT
            </span>
            <h2 className="font-headline text-headline-sm text-ink-primary">
              Household resources
            </h2>
          </div>
          <MaterialIcon name="help" className="text-[18px] text-status-cyan" />
        </header>

        <ul className="divide-y divide-card-border">
          <li>
            <button
              type="button"
              onClick={() =>
                setInfoNotice(
                  'Help center (synthetic example): Building management handles all equipment and supplier operations.',
                )
              }
              className="w-full py-sm pt-xs flex items-center justify-between gap-sm text-left cursor-pointer"
            >
              <span className="font-title text-title-md text-ink-primary">Help center</span>
              <MaterialIcon name="chevron_right" className="text-[18px] text-ink-secondary" />
            </button>
          </li>
          <li>
            <button
              type="button"
              onClick={() =>
                setInfoNotice(
                  'FAQ (synthetic example): Missing readings are shown as Unavailable (never 0 L). Greywater is strictly non-potable.',
                )
              }
              className="w-full py-sm flex items-center justify-between gap-sm text-left cursor-pointer"
            >
              <span className="font-title text-title-md text-ink-primary">
                Frequently asked questions
              </span>
              <MaterialIcon name="chevron_right" className="text-[18px] text-ink-secondary" />
            </button>
          </li>
          <li>
            <button
              type="button"
              onClick={() => navigate('/home/water')}
              className="w-full py-sm flex items-center justify-between gap-sm text-left cursor-pointer"
            >
              <span className="font-title text-title-md text-ink-primary">
                Water availability information
              </span>
              <MaterialIcon name="chevron_right" className="text-[18px] text-ink-secondary" />
            </button>
          </li>
          <li>
            <button
              type="button"
              onClick={() => setReadingGuideOpen(true)}
              className="w-full py-sm flex items-center justify-between gap-sm text-left cursor-pointer"
            >
              <span className="font-title text-title-md text-ink-primary">
                Understanding sensor readings
              </span>
              <MaterialIcon name="chevron_right" className="text-[18px] text-ink-secondary" />
            </button>
          </li>
          <li>
            <button
              type="button"
              onClick={() =>
                setInfoNotice(
                  'Contact building management (synthetic example): No live messaging service is connected in this prototype.',
                )
              }
              className="w-full py-sm pb-xs flex items-center justify-between gap-sm text-left cursor-pointer"
            >
              <span className="font-title text-title-md text-ink-primary">
                Contact building management
              </span>
              <MaterialIcon name="chevron_right" className="text-[18px] text-ink-secondary" />
            </button>
          </li>
        </ul>

        {infoNotice && (
          <div className="rounded-lg bg-shell-bg border border-card-border p-sm font-body text-body-sm text-cta-surface">
            {infoNotice}
          </div>
        )}
      </section>

      {/* Application Information */}
      <section className="rounded-xl bg-card-bg border border-card-border p-md flex flex-col gap-sm">
        <header className="flex items-center justify-between gap-sm">
          <div className="flex flex-col gap-xs">
            <span className="font-mono text-mono-sm text-ink-secondary uppercase">
              APPLICATION INFO
            </span>
            <h2 className="font-headline text-headline-sm text-ink-primary">AquaLoop Home</h2>
          </div>
          <span className="font-mono text-[11px] text-ink-secondary uppercase">PLACEHOLDER</span>
        </header>

        <dl className="divide-y divide-card-border">
          <div className="py-sm first:pt-xs flex items-center justify-between gap-sm">
            <dt className="font-body text-sm text-cta-surface">App name</dt>
            <dd className="font-mono text-sm text-ink-primary">AquaLoop Home</dd>
          </div>
          <div className="py-sm flex items-center justify-between gap-sm">
            <dt className="font-body text-sm text-cta-surface">Product</dt>
            <dd className="font-mono text-sm text-ink-primary">AquaLoop AI Water Ops</dd>
          </div>
          <div className="py-sm flex items-center justify-between gap-sm">
            <dt className="font-body text-sm text-cta-surface">Version</dt>
            <dd className="font-mono text-sm text-ink-primary">1.0.0 (placeholder)</dd>
          </div>
          <div className="py-sm flex items-center justify-between gap-sm">
            <dt className="font-body text-sm text-cta-surface">Environment</dt>
            <dd className="font-mono text-sm text-status-cyan">
              {site.mode === 'simulation'
                ? 'Synthetic example'
                : `Bench fixture (${site.demoScaleLabel})`}
            </dd>
          </div>
          <div className="py-sm flex items-center justify-between gap-sm">
            <dt className="font-title text-title-md text-ink-primary">Privacy information</dt>
            <dd aria-hidden="true">
              <MaterialIcon name="chevron_right" className="text-[18px] text-ink-secondary" />
            </dd>
          </div>
          <div className="py-sm last:pb-xs flex items-center justify-between gap-sm">
            <dt className="font-title text-title-md text-ink-primary">
              Terms &amp; app information
            </dt>
            <dd aria-hidden="true">
              <MaterialIcon name="chevron_right" className="text-[18px] text-ink-secondary" />
            </dd>
          </div>
        </dl>
      </section>

      {/* Account Actions */}
      <section className="rounded-xl bg-card-bg border border-card-border p-md flex flex-col gap-sm">
        <header className="flex items-center justify-between gap-sm">
          <span className="font-mono text-mono-sm text-ink-secondary uppercase">
            ACCOUNT ACTIONS
          </span>
          <span className="font-mono text-[11px] text-ink-secondary uppercase">EXAMPLE ONLY</span>
        </header>

        <div className="flex flex-col gap-sm">
          <button
            type="button"
            onClick={() =>
              setInfoNotice(
                'Read-only example profile: No live resident account or personal data is stored.',
              )
            }
            className="w-full px-md py-sm rounded-lg bg-card-elevated border border-card-border hover:border-card-border-strong flex items-center justify-between gap-sm text-left cursor-pointer transition-colors"
          >
            <span className="font-title text-title-md text-ink-primary">Edit profile</span>
            <MaterialIcon name="edit" className="text-[18px] text-ink-secondary" />
          </button>

          <button
            type="button"
            onClick={() => navigate('/home/updates')}
            className="w-full px-md py-sm rounded-lg bg-card-elevated border border-card-border hover:border-card-border-strong flex items-center justify-between gap-sm text-left cursor-pointer transition-colors"
          >
            <span className="font-title text-title-md text-ink-primary">
              Notification preferences
            </span>
            <MaterialIcon name="tune" className="text-[18px] text-ink-secondary" />
          </button>

          <div className="rounded-lg bg-shell-bg/70 border border-status-rose/40 p-sm flex flex-col gap-xs">
            <div className="flex items-center justify-between gap-sm">
              <span className="font-title text-title-md text-status-rose">Sign out</span>
              <span className="font-mono text-[11px] text-status-rose uppercase">
                Confirmation required
              </span>
            </div>
            <p className="font-body text-body-sm text-cta-surface text-pretty">
              Sign-out requires confirmation in a live app. No session action is performed in this
              synthetic preview.
            </p>
          </div>
        </div>
      </section>

      {/* Prototype Disclaimer */}
      <p className="font-body text-body-sm text-ink-muted text-center px-sm">
        SYNTHETIC EXAMPLE — NOT LIVE · Read-only resident profile. No live account or credentials
        are connected.
      </p>
    </>
  )
}
