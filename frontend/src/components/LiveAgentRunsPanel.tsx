import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../hooks/useAuthContext'
import { useLanguage } from '../hooks/useLanguageContext'
import { type AgentTrigger, useLiveAgentRuns } from '../hooks/useLiveAgentRuns'
import { formatPktTime } from '../utils/time'
import AppButton from './AppButton'
import { humanizeRecord } from '../utils/humanize'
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

  if (syntheticPreviewMode) {
    return null
  }

  if (activeSite && activeSite.role !== 'manager') {
    return (
      <section
        aria-label="Live AI Agent Runs"
        className="mb-6 rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900"
      >
        403 — AI Agent Operations are restricted to Manager accounts.
      </section>
    )
  }

  const createdProcurement = selectedActions.some(
    (a) => a.tool === 'create_procurement_request' && a.status === 'succeeded',
  )

  return (
    <section
      aria-label="Live AI Agent Runs"
      className="mb-6 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-semibold text-slate-900">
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
            Manager-only · Live Google ADK + Vertex AI (`gemini-3.1-flash-lite`) · Max 8 tool calls · Asia/Karachi PKT
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Select agent trigger"
            value={selectedTrigger}
            onChange={(e) => setSelectedTrigger(e.target.value as AgentTrigger)}
            className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-800"
          >
            {TRIGGERS.map((tr) => (
              <option key={tr} value={tr}>
                {tr.replace(/_/g, ' ')}
              </option>
            ))}
          </select>
          <AppButton
            variant="primary"
            disabled={creating || !activeSite}
            onClick={() => void triggerRun(selectedTrigger)}
          >
            {creating ? 'Running Vertex AI Agent...' : 'Run Agent'}
          </AppButton>
          <AppButton variant="secondary" onClick={retry}>
            Refresh
          </AppButton>
        </div>
      </div>

      {createSuccess && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900">
          <span>{createSuccess}</span>
          {createdProcurement && (
            <AppButton variant="secondary" onClick={() => navigate('/supply')}>
              Review Procurement Draft
            </AppButton>
          )}
        </div>
      )}
      {createError && (
        <div className="mt-3 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
          {createError}
        </div>
      )}

      {isLoading && (
        <div className="mt-4 space-y-2" aria-busy="true">
          <div className="h-14 animate-pulse rounded-xl bg-slate-100" />
          <div className="h-14 animate-pulse rounded-xl bg-slate-100" />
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
              Sign in again
            </AppButton>
          ) : (
            <AppButton variant="secondary" onClick={retry}>
              Retry
            </AppButton>
          )}
        </div>
      )}

      {!isLoading && !error && runs.length === 0 && (
        <p className="mt-4 text-sm text-slate-500">
          No agent runs recorded for this site yet. Click <strong>Run Agent</strong> above to invoke live Vertex AI.
        </p>
      )}

      {!isLoading && !error && runs.length > 0 && (
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <div className="space-y-2">
            {runs.map((run) => (
              <button
                key={run.id}
                type="button"
                onClick={() => void selectRun(run.id)}
                className={`w-full rounded-xl border p-3 text-left transition ${
                  selectedRun?.id === run.id
                    ? 'border-slate-900 bg-slate-50'
                    : 'border-slate-200 hover:bg-slate-50'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-slate-900">
                    {run.trigger.replace(/_/g, ' ')}
                  </span>
                  <StatusBadge
                    status={
                      run.status === 'completed'
                        ? 'normal'
                        : run.status === 'failed' || run.status === 'timed_out'
                          ? 'critical'
                          : 'warning'
                    }
                    label={run.status}
                  />
                </div>
                <p className="mt-1 text-xs text-slate-500">
                  {formatPktTime(run.created_at)}
                  {run.provider ? ` · ${run.provider}` : ''}
                  {run.model_name ? ` · ${run.model_name}` : ''}
                  {` · ${run.tool_calls_count} tools`}
                </p>
              </button>
            ))}

            <div className="flex items-center justify-between pt-2">
              <AppButton
                variant="secondary"
                disabled={offset === 0}
                onClick={() => setOffset(Math.max(0, offset - limit))}
              >
                Previous
              </AppButton>
              <span className="text-xs text-slate-500">
                Showing {offset + 1}–{offset + runs.length}
              </span>
              <AppButton
                variant="secondary"
                disabled={runs.length < limit}
                onClick={() => setOffset(offset + limit)}
              >
                Next
              </AppButton>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
            {detailLoading && (
              <p className="text-xs text-slate-500">Loading run details...</p>
            )}
            {!detailLoading && !selectedRun && (
              <p className="text-xs text-slate-500">
                Select an agent run to inspect its Vertex AI summary and tool calls.
              </p>
            )}
            {!detailLoading && selectedRun && (
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-slate-900">
                    Run Details ({selectedRun.trigger.replace(/_/g, ' ')})
                  </h3>
                  {createdProcurement && (
                    <AppButton variant="secondary" onClick={() => navigate('/supply')}>
                      Open Approval Queue
                    </AppButton>
                  )}
                </div>
                <dl className="mt-2 space-y-1 text-xs text-slate-600">
                  <div>
                    <dt className="inline font-medium text-slate-800">Status: </dt>
                    <dd className="inline">{selectedRun.status}</dd>
                  </div>
                  <div>
                    <dt className="inline font-medium text-slate-800">Provider / Model: </dt>
                    <dd className="inline font-mono">
                      {selectedRun.provider ?? 'unknown'} · {selectedRun.model_name ?? 'unknown'}
                    </dd>
                  </div>
                  <div>
                    <dt className="inline font-medium text-slate-800">Tool Calls: </dt>
                    <dd className="inline">{selectedRun.tool_calls_count} / 8</dd>
                  </div>
                  <div>
                    <dt className="inline font-medium text-slate-800">Created: </dt>
                    <dd className="inline">{formatPktTime(selectedRun.created_at)}</dd>
                  </div>
                  {selectedRun.completed_at && (
                    <div>
                      <dt className="inline font-medium text-slate-800">Completed: </dt>
                      <dd className="inline">{formatPktTime(selectedRun.completed_at)}</dd>
                    </div>
                  )}
                  {selectedRun.summary && (
                    <div className="pt-1">
                      <dt className="font-medium text-slate-800">Agent Summary:</dt>
                      <dd className="mt-0.5 rounded-lg border border-slate-200 bg-white p-2.5 text-slate-800">
                        {selectedRun.summary}
                      </dd>
                    </div>
                  )}
                  {selectedRun.error_message && (
                    <div className="pt-1 text-rose-700">
                      <dt className="font-medium">Error:</dt>
                      <dd>{selectedRun.error_message}</dd>
                    </div>
                  )}
                </dl>

                <h4 className="mt-4 text-xs font-semibold text-slate-800">
                  Executed Tool Timeline ({selectedActions.length})
                </h4>
                {selectedActions.length === 0 ? (
                  <p className="mt-1 text-xs text-slate-500">No tool actions recorded.</p>
                ) : (
                  <div className="mt-2 space-y-2">
                    {selectedActions.map((act) => (
                      <div
                        key={act.id}
                        className="rounded-lg border border-slate-200 bg-white p-2.5 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono font-semibold text-slate-900">
                            #{act.sequence_no} {act.tool}
                          </span>
                          <StatusBadge
                            status={
                              act.status === 'succeeded'
                                ? 'normal'
                                : act.status === 'failed'
                                  ? 'critical'
                                  : 'warning'
                            }
                            label={act.status}
                          />
                        </div>
                        {act.duration_ms !== null && (
                          <p className="mt-0.5 text-[11px] text-slate-500">
                            Duration: {act.duration_ms} ms
                          </p>
                        )}
                        {(() => {
                          const inputs = humanizeRecord(act.args, 4)
                          const outputs = humanizeRecord(act.result, 6)
                          if (inputs.length === 0 && outputs.length === 0) return null
                          return (
                            <dl className="mt-1.5 space-y-0.5 rounded-lg bg-slate-50 p-2 text-[11px] text-slate-700">
                              {inputs.map((f) => (
                                <div key={`in-${f.label}`}>
                                  <dt className="inline text-slate-500">{f.label}: </dt>
                                  <dd className="inline">{f.value}</dd>
                                </div>
                              ))}
                              {outputs.map((f) => (
                                <div key={`out-${f.label}`}>
                                  <dt className="inline font-medium text-slate-800">{f.label}: </dt>
                                  <dd className="inline">{f.value}</dd>
                                </div>
                              ))}
                            </dl>
                          )
                        })()}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  )
}
