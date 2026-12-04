import KpiSummaryCard from '../../components/KpiSummaryCard'
import { LiveRecoveryAndSimPanel } from '../../components/LiveRecoveryAndSimPanel'
import MaterialIcon from '../../components/MaterialIcon'
import PageHero from '../../components/PageHero'
import StatusBadge from '../../components/StatusBadge'
import SurfaceCard from '../../components/SurfaceCard'
import { useWorkspace } from '../../hooks/useWorkspaceContext'
import { useAuth } from '../../hooks/useAuthContext'
import { useLanguage } from '../../hooks/useLanguageContext'

const STAGES = [
  {
    stage: 'STAGE 1',
    icon: 'water_drop',
    iconColor: 'text-status-cyan',
    title: 'Greywater collection',
    metric: '6,400 L est. · Simulated',
    metricColor: 'text-status-cyan',
    copy: 'Conceptual intake stage. Physical pipe routing is not mapped or verified.',
  },
  {
    stage: 'STAGE 2',
    icon: 'filter_alt',
    iconColor: 'text-pill-warning-ink',
    title: 'Treatment & filtration',
    metric: '5,900 L est. · Sensor stale',
    metricColor: 'text-pill-warning-ink',
    copy: 'Conceptual filtration stage. No treatment effectiveness or lab quality claim is made.',
  },
  {
    stage: 'STAGE 3',
    icon: 'propane_tank',
    iconColor: 'text-status-cyan',
    title: 'Recovery storage',
    metric: '4,800 L manual · Non-potable',
    metricColor: 'text-status-cyan',
    copy: 'Held in isolated non-potable storage. Never mixed with drinking-water reserve.',
  },
  {
    stage: 'STAGE 4',
    icon: 'yard',
    iconColor: 'text-status-cyan',
    title: 'Non-potable distribution',
    metric: '1,100 L est. · Approved only',
    metricColor: 'text-status-cyan',
    copy: 'Restricted to explicitly approved non-potable uses. Never safe for drinking.',
  },
]

