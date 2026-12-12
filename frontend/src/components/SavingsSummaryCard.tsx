import type { SiteReportResponse, SupplierOut } from '../types/api'
import { humanizeLabel } from '../utils/humanize'
import { DIGITAL_TWIN_SUBTITLE } from '../utils/siteSelection'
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
      className="rounded-2xl border border-emerald-200/90 bg-gradient-to-br from-emerald-50 via-white to-sky-50/80 p-4 sm:p-5 shadow-2xs"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-base font-bold text-slate-900">
            Water &amp; Cost Savings
          </h3>
          <p className="mt-0.5 text-xs text-slate-500">
            {windowLabel ?? 'Selected period'} · {humanizeLabel(report.demo_scale_label)}
          </p>
        </div>
        <StatusBadge
          status={isSimulated ? 'simulated' : 'normal'}
          label={isSimulated ? 'Lab-Tested Simulation' : 'Live Physical Prototype'}
          className={
            isSimulated
              ? 'bg-slate-100/90 border-slate-200/90 text-slate-700'
              : 'bg-emerald-50 border-emerald-200/90 text-emerald-700'
          }
        />
      </div>

      {isSimulated && (
        <p className="mt-2.5 rounded-lg border border-sky-200/80 bg-sky-50/70 px-3 py-1.5 text-xs text-slate-700">
          {DIGITAL_TWIN_SUBTITLE}
        </p>
      )}

      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4">
        <div className="min-w-0 rounded-xl border border-emerald-200/80 bg-white/95 p-3.5 sm:p-4 shadow-2xs">
          <p className="font-sans text-xs font-medium tracking-normal text-emerald-700">
            Water Saved
          </p>
          <p className="mt-1.5 font-sans tabular-nums font-bold tracking-tight text-2xl sm:text-[34px] leading-tight text-emerald-950">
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

        <div className="min-w-0 rounded-xl border border-sky-200/80 bg-white/95 p-3.5 sm:p-4 shadow-2xs">
          <p className="font-sans text-xs font-medium tracking-normal text-sky-700">
            Estimated Savings
          </p>
          <p className="mt-1.5 font-sans tabular-nums font-bold tracking-tight text-2xl sm:text-[34px] leading-tight text-slate-900">
            {formatPkr(estimatedSavingsPkr)}
          </p>
          <p className="mt-1.5 text-xs text-slate-600">
            Avoided tanker spend at PKR {ratePkrPerLiter.toFixed(2)}/L
          </p>
        </div>
      </div>

      <p
        className="mt-3 sm:truncate text-xs text-slate-500 leading-relaxed"
        title={`Based on verified non-potable recovery at ${rateLabel}; delivery fees excluded.`}
      >
        Based on verified non-potable recovery at {rateLabel} · Delivery fees excluded · Non-potable use only.
      </p>
    </div>
  )
}
