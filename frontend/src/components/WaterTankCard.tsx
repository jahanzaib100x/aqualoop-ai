import type { TankStateOut } from '../types/api'
import { humanizeLabel } from '../utils/humanize'
import { formatPktTime } from '../utils/time'
import StatusBadge from './StatusBadge'

interface WaterTankCardProps {
  tank: TankStateOut
  compact?: boolean
}

function formatLiters(value: number): string {
  const rounded = Math.round(value * 100) / 100
  return rounded.toLocaleString('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: Number.isInteger(rounded) ? 0 : 1,
  })
}

const TANK_THEME: Record<
  TankStateOut['kind'],
  {
    fillGradient: string
    trackBg: string
    accentText: string
    chipBg: string
  }
> = {
  fresh: {
    fillGradient: 'from-sky-600 via-sky-500 to-cyan-400',
    trackBg: 'bg-sky-100/80 border-sky-200/80',
    accentText: 'text-sky-700',
    chipBg: 'bg-sky-50 text-sky-800 border-sky-200',
  },
  grey: {
    fillGradient: 'from-slate-600 via-teal-600 to-teal-400',
    trackBg: 'bg-slate-100 border-slate-200',
    accentText: 'text-teal-700',
    chipBg: 'bg-slate-100 text-slate-700 border-slate-200',
  },
  recovered: {
    fillGradient: 'from-emerald-600 via-emerald-500 to-teal-400',
    trackBg: 'bg-emerald-100/70 border-emerald-200/80',
    accentText: 'text-emerald-700',
    chipBg: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  },
}

export function WaterTankCard({ tank, compact = false }: WaterTankCardProps) {
  const hasValidReading =
    tank.current_liters !== null &&
    tank.sensor_health !== 'invalid' &&
    tank.sensor_health !== 'disconnected'

  const percent =
    hasValidReading && tank.capacity_liters > 0
      ? Math.max(0, Math.min(100, Math.round((Number(tank.current_liters) / tank.capacity_liters) * 100)))
      : null

  const theme = TANK_THEME[tank.kind] ?? TANK_THEME.fresh
  const healthStatus = hasValidReading
    ? tank.stale
      ? 'warning'
      : 'normal'
    : tank.sensor_health === 'disconnected' || tank.sensor_health === 'invalid'
      ? 'critical'
      : 'warning'

  return (
    <div
      className={`flex flex-col justify-between rounded-xl border border-slate-200 bg-white ${
        compact ? 'p-3.5' : 'p-4'
      } shadow-2xs transition-colors hover:border-slate-300`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-slate-900">{tank.name}</p>
          <span
            className={`mt-1 inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium ${theme.chipBg}`}
          >
            {humanizeLabel(tank.kind)}
          </span>
        </div>
        <StatusBadge
          status={healthStatus}
          label={tank.stale && hasValidReading ? 'Outdated' : humanizeLabel(tank.sensor_health)}
        />
      </div>

      {/* Animated Liquid Level Visualization */}
      <div className="mt-3.5">
        {hasValidReading && percent !== null ? (
          <>
            <div className="flex items-baseline justify-between gap-2">
              <p className="text-lg font-bold tracking-tight text-slate-900 tabular-nums">
                {formatLiters(Number(tank.current_liters))}{' '}
                <span className="text-xs font-medium text-slate-500">
                  / {formatLiters(tank.capacity_liters)} L
                </span>
              </p>
              <span className={`text-sm font-bold tabular-nums ${theme.accentText}`}>
                {percent}%
              </span>
            </div>

            <div
              className={`mt-2 h-3.5 w-full overflow-hidden rounded-full border ${theme.trackBg}`}
              role="progressbar"
              aria-label={`${tank.name} level`}
              aria-valuenow={percent}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              <div
                style={{ width: `${Math.max(percent, percent > 0 ? 4 : 0)}%` }}
                className={`water-surface-shimmer h-full rounded-full bg-gradient-to-r ${theme.fillGradient} transition-all duration-700 ease-out`}
              />
            </div>
          </>
        ) : (
          <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 px-3 py-2.5">
            <p className="text-sm font-semibold text-slate-700">Reading Unavailable</p>
            <p className="mt-0.5 text-xs text-slate-500">
              Capacity: {formatLiters(tank.capacity_liters)} L
              {tank.sensor_fault_reason ? ` · ${humanizeLabel(tank.sensor_fault_reason)}` : ''}
            </p>
          </div>
        )}
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-1.5 border-t border-slate-100 pt-2.5 text-xs text-slate-500">
        <span>{humanizeLabel(tank.source, 'No Source')}</span>
        <span>{tank.observed_at ? formatPktTime(tank.observed_at) : 'No timestamp'}</span>
      </div>
    </div>
  )
}
