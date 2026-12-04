import AppButton from './AppButton'
import MaterialIcon from './MaterialIcon'

type ReadingGuideModalProps = {
  open: boolean
  onClose: () => void
}

const GUIDE_ITEMS = [
  {
    badge: 'Sensor · Measured',
    tone: 'text-status-cyan border-card-border bg-card-elevated',
    detail:
      'Calibrated tank telemetry within freshness threshold. Only physical ESP32 devices can produce sensor readings on real sites.',
  },
  {
    badge: 'Manual · Dipstick',
    tone: 'text-ink-primary border-card-border bg-card-elevated',
    detail:
      'Recorded manually by an authorized building manager. Flagged as Stale once older than the configured freshness window.',
  },
  {
    badge: 'Simulated · Synthetic',
    tone: 'text-ink-secondary border-card-border bg-card-bg',
    detail:
      'Synthetic scenario data strictly isolated from physical sites, ESP32 devices, and real equipment commands.',
  },
  {
    badge: 'Unavailable (Never 0 L)',
    tone: 'text-ink-secondary border-card-border bg-shell-bg',
    detail:
      'Missing or disconnected sensors always display as Unavailable (`null`) and are excluded from usable water—never shown as 0 L.',
  },
  {
    badge: 'Invalid · Excluded',
    tone: 'text-status-rose border-status-rose/50 bg-card-elevated',
    detail:
      'Out-of-range or failed telemetry validation. Excluded from planning calculations until physically inspected.',
  },
  {
    badge: 'Locked · Hardware Safety',
    tone: 'text-status-rose border-status-rose/50 bg-card-elevated',
    detail:
      'Local ESP32 pump safety interlock is active. Cannot be bypassed from the dashboard or cleared by resolving an incident.',
  },
  {
    badge: 'Fictional Supplier · Intent Only',
    tone: 'text-pill-warning-ink border-pill-warning-border bg-pill-warning-bg',
    detail:
      'Tanker vendors and PKR estimates are fictional examples. Manager approval records planning intent only—no external order or payment occurs.',
  },
]

export default function ReadingGuideModal({ open, onClose }: ReadingGuideModalProps) {
  if (!open) return null

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-canvas-bg/80 backdrop-blur-xs p-md"
      role="dialog"
      aria-modal="true"
      aria-labelledby="reading-guide-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl rounded-xl bg-shell-bg border border-card-border-strong p-lg flex flex-col gap-md max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex items-start justify-between gap-md border-b border-card-border pb-md">
          <div className="flex flex-col gap-xs">
            <span className="font-mono text-mono-sm text-ink-muted uppercase">
              AQUALOOP CONTROL · PROVENANCE GUIDE
            </span>
            <h2 id="reading-guide-title" className="font-headline text-headline-md text-ink-primary">
              Reading &amp; Safety Provenance Guide
            </h2>
            <p className="font-body text-body-md text-ink-secondary">
              Every metric separates measured facts, manual logs, estimates, unavailable readings, and hardware interlocks.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close reading guide"
            className="inline-flex items-center justify-center w-8 h-8 rounded-md bg-card-bg border border-card-border text-ink-secondary hover:text-ink-primary cursor-pointer"
          >
            <MaterialIcon name="close" className="text-[18px]" />
          </button>
        </header>

        <ul className="divide-y divide-card-border">
          {GUIDE_ITEMS.map((item) => (
            <li key={item.badge} className="py-sm flex flex-col sm:flex-row sm:items-start justify-between gap-sm">
              <span
                className={`inline-flex self-start px-sm py-xs rounded-full border font-mono text-mono-sm uppercase shrink-0 ${item.tone}`}
              >
                {item.badge}
              </span>
              <p className="font-body text-body-md text-cta-surface sm:max-w-md sm:text-right">
                {item.detail}
              </p>
            </li>
          ))}
        </ul>

        <footer className="flex items-center justify-between gap-md border-t border-card-border pt-md">
          <span className="font-mono text-mono-sm text-ink-muted uppercase">
            TIMEZONE: ASIA/KARACHI (PKT) · UNITS: LITERS (L) &amp; PKR
          </span>
          <AppButton variant="indigo" onClick={onClose}>
            Close guide
          </AppButton>
        </footer>
      </div>
    </div>
  )
}
