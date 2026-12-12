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
export const MOBILE_NAVIGATION: MobileNavItem[] = [
  { label: 'Home', path: '/home', icon: 'home', end: true },
  { label: 'Water', path: '/home/water', icon: 'water_drop' },
  { label: 'Updates', path: '/home/updates', icon: 'notifications' },
  { label: 'Guide', path: '/home/how-it-works', icon: 'play_circle' },
  { label: 'Profile', path: '/home/profile', icon: 'person' },
]

export default function MobileBottomNav() {
  const { t } = useLanguage()
  return (
    <nav
      className="sticky bottom-0 z-20 bg-sidebar-bg/95 backdrop-blur-xs border-t border-card-border px-xs py-xs grid grid-cols-5 gap-xs"
      aria-label="Mobile navigation"
    >
      {MOBILE_NAVIGATION.map((item) => (
        <NavLink
          key={item.path}
          to={item.path}
          end={item.end}
          className={({ isActive }) =>
            `flex flex-col items-center justify-center gap-xs py-xs rounded-md transition-colors duration-150 ease-out ${
              isActive
                ? 'bg-gradient-to-r from-nav-active to-hero-start text-ink-primary'
                : 'text-ink-secondary hover:text-ink-primary hover:bg-card-bg/60'
            }`
          }
        >
          <MaterialIcon name={item.icon} className="text-[20px]" />
          <span className="font-label text-label-md">
            {MOBILE_LABEL_KEYS[item.path] ? t(MOBILE_LABEL_KEYS[item.path]) : item.label}
          </span>
        </NavLink>
      ))}
    </nav>
  )
}
