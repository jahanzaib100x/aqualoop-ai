import { Outlet, useLocation, useNavigate } from 'react-router-dom'
import { GoogleTechFooter } from '../components/GoogleTechFooter'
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
              <select
                aria-label="Mobile site selector"
                value={activeSite?.id ?? ''}
                onChange={(e) => setActiveSiteId(e.target.value)}
                className="max-w-[200px] rounded-full bg-card-bg border border-card-border/80 px-3 py-1 font-sans text-xs font-medium tracking-normal text-ink-primary cursor-pointer"
              >
                {sites.map((s) => (
                  <option key={s.id} value={s.id} className="bg-shell-bg text-ink-primary">
                    {getSiteDisplayLabel(s)}
                  </option>
                ))}
              </select>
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
                Control · manager
              </button>
              <button
                type="button"
                className="px-sm py-0.5 rounded-full bg-nav-active text-ink-primary font-label text-label-md"
                aria-current="true"
              >
                Home · resident
              </button>
            </div>
          </>
        )}
      </div>

      {/* Responsive Mobile Resident App Shell */}
      <div className="w-full sm:max-w-[480px] md:max-w-[560px] flex-1 bg-shell-bg sm:rounded-xl sm:border sm:border-card-border flex flex-col min-h-[calc(100vh-44px)] sm:min-h-[840px]">
        <MobileHeader />

        <main className="flex-1 p-md flex flex-col">
          <div key={location.pathname} className="page-enter flex flex-col gap-md flex-1">
            <Outlet />
          </div>
        </main>

        <MobileBottomNav />
      </div>

      <div className="w-full sm:max-w-[480px] md:max-w-[560px] mt-sm px-sm sm:px-0 pb-md">
        <GoogleTechFooter compact />
      </div>
    </div>
  )
}
