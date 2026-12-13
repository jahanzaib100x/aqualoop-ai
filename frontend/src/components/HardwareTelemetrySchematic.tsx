import type { IncidentManagerOut, IncidentResidentOut, PumpStateOut, TankStateOut } from '../types/api'
import {
  BENCHTOP_TANK_CAPACITY_ML,
  type CalibrationProfile,
  useTelemetryCalibration,
} from '../utils/telemetryCalibration'
import MaterialIcon from './MaterialIcon'

export interface SchematicTankMetrics {
  ml: number | null
  percent: number | null
}

export interface HardwareTelemetrySchematicProps {
  tanks?: TankStateOut[]
  pumps?: PumpStateOut[]
  leakDetected?: boolean
  openIncidents?: (IncidentManagerOut | IncidentResidentOut)[]
  mode?: 'real' | 'simulation'
  fallbackReadings?: {
    fresh: SchematicTankMetrics
    grey: SchematicTankMetrics
    recycled: SchematicTankMetrics
    intakePumpOn?: boolean
    transferPumpOn?: boolean
    leakDetected?: boolean
    lowReserve?: boolean
    supplyDelay?: boolean
  }
  className?: string
}

interface ResolvedSchematicState {
  fresh: SchematicTankMetrics
  grey: SchematicTankMetrics
  recycled: SchematicTankMetrics
  /** Pump 1: Greywater Intake Pump (Greywater Tank -> Filtration Unit) */
  intakePumpOn: boolean
  intakePumpLocked: boolean
  /** Pump 2: Filtered Transfer Pump (Filtration Unit -> Recycled Water Tank) */
  transferPumpOn: boolean
  transferPumpLocked: boolean
  leakDetected: boolean
  lowReserve: boolean
  supplyDelay: boolean
  activeProfile: CalibrationProfile | null
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

function roundOneDecimal(value: number): number {
  return Math.round(value * 10) / 10
}

function deriveTankMetrics(
  tanks: TankStateOut[] | undefined,
  kind: TankStateOut['kind'],
): SchematicTankMetrics {
  if (!tanks || tanks.length === 0) {
    return { ml: null, percent: null }
  }
  const matching = tanks.filter(
    (tk) =>
      tk.kind === kind &&
      tk.current_liters !== null &&
      tk.sensor_health !== 'invalid' &&
      tk.sensor_health !== 'disconnected' &&
      tk.capacity_liters > 0,
  )
  if (matching.length === 0) {
    return { ml: null, percent: null }
  }

  const totalCurrent = matching.reduce((sum, tk) => sum + Number(tk.current_liters ?? 0), 0)
  const totalCapacity = matching.reduce((sum, tk) => sum + Number(tk.capacity_liters), 0)
  if (totalCapacity <= 0) {
    return { ml: null, percent: null }
  }

  const ratio = clamp(totalCurrent / totalCapacity, 0, 1)
  const percent = roundOneDecimal(ratio * 100)

  const ml =
    totalCapacity <= 0.85
      ? Math.round(clamp(totalCurrent * 1000, 0, BENCHTOP_TANK_CAPACITY_ML))
      : Math.round(ratio * BENCHTOP_TANK_CAPACITY_ML)

  return { ml, percent }
}

function resolveSchematicState(
  props: HardwareTelemetrySchematicProps,
  activeProfile: CalibrationProfile | null,
): ResolvedSchematicState {
  if (activeProfile) {
    return {
      fresh: { ml: activeProfile.freshMl, percent: activeProfile.freshPct },
      grey: { ml: activeProfile.greyMl, percent: activeProfile.greyPct },
      recycled: { ml: activeProfile.recycledMl, percent: activeProfile.recycledPct },
      intakePumpOn: activeProfile.intakePumpOn && !activeProfile.leakDetected,
      intakePumpLocked: activeProfile.leakDetected,
      transferPumpOn: activeProfile.transferPumpOn && !activeProfile.leakDetected,
      transferPumpLocked: activeProfile.leakDetected,
      leakDetected: activeProfile.leakDetected,
      lowReserve: activeProfile.lowReserve,
      supplyDelay: activeProfile.supplyDelay,
      activeProfile,
    }
  }

  const { tanks, pumps, leakDetected, openIncidents, fallbackReadings } = props

  const hasLiveTanks = Boolean(tanks && tanks.length > 0)
  const fresh = hasLiveTanks
    ? deriveTankMetrics(tanks, 'fresh')
    : (fallbackReadings?.fresh ?? { ml: null, percent: null })
  const grey = hasLiveTanks
    ? deriveTankMetrics(tanks, 'grey')
    : (fallbackReadings?.grey ?? { ml: null, percent: null })
  const recycled = hasLiveTanks
    ? deriveTankMetrics(tanks, 'recovered')
    : (fallbackReadings?.recycled ?? { ml: null, percent: null })

  const pump1 =
    pumps?.find((p) => p.pump_role === 'recovery') ?? pumps?.[0] ?? null
  const pump2 =
    pumps?.find((p) => p.id !== pump1?.id && (p.pump_role === 'transfer' || p.pump_role === 'bench_test')) ??
    pumps?.find((p) => p.id !== pump1?.id) ??
    null

  const incidentLeak = Boolean(openIncidents?.some((inc) => inc.type === 'leak' && inc.status === 'open'))
  const incidentLowReserve = Boolean(
    openIncidents?.some((inc) => inc.type === 'low_reserve' && inc.status === 'open'),
  )
  const incidentSupplyDelay = Boolean(
    openIncidents?.some((inc) => inc.type === 'supply_delay' && inc.status === 'open'),
  )

  const resolvedLeak = Boolean(leakDetected || incidentLeak || fallbackReadings?.leakDetected)
  const intakePumpLocked = Boolean(pump1?.locked || resolvedLeak)
  const transferPumpLocked = Boolean(pump2?.locked || resolvedLeak)

  const intakePumpOn = pump1
    ? pump1.status === 'on' && !intakePumpLocked
    : Boolean(fallbackReadings?.intakePumpOn && !resolvedLeak)
  const transferPumpOn = pump2
    ? pump2.status === 'on' && !transferPumpLocked
    : Boolean(fallbackReadings?.transferPumpOn && !resolvedLeak)

  return {
    fresh,
    grey,
    recycled,
    intakePumpOn,
    intakePumpLocked,
    transferPumpOn,
    transferPumpLocked,
    leakDetected: resolvedLeak,
    lowReserve: Boolean(
      incidentLowReserve ||
        fallbackReadings?.lowReserve ||
        (fresh.percent !== null && fresh.percent <= 20),
    ),
    supplyDelay: Boolean(incidentSupplyDelay || fallbackReadings?.supplyDelay),
    activeProfile: null,
  }
}

interface GlassTankGaugeProps {
  label: string
  roleTag: string
  metrics: SchematicTankMetrics
  tone: 'fresh' | 'grey' | 'recycled'
  leakDetected?: boolean
  lowReserve?: boolean
  compact?: boolean
}

const TANK_PALETTE = {
  fresh: {
    liquidGradient: 'from-sky-600/95 via-sky-500/90 to-cyan-300/95',
    meniscus: 'bg-cyan-200 shadow-[0_0_8px_rgba(125,211,252,0.85)]',
    accentText: 'text-sky-300',
    tagClass: 'text-sky-300/90',
    ringNominal: 'border-sky-400/35',
  },
  grey: {
    liquidGradient: 'from-slate-600/95 via-teal-700/85 to-teal-400/85',
    meniscus: 'bg-teal-200/90 shadow-[0_0_8px_rgba(94,234,212,0.7)]',
    accentText: 'text-teal-300',
    tagClass: 'text-slate-300/90',
    ringNominal: 'border-teal-400/30',
  },
  recycled: {
    liquidGradient: 'from-emerald-700/95 via-emerald-500/90 to-teal-300/95',
    meniscus: 'bg-emerald-200 shadow-[0_0_8px_rgba(110,231,183,0.85)]',
    accentText: 'text-emerald-300',
    tagClass: 'text-emerald-300/90',
    ringNominal: 'border-emerald-400/35',
  },
} as const

function GlassTankGauge({
  label,
  roleTag,
  metrics,
  tone,
  leakDetected = false,
  lowReserve = false,
  compact = false,
}: GlassTankGaugeProps) {
  const palette = TANK_PALETTE[tone]
  const hasReading = metrics.ml !== null && metrics.percent !== null
  const fillPercent = hasReading ? clamp(metrics.percent!, 0, 100) : 0

  const borderToneClass = leakDetected
    ? 'border-rose-400/85 shadow-[0_0_18px_rgba(244,63,94,0.35)]'
    : lowReserve
      ? 'border-amber-400/75 shadow-[0_0_14px_rgba(245,158,11,0.25)]'
      : palette.ringNominal

  return (
    <div className="flex flex-col items-center min-w-0">
      {/* Tank Header */}
      <div className="mb-1.5 flex flex-col items-center text-center min-w-0 w-full">
        <span className="font-sans text-[11px] sm:text-xs font-semibold text-white truncate max-w-full">
          {label}
        </span>
        <span className={`font-mono text-[9px] sm:text-[10px] uppercase tracking-wider ${palette.tagClass}`}>
          {roleTag}
        </span>
      </div>

      {/* Glass Vessel + Optional Side-Wall Leak Sensor */}
      <div className="relative flex items-center justify-center">
        <div
          role="meter"
          aria-label={`${label} tank level`}
          aria-valuemin={0}
          aria-valuemax={BENCHTOP_TANK_CAPACITY_ML}
          aria-valuenow={hasReading ? metrics.ml! : undefined}
          aria-valuetext={
            hasReading
              ? `${metrics.ml} milliliters (${metrics.percent?.toFixed(1)}%)`
              : 'Reading unavailable'
          }
          className={`relative overflow-hidden rounded-xl border bg-slate-950/70 backdrop-blur-xs transition-all duration-300 ${borderToneClass} ${
            compact ? 'h-28 w-[72px] sm:w-[86px]' : 'h-32 w-[82px]'
          }`}
        >
          {/* Ultrasonic Transducer Cap */}
          <div
            aria-hidden="true"
            className="absolute inset-x-0 top-0 z-20 flex flex-col items-center pt-1"
          >
            <div className="flex items-center gap-1 rounded-b-sm border border-t-0 border-slate-500/50 bg-slate-800/95 px-2 py-0.5">
              <span className="h-1 w-1 rounded-full bg-sky-300/80" />
              <span className="h-1 w-1 rounded-full bg-sky-300/80" />
            </div>
          </div>

          {/* Top Dashed Ultrasonic Clearance Line (800 mL Max Working Headroom) */}
          <div
            aria-hidden="true"
            title="800 mL working capacity ceiling (ultrasonic headroom above)"
            className="absolute inset-x-0 top-[15%] z-20 flex items-center justify-end border-b border-dashed border-sky-300/45 px-1"
          >
            <span className="pb-0.5 font-mono text-[8px] leading-none text-sky-200/70">
              800
            </span>
          </div>

          {/* Working Capacity Chamber (Bottom 85% = 0 to 800 mL) */}
          <div className="absolute inset-x-0 bottom-0 top-[15%] overflow-hidden">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 left-1 z-20 flex flex-col justify-between py-2 opacity-35"
            >
              <span className="h-px w-2 bg-slate-200" />
              <span className="h-px w-2.5 bg-slate-200" />
              <span className="h-px w-2 bg-slate-200" />
            </div>

            {hasReading ? (
              <div
                style={{ height: `${Math.max(fillPercent, fillPercent > 0 ? 3 : 0)}%` }}
                className={`water-surface-shimmer absolute inset-x-0 bottom-0 bg-gradient-to-t ${palette.liquidGradient} transition-all duration-700 ease-out`}
              >
                <div
                  aria-hidden="true"
                  className={`absolute inset-x-0 top-0 h-[2px] ${palette.meniscus}`}
                />
              </div>
            ) : (
              <div className="flex h-full w-full items-center justify-center px-1 text-center">
                <span className="font-mono text-[9px] uppercase tracking-wider text-slate-400">
                  No Signal
                </span>
              </div>
            )}

            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 left-0 z-20 w-3 bg-gradient-to-r from-white/15 to-transparent"
            />
          </div>
        </div>

        {/* Freshwater Side-Wall Leak Sensor Indicator (strictly hidden when nominal) */}
        {tone === 'fresh' && leakDetected && (
          <div
            role="status"
            aria-label="Freshwater tank side-wall leak sensor triggered"
            className={`absolute z-30 flex items-center ${
              compact ? '-right-2 top-1/2 -translate-y-1/2' : '-right-2.5 top-[54%] -translate-y-1/2'
            }`}
          >
            <span className="relative flex h-5 w-5 items-center justify-center">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-rose-500 opacity-75" />
              <span className="relative inline-flex h-3.5 w-3.5 items-center justify-center rounded-full border border-amber-200 bg-gradient-to-br from-rose-500 to-amber-500 shadow-[0_0_12px_rgba(244,63,94,0.9)]">
                <span className="h-1.5 w-1.5 rounded-full bg-white" />
              </span>
            </span>
          </div>
        )}
      </div>

      {/* Exact mL & % Readout */}
      <div className="mt-2 flex flex-col items-center text-center tabular-nums">
        {hasReading ? (
          <>
            <span className="font-mono text-xs sm:text-[13px] font-bold text-white leading-tight">
              {metrics.ml} <span className="text-[10px] font-medium text-slate-400">mL</span>
            </span>
            <span
              className={`font-mono text-[10px] sm:text-[11px] font-semibold leading-tight ${
                leakDetected
                  ? 'text-rose-300'
                  : lowReserve
                    ? 'text-amber-300'
                    : palette.accentText
              }`}
            >
              {metrics.percent!.toFixed(1)}%
            </span>
          </>
        ) : (
          <>
            <span className="font-mono text-xs font-semibold text-slate-400 leading-tight">—</span>
            <span className="font-mono text-[10px] text-slate-500 leading-tight">Unavailable</span>
          </>
        )}
        {tone === 'fresh' && leakDetected && (
          <span className="mt-1 inline-flex items-center gap-1 rounded border border-rose-400/75 bg-rose-500/20 px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase tracking-wider text-rose-200 animate-pulse">
            Side-Wall Leak
          </span>
        )}
      </div>
    </div>
  )
}

interface InlinePumpNodeProps {
  code: string
  name: string
  routeLabel: string
  active: boolean
  locked?: boolean
  accent: 'teal' | 'emerald'
  orientation?: 'horizontal' | 'card'
}

function InlinePumpNode({
  code,
  name,
  routeLabel,
  active,
  locked = false,
  accent,
  orientation = 'horizontal',
}: InlinePumpNodeProps) {
  const strokeActive = accent === 'teal' ? '#2dd4bf' : '#34d399'
  const badgeActiveClass =
    accent === 'teal'
      ? 'border-teal-300/75 bg-teal-500/20 text-teal-100 shadow-[0_0_14px_rgba(45,212,191,0.45)]'
      : 'border-emerald-300/75 bg-emerald-500/20 text-emerald-100 shadow-[0_0_14px_rgba(52,211,153,0.45)]'

  const statusBadge = locked ? (
    <span className="inline-flex items-center gap-1 rounded-full border border-rose-400/70 bg-rose-500/20 px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-rose-200 shrink-0">
      <span className="h-1.5 w-1.5 rounded-full bg-rose-400" aria-hidden="true" />
      LOCKED
    </span>
  ) : active ? (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider shrink-0 ${badgeActiveClass}`}
    >
      <span
        className={`h-1.5 w-1.5 rounded-full animate-pulse ${
          accent === 'teal' ? 'bg-teal-300' : 'bg-emerald-300'
        }`}
        aria-hidden="true"
      />
      ON
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 rounded-full border border-slate-700 bg-slate-900/90 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-slate-400 shrink-0">
      <span className="h-1.5 w-1.5 rounded-full bg-slate-500" aria-hidden="true" />
      OFF
    </span>
  )

  if (orientation === 'card') {
    return (
      <div
        className={`flex flex-col justify-between gap-1.5 rounded-xl border px-3 py-2.5 transition-colors min-w-0 ${
          locked
            ? 'border-rose-400/45 bg-rose-950/30'
            : active
              ? accent === 'teal'
                ? 'border-teal-400/50 bg-teal-950/35'
                : 'border-emerald-400/50 bg-emerald-950/35'
              : 'border-slate-700/70 bg-slate-900/65'
        }`}
      >
        <div className="flex items-center justify-between gap-2 min-w-0">
          <div className="min-w-0">
            <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              {code}
            </span>
            <p className="font-sans text-xs font-semibold text-white truncate">{name}</p>
          </div>
          {statusBadge}
        </div>
        <div className="flex items-center gap-2">
          <span className="font-mono text-[10px] text-slate-400 shrink-0">{routeLabel}</span>
          <svg viewBox="0 0 110 14" className="h-3.5 flex-1 min-w-[40px]" aria-hidden="true">
            <line
              x1="4"
              y1="7"
              x2="96"
              y2="7"
              stroke={
                locked
                  ? 'rgba(244,63,94,0.28)'
                  : active
                    ? 'rgba(45,212,191,0.24)'
                    : 'rgba(148,163,184,0.2)'
              }
              strokeWidth="5"
              strokeLinecap="round"
            />
            <line
              x1="4"
              y1="7"
              x2="96"
              y2="7"
              stroke={locked ? '#fb7185' : active ? strokeActive : '#64748b'}
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeDasharray={active && !locked ? undefined : '4 5'}
              className={active && !locked ? 'circular-flow-dash-fast' : ''}
            />
            <polygon
              points="94,3 105,7 94,11"
              fill={locked ? '#fb7185' : active ? strokeActive : '#64748b'}
            />
          </svg>
        </div>
      </div>
    )
  }

  return (
    <div className="flex flex-col items-center justify-center min-w-0 w-full px-0.5">
      <span className="mb-1 font-mono text-[9px] text-slate-400 text-center truncate max-w-full">
        {routeLabel}
      </span>

      <div className="relative flex w-full items-center justify-center">
        <svg viewBox="0 0 112 22" className="h-5 w-full" aria-hidden="true">
          <line
            x1="4"
            y1="11"
            x2="98"
            y2="11"
            stroke={
              locked
                ? 'rgba(244,63,94,0.28)'
                : active
                  ? 'rgba(52,211,153,0.24)'
                  : 'rgba(148,163,184,0.2)'
            }
            strokeWidth="6.5"
            strokeLinecap="round"
          />
          <line
            x1="4"
            y1="11"
            x2="98"
            y2="11"
            stroke={locked ? '#fb7185' : active ? strokeActive : '#64748b'}
            strokeWidth="2.6"
            strokeLinecap="round"
            strokeDasharray={active && !locked ? undefined : '4 6'}
            className={active && !locked ? 'circular-flow-dash-fast' : ''}
          />
          <polygon
            points="96,6.5 108,11 96,15.5"
            fill={locked ? '#fb7185' : active ? strokeActive : '#64748b'}
          />
        </svg>
      </div>

      <div
        className={`mt-1.5 flex flex-col items-center gap-1 rounded-xl border px-2 py-1.5 text-center transition-all max-w-full ${
          locked
            ? 'border-rose-400/50 bg-rose-950/40'
            : active
              ? accent === 'teal'
                ? 'border-teal-400/55 bg-teal-950/45'
                : 'border-emerald-400/55 bg-emerald-950/45'
              : 'border-slate-700/75 bg-slate-900/75'
        }`}
      >
        <span className="font-mono text-[9px] font-semibold uppercase tracking-wider text-slate-400 leading-none">
          {code}
        </span>
        <span className="font-sans text-[11px] font-semibold text-slate-100 leading-tight whitespace-nowrap">
          {name}
        </span>
        {statusBadge}
      </div>
    </div>
  )
}

interface FiltrationChamberNodeProps {
  active: boolean
  locked: boolean
  compact?: boolean
}

function FiltrationChamberNode({ active, locked, compact = false }: FiltrationChamberNodeProps) {
  const statusLabel = locked ? 'Isolated' : active ? 'Filtering' : 'Multi-Stage'
  const containerTone = locked
    ? 'border-rose-400/45 bg-rose-950/30'
    : active
      ? 'border-teal-300/65 bg-teal-950/45 shadow-[0_0_16px_rgba(45,212,191,0.22)]'
      : 'border-slate-700/75 bg-slate-900/70'

  if (compact) {
    return (
      <div
        className={`flex items-center justify-between gap-2.5 rounded-xl border px-3 py-2.5 transition-all min-w-0 ${containerTone}`}
      >
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border ${
              locked
                ? 'border-rose-400/50 bg-rose-500/15 text-rose-200'
                : active
                  ? 'border-teal-300/60 bg-teal-500/20 text-teal-200'
                  : 'border-slate-600/70 bg-slate-800/80 text-slate-300'
            }`}
          >
            <MaterialIcon
              name="filter_alt"
              className={`text-[17px] ${active && !locked ? 'animate-pulse' : ''}`}
            />
          </span>
          <div className="min-w-0">
            <p className="font-sans text-xs font-semibold text-white truncate">Filtration Unit</p>
            <p className="font-mono text-[10px] text-slate-400 truncate">
              Sediment · Carbon · Fine Media
            </p>
          </div>
        </div>
        <span
          className={`shrink-0 rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider ${
            locked
              ? 'border-rose-400/60 bg-rose-500/15 text-rose-200'
              : active
                ? 'border-teal-300/60 bg-teal-500/20 text-teal-100'
                : 'border-slate-700 bg-slate-900/90 text-slate-400'
          }`}
        >
          {statusLabel}
        </span>
      </div>
    )
  }

  return (
    <div className="flex flex-col items-center justify-center min-w-0">
      <div
        className={`flex w-[86px] flex-col items-center rounded-xl border px-2 py-2.5 text-center transition-all ${containerTone}`}
      >
        <MaterialIcon
          name="filter_alt"
          className={`text-[18px] ${
            locked ? 'text-rose-300' : active ? 'text-teal-200 animate-pulse' : 'text-slate-400'
          }`}
        />
        <span className="mt-1 font-sans text-[11px] font-semibold text-white leading-tight">
          Filtration Unit
        </span>

        {/* 3 Multi-Stage Filter Media Strata */}
        <div className="mt-2 flex w-full flex-col gap-1 px-1" aria-hidden="true">
          <span
            className={`h-1 w-full rounded-full ${
              active && !locked ? 'bg-teal-300/90' : 'bg-slate-600/70'
            }`}
          />
          <span
            className={`h-1 w-full rounded-full ${
              active && !locked ? 'bg-cyan-300/80' : 'bg-slate-600/55'
            }`}
          />
          <span
            className={`h-1 w-full rounded-full ${
              active && !locked ? 'bg-emerald-300/90' : 'bg-slate-600/45'
            }`}
          />
        </div>

        <span
          className={`mt-2 font-mono text-[9px] font-semibold uppercase tracking-wider ${
            locked ? 'text-rose-300' : active ? 'text-teal-200' : 'text-slate-400'
          }`}
        >
          {statusLabel}
        </span>
      </div>
    </div>
  )
}

