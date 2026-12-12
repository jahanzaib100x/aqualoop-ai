import { Outlet, useLocation, useNavigate } from 'react-router-dom'
import { DevFestBanner } from '../components/DevFestBanner'
import { GoogleTechFooter } from '../components/GoogleTechFooter'
import MaterialIcon from '../components/MaterialIcon'
import { VoiceCommandControl } from '../components/VoiceCommandControl'
import { useAuth } from '../hooks/useAuthContext'
import { useWorkspace } from '../hooks/useWorkspaceContext'
import { getSiteDisplayLabel } from '../utils/siteSelection'
import MobileBottomNav from './MobileBottomNav'
import MobileHeader from './MobileHeader'

export default function MobileLayout() {
  const location = useLocation()
  const navigate = useNavigate()
  const {
    session,
    sites,
    activeSite,
    setActiveSiteId,
    syntheticPreviewMode,
    signOut,
  } = useAuth()
  const {
    setRole,
    environmentSlot,
    setEnvironmentSlot,
  } = useWorkspace()

  const isLive = !syntheticPreviewMode && Boolean(session)
  const effectiveMode = isLive ? (activeSite?.mode ?? 'simulation') : 'simulation'

  const handleSwitchToManagerConsole = () => {
    setRole('manager')
    navigate('/')
  }

  const handleSignOut = async () => {
    navigate('/login', { replace: true, state: null })
    await signOut()
  }

  return (
    <div className="min-h-screen w-full bg-canvas-bg flex flex-col items-center sm:px-md sm:py-md lg:py-lg">
      {/* Compact Workspace & Site Bar */}
      <div className="w-full sm:max-w-[480px] md:max-w-[560px] px-sm py-xs sm:px-0 sm:pb-sm flex flex-wrap items-center justify-between gap-xs bg-canvas-bg">
        <VoiceCommandControl />

        {isLive ? (
          <div className="flex flex-wrap items-center gap-xs">
            {sites.length > 0 && (
              <div className="relative inline-flex items-center">
                <span
                  className="pointer-events-none absolute left-2.5 flex h-2 w-2 items-center justify-center"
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
                  className={`appearance-none max-w-[230px] rounded-full border pl-6 pr-7 py-1 font-sans text-xs font-medium tracking-normal transition-colors focus:outline-none cursor-pointer ${
                    effectiveMode === 'real'
                      ? 'bg-emerald-950/70 border-emerald-500/40 text-emerald-100 hover:border-emerald-400/65'
                      : 'bg-sky-950/65 border-sky-400/40 text-sky-100 hover:border-sky-300/65'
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
                  className={`pointer-events-none absolute right-2 text-[16px] ${
                    effectiveMode === 'real' ? 'text-emerald-300' : 'text-sky-300'
                  }`}
                />
              </div>
            )}
            <button
              type="button"
              onClick={handleSwitchToManagerConsole}
              className="px-sm py-0.5 rounded-full bg-card-bg border border-card-border text-ink-secondary hover:text-ink-primary font-label text-label-md transition-colors cursor-pointer"
            >
              Full Dashboard
            </button>
            <button
              type="button"
              onClick={() => void handleSignOut()}
              className="px-sm py-0.5 rounded-full bg-card-bg border border-card-border-strong text-ink-primary hover:border-status-cyan font-label text-label-md transition-colors cursor-pointer"
            >
              Switch Account / Sign Out
            </button>
          </div>
        ) : (
          <>
            <div
              className="inline-flex items-center rounded-full bg-card-bg border border-card-border p-0.5 gap-0.5"
              role="group"
              aria-label="Isolated data environment"
            >
              <button
                type="button"
                onClick={() => setEnvironmentSlot('simulation')}
                className={`px-2.5 py-0.5 rounded-full font-sans text-xs font-medium tracking-normal transition-colors cursor-pointer ${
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
                className={`px-2.5 py-0.5 rounded-full font-sans text-xs font-medium tracking-normal transition-colors cursor-pointer ${
                  environmentSlot === 'real_fixture'
                    ? 'bg-pill-warning-bg border border-pill-warning-border/80 text-pill-warning-ink'
                    : 'text-ink-muted hover:text-ink-primary'
                }`}
              >
                Bench Fixture
              </button>
            </div>

            <div
              className="inline-flex items-center rounded-full bg-card-bg border border-card-border p-0.5 gap-0.5"
              role="group"
              aria-label="Workspace mode"
            >
              <button
                type="button"
                onClick={handleSwitchToManagerConsole}
                className="px-sm py-0.5 rounded-full text-ink-secondary hover:text-ink-primary font-label text-label-md transition-colors cursor-pointer"
              >
                Control · Operations Manager
              </button>
              <button
                type="button"
                className="px-sm py-0.5 rounded-full bg-nav-active text-ink-primary font-label text-label-md"
                aria-current="true"
              >
                Home · Household User
              </button>
            </div>
          </>
        )}
      </div>

      {/* Responsive Mobile Resident App Shell */}
      <div className="w-full sm:max-w-[480px] md:max-w-[560px] flex-1 bg-shell-bg sm:rounded-xl sm:border sm:border-card-border flex flex-col min-h-[calc(100vh-44px)] sm:min-h-[840px]">
        <MobileHeader />

        <main className="flex-1 p-md flex flex-col overflow-x-hidden">
          <div key={location.pathname} className="page-enter flex flex-col gap-md flex-1">
            <Outlet />
          </div>
        </main>

        <MobileBottomNav />
      </div>

      <div className="w-full sm:max-w-[480px] md:max-w-[560px] mt-sm px-sm sm:px-0 pb-md flex flex-col gap-sm">
        <DevFestBanner compact />
        <GoogleTechFooter compact />
      </div>
    </div>
  )
}
