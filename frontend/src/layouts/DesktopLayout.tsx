import { Outlet, useLocation, useNavigate } from 'react-router-dom'
import AppButton from '../components/AppButton'
import { LanguageSelector } from '../components/LanguageSelector'
import MaterialIcon from '../components/MaterialIcon'
import ReadingGuideModal from '../components/ReadingGuideModal'
import { VoiceCommandControl } from '../components/VoiceCommandControl'
import { useAuth } from '../hooks/useAuthContext'
import { useWorkspace } from '../hooks/useWorkspaceContext'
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
    readingGuideOpen,
    setReadingGuideOpen,
  } = useWorkspace()

  const isLive = !syntheticPreviewMode && Boolean(session)
  const effectiveRole = isLive ? (activeSite?.role ?? 'resident') : role
  const effectiveSiteName = isLive ? (activeSite?.name ?? 'Loading site…') : site.siteName
  const effectiveMode = isLive ? (activeSite?.mode ?? 'simulation') : site.mode
  const effectiveScale = isLive ? (activeSite?.demo_scale_label ?? '') : site.demoScaleLabel
  const effectiveTz = isLive ? (activeSite?.timezone ?? 'Asia/Karachi') : site.timezone

  const activeNav =
    DESKTOP_NAVIGATION.find((item) =>
      item.path === '/'
        ? location.pathname === '/' || location.pathname === '/overview'
        : location.pathname.startsWith(item.path),
    ) || DESKTOP_NAVIGATION[0]

  const handleSignOut = async () => {
    navigate('/login', { replace: true, state: null })
    await signOut()
  }

  return (
    <div className="min-h-screen w-full bg-canvas-bg flex flex-col gap-md px-md py-md lg:px-xl lg:py-lg max-w-[1440px] mx-auto">
      {/* Top Global Bar */}
      <div className="flex flex-wrap items-center justify-end gap-2">
        <VoiceCommandControl />
        <LanguageSelector />
      </div>
      <header className="flex flex-wrap items-center justify-between gap-md px-xs">
        <div className="flex items-center gap-md">
          <div className="w-9 h-9 rounded-md bg-gradient-to-br from-nav-active to-hero-end flex items-center justify-center shrink-0">
            <MaterialIcon name="waves" className="text-[20px] text-ink-primary" />
          </div>
          <div className="flex flex-col">
            <span className="font-headline text-title-md text-ink-primary">AquaLoop</span>
            <span className="font-mono text-mono-sm text-ink-muted uppercase">
              AI / WATER OPERATIONS
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-sm sm:gap-md">
          {isLive ? (
            <>
              {/* Live Connected Provenance Pill */}
              <span
                role="status"
                className={`inline-flex items-center gap-xs px-md py-xs rounded-full border font-mono text-mono-sm uppercase ${
                  effectiveMode === 'real'
                    ? 'bg-emerald-950/70 border-emerald-400/50 text-emerald-200'
                    : 'bg-card-bg border-status-cyan/50 text-status-cyan'
                }`}
              >
                <span className="w-2 h-2 rounded-full bg-current" aria-hidden="true" />
                {effectiveMode === 'real'
                  ? 'LIVE · PHYSICAL PROTOTYPE'
                  : 'LIVE · DIGITAL TWIN SIMULATION'}
              </span>

              {/* Global Live Site Switcher (works across all 8 screens) */}
              {sites.length > 0 && (
                <select
                  aria-label="Global site selector"
                  value={activeSite?.id ?? ''}
                  onChange={(e) => setActiveSiteId(e.target.value)}
                  className="max-w-[280px] rounded-full bg-card-bg border border-card-border-strong px-md py-xs font-label text-label-md text-ink-primary focus:outline-none focus:border-status-cyan cursor-pointer"
                >
                  {sites.map((s) => (
                    <option key={s.id} value={s.id} className="bg-shell-bg text-ink-primary">
                      {s.name} ({s.mode === 'real' ? 'Real' : 'Simulation'} · {s.role})
                    </option>
                  ))}
                </select>
              )}

              {/* Verified Role & Account Badge */}
              <span className="inline-flex items-center gap-xs px-md py-xs rounded-full bg-card-bg border border-card-border font-mono text-mono-sm text-ink-primary uppercase">
                {!activeSite
                  ? 'LOADING ROLE'
                  : effectiveRole === 'manager'
                    ? 'MANAGER'
                    : 'RESIDENT · READ-ONLY'}
                {user?.email ? ` · ${user.email.split('@')[0]}` : ''}
              </span>

              {/* Mobile Resident View Link */}
              <AppButton variant="pill" onClick={() => navigate('/home')}>
                <MaterialIcon name="smartphone" className="text-[15px] text-ink-secondary" />
                <span>Resident View</span>
              </AppButton>

              {/* Sign Out Button */}
              <AppButton variant="pill" onClick={() => void handleSignOut()}>
                <MaterialIcon name="logout" className="text-[15px] text-ink-secondary" />
                <span>Sign out</span>
              </AppButton>
            </>
          ) : (
            <>
              {/* Offline Synthetic Preview Provenance Pill */}
              <span
                role="status"
                className="inline-flex items-center px-md py-xs rounded-full bg-card-bg border border-card-border text-ink-secondary font-mono text-mono-sm uppercase"
              >
                {site.headerNoticeBadge}
              </span>

              {/* Offline Synthetic Environment Switcher */}
              <div
                className="inline-flex items-center rounded-full bg-card-bg border border-card-border p-xs gap-xs"
                role="group"
                aria-label="Isolated data environment"
              >
                <button
                  type="button"
                  onClick={() => setEnvironmentSlot('simulation')}
                  className={`px-sm py-xs rounded-full font-mono text-mono-sm uppercase transition-colors duration-150 cursor-pointer ${
                    environmentSlot === 'simulation'
                      ? 'bg-card-elevated border border-card-border-strong text-status-cyan'
                      : 'text-ink-muted hover:text-ink-primary'
                  }`}
                >
                  Simulation
                </button>
                <button
                  type="button"
                  onClick={() => setEnvironmentSlot('real_fixture')}
                  className={`px-sm py-xs rounded-full font-mono text-mono-sm uppercase transition-colors duration-150 cursor-pointer ${
                    environmentSlot === 'real_fixture'
                      ? 'bg-pill-warning-bg border border-pill-warning-border text-pill-warning-ink'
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
                  Control · manager
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setRole('resident')
                    navigate('/home')
                  }}
                  className={`px-md py-xs rounded-full font-label text-label-md transition-colors duration-150 ease-out cursor-pointer ${
                    role === 'resident'
                      ? 'bg-nav-active text-ink-primary'
                      : 'text-ink-secondary hover:text-ink-primary'
                  }`}
                >
                  Home · resident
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
      <div className="flex-1 rounded-xl bg-shell-bg border border-card-border overflow-hidden flex flex-col lg:flex-row">
        <DesktopSidebar />

        {/* Main Workspace */}
        <div className="flex-1 flex flex-col min-w-0">
          {/* Facility Sub-Header */}
          <div className="sticky top-0 z-10 bg-shell-bg/95 backdrop-blur-xs px-lg py-md border-b border-card-border flex flex-wrap items-center justify-between gap-md">
            <div className="flex flex-wrap items-center gap-xs">
              <span className="font-title text-title-md text-ink-primary">{effectiveSiteName}</span>
              <span className="font-body text-body-md text-ink-muted">
                / {activeNav.breadcrumb}
              </span>
              {effectiveScale && (
                <span className="ml-sm px-sm py-xs rounded-full bg-pill-warning-bg border border-pill-warning-border font-mono text-mono-sm text-pill-warning-ink uppercase">
                  SCALE: {effectiveScale}
                </span>
              )}
            </div>

            <div className="flex items-center gap-md">
              <span className="font-mono text-mono-sm text-ink-muted uppercase hidden sm:inline">
                {isLive
                  ? `LIVE API · ${effectiveMode.toUpperCase()} MODE`
                  : site.subHeaderModeLabel}
              </span>
              <AppButton
                variant="pill"
                onClick={() => setReadingGuideOpen(true)}
                aria-haspopup="dialog"
              >
                <MaterialIcon name="info" className="text-[16px] text-ink-secondary" />
                <span>Reading guide</span>
              </AppButton>
            </div>
          </div>

          {/* Resident Read-Only Banner */}
          {effectiveRole === 'resident' && (
            <div className="bg-card-bg border-b border-card-border px-lg py-sm flex flex-wrap items-center justify-between gap-sm">
              <div className="flex items-center gap-sm">
                <MaterialIcon name="visibility" className="text-[16px] text-status-cyan" />
                <span className="font-body text-body-md text-cta-surface">
                  Resident read-only access active — manager approvals, incident mutations, supplier management, AI operations, and device diagnostics are restricted.
                </span>
              </div>
              <span className="font-mono text-mono-sm text-status-cyan uppercase">READ-ONLY</span>
            </div>
          )}

          {/* Dashboard Content */}
          <main className="p-lg flex flex-col gap-lg">
            <Outlet />
          </main>
        </div>
      </div>

      {/* Honest Provenance Footer */}
      <footer className="px-xs flex flex-wrap items-center justify-between gap-sm">
        <p className="font-body text-body-sm text-ink-muted">
          {isLive
            ? effectiveMode === 'real'
              ? 'Live Cloud Run API connected · Physical Prototype mode (strictly isolated from simulation) · Hardware safety interlocks active; autonomous pump START disabled.'
              : 'Live Cloud Run API connected · Digital Twin simulation mode (isolated from physical hardware) · Fictional demonstration tanker suppliers; human approval required.'
            : `Offline synthetic preview · ${site.data_notice}. Sign in with Supabase for live Cloud Run API & Vertex AI operations.`}
        </p>
        <span className="font-mono text-mono-sm text-ink-muted uppercase">
          {effectiveTz} (PKT) · MODE: {effectiveMode.toUpperCase()}
        </span>
      </footer>

      <ReadingGuideModal
        open={readingGuideOpen}
        onClose={() => setReadingGuideOpen(false)}
      />
    </div>
  )
}
