import { lazy, Suspense, useEffect } from 'react'
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import ProtectedRoute from './components/ProtectedRoute'
import { AuthProvider } from './hooks/useAuthContext'
import { LanguageProvider } from './hooks/useLanguageContext'
import { WorkspaceProvider } from './hooks/useWorkspaceContext'
import DesktopLayout from './layouts/DesktopLayout'
import MobileLayout from './layouts/MobileLayout'
import { hasPendingSectionVoiceAction, scrollPageToTop } from './utils/voiceActions'

const LoginPage = lazy(() => import('./pages/LoginPage'))

// Lazy-loaded Desktop Screens (AquaLoop Control)
const OverviewPage = lazy(() => import('./pages/desktop/OverviewPage'))
const WaterNetworkPage = lazy(() => import('./pages/desktop/WaterNetworkPage'))
const SupplyTankersPage = lazy(() => import('./pages/desktop/SupplyTankersPage'))
const AiOperationsPage = lazy(() => import('./pages/desktop/AiOperationsPage'))
const IncidentsPage = lazy(() => import('./pages/desktop/IncidentsPage'))
const CircularRecoveryPage = lazy(() => import('./pages/desktop/CircularRecoveryPage'))
const ReportsPage = lazy(() => import('./pages/desktop/ReportsPage'))
const SettingsPage = lazy(() => import('./pages/desktop/SettingsPage'))
const HowItWorksPage = lazy(() => import('./pages/desktop/HowItWorksPage'))
const ImpactMeterPage = lazy(() => import('./pages/desktop/ImpactMeterPage'))

// Lazy-loaded Mobile Resident Screens (AquaLoop Home)
const MobileHomePage = lazy(() => import('./pages/mobile/MobileHomePage'))
const MobileWaterPage = lazy(() => import('./pages/mobile/MobileWaterPage'))
const MobileUpdatesPage = lazy(() => import('./pages/mobile/MobileUpdatesPage'))
const MobileProfilePage = lazy(() => import('./pages/mobile/MobileProfilePage'))

function ScrollToTopOnRouteChange() {
  const { pathname } = useLocation()

  useEffect(() => {
    if (hasPendingSectionVoiceAction()) {
      return
    }
    scrollPageToTop()
  }, [pathname])

  return null
}

function RouteFallback() {
  return (
    <div className="rounded-xl bg-card-bg border border-card-border p-lg font-sans text-sm font-medium tracking-normal text-ink-secondary">
      Loading view…
    </div>
  )
}

export default function App() {
  return (
    <LanguageProvider>
      <AuthProvider>
        <WorkspaceProvider>
        <BrowserRouter>
          <ScrollToTopOnRouteChange />
          <Suspense fallback={<RouteFallback />}>
            <Routes>
              <Route path="/login" element={<LoginPage />} />

              {/* AquaLoop Home — Read-Only Mobile Resident Experience (4 Screens) */}
              <Route
                path="/home"
                element={
                  <ProtectedRoute>
                    <MobileLayout />
                  </ProtectedRoute>
                }
              >
                <Route index element={<MobileHomePage />} />
                <Route path="water" element={<MobileWaterPage />} />
                <Route path="updates" element={<MobileUpdatesPage />} />
                <Route path="how-it-works" element={<HowItWorksPage />} />
                <Route path="impact-meter" element={<ImpactMeterPage />} />
                <Route path="profile" element={<MobileProfilePage />} />
              </Route>
              <Route path="/mobile" element={<Navigate to="/home" replace />} />

              {/* AquaLoop Control — Desktop Operations Console (8 Screens) */}
              <Route
                element={
                  <ProtectedRoute>
                    <DesktopLayout />
                  </ProtectedRoute>
                }
              >
                <Route path="/" element={<OverviewPage />} />
                <Route path="/overview" element={<Navigate to="/" replace />} />
                <Route path="/water-network" element={<WaterNetworkPage />} />
                <Route
                  path="/supply"
                  element={
                    <ProtectedRoute managerOnly>
                      <SupplyTankersPage />
                    </ProtectedRoute>
                  }
                />
                <Route path="/supply-tankers" element={<Navigate to="/supply" replace />} />
                <Route
                  path="/ai-operations"
                  element={
                    <ProtectedRoute managerOnly>
                      <AiOperationsPage />
                    </ProtectedRoute>
                  }
                />
                <Route path="/incidents" element={<IncidentsPage />} />
                <Route path="/circular-recovery" element={<CircularRecoveryPage />} />
                <Route path="/reports" element={<ReportsPage />} />
                <Route path="/how-it-works" element={<HowItWorksPage />} />
                <Route path="/impact-meter" element={<ImpactMeterPage />} />
                <Route
                  path="/settings"
                  element={
                    <ProtectedRoute managerOnly>
                      <SettingsPage />
                    </ProtectedRoute>
                  }
                />
                <Route path="*" element={<Navigate to="/" replace />} />
              </Route>
            </Routes>
          </Suspense>
        </BrowserRouter>
      </WorkspaceProvider>
    </AuthProvider>
    </LanguageProvider>
  )
}
