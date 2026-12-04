import MaterialIcon from '../components/MaterialIcon'
import { useAuth } from '../hooks/useAuthContext'
import { useWorkspace } from '../hooks/useWorkspaceContext'

export default function MobileHeader() {
  const { session, activeSite, syntheticPreviewMode } = useAuth()
  const { site, setReadingGuideOpen } = useWorkspace()

  const isLive = !syntheticPreviewMode && Boolean(session)
  const displayName = isLive ? (activeSite?.name ?? 'Loading site…') : site.siteName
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
            <span className="font-mono text-mono-sm text-ink-secondary uppercase truncate">
              {displayName} · {displayRole.toUpperCase()}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-xs shrink-0">
          <button
            type="button"
            onClick={() => setReadingGuideOpen(true)}
            aria-label="Open reading provenance guide"
            className="inline-flex items-center justify-center w-7 h-7 rounded-full bg-card-bg border border-card-border text-ink-secondary hover:text-ink-primary cursor-pointer"
          >
            <MaterialIcon name="info" className="text-[15px]" />
          </button>
          <span className="px-sm py-xs rounded-full bg-card-bg border border-card-border font-mono text-mono-sm text-status-cyan uppercase shrink-0">
            {displayRole === 'resident' ? 'READ-ONLY' : 'MANAGER'}
          </span>
        </div>
      </div>

      <div className="flex items-center justify-between gap-xs">
        <span className="font-mono text-[11px] text-ink-secondary uppercase">
          {isLive ? 'LIVE CLOUD RUN API' : site.headerNoticeBadge}
        </span>
        <span className="font-mono text-[11px] text-status-cyan uppercase">
          {isLive
            ? displayMode === 'real'
              ? 'PHYSICAL PROTOTYPE'
              : 'DIGITAL TWIN SIMULATION'
            : site.mode === 'simulation'
              ? 'SIMULATION MODE'
              : `BENCH FIXTURE (${site.demoScaleLabel})`}
        </span>
      </div>
    </header>
  )
}
