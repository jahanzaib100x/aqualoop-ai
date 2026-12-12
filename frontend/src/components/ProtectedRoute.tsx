import type { ReactNode } from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import { useAuth } from '../hooks/useAuthContext'
import { ManagerAccessOnlyCard } from './ManagerAccessOnlyCard'

type ProtectedRouteProps = {
  children: ReactNode
  managerOnly?: boolean
}

function resolveSectionName(pathname: string): string {
  if (pathname.startsWith('/ai-operations')) return 'AI Operations'
  if (pathname.startsWith('/settings')) return 'Settings'
  if (pathname.startsWith('/supply')) return 'Supply & Tankers'
  return 'Operations Manager Controls'
}

export default function ProtectedRoute({ children, managerOnly = false }: ProtectedRouteProps) {
  const location = useLocation()
  const {
    isConfigured,
    session,
    activeSite,
    authLoading,
    syntheticPreviewMode,
  } = useAuth()

  // Synthetic offline preview mode remains isolated and accessible without live Supabase login
  if (syntheticPreviewMode || !isConfigured) {
    return <>{children}</>
  }

  if (authLoading) {
    return (
      <div className="min-h-screen w-full bg-canvas-bg flex items-center justify-center p-lg">
        <div className="rounded-xl bg-card-bg border border-card-border p-lg font-sans text-sm font-medium tracking-normal text-ink-secondary">
          Restoring authenticated session…
        </div>
      </div>
    )
  }

  if (!session) {
    return <Navigate to="/login" state={{ from: location }} replace />
  }

  // Enforce Manager-only routes with a clean, centered info card (no raw 403 error)
  if (managerOnly && activeSite && activeSite.role !== 'manager') {
    const sectionName = resolveSectionName(location.pathname)
    return (
      <ManagerAccessOnlyCard
        sectionName={sectionName}
        description={`Operations Managers control ${sectionName}. Your account currently has Household User read-only access for monitoring water availability, tank levels, circular recovery, incidents, and reports.`}
      />
    )
  }

  return <>{children}</>
}
