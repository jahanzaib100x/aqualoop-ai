import { useState, type FormEvent } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import AppButton from '../components/AppButton'
import { LanguageSelector } from '../components/LanguageSelector'
import MaterialIcon from '../components/MaterialIcon'
import { useAuth } from '../hooks/useAuthContext'
import { useLanguage } from '../hooks/useLanguageContext'

export default function LoginPage() {
  const navigate = useNavigate()
  const location = useLocation()
  const {
    isConfigured,
    authLoading,
    authError,
    sessionExpired,
    signIn,
    enterSyntheticPreview,
  } = useAuth()

  const { t } = useLanguage()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')

  const fromPath =
    (location.state as { from?: { pathname?: string } } | null)?.from?.pathname || '/'

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    const ok = await signIn(email.trim(), password)
    if (ok) {
      navigate(fromPath, { replace: true })
    }
  }

  const handleContinueSynthetic = () => {
    enterSyntheticPreview()
    navigate('/', { replace: true })
  }

  return (
    <div className="min-h-screen w-full bg-canvas-bg flex items-center justify-center p-md">
      <div className="w-full max-w-[440px] rounded-xl bg-shell-bg border border-card-border-strong p-lg flex flex-col gap-lg">
        <header className="flex items-center justify-between gap-md">
          <div className="flex items-center gap-md">
            <div className="w-10 h-10 rounded-md bg-gradient-to-br from-nav-active to-hero-end flex items-center justify-center shrink-0">
              <MaterialIcon name="waves" className="text-[22px] text-ink-primary" />
            </div>
            <div className="flex flex-col">
              <h1 className="font-headline text-headline-md text-ink-primary">{t('appTitle')}</h1>
              <span className="font-mono text-mono-sm text-ink-muted uppercase">
                {t('signInSubtitle')}
              </span>
            </div>
          </div>
          <LanguageSelector />
        </header>

        {sessionExpired && (
          <div
            role="alert"
            className="rounded-lg bg-pill-warning-bg border border-pill-warning-border p-md font-body text-body-md text-pill-warning-ink"
          >
            Your session expired. Please sign in again to continue.
          </div>
        )}

        {authError && !sessionExpired && (
          <div
            role="alert"
            className="rounded-lg bg-card-elevated border border-status-rose/50 p-md font-body text-body-md text-status-rose"
          >
            {authError}
          </div>
        )}

        {!isConfigured && (
          <div className="rounded-lg bg-card-bg border border-card-border p-md flex flex-col gap-xs">
            <span className="font-mono text-mono-sm text-status-amber uppercase">
              SUPABASE ENV NOT CONFIGURED
            </span>
            <p className="font-body text-body-sm text-cta-surface">
              Set <code className="text-ink-primary">VITE_SUPABASE_URL</code> and{' '}
              <code className="text-ink-primary">VITE_SUPABASE_PUBLISHABLE_KEY</code> in{' '}
              <code className="text-ink-primary">frontend/.env.local</code> to sign in to the live
              API, or continue in isolated synthetic preview mode.
            </p>
          </div>
        )}

        <form onSubmit={handleSubmit} className="flex flex-col gap-md">
          <div className="flex flex-col gap-xs">
            <label htmlFor="login-email" className="font-mono text-mono-sm text-ink-secondary uppercase">
              EMAIL
            </label>
            <input
              id="login-email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="manager@aqualoop.local"
              className="w-full rounded-md bg-card-bg border border-card-border px-md py-sm font-body text-body-md text-ink-primary placeholder:text-ink-muted focus:border-nav-active focus:outline-none"
            />
          </div>

          <div className="flex flex-col gap-xs">
            <label
              htmlFor="login-password"
              className="font-mono text-mono-sm text-ink-secondary uppercase"
            >
              PASSWORD
            </label>
            <input
              id="login-password"
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className="w-full rounded-md bg-card-bg border border-card-border px-md py-sm font-body text-body-md text-ink-primary placeholder:text-ink-muted focus:border-nav-active focus:outline-none"
            />
          </div>

          <AppButton type="submit" variant="cta" className="w-full" disabled={authLoading || !isConfigured}>
            {authLoading ? 'Signing in…' : 'Sign in with Supabase'}
          </AppButton>
        </form>

        <div className="pt-md border-t border-card-border flex flex-col gap-sm">
          <AppButton variant="secondary" className="w-full" onClick={handleContinueSynthetic}>
            Offline UI Preview (Synthetic Mock Data Only)
          </AppButton>
          <p className="font-body text-body-sm text-ink-muted text-center">
            Offline preview uses hardcoded fixtures only and does not connect to the live API or hardware. Sign in above for live production operations.
          </p>
        </div>
      </div>
    </div>
  )
}
