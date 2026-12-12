import type { PumpStateOut, TankStateOut } from '../types/api'
import { humanizeLabel } from '../utils/humanize'
import MaterialIcon from './MaterialIcon'
import StatusBadge from './StatusBadge'

interface CircularFlowBannerProps {
  tanks: TankStateOut[]
  pumps: PumpStateOut[]
  verifiedRecoveredLiters?: number | null
  mode?: 'real' | 'simulation'
}

function formatLiters(value: number): string {
  const rounded = Math.round(value * 100) / 100
  return `${rounded.toLocaleString('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: Number.isInteger(rounded) ? 0 : 1,
  })} L`
}

function calcPercent(tank: TankStateOut | undefined): number | null {
  if (
    !tank ||
    tank.current_liters === null ||
    tank.sensor_health === 'invalid' ||
    tank.sensor_health === 'disconnected' ||
    tank.capacity_liters <= 0
  ) {
    return null
  }
  return Math.max(0, Math.min(100, Math.round((Number(tank.current_liters) / tank.capacity_liters) * 100)))
}

export function CircularFlowBanner({
  tanks,
  pumps,
  verifiedRecoveredLiters = null,
  mode = 'simulation',
}: CircularFlowBannerProps) {
  const recoveryPump =
    pumps.find((p) => p.pump_role === 'recovery') ?? pumps[0] ?? null

  const greyTank =
    (recoveryPump?.source_tank_id
      ? tanks.find((t) => t.id === recoveryPump.source_tank_id)
      : undefined) ?? tanks.find((t) => t.kind === 'grey')

  const recoveredTank =
    (recoveryPump?.destination_tank_id
      ? tanks.find((t) => t.id === recoveryPump.destination_tank_id)
      : undefined) ?? tanks.find((t) => t.kind === 'recovered')

  if (!greyTank && !recoveredTank) {
    return null
  }

  const greyPercent = calcPercent(greyTank)
  const recoveredPercent = calcPercent(recoveredTank)

  const isLocked = Boolean(recoveryPump?.locked)
  const isRunning = recoveryPump?.status === 'on' && !isLocked
  const isFlowing = !isLocked

  const flowStatusBadge = isLocked
    ? { status: 'critical' as const, label: 'Safety Lock Active' }
    : isRunning
      ? { status: 'normal' as const, label: 'Actively Recycling' }
      : { status: 'cyan' as const, label: 'Circular V2 Loop Ready' }

  return (
    <div
      aria-label="Circular V2 Water Flow"
      className="rounded-2xl border border-teal-200/90 bg-gradient-to-r from-slate-50 via-teal-50/50 to-emerald-50/70 p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-teal-600/10 text-teal-700">
            <MaterialIcon name="recycling" className="text-[20px]" />
          </span>
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              Circular V2 Greywater Recovery Flow
            </h3>
            <p className="text-xs text-slate-600">
              Non-potable water recycling loop · Strictly isolated from drinking water
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <StatusBadge
            status={mode === 'real' ? 'normal' : 'simulated'}
            label={mode === 'real' ? 'Real Hardware' : 'Simulated'}
            className={
              mode === 'real'
                ? 'bg-emerald-50 border-emerald-200/90 text-emerald-700'
                : 'bg-slate-100/90 border-slate-200/90 text-slate-700'
            }
          />
          <StatusBadge
            status={flowStatusBadge.status}
            label={flowStatusBadge.label}
            className={
              isLocked
                ? 'bg-rose-50 border-rose-200 text-rose-700'
                : isRunning
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                  : 'bg-sky-50 border-sky-200 text-sky-700'
            }
          />
        </div>
      </div>

      {/* Tank -> Animated Flowing Water Pipe -> Tank */}
      <div className="mt-4 grid grid-cols-1 items-center gap-3 sm:grid-cols-[1fr_minmax(150px,220px)_1fr]">
        {/* Greywater Tank Node */}
        <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-2xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Source · Greywater
            </span>
            {greyPercent !== null && (
              <span className="text-xs font-bold text-teal-700 tabular-nums">
                {greyPercent}%
              </span>
            )}
          </div>
          <p className="mt-1 truncate text-sm font-bold text-slate-900">
            {greyTank?.name ?? 'Greywater Tank'}
          </p>
          {greyTank && greyPercent !== null ? (
            <>
              <div className="mt-2 h-3 w-full overflow-hidden rounded-full border border-slate-200 bg-slate-100">
                <div
                  style={{ width: `${Math.max(greyPercent, greyPercent > 0 ? 5 : 0)}%` }}
                  className="water-surface-shimmer h-full rounded-full bg-gradient-to-r from-slate-600 via-teal-600 to-teal-400 transition-all duration-700 ease-out"
                />
              </div>
              <p className="mt-1.5 text-xs font-medium text-slate-600 tabular-nums">
                {formatLiters(Number(greyTank.current_liters))} / {formatLiters(greyTank.capacity_liters)}
              </p>
            </>
          ) : (
            <p className="mt-2 text-xs font-medium text-slate-500">
              Reading unavailable
              {greyTank ? ` · Cap ${formatLiters(greyTank.capacity_liters)}` : ''}
            </p>
          )}
        </div>

        {/* Animated Flowing Water Connector */}
        <div className="flex flex-col items-center justify-center px-2 py-1">
          <div className="relative flex w-full items-center justify-center">
            <svg
              viewBox="0 0 180 34"
              className="h-9 w-full max-w-[200px]"
              aria-hidden="true"
            >
              {/* Pipe background */}
              <path
                d="M 8 17 L 164 17"
                fill="none"
                stroke={isLocked ? '#fecdd3' : '#ccfbf1'}
                strokeWidth="10"
                strokeLinecap="round"
              />
              {/* Animated flowing water stream */}
              <path
                d="M 8 17 L 164 17"
                fill="none"
                stroke={isLocked ? '#e11d48' : isRunning ? '#059669' : '#0ea5e9'}
                strokeWidth="4"
                strokeLinecap="round"
                className={
                  isLocked
                    ? ''
                    : isRunning
                      ? 'circular-flow-dash-fast'
                      : 'circular-flow-dash'
                }
                strokeDasharray={isLocked ? '4 6' : undefined}
              />
              {/* Arrow head pointing to Recovered Tank */}
              <polygon
                points="160,10 174,17 160,24"
                fill={isLocked ? '#e11d48' : isRunning ? '#059669' : '#0284c7'}
              />
            </svg>
          </div>
          <span
            className={`mt-0.5 text-center text-[11px] font-semibold ${
              isLocked ? 'text-rose-700' : isRunning ? 'text-emerald-700' : 'text-teal-800'
            }`}
          >
            {isLocked
              ? `Paused · ${humanizeLabel(recoveryPump?.lock_reason, 'Safety Lock')}`
              : isRunning
                ? `${recoveryPump?.name ?? 'Recovery Pump'} Active`
                : isFlowing && verifiedRecoveredLiters && verifiedRecoveredLiters > 0
                  ? `${formatLiters(verifiedRecoveredLiters)} Verified Recovered`
                  : recoveryPump
                    ? `${recoveryPump.name} · Filtration Loop`
                    : 'Filtration & Recovery Loop'}
          </span>
        </div>

        {/* Recovered Non-Potable Tank Node */}
        <div className="rounded-xl border border-emerald-200/90 bg-white p-3.5 shadow-2xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-wide text-emerald-700">
              Destination · Non-Potable
            </span>
            {recoveredPercent !== null && (
              <span className="text-xs font-bold text-emerald-700 tabular-nums">
                {recoveredPercent}%
              </span>
            )}
          </div>
          <p className="mt-1 truncate text-sm font-bold text-slate-900">
            {recoveredTank?.name ?? 'Recovered Non-Potable Tank'}
          </p>
          {recoveredTank && recoveredPercent !== null ? (
            <>
              <div className="mt-2 h-3 w-full overflow-hidden rounded-full border border-emerald-200 bg-emerald-100/70">
                <div
                  style={{ width: `${Math.max(recoveredPercent, recoveredPercent > 0 ? 5 : 0)}%` }}
                  className="water-surface-shimmer h-full rounded-full bg-gradient-to-r from-emerald-600 via-emerald-500 to-teal-400 transition-all duration-700 ease-out"
                />
              </div>
              <p className="mt-1.5 text-xs font-medium text-slate-600 tabular-nums">
                {formatLiters(Number(recoveredTank.current_liters))} /{' '}
                {formatLiters(recoveredTank.capacity_liters)}
              </p>
            </>
          ) : (
            <p className="mt-2 text-xs font-medium text-slate-500">
              Reading unavailable
              {recoveredTank ? ` · Cap ${formatLiters(recoveredTank.capacity_liters)}` : ''}
            </p>
          )}
        </div>
      </div>
    </div>
  )
}
