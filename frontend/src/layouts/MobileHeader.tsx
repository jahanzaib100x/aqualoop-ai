import { useNavigate } from 'react-router-dom'
import { useAuth } from '../hooks/useAuthContext'
import { useWorkspace } from '../hooks/useWorkspaceContext'
import { getSiteDisplayLabel } from '../utils/siteSelection'

export default function MobileHeader() {
  const navigate = useNavigate()
  const { session, activeSite, syntheticPreviewMode } = useAuth()
  const { site } = useWorkspace()

  const isLive = !syntheticPreviewMode && Boolean(session)
  const displayName = isLive ? getSiteDisplayLabel(activeSite) : site.siteName
  const displayRole = isLive ? (activeSite?.role ?? 'resident') : 'resident'

  return (
    <header className="sticky top-0 z-20 bg-shell-bg/95 backdrop-blur-xs border-b border-card-border px-md py-sm flex flex-col gap-xs">
      <div className="flex items-center justify-between gap-sm">
        <div className="flex items-center gap-sm min-w-0">
          <div className="relative flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-slate-900/80 p-1.5 ring-1 ring-sky-400/25 shadow-inner">
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle,rgba(186,230,253,0.35)_0%,rgba(15,23,42,0)_72%)]"
            />
            <img
              src="/aqualoop-mark-transparent.png"
              alt="AquaLoop AI"
              className="relative z-10 h-full w-full object-contain"
            />
          </div>
          <div className="flex flex-col min-w-0">
            <span className="font-headline text-title-md text-ink-primary truncate">
              AquaLoop Home
            </span>
            <span className="font-sans text-xs font-medium tracking-normal text-ink-secondary truncate">
              {displayName}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => navigate('/ai-operations')}
            title="Inspect live Google ADK AI Agent runs"
            className="inline-flex items-center gap-1.5 rounded-full border border-indigo-400/35 bg-indigo-950/75 px-2.5 py-0.5 font-sans text-[11px] font-medium tracking-normal text-indigo-100 transition-colors hover:border-indigo-300/65 hover:bg-indigo-900/75 hover:text-white cursor-pointer"
          >
            <span className="relative flex h-1.5 w-1.5 shrink-0" aria-hidden="true">
              <span className="absolute inline-flex h-full w-full rounded-full bg-violet-400 opacity-75 animate-ping" />
              <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-indigo-300" />
            </span>
            <span>ADK Agent: Autonomous</span>
          </button>

          <span className="px-2.5 py-0.5 rounded-full bg-card-bg/90 border border-card-border/80 font-sans text-xs font-medium tracking-normal text-ink-primary shrink-0">
            {displayRole === 'resident' ? 'Household · Read-Only' : 'Operations Manager'}
          </span>
        </div>
      </div>

      {!isLive && (
        <div className="flex items-center justify-between gap-xs">
          <span className="font-sans text-xs font-medium tracking-normal text-ink-muted">
            {site.headerNoticeBadge}
          </span>
          <span className="inline-flex items-center gap-1.5 font-sans text-xs font-medium tracking-normal text-ink-secondary">
            <span className="w-1.5 h-1.5 rounded-full bg-status-cyan" aria-hidden="true" />
            {site.mode === 'simulation'
              ? 'Simulation Mode'
              : `Bench Fixture (${site.demoScaleLabel})`}
          </span>
        </div>
      )}
    </header>
  )
}
