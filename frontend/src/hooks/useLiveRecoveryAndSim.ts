import { useCallback, useEffect, useState } from 'react'
import { ApiRequestError } from '../services/apiClient'
import {
  createPumpCommand,
  getRecoveryRuns,
  getSiteState,
  triggerSimulationEvent,
} from '../services/aqualoopApi'
import type {
  PumpCommandOut,
  PumpStateOut,
  RecoveryRunOut,
  SimulationEventRequest,
  SimulationEventResponse,
  TankStateOut,
} from '../types/api'
import { humanizeLabel } from '../utils/humanize'
import { useAuth } from './useAuthContext'

export type SimulationEventType = SimulationEventRequest['type']

export type DemoScenarioId =
  | 'refresh_all_tanks'
  | 'low_water_shortage'
  | 'leak_detected'
  | 'recovery_ready'

export interface ScenarioFeedback {
  scenarioId: DemoScenarioId
  label: string
  summary: string
  stepsCompleted: number
  completedAtUtc: string
  warningNote?: string | null
}

function roundTo2(value: number): number {
  return Math.round(value * 100) / 100
}

function buildTargetDeltaEvent(
  tank: TankStateOut,
  targetLiters: number,
): SimulationEventRequest {
  const current = tank.current_liters ?? tank.last_valid_liters ?? 0
  const clampedTarget = Math.max(0, Math.min(tank.capacity_liters, roundTo2(targetLiters)))
  const diff = roundTo2(clampedTarget - current)
  if (diff >= 0.05) {
    return { type: 'refill', tank_id: tank.id, liters: diff }
  }
  if (diff <= -0.05) {
    return { type: 'consume', tank_id: tank.id, liters: Math.abs(diff) }
  }
  // Already near target: send a minimal valid simulated event (> 0 L) to refresh timestamp & sensor health.
  return { type: 'refill', tank_id: tank.id, liters: 0.01 }
}

export interface LiveRecoveryAndSimState {
  recoveryRuns: RecoveryRunOut[]
  tanks: TankStateOut[]
  pumps: PumpStateOut[]
  isLoading: boolean
  error: string | null
  errorStatus: number | null
  limit: number
  offset: number
  setOffset: (offset: number) => void
  retry: () => void
  triggering: boolean
  activeScenario: DemoScenarioId | null
  simError: string | null
  simResult: SimulationEventResponse | null
  scenarioFeedback: ScenarioFeedback | null
  lastPumpCommand: PumpCommandOut | null
  submitSimulationEvent: (payload: SimulationEventRequest) => Promise<boolean>
  runDemoScenario: (scenarioId: DemoScenarioId) => Promise<boolean>
  enqueueSimulatedRecoveryStart: (pumpId: string, durationSeconds?: number) => Promise<boolean>
}