interface ReuseOutputBadgeProps {
  recycledPercent: number | null
  locked: boolean
  compact?: boolean
}

function ReuseOutputBadge({ recycledPercent, locked, compact = false }: ReuseOutputBadgeProps) {
  const ready = !locked && recycledPercent !== null && recycledPercent >= 10

  if (compact) {
    return (
      <div
        className={`flex items-center justify-between gap-2.5 rounded-xl border px-3 py-2.5 min-w-0 ${
          locked
            ? 'border-rose-400/40 bg-rose-950/25'
            : ready
              ? 'border-emerald-400/40 bg-emerald-950/25'
              : 'border-slate-700/70 bg-slate-900/60'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border ${
              locked
                ? 'border-rose-400/45 bg-rose-500/15 text-rose-200'
                : ready
                  ? 'border-emerald-400/45 bg-emerald-500/15 text-emerald-200'
                  : 'border-slate-600/70 bg-slate-800/80 text-slate-400'
            }`}
          >
            <MaterialIcon name="water_drop" className="text-[17px]" />
          </span>
          <div className="min-w-0">
            <p className="font-sans text-xs font-semibold text-white truncate">Reuse Output</p>
            <p className="font-mono text-[10px] text-slate-400 truncate">
              Recycled → Non-Potable Outlet
            </p>
          </div>
        </div>
        <span
          className={`shrink-0 rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider ${
            locked
              ? 'border-rose-400/55 bg-rose-500/15 text-rose-200'
              : ready
                ? 'border-emerald-400/55 bg-emerald-500/15 text-emerald-200'
                : 'border-slate-700 bg-slate-900/90 text-slate-400'
          }`}
        >
          {locked ? 'Closed' : ready ? 'Outlet Ready' : 'Standby'}
        </span>
      </div>
    )
  }

  return (
    <div className="flex items-center gap-1.5 min-w-0">
      <svg viewBox="0 0 36 18" className="h-4 w-7 shrink-0" aria-hidden="true">
        <line
          x1="2"
          y1="9"
          x2="26"
          y2="9"
          stroke={locked ? '#fb7185' : ready ? '#34d399' : '#64748b'}
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeDasharray="3 4"
        />
        <polygon
          points="24,5 34,9 24,13"
          fill={locked ? '#fb7185' : ready ? '#34d399' : '#64748b'}
        />
      </svg>
      <div
        className={`flex flex-col items-center justify-center rounded-xl border px-2.5 py-2 text-center ${
          locked
            ? 'border-rose-400/45 bg-rose-950/30'
            : ready
              ? 'border-emerald-400/45 bg-emerald-950/30'
              : 'border-slate-700/70 bg-slate-900/65'
        }`}
      >
        <MaterialIcon
          name="water_drop"
          className={`text-[17px] ${
            locked ? 'text-rose-300' : ready ? 'text-emerald-300' : 'text-slate-500'
          }`}
        />
        <span className="mt-1 font-sans text-[10px] font-semibold text-white whitespace-nowrap">
          Reuse Output
        </span>
        <span
          className={`mt-0.5 font-mono text-[8.5px] uppercase tracking-wider whitespace-nowrap ${
            locked ? 'text-rose-300' : ready ? 'text-emerald-300' : 'text-slate-400'
          }`}
        >
          {locked ? 'Closed' : 'Non-Potable'}
        </span>
      </div>
    </div>
  )
}

