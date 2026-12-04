import { Outlet, useNavigate } from 'react-router-dom'
import { LanguageSelector } from '../components/LanguageSelector'
import ReadingGuideModal from '../components/ReadingGuideModal'
import { VoiceCommandControl } from '../components/VoiceCommandControl'
import { useWorkspace } from '../hooks/useWorkspaceContext'
import MobileBottomNav from './MobileBottomNav'
import MobileHeader from './MobileHeader'

export default function MobileLayout() {
  const navigate = useNavigate()
  const {
    setRole,
    environmentSlot,
    setEnvironmentSlot,
    readingGuideOpen,
    setReadingGuideOpen,
  } = useWorkspace()

  const handleSwitchToManagerConsole = () => {
    setRole('manager')
    navigate('/')
  }

  return (
    <div className="min-h-screen w-full bg-canvas-bg flex flex-col items-center sm:px-md sm:py-md lg:py-lg">
      {/* Compact Workspace & Isolated Environment Bar */}
      <div className="w-full sm:max-w-[480px] md:max-w-[560px] px-sm py-xs sm:px-0 sm:pb-sm flex flex-wrap items-center justify-between gap-xs bg-canvas-bg">
        <VoiceCommandControl />
        <LanguageSelector />
        <div
          className="inline-flex items-center rounded-full bg-card-bg border border-card-border p-0.5 gap-0.5"
          role="group"
          aria-label="Isolated data environment"
        >
          <button
            type="button"
            onClick={() => setEnvironmentSlot('simulation')}
            className={`px-sm py-0.5 rounded-full font-mono text-[11px] uppercase transition-colors cursor-pointer ${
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
            className={`px-sm py-0.5 rounded-full font-mono text-[11px] uppercase transition-colors cursor-pointer ${
              environmentSlot === 'real_fixture'
                ? 'bg-pill-warning-bg border border-pill-warning-border text-pill-warning-ink'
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
      </div>

      {/* Responsive Mobile Resident App Shell */}
      <div className="w-full sm:max-w-[480px] md:max-w-[560px] flex-1 bg-shell-bg sm:rounded-xl sm:border sm:border-card-border flex flex-col min-h-[calc(100vh-44px)] sm:min-h-[840px]">
        <MobileHeader />

        <main className="flex-1 p-md flex flex-col gap-md">
          <Outlet />
        </main>

        <MobileBottomNav />
      </div>

      <ReadingGuideModal
        open={readingGuideOpen}
        onClose={() => setReadingGuideOpen(false)}
      />
    </div>
  )
}
