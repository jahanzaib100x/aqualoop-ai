import { useState, type FocusEvent } from 'react'
import { NavLink } from 'react-router-dom'
import MaterialIcon from '../components/MaterialIcon'
import { useAuth } from '../hooks/useAuthContext'
import { useLanguage } from '../hooks/useLanguageContext'
import { useWorkspace } from '../hooks/useWorkspaceContext'
import type { TranslationKey } from '../i18n/translations'

const NAV_LABEL_KEYS: Record<string, TranslationKey> = {
  '/how-it-works': 'navHowItWorks',
  '/impact-meter': 'navImpactMeter',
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
export const SHOWCASE_NAVIGATION: DesktopNavItem[] = [
  { label: 'How It Works', breadcrumb: 'How It Works', path: '/how-it-works', icon: 'play_circle' },
  { label: 'Impact Meter', breadcrumb: 'Impact Meter', path: '/impact-meter', icon: 'eco' },
]

// eslint-disable-next-line react-refresh/only-export-components
export const OPERATIONS_NAVIGATION: DesktopNavItem[] = [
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
  {
    label: 'Settings',
    breadcrumb: 'Settings',
    path: '/settings',
    icon: 'settings',
    managerOnly: true,
  },
]

// eslint-disable-next-line react-refresh/only-export-components
export const DESKTOP_NAVIGATION: DesktopNavItem[] = [
  ...SHOWCASE_NAVIGATION,
  ...OPERATIONS_NAVIGATION,
]

export default function DesktopSidebar() {
  const { session, activeSite, syntheticPreviewMode } = useAuth()
  const { role } = useWorkspace()
  const { t } = useLanguage()

  const [isHovered, setIsHovered] = useState(false)
  const [isKeyboardFocused, setIsKeyboardFocused] = useState(false)
  const isExpanded = isHovered || isKeyboardFocused

  const isLive = !syntheticPreviewMode && Boolean(session)
  const effectiveRole = isLive ? (activeSite?.role ?? 'resident') : role
  const visibleOperationsNav =
    effectiveRole === 'manager'
      ? OPERATIONS_NAVIGATION
      : OPERATIONS_NAVIGATION.filter((item) => !item.managerOnly)

  const handleFocusCapture = (event: FocusEvent<HTMLElement>) => {
    const target = event.target
    if (target instanceof HTMLElement && typeof target.matches === 'function') {
      try {
        if (target.matches(':focus-visible')) {
          setIsKeyboardFocused(true)
        }
      } catch {
        // Ignore unsupported selector environments
      }
    }
  }

  const handleBlurCapture = (event: FocusEvent<HTMLElement>) => {
    const nextFocused = event.relatedTarget as Node | null
    if (!nextFocused || !event.currentTarget.contains(nextFocused)) {
      setIsKeyboardFocused(false)
    }
  }

  const renderNavLink = (item: DesktopNavItem) => {
    const labelText = NAV_LABEL_KEYS[item.path] ? t(NAV_LABEL_KEYS[item.path]) : item.label
    return (
      <NavLink
        key={item.path}
        to={item.path}
        end={item.path === '/'}
        title={labelText}
        onClick={(e) => {
          e.currentTarget.blur()
          setIsKeyboardFocused(false)
        }}
        className={({ isActive }) =>
          `flex items-center gap-3 px-3.5 py-2.5 md:px-[15px] md:py-2.5 min-h-[44px] md:min-h-[40px] rounded-lg md:rounded-md font-label text-xs md:text-label-md transition-colors duration-150 ease-out shrink-0 overflow-hidden focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/75 ${
            isActive
              ? 'bg-gradient-to-r from-nav-active to-hero-start text-ink-primary shadow-xs'
              : 'text-ink-secondary hover:text-ink-primary hover:bg-card-bg'
          }`
        }
      >
        <MaterialIcon name={item.icon} className="text-[18px] shrink-0" />
        <span
          className={`whitespace-nowrap transition-opacity duration-200 ${
            isExpanded ? 'md:opacity-100' : 'md:opacity-0 md:pointer-events-none'
          }`}
        >
          {labelText}
        </span>
      </NavLink>
    )
  }

  return (
    <aside
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      onFocusCapture={handleFocusCapture}
      onBlurCapture={handleBlurCapture}
      className={`w-full ${
        isExpanded ? 'md:w-64' : 'md:w-[72px]'
      } shrink-0 bg-sidebar-bg border-b md:border-b-0 md:border-r border-card-border p-3 md:px-3 md:py-4 flex flex-col justify-between gap-3 md:gap-lg min-w-0 overflow-hidden transition-[width] duration-200 ease-out`}
    >
      <div className="flex flex-col gap-md min-w-0">
        <div className="flex items-center gap-3 px-1.5 py-xs overflow-hidden">
          <div className="relative flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-slate-900/80 p-1.5 ring-1 ring-sky-400/25 shadow-inner">
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle,rgba(186,230,253,0.35)_0%,rgba(15,23,42,0)_72%)]"
            />
            <img
              src="/aqualoop-mark-transparent.png"
              alt="AquaLoop AI"
              className="relative z-10 h-full w-full object-contain"
            />
          </div>
          <div
            className={`flex flex-col min-w-0 whitespace-nowrap transition-opacity duration-200 ${
              isExpanded ? 'md:opacity-100' : 'md:opacity-0 md:pointer-events-none'
            }`}
          >
            <span className="font-headline text-title-md text-ink-primary">AquaLoop</span>
            <span className="font-sans text-xs font-medium tracking-normal text-ink-muted">
              Control
            </span>
          </div>
        </div>

        <nav
          className="no-scrollbar flex flex-row md:flex-col gap-1.5 md:gap-xs overflow-x-auto md:overflow-x-hidden pb-0.5 md:pb-0 pt-xs"
          aria-label="Primary navigation"
        >
          {/* Top Showcase Group */}
          <span
            className={`hidden md:block whitespace-nowrap overflow-hidden font-sans text-[11px] font-medium tracking-normal text-ink-muted px-3 pb-xs transition-opacity duration-200 ${
              isExpanded ? 'md:opacity-100' : 'md:opacity-0 md:pointer-events-none'
            }`}
          >
            Explore
          </span>
          {SHOWCASE_NAVIGATION.map(renderNavLink)}

          {/* Subtle Visual Divider */}
          <div
            role="separator"
            className="hidden md:block my-2 border-t border-card-border/70"
          />
          <div
            aria-hidden="true"
            className="md:hidden w-px self-stretch my-1 mx-0.5 bg-card-border/70 shrink-0"
          />

          {/* Main Operations Group */}
          <span
            className={`hidden md:block whitespace-nowrap overflow-hidden font-sans text-[11px] font-medium tracking-normal text-ink-muted px-3 pb-xs transition-opacity duration-200 ${
              isExpanded ? 'md:opacity-100' : 'md:opacity-0 md:pointer-events-none'
            }`}
          >
            Operations
          </span>
          {visibleOperationsNav.map(renderNavLink)}
        </nav>
      </div>

      <div
        className={`hidden md:flex flex-col gap-xs px-2 pt-md border-t border-card-border/50 overflow-hidden whitespace-nowrap transition-opacity duration-200 ${
          isExpanded ? 'md:opacity-100' : 'md:opacity-0 md:pointer-events-none'
        }`}
      >
        <span className="font-sans text-xs font-medium tracking-normal text-ink-secondary truncate">
          {effectiveRole === 'manager' ? 'Operations Manager Workspace' : 'Household User · Read-Only'}
        </span>
        <p className="font-body text-body-sm text-ink-muted truncate">
          {isLive
            ? `Live Cloud Run API · ${activeSite?.mode === 'real' ? 'Physical site' : 'Simulation site'}`
            : 'Offline synthetic preview · no live connection'}
        </p>
      </div>
    </aside>
  )
}
