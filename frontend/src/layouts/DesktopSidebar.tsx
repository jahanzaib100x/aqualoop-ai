import { NavLink } from 'react-router-dom'
import MaterialIcon from '../components/MaterialIcon'
import { useAuth } from '../hooks/useAuthContext'
import { useLanguage } from '../hooks/useLanguageContext'
import { useWorkspace } from '../hooks/useWorkspaceContext'
import type { TranslationKey } from '../i18n/translations'

const NAV_LABEL_KEYS: Record<string, TranslationKey> = {
  '/': 'navOverview',
  '/water-network': 'navWaterNetwork',
  '/supply': 'navSupplyTankers',
  '/ai-operations': 'navAiOperations',
  '/incidents': 'navIncidents',
  '/circular-recovery': 'navCircularRecovery',
  '/reports': 'navReports',
  '/settings': 'navSettings',
}

export interface DesktopNavItem {
  label: string
  breadcrumb: string
  path: string
  icon: string
  managerOnly?: boolean
}

// eslint-disable-next-line react-refresh/only-export-components
export const DESKTOP_NAVIGATION: DesktopNavItem[] = [
  { label: 'Overview', breadcrumb: 'Operations Brief', path: '/', icon: 'dashboard' },
  { label: 'Water Network', breadcrumb: 'Water Network', path: '/water-network', icon: 'waves' },
  {
    label: 'Supply & Tankers',
    breadcrumb: 'Supply & Tankers',
    path: '/supply',
    icon: 'local_shipping',
    managerOnly: true,
  },
  {
    label: 'AI Operations',
    breadcrumb: 'AI Operations',
    path: '/ai-operations',
    icon: 'hub',
    managerOnly: true,
  },
  { label: 'Incidents', breadcrumb: 'Incidents', path: '/incidents', icon: 'warning' },
  {
    label: 'Circular Recovery',
    breadcrumb: 'Circular Recovery',
    path: '/circular-recovery',
    icon: 'recycling',
  },
  { label: 'Reports', breadcrumb: 'Reports', path: '/reports', icon: 'bar_chart' },
  { label: 'How It Works', breadcrumb: 'How It Works', path: '/how-it-works', icon: 'hub' },
  {
    label: 'Settings',
    breadcrumb: 'Settings',
    path: '/settings',
    icon: 'settings',
    managerOnly: true,
  },
]

export default function DesktopSidebar() {
  const { session, activeSite, syntheticPreviewMode } = useAuth()
  const { role } = useWorkspace()
  const { t } = useLanguage()

  const isLive = !syntheticPreviewMode && Boolean(session)
  const effectiveRole = isLive ? (activeSite?.role ?? 'resident') : role

  return (
    <aside className="lg:w-56 shrink-0 bg-sidebar-bg border-b lg:border-b-0 lg:border-r border-card-border p-md flex flex-col justify-between gap-lg">
      <div className="flex flex-col gap-md">
        <div className="flex items-center gap-sm px-sm py-xs">
          <div className="w-8 h-8 rounded-md bg-gradient-to-br from-nav-active to-hero-end flex items-center justify-center shrink-0">
            <MaterialIcon name="waves" className="text-[18px] text-ink-primary" />
          </div>
          <div className="flex flex-col">
            <span className="font-headline text-title-md text-ink-primary">AquaLoop</span>
            <span className="font-mono text-mono-sm text-ink-muted uppercase">CONTROL</span>
          </div>
        </div>

        <div className="flex flex-col gap-xs pt-sm">
          <span className="font-mono text-mono-sm text-ink-muted uppercase px-sm pb-xs">
            WORKSPACE
          </span>
          <nav
            className="flex flex-row lg:flex-col gap-xs overflow-x-auto pb-xs lg:pb-0"
            aria-label="Primary navigation"
          >
            {DESKTOP_NAVIGATION.map((item) => (
              <NavLink
                key={item.path}
                to={item.path}
                end={item.path === '/'}
                className={({ isActive }) =>
                  `flex items-center justify-between gap-sm px-md py-sm rounded-md font-label text-label-md transition-colors duration-150 ease-out shrink-0 ${
                    isActive
                      ? 'bg-gradient-to-r from-nav-active to-hero-start text-ink-primary'
                      : 'text-ink-secondary hover:text-ink-primary hover:bg-card-bg'
                  }`
                }
              >
                <span className="flex items-center gap-sm">
                  <MaterialIcon name={item.icon} className="text-[18px]" />
                  <span>{NAV_LABEL_KEYS[item.path] ? t(NAV_LABEL_KEYS[item.path]) : item.label}</span>
                </span>
                {effectiveRole === 'resident' && item.managerOnly && (
                  <MaterialIcon
                    name="lock"
                    className="text-[14px] text-ink-muted"
                  />
                )}
              </NavLink>
            ))}
          </nav>
        </div>
      </div>

      <div className="hidden lg:flex flex-col gap-xs px-sm pt-md">
        <span className="font-mono text-mono-sm text-ink-muted uppercase">
          {effectiveRole === 'manager' ? 'MANAGER WORKSPACE' : 'RESIDENT READ-ONLY'}
        </span>
        <p className="font-body text-body-sm text-ink-muted">
          {isLive
            ? `Live Cloud Run API · ${activeSite?.mode === 'real' ? 'Physical site' : 'Simulation site'}`
            : 'Offline synthetic preview · no live connection'}
        </p>
      </div>
    </aside>
  )
}