export function useLiveRecoveryAndSim(): LiveRecoveryAndSimState {
  const { activeSite, session, syntheticPreviewMode } = useAuth()
  const [recoveryRuns, setRecoveryRuns] = useState<RecoveryRunOut[]>([])
  const [tanks, setTanks] = useState<TankStateOut[]>([])
  const [pumps, setPumps] = useState<PumpStateOut[]>([])
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [errorStatus, setErrorStatus] = useState<number | null>(null)
  const [offset, setOffset] = useState(0)
  const limit = 20
  const [reloadNonce, setReloadNonce] = useState(0)

  const [triggering, setTriggering] = useState(false)
  const [activeScenario, setActiveScenario] = useState<DemoScenarioId | null>(null)
  const [simError, setSimError] = useState<string | null>(null)
  const [simResult, setSimResult] = useState<SimulationEventResponse | null>(null)
  const [scenarioFeedback, setScenarioFeedback] = useState<ScenarioFeedback | null>(null)
  const [lastPumpCommand, setLastPumpCommand] = useState<PumpCommandOut | null>(null)

  const retry = useCallback(() => {
    setReloadNonce((n) => n + 1)
  }, [])

  useEffect(() => {
    if (syntheticPreviewMode || !activeSite || !session?.access_token) {
      return
    }

    let cancelled = false
    const siteId = activeSite.id
    const token = session.access_token

    async function load() {
      setIsLoading(true)
      setError(null)
      setErrorStatus(null)
      try {
        const [res, stateRes] = await Promise.all([
          getRecoveryRuns(siteId, { limit, offset }, token),
          getSiteState(siteId, token),
        ])
        if (cancelled) return
        setRecoveryRuns(res.recovery_runs)
        setTanks(stateRes.tanks)
        setPumps(stateRes.pumps)
      } catch (err) {
        if (cancelled) return
        if (err instanceof ApiRequestError) {
          setErrorStatus(err.status)
          if (err.status === 401) {
            setError('Your session has expired. Please sign in again.')
          } else if (err.status === 403) {
            setError('You do not have permission to view recovery runs.')
          } else {
            setError(err.message)
          }
        } else {
          setError(
            err instanceof Error ? err.message : 'Failed to load recovery runs.',
          )
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false)
        }
      }
    }

    void load()
    return () => {
      cancelled = true
    }
  }, [activeSite, session?.access_token, syntheticPreviewMode, offset, reloadNonce])

  const submitSimulationEvent = useCallback(
    async (payload: SimulationEventRequest): Promise<boolean> => {
      if (
        !activeSite ||
        !session?.access_token ||
        activeSite.role !== 'manager' ||
        activeSite.mode !== 'simulation'
      ) {
        return false
      }
      setTriggering(true)
      setSimError(null)
      setScenarioFeedback(null)
      try {
        const res = await triggerSimulationEvent(
          activeSite.id,
          payload,
          session.access_token,
        )
        setSimResult(res)
        setReloadNonce((n) => n + 1)
        return true
      } catch (err) {
        if (err instanceof ApiRequestError) {
          setSimError(err.message)
        } else {
          setSimError(
            err instanceof Error ? err.message : 'Failed to trigger simulation event.',
          )
        }
        return false
      } finally {
        setTriggering(false)
      }
    },
    [activeSite, session],
  )

  const runDemoScenario = useCallback(
    async (scenarioId: DemoScenarioId): Promise<boolean> => {
      if (
        !activeSite ||
        !session?.access_token ||
        activeSite.role !== 'manager' ||
        activeSite.mode !== 'simulation'
      ) {
        return false
      }

      const siteId = activeSite.id
      const token = session.access_token

      setTriggering(true)
      setActiveScenario(scenarioId)
      setSimError(null)
      setSimResult(null)
      setScenarioFeedback(null)

      try {
        const freshState = await getSiteState(siteId, token)
        const siteTanks = freshState.tanks
        const sitePumps = freshState.pumps
        const steps: SimulationEventRequest[] = []
        let label = ''
        let summary = ''
        let warningNote: string | null = null

        if (scenarioId === 'refresh_all_tanks') {
          label = 'Refresh All Tanks (Clear Stale)'
          if (siteTanks.length === 0) {
            throw new Error('No tanks are configured for this simulation site.')
          }
          for (const tank of siteTanks) {
            steps.push({ type: 'refill', tank_id: tank.id, liters: 0.01 })
          }
          const tankNames = siteTanks.map((tk) => `${tk.name} (${humanizeLabel(tk.kind)})`).join(', ')
          summary = `Sent fresh simulated telemetry to ${siteTanks.length} tank${siteTanks.length === 1 ? '' : 's'}: ${tankNames}. Outdated reading warnings cleared.`
        } else if (scenarioId === 'low_water_shortage') {
          label = 'Low Water Shortage'
          const freshTanks = siteTanks.filter((tk) => tk.kind === 'fresh')
          if (freshTanks.length === 0) {
            throw new Error('No fresh water tank found on this simulation site.')
          }
          const reserveShare =
            freshState.reserve_liters > 0 ? freshState.reserve_liters / freshTanks.length : 0
          const describedTargets: string[] = []
          for (const tank of freshTanks) {
            const pctTarget = roundTo2(tank.capacity_liters * 0.15)
            const target = Math.max(
              1,
              reserveShare > 0 ? Math.min(pctTarget, roundTo2(reserveShare * 0.6)) : pctTarget,
            )
            steps.push(buildTargetDeltaEvent(tank, target))
            describedTargets.push(`${tank.name} → ~${target} / ${tank.capacity_liters} L`)
          }
          summary = `Lowered fresh water level (${describedTargets.join(', ')}) to trigger shortage forecasting and tanker supplier planning.`
        } else if (scenarioId === 'leak_detected') {
          label = 'Leak Detected'
          const targetPump =
            sitePumps.find((pm) => pm.pump_role === 'recovery') ?? sitePumps[0] ?? null
          steps.push({
            type: 'leak',
            pump_id: targetPump?.id ?? null,
            details: { scenario: 'quick_demo_leak_detected' },
          })
          summary = targetPump
            ? `Triggered simulated critical leak incident and engaged hardware safety interlock lock (OFF) on ${targetPump.name}.`
            : 'Triggered simulated critical leak incident on this simulation site.'
        } else if (scenarioId === 'recovery_ready') {
          label = 'Recovery Ready'
          const recPump = sitePumps.find((pm) => pm.pump_role === 'recovery') ?? null
          const greyTank =
            (recPump?.source_tank_id
              ? siteTanks.find((tk) => tk.id === recPump.source_tank_id)
              : undefined) ?? siteTanks.find((tk) => tk.kind === 'grey')
          const recTank =
            (recPump?.destination_tank_id
              ? siteTanks.find((tk) => tk.id === recPump.destination_tank_id)
              : undefined) ?? siteTanks.find((tk) => tk.kind === 'recovered')

          if (!greyTank || !recTank) {
            throw new Error(
              'Both a Grey source tank and a Recovered destination tank are required for Recovery Ready.',
            )
          }

          const greyTarget = Math.max(1, roundTo2(greyTank.capacity_liters * 0.8))
          const recTarget = Math.max(0, roundTo2(recTank.capacity_liters * 0.2))
          steps.push(buildTargetDeltaEvent(greyTank, greyTarget))
          steps.push(buildTargetDeltaEvent(recTank, recTarget))

          // Also refresh any fresh tanks so site telemetry is completely fresh for AI Operations.
          for (const tk of siteTanks) {
            if (tk.id !== greyTank.id && tk.id !== recTank.id) {
              steps.push({ type: 'refill', tank_id: tk.id, liters: 0.01 })
            }
          }

          summary = `Prepared Circular V2 recovery tanks: ${greyTank.name} → ~${greyTarget} / ${greyTank.capacity_liters} L (80%) and ${recTank.name} → ~${recTarget} / ${recTank.capacity_liters} L (80% headroom), with fresh simulated readings across all tanks.`
          if (recPump?.locked) {
            warningNote = `${recPump.name} currently has an active safety lock (${humanizeLabel(recPump.lock_reason, 'Safety Interlock')}). Run Clear Safety Lock and resolve any open leak incident before starting recovery.`
          } else if (freshState.incidents_open > 0) {
            warningNote = `There ${freshState.incidents_open === 1 ? 'is 1 open incident' : `are ${freshState.incidents_open} open incidents`}. Open Leak Detected or Pump Fault incidents keep recovery paused until resolved.`
          }
        }

        let lastServerUtc = new Date().toISOString()
        for (const step of steps) {
          const res = await triggerSimulationEvent(siteId, step, token)
          lastServerUtc = res.server_utc
        }

        setScenarioFeedback({
          scenarioId,
          label,
          summary,
          stepsCompleted: steps.length,
          completedAtUtc: lastServerUtc,
          warningNote,
        })
        setReloadNonce((n) => n + 1)
        return true
      } catch (err) {
        if (err instanceof ApiRequestError) {
          setSimError(err.message)
        } else {
          setSimError(
            err instanceof Error ? err.message : 'Failed to run simulation scenario.',
          )
        }
        return false
      } finally {
        setTriggering(false)
        setActiveScenario(null)
      }
    },
    [activeSite, session],
  )

  const enqueueSimulatedRecoveryStart = useCallback(
    async (pumpId: string, durationSeconds = 60): Promise<boolean> => {
      if (
        !activeSite ||
        !session?.access_token ||
        activeSite.role !== 'manager' ||
        activeSite.mode !== 'simulation'
      ) {
        return false
      }
      setTriggering(true)
      setSimError(null)
      try {
        const idempotencyKey =
          typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
            ? `ui-rec-${crypto.randomUUID()}`
            : `ui-rec-${Date.now()}`
        const cmd = await createPumpCommand(
          activeSite.id,
          {
            pump_id: pumpId,
            action: 'start',
            duration_seconds: durationSeconds,
            idempotency_key: idempotencyKey,
          },
          session.access_token,
        )
        setLastPumpCommand(cmd)
        setReloadNonce((n) => n + 1)
        return true
      } catch (err) {
        if (err instanceof ApiRequestError) {
          setSimError(err.message)
        } else {
          setSimError(
            err instanceof Error ? err.message : 'Failed to enqueue recovery pump START.',
          )
        }
        return false
      } finally {
        setTriggering(false)
      }
    },
    [activeSite, session],
  )

  return {
    recoveryRuns,
    tanks,
    pumps,
    isLoading,
    error,
    errorStatus,
    limit,
    offset,
    setOffset,
    retry,
    triggering,
    activeScenario,
    simError,
    simResult,
    scenarioFeedback,
    lastPumpCommand,
    submitSimulationEvent,
    runDemoScenario,
    enqueueSimulatedRecoveryStart,
  }
}
