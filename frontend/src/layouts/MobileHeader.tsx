import { useNavigate } from 'react-router-dom'
import MaterialIcon from '../components/MaterialIcon'
import { useAuth } from '../hooks/useAuthContext'
import { useWorkspace } from '../hooks/useWorkspaceContext'
import { getSiteDisplayLabel } from '../utils/siteSelection'

export default function MobileHeader() {
  const navigate = useNavigate()
  const { session, sites, activeSite, setActiveSiteId, syntheticPreviewMode } = useAuth()
  const { site } = useWorkspace()

  const isLive = !syntheticPreviewMode && Boolean(session)
  const displayName = isLive ? getSiteDisplayLabel(activeSite) : site.siteName
  const displayRole = isLive ? (activeSite?.role ?? 'resident') : 'resident'
  const effectiveMode = isLive ? (activeSite?.mode ?? 'simulation') : site.mode

  return (
    <header className="sticky top-0 z-20 bg-shell-bg/95 backdrop-blur-xs border-b border-card-border px-3.5 py-2.5 sm:px-md sm:py-sm flex flex-col gap-2">
      {/* Row 1: Brand Logo + Role Badge */}
      <div className="flex items-center justify-between gap-2 min-w-0">
        <div className="flex items-center gap-2.5 min-w-0">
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
            <span className="font-headline text-sm sm:text-title-md text-ink-primary truncate">
              AquaLoop Home
            </span>
            <span className="font-sans text-[11px] sm:text-xs font-medium tracking-normal text-ink-secondary truncate">
              {displayName}
            </span>
          </div>
        </div>

        <span className="px-2.5 py-1 rounded-full bg-card-bg/90 border border-card-border/80 font-sans text-[11px] font-medium tracking-normal text-ink-primary shrink-0">
          <span className="min-[400px]:hidden">
            {displayRole === 'resident' ? 'Household' : 'Ops Mgr'}
          </span>
          <span className="hidden min-[400px]:inline">
            {displayRole === 'resident' ? 'Household · Read-Only' : 'Operations Manager'}
          </span>
        </span>
      </div>

      {/* Row 2: Active Site Selector + ADK Agent Autonomous Pill (fits 360px cleanly) */}
      <div className="flex items-center justify-between gap-2 min-w-0">
        {isLive && sites.length > 0 ? (
          <div className="relative flex-1 min-w-0">
            <span
              className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 flex h-2 w-2 items-center justify-center"
              aria-hidden="true"
            >
              <span
                className={`absolute inline-flex h-full w-full rounded-full opacity-75 animate-ping ${
                  effectiveMode === 'real' ? 'bg-emerald-400' : 'bg-sky-400'
                }`}
              />
              <span
                className={`relative inline-flex h-2 w-2 rounded-full ${
                  effectiveMode === 'real' ? 'bg-emerald-400' : 'bg-sky-400'
                }`}
              />
            </span>
            <select
              aria-label="Mobile site selector"
              value={activeSite?.id ?? ''}
              onChange={(e) => setActiveSiteId(e.target.value)}
              className={`w-full min-h-[34px] appearance-none truncate rounded-full border pl-6 pr-7 py-1 font-sans text-[11px] font-medium tracking-normal transition-colors focus:outline-none cursor-pointer ${
                effectiveMode === 'real'
                  ? 'bg-emerald-950/70 border-emerald-500/40 text-emerald-100'
                  : 'bg-sky-950/65 border-sky-400/40 text-sky-100'
              }`}
            >
              {sites.map((s) => (
                <option key={s.id} value={s.id} className="bg-shell-bg text-ink-primary">
                  {getSiteDisplayLabel(s)}
                </option>
              ))}
            </select>
            <MaterialIcon
              name="expand_more"
              className={`pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[16px] ${
                effectiveMode === 'real' ? 'text-emerald-300' : 'text-sky-300'
              }`}
            />
          </div>
        ) : (
          <span className="inline-flex items-center gap-1.5 min-w-0 truncate rounded-full border border-card-border/80 bg-card-bg/80 px-2.5 py-1 font-sans text-[11px] font-medium text-ink-secondary">
            <span className="w-1.5 h-1.5 rounded-full bg-status-cyan shrink-0" aria-hidden="true" />
            <span className="truncate">
              {isLive
                ? displayName
                : site.mode === 'simulation'
                  ? 'Simulation Mode'
                  : `Bench Fixture`}
            </span>
          </span>
        )}

        {displayRole === 'manager' ? (
          <button
            type="button"
            onClick={() => navigate('/ai-operations')}
            title="Inspect live Google ADK AI Agent runs"
            className="shrink-0 min-h-[34px] inline-flex items-center gap-1.5 rounded-full border border-indigo-400/35 bg-indigo-950/75 px-2.5 py-1 font-sans text-[11px] font-medium tracking-normal text-indigo-100 transition-colors hover:border-indigo-300/65 hover:bg-indigo-900/75 hover:text-white cursor-pointer"
          >
            <span className="relative flex h-1.5 w-1.5 shrink-0" aria-hidden="true">
              <span className="absolute inline-flex h-full w-full rounded-full bg-violet-400 opacity-75 animate-ping" />
              <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-indigo-300" />
            </span>
            <span className="min-[390px]:hidden">ADK: Autonomous</span>
            <span className="hidden min-[390px]:inline">ADK Agent: Autonomous</span>
          </button>
        ) : (
          <span
            role="status"
            className="shrink-0 min-h-[34px] inline-flex items-center gap-1.5 rounded-full border border-indigo-400/35 bg-indigo-950/75 px-2.5 py-1 font-sans text-[11px] font-medium tracking-normal text-indigo-100"
          >
            <span className="relative flex h-1.5 w-1.5 shrink-0" aria-hidden="true">
              <span className="absolute inline-flex h-full w-full rounded-full bg-violet-400 opacity-75 animate-ping" />
              <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-indigo-300" />
            </span>
            <span className="min-[390px]:hidden">ADK: Autonomous</span>
            <span className="hidden min-[390px]:inline">ADK Agent: Autonomous</span>
          </span>
        )}
      </div>
    </header>
  )
}
