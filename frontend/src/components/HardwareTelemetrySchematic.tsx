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
    filtrationPumpOn?: boolean
    reusePumpOn?: boolean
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
  filtrationPumpOn: boolean
  filtrationPumpLocked: boolean
  reusePumpOn: boolean
  reusePumpLocked: boolean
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

  // If the underlying physical tank is benchtop scale (<= 1.0 L), use direct mL conversion clamped to 800 mL;
  // otherwise map proportionally to the 800 mL working-capacity schematic gauge.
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
      filtrationPumpOn: activeProfile.filtrationPumpOn,
      filtrationPumpLocked: activeProfile.leakDetected,
      reusePumpOn: activeProfile.reusePumpOn,
      reusePumpLocked: activeProfile.leakDetected,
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

  const filtrationPump =
    pumps?.find((p) => p.pump_role === 'recovery') ?? pumps?.[0] ?? null
  const reusePump =
    pumps?.find((p) => p.id !== filtrationPump?.id && (p.pump_role === 'transfer' || p.pump_role === 'bench_test')) ??
    pumps?.find((p) => p.id !== filtrationPump?.id) ??
    null

  const filtrationPumpLocked = Boolean(filtrationPump?.locked)
  const reusePumpLocked = Boolean(reusePump?.locked)
  const filtrationPumpOn = filtrationPump
    ? filtrationPump.status === 'on' && !filtrationPumpLocked
    : Boolean(fallbackReadings?.filtrationPumpOn)
  const reusePumpOn = reusePump
    ? reusePump.status === 'on' && !reusePumpLocked
    : Boolean(fallbackReadings?.reusePumpOn)

  const incidentLeak = Boolean(openIncidents?.some((inc) => inc.type === 'leak' && inc.status === 'open'))
  const incidentLowReserve = Boolean(
    openIncidents?.some((inc) => inc.type === 'low_reserve' && inc.status === 'open'),
  )
  const incidentSupplyDelay = Boolean(
    openIncidents?.some((inc) => inc.type === 'supply_delay' && inc.status === 'open'),
  )

  return {
    fresh,
    grey,
    recycled,
    filtrationPumpOn,
    filtrationPumpLocked,
    reusePumpOn,
    reusePumpLocked,
    leakDetected: Boolean(leakDetected || incidentLeak || fallbackReadings?.leakDetected),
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
            compact ? 'h-28 w-[72px] sm:w-[84px]' : 'h-32 w-[84px] xl:w-[92px]'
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
            {/* Subtle Graduation Marks */}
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
                {/* Meniscus Glow Line */}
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

            {/* Glass Highlight Reflection */}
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
            {/* Pulsing Side-Wall Moisture Probe */}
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
  name: string
  routeLabel: string
  active: boolean
  locked?: boolean
  accent: 'emerald' | 'cyan'
  orientation?: 'horizontal' | 'card'
}

