import { useState } from 'react'
import AppButton from '../../components/AppButton'
import KpiSummaryCard from '../../components/KpiSummaryCard'
import { LiveProcurementsPanel } from '../../components/LiveProcurementsPanel'
import MaterialIcon from '../../components/MaterialIcon'
import PageHero from '../../components/PageHero'
import StatusBadge from '../../components/StatusBadge'
import SurfaceCard from '../../components/SurfaceCard'
import { useWorkspace } from '../../hooks/useWorkspaceContext'
import { useAuth } from '../../hooks/useAuthContext'
import { useLanguage } from '../../hooks/useLanguageContext'
import { useVoiceActionListener } from '../../hooks/useVoiceActionListener'
import { translateSyntheticText } from '../../i18n/translations'

function formatNumber(n: number): string {
  return n.toLocaleString('en-US')
}

export default function SupplyTankersPage() {
  const { site, role, planApprovalState, setPlanApprovalState } = useWorkspace()
  const { syntheticPreviewMode } = useAuth()
  const { t, language } = useLanguage()
  const [selectedSupplierId, setSelectedSupplierId] = useState<string>(
    site.suppliers[0]?.id || '',
  )

  const selectedSupplier =
    site.suppliers.find((s) => s.id === selectedSupplierId) || site.suppliers[0]

  const isPending = planApprovalState === 'Pending'

  useVoiceActionListener(
    {
      APPROVE_PROCUREMENT_REQUEST: () => {
        if (role === 'manager') {
          setPlanApprovalState('Approved')
        }
      },
    },
    syntheticPreviewMode && role === 'manager',
  )

  if (!syntheticPreviewMode) {
    return <LiveProcurementsPanel />
  }

  return (
    <>
      <LiveProcurementsPanel />
      <PageHero
        eyebrow={t('heroSupplyEyebrow')}
        title={
          <>
            {t('supWindowTomorrow')}
            <br />
            {t('supCompareOptions')}
          </>
        }
        subtitle={`${site.siteName} · synthetic example · 0 confirmed tanker deliveries · ${
          isPending ? '1 contingency plan pending manager review' : `Contingency plan ${planApprovalState.toLowerCase()} (intent only)`
        }`}
        badgeLabel={
          isPending
            ? '1 approval pending · Not ordered'
            : `${planApprovalState} (intent) · Not ordered`
        }
        badgeIcon="error_outline"
        badgeTone={isPending ? 'warning' : planApprovalState === 'Approved' ? 'cyan' : 'rose'}
      />

      {/* Supply Overview (4 KPI Summary Cards) */}
      <section className="grid grid-cols-1 sm:grid-cols-2 gap-md items-stretch">
        <KpiSummaryCard
          label="MUNICIPAL SUPPLY"
          badgeLabel="SCHEDULED"
          badgeClassName="bg-card-elevated border-card-border text-status-cyan"
          value={site.nextMunicipalWindow}
          subtitle="Estimated window · Not confirmed"
        />
        <KpiSummaryCard
          label="TANKER DELIVERIES"
          badgeLabel="NONE ACTIVE"
          badgeClassName="bg-card-elevated border-card-border text-ink-secondary"
          value="0 scheduled"
          subtitle="No orders placed or dispatched"
        />
        <KpiSummaryCard
          label="MANAGER APPROVALS"
          labelClassName="text-pill-warning-ink"
          variant={isPending ? 'warning' : 'default'}
          badgeLabel={planApprovalState.toUpperCase()}
          badgeClassName={
            isPending
              ? 'bg-pill-warning-bg border-pill-warning-border text-pill-warning-ink'
              : 'bg-card-elevated border-card-border text-status-cyan'
          }
          value={isPending ? '1 pending' : `0 pending (${planApprovalState})`}
          subtitle={site.contingencyPlan.id}
        />
        <KpiSummaryCard
          label="TANKER REQUIREMENT"
          labelClassName="text-cta-surface"
          variant="heroSubtle"
          badgeLabel="ESTIMATED"
          badgeClassName="bg-shell-bg/60 border-cta-surface/25 text-ink-primary"
          value={`~${formatNumber(selectedSupplier?.orderLiters || 15000)} L tanker`}
          subtitle="AI contingency estimate (separate from municipal)"
          subtitleClassName="text-cta-surface"
        />
      </section>

      {/* Main Two-Column Supply & Approval Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-md items-start">
        {/* Left Column: Municipal Schedule, Supplier Comparison, Supply History */}
        <div className="lg:col-span-7 flex flex-col gap-md">
          {/* Municipal Supply Schedule */}
          <SurfaceCard>
            <header className="flex items-start justify-between gap-md">
              <div className="flex flex-col gap-xs">
                <div className="flex flex-wrap items-center gap-sm">
                  <span className="font-mono text-mono-sm text-ink-secondary uppercase">
                    MUNICIPAL SUPPLY SCHEDULE
                  </span>
                  <span className="px-sm py-xs rounded-full bg-card-elevated border border-card-border font-mono text-mono-sm text-ink-primary uppercase">
                    {site.headerNoticeBadge}
                  </span>
                </div>
                <h2 className="font-headline text-headline-sm text-ink-primary">
                  {t('supTrunkHeading')}
                </h2>
              </div>
              <span className="inline-flex items-center justify-center w-8 h-8 rounded-md bg-card-elevated border border-card-border text-ink-secondary shrink-0">
                <MaterialIcon name="calendar_today" className="text-[16px]" />
              </span>
            </header>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-md pt-xs">
              <div className="flex flex-col gap-xs">
                <span className="font-mono text-mono-sm text-ink-secondary uppercase">
                  {t('supScheduledWindowLabel')}
                </span>
                <span className="font-title text-title-md text-ink-primary tabular-nums">
                  {site.nextMunicipalWindow}
                </span>
              </div>
              <div className="flex flex-col gap-xs">
                <span className="font-mono text-mono-sm text-ink-secondary uppercase">
                  {t('supDeliveryStatusLabel')}
                </span>
                <span className="font-title text-title-md text-status-amber">
                  {t('supDeliveryScheduledUnconfirmed')}
                </span>
              </div>
              <div className="flex flex-col gap-xs">
                <span className="font-mono text-mono-sm text-ink-secondary uppercase">
                  {t('supEstQuantityLabel')}
                </span>
                <span className="font-title text-title-md text-ink-primary tabular-nums">
                  {site.nextMunicipalQuantityLabel}
                </span>
              </div>
              <div className="flex flex-col gap-xs">
                <span className="font-mono text-mono-sm text-ink-secondary uppercase">
                  {t('supLastUpdatedLabel')}
                </span>
                <span className="font-title text-title-md text-ink-primary tabular-nums">
                  {site.nextMunicipalUpdatedLocal}
                </span>
              </div>
            </div>
          </SurfaceCard>

          {/* Tanker Supplier Comparison (Manager-only per API_CONTRACT, sanitized notice for Resident) */}
          {role === 'manager' ? (
            <SurfaceCard>
              <header className="flex items-start justify-between gap-md">
                <div className="flex flex-col gap-xs">
                  <div className="flex flex-wrap items-center gap-sm">
                    <span className="font-mono text-mono-sm text-ink-secondary uppercase">
                      TANKER SUPPLIER COMPARISON
                    </span>
                    <span className="px-sm py-xs rounded-full bg-pill-warning-bg border border-pill-warning-border font-mono text-mono-sm text-pill-warning-ink uppercase">
                      FICTIONAL SUPPLIER DATA
                    </span>
                  </div>
                  <h2 className="font-headline text-headline-sm text-ink-primary">
                    {t('supCompareTankersHeading')}
                  </h2>
                  <p className="font-body text-body-md text-ink-secondary">
                    {t('supCompareTankersDesc')}
                  </p>
                </div>
                <span className="inline-flex items-center justify-center w-8 h-8 rounded-md bg-card-elevated border border-card-border text-ink-secondary shrink-0">
                  <MaterialIcon name="local_shipping" className="text-[16px]" />
                </span>
              </header>

              <ul className="divide-y divide-card-border">
                {site.suppliers.map((sup) => {
                  const isSelected = sup.id === selectedSupplier?.id
                  return (
                    <li key={sup.id} className="py-md first:pt-xs last:pb-xs">
                      <button
                        type="button"
                        onClick={() => setSelectedSupplierId(sup.id)}
                        className="w-full text-left flex flex-col gap-sm rounded-md transition-colors cursor-pointer hover:bg-card-elevated/40 p-xs -m-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-sm">
                          <span className="font-title text-title-md text-ink-primary">
                            {sup.name}
                          </span>
                          <StatusBadge
                            label={isSelected ? t('supSelectedUnverified') : t('supUnverifiedNotLive')}
                            status={isSelected ? 'cyan' : 'muted'}
                          />
                        </div>
                        <div className="grid grid-cols-3 gap-sm">
                          <span className="font-body text-body-md text-ink-primary tabular-nums">
                            PKR {formatNumber(sup.estimatedCostPkr)} {t('supEstSuffix')}
                          </span>
                          <span className="font-body text-body-md text-ink-primary tabular-nums">
                            {formatNumber(sup.orderLiters)} L {t('supEstSuffix')}
                          </span>
                          <span className="font-body text-body-md text-cta-surface tabular-nums">
                            {sup.leadTimeLabel}
                          </span>
                        </div>
                      </button>
                    </li>
                  )
                })}
              </ul>

              <p className="font-body text-body-md text-cta-surface">
                {t('supArrivalDisclaimer')}
              </p>
            </SurfaceCard>
          ) : (
            <SurfaceCard variant="elevated">
              <div className="flex items-center justify-between gap-sm">
                <span className="font-mono text-mono-sm text-ink-secondary uppercase">
                  {t('supAccessHeading')}
                </span>
                <StatusBadge label={t('supManagerOnly')} status="muted" />
              </div>
              <p className="font-body text-body-md text-cta-surface">
                {t('supResidentRestrictedDesc')}
              </p>
            </SurfaceCard>
          )}

          {/* Supply History */}
          <SurfaceCard>
            <header className="flex items-start justify-between gap-md">
              <div className="flex flex-col gap-xs">
                <span className="font-mono text-mono-sm text-ink-secondary uppercase">
                  SUPPLY HISTORY (SYNTHETIC)
                </span>
                <h2 className="font-headline text-headline-sm text-ink-primary">
                  {t('supRecentRecordsHeading')}
                </h2>
              </div>
              <span className="inline-flex items-center justify-center w-8 h-8 rounded-md bg-card-elevated border border-card-border text-ink-secondary shrink-0">
                <MaterialIcon name="history" className="text-[16px]" />
              </span>
            </header>

            <ul className="divide-y divide-card-border">
              {site.supplyHistory.map((item) => (
                <li
                  key={item.id}
                  className="py-md first:pt-xs last:pb-xs flex flex-wrap items-center justify-between gap-md"
                >
                  <div className="flex flex-col gap-xs">
                    <span className="font-title text-title-md text-ink-primary">
                      {item.sourceName}
                    </span>
                    <span className="font-body text-body-md text-cta-surface tabular-nums">
                      {item.summaryLine}
                    </span>
                  </div>
                  <span
                    className={`font-label text-label-md shrink-0 ${
                      item.badgeTone === 'warning'
                        ? 'text-pill-warning-ink'
                        : 'text-ink-secondary'
                    }`}
                  >
                    {item.badgeLabel}
                  </span>
                </li>
              ))}
            </ul>
          </SurfaceCard>
        </div>

        {/* Right Column: AI Supply Recommendation + Manager Approval Workflow */}
        <div className="lg:col-span-5 flex flex-col gap-md">
          {/* AI Supply Recommendation */}
          <SurfaceCard variant="hero">
            <header className="flex items-start justify-between gap-sm">
              <div className="flex flex-col gap-xs">
                <span className="font-mono text-mono-sm text-cta-surface uppercase">
                  AI SUGGESTION · NOT EXECUTED
                </span>
                <h2 className="font-headline text-headline-sm text-ink-primary">
                  {translateSyntheticText(site.contingencyPlan.title, language)}
                </h2>
              </div>
              <span className="inline-flex items-center justify-center w-8 h-8 rounded-md bg-shell-bg/40 border border-cta-surface/25 text-ink-primary shrink-0">
                <MaterialIcon name="hub" className="text-[16px]" />
              </span>
            </header>

            <p className="font-body text-body-md text-cta-surface text-pretty">
              {site.contingencyPlan.rationale}
            </p>

            <div className="grid grid-cols-2 gap-md pt-xs border-t border-cta-surface/20">
              <div className="flex flex-col gap-xs">
                <span className="font-mono text-mono-sm text-cta-surface uppercase">
                  TANKER EST. QUANTITY
                </span>
                <span className="font-title text-title-md text-ink-primary tabular-nums">
                  {formatNumber(selectedSupplier?.orderLiters || site.contingencyPlan.estimatedLiters)} L
                  (AI est.)
                </span>
              </div>
              <div className="flex flex-col gap-xs">
                <span className="font-mono text-mono-sm text-cta-surface uppercase">EST. COST</span>
                <span className="font-title text-title-md text-ink-primary tabular-nums">
                  PKR{' '}
                  {formatNumber(
                    selectedSupplier?.estimatedCostPkr || site.contingencyPlan.estimatedCostPkr,
                  )}{' '}
                  est.
                </span>
              </div>
            </div>

            <footer className="flex flex-wrap items-center justify-between gap-sm pt-xs border-t border-cta-surface/20">
              <span className="font-body text-body-md text-cta-surface">
                Confidence: Moderate (synthetic)
              </span>
              <span className="px-sm py-xs rounded-full bg-shell-bg/50 border border-cta-surface/25 font-label text-label-md text-ink-primary">
                {isPending ? 'Pending review' : `${planApprovalState} (intent)`}
              </span>
            </footer>
          </SurfaceCard>

          {/* Manager Approval Workflow */}
          <SurfaceCard variant="elevated">
            <header className="flex items-start justify-between gap-sm">
              <div className="flex flex-col gap-xs">
                <span className="font-mono text-mono-sm uppercase text-pill-warning-ink">
                  {isPending ? 'PENDING MANAGER APPROVAL' : 'RECORDED MANAGER INTENT'}
                </span>
                <h2 className="font-headline text-headline-sm text-ink-primary">
                  {site.contingencyPlan.id}
                </h2>
              </div>
              <StatusBadge
                label={planApprovalState}
                status={
                  planApprovalState === 'Pending'
                    ? 'warning'
                    : planApprovalState === 'Approved'
                      ? 'cyan'
                      : 'rose'
                }
              />
            </header>

            <ul className="divide-y divide-card-border">
              <li className="py-sm flex items-center justify-between gap-md">
                <span className="font-body text-body-md text-cta-surface">Selected supplier</span>
                <span className="font-title text-title-md text-ink-primary text-right">
                  {selectedSupplier?.name || site.contingencyPlan.supplierName}
                </span>
              </li>
              <li className="py-sm flex items-center justify-between gap-md">
                <span className="font-body text-body-md text-cta-surface">Estimated quantity</span>
                <span className="font-title text-title-md text-ink-primary tabular-nums">
                  {formatNumber(selectedSupplier?.orderLiters || site.contingencyPlan.estimatedLiters)} L
                  est.
                </span>
              </li>
              <li className="py-sm flex items-center justify-between gap-md">
                <span className="font-body text-body-md text-cta-surface">Estimated price</span>
                <span className="font-title text-title-md text-ink-primary tabular-nums">
                  PKR{' '}
                  {formatNumber(
                    selectedSupplier?.estimatedCostPkr || site.contingencyPlan.estimatedCostPkr,
                  )}{' '}
                  est.
                </span>
              </li>
              <li className="py-sm flex items-center justify-between gap-md">
                <span className="font-body text-body-md text-cta-surface">Approval states</span>
                <div className="flex flex-wrap items-center gap-xs">
                  {(['Pending', 'Approved', 'Rejected'] as const).map((st) => {
                    const active = planApprovalState === st
                    return (
                      <span
                        key={st}
                        className={`px-sm py-xs rounded-full border font-label text-label-md ${
                          active
                            ? st === 'Pending'
                              ? 'bg-pill-warning-bg border-pill-warning-border text-pill-warning-ink'
                              : st === 'Approved'
                                ? 'bg-card-bg border-status-cyan/60 text-status-cyan'
                                : 'bg-card-bg border-status-rose/60 text-status-rose'
                            : 'bg-card-bg border-card-border text-ink-secondary'
                        }`}
                      >
                        {st}
                      </span>
                    )
                  })}
                </div>
              </li>
            </ul>

            <footer className="flex flex-col gap-sm pt-xs">
              {role === 'manager' ? (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-sm">
                    <AppButton
                      variant="cta"
                      className="w-full"
                      onClick={() => setPlanApprovalState('Approved')}
                    >
                      Approve intent
                    </AppButton>
                    <AppButton
                      variant="secondary"
                      className="w-full"
                      onClick={() => setPlanApprovalState('Rejected')}
                    >
                      Reject suggestion
                    </AppButton>
                  </div>
                  {planApprovalState !== 'Pending' && (
                    <button
                      type="button"
                      onClick={() => setPlanApprovalState('Pending')}
                      className="self-start font-mono text-mono-sm text-ink-muted hover:text-ink-primary underline cursor-pointer"
                    >
                      Reset synthetic decision to Pending
                    </button>
                  )}
                </>
              ) : (
                <div className="rounded-md bg-shell-bg border border-card-border p-sm font-body text-body-sm text-cta-surface">
                  Household User read-only mode — approval controls are hidden for household users.
                </div>
              )}

              <p className="font-body text-body-md text-cta-surface text-pretty">
                Approval records manager intent only. It does not place an order, contact a
                supplier, or make a payment.
              </p>
            </footer>
          </SurfaceCard>
        </div>
      </div>
    </>
  )
}
