import { useLanguage } from '../hooks/useLanguageContext'
import { useVoiceCommands } from '../hooks/useVoiceCommands'
import MaterialIcon from './MaterialIcon'

export function VoiceCommandControl() {
  const { language } = useLanguage()
  const {
    isSupported,
    isListening,
    transcript,
    matchedCommand,
    error,
    startListening,
    stopListening,
  } = useVoiceCommands()

  const startLabel = language === 'ur' ? 'وائس شروع کریں' : 'Start Voice'
  const stopLabel = language === 'ur' ? 'رکیں' : 'Stop Voice'

  return (
    <div className="flex flex-wrap items-center gap-2">
      <button
        type="button"
        disabled={!isSupported}
        onClick={isListening ? stopListening : startListening}
        aria-pressed={isListening}
        title={
          isSupported
            ? isListening
              ? stopLabel
              : startLabel
            : 'Speech recognition unsupported'
        }
        className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
          !isSupported
            ? 'cursor-not-allowed border-card-border bg-card-bg text-ink-muted opacity-60'
            : isListening
              ? 'border-status-rose bg-card-elevated text-status-rose'
              : 'border-card-border bg-card-bg text-ink-primary hover:border-nav-active'
        }`}
      >
        <MaterialIcon name={isListening ? 'mic_off' : 'mic'} className="text-[16px]" />
        <span>{isListening ? stopLabel : startLabel}</span>
      </button>

      {isListening && (
        <span className="text-xs text-status-cyan animate-pulse">
          {language === 'ur' ? 'سن رہا ہے...' : 'Listening...'}
        </span>
      )}

      {transcript && (
        <span className="max-w-[220px] truncate text-xs text-ink-secondary" title={transcript}>
          “{transcript}”
        </span>
      )}

      {matchedCommand && (
        <span className="rounded bg-card-elevated px-2 py-0.5 text-[11px] text-status-cyan">
          {matchedCommand}
        </span>
      )}

      {error && (
        <span role="alert" className="text-xs text-status-rose">
          {error}
        </span>
      )}
    </div>
  )
}
