import type { SiteReportResponse, SupplierOut } from '../types/api'
import { formatPktTime } from '../utils/time'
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
    maximumFractionDigits: Number.isInteger(rounded) ? 0 : 2,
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
): { ratePkrPerLiter: number; rateNote: string } {
  const activeSuppliers = suppliers
    .filter((s) => s.is_active && Number(s.price_pkr_per_liter) > 0)
    .sort((a, b) => Number(a.price_pkr_per_liter) - Number(b.price_pkr_per_liter))

  if (activeSuppliers.length > 0) {
    const best = activeSuppliers[0]
    const rate = Number(best.price_pkr_per_liter)
    const supplierNote = best.is_fictional
      ? `${best.name}, fictional demo supplier`
      : best.name
    return {
      ratePkrPerLiter: rate,
      rateNote: `lowest active site supplier rate (PKR ${rate.toFixed(2)}/L · ${supplierNote})`,
    }
  }

  const approvedLiters = Number(report.procurements_approved_liters ?? 0)
  const approvedPkr = Number(report.procurements_estimated_pkr ?? 0)
  if (approvedLiters > 0 && approvedPkr > 0) {
    const impliedRate = approvedPkr / approvedLiters
    return {
      ratePkrPerLiter: impliedRate,
      rateNote: `approved site tanker average (PKR ${impliedRate.toFixed(2)}/L)`,
    }
  }

  return {
    ratePkrPerLiter: REFERENCE_TANKER_RATE_PKR_PER_LITER,
    rateNote: `reference commercial tanker rate (PKR ${REFERENCE_TANKER_RATE_PKR_PER_LITER.toFixed(2)}/L)`,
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
  const approvedSpendPkr = Number(report.procurements_estimated_pkr ?? 0)
  const isSimulated =
    report.mode === 'simulation' ||
    (report.data_provenance.simulated_readings > 0 &&
      report.data_provenance.sensor_readings === 0)

  const { ratePkrPerLiter, rateNote } = resolveTankerRate(report, suppliers)
  const estimatedSavingsPkr = verifiedRecoveredLiters * ratePkrPerLiter
  const offsetPercent =
    freshConsumptionLiters !== null && freshConsumptionLiters > 0 && verifiedRecoveredLiters > 0
      ? (verifiedRecoveredLiters / freshConsumptionLiters) * 100
      : null

  return (
    <div
      aria-label="Water Saved and Estimated Financial Savings"
      className="rounded-xl border border-emerald-200 bg-gradient-to-br from-emerald-50/90 via-white to-sky-50/70 p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">
            Water Recovery &amp; Financial Impact
          </h3>
          <p className="mt-0.5 text-[11px] text-slate-600">
            {windowLabel
              ? `${windowLabel} · `
              : `${formatPktTime(report.period_start)} – ${formatPktTime(report.period_end)} · `}
            Scale: {report.demo_scale_label}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <StatusBadge
            status={isSimulated ? 'simulated' : 'normal'}
            label={isSimulated ? 'Simulated' : 'Real'}
          />
          <StatusBadge status="info" label="Estimated Savings" />
        </div>
      </div>

      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <div className="rounded-xl border border-emerald-200/80 bg-white p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-medium text-slate-600">
              Water Saved / Recovered (Liters)
            </p>
            <StatusBadge
              status={isSimulated ? 'simulated' : 'normal'}
              label={isSimulated ? 'Simulated' : 'Real · Verified'}
            />
          </div>
          <p className="mt-1.5 text-2xl font-bold tracking-tight text-emerald-900 tabular-nums">
            {formatLiters(verifiedRecoveredLiters)}
          </p>
          <p className="mt-1 text-xs text-slate-600">
            {offsetPercent !== null
              ? `Offsets ~${offsetPercent.toFixed(1)}% of measured fresh usage (${formatLiters(freshConsumptionLiters!)})`
              : report.unverified_recovery_attempts > 0
                ? `${report.unverified_recovery_attempts} unverified attempt${report.unverified_recovery_attempts === 1 ? '' : 's'} excluded`
                : 'Verified non-potable greywater recovery in period'}
          </p>
          {verifiedRecoveredLiters === 0 &&
            greyAvailableLiters !== null &&
            greyAvailableLiters > 0 && (
              <p className="mt-1 text-[11px] text-slate-500">
                Greywater currently in tank: {formatLiters(greyAvailableLiters)} (counted only
                after verified recovery).
              </p>
            )}
        </div>

        <div className="rounded-xl border border-sky-200/80 bg-white p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-medium text-slate-600">
              Estimated Financial Savings (PKR)
            </p>
            <StatusBadge status="info" label="Estimated" />
          </div>
          <p className="mt-1.5 text-2xl font-bold tracking-tight text-slate-900 tabular-nums">
            {formatPkr(estimatedSavingsPkr)}
          </p>
          <p className="mt-1 text-xs text-slate-600">
            Avoided tanker cost at PKR {ratePkrPerLiter.toFixed(2)}/L
            {approvedSpendPkr > 0
              ? ` · Approved tanker spend: ${formatPkr(approvedSpendPkr)}`
              : ''}
          </p>
        </div>
      </div>

      <p className="mt-2.5 text-[11px] text-slate-600">
        <span className="font-semibold text-slate-800">Assumption:</span>{' '}
        {isSimulated ? 'Simulated' : 'Verified'} non-potable recovery (
        {formatLiters(verifiedRecoveredLiters)}) × {rateNote}; tanker delivery fees excluded.
        Recovered water is non-potable only.
      </p>
    </div>
  )
}
