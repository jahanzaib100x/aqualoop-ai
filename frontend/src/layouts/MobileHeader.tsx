import MaterialIcon from '../components/MaterialIcon'
import { useAuth } from '../hooks/useAuthContext'
import { useWorkspace } from '../hooks/useWorkspaceContext'
import { getSiteDisplayLabel } from '../utils/siteSelection'

export default function MobileHeader() {
  const { session, activeSite, syntheticPreviewMode } = useAuth()
  const { site } = useWorkspace()

  const isLive = !syntheticPreviewMode && Boolean(session)
  const displayName = isLive ? getSiteDisplayLabel(activeSite) : site.siteName
  const displayMode = isLive ? (activeSite?.mode ?? 'simulation') : site.mode
  const displayRole = isLive ? (activeSite?.role ?? 'resident') : 'resident'

  return (
    <header className="sticky top-0 z-20 bg-shell-bg/95 backdrop-blur-xs border-b border-card-border px-md py-sm flex flex-col gap-xs">
      <div className="flex items-center justify-between gap-sm">
        <div className="flex items-center gap-sm min-w-0">
          <div className="w-8 h-8 rounded-md bg-gradient-to-br from-nav-active to-hero-end flex items-center justify-center shrink-0">
            <MaterialIcon name="waves" className="text-[18px] text-ink-primary" />
          </div>
          <div className="flex flex-col min-w-0">
            <span className="font-headline text-title-md text-ink-primary truncate">
              AquaLoop Home
            </span>
            <span className="font-sans text-xs font-medium tracking-normal text-ink-secondary truncate">
              {displayName} · {displayRole === 'manager' ? 'Manager' : 'Resident'}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-xs shrink-0">
          <span className="px-2.5 py-0.5 rounded-full bg-card-bg/90 border border-card-border/80 font-sans text-xs font-medium tracking-normal text-ink-primary shrink-0">
            {displayRole === 'resident' ? 'Read-Only' : 'Manager'}
          </span>
        </div>
      </div>

      <div className="flex items-center justify-between gap-xs">
        <span className="font-sans text-xs font-medium tracking-normal text-ink-muted">
          {isLive ? 'Live Cloud Run API' : site.headerNoticeBadge}
        </span>
        <span className="inline-flex items-center gap-1.5 font-sans text-xs font-medium tracking-normal text-ink-secondary">
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              displayMode === 'real' ? 'bg-emerald-400' : 'bg-status-cyan'
            }`}
            aria-hidden="true"
          />
          {isLive
            ? displayMode === 'real'
              ? 'Physical Prototype'
              : 'Digital Twin Simulation'
            : site.mode === 'simulation'
              ? 'Simulation Mode'
              : `Bench Fixture (${site.demoScaleLabel})`}
        </span>
      </div>
    </header>
  )
}