export default function CircularRecoveryPage() {
  const { site } = useWorkspace()
  const { syntheticPreviewMode } = useAuth()
  const { t } = useLanguage()

  if (!syntheticPreviewMode) {
    return <LiveRecoveryAndSimPanel />
  }

  return (
    <>
      <LiveRecoveryAndSimPanel />
      <PageHero
        eyebrow={t('heroCircularEyebrow')}
        title={
          <>
            {t('heroCircularTitle1')}
            <br />
            {t('heroCircularTitle2')}
          </>
        }
        subtitle={`${site.siteName} · ${t('recHeroSubtitle')}`}
        badgeLabel={t('recHeroBadge')}
        badgeIcon="error_outline"
        badgeTone="warning"
      />

      {/* Recovery Overview (5 Summary Cards) */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-md items-stretch">
        <KpiSummaryCard
          label={t('recCardGreywater')}
          badgeLabel={t('recBadgeEstimated')}
          badgeClassName="bg-card-elevated border-card-border text-ink-primary"
          value="6,400 L"
          subtitle={t('recCardGreywaterSub')}
          subtitleClassName="text-cta-surface"
        />
        <KpiSummaryCard
          label={t('recCardProcessed')}
          badgeLabel={t('recBadgeSimulated')}
          badgeClassName="bg-card-elevated border-card-border text-status-cyan"
          value="5,900 L"
          subtitle={t('recCardProcessedSub')}
          subtitleClassName="text-cta-surface"
        />
        <KpiSummaryCard
          label={t('recCardAvailable')}
          labelClassName="text-cta-surface"
          variant="heroSubtle"
          badgeLabel={t('recBadgeNonPotable')}
          badgeClassName="bg-shell-bg/60 border-cta-surface/25 text-status-cyan"
          value="4,800 L"
          subtitle={t('recCardAvailableSub')}
          subtitleClassName="text-cta-surface"
        />
        <KpiSummaryCard
          label={t('recCardUsed')}
          badgeLabel={t('recBadgeEstimated')}
          badgeClassName="bg-card-elevated border-card-border text-ink-primary"
          value="1,100 L"
          subtitle={t('recCardUsedSub')}
          subtitleClassName="text-cta-surface"
        />

        <SurfaceCard
          variant="safety"
          className="justify-between gap-sm h-full sm:col-span-2 lg:col-span-2"
        >
          <header className="flex items-center justify-between gap-sm">
            <span className="font-mono text-mono-sm text-cta-surface uppercase">
              {t('recCardStatus')}
            </span>
            <span className="px-sm py-xs rounded-full bg-card-elevated/70 border border-pill-warning-border font-mono text-mono-sm text-pill-warning-ink uppercase">
              {t('recCardStatusBadge')}
            </span>
          </header>
          <div className="flex flex-col gap-xs">
            <span className="font-headline text-headline-sm text-pill-warning-ink">
              Monitoring degraded · Non-potable isolation enforced
            </span>
            <p className="font-body text-sm text-cta-surface">
              Filter differential sensor stale (4h) · Auxiliary Basin B unavailable (never 0 L) ·
              Excluded from 68,000 L drinking reserve.
            </p>
          </div>
        </SurfaceCard>
      </section>

      {/* Recovery Process Visualization */}
      <SurfaceCard>
        <header className="flex flex-wrap items-start justify-between gap-md">
          <div className="flex flex-col gap-xs">
            <div className="flex flex-wrap items-center gap-sm">
              <span className="font-mono text-mono-sm text-ink-secondary uppercase">
                RECOVERY PROCESS
              </span>
              <span className="px-sm py-xs rounded-full bg-card-elevated border border-card-border font-mono text-mono-sm text-ink-primary uppercase">
                ILLUSTRATIVE SYSTEM VIEW
              </span>
            </div>
            <h2 className="font-headline text-headline-sm text-ink-primary">
              {t('recStagesHeading')}
            </h2>
          </div>
          <span className="inline-flex items-center justify-center w-8 h-8 rounded-md bg-card-elevated border border-card-border text-ink-secondary shrink-0">
            <MaterialIcon name="recycling" className="text-[16px]" />
          </span>
        </header>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-md items-stretch">
          {STAGES.map((st) => (
            <div
              key={st.stage}
              className="rounded-lg bg-shell-bg/70 border border-card-border p-md flex flex-col justify-between gap-sm h-full"
            >
              <div className="flex items-center justify-between gap-xs">
                <span className="font-mono text-mono-sm text-ink-secondary uppercase">
                  {st.stage}
                </span>
                <MaterialIcon name={st.icon} className={`text-[18px] ${st.iconColor}`} />
              </div>
              <div className="flex flex-col gap-xs">
                <span className="font-title text-title-md text-ink-primary">{st.title}</span>
                <span className={`font-mono text-sm tabular-nums ${st.metricColor}`}>
                  {st.metric}
                </span>
                <p className="font-body text-[15px] text-cta-surface">{st.copy}</p>
              </div>
            </div>
          ))}
        </div>

        <p className="font-body text-[15px] text-cta-surface text-pretty">
          Illustrative system view only: not all physical equipment or treatment stages are
          confirmed as installed or verified. No treatment effectiveness or drinking-water safety is
          claimed.
        </p>
      </SurfaceCard>

      {/* Main Two-Column Circular Recovery Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-md items-start">
        {/* Left Column: Recovery Storage + Recovery Usage */}
        <div className="lg:col-span-7 flex flex-col gap-md">
          <SurfaceCard>
            <header className="flex items-start justify-between gap-md">
              <div className="flex flex-col gap-xs">
                <div className="flex flex-wrap items-center gap-sm">
                  <span className="font-mono text-mono-sm text-ink-secondary uppercase">
                    RECOVERY STORAGE
                  </span>
                  <span className="px-sm py-xs rounded-full bg-card-elevated border border-card-border font-mono text-mono-sm text-ink-primary uppercase">
                    NON-POTABLE ONLY
                  </span>
                </div>
                <h2 className="font-headline text-headline-sm text-ink-primary">
                  {t('recTanksHeading')}
                </h2>
              </div>
              <span className="inline-flex items-center justify-center w-8 h-8 rounded-md bg-card-elevated border border-card-border text-ink-secondary shrink-0">
                <MaterialIcon name="water" className="text-[16px]" />
              </span>
            </header>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-md">
              {/* Tank A */}
              <div className="rounded-lg bg-shell-bg/70 border border-pill-warning-border p-md flex flex-col justify-between gap-sm">
                <div className="flex items-start justify-between gap-sm">
                  <div className="flex flex-col gap-xs">
                    <span className="font-title text-title-md text-ink-primary">
                      Non-Potable Tank A
                    </span>
                    <span className="font-mono text-sm text-cta-surface">MANUAL · Dipstick</span>
                  </div>
                  <StatusBadge label="Stale" status="warning" />
                </div>
                <div className="flex flex-col gap-xs">
                  <span className="font-headline text-headline-sm text-ink-primary tabular-nums">
                    4,800 L / 10,000 L
                  </span>
                  <span className="font-mono text-sm text-status-cyan tabular-nums">
                    48% filled · NON-POTABLE
                  </span>
                </div>
                <span className="font-body text-[15px] text-cta-surface">
                  Updated: 08:15 local (2h 47m ago) · Sensor health: Manual log only
                </span>
              </div>

              {/* Basin B — Strictly Unavailable, never 0 L */}
              <div className="rounded-lg bg-shell-bg/70 border border-status-rose/40 p-md flex flex-col justify-between gap-sm">
                <div className="flex items-start justify-between gap-sm">
                  <div className="flex flex-col gap-xs">
                    <span className="font-title text-title-md text-ink-primary">Aux Basin B</span>
                    <span className="font-mono text-sm text-cta-surface">
                      TELEMETRY · Level sensor
                    </span>
                  </div>
                  <StatusBadge label="Unavailable" status="rose" />
                </div>
                <div className="flex flex-col gap-xs">
                  <span className="font-headline text-headline-sm text-status-rose tabular-nums">
                    Unavailable
                  </span>
                  <span className="font-mono text-sm text-cta-surface tabular-nums">
                    5,000 L cap. · % Not calculable
                  </span>
                </div>
                <span className="font-body text-[15px] text-cta-surface">
                  Offline since 07:10 local · Excluded from available total (never 0 L)
                </span>
              </div>
            </div>
          </SurfaceCard>

          {/* Recovery Usage */}
          <SurfaceCard>
            <header className="flex items-start justify-between gap-md">
              <div className="flex flex-col gap-xs">
                <span className="font-mono text-mono-sm text-ink-secondary uppercase">
                  RECOVERY USAGE
                </span>
                <h2 className="font-headline text-headline-sm text-ink-primary">
                  {t('recPurposesHeading')}
                </h2>
              </div>
              <span className="inline-flex items-center justify-center w-8 h-8 rounded-md bg-card-elevated border border-card-border text-ink-secondary shrink-0">
                <MaterialIcon name="checklist" className="text-[16px]" />
              </span>
            </header>

            <ul className="divide-y divide-card-border">
              <li className="py-sm first:pt-xs flex flex-wrap items-start justify-between gap-sm">
                <div className="flex flex-col gap-xs">
                  <span className="font-title text-title-md text-ink-primary">
                    Landscape &amp; garden irrigation
                  </span>
                  <span className="font-mono text-sm text-cta-surface tabular-nums">
                    750 L estimated · Manual log · 07:30 local
                  </span>
                </div>
                <StatusBadge label="Approved · Non-potable" status="cyan" />
              </li>
              <li className="py-sm flex flex-wrap items-start justify-between gap-sm">
                <div className="flex flex-col gap-xs">
                  <span className="font-title text-title-md text-ink-primary">
                    Courtyard &amp; exterior cleaning
                  </span>
                  <span className="font-mono text-sm text-cta-surface tabular-nums">
                    350 L estimated · Manual log · 09:00 local
                  </span>
                </div>
                <StatusBadge label="Approved · Non-potable" status="cyan" />
              </li>
              <li className="py-sm flex flex-wrap items-start justify-between gap-sm">
                <div className="flex flex-col gap-xs">
                  <span className="font-title text-title-md text-ink-primary">
                    Cooling tower makeup (proposed)
                  </span>
                  <span className="font-mono text-sm text-cta-surface">
                    Unavailable · Pending manager &amp; safety review
                  </span>
                </div>
                <StatusBadge label="Pending review" status="warning" />
              </li>
              <li className="py-sm last:pb-xs flex flex-wrap items-start justify-between gap-sm">
                <div className="flex flex-col gap-xs">
                  <span className="font-title text-title-md text-ink-primary">
                    Drinking, kitchen &amp; potable lines
                  </span>
                  <span className="font-mono text-sm text-cta-surface">
                    Safety policy · Hard isolation enforced
                  </span>
                </div>
                <StatusBadge label="Prohibited" status="rose" />
              </li>
            </ul>
          </SurfaceCard>
        </div>

        {/* Right Column: System Health + Non-Potable Safety Rules */}
        <div className="lg:col-span-5 flex flex-col gap-md">
          <SurfaceCard variant="hero">
            <header className="flex items-start justify-between gap-sm">
              <div className="flex flex-col gap-xs">
                <span className="font-mono text-mono-sm text-cta-surface uppercase">
                  SYSTEM HEALTH
                </span>
                <h2 className="font-headline text-headline-sm text-ink-primary">
                  {t('recSubsystemHeading')}
                </h2>
              </div>
              <span className="inline-flex items-center justify-center w-8 h-8 rounded-md bg-shell-bg/40 border border-cta-surface/25 text-ink-primary shrink-0">
                <MaterialIcon name="monitor_heart" className="text-[16px]" />
              </span>
            </header>

            <ul className="divide-y divide-cta-surface/20">
              <li className="py-sm first:pt-xs flex flex-col gap-xs">
                <span className="font-mono text-mono-sm text-ink-primary uppercase">
                  COLLECTION STATUS
                </span>
                <p className="font-body text-[15px] text-cta-surface">
                  Monitoring: Simulated intake active (6,400 L est.). Physical pipe condition is not
                  confirmed.
                </p>
              </li>
              <li className="py-sm flex flex-col gap-xs">
                <span className="font-mono text-mono-sm text-ink-primary uppercase">
                  FILTER &amp; TREATMENT STATUS
                </span>
                <p className="font-body text-[15px] text-cta-surface">
                  Sensor warning: Differential pressure sensor stale (4h). No treatment efficiency
                  or lab water-quality claim is made.
                </p>
              </li>
              <li className="py-sm flex flex-col gap-xs">
                <span className="font-mono text-mono-sm text-ink-primary uppercase">
                  STORAGE &amp; DISTRIBUTION
                </span>
                <p className="font-body text-[15px] text-cta-surface">
                  Tank A: 4,800 L manual (Stale). Basin B: Unavailable (never 0 L). Distribution
                  restricted to approved non-potable uses.
                </p>
              </li>
              <li className="py-sm last:pb-xs flex flex-col gap-xs">
                <span className="font-mono text-mono-sm text-ink-primary uppercase">
                  ACTIVE WARNINGS (2)
                </span>
                <p className="font-body text-[15px] text-cta-surface">
                  1) Filter pressure sensor stale · 2) Aux Basin B telemetry unavailable since 07:10
                  local.
                </p>
              </li>
            </ul>
          </SurfaceCard>

          <SurfaceCard variant="safety">
            <header className="flex items-start justify-between gap-sm">
              <div className="flex flex-col gap-xs">
                <span className="font-mono text-mono-sm text-cta-surface uppercase">
                  ISOLATION &amp; SAFETY
                </span>
                <h2 className="font-headline text-headline-sm text-ink-primary">
                  {t('recBoundaryHeading')}
                </h2>
              </div>
              <span className="inline-flex items-center justify-center w-8 h-8 rounded-md bg-card-elevated/60 border border-card-border-strong text-status-rose shrink-0">
                <MaterialIcon name="gpp_maybe" className="text-[16px]" />
              </span>
            </header>

            <ul className="divide-y divide-card-border">
              <li className="py-sm first:pt-xs flex items-center justify-between gap-md">
                <span className="font-body text-sm text-cta-surface">Drinking / potable use</span>
                <span className="font-label text-label-md text-status-rose shrink-0">
                  Strictly prohibited
                </span>
              </li>
              <li className="py-sm flex items-center justify-between gap-md">
                <span className="font-body text-sm text-cta-surface">
                  Potable reserve (68,000 L)
                </span>
                <span className="font-label text-label-md text-status-cyan shrink-0">
                  Kept separate
                </span>
              </li>
              <li className="py-sm last:pb-xs flex items-center justify-between gap-md">
                <span className="font-body text-sm text-cta-surface">
                  Simulation vs real hardware
                </span>
                <span className="font-label text-label-md text-status-cyan shrink-0">Isolated</span>
              </li>
            </ul>

            <p className="font-body text-sm text-cta-surface text-pretty">
              Recovered greywater is NON-POTABLE and excluded from main building drinking-water
              availability. Do not infer drinking safety from synthetic recovery counts.
            </p>
          </SurfaceCard>
        </div>
      </div>

      {/* Recovery History Table */}
      <SurfaceCard>
        <header className="flex flex-wrap items-start justify-between gap-md">
          <div className="flex flex-col gap-xs">
            <div className="flex flex-wrap items-center gap-sm">
              <span className="font-mono text-mono-sm text-ink-secondary uppercase">
                RECOVERY HISTORY
              </span>
              <span className="px-sm py-xs rounded-full bg-card-elevated border border-card-border font-mono text-mono-sm text-ink-primary uppercase">
                {site.headerNoticeBadge}
              </span>
            </div>
            <h2 className="font-headline text-headline-sm text-ink-primary">
              {t('recVolumeLogHeading')}
            </h2>
            <p className="font-body text-sm text-cta-surface">
              Daily synthetic balance: Remaining = Recovered − Used (no unrecorded carryover
              assumed).
            </p>
          </div>
          <span className="inline-flex items-center justify-center w-8 h-8 rounded-md bg-card-elevated border border-card-border text-ink-secondary shrink-0">
            <MaterialIcon name="history" className="text-[16px]" />
          </span>
        </header>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-card-border">
                <th className="py-sm pr-md font-mono text-[13px] text-ink-secondary uppercase">
                  DATE &amp; TIME
                </th>
                <th className="py-sm pr-md font-mono text-[13px] text-ink-secondary uppercase">
                  COLLECTED
                </th>
                <th className="py-sm pr-md font-mono text-[13px] text-ink-secondary uppercase">
                  RECOVERED
                </th>
                <th className="py-sm pr-md font-mono text-[13px] text-ink-secondary uppercase">
                  USED (NON-POTABLE)
                </th>
                <th className="py-sm pr-md font-mono text-[13px] text-ink-secondary uppercase">
                  REMAINING
                </th>
                <th className="py-sm pr-md font-mono text-[13px] text-ink-secondary uppercase">
                  DATA SOURCE
                </th>
                <th className="py-sm font-mono text-[13px] text-ink-secondary uppercase">
                  RECORD STATUS
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-card-border">
              {site.recoveryLogs.map((row) => (
                <tr key={row.dateTime}>
                  <td className="py-sm pr-md font-mono text-[15px] text-ink-primary tabular-nums whitespace-nowrap">
                    {row.dateTime}
                  </td>
                  <td
                    className={`py-sm pr-md font-mono text-[15px] tabular-nums whitespace-nowrap ${
                      row.isUnavailable ? 'text-status-rose' : 'text-cta-surface'
                    }`}
                  >
                    {row.collectedLabel}
                  </td>
                  <td
                    className={`py-sm pr-md font-mono text-[15px] tabular-nums whitespace-nowrap ${
                      row.isUnavailable ? 'text-status-rose' : 'text-cta-surface'
                    }`}
                  >
                    {row.recoveredLabel}
                  </td>
                  <td className="py-sm pr-md font-mono text-[15px] text-cta-surface tabular-nums whitespace-nowrap">
                    {row.usedLabel}
                  </td>
                  <td
                    className={`py-sm pr-md font-mono text-[15px] tabular-nums whitespace-nowrap ${
                      row.isUnavailable ? 'text-status-rose' : 'text-ink-primary'
                    }`}
                  >
                    {row.remainingLabel}
                  </td>
                  <td className="py-sm pr-md font-body text-[15px] text-cta-surface">
                    {row.sourceLabel}
                  </td>
                  <td className="py-sm">
                    <StatusBadge label={row.statusLabel} status={row.statusTone} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </SurfaceCard>
    </>
  )
}
