import { useLanguage } from '../hooks/useLanguageContext'

export function LanguageSelector({ className = '' }: { className?: string }) {
  const { language, setLanguage, t } = useLanguage()

  return (
    <div
      className={`inline-flex items-center gap-1 rounded-lg border border-card-border bg-card-bg p-0.5 ${className}`}
      role="group"
      aria-label={t('languageLabel')}
    >
      <button
        type="button"
        onClick={() => setLanguage('en')}
        aria-pressed={language === 'en'}
        className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
          language === 'en'
            ? 'bg-nav-active text-ink-primary'
            : 'text-ink-secondary hover:text-ink-primary'
        }`}
      >
        English
      </button>
      <button
        type="button"
        onClick={() => setLanguage('ur')}
        aria-pressed={language === 'ur'}
        className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
          language === 'ur'
            ? 'bg-nav-active text-ink-primary'
            : 'text-ink-secondary hover:text-ink-primary'
        }`}
      >
        اردو
      </button>
    </div>
  )
}
