import { useNavigate } from 'react-router-dom'
import { useAuth } from '../hooks/useAuthContext'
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
    <section
      aria-label={`${sectionName} — Manager Access Only`}
      className="my-6 flex items-center justify-center px-2"
    >
      <div className="w-full max-w-lg overflow-hidden rounded-2xl border border-slate-200 bg-white p-7 text-center shadow-sm">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-indigo-50 text-indigo-700">
          <MaterialIcon name="admin_panel_settings" className="text-[26px]" />
        </div>

        <p className="mt-4 text-xs font-semibold uppercase tracking-wider text-indigo-700">
          {sectionName}
        </p>
        <h2 className="mt-1 text-xl font-bold text-slate-900">
          Manager Access Only
        </h2>
        <p className="mt-2.5 text-sm leading-relaxed text-slate-600 break-words">
          {description ??
            `Hostel managers control ${sectionName}. Resident accounts have read-only access to water availability, tank levels, circular recovery status, incident updates, and reports.`}
        </p>

        {activeSite && (
          <div className="mt-4 inline-flex max-w-full flex-wrap items-center justify-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3.5 py-1.5 text-xs text-slate-700">
            <span className="font-semibold text-slate-900">{activeSite.name}</span>
            <span className="text-slate-400">·</span>
            <span>Resident (Read-Only)</span>
          </div>
        )}

        <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
          <AppButton variant="indigo" onClick={() => navigate('/')}>
            Back to Overview
          </AppButton>
          <AppButton variant="secondary" onClick={() => void handleSwitchAccount()}>
            Switch Account / Sign Out
          </AppButton>
        </div>
      </div>
    </section>
  )
}
