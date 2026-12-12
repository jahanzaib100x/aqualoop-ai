import { useState, type FormEvent } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import AppButton from '../components/AppButton'
import { DevFestBanner } from '../components/DevFestBanner'
import { GoogleTechFooter } from '../components/GoogleTechFooter'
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

  const demoManager = {
    email: (import.meta.env.VITE_DEMO_MANAGER_EMAIL as string | undefined) ?? '',
    password: (import.meta.env.VITE_DEMO_MANAGER_PASSWORD as string | undefined) ?? '',
  }
  const demoResident = {
    email: (import.meta.env.VITE_DEMO_RESIDENT_EMAIL as string | undefined) ?? '',
    password: (import.meta.env.VITE_DEMO_RESIDENT_PASSWORD as string | undefined) ?? '',
  }
  const managerReady = Boolean(demoManager.email && demoManager.password)
  const residentReady = Boolean(demoResident.email && demoResident.password)

  const fromPath =
    (location.state as { from?: { pathname?: string } } | null)?.from?.pathname || '/'

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    const ok = await signIn(email.trim(), password)
    if (ok) {
      navigate(fromPath, { replace: true })
    }
  }

  const handleDemo = async (creds: { email: string; password: string }) => {
    const ok = await signIn(creds.email, creds.password)
    if (ok) {
      navigate(fromPath, { replace: true })
    }
  }

  const handleContinueSynthetic = () => {
    enterSyntheticPreview()
    navigate('/', { replace: true })
  }

  return (
    <div className="min-h-screen w-full max-w-full overflow-x-clip bg-canvas-bg flex flex-col items-center justify-center gap-5 sm:gap-lg px-3.5 py-5 sm:p-md pb-[calc(1.5rem+env(safe-area-inset-bottom))]">
      <div className="w-full max-w-[440px] rounded-xl bg-shell-bg border border-card-border-strong p-4 sm:p-lg flex flex-col gap-5 sm:gap-lg">
        <header className="flex items-center justify-between gap-md">
          <div className="flex items-center gap-md">
            <div className="relative flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-slate-900/80 p-1.5 ring-1 ring-sky-400/30 shadow-inner">
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle,rgba(186,230,253,0.40)_0%,rgba(15,23,42,0)_72%)]"
              />
              <img
                src="/aqualoop-mark-transparent.png"
                alt="AquaLoop AI"
                className="relative z-10 h-full w-full object-contain"
              />
            </div>
            <div className="flex flex-col">
              <h1 className="font-headline text-headline-md text-ink-primary">{t('appTitle')}</h1>
              <span className="font-mono text-mono-sm text-ink-muted uppercase">
                {t('signInSubtitle')}
              </span>
            </div>
          </div>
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

        <section
          aria-label="1-Click Demo Access"
          className="rounded-lg bg-card-bg border border-nav-active/60 p-md flex flex-col gap-sm"
        >
          <span className="font-mono text-mono-sm text-ink-primary uppercase">
            1-Click Demo Access
          </span>
          <p className="font-body text-body-sm text-ink-secondary">
            Operations Manager for commercial &amp; institutional buildings (hotels, offices,
            universities, mosques, schools, apartments) · Household User for residential homes.
          </p>
          <AppButton
            variant="cta"
            className="w-full min-h-[44px]"
            disabled={authLoading || !isConfigured || !managerReady}
            onClick={() => void handleDemo(demoManager)}
          >
            Enter as Operations Manager (Full Control)
          </AppButton>
          <AppButton
            variant="secondary"
            className="w-full min-h-[44px]"
            disabled={authLoading || !isConfigured || !residentReady}
            onClick={() => void handleDemo(demoResident)}
          >
            Enter as Household User (Read-Only View)
          </AppButton>
          {(!managerReady || !residentReady) && (
            <p className="font-body text-body-sm text-ink-muted">
              Demo accounts are not configured for this build.
            </p>
          )}
        </section>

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
              className="w-full min-h-[44px] rounded-md bg-card-bg border border-card-border px-md py-sm font-body text-base sm:text-body-md text-ink-primary placeholder:text-ink-muted focus:border-nav-active focus:outline-none"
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
              className="w-full min-h-[44px] rounded-md bg-card-bg border border-card-border px-md py-sm font-body text-base sm:text-body-md text-ink-primary placeholder:text-ink-muted focus:border-nav-active focus:outline-none"
            />
          </div>

          <AppButton type="submit" variant="cta" className="w-full min-h-[44px]" disabled={authLoading || !isConfigured}>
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

      <div className="w-full max-w-[680px] flex flex-col gap-sm">
        <DevFestBanner compact />
        <GoogleTechFooter compact />
      </div>
    </div>
  )
}
