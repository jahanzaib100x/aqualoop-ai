import type { SiteReportResponse, SupplierOut } from '../types/api'
import { humanizeLabel } from '../utils/humanize'
import StatusBadge from './StatusBadge'

const REFERENCE_TANKER_RATE_PKR_PER_LITER = 2.5

interface SavingsSummaryCardProps {
  report: SiteReportResponse
  suppliers?: SupplierOut[]
  windowLabel?: string
  greyAvailableLiters?: number | null
}

function formatLiters(value: number): string {
  const rounded = Math.round(value * 100) / 100
  return `${rounded.toLocaleString('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: Number.isInteger(rounded) ? 0 : 1,
  })} L`
}

function formatPkr(value: number): string {
  const rounded = Math.round(value * 100) / 100
  const maxFractionDigits = rounded > 0 && rounded < 100 && !Number.isInteger(rounded) ? 2 : 0
  return `PKR ${rounded.toLocaleString('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: maxFractionDigits,
  })}`
}

function resolveTankerRate(
  report: SiteReportResponse,
  suppliers: SupplierOut[],
): { ratePkrPerLiter: number; rateLabel: string } {
  const activeSuppliers = suppliers
    .filter((s) => s.is_active && Number(s.price_pkr_per_liter) > 0)
    .sort((a, b) => Number(a.price_pkr_per_liter) - Number(b.price_pkr_per_liter))

  if (activeSuppliers.length > 0) {
    const best = activeSuppliers[0]
    const rate = Number(best.price_pkr_per_liter)
    return {
      ratePkrPerLiter: rate,
      rateLabel: `PKR ${rate.toFixed(2)}/L (${best.name})`,
    }
  }

  const approvedLiters = Number(report.procurements_approved_liters ?? 0)
  const approvedPkr = Number(report.procurements_estimated_pkr ?? 0)
  if (approvedLiters > 0 && approvedPkr > 0) {
    const impliedRate = approvedPkr / approvedLiters
    return {
      ratePkrPerLiter: impliedRate,
      rateLabel: `PKR ${impliedRate.toFixed(2)}/L site average`,
    }
  }

  return {
    ratePkrPerLiter: REFERENCE_TANKER_RATE_PKR_PER_LITER,
    rateLabel: `PKR ${REFERENCE_TANKER_RATE_PKR_PER_LITER.toFixed(2)}/L tanker rate`,
  }
}

export function SavingsSummaryCard({
  report,
  suppliers = [],
  windowLabel,
  greyAvailableLiters = null,
}: SavingsSummaryCardProps) {
  const verifiedRecoveredLiters = Math.max(0, Number(report.verified_recovered_liters ?? 0))
  const freshConsumptionLiters =
    report.fresh_consumption_liters !== null && report.fresh_consumption_liters !== undefined
      ? Number(report.fresh_consumption_liters)
      : null
  const isSimulated =
    report.mode === 'simulation' ||
    (report.data_provenance.simulated_readings > 0 &&
      report.data_provenance.sensor_readings === 0)

  const { ratePkrPerLiter, rateLabel } = resolveTankerRate(report, suppliers)
  const estimatedSavingsPkr = verifiedRecoveredLiters * ratePkrPerLiter
  const offsetPercent =
    freshConsumptionLiters !== null && freshConsumptionLiters > 0 && verifiedRecoveredLiters > 0
      ? (verifiedRecoveredLiters / freshConsumptionLiters) * 100
      : null

  return (
    <div
      aria-label="Water Saved and Estimated Financial Savings"
      className="rounded-2xl border border-emerald-200/90 bg-gradient-to-br from-emerald-50 via-white to-sky-50/80 p-5 shadow-2xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-base font-bold text-slate-900">
            Water &amp; Cost Savings
          </h3>
          <p className="text-xs text-slate-500">
            {windowLabel ?? 'Selected period'} · {humanizeLabel(report.demo_scale_label)}
          </p>
        </div>
        <StatusBadge
          status={isSimulated ? 'simulated' : 'normal'}
          label={isSimulated ? 'Simulated' : 'Real'}
        />
      </div>

      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <div className="rounded-xl border border-emerald-200/80 bg-white/95 p-4 shadow-2xs">
          <p className="text-xs font-semibold uppercase tracking-wide text-emerald-700">
            Water Saved
          </p>
          <p className="mt-1.5 text-3xl sm:text-4xl font-extrabold tracking-tight text-emerald-950 tabular-nums">
            {formatLiters(verifiedRecoveredLiters)}
          </p>
          <p className="mt-1.5 text-xs text-slate-600">
            {offsetPercent !== null
              ? `Offsets ~${offsetPercent.toFixed(1)}% of fresh water usage`
              : verifiedRecoveredLiters === 0 &&
                  greyAvailableLiters !== null &&
                  greyAvailableLiters > 0
                ? `${formatLiters(greyAvailableLiters)} greywater ready for recovery`
                : 'Verified non-potable water recovered'}
          </p>
        </div>

        <div className="rounded-xl border border-sky-200/80 bg-white/95 p-4 shadow-2xs">
          <p className="text-xs font-semibold uppercase tracking-wide text-sky-700">
            Estimated Savings
          </p>
          <p className="mt-1.5 text-3xl sm:text-4xl font-extrabold tracking-tight text-slate-950 tabular-nums">
            {formatPkr(estimatedSavingsPkr)}
          </p>
          <p className="mt-1.5 text-xs text-slate-600">
            Avoided tanker spend at PKR {ratePkrPerLiter.toFixed(2)}/L
          </p>
        </div>
      </div>

      <p className="mt-3 truncate text-xs text-slate-500" title={`Based on verified non-potable recovery at ${rateLabel}; delivery fees excluded.`}>
        Based on verified non-potable recovery at {rateLabel} · Delivery fees excluded · Non-potable use only.
      </p>
    </div>
  )
}
