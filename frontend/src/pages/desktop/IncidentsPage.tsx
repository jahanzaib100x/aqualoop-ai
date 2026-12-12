import { useState } from 'react'
import AppButton from '../../components/AppButton'
import KpiSummaryCard from '../../components/KpiSummaryCard'
import { LiveIncidentsPanel } from '../../components/LiveIncidentsPanel'
import MaterialIcon from '../../components/MaterialIcon'
import PageHero from '../../components/PageHero'
import StatusBadge from '../../components/StatusBadge'
import SurfaceCard from '../../components/SurfaceCard'
import { useWorkspace } from '../../hooks/useWorkspaceContext'
import { useAuth } from '../../hooks/useAuthContext'
import { useLanguage } from '../../hooks/useLanguageContext'
import { translateSyntheticLabel, translateSyntheticText } from '../../i18n/translations'
import type { IncidentWorkflowState } from '../../types/aqualoop'

export default function IncidentsPage() {
  const { site, role, incidentOverrides, updateIncidentOverride } = useWorkspace()
  const { syntheticPreviewMode } = useAuth()
  const { t, language } = useLanguage()
  const [selectedIncidentId, setSelectedIncidentId] = useState<string>(
    site.activeIncidents[0]?.id || '',
  )
  const [draftObservation, setDraftObservation] = useState<string>('')
  const [draftResolutionNote, setDraftResolutionNote] = useState<string>('')

  const selectedIncident =
    site.activeIncidents.find((inc) => inc.id === selectedIncidentId) || site.activeIncidents[0]

  const currentOverride = selectedIncident ? incidentOverrides[selectedIncident.id] : undefined
  const activeWorkflowState: IncidentWorkflowState =
    currentOverride?.workflowState || selectedIncident.workflowState

  const handleSelectIncident = (id: string) => {
    setSelectedIncidentId(id)
    setDraftObservation('')
    setDraftResolutionNote('')
  }

  if (!syntheticPreviewMode) {
    return <LiveIncidentsPanel />
  }

  return (
    <>
      <LiveIncidentsPanel />
      <PageHero
        eyebrow={t('heroIncidentsEyebrow')}
        title={
          <>
            {site.activeIncidents.length} {t('incActiveIncidentsTitle')}
            <br />
            Verification &amp; review needed.
          </>
        }
        subtitle={`${site.siteName} · synthetic example · 1 critical safety lock · 2 high-severity sensor/leakage alerts · 2 reserve & telemetry warnings`}
        badgeLabel="3 require manager attention"
        badgeIcon="error_outline"
        badgeTone="warning"
      />

      {/* Incident Overview (4 Summary Cards) */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-md items-stretch">
        <KpiSummaryCard
          label="ACTIVE INCIDENTS"
          badgeLabel="SYNTHETIC"
          badgeClassName="bg-card-elevated border-card-border text-ink-primary"
          value={`${site.activeIncidents.length} active`}
          subtitle="1 critical · 2 high · 1 medium · 1 low"
          subtitleClassName="text-cta-surface"
        />
        <KpiSummaryCard
          label="CRITICAL INCIDENTS"
          labelClassName="text-cta-surface"
          variant="safety"
          badgeLabel="CRITICAL"
          badgeClassName="bg-card-elevated/70 border-status-rose/50 text-status-rose"
          value="1 critical"
          valueClassName="text-status-rose"
          subtitle="Pump safety interlock active"
          subtitleClassName="text-cta-surface"
        />
        <KpiSummaryCard
          label="MANAGER ATTENTION"
          labelClassName="text-pill-warning-ink"
          variant="warning"
          badgeLabel="ACTION"
          badgeClassName="bg-pill-warning-bg border-pill-warning-border text-pill-warning-ink"
          value="3 requiring review"
          subtitle="2 investigating · 1 pending review"
          subtitleClassName="text-cta-surface"
        />
        <KpiSummaryCard
          label="RESOLVED INCIDENTS"
          badgeLabel="HISTORY"
          badgeClassName="bg-card-elevated border-card-border text-status-cyan"
          value="3 resolved"
          subtitle="Logged in synthetic history below"
          subtitleClassName="text-cta-surface"
        />
      </section>

      {/* Main Two-Column Incidents Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-md items-start">
        {/* Left Column: Active Incidents List + Incident Timeline */}
        <div className="lg:col-span-7 flex flex-col gap-md">
          <SurfaceCard>
            <header className="flex items-start justify-between gap-md">
              <div className="flex flex-col gap-xs">
                <div className="flex flex-wrap items-center gap-sm">
                  <span className="font-mono text-mono-sm text-ink-secondary uppercase">
                    ACTIVE INCIDENTS
                  </span>
                  <span className="px-sm py-xs rounded-full bg-card-elevated border border-card-border font-mono text-mono-sm text-ink-primary uppercase">
                    {site.headerNoticeBadge}
                  </span>
                </div>
                <h2 className="font-headline text-headline-sm text-ink-primary">
                  {t('incOpenAlertsHeading')}
                </h2>
              </div>
              <span className="inline-flex items-center justify-center w-8 h-8 rounded-md bg-card-elevated border border-card-border text-ink-secondary shrink-0">
                <MaterialIcon name="notifications_active" className="text-[16px]" />
              </span>
            </header>

            <div className="flex flex-col gap-sm" role="listbox" aria-label="Active incidents">
              {site.activeIncidents.map((inc) => {
                const isSelected = inc.id === selectedIncident.id
                const stateLabel = incidentOverrides[inc.id]?.workflowState || inc.workflowState
                const stateTone =
                  stateLabel === 'Resolved'
                    ? 'cyan'
                    : stateLabel === 'Investigating'
                      ? 'warning'
                      : stateLabel === 'Unresolved'
                        ? 'rose'
                        : inc.workflowTone

                return (
                  <button
                    key={inc.id}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onClick={() => handleSelectIncident(inc.id)}
                    className={`text-left rounded-lg p-md flex flex-col gap-xs transition-colors duration-150 ease-out cursor-pointer ${
                      isSelected
                        ? 'bg-card-elevated border border-nav-active'
                        : 'bg-shell-bg/60 border border-card-border hover:border-card-border-strong'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-sm">
                      <div className="flex flex-wrap items-center gap-sm">
                        <span
                          className={`font-mono text-mono-sm uppercase ${
                            isSelected ? 'text-status-cyan' : 'text-ink-secondary'
                          }`}
                        >
                          {inc.id}
                        </span>
                        <span className="font-title text-title-md text-ink-primary">
                          {inc.title}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-xs shrink-0">
                        <StatusBadge label={inc.severity} status={inc.severityTone} />
                        <StatusBadge label={stateLabel} status={stateTone} />
                      </div>
                    </div>
                    {role === 'manager' && (
                      <span className="font-mono text-[13px] text-ink-secondary">
                        {inc.metaLine}
                      </span>
                    )}
                    <p className="font-body text-sm text-cta-surface">{translateSyntheticText(inc.summary, language)}</p>
                  </button>
                )
              })}
            </div>
          </SurfaceCard>

          {/* Incident Timeline */}
          <SurfaceCard>
            <header className="flex items-start justify-between gap-md">
              <div className="flex flex-col gap-xs">
                <span className="font-mono text-mono-sm text-ink-secondary uppercase">
                  INCIDENT TIMELINE · {selectedIncident.id}
                </span>
                <h2 className="font-headline text-headline-sm text-ink-primary">
                  {t('incEventLogHeading')}
                </h2>
              </div>
              <span className="inline-flex items-center justify-center w-8 h-8 rounded-md bg-card-elevated border border-card-border text-ink-secondary shrink-0">
                <MaterialIcon name="timeline" className="text-[16px]" />
              </span>
            </header>

            <ul className="divide-y divide-card-border">
              {selectedIncident.timeline.map((ev) => (
                <li
                  key={ev.step}
                  className="py-sm first:pt-xs last:pb-xs flex items-start justify-between gap-md"
                >
                  <div className="flex flex-col gap-xs">
                    <span className="font-title text-title-md text-ink-primary">{translateSyntheticText(ev.title, language)}</span>
                    <span className="font-mono text-[13px] text-cta-surface">{translateSyntheticText(ev.detail, language)}</span>
                  </div>
                  <StatusBadge label={translateSyntheticLabel(ev.statusLabel, language)} status={ev.statusTone} />
                </li>
              ))}
              {currentOverride?.observation && (
                <li className="py-sm flex items-start justify-between gap-md">
                  <div className="flex flex-col gap-xs">
                    <span className="font-title text-title-md text-ink-primary">
                      Manager observation logged (synthetic)
                    </span>
                    <span className="font-mono text-[13px] text-cta-surface">
                      {currentOverride.observation}
                    </span>
                  </div>
                  <StatusBadge label="Logged" status="cyan" />
                </li>
              )}
              {currentOverride?.resolutionNote && (
                <li className="py-sm flex items-start justify-between gap-md">
                  <div className="flex flex-col gap-xs">
                    <span className="font-title text-title-md text-ink-primary">
                      Manager resolution note (does not clear hardware lock)
                    </span>
                    <span className="font-mono text-[13px] text-cta-surface">
                      {currentOverride.resolutionNote}
                    </span>
                  </div>
                  <StatusBadge label="Manager log" status="cyan" />
                </li>
              )}
            </ul>
          </SurfaceCard>
        </div>

        {/* Right Column: Incident Details Panel + Resolution & Manager Workflow */}
        <div className="lg:col-span-5 flex flex-col gap-md">
          <SurfaceCard variant="hero">
            <header className="flex items-start justify-between gap-sm">
              <div className="flex flex-col gap-xs">
                <span className="font-mono text-mono-sm text-cta-surface uppercase">
                  INCIDENT DETAILS · {selectedIncident.id}
                </span>
                <h2 className="font-headline text-headline-sm text-ink-primary">
                  {selectedIncident.title}
                </h2>
              </div>
              <StatusBadge label={translateSyntheticLabel(selectedIncident.severity, language)} status={selectedIncident.severityTone} />
            </header>

            <p className="font-body text-sm text-cta-surface text-pretty">
              {translateSyntheticText(selectedIncident.detailDescription, language)}
            </p>

            <ul className="divide-y divide-cta-surface/20">
              <li className="py-sm first:pt-xs flex flex-col gap-xs">
                <span className="font-mono text-mono-sm text-ink-primary uppercase">
                  AFFECTED ASSET &amp; SOURCE
                </span>
                <p className="font-body text-sm text-cta-surface">
                  {selectedIncident.affectedAssetAndSource}
                </p>
              </li>
              <li className="py-sm flex flex-col gap-xs">
                <span className="font-mono text-mono-sm text-ink-primary uppercase">
                  MEASURED FACTS &amp; LAST VALID READING
                </span>
                <p className="font-body text-sm text-cta-surface">
                  {selectedIncident.measuredFacts}
                </p>
              </li>
              <li className="py-sm flex flex-col gap-xs">
                <span className="font-mono text-mono-sm text-ink-primary uppercase">
                  VERIFICATION SEPARATION
                </span>
                <p className="font-body text-sm text-cta-surface">
                  {selectedIncident.verificationSeparation}
                </p>
              </li>
              <li className="py-sm flex flex-col gap-xs">
                <span className="font-mono text-mono-sm text-ink-primary uppercase">
                  STATUS &amp; RELATED EVENTS
                </span>
                <p className="font-body text-sm text-cta-surface">
                  {selectedIncident.statusAndRelated}
                </p>
              </li>
              <li className="py-sm last:pb-xs flex flex-col gap-xs">
                <span className="font-mono text-mono-sm text-ink-primary uppercase">
                  RECOMMENDED NEXT ACTION
                </span>
                <p className="font-body text-sm text-cta-surface">
                  {selectedIncident.recommendedNextAction}
                </p>
              </li>
            </ul>
          </SurfaceCard>

          {/* Resolution and Manager Workflow */}
          {role === 'manager' ? (
            <SurfaceCard variant="elevated">
              <header className="flex items-start justify-between gap-sm">
                <div className="flex flex-col gap-xs">
                  <span className="font-mono text-mono-sm uppercase text-pill-warning-ink">
                    MANAGER WORKFLOW
                  </span>
                  <h2 className="font-headline text-headline-sm text-ink-primary">
                    {t('incResolutionLogHeading')}
                  </h2>
                </div>
                <StatusBadge
                  label={activeWorkflowState}
                  status={activeWorkflowState === 'Resolved' ? 'cyan' : 'warning'}
                />
              </header>

              {/* 1. Investigation Status */}
              <div className="flex flex-col gap-xs pt-xs border-t border-card-border">
                <span className="font-mono text-mono-sm text-cta-surface uppercase">
                  1. INVESTIGATION STATUS
                </span>
                <div className="flex flex-wrap items-center justify-between gap-sm">
                  <div
                    className="flex flex-wrap items-center gap-xs"
                    role="group"
                    aria-label="Incident workflow state"
                  >
                    {(['Pending', 'Investigating', 'Resolved', 'Unresolved'] as const).map((st) => {
                      const active = activeWorkflowState === st
                      return (
                        <span
                          key={st}
                          className={`px-sm py-xs rounded-full border font-label text-label-md ${
                            active
                              ? st === 'Resolved'
                                ? 'bg-card-bg border-status-cyan/60 text-status-cyan'
                                : st === 'Unresolved'
                                  ? 'bg-card-bg border-status-rose/50 text-status-rose'
                                  : 'bg-pill-warning-bg border-pill-warning-border text-pill-warning-ink'
                              : 'bg-card-bg border-card-border text-ink-secondary'
                          }`}
                        >
                          {st}
                        </span>
                      )
                    })}
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      updateIncidentOverride(selectedIncident.id, {
                        workflowState: 'Investigating',
                      })
                    }
                    className="inline-flex items-center justify-center px-md py-xs rounded-md bg-card-bg border border-card-border hover:border-card-border-strong text-ink-primary font-label text-label-md transition-colors cursor-pointer"
                  >
                    Mark investigating
                  </button>
                </div>
              </div>

              {/* 2. Manual Observation */}
              <div className="flex flex-col gap-xs pt-sm border-t border-card-border">
                <label
                  htmlFor="manual-observation"
                  className="font-mono text-mono-sm text-cta-surface uppercase"
                >
                  2. {t('incObservationLabel')}
                </label>
                <div className="flex flex-col sm:flex-row gap-xs">
                  <input
                    id="manual-observation"
                    type="text"
                    value={
                      draftObservation ||
                      currentOverride?.observation ||
                      selectedIncident.initialObservation
                    }
                    onChange={(e) => setDraftObservation(e.target.value)}
                    className="flex-1 min-w-0 rounded-md bg-shell-bg border border-card-border px-md py-sm font-body text-sm text-ink-primary focus:border-nav-active focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const text =
                        draftObservation.trim() || selectedIncident.initialObservation
                      updateIncidentOverride(selectedIncident.id, { observation: text })
                    }}
                    className="inline-flex items-center justify-center px-md py-sm rounded-md bg-card-bg border border-card-border hover:border-card-border-strong text-ink-primary font-label text-label-md transition-colors shrink-0 cursor-pointer"
                  >
                    Record observation
                  </button>
                </div>
              </div>

              {/* 3. Resolution Note & Manager Log */}
              <div className="flex flex-col gap-sm pt-sm border-t border-card-border">
                <label
                  htmlFor="resolution-note"
                  className="font-mono text-mono-sm text-cta-surface uppercase"
                >
                  3. {t('incResolutionNoteLabel')}
                </label>
                <input
                  id="resolution-note"
                  type="text"
                  value={draftResolutionNote}
                  onChange={(e) => setDraftResolutionNote(e.target.value)}
                  placeholder={t('incResolutionPlaceholder')}
                  className="w-full rounded-md bg-shell-bg border border-card-border px-md py-sm font-body text-sm text-ink-primary placeholder:text-ink-muted focus:border-nav-active focus:outline-none"
                />
                <AppButton
                  variant="cta"
                  className="w-full"
                  onClick={() => {
                    const note =
                      draftResolutionNote.trim() ||
                      'Manager logged synthetic resolution note (hardware lock unchanged).'
                    updateIncidentOverride(selectedIncident.id, {
                      workflowState: 'Resolved',
                      resolutionNote: note,
                    })
                    setDraftResolutionNote('')
                  }}
                >
                  <span>Mark resolved (manager log only)</span>
                  <MaterialIcon name="check_circle" className="text-[16px]" />
                </AppButton>
              </div>

              <p className="font-body text-sm text-cta-surface text-pretty">
                Physical faults and hardware pump safety interlocks cannot be cleared through this
                dashboard. Recording a resolution note updates the manager log only; on-site
                physical verification is required to clear hardware locks.
              </p>
            </SurfaceCard>
          ) : (
            <SurfaceCard variant="elevated">
              <div className="flex items-center justify-between gap-sm">
                <span className="font-mono text-mono-sm text-ink-secondary uppercase">
                  HOUSEHOLD USER PUBLIC INCIDENT VIEW
                </span>
                <StatusBadge label="Read-only" status="cyan" />
              </div>
              <p className="font-body text-body-md text-cta-surface">
                Household Users have read-only access to sanitized site incident summaries. Incident
                investigation updates and resolution notes require Operations Manager permissions.
              </p>
            </SurfaceCard>
          )}
        </div>
      </div>

      {/* Incident History Table */}
      <SurfaceCard>
        <header className="flex flex-wrap items-start justify-between gap-md">
          <div className="flex flex-col gap-xs">
            <div className="flex flex-wrap items-center gap-sm">
              <span className="font-mono text-mono-sm text-ink-secondary uppercase">
                INCIDENT HISTORY
              </span>
              <span className="px-sm py-xs rounded-full bg-card-elevated border border-card-border font-mono text-mono-sm text-ink-primary uppercase">
                {site.headerNoticeBadge}
              </span>
            </div>
            <h2 className="font-headline text-headline-sm text-ink-primary">
              {t('incPastRecordsHeading')}
            </h2>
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
                  INCIDENT ID
                </th>
                <th className="py-sm pr-md font-mono text-[13px] text-ink-secondary uppercase">
                  INCIDENT TYPE
                </th>
                <th className="py-sm pr-md font-mono text-[13px] text-ink-secondary uppercase">
                  AFFECTED ASSET
                </th>
                <th className="py-sm pr-md font-mono text-[13px] text-ink-secondary uppercase">
                  SEVERITY
                </th>
                <th className="py-sm pr-md font-mono text-[13px] text-ink-secondary uppercase">
                  DETECTED
                </th>
                <th className="py-sm pr-md font-mono text-[13px] text-ink-secondary uppercase">
                  RESOLVED
                </th>
                <th className="py-sm font-mono text-[13px] text-ink-secondary uppercase">
                  FINAL STATUS
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-card-border">
              {site.pastIncidents.map((past) => (
                <tr key={past.id}>
                  <td className="py-sm pr-md font-mono text-sm text-ink-primary tabular-nums whitespace-nowrap">
                    {past.id}
                  </td>
                  <td className="py-sm pr-md font-body text-[15px] text-cta-surface">
                    {translateSyntheticLabel(past.type, language)}
                  </td>
                  <td className="py-sm pr-md font-body text-[15px] text-cta-surface">
                    {past.asset}
                  </td>
                  <td
                    className={`py-sm pr-md font-label text-sm ${
                      past.severityTone === 'rose'
                        ? 'text-status-rose'
                        : past.severityTone === 'warning'
                          ? 'text-pill-warning-ink'
                          : 'text-status-cyan'
                    }`}
                  >
                    {past.severity}
                  </td>
                  <td className="py-sm pr-md font-mono text-sm text-cta-surface tabular-nums whitespace-nowrap">
                    {past.detectedDate}
                  </td>
                  <td className="py-sm pr-md font-mono text-sm text-cta-surface tabular-nums whitespace-nowrap">
                    {past.resolvedDate}
                  </td>
                  <td className="py-sm">
                    <StatusBadge
                      label={past.finalStatus}
                      status={past.finalStatus === 'Resolved' ? 'cyan' : 'rose'}
                    />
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
