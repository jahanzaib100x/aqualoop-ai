import type {
  ForecastResponse,
  SiteReportResponse,
  SiteStateResponse,
} from '../types/api'
import { humanizeLabel } from '../utils/humanize'
import StatusBadge from './StatusBadge'

interface WaterProjectionChartsProps {
  report: SiteReportResponse
  siteState: SiteStateResponse | null
  forecast: ForecastResponse | null
  rangeLabel: string
}

function formatLiters(value: number): string {
  const rounded = Math.round(value * 10) / 10
  return `${rounded.toLocaleString('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: Number.isInteger(rounded) ? 0 : 1,
  })} L`
}

export function WaterProjectionCharts({
  report,
  siteState,
  forecast,
  rangeLabel,
}: WaterProjectionChartsProps) {
  const isSimulated = report.mode === 'simulation'
  const provenanceLabel = isSimulated
    ? 'Lab-Tested Simulation Data'
    : 'Live Physical Prototype Data'

  // 1. Past Usage & Recovery bar chart series
  const freshUsed =
    report.fresh_consumption_liters !== null
      ? Math.max(0, Number(report.fresh_consumption_liters))
      : null
  const recovered = Math.max(0, Number(report.verified_recovered_liters ?? 0))
  const approvedTankers = Math.max(0, Number(report.procurements_approved_liters ?? 0))

  const pastBars = [
    {
      label: 'Fresh Water Used',
      value: freshUsed,
      color: 'from-sky-600 to-sky-400',
      textColor: 'text-sky-800',
    },
    {
      label: 'Verified Recovered',
      value: recovered,
      color: 'from-emerald-600 to-teal-400',
      textColor: 'text-emerald-800',
    },
    {
      label: 'Approved Tankers',
      value: approvedTankers,
      color: 'from-indigo-600 to-indigo-400',
      textColor: 'text-indigo-800',
    },
  ]
  const pastMax = Math.max(
    1,
    ...pastBars.map((b) => (b.value !== null ? b.value : 0)),
  )

  // 2. Current Tank Levels
  const tanks = siteState?.tanks ?? []

  // 3. Projected Future Water Balance (SVG curve across forecast horizon)
  const horizonHours = Math.max(6, forecast?.horizon_hours ?? 24)
  const startFresh =
    forecast?.available_liters !== null && forecast?.available_liters !== undefined
      ? Math.max(0, Number(forecast.available_liters))
      : null
  const reserveLine = Math.max(0, Number(forecast?.reserve_liters ?? siteState?.reserve_liters ?? 0))
  const demandRate =
    forecast?.demand_liters_per_hour !== null && forecast?.demand_liters_per_hour !== undefined
      ? Math.max(0, Number(forecast.demand_liters_per_hour))
      : null
  const confirmedInflow = Math.max(0, Number(forecast?.confirmed_inflow_liters ?? 0))
  const nonPotableOffset = Math.max(
    0,
    Number(forecast?.approved_nonpotable_substitution_liters ?? 0),
  )

  const totalFreshCapacity = tanks
    .filter((tk) => tk.kind === 'fresh')
    .reduce((sum, tk) => sum + Number(tk.capacity_liters), 0)

  const projectionSteps = 6
  const projectionPoints: { hour: number; liters: number }[] = []
  if (startFresh !== null) {
    const effectiveDemandPerHour =
      demandRate !== null
        ? Math.max(0, demandRate - nonPotableOffset / horizonHours)
        : 0
    for (let i = 0; i <= projectionSteps; i += 1) {
      const hour = Math.round((horizonHours / projectionSteps) * i)
      const inflowSoFar = i >= Math.ceil(projectionSteps / 2) ? confirmedInflow : 0
      const projected = Math.max(
        0,
        startFresh - effectiveDemandPerHour * hour + inflowSoFar,
      )
      projectionPoints.push({ hour, liters: projected })
    }
  }

  const chartMaxY = Math.max(
    10,
    totalFreshCapacity,
    reserveLine * 1.25,
    ...projectionPoints.map((p) => p.liters),
  )

  // SVG coordinate helper (viewBox 0 0 560 190)
  const svgW = 560
  const svgH = 190
  const padL = 52
  const padR = 20
  const padT = 18
  const padB = 34
  const plotW = svgW - padL - padR
  const plotH = svgH - padT - padB

  const toX = (hour: number) => padL + (hour / horizonHours) * plotW
  const toY = (liters: number) => padT + plotH - (Math.min(liters, chartMaxY) / chartMaxY) * plotH

  const linePath = projectionPoints
    .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${toX(pt.hour).toFixed(1)} ${toY(pt.liters).toFixed(1)}`)
    .join(' ')

  const areaPath =
    projectionPoints.length > 1
      ? `${linePath} L ${toX(projectionPoints[projectionPoints.length - 1].hour).toFixed(1)} ${(padT + plotH).toFixed(1)} L ${toX(0).toFixed(1)} ${(padT + plotH).toFixed(1)} Z`
      : ''

  const reserveY = toY(reserveLine)

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-base font-bold text-slate-900">
            Past, Current &amp; Projected Water Balance
          </h3>
          <p className="text-xs text-slate-500">
            Visual comparison across {rangeLabel.toLowerCase()} usage, live storage, and{' '}
            {horizonHours}-hour forecast.
          </p>
        </div>
        <StatusBadge
          status={isSimulated ? 'simulated' : 'normal'}
          label={provenanceLabel}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {/* Chart 1: Past Usage & Recovery */}
        <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 shadow-2xs">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Past · {rangeLabel}
              </p>
              <h4 className="mt-0.5 text-sm font-bold text-slate-900">
                Water Usage &amp; Recovery Summary
              </h4>
            </div>
            <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-medium text-slate-600">
              Liters (L)
            </span>
          </div>

          <div className="mt-4 space-y-3.5">
            {pastBars.map((bar) => {
              const pct =
                bar.value !== null && pastMax > 0
                  ? Math.max(bar.value > 0 ? 6 : 0, Math.round((bar.value / pastMax) * 100))
                  : 0
              return (
                <div key={bar.label}>
                  <div className="flex items-baseline justify-between gap-2 text-xs">
                    <span className="font-semibold text-slate-700">{bar.label}</span>
                    <span className={`font-sans font-bold tabular-nums ${bar.textColor}`}>
                      {bar.value !== null ? formatLiters(bar.value) : 'Unavailable'}
                    </span>
                  </div>
                  <div className="mt-1.5 h-3 w-full overflow-hidden rounded-full bg-slate-100">
                    {bar.value !== null ? (
                      <div
                        style={{ width: `${pct}%` }}
                        className={`h-full rounded-full bg-gradient-to-r ${bar.color} transition-all duration-700 ease-out`}
                      />
                    ) : (
                      <div className="h-full w-full border border-dashed border-slate-300 bg-slate-50" />
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        </div>

        {/* Chart 2: Current Tank Levels */}
        <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 shadow-2xs">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Current Storage
              </p>
              <h4 className="mt-0.5 text-sm font-bold text-slate-900">
                Live Tank Levels vs Capacity
              </h4>
            </div>
            <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-medium text-slate-600">
              {tanks.length} {tanks.length === 1 ? 'Tank' : 'Tanks'}
            </span>
          </div>

          {tanks.length === 0 ? (
            <p className="mt-4 text-xs text-slate-500">No tank level data available.</p>
          ) : (
            <div className="mt-4 space-y-3.5">
              {tanks.map((tank) => {
                const valid =
                  tank.current_liters !== null &&
                  tank.sensor_health !== 'invalid' &&
                  tank.sensor_health !== 'disconnected'
                const pct =
                  valid && tank.capacity_liters > 0
                    ? Math.max(
                        0,
                        Math.min(100, Math.round((Number(tank.current_liters) / tank.capacity_liters) * 100)),
                      )
                    : null
                const grad =
                  tank.kind === 'fresh'
                    ? 'from-sky-600 to-cyan-400'
                    : tank.kind === 'recovered'
                      ? 'from-emerald-600 to-teal-400'
                      : 'from-slate-600 to-teal-500'
                return (
                  <div key={tank.id}>
                    <div className="flex items-baseline justify-between gap-2 text-xs">
                      <span className="font-semibold text-slate-800">
                        {tank.name}{' '}
                        <span className="font-normal text-slate-500">
                          ({humanizeLabel(tank.kind)})
                        </span>
                      </span>
                      <span className="font-sans font-bold tabular-nums text-slate-900">
                        {valid && pct !== null
                          ? `${formatLiters(Number(tank.current_liters))} / ${formatLiters(tank.capacity_liters)} (${pct}%)`
                          : `Unavailable (Cap ${formatLiters(tank.capacity_liters)})`}
                      </span>
                    </div>
                    <div className="mt-1.5 h-3 w-full overflow-hidden rounded-full bg-slate-100">
                      {valid && pct !== null ? (
                        <div
                          style={{ width: `${Math.max(pct, pct > 0 ? 4 : 0)}%` }}
                          className={`water-surface-shimmer h-full rounded-full bg-gradient-to-r ${grad} transition-all duration-700 ease-out`}
                        />
                      ) : (
                        <div className="h-full w-full border border-dashed border-slate-300 bg-slate-50" />
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </div>

      {/* Chart 3: Projected Future Water Balance (Full-Width Responsive SVG Area Chart) */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 shadow-2xs">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-indigo-700">
              Future Projection · Next {horizonHours} Hours
            </p>
            <h4 className="mt-0.5 text-sm font-bold text-slate-900">
              Projected Fresh Water Reserve Trajectory
            </h4>
          </div>
          {forecast && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 font-medium text-slate-700 tabular-nums">
                Demand:{' '}
                <strong>
                  {demandRate !== null ? `${demandRate.toFixed(1)} L/h` : 'Unavailable'}
                </strong>
              </span>
              <span className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 font-medium text-amber-900 tabular-nums">
                Safety Reserve: <strong>{formatLiters(reserveLine)}</strong>
              </span>
              {forecast.shortfall_liters !== null && forecast.shortfall_liters > 0 && (
                <span className="rounded-full border border-rose-200 bg-rose-50 px-2.5 py-1 font-semibold text-rose-800 tabular-nums">
                  Projected Shortfall: {formatLiters(forecast.shortfall_liters)}
                </span>
              )}
            </div>
          )}
        </div>

        {startFresh === null || projectionPoints.length === 0 ? (
          <div className="mt-4 rounded-xl border border-dashed border-slate-200 bg-slate-50 p-6 text-center text-sm text-slate-500">
            Fresh water projection is unavailable until valid fresh tank readings are received.
          </div>
        ) : (
          <div className="mt-4 w-full overflow-x-auto">
            <svg
              viewBox={`0 0 ${svgW} ${svgH}`}
              className="h-auto w-full min-w-[360px]"
              role="img"
              aria-label={`Projected fresh water balance over the next ${horizonHours} hours starting at ${formatLiters(startFresh)}`}
            >
              <defs>
                <linearGradient id="reportProjFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#0284c7" stopOpacity="0.26" />
                  <stop offset="100%" stopColor="#0284c7" stopOpacity="0.02" />
                </linearGradient>
              </defs>

              {/* Horizontal grid lines & Y-axis labels */}
              {[0, 0.25, 0.5, 0.75, 1].map((ratio) => {
                const val = chartMaxY * ratio
                const y = toY(val)
                return (
                  <g key={ratio}>
                    <line
                      x1={padL}
                      y1={y}
                      x2={svgW - padR}
                      y2={y}
                      stroke="#e2e8f0"
                      strokeWidth="1"
                    />
                    <text
                      x={padL - 8}
                      y={y + 4}
                      textAnchor="end"
                      fontSize="10"
                      fill="#64748b"
                    >
                      {Math.round(val)} L
                    </text>
                  </g>
                )
              })}

              {/* Safety Reserve Dashed Threshold Line */}
              {reserveLine > 0 && reserveLine <= chartMaxY && (
                <g>
                  <line
                    x1={padL}
                    y1={reserveY}
                    x2={svgW - padR}
                    y2={reserveY}
                    stroke="#d97706"
                    strokeWidth="1.5"
                    strokeDasharray="5 4"
                  />
                  <text
                    x={svgW - padR - 4}
                    y={Math.max(padT + 10, reserveY - 5)}
                    textAnchor="end"
                    fontSize="10"
                    fontWeight="600"
                    fill="#b45309"
                  >
                    Reserve ({formatLiters(reserveLine)})
                  </text>
                </g>
              )}

              {/* Area + Trajectory Line */}
              <path d={areaPath} fill="url(#reportProjFill)" />
              <path
                d={linePath}
                fill="none"
                stroke="#0284c7"
                strokeWidth="2.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              />

              {/* Data Points & X-axis labels */}
              {projectionPoints.map((pt, idx) => {
                const cx = toX(pt.hour)
                const cy = toY(pt.liters)
                const belowReserve = pt.liters < reserveLine
                return (
                  <g key={pt.hour}>
                    <circle
                      cx={cx}
                      cy={cy}
                      r={idx === 0 || idx === projectionPoints.length - 1 ? 4.5 : 3.2}
                      fill={belowReserve ? '#e11d48' : '#0284c7'}
                      stroke="#ffffff"
                      strokeWidth="1.8"
                    />
                    <text
                      x={cx}
                      y={svgH - 12}
                      textAnchor="middle"
                      fontSize="10"
                      fill="#64748b"
                    >
                      {pt.hour === 0 ? 'Now' : `+${pt.hour}h`}
                    </text>
                  </g>
                )
              })}
            </svg>
          </div>
        )}

        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5 text-xs text-slate-500">
          <span>
            Plan Status: <strong className="text-slate-800">{humanizeLabel(forecast?.plan_status, 'Unavailable')}</strong>
            {forecast?.hours_to_reserve !== null && forecast?.hours_to_reserve !== undefined
              ? ` · Est. ${forecast.hours_to_reserve}h until reserve threshold`
              : ''}
          </span>
          <span>{provenanceLabel}</span>
        </div>
      </div>
    </div>
  )
}
