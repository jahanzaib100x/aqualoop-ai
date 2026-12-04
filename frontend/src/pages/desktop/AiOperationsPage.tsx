import { useNavigate } from 'react-router-dom'
import AppButton from '../../components/AppButton'
import KpiSummaryCard from '../../components/KpiSummaryCard'
import { LiveAgentRunsPanel } from '../../components/LiveAgentRunsPanel'
import MaterialIcon from '../../components/MaterialIcon'
import PageHero from '../../components/PageHero'
import StatusBadge from '../../components/StatusBadge'
import SurfaceCard from '../../components/SurfaceCard'
import { useWorkspace } from '../../hooks/useWorkspaceContext'
import { useAuth } from '../../hooks/useAuthContext'
import { useLanguage } from '../../hooks/useLanguageContext'

function formatNumber(n: number): string {
  return n.toLocaleString('en-US')
}

export default function AiOperationsPage() {
  const navigate = useNavigate()
  const { site, role, planApprovalState } = useWorkspace()
  const { syntheticPreviewMode } = useAuth()
  const { t } = useLanguage()

  if (!syntheticPreviewMode) {
    return <LiveAgentRunsPanel />
  }

  if (role === 'resident') {
    return (
      <>
        <PageHero
          eyebrow="FACILITY / AI OPERATIONS · RESTRICTED"
          title={
            <>
              Manager-only operational view.
              <br />
              Resident access restricted.
            </>
          }
          subtitle={`${site.siteName} · Resident role is read-only and restricted from detailed agent audit logs, tool calls, and procurement queues per API contract.`}
          badgeLabel="403 · Manager access required"
          badgeIcon="lock"
          badgeTone="rose"
        />
        <SurfaceCard variant="elevated">
          <div className="flex items-start justify-between gap-md">
            <div className="flex flex-col gap-xs">
              <span className="font-mono text-mono-sm text-ink-secondary uppercase">
                ACCESS POLICY (API_CONTRACT.MD)
              </span>
              <h2 className="font-headline text-headline-sm text-ink-primary">
                Detailed agent runs &amp; tool execution logs are manager-only
              </h2>
              <p className="font-body text-body-md text-cta-surface max-w-prose">
                Residents can view building water availability, reserve outlook, supply schedules,
                public incident summaries, and high-level reports. Switch the top-right toggle back
                to <strong>Control · manager</strong> to inspect synthetic AI Operations.
              </p>
            </div>
            <MaterialIcon name="lock" className="text-[20px] text-status-rose shrink-0" />
          </div>
          <div>
            <AppButton variant="indigo" onClick={() => navigate('/')}>
              Return to Overview
            </AppButton>
          </div>
        </SurfaceCard>
      </>
    )
  }

  return (
    <>
      <LiveAgentRunsPanel />
      <PageHero
        eyebrow={t('heroAiEyebrow')}
        title={
          <>
            {t('aiDecisionSupportActive')}
            <br />
            {t('aiHumanApproval')}
          </>
        }
        subtitle={`${site.siteName} · synthetic example · 4 advisory recommendations · ${
          planApprovalState === 'Pending' ? '1 pending approval' : `Plan ${planApprovalState.toLowerCase()} (intent)`
        } · hardware pump locks enforced`}
        badgeLabel={
          planApprovalState === 'Pending'
            ? '1 approval pending · Advisory only'
            : 'Advisory only · Hardware locks enforced'
        }
        badgeIcon="error_outline"
        badgeTone="warning"
      />

      {/* AI Operations Overview (5 KPI Summary Cards) */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-md items-stretch">
        <KpiSummaryCard
          label="AGENT STATUS"
          badgeLabel="IDLE"
          badgeClassName="bg-card-elevated border-card-border text-status-cyan"
          value="Standby (09:56)"
          subtitle="Simulated advisor · Not live"
        />
        <KpiSummaryCard
          label="RECENT AGENT RUNS"
          badgeLabel="SYNTHETIC"
          badgeClassName="bg-card-elevated border-card-border text-ink-primary"
          value="3 runs today"
          subtitle="1 completed · 1 partial · 1 blocked"
        />
        <KpiSummaryCard
          label="PENDING REVIEWS"
          labelClassName="text-pill-warning-ink"
          variant={planApprovalState === 'Pending' ? 'warning' : 'default'}
          badgeLabel={planApprovalState.toUpperCase()}
          badgeClassName="bg-pill-warning-bg border-pill-warning-border text-pill-warning-ink"
          value={planApprovalState === 'Pending' ? '1 manager review' : '0 pending'}
          subtitle={site.contingencyPlan.id}
        />
        <KpiSummaryCard
          label="RECOMMENDATIONS"
          labelClassName="text-cta-surface"
          variant="heroSubtle"
          badgeLabel="ADVISORY"
          badgeClassName="bg-shell-bg/60 border-cta-surface/25 text-ink-primary"
          value="4 generated"
          subtitle="Suggestions only · Not executed"
          subtitleClassName="text-cta-surface"
        />

        <SurfaceCard
          variant="safety"
          className="justify-between gap-sm h-full sm:col-span-2 lg:col-span-2"
        >
          <header className="flex items-center justify-between gap-sm">
            <span className="font-mono text-mono-sm text-cta-surface uppercase">
              FAILED / BLOCKED OPERATIONS
            </span>
            <span className="px-sm py-xs rounded-full bg-card-elevated/70 border border-card-border-strong font-mono text-mono-sm text-status-rose uppercase">
              RESTRICTED
            </span>
          </header>
          <div className="flex flex-col gap-xs">
            <span className="font-headline text-headline-sm text-status-rose tabular-nums">
              1 blocked (safety) · 1 failed (software)
            </span>
            <p className="font-body text-sm text-cta-surface">
              Safety restriction: Pump START blocked by hardware interlock (never executed).
              Software failure: Return line sensor validation failed (invalid reading excluded).
            </p>
          </div>
        </SurfaceCard>
      </section>

      {/* Main Two-Column AI Operations Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-md items-start">
        {/* Left Column: Timeline, Recommendations, Agent Run Details */}
        <div className="lg:col-span-7 flex flex-col gap-md">
          {/* Agent Activity Timeline */}
          <SurfaceCard>
            <header className="flex items-start justify-between gap-md">
              <div className="flex flex-col gap-xs">
                <div className="flex flex-wrap items-center gap-sm">
                  <span className="font-mono text-mono-sm text-ink-secondary uppercase">
                    AGENT ACTIVITY TIMELINE
                  </span>
                  <span className="px-sm py-xs rounded-full bg-card-elevated border border-card-border font-mono text-mono-sm text-ink-primary uppercase">
                    {site.headerNoticeBadge}
                  </span>
                </div>
                <h2 className="font-headline text-headline-sm text-ink-primary">
                  Latest evaluation sequence
                </h2>
              </div>
              <span className="inline-flex items-center justify-center w-8 h-8 rounded-md bg-card-elevated border border-card-border text-ink-secondary shrink-0">
                <MaterialIcon name="timeline" className="text-[16px]" />
              </span>
            </header>

            <ul className="divide-y divide-card-border">
              {site.agentTimeline.map((step) => (
                <li key={step.stepNumber} className="py-sm first:pt-xs last:pb-xs flex flex-col gap-xs">
                  <div className="flex flex-wrap items-center justify-between gap-sm">
                    <span className="font-title text-title-md text-ink-primary">{step.title}</span>
                    <StatusBadge label={step.badgeLabel} status={step.badgeTone} />
                  </div>
                  <span className="font-mono text-[13px] text-ink-secondary">{step.metaLine}</span>
                  <p className="font-body text-sm text-cta-surface">{step.description}</p>
                </li>
              ))}
            </ul>
          </SurfaceCard>

          {/* AI Recommendations Panel */}
          <SurfaceCard>
            <header className="flex items-start justify-between gap-md">
              <div className="flex flex-col gap-xs">
                <span className="font-mono text-mono-sm text-ink-secondary uppercase">
                  AI RECOMMENDATIONS (ADVISORY ONLY)
                </span>
                <h2 className="font-headline text-headline-sm text-ink-primary">
                  Generated suggestions
                </h2>
              </div>
              <span className="inline-flex items-center justify-center w-8 h-8 rounded-md bg-card-elevated border border-card-border text-ink-secondary shrink-0">
                <MaterialIcon name="lightbulb" className="text-[16px]" />
              </span>
            </header>

            <ul className="divide-y divide-card-border">
              {site.agentRecommendations.map((rec) => (
                <li key={rec.id} className="py-md first:pt-xs last:pb-xs flex flex-col gap-xs">
                  <div className="flex flex-wrap items-center justify-between gap-sm">
                    <span className="font-title text-title-md text-ink-primary">{rec.title}</span>
                    <StatusBadge label={rec.badgeLabel} status={rec.badgeTone} />
                  </div>
                  <span className="font-mono text-[13px] text-ink-secondary">{rec.metaLine}</span>
                  <p className="font-body text-sm text-cta-surface">{rec.description}</p>
                </li>
              ))}
            </ul>
          </SurfaceCard>

          {/* Agent Run Details */}
          <SurfaceCard>
            <header className="flex items-start justify-between gap-md">
              <div className="flex flex-col gap-xs">
                <span className="font-mono text-mono-sm text-ink-secondary uppercase">
                  AGENT RUN HISTORY (SYNTHETIC)
                </span>
                <h2 className="font-headline text-headline-sm text-ink-primary">
                  Recent run details
                </h2>
              </div>
              <span className="inline-flex items-center justify-center w-8 h-8 rounded-md bg-card-elevated border border-card-border text-ink-secondary shrink-0">
                <MaterialIcon name="history" className="text-[16px]" />
              </span>
            </header>

            <ul className="divide-y divide-card-border">
              {site.agentRuns.map((run) => (
                <li key={run.id} className="py-md first:pt-xs last:pb-xs flex flex-col gap-xs">
                  <div className="flex flex-wrap items-center justify-between gap-sm">
                    <span className="font-mono text-[13px] text-ink-primary">
                      {run.id} · {run.windowLabel}
                    </span>
                    <StatusBadge label={run.badgeLabel} status={run.badgeTone} />
                  </div>
                  <p className="font-body text-sm text-cta-surface">{run.summary}</p>
                </li>
              ))}
            </ul>
          </SurfaceCard>
        </div>

        {/* Right Column: Decision Explanation, Manager Approval Queue, Tool Execution & Safety */}
        <div className="lg:col-span-5 flex flex-col gap-md">
          {/* Why This Was Recommended */}
          <SurfaceCard variant="hero">
            <header className="flex items-start justify-between gap-sm">
              <div className="flex flex-col gap-xs">
                <span className="font-mono text-mono-sm text-cta-surface uppercase">
                  DECISION EXPLANATION
                </span>
                <h2 className="font-headline text-headline-sm text-ink-primary">
                  Why This Was Recommended
                </h2>
              </div>
              <span className="inline-flex items-center justify-center w-8 h-8 rounded-md bg-shell-bg/40 border border-cta-surface/25 text-ink-primary shrink-0">
                <MaterialIcon name="psychology" className="text-[16px]" />
              </span>
            </header>

            <ul className="divide-y divide-cta-surface/20">
              <li className="py-sm first:pt-xs flex flex-col gap-xs">
                <span className="font-mono text-mono-sm text-ink-primary uppercase">
                  MEASURED FACTS (VERIFIED SOURCES)
                </span>
                <p className="font-body text-sm text-cta-surface">
                  68,000 L combined (57% of 120,000 L usable): Main tank 54,400 L (simulated sensor,
                  09:55) + Roof tank 13,600 L (manual dipstick, 05:55, 4h stale). Utility tank
                  (20,000 L) is unavailable and excluded.
                </p>
              </li>
              <li className="py-sm flex flex-col gap-xs">
                <span className="font-mono text-mono-sm text-ink-primary uppercase">
                  ESTIMATED VALUES (WITH CONFIDENCE)
                </span>
                <p className="font-body text-sm text-cta-surface">
                  At 28,300 L/day estimated demand (7-day rolling curve), Friday reserve is
                  projected at ~41% (~49,200 L est.)—below the 45% (54,000 L) threshold.
                  Confidence: Moderate.
                </p>
              </li>
              <li className="py-sm flex flex-col gap-xs">
                <span className="font-mono text-mono-sm text-ink-primary uppercase">
                  DATA SOURCES &amp; EXCLUSIONS
                </span>
                <p className="font-body text-sm text-cta-surface">
                  Sources: Water Network telemetry, manual dipstick logs, and fictional supplier
                  comparison table. Return line flow sensor is invalid (09:42) and excluded.
                </p>
              </li>
              <li className="py-sm last:pb-xs flex flex-col gap-xs">
                <span className="font-mono text-mono-sm text-ink-primary uppercase">
                  SUPPLY SCHEDULE (UNCONFIRMED)
                </span>
                <p className="font-body text-sm text-cta-surface">
                  Municipal Trunk B is scheduled tomorrow (06:00–09:00, ~25,000 L est.) but is not
                  confirmed; no delivery confidence is available.
                </p>
              </li>
            </ul>
          </SurfaceCard>

          {/* Manager Approval Queue */}
          <SurfaceCard variant="elevated">
            <header className="flex items-start justify-between gap-sm">
              <div className="flex flex-col gap-xs">
                <span className="font-mono text-mono-sm uppercase text-pill-warning-ink">
                  MANAGER APPROVAL QUEUE
                </span>
                <h2 className="font-headline text-headline-sm text-ink-primary">
                  {site.contingencyPlan.id}
                </h2>
              </div>
              <StatusBadge
                label={planApprovalState === 'Pending' ? 'Pending approval' : `${planApprovalState} (intent)`}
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
                <span className="font-body text-sm text-cta-surface">Related operation</span>
                <span className="font-title text-title-md text-ink-primary text-right">
                  Stage tanker plan
                </span>
              </li>
              <li className="py-sm flex items-center justify-between gap-md">
                <span className="font-body text-sm text-cta-surface">Est. quantity &amp; cost</span>
                <span className="font-title text-title-md text-ink-primary tabular-nums text-right">
                  {formatNumber(site.contingencyPlan.estimatedLiters)} L · PKR{' '}
                  {formatNumber(site.contingencyPlan.estimatedCostPkr)}
                </span>
              </li>
              <li className="py-sm flex items-center justify-between gap-md">
                <span className="font-body text-sm text-cta-surface">Reason</span>
                <span className="font-body text-sm text-ink-primary text-right">
                  {site.contingencyPlan.reasonSummary}
                </span>
              </li>
            </ul>

            <footer className="flex flex-col gap-sm pt-xs">
              <AppButton variant="cta" className="w-full" onClick={() => navigate('/supply')}>
                <span>Review &amp; record intent</span>
                <MaterialIcon name="arrow_forward" className="text-[16px]" />
              </AppButton>
              <p className="font-body text-sm text-cta-surface text-pretty">
                Approval records manager intent only. It does not place an order, make a payment,
                contact a supplier, or perform any physical operation.
              </p>
            </footer>
          </SurfaceCard>

          {/* Tool Execution & Safety */}
          <SurfaceCard variant="safety">
            <header className="flex items-start justify-between gap-sm">
              <div className="flex flex-col gap-xs">
                <span className="font-mono text-mono-sm text-cta-surface uppercase">
                  TOOL EXECUTION &amp; SAFETY
                </span>
                <h2 className="font-headline text-headline-sm text-ink-primary">
                  Operation permissions
                </h2>
              </div>
              <span className="inline-flex items-center justify-center w-8 h-8 rounded-md bg-card-elevated/60 border border-card-border-strong text-ink-secondary shrink-0">
                <MaterialIcon name="verified_user" className="text-[16px]" />
              </span>
            </header>

            <ul className="divide-y divide-card-border">
              <li className="py-sm flex items-center justify-between gap-md">
                <div className="flex flex-col">
                  <span className="font-mono text-mono-sm text-ink-secondary uppercase">
                    REAL-MODE · HARDWARE SAFETY
                  </span>
                  <span className="font-body text-sm text-cta-surface">Autonomous pump STOP</span>
                </div>
                <span className="font-label text-label-md text-status-cyan shrink-0">
                  Permitted (STOP only)
                </span>
              </li>
              <li className="py-sm flex items-center justify-between gap-md">
                <div className="flex flex-col">
                  <span className="font-mono text-mono-sm text-status-rose uppercase">
                    BLOCKED · SAFETY RESTRICTION
                  </span>
                  <span className="font-body text-sm text-cta-surface">
                    Pump START / safety bypass
                  </span>
                </div>
                <span className="font-label text-label-md text-status-rose shrink-0">Blocked</span>
              </li>
              <li className="py-sm flex items-center justify-between gap-md">
                <div className="flex flex-col">
                  <span className="font-mono text-mono-sm text-ink-secondary uppercase">
                    SIMULATION-MODE · NO HARDWARE EFFECT
                  </span>
                  <span className="font-body text-sm text-cta-surface">
                    Telemetry &amp; forecast analysis
                  </span>
                </div>
                <span className="font-label text-label-md text-status-cyan shrink-0">
                  Completed
                </span>
              </li>
              <li className="py-sm flex items-center justify-between gap-md">
                <div className="flex flex-col">
                  <span className="font-mono text-mono-sm text-ink-secondary uppercase">
                    SIMULATION-MODE · NO HARDWARE EFFECT
                  </span>
                  <span className="font-body text-sm text-cta-surface">
                    Supplier &amp; incident analysis
                  </span>
                </div>
                <span className="font-label text-label-md text-status-cyan shrink-0">
                  Completed
                </span>
              </li>
              <li className="py-sm flex items-center justify-between gap-md">
                <div className="flex flex-col">
                  <span className="font-mono text-mono-sm text-ink-secondary uppercase">
                    SIMULATION-MODE · ADVISORY
                  </span>
                  <span className="font-body text-sm text-cta-surface">
                    Supply recommendation (Plan #04)
                  </span>
                </div>
                <span className="font-label text-label-md text-ink-primary shrink-0">
                  Requested
                </span>
              </li>
              <li className="py-sm flex items-center justify-between gap-md">
                <div className="flex flex-col">
                  <span className="font-mono text-mono-sm text-pill-warning-ink uppercase">
                    MANAGER-ONLY · HUMAN SIGN-OFF
                  </span>
                  <span className="font-body text-sm text-cta-surface">Record approval intent</span>
                </div>
                <span className="font-label text-label-md text-pill-warning-ink shrink-0">
                  Auth required
                </span>
              </li>
            </ul>

            <p className="font-body text-sm text-cta-surface text-pretty">
              Real-mode autonomous physical actions are restricted to STOP only. START is blocked
              when safety conditions prohibit it. Simulation operations never affect real hardware.
            </p>
          </SurfaceCard>
        </div>
      </div>
    </>
  )
}
