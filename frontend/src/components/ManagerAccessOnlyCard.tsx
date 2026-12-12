import { useNavigate } from 'react-router-dom'
import { useAuth } from '../hooks/useAuthContext'
import { getSiteDisplayLabel } from '../utils/siteSelection'
import AppButton from './AppButton'
import MaterialIcon from './MaterialIcon'

interface ManagerAccessOnlyCardProps {
  sectionName: string
  description?: string
}

export function ManagerAccessOnlyCard({
  sectionName,
  description,
}: ManagerAccessOnlyCardProps) {
  const navigate = useNavigate()
  const { activeSite, signOut } = useAuth()

  const handleSwitchAccount = async () => {
    navigate('/login', { replace: true, state: null })
    await signOut()
  }

  return (
    <div
      aria-label={`${sectionName} — Operations Manager Access Only`}
      className="w-full min-w-0 flex-1 col-span-full flex justify-center items-center py-12 px-4"
    >
      {/* Use explicit 32rem (standard max-w-lg) because @theme --spacing-lg (24px) overrides max-w-lg in Tailwind v4 */}
      <div className="w-full max-w-[32rem] mx-auto rounded-2xl border border-slate-200 bg-white p-7 sm:p-8 text-center shadow-sm">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-indigo-50 text-indigo-700">
          <MaterialIcon name="admin_panel_settings" className="text-[26px]" />
        </div>

        <p className="mt-4 text-xs font-semibold uppercase tracking-wider text-indigo-700">
          {sectionName}
        </p>
        <h2 className="mt-1.5 text-xl font-bold text-slate-900">
          Operations Manager Access Only
        </h2>
        <p className="mt-3 text-sm leading-relaxed text-slate-600">
          {description ??
            `Operations Managers control ${sectionName} across commercial and institutional sites. Household User accounts have read-only access to water availability, tank levels, circular recovery status, incident updates, and reports.`}
        </p>

        {activeSite && (
          <div className="mt-5 inline-flex max-w-full flex-wrap items-center justify-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-4 py-1.5 text-xs text-slate-700">
            <span className="font-semibold text-slate-900">
              {getSiteDisplayLabel(activeSite)}
            </span>
            <span className="text-slate-400">·</span>
            <span>Household User (Read-Only)</span>
          </div>
        )}

        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <AppButton variant="indigo" onClick={() => navigate('/')}>
            Back to Overview
          </AppButton>
          <AppButton variant="secondary" onClick={() => void handleSwitchAccount()}>
            Switch Account / Sign Out
          </AppButton>
        </div>
      </div>
    </div>
  )
}
