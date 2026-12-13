import { Outlet, useLocation, useNavigate } from 'react-router-dom'
import { DevFestBanner } from '../components/DevFestBanner'
import { FloatingVoiceAssistant } from '../components/FloatingVoiceAssistant'
import { GoogleTechFooter } from '../components/GoogleTechFooter'
import { useAuth } from '../hooks/useAuthContext'
import { useVoiceActionListener } from '../hooks/useVoiceActionListener'
import { useWorkspace } from '../hooks/useWorkspaceContext'
import MobileBottomNav from './MobileBottomNav'
import MobileHeader from './MobileHeader'

export default function MobileLayout() {
  const location = useLocation()
  const navigate = useNavigate()
  const {
    session,
    sites,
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

  const handleSwitchToManagerConsole = () => {
    setRole('manager')
    navigate('/')
  }

  const handleSignOut = async () => {
    navigate('/login', { replace: true, state: null })
    await signOut()
  }

  return (
    <div className="min-h-screen w-full max-w-full overflow-x-clip bg-canvas-bg flex flex-col items-center sm:px-md sm:py-md lg:py-lg">
      {/* Compact Workspace & Site Bar (Legacy VoiceCommandControl intentionally hidden) */}
      <div
        className={`w-full sm:max-w-[480px] md:max-w-[560px] px-3 py-2 sm:px-0 sm:pb-sm flex flex-wrap items-center gap-2 bg-canvas-bg ${
          isLive ? 'justify-end' : 'justify-between'
        }`}
      >

        {isLive ? (
          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
            <button
              type="button"
              onClick={handleSwitchToManagerConsole}
              className="min-h-[36px] px-3 py-1 rounded-full bg-card-bg border border-card-border text-ink-secondary hover:text-ink-primary font-label text-xs transition-colors cursor-pointer"
            >
              Full Dashboard
            </button>
            <button
              type="button"
              onClick={() => void handleSignOut()}
              className="min-h-[36px] px-3 py-1 rounded-full bg-card-bg border border-card-border-strong text-ink-primary hover:border-status-cyan font-label text-xs transition-colors cursor-pointer"
            >
              Sign Out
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
      <div className="w-full sm:max-w-[480px] md:max-w-[560px] flex-1 bg-shell-bg sm:rounded-xl sm:border sm:border-card-border flex flex-col min-h-[calc(100vh-44px)] sm:min-h-[840px] min-w-0">
        <MobileHeader />

        <main className="flex-1 min-w-0 p-3.5 sm:p-md flex flex-col overflow-x-hidden pb-6">
          <div key={location.pathname} className="page-enter flex flex-col gap-md flex-1 min-w-0">
            <Outlet />
          </div>
        </main>

        <MobileBottomNav />
      </div>

      <div className="w-full sm:max-w-[480px] md:max-w-[560px] mt-sm px-3 sm:px-0 pb-[calc(6rem+env(safe-area-inset-bottom))] flex flex-col gap-sm">
        <DevFestBanner compact />
        <GoogleTechFooter compact />
      </div>

      <FloatingVoiceAssistant positionClassName="bottom-[88px] right-4 sm:bottom-6 sm:right-6" />
    </div>
  )
}
