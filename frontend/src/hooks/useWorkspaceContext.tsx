/* eslint-disable react-refresh/only-export-components */
import { createContext, useContext, useState, type ReactNode } from 'react'
import { SYNTHETIC_ENVIRONMENTS } from '../fixtures/syntheticData'
import type {
  IncidentWorkflowState,
  MemberRole,
  SyntheticSiteDataset,
} from '../types/aqualoop'

export type EnvironmentSlot = 'simulation' | 'real_fixture'
export type PlanApprovalState = 'Pending' | 'Approved' | 'Rejected'

interface IncidentManagerOverride {
  workflowState?: IncidentWorkflowState
  observation?: string
  resolutionNote?: string
}

interface WorkspaceContextValue {
  role: MemberRole
  setRole: (role: MemberRole) => void
  environmentSlot: EnvironmentSlot
  setEnvironmentSlot: (slot: EnvironmentSlot) => void
  site: SyntheticSiteDataset
  readingGuideOpen: boolean
  setReadingGuideOpen: (open: boolean) => void
  planApprovalState: PlanApprovalState
  setPlanApprovalState: (state: PlanApprovalState) => void
  incidentOverrides: Record<string, IncidentManagerOverride>
  updateIncidentOverride: (incidentId: string, patch: IncidentManagerOverride) => void
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null)

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const [role, setRole] = useState<MemberRole>('manager')
  const [environmentSlot, setEnvironmentSlotState] = useState<EnvironmentSlot>('simulation')
  const [readingGuideOpen, setReadingGuideOpen] = useState(false)
  const [planApprovalStatesByEnv, setPlanApprovalStatesByEnv] = useState<
    Record<EnvironmentSlot, PlanApprovalState>
  >({
    simulation: 'Pending',
    real_fixture: 'Pending',
  })
  const [incidentOverridesByEnv, setIncidentOverridesByEnv] = useState<
    Record<EnvironmentSlot, Record<string, IncidentManagerOverride>>
  >({
    simulation: {},
    real_fixture: {},
  })

  // Strict isolation: switching environment swaps the entire isolated state tree
  const setEnvironmentSlot = (slot: EnvironmentSlot) => {
    setEnvironmentSlotState(slot)
  }

  const site = SYNTHETIC_ENVIRONMENTS[environmentSlot]
  const planApprovalState = planApprovalStatesByEnv[environmentSlot]

  const setPlanApprovalState = (next: PlanApprovalState) => {
    if (role === 'resident') return // Residents are strictly read-only
    setPlanApprovalStatesByEnv((prev) => ({
      ...prev,
      [environmentSlot]: next,
    }))
  }

  const incidentOverrides = incidentOverridesByEnv[environmentSlot]

  const updateIncidentOverride = (incidentId: string, patch: IncidentManagerOverride) => {
    if (role === 'resident') return // Residents are strictly read-only
    setIncidentOverridesByEnv((prev) => ({
      ...prev,
      [environmentSlot]: {
        ...prev[environmentSlot],
        [incidentId]: {
          ...prev[environmentSlot][incidentId],
          ...patch,
        },
      },
    }))
  }

  return (
    <WorkspaceContext.Provider
      value={{
        role,
        setRole,
        environmentSlot,
        setEnvironmentSlot,
        site,
        readingGuideOpen,
        setReadingGuideOpen,
        planApprovalState,
        setPlanApprovalState,
        incidentOverrides,
        updateIncidentOverride,
      }}
    >
      {children}
    </WorkspaceContext.Provider>
  )
}

export function useWorkspace() {
  const ctx = useContext(WorkspaceContext)
  if (!ctx) {
    throw new Error('useWorkspace must be used within WorkspaceProvider')
  }
  return ctx
}
