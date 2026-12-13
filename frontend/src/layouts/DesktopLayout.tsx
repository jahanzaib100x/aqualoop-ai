import { Outlet, useLocation, useNavigate } from 'react-router-dom'
import AppButton from '../components/AppButton'
import { DevFestBanner } from '../components/DevFestBanner'
import { FloatingVoiceAssistant } from '../components/FloatingVoiceAssistant'
import { GoogleTechFooter } from '../components/GoogleTechFooter'
import MaterialIcon from '../components/MaterialIcon'
import { useAuth } from '../hooks/useAuthContext'
import { useVoiceActionListener } from '../hooks/useVoiceActionListener'
import { useWorkspace } from '../hooks/useWorkspaceContext'
import { humanizeLabel } from '../utils/humanize'
import { DIGITAL_TWIN_SUBTITLE, getSiteDisplayLabel } from '../utils/siteSelection'
import DesktopSidebar, { DESKTOP_NAVIGATION } from './DesktopSidebar'

export default function DesktopLayout() {
  const location = useLocation()
  const navigate = useNavigate()
  const {
    session,
    user,
    sites,
    activeSite,
    setActiveSiteId,
    syntheticPreviewMode,
    signOut,
  } = useAuth()
  const {
    role,
    setRole,
    environmentSlot,
    setEnvironmentSlot,
    site,
  } = useWorkspace()

  const isLive = !syntheticPreviewMode && Boolean(session)

  useVoiceActionListener({
    SWITCH_SITE_MODE: (params) => {
      const targetMode = (params?.mode ?? params?.option ?? '').trim()
      if (targetMode !== 'real' && targetMode !== 'simulation') return
      if (isLive) {
        const matchingSite = sites.find((s) => s.mode === targetMode)
        if (matchingSite) {
          setActiveSiteId(matchingSite.id)
        }
      } else {
        setEnvironmentSlot(targetMode === 'real' ? 'real_fixture' : 'simulation')
      }
    },
  })
  const effectiveRole = isLive ? (activeSite?.role ?? 'resident') : role
  const effectiveSiteName = isLive ? getSiteDisplayLabel(activeSite) : site.siteName
  const effectiveMode = isLive ? (activeSite?.mode ?? 'simulation') : site.mode
  const effectiveScale = isLive ? (activeSite?.demo_scale_label ?? '') : site.demoScaleLabel
  const effectiveTz = isLive ? (activeSite?.timezone ?? 'Asia/Karachi') : site.timezone

  const activeNav =
    DESKTOP_NAVIGATION.find((item) =>
      item.path === '/'
        ? location.pathname === '/' || location.pathname === '/overview'
        : location.pathname.startsWith(item.path),
    ) ||
    DESKTOP_NAVIGATION.find((item) => item.path === '/') ||
    DESKTOP_NAVIGATION[0]

  const handleSignOut = async () => {
    navigate('/login', { replace: true, state: null })
    await signOut()
  }

  return (
    <div className="min-h-screen w-full max-w-full overflow-x-clip bg-canvas-bg flex flex-col gap-3 sm:gap-md px-3 py-3 sm:px-md sm:py-md lg:px-xl lg:py-lg max-w-[1440px] mx-auto pb-[calc(1rem+env(safe-area-inset-bottom))]">
      {/* Legacy VoiceCommandControl intentionally hidden from header; bottom-right FloatingVoiceAssistant is primary */}
      <header className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-3 sm:gap-md px-0.5 sm:px-xs min-w-0">
        <div className="flex items-center gap-md">
          <div className="relative flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-slate-900/80 p-1.5 ring-1 ring-sky-400/25 shadow-inner">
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
          <div className="flex flex-col">
            <span className="font-headline text-title-md text-ink-primary">AquaLoop</span>
            <span className="font-sans text-xs font-medium tracking-normal text-ink-muted">
              AI · Water Operations
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 sm:gap-md min-w-0">
          {isLive ? (
            <>
              {/* Unified Live Site & Mode Selector Pill */}
              {sites.length > 0 ? (
                <div className="relative inline-flex items-center max-w-full min-w-0 w-full sm:w-auto">
                  <span
                    className="pointer-events-none absolute left-3 flex h-2 w-2 items-center justify-center"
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
                    aria-label="Global site selector"
                    value={activeSite?.id ?? ''}
                    onChange={(e) => setActiveSiteId(e.target.value)}
                    className={`w-full sm:w-auto min-h-[38px] sm:min-h-0 appearance-none max-w-full sm:max-w-[320px] truncate rounded-full border pl-7 pr-8 py-1.5 font-sans text-xs font-medium tracking-normal transition-colors focus:outline-none cursor-pointer ${
                      effectiveMode === 'real'
                        ? 'bg-emerald-950/70 border-emerald-500/40 text-emerald-100 hover:border-emerald-400/65 focus:border-emerald-400'
                        : 'bg-sky-950/65 border-sky-400/40 text-sky-100 hover:border-sky-300/65 focus:border-sky-300'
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
                    className={`pointer-events-none absolute right-2.5 text-[17px] ${
                      effectiveMode === 'real' ? 'text-emerald-300' : 'text-sky-300'
                    }`}
                  />
                </div>
              ) : (
                <span
                  role="status"
                  className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full border font-sans text-xs font-medium tracking-normal ${
                    effectiveMode === 'real'
                      ? 'bg-emerald-950/70 border-emerald-500/40 text-emerald-100'
                      : 'bg-sky-950/65 border-sky-400/40 text-sky-100'
                  }`}
                >
                  <span
                    className={`w-2 h-2 rounded-full ${
                      effectiveMode === 'real' ? 'bg-emerald-400' : 'bg-sky-400'
                    }`}
                    aria-hidden="true"
                  />
                  {effectiveMode === 'real'
                    ? 'Live Physical Prototype'
                    : 'Digital Twin (Lab-Tested Simulation)'}
                </span>
              )}

              {/* Global ADK AI Agent Status Pill */}
              {effectiveRole === 'manager' ? (
                <button
                  type="button"
                  onClick={() => navigate('/ai-operations')}
                  title="Open AI Operations to inspect live Google ADK agent runs"
                  className="inline-flex items-center gap-2 rounded-full border border-indigo-400/35 bg-indigo-950/70 px-3 py-1.5 font-sans text-xs font-medium tracking-normal text-indigo-100 transition-colors hover:border-indigo-300/65 hover:bg-indigo-900/75 hover:text-white focus:outline-none focus:ring-1 focus:ring-indigo-400/70 cursor-pointer"
                >
                  <span className="relative flex h-2 w-2 shrink-0" aria-hidden="true">
                    <span className="absolute inline-flex h-full w-full rounded-full bg-violet-400 opacity-75 animate-ping" />
                    <span className="relative inline-flex h-2 w-2 rounded-full bg-indigo-300" />
                  </span>
                  <span>ADK Agent: Autonomous</span>
                </button>
              ) : (
                <span
                  role="status"
                  className="inline-flex items-center gap-2 rounded-full border border-indigo-400/35 bg-indigo-950/70 px-3 py-1.5 font-sans text-xs font-medium tracking-normal text-indigo-100"
                >
                  <span className="relative flex h-2 w-2 shrink-0" aria-hidden="true">
                    <span className="absolute inline-flex h-full w-full rounded-full bg-violet-400 opacity-75 animate-ping" />
                    <span className="relative inline-flex h-2 w-2 rounded-full bg-indigo-300" />
                  </span>
                  <span>ADK Agent: Autonomous</span>
                </span>
              )}

              {/* Verified Role & Account Badge */}
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-card-bg/90 border border-card-border/80 font-sans text-xs font-medium tracking-normal text-ink-secondary">
                <span className="text-ink-primary">
                  {!activeSite
                    ? 'Loading role'
                    : effectiveRole === 'manager'
                      ? 'Operations Manager'
                      : 'Household User · Read-Only'}
                </span>
                {user?.email ? ` · ${user.email.split('@')[0]}` : ''}
              </span>

              {/* Clear Switch Account / Sign Out Button (Desktop & Mobile) */}
              <AppButton variant="pill" onClick={() => void handleSignOut()}>
                <MaterialIcon name="logout" className="text-[15px] text-ink-secondary" />
                <span>Switch Account / Sign Out</span>
              </AppButton>
            </>
          ) : (
            <>
              {/* Offline Synthetic Preview Provenance Pill */}
              <span
                role="status"
                className="inline-flex items-center px-3 py-1 rounded-full bg-card-bg/90 border border-card-border/80 text-ink-secondary font-sans text-xs font-medium tracking-normal"
              >
                {site.headerNoticeBadge}
              </span>

              {/* Global ADK AI Agent Status Pill */}
              {effectiveRole === 'manager' ? (
                <button
                  type="button"
                  onClick={() => navigate('/ai-operations')}
                  title="Open AI Operations to inspect Google ADK agent workflows"
                  className="inline-flex items-center gap-2 rounded-full border border-indigo-400/35 bg-indigo-950/70 px-3 py-1.5 font-sans text-xs font-medium tracking-normal text-indigo-100 transition-colors hover:border-indigo-300/65 hover:bg-indigo-900/75 hover:text-white focus:outline-none focus:ring-1 focus:ring-indigo-400/70 cursor-pointer"
                >
                  <span className="relative flex h-2 w-2 shrink-0" aria-hidden="true">
                    <span className="absolute inline-flex h-full w-full rounded-full bg-violet-400 opacity-75 animate-ping" />
                    <span className="relative inline-flex h-2 w-2 rounded-full bg-indigo-300" />
                  </span>
                  <span>ADK Agent: Autonomous</span>
                </button>
              ) : (
                <span
                  role="status"
                  className="inline-flex items-center gap-2 rounded-full border border-indigo-400/35 bg-indigo-950/70 px-3 py-1.5 font-sans text-xs font-medium tracking-normal text-indigo-100"
                >
                  <span className="relative flex h-2 w-2 shrink-0" aria-hidden="true">
                    <span className="absolute inline-flex h-full w-full rounded-full bg-violet-400 opacity-75 animate-ping" />
                    <span className="relative inline-flex h-2 w-2 rounded-full bg-indigo-300" />
                  </span>
                  <span>ADK Agent: Autonomous</span>
                </span>
              )}

              {/* Offline Synthetic Environment Switcher */}
              <div
                className="inline-flex items-center rounded-full bg-card-bg border border-card-border/80 p-xs gap-xs"
                role="group"
                aria-label="Isolated data environment"
              >
                <button
                  type="button"
                  onClick={() => setEnvironmentSlot('simulation')}
                  className={`px-3 py-1 rounded-full font-sans text-xs font-medium tracking-normal transition-colors duration-150 cursor-pointer ${
                    environmentSlot === 'simulation'
                      ? 'bg-card-elevated border border-card-border-strong/80 text-ink-primary'
                      : 'text-ink-muted hover:text-ink-primary'
                  }`}
                >
                  Simulation
                </button>
                <button
                  type="button"
                  onClick={() => setEnvironmentSlot('real_fixture')}
                  className={`px-3 py-1 rounded-full font-sans text-xs font-medium tracking-normal transition-colors duration-150 cursor-pointer ${
                    environmentSlot === 'real_fixture'
                      ? 'bg-pill-warning-bg border border-pill-warning-border/80 text-pill-warning-ink'
                      : 'text-ink-muted hover:text-ink-primary'
                  }`}
                >
                  Bench Fixture
                </button>
              </div>

              {/* Offline Role Toggle */}
              <div
                className="inline-flex items-center rounded-full bg-card-bg border border-card-border p-xs gap-xs"
                role="group"
                aria-label="Workspace mode"
              >
                <button
                  type="button"
                  onClick={() => setRole('manager')}
                  className={`px-md py-xs rounded-full font-label text-label-md transition-colors duration-150 ease-out cursor-pointer ${
                    role === 'manager'
                      ? 'bg-nav-active text-ink-primary'
                      : 'text-ink-secondary hover:text-ink-primary'
                  }`}
                >
                  Operations Manager
                </button>
                <button
                  type="button"
                  onClick={() => setRole('resident')}
                  className={`px-md py-xs rounded-full font-label text-label-md transition-colors duration-150 ease-out cursor-pointer ${
                    role === 'resident'
                      ? 'bg-nav-active text-ink-primary'
                      : 'text-ink-secondary hover:text-ink-primary'
                  }`}
                >
                  Household User (Read-Only)
                </button>
              </div>

              <AppButton variant="pill" onClick={() => navigate('/login')}>
                <MaterialIcon name="login" className="text-[15px] text-ink-secondary" />
                <span>Sign in (Live)</span>
              </AppButton>
            </>
          )}
        </div>
      </header>

      {/* Main Framed App Shell */}
      <div className="flex-1 rounded-xl bg-shell-bg border border-card-border overflow-hidden flex flex-col md:flex-row">
        <DesktopSidebar />

        {/* Main Workspace */}
        <div className="flex-1 flex flex-col min-w-0">
          {/* Facility Sub-Header */}
          <div className="sticky top-0 z-10 bg-shell-bg/95 backdrop-blur-xs px-3.5 py-2.5 sm:px-lg sm:py-md border-b border-card-border flex flex-wrap items-center justify-between gap-2 sm:gap-md min-w-0">
            <div className="flex flex-wrap items-center gap-xs min-w-0">
              <span className="font-title text-sm sm:text-title-md text-ink-primary truncate max-w-full">
                {effectiveSiteName}
              </span>
              <span className="font-body text-xs sm:text-body-md text-ink-muted">
                / {activeNav.breadcrumb}
              </span>
              {effectiveScale && (
                <span className="sm:ml-sm inline-flex items-center px-2.5 py-0.5 rounded-full bg-card-elevated/85 border border-card-border/80 font-sans text-[11px] sm:text-xs font-medium tracking-normal text-ink-secondary">
                  Scale: {humanizeLabel(effectiveScale)}
                </span>
              )}
            </div>

            <div className="flex items-center gap-md">
              <span className="font-sans text-xs font-medium tracking-normal text-ink-muted hidden sm:inline">
                {isLive
                  ? effectiveMode === 'real'
                    ? 'Live API · Real Hardware'
                    : 'Live API · Lab-Tested Simulation'
                  : site.subHeaderModeLabel}
              </span>
            </div>
          </div>

          {/* Resident Read-Only Banner */}
          {effectiveRole === 'resident' && (
            <div className="bg-card-bg border-b border-card-border px-lg py-sm flex flex-wrap items-center justify-between gap-sm">
              <div className="flex items-center gap-sm">
                <MaterialIcon name="visibility" className="text-[16px] text-status-cyan" />
                <span className="font-body text-body-md text-cta-surface">
                  Household User read-only access active — operations manager approvals, incident mutations, supplier management, AI operations, and device diagnostics are restricted.
                </span>
              </div>
              <span className="px-2.5 py-0.5 rounded-full bg-card-elevated border border-card-border/80 font-sans text-xs font-medium tracking-normal text-status-cyan">
                Read-Only
              </span>
            </div>
          )}

          {/* Dashboard Content */}
          <main className="w-full min-w-0 flex-1 p-3.5 sm:p-lg flex flex-col overflow-x-hidden">
            <div key={location.pathname} className="page-enter flex flex-col gap-4 sm:gap-lg flex-1 min-w-0">
              <Outlet />
            </div>
          </main>
        </div>
      </div>

      {/* Honest Provenance Footer & Google Technologies Showcase */}
      <footer className="px-xs flex flex-col gap-sm pb-20 sm:pb-16">
        <div className="flex flex-wrap items-center justify-between gap-sm">
          <p className="font-body text-body-sm text-ink-muted">
            {isLive
              ? effectiveMode === 'real'
                ? 'Live Cloud Run API connected · Live Physical Prototype (strictly isolated from simulation) · Hardware safety interlocks active; autonomous pump START disabled.'
                : DIGITAL_TWIN_SUBTITLE
              : `Offline synthetic preview · ${site.data_notice}. Sign in with Supabase for live Cloud Run API & Vertex AI operations.`}
          </p>
          <span className="font-sans text-xs font-medium tracking-normal text-ink-muted">
            {effectiveTz} (PKT) · {effectiveMode === 'real' ? 'Physical mode' : 'Simulation mode'}
          </span>
        </div>

        <DevFestBanner />
        <GoogleTechFooter />
      </footer>

      <FloatingVoiceAssistant positionClassName="bottom-5 right-5" />
    </div>
  )
}
