/* eslint-disable react-refresh/only-export-components */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react'
import {
  type AppLanguage,
  TRANSLATIONS,
  type TranslationKey,
} from '../i18n/translations'

const STORAGE_KEY = 'aqualoop_lang'

interface LanguageContextValue {
  language: AppLanguage
  isRtl: boolean
  setLanguage: (lang: AppLanguage) => void
  toggleLanguage: () => void
  t: (key: TranslationKey) => string
}

const LanguageContext = createContext<LanguageContextValue | null>(null)

function getInitialLanguage(): AppLanguage {
  try {
    const saved = localStorage.getItem(STORAGE_KEY)
    if (saved === 'ur' || saved === 'en') return saved
  } catch {
    // Ignore storage errors
  }
  return 'en'
}

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [language, setLanguageState] = useState<AppLanguage>(getInitialLanguage)

  useEffect(() => {
    document.documentElement.lang = language
    document.documentElement.dir = language === 'ur' ? 'rtl' : 'ltr'
    try {
      localStorage.setItem(STORAGE_KEY, language)
    } catch {
      // Ignore storage errors
    }
  }, [language])

  const setLanguage = useCallback((lang: AppLanguage) => {
    setLanguageState(lang)
  }, [])

  const toggleLanguage = useCallback(() => {
    setLanguageState((prev) => (prev === 'en' ? 'ur' : 'en'))
  }, [])

  const t = useCallback(
    (key: TranslationKey): string => TRANSLATIONS[language][key],
    [language],
  )

  return (
    <LanguageContext.Provider
      value={{
        language,
        isRtl: language === 'ur',
        setLanguage,
        toggleLanguage,
        t,
      }}
    >
      {children}
    </LanguageContext.Provider>
  )
}

export function useLanguage(): LanguageContextValue {
  const ctx = useContext(LanguageContext)
  if (!ctx) {
    throw new Error('useLanguage must be used within a LanguageProvider')
  }
  return ctx
}
