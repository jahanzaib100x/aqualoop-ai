import type { ReactNode } from 'react'
import { Navigate, useLocation, useNavigate } from 'react-router-dom'
import AppButton from './AppButton'
import MaterialIcon from './MaterialIcon'
import { useAuth } from '../hooks/useAuthContext'

type ProtectedRouteProps = {
  children: ReactNode
  managerOnly?: boolean
}

export default function ProtectedRoute({ children, managerOnly = false }: ProtectedRouteProps) {
  const location = useLocation()
  const navigate = useNavigate()
  const {
    isConfigured,
    session,
    activeSite,
    authLoading,
    syntheticPreviewMode,
    signOut,
  } = useAuth()

  // Synthetic offline preview mode remains isolated and accessible without live Supabase login
  if (syntheticPreviewMode || !isConfigured) {
    return <>{children}</>
  }

  if (authLoading) {
    return (
      <div className="min-h-screen w-full bg-canvas-bg flex items-center justify-center p-lg">
        <div className="rounded-xl bg-card-bg border border-card-border p-lg font-mono text-mono-sm text-ink-secondary uppercase">
          Restoring authenticated session…
        </div>
      </div>
    )
  }

  if (!session) {
    return <Navigate to="/login" state={{ from: location }} replace />
  }

  // Enforce Manager-only routes based on actual API membership role
  if (managerOnly && activeSite && activeSite.role !== 'manager') {
    return (
      <div className="min-h-screen w-full bg-canvas-bg flex items-center justify-center p-lg">
        <div className="max-w-md w-full rounded-xl bg-shell-bg border border-status-rose/50 p-lg flex flex-col gap-md">
          <div className="flex items-center gap-sm text-status-rose">
            <MaterialIcon name="lock" className="text-[22px]" />
            <h1 className="font-headline text-headline-sm">403 · Manager Access Required</h1>
          </div>
          <p className="font-body text-body-md text-cta-surface">
            Your account has <strong className="text-ink-primary">resident</strong> (read-only)
            access on <strong className="text-ink-primary">{activeSite.name}</strong>.
          </p>
          <div className="flex flex-wrap gap-sm">
            <AppButton variant="indigo" onClick={() => navigate('/home', { replace: true })}>
              Go to Resident Home
            </AppButton>
            <AppButton variant="secondary" onClick={() => void signOut()}>
              Sign out
            </AppButton>
          </div>
        </div>
      </div>
    )
  }

  return <>{children}</>
}
