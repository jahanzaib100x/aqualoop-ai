import { Outlet, useLocation, useNavigate } from 'react-router-dom'
import AppButton from '../components/AppButton'
import { LanguageSelector } from '../components/LanguageSelector'
import MaterialIcon from '../components/MaterialIcon'
import ReadingGuideModal from '../components/ReadingGuideModal'
import { VoiceCommandControl } from '../components/VoiceCommandControl'
import { useWorkspace } from '../hooks/useWorkspaceContext'
import DesktopSidebar, { DESKTOP_NAVIGATION } from './DesktopSidebar'

export default function DesktopLayout() {
  const location = useLocation()
  const navigate = useNavigate()
  const {
    role,
    setRole,
    environmentSlot,
    setEnvironmentSlot,
    site,
    readingGuideOpen,
    setReadingGuideOpen,
  } = useWorkspace()

  const activeNav =
    DESKTOP_NAVIGATION.find((item) =>
      item.path === '/'
        ? location.pathname === '/' || location.pathname === '/overview'
        : location.pathname.startsWith(item.path),
    ) || DESKTOP_NAVIGATION[0]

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
          {/* Synthetic / Demo Provenance Pill */}
          <span
            role="status"
            className="inline-flex items-center px-md py-xs rounded-full bg-card-bg border border-card-border text-ink-secondary font-mono text-mono-sm uppercase"
          >
            {site.headerNoticeBadge}
          </span>

          {/* Strict Environment Isolation Switcher (Simulation vs Bench Fixture) */}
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

          {/* Workspace Role Toggle (Manager vs Read-Only Resident) */}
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
              <span className="font-title text-title-md text-ink-primary">{site.siteName}</span>
              <span className="font-body text-body-md text-ink-muted">
                / {activeNav.breadcrumb}
              </span>
              {site.mode === 'real' && (
                <span className="ml-sm px-sm py-xs rounded-full bg-pill-warning-bg border border-pill-warning-border font-mono text-mono-sm text-pill-warning-ink uppercase">
                  SCALE: {site.demoScaleLabel}
                </span>
              )}
            </div>

            <div className="flex items-center gap-md">
              <span className="font-mono text-mono-sm text-ink-muted uppercase hidden sm:inline">
                {site.subHeaderModeLabel}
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

          {/* Resident Read-Only & Isolated Mode Banners */}
          {role === 'resident' && (
            <div className="bg-card-bg border-b border-card-border px-lg py-sm flex flex-wrap items-center justify-between gap-sm">
              <div className="flex items-center gap-sm">
                <MaterialIcon name="visibility" className="text-[16px] text-status-cyan" />
                <span className="font-body text-body-md text-cta-surface">
                  Resident read-only preview active — manager approvals, incident mutations, supplier management, and internal diagnostics are restricted.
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

      {/* Prototype Disclaimer Footer */}
      <footer className="px-xs flex flex-wrap items-center justify-between gap-sm">
        <p className="font-body text-body-sm text-ink-muted">
          Design prototype · All readings, events, schedules and forecasts are synthetic ({site.data_notice}). No live system, procurement service or physical equipment is connected.
        </p>
        <span className="font-mono text-mono-sm text-ink-muted uppercase">
          {site.timezone} (PKT) · MODE: {site.mode.toUpperCase()}
        </span>
      </footer>

      <ReadingGuideModal
        open={readingGuideOpen}
        onClose={() => setReadingGuideOpen(false)}
      />
    </div>
  )
}
