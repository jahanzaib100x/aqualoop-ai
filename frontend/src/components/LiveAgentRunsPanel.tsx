import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../hooks/useAuthContext'
import { useLanguage } from '../hooks/useLanguageContext'
import { type AgentTrigger, useLiveAgentRuns } from '../hooks/useLiveAgentRuns'
import { useVoiceActionListener } from '../hooks/useVoiceActionListener'
import {
  cleanAgentSummary,
  humanizeLabel,
  humanizeModelLabel,
} from '../utils/humanize'
import { useTelemetryCalibration } from '../utils/telemetryCalibration'
import { formatPktTime } from '../utils/time'
import AppButton from './AppButton'
import { ManagerAccessOnlyCard } from './ManagerAccessOnlyCard'
import MaterialIcon from './MaterialIcon'
import StatusBadge from './StatusBadge'

const TRIGGERS: AgentTrigger[] = [
  'manual_review',
  'low_reserve',
  'supply_delay',
  'leak',
  'recovery_opportunity',
  'verify_recovery',
  'scheduled_check',
]

export function LiveAgentRunsPanel() {
  const navigate = useNavigate()
  const { activeSite, syntheticPreviewMode, signOut } = useAuth()
  const { t } = useLanguage()
  const { profile: calibrationProfile } = useTelemetryCalibration()
  const {
    runs,
    selectedRun,
    selectedActions,
    isLoading,
    detailLoading,
    error,
    errorStatus,
    limit,
    offset,
    setOffset,
    retry,
    selectRun,
    creating,
    createError,
    createSuccess,
    triggerRun,
  } = useLiveAgentRuns()

  const [selectedTrigger, setSelectedTrigger] =
    useState<AgentTrigger>('manual_review')

  useEffect(() => {
    if (calibrationProfile) {
      setSelectedTrigger(calibrationProfile.recommendedTrigger)
    }
  }, [calibrationProfile])

  const isManagerLive = !syntheticPreviewMode && Boolean(activeSite) && activeSite?.role === 'manager'

  useVoiceActionListener(
    {
      RUN_AI_CHECK: (params) => {
        const rawOption = (params?.trigger ?? params?.option ?? params?.mode ?? '').trim()
        const resolvedTrigger: AgentTrigger = TRIGGERS.includes(rawOption as AgentTrigger)
          ? (rawOption as AgentTrigger)
          : selectedTrigger
        if (resolvedTrigger !== selectedTrigger) {
          setSelectedTrigger(resolvedTrigger)
        }
        if (!creating && activeSite) {
          void triggerRun(resolvedTrigger)
        }
      },
      REFRESH_DATA: () => {
        retry()
      },
    },
    isManagerLive,
  )

  if (syntheticPreviewMode) {
    return null
  }

  if (activeSite && activeSite.role !== 'manager') {
    return (
      <ManagerAccessOnlyCard
        sectionName="AI Operations"
        description="Operations Managers run and review AI operational checks, forecasts, and procurement drafts here. Household User accounts have read-only access to water availability, tank levels, circular recovery, incidents, and reports."
      />
    )
  }

  const createdProcurement = selectedActions.some(
    (a) => a.tool === 'create_procurement_request' && a.status === 'succeeded',
  )

  const hasPrevPage = offset > 0
  const hasNextPage = runs.length >= limit
  const showPagination = hasPrevPage || hasNextPage

  const cleanedSummary = selectedRun ? cleanAgentSummary(selectedRun.summary) : ''

  return (
    <section
      aria-label="Live AI Agent Runs"
      className="mb-6 overflow-x-hidden rounded-2xl border border-slate-200 bg-white p-4 sm:p-6 shadow-sm"
    >
      <div className="flex flex-col md:flex-row md:flex-wrap md:items-center md:justify-between gap-3 border-b border-slate-100 pb-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base sm:text-lg font-bold text-slate-900 break-words">
              {t('liveAgentRuns')} — {activeSite?.name ?? 'Site'}
            </h2>
            {activeSite && (
              <StatusBadge
                status={activeSite.mode === 'real' ? 'normal' : 'simulated'}
                label={activeSite.mode === 'real' ? 'Real Site' : 'Simulation Site'}
              />
            )}
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Automated water operations advisor · Powered by Vertex AI · Asia/Karachi (PKT)
          </p>
        </div>

        <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2 w-full md:w-auto">
          <select
            aria-label="Select agent check type"
            value={selectedTrigger}
            onChange={(e) => setSelectedTrigger(e.target.value as AgentTrigger)}
            className="w-full sm:w-auto min-h-[42px] sm:min-h-0 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
          >
            {TRIGGERS.map((tr) => (
              <option key={tr} value={tr}>
                {humanizeLabel(tr)}
              </option>
            ))}
          </select>
          <div className="grid grid-cols-2 sm:flex items-center gap-2">
            <AppButton
              variant="primary"
              disabled={creating || !activeSite}
              onClick={() => void triggerRun(selectedTrigger)}
              className="min-h-[42px] sm:min-h-0 justify-center"
            >
              {creating ? 'Running AI Check…' : 'Run AI Check'}
            </AppButton>
            <AppButton
              variant="secondary"
              onClick={retry}
              className="min-h-[42px] sm:min-h-0 justify-center"
            >
              Refresh
            </AppButton>
          </div>
        </div>
      </div>

      {/* Active Benchtop Telemetry Calibration Context */}
      {calibrationProfile && (
        <div
          aria-label="Active benchtop telemetry calibration summary"
          className={`mt-4 rounded-xl border p-4 ${
            calibrationProfile.leakDetected
              ? 'border-rose-200 bg-rose-50/90 text-rose-950'
              : calibrationProfile.lowReserve
                ? 'border-amber-200 bg-amber-50/90 text-amber-950'
                : 'border-indigo-200 bg-indigo-50/75 text-slate-900'
          }`}
        >
          <div className="flex flex-wrap items-start justify-between gap-2.5">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge
                  status={
                    calibrationProfile.leakDetected
                      ? 'critical'
                      : calibrationProfile.lowReserve
                        ? 'warning'
                        : 'cyan'
                  }
                  label={calibrationProfile.shortLabel}
                />
                <span className="font-mono text-[11px] font-semibold text-slate-600">
                  800 mL Benchtop Telemetry
                </span>
              </div>
              <h3 className="mt-1.5 text-sm font-bold text-slate-900">
                {calibrationProfile.operationalHeadline}
              </h3>
              <p className="mt-1 text-xs sm:text-sm leading-relaxed text-slate-700">
                {calibrationProfile.operationalSummary}
              </p>
            </div>
            {calibrationProfile.lowReserve && (
              <AppButton
                variant="indigo"
                onClick={() => navigate('/supply')}
                className="w-full sm:w-auto min-h-[40px] sm:min-h-0 justify-center shrink-0"
              >
                Review Tanker Options
              </AppButton>
            )}
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2 font-mono text-[11px] text-slate-700 tabular-nums">
            <span className="rounded-md border border-slate-200 bg-white px-2.5 py-1">
              Fresh {calibrationProfile.freshMl} mL ({calibrationProfile.freshPct.toFixed(1)}%)
            </span>
            <span className="rounded-md border border-slate-200 bg-white px-2.5 py-1">
              Grey {calibrationProfile.greyMl} mL ({calibrationProfile.greyPct.toFixed(1)}%)
            </span>
            <span className="rounded-md border border-slate-200 bg-white px-2.5 py-1">
              Recycled {calibrationProfile.recycledMl} mL ({calibrationProfile.recycledPct.toFixed(1)}%)
            </span>
            <span className="rounded-md border border-slate-200 bg-white px-2.5 py-1">
              Pump 1 (Intake){' '}
              {calibrationProfile.leakDetected
                ? 'LOCKED'
                : calibrationProfile.intakePumpOn
                  ? 'ON'
                  : 'OFF'}{' '}
              · Pump 2 (Transfer){' '}
              {calibrationProfile.leakDetected
                ? 'LOCKED'
                : calibrationProfile.transferPumpOn
                  ? 'ON'
                  : 'OFF'}
            </span>
          </div>
        </div>
      )}

      {createSuccess && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
          <span>{createSuccess}</span>
          {createdProcurement && (
            <AppButton variant="secondary" onClick={() => navigate('/supply')}>
              Review Tanker Request
            </AppButton>
          )}
        </div>
      )}
      {createError && (
        <div className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          {createError}
        </div>
      )}

      {isLoading && (
        <div className="mt-5 grid gap-4 lg:grid-cols-12" aria-busy="true">
          <div className="h-56 animate-pulse rounded-2xl bg-slate-100 lg:col-span-8" />
          <div className="h-56 animate-pulse rounded-2xl bg-slate-100 lg:col-span-4" />
        </div>
      )}

      {!isLoading && error && (
        <div
          role="alert"
          className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800"
        >
          <span>{error}</span>
          {errorStatus === 401 ? (
            <AppButton variant="primary" onClick={() => void signOut()}>
              Sign In Again
            </AppButton>
          ) : (
            <AppButton variant="secondary" onClick={retry}>
              Retry
            </AppButton>
          )}
        </div>
      )}

      {!isLoading && !error && runs.length === 0 && (
        <div className="mt-5 rounded-xl border border-dashed border-slate-200 bg-slate-50 p-6 text-center">
          <p className="text-sm font-medium text-slate-700">
            No AI checks recorded for this site yet.
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Choose a check type above and click <strong>Run AI Check</strong> to analyze water
            reserves, recovery readiness, and tanker options.
          </p>
        </div>
      )}

      {!isLoading && !error && runs.length > 0 && (
        <div className="mt-5 grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
          {/* Primary Hero Column (~67% desktop width, top card on mobile): Customer Summary First */}
          <div className="min-w-0 lg:col-span-8 rounded-2xl border border-indigo-200/80 bg-gradient-to-br from-slate-50 via-white to-indigo-50/40 p-4 sm:p-6 shadow-2xs">
            {detailLoading && (
              <div className="space-y-3" aria-busy="true">
                <div className="h-6 w-48 animate-pulse rounded bg-slate-200/70" />
                <div className="h-24 animate-pulse rounded-xl bg-slate-100" />
              </div>
            )}

            {!detailLoading && !selectedRun && (
              <p className="text-sm text-slate-500">
                Select an AI check from the history list to read its operational summary.
              </p>
            )}

            {!detailLoading && selectedRun && (
              <div className="space-y-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-100 text-indigo-700">
                        <MaterialIcon name="auto_awesome" className="text-[18px]" />
                      </span>
                      <h3 className="text-lg font-bold text-slate-900">
                        {humanizeLabel(selectedRun.trigger)}
                      </h3>
                      <StatusBadge
                        status={
                          selectedRun.status === 'completed'
                            ? 'normal'
                            : selectedRun.status === 'failed' || selectedRun.status === 'timed_out'
                              ? 'critical'
                              : 'warning'
                        }
                        label={humanizeLabel(selectedRun.status)}
                      />
                    </div>
                    <p className="mt-1.5 text-xs text-slate-500">
                      {formatPktTime(selectedRun.created_at)} ·{' '}
                      {humanizeModelLabel(selectedRun.provider, selectedRun.model_name)}
                    </p>
                  </div>

                  {createdProcurement && (
                    <AppButton variant="indigo" onClick={() => navigate('/supply')}>
                      Review Tanker Approval Queue
                    </AppButton>
                  )}
                </div>

                {/* Prominent Customer-Readable Summary */}
                <div className="rounded-xl border border-slate-200/90 bg-white p-4 sm:p-5 shadow-2xs">
                  <p className="text-xs font-semibold uppercase tracking-wider text-indigo-700">
                    Operational Summary
                  </p>
                  {cleanedSummary ? (
                    <p className="mt-2.5 text-sm sm:text-base leading-relaxed text-slate-900 whitespace-pre-line break-words">
                      {cleanedSummary}
                    </p>
                  ) : (
                    <p className="mt-2 text-sm text-slate-500">
                      No written summary was returned for this check.
                    </p>
                  )}
                  {selectedRun.error_message && (
                    <div className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-800">
                      {selectedRun.error_message}
                    </div>
                  )}
                </div>

                {/* Compact Run Stats */}
                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="rounded-xl border border-slate-200/70 bg-white/80 px-3.5 py-2.5">
                    <p className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                      Steps Executed
                    </p>
                    <p className="mt-0.5 text-sm font-bold text-slate-900">
                      {selectedRun.tool_calls_count} of 8 max
                    </p>
                  </div>
                  <div className="rounded-xl border border-slate-200/70 bg-white/80 px-3.5 py-2.5">
                    <p className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                      Started
                    </p>
                    <p className="mt-0.5 text-sm font-semibold text-slate-900">
                      {formatPktTime(selectedRun.created_at)}
                    </p>
                  </div>
                  <div className="rounded-xl border border-slate-200/70 bg-white/80 px-3.5 py-2.5">
                    <p className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                      Completed
                    </p>
                    <p className="mt-0.5 text-sm font-semibold text-slate-900">
                      {selectedRun.completed_at
                        ? formatPktTime(selectedRun.completed_at)
                        : 'In Progress'}
                    </p>
                  </div>
                </div>

                {/* Clean Human-Readable Step Timeline (No raw JSON or inspect collapsible) */}
                <div>
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-600">
                    Actions Taken ({selectedActions.length})
                  </h4>
                  {selectedActions.length === 0 ? (
                    <p className="mt-2 text-sm text-slate-500">
                      No automated tool actions were needed during this check.
                    </p>
                  ) : (
                    <ol className="mt-2.5 space-y-2">
                      {selectedActions.map((act) => (
                        <li
                          key={act.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-white px-3.5 py-2.5 text-sm"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-slate-100 text-xs font-bold text-slate-700">
                              {act.sequence_no}
                            </span>
                            <span className="font-medium text-slate-900">
                              {humanizeLabel(act.tool)}
                            </span>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            {act.duration_ms !== null && (
                              <span className="text-xs text-slate-400 tabular-nums">
                                {act.duration_ms} ms
                              </span>
                            )}
                            <StatusBadge
                              status={
                                act.status === 'succeeded'
                                  ? 'normal'
                                  : act.status === 'failed'
                                    ? 'critical'
                                    : 'warning'
                              }
                              label={humanizeLabel(act.status)}
                            />
                          </div>
                        </li>
                      ))}
                    </ol>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Compact History Sidebar (~33% desktop width) */}
          <div className="lg:col-span-4 space-y-2.5">
            <div className="flex items-center justify-between px-1">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Recent Checks ({runs.length})
              </h3>
            </div>
            <div className="space-y-2">
              {runs.map((run) => {
                const isSelected = selectedRun?.id === run.id
                return (
                  <button
                    key={run.id}
                    type="button"
                    onClick={() => void selectRun(run.id)}
                    className={`w-full rounded-xl border px-3.5 py-3 text-left transition cursor-pointer ${
                      isSelected
                        ? 'border-indigo-600 bg-indigo-50/70 shadow-2xs'
                        : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-semibold text-slate-900">
                        {humanizeLabel(run.trigger)}
                      </span>
                      <StatusBadge
                        status={
                          run.status === 'completed'
                            ? 'normal'
                            : run.status === 'failed' || run.status === 'timed_out'
                              ? 'critical'
                              : 'warning'
                        }
                        label={humanizeLabel(run.status)}
                      />
                    </div>
                    <p className="mt-1.5 text-xs text-slate-500">
                      {formatPktTime(run.created_at)} · {run.tool_calls_count}{' '}
                      {run.tool_calls_count === 1 ? 'step' : 'steps'}
                    </p>
                  </button>
                )
              })}
            </div>

            {showPagination && (
              <div className="flex items-center justify-between pt-2">
                <AppButton
                  variant="secondary"
                  disabled={!hasPrevPage}
                  onClick={() => setOffset(Math.max(0, offset - limit))}
                >
                  Previous
                </AppButton>
                <span className="text-xs text-slate-500">
                  Showing {offset + 1}–{offset + runs.length}
                </span>
                <AppButton
                  variant="secondary"
                  disabled={!hasNextPage}
                  onClick={() => setOffset(offset + limit)}
                >
                  Next
                </AppButton>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  )
}