export function HardwareTelemetrySchematic(props: HardwareTelemetrySchematicProps) {
  const { profile } = useTelemetryCalibration()
  const resolved = resolveSchematicState(props, profile)
  const mode = props.mode ?? 'real'

  const filtrationActive =
    (resolved.intakePumpOn || resolved.transferPumpOn) && !resolved.leakDetected

  const statusDotClass = resolved.leakDetected
    ? 'bg-rose-400'
    : resolved.lowReserve
      ? 'bg-amber-400'
      : 'bg-emerald-400'

  return (
    <section
      aria-label="Live Hardware SCADA Telemetry Schematic"
      className={`relative w-full max-w-full overflow-x-hidden rounded-2xl border border-slate-700/80 bg-gradient-to-br from-[#0A1128] via-[#0F193B] to-[#0B122E] p-3.5 sm:p-4 lg:p-5 text-slate-100 shadow-md ${
        props.className ?? ''
      }`}
    >
      {/* Subtle SCADA Grid Texture */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-[0.07]"
        style={{
          backgroundImage:
            'radial-gradient(circle at 1px 1px, rgba(148, 163, 184, 0.9) 1px, transparent 0)',
          backgroundSize: '18px 18px',
        }}
      />

      <div className="relative z-10 flex flex-col gap-3.5">
        {/* Compact SCADA Header Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-700/60 pb-2.5">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span className="relative flex h-2.5 w-2.5 shrink-0" aria-hidden="true">
              <span
                className={`absolute inline-flex h-full w-full animate-ping rounded-full opacity-75 ${statusDotClass}`}
              />
              <span className={`relative inline-flex h-2.5 w-2.5 rounded-full ${statusDotClass}`} />
            </span>
            <h3 className="font-sans text-xs sm:text-sm font-bold tracking-tight text-white">
              SCADA Hydraulic Telemetry
            </h3>
            <span className="rounded-md border border-slate-600/70 bg-slate-900/80 px-2 py-0.5 font-mono text-[10px] font-medium text-sky-200 tabular-nums">
              {BENCHTOP_TANK_CAPACITY_ML} mL Cap.
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px] font-medium ${
                mode === 'real'
                  ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-200'
                  : 'border-sky-400/40 bg-sky-500/15 text-sky-200'
              }`}
            >
              {mode === 'real' ? 'Physical Prototype' : 'Digital Twin'}
            </span>

            {resolved.activeProfile && (
              <span className="inline-flex items-center gap-1 rounded-full border border-cyan-400/45 bg-cyan-500/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-cyan-200">
                <MaterialIcon name="tune" className="text-[12px]" />
                {resolved.activeProfile.shortLabel}
              </span>
            )}

            {resolved.leakDetected && (
              <span className="inline-flex items-center gap-1 rounded-full border border-rose-400/70 bg-rose-500/20 px-2 py-0.5 font-mono text-[10px] font-bold text-rose-200 animate-pulse">
                <MaterialIcon name="warning" className="text-[12px]" />
                Side-Wall Leak
              </span>
            )}

            {!resolved.leakDetected && (resolved.lowReserve || resolved.supplyDelay) && (
              <span className="inline-flex items-center gap-1 rounded-full border border-amber-400/60 bg-amber-500/20 px-2 py-0.5 font-mono text-[10px] font-semibold text-amber-200">
                <MaterialIcon name="schedule" className="text-[12px]" />
                {resolved.supplyDelay ? 'Low Reserve · Delay' : 'Low Reserve'}
              </span>
            )}
          </div>
        </div>

        {/* Desktop Single-Row Horizontal SCADA Pipeline (xl+) */}
        <div className="hidden xl:grid xl:grid-cols-[auto_12px_auto_minmax(88px,1fr)_auto_minmax(88px,1fr)_auto_auto] items-center gap-2 pt-1">
          {/* Freshwater Tank (Isolated Potable) */}
          <GlassTankGauge
            label="Freshwater"
            roleTag="Potable"
            metrics={resolved.fresh}
            tone="fresh"
            leakDetected={resolved.leakDetected}
            lowReserve={resolved.lowReserve}
          />

          {/* Physical Isolation Divider */}
          <div
            aria-hidden="true"
            className="flex h-28 flex-col items-center justify-center"
            title="Physical isolation between potable freshwater and circular recovery loop"
          >
            <span className="h-full w-px border-l border-dashed border-slate-600/75" />
          </div>

          {/* Greywater Tank */}
          <GlassTankGauge
            label="Greywater"
            roleTag="Source"
            metrics={resolved.grey}
            tone="grey"
          />

          {/* Pump 1: Greywater Intake Pump (Greywater -> Filtration Unit) */}
          <InlinePumpNode
            code="Pump 1"
            name="Intake Pump"
            routeLabel="Grey → Filter"
            active={resolved.intakePumpOn}
            locked={resolved.intakePumpLocked}
            accent="teal"
          />

          {/* Inline Filtration Unit Chamber */}
          <FiltrationChamberNode active={filtrationActive} locked={resolved.leakDetected} />

          {/* Pump 2: Filtered Transfer Pump (Filtration Unit -> Recycled Tank) */}
          <InlinePumpNode
            code="Pump 2"
            name="Transfer Pump"
            routeLabel="Filter → Recycled"
            active={resolved.transferPumpOn}
            locked={resolved.transferPumpLocked}
            accent="emerald"
          />

          {/* Recycled Water Tank */}
          <GlassTankGauge
            label="Recycled"
            roleTag="Non-Potable"
            metrics={resolved.recycled}
            tone="recycled"
          />

          {/* Clean Reuse Output Indicator (Outlet Badge, Not a Pump) */}
          <ReuseOutputBadge
            recycledPercent={resolved.recycled.percent}
            locked={resolved.leakDetected}
          />
        </div>

        {/* Mobile & Tablet Responsive SCADA Layout (< xl, zero horizontal overflow down to 360px) */}
        <div className="flex flex-col gap-3 xl:hidden">
          {/* 3-Column Glass Tank Gauges */}
          <div className="grid grid-cols-3 gap-2 sm:gap-4 items-start">
            <GlassTankGauge
              label="Freshwater"
              roleTag="Potable"
              metrics={resolved.fresh}
              tone="fresh"
              leakDetected={resolved.leakDetected}
              lowReserve={resolved.lowReserve}
              compact
            />
            <GlassTankGauge
              label="Greywater"
              roleTag="Source"
              metrics={resolved.grey}
              tone="grey"
              compact
            />
            <GlassTankGauge
              label="Recycled"
              roleTag="Non-Potable"
              metrics={resolved.recycled}
              tone="recycled"
              compact
            />
          </div>

          {/* Recovery Loop Pipeline Bar */}
          <div className="rounded-xl border border-slate-700/60 bg-slate-950/45 p-2.5 sm:p-3">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-1.5">
              <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-slate-300">
                Recovery Loop Pipeline
              </span>
              <span className="font-mono text-[10px] text-slate-400">
                Grey → Pump 1 → Filter → Pump 2 → Recycled
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <InlinePumpNode
                code="Pump 1"
                name="Greywater Intake Pump"
                routeLabel="Grey → Filter"
                active={resolved.intakePumpOn}
                locked={resolved.intakePumpLocked}
                accent="teal"
                orientation="card"
              />
              <FiltrationChamberNode
                active={filtrationActive}
                locked={resolved.leakDetected}
                compact
              />
              <InlinePumpNode
                code="Pump 2"
                name="Filtered Transfer Pump"
                routeLabel="Filter → Recycled"
                active={resolved.transferPumpOn}
                locked={resolved.transferPumpLocked}
                accent="emerald"
                orientation="card"
              />
              <ReuseOutputBadge
                recycledPercent={resolved.recycled.percent}
                locked={resolved.leakDetected}
                compact
              />
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