function InlinePumpNode({
  name,
  routeLabel,
  active,
  locked = false,
  accent,
  orientation = 'horizontal',
}: InlinePumpNodeProps) {
  const strokeActive = accent === 'emerald' ? '#34d399' : '#38bdf8'
  const badgeActiveClass =
    accent === 'emerald'
      ? 'border-emerald-400/70 bg-emerald-500/20 text-emerald-200 shadow-[0_0_14px_rgba(16,185,129,0.45)]'
      : 'border-sky-400/70 bg-sky-500/20 text-sky-200 shadow-[0_0_14px_rgba(56,189,248,0.45)]'

  const statusBadge = locked ? (
    <span className="inline-flex items-center gap-1 rounded-full border border-rose-400/70 bg-rose-500/20 px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-rose-200">
      <span className="h-1.5 w-1.5 rounded-full bg-rose-400" aria-hidden="true" />
      LOCKED
    </span>
  ) : active ? (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider ${badgeActiveClass}`}
    >
      <span
        className={`h-1.5 w-1.5 rounded-full animate-pulse ${
          accent === 'emerald' ? 'bg-emerald-300' : 'bg-sky-300'
        }`}
        aria-hidden="true"
      />
      ON
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 rounded-full border border-slate-700 bg-slate-900/90 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-slate-400">
      <span className="h-1.5 w-1.5 rounded-full bg-slate-500" aria-hidden="true" />
      OFF
    </span>
  )

  if (orientation === 'card') {
    return (
      <div
        className={`flex flex-col gap-1.5 rounded-xl border px-3 py-2.5 transition-colors ${
          locked
            ? 'border-rose-400/45 bg-rose-950/30'
            : active
              ? accent === 'emerald'
                ? 'border-emerald-400/45 bg-emerald-950/30'
                : 'border-sky-400/45 bg-sky-950/30'
              : 'border-slate-700/70 bg-slate-900/55'
        }`}
      >
        <div className="flex items-center justify-between gap-2 min-w-0">
          <span className="font-sans text-xs font-semibold text-white truncate">{name}</span>
          {statusBadge}
        </div>
        <div className="flex items-center gap-2">
          <span className="font-mono text-[10px] text-slate-400 shrink-0">{routeLabel}</span>
          <svg viewBox="0 0 110 14" className="h-3.5 flex-1 min-w-[48px]" aria-hidden="true">
            <line
              x1="4"
              y1="7"
              x2="96"
              y2="7"
              stroke={locked ? 'rgba(244,63,94,0.28)' : active ? 'rgba(56,189,248,0.22)' : 'rgba(148,163,184,0.2)'}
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
              strokeDasharray={active ? undefined : '4 5'}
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
    <div className="flex flex-col items-center justify-center min-w-0 w-full px-1">
      <span className="mb-1 font-mono text-[10px] text-slate-400 text-center truncate max-w-full">
        {routeLabel}
      </span>

      {/* Connecting SVG Pipe */}
      <div className="relative flex w-full items-center justify-center">
        <svg viewBox="0 0 132 24" className="h-6 w-full" aria-hidden="true">
          <line
            x1="4"
            y1="12"
            x2="118"
            y2="12"
            stroke={locked ? 'rgba(244,63,94,0.28)' : active ? 'rgba(52,211,153,0.22)' : 'rgba(148,163,184,0.2)'}
            strokeWidth="7"
            strokeLinecap="round"
          />
          <line
            x1="4"
            y1="12"
            x2="118"
            y2="12"
            stroke={locked ? '#fb7185' : active ? strokeActive : '#64748b'}
            strokeWidth="2.8"
            strokeLinecap="round"
            strokeDasharray={active ? undefined : '4 6'}
            className={active && !locked ? 'circular-flow-dash-fast' : ''}
          />
          <polygon
            points="116,7 128,12 116,17"
            fill={locked ? '#fb7185' : active ? strokeActive : '#64748b'}
          />
        </svg>
      </div>

      {/* Inline Pump Status Module */}
      <div
        className={`mt-1.5 flex flex-col items-center gap-1 rounded-xl border px-2.5 py-1.5 text-center transition-all ${
          locked
            ? 'border-rose-400/50 bg-rose-950/40'
            : active
              ? accent === 'emerald'
                ? 'border-emerald-400/50 bg-emerald-950/40'
                : 'border-sky-400/50 bg-sky-950/40'
              : 'border-slate-700/75 bg-slate-900/75'
        }`}
      >
        <span className="font-sans text-[11px] font-semibold text-slate-100 whitespace-nowrap">
          {name}
        </span>
        {statusBadge}
      </div>
    </div>
  )
}

export function HardwareTelemetrySchematic(props: HardwareTelemetrySchematicProps) {
  const { profile } = useTelemetryCalibration()
  const resolved = resolveSchematicState(props, profile)
  const mode = props.mode ?? 'real'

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

        {/* Desktop Horizontal SCADA Flow (lg+) */}
        <div className="hidden lg:grid lg:grid-cols-[auto_16px_auto_minmax(96px,1fr)_auto_minmax(96px,1fr)_auto] items-center gap-2.5 xl:gap-3.5 pt-1">
          {/* 1. Freshwater Tank (Isolated Potable) */}
          <GlassTankGauge
            label="Freshwater"
            roleTag="Potable"
            metrics={resolved.fresh}
            tone="fresh"
            leakDetected={resolved.leakDetected}
            lowReserve={resolved.lowReserve}
          />

          {/* Potable / Non-Potable Isolation Divider */}
          <div
            aria-hidden="true"
            className="flex h-28 flex-col items-center justify-center"
            title="Physical isolation between potable freshwater and circular non-potable loop"
          >
            <span className="h-full w-px border-l border-dashed border-slate-600/75" />
          </div>

          {/* 2. Greywater Tank */}
          <GlassTankGauge
            label="Greywater"
            roleTag="Source"
            metrics={resolved.grey}
            tone="grey"
          />

          {/* Pipe + Filtration Pump Node */}
          <InlinePumpNode
            name="Filtration Pump"
            routeLabel="Grey → Recycled"
            active={resolved.filtrationPumpOn}
            locked={resolved.filtrationPumpLocked}
            accent="emerald"
          />

          {/* 3. Recycled Tank */}
          <GlassTankGauge
            label="Recycled"
            roleTag="Non-Potable"
            metrics={resolved.recycled}
            tone="recycled"
          />

          {/* Output Pipe + Reuse Pump Node */}
          <InlinePumpNode
            name="Reuse Pump"
            routeLabel="Recycled → Reuse"
            active={resolved.reusePumpOn}
            locked={resolved.reusePumpLocked}
            accent="cyan"
          />

          {/* Non-Potable Output Terminal */}
          <div className="flex flex-col items-center justify-center rounded-xl border border-slate-700/70 bg-slate-900/65 px-2.5 py-2 text-center">
            <MaterialIcon
              name="water_drop"
              className={`text-[18px] ${
                resolved.reusePumpOn && !resolved.reusePumpLocked
                  ? 'text-sky-300'
                  : 'text-slate-500'
              }`}
            />
            <span className="mt-1 font-mono text-[9px] uppercase tracking-wider text-slate-300">
              Reuse Out
            </span>
          </div>
        </div>

        {/* Mobile & Tablet Compact SCADA Layout (< lg, zero horizontal overflow down to 360px) */}
        <div className="flex flex-col gap-3 lg:hidden">
          <div className="grid grid-cols-3 gap-2 items-start">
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

          <div className="grid grid-cols-1 min-[380px]:grid-cols-2 gap-2">
            <InlinePumpNode
              name="Filtration Pump"
              routeLabel="Grey → Recycled"
              active={resolved.filtrationPumpOn}
              locked={resolved.filtrationPumpLocked}
              accent="emerald"
              orientation="card"
            />
            <InlinePumpNode
              name="Reuse Pump"
              routeLabel="Recycled → Out"
              active={resolved.reusePumpOn}
              locked={resolved.reusePumpLocked}
              accent="cyan"
              orientation="card"
            />
          </div>
        </div>
      </div>
    </section>
  )
}
