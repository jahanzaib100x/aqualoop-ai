import { NavLink } from 'react-router-dom'
import MaterialIcon from '../components/MaterialIcon'
import { useLanguage } from '../hooks/useLanguageContext'
import type { TranslationKey } from '../i18n/translations'

const MOBILE_LABEL_KEYS: Record<string, TranslationKey> = {
  '/home': 'navHome',
  '/home/water': 'navWater',
  '/home/updates': 'navUpdates',
  '/home/profile': 'navProfile',
}

export interface MobileNavItem {
  label: string
  path: string
  icon: string
  end?: boolean
}

// eslint-disable-next-line react-refresh/only-export-components
export const MOBILE_SHOWCASE_NAVIGATION: MobileNavItem[] = [
  { label: 'Guide', path: '/home/how-it-works', icon: 'play_circle' },
  { label: 'Impact', path: '/home/impact-meter', icon: 'eco' },
]

// eslint-disable-next-line react-refresh/only-export-components
export const MOBILE_OPERATIONS_NAVIGATION: MobileNavItem[] = [
  { label: 'Home', path: '/home', icon: 'home', end: true },
  { label: 'Water', path: '/home/water', icon: 'water_drop' },
  { label: 'Updates', path: '/home/updates', icon: 'notifications' },
  { label: 'Profile', path: '/home/profile', icon: 'person' },
]

// eslint-disable-next-line react-refresh/only-export-components
export const MOBILE_NAVIGATION: MobileNavItem[] = [
  ...MOBILE_SHOWCASE_NAVIGATION,
  ...MOBILE_OPERATIONS_NAVIGATION,
]

export default function MobileBottomNav() {
  const { t } = useLanguage()

  const renderItem = (item: MobileNavItem) => (
    <NavLink
      key={item.path}
      to={item.path}
      end={item.end}
      className={({ isActive }) =>
        `flex-1 min-w-0 min-h-[48px] flex flex-col items-center justify-center gap-0.5 py-1.5 px-1 rounded-lg transition-colors duration-150 ease-out ${
          isActive
            ? 'bg-gradient-to-r from-nav-active to-hero-start text-ink-primary shadow-xs'
            : 'text-ink-secondary hover:text-ink-primary hover:bg-card-bg/60'
        }`
      }
    >
      <MaterialIcon name={item.icon} className="text-[20px]" />
      <span className="font-sans text-[10.5px] font-medium tracking-normal truncate max-w-full">
        {MOBILE_LABEL_KEYS[item.path] ? t(MOBILE_LABEL_KEYS[item.path]) : item.label}
      </span>
    </NavLink>
  )

  return (
    <nav
      className="sticky bottom-0 z-20 bg-sidebar-bg/95 backdrop-blur-xs border-t border-card-border px-1.5 pt-1.5 pb-[max(0.5rem,env(safe-area-inset-bottom))] flex items-center gap-1"
      aria-label="Mobile navigation"
    >
      <div className="flex items-center gap-1 flex-[2]">
        {MOBILE_SHOWCASE_NAVIGATION.map(renderItem)}
      </div>
      <div aria-hidden="true" className="w-px h-7 bg-card-border/75 mx-0.5 shrink-0" />
      <div className="flex items-center gap-1 flex-[4]">
        {MOBILE_OPERATIONS_NAVIGATION.map(renderItem)}
      </div>
    </nav>
  )
}
