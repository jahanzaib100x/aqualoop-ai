import { useVoiceMicMode, type VoiceMicMode } from '../hooks/useVoiceMicMode'
import MaterialIcon from './MaterialIcon'

interface VoiceMicModeCardProps {
  theme?: 'dark' | 'light'
  className?: string
}

const MODE_OPTIONS: {
  id: VoiceMicMode
  title: string
  description: string
  icon: string
}[] = [
  {
    id: 'toggle',
    title: 'Toggle Press',
    description: 'Tap once to start, tap again to send',
    icon: 'touch_app',
  },
  {
    id: 'hold',
    title: 'Hold to Talk',
    description: 'Press and hold to speak, release to send',
    icon: 'mic',
  },
]

export function VoiceMicModeCard({ theme = 'dark', className = '' }: VoiceMicModeCardProps) {
  const { mode, setMode } = useVoiceMicMode()
  const isLight = theme === 'light'

  return (
    <section
      aria-label="Voice Assistant Input Mode"
      className={`${
        isLight
          ? 'rounded-xl border border-slate-200 bg-slate-50/90 p-4 sm:p-5'
          : 'rounded-xl bg-card-bg border border-card-border p-md'
      } flex flex-col gap-3 ${className}`}
    >
      <header className="flex items-start justify-between gap-3">
        <div className="flex flex-col gap-0.5">
          <span
            className={
              isLight
                ? 'font-mono text-[11px] font-semibold tracking-wide text-indigo-600 uppercase'
                : 'font-mono text-mono-sm text-ink-secondary uppercase'
            }
          >
            VOICE ASSISTANT
          </span>
          <h3
            className={
              isLight
                ? 'text-sm sm:text-base font-bold text-slate-900'
                : 'font-headline text-headline-sm text-ink-primary'
            }
          >
            Voice Assistant Input Mode
          </h3>
          <p
            className={
              isLight ? 'text-xs text-slate-600' : 'font-body text-body-sm text-ink-secondary'
            }
          >
            Choose how the floating Gemini Voice Assistant microphone button responds on desktop and
            mobile. Changes apply immediately.
          </p>
        </div>
        <span
          className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border ${
            isLight
              ? 'border-indigo-200 bg-indigo-50 text-indigo-600'
              : 'border-card-border bg-card-elevated text-status-cyan'
          }`}
        >
          <MaterialIcon name="record_voice_over" className="text-[17px]" />
        </span>
      </header>

      <div
        role="radiogroup"
        aria-label="Voice Assistant Input Mode"
        className="grid grid-cols-1 sm:grid-cols-2 gap-2.5"
      >
        {MODE_OPTIONS.map((option) => {
          const isSelected = mode === option.id
          return (
            <button
              key={option.id}
              type="button"
              role="radio"
              aria-checked={isSelected}
              onClick={() => setMode(option.id)}
              className={`flex items-start gap-3 rounded-xl border p-3.5 text-left transition-all cursor-pointer ${
                isLight
                  ? isSelected
                    ? 'border-indigo-500 bg-indigo-50/80 ring-1 ring-indigo-500/30 shadow-2xs'
                    : 'border-slate-200 bg-white hover:border-slate-300'
                  : isSelected
                    ? 'border-status-cyan/75 bg-card-elevated shadow-xs'
                    : 'border-card-border bg-shell-bg/60 hover:border-card-border-strong'
              }`}
            >
              <span
                className={`mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
                  isLight
                    ? isSelected
                      ? 'bg-indigo-600 text-white'
                      : 'bg-slate-100 text-slate-600'
                    : isSelected
                      ? 'bg-nav-active text-ink-primary'
                      : 'bg-card-bg text-ink-secondary'
                }`}
              >
                <MaterialIcon name={option.icon} className="text-[18px]" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={
                      isLight
                        ? 'text-sm font-semibold text-slate-900'
                        : 'font-title text-title-md text-ink-primary'
                    }
                  >
                    {option.title}
                  </span>
                  <span
                    className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                      isSelected
                        ? isLight
                          ? 'border-indigo-600 bg-indigo-600 text-white'
                          : 'border-status-cyan bg-status-cyan text-shell-bg'
                        : isLight
                          ? 'border-slate-300 bg-white'
                          : 'border-card-border-strong bg-transparent'
                    }`}
                  >
                    {isSelected && <MaterialIcon name="check" className="text-[12px]" />}
                  </span>
                </div>
                <p
                  className={`mt-0.5 text-xs ${
                    isLight ? 'text-slate-600' : 'font-body text-body-sm text-cta-surface'
                  }`}
                >
                  {option.description}
                </p>
              </div>
            </button>
          )
        })}
      </div>
    </section>
  )
}
