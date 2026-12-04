import { fetchApiJson } from './apiClient'
import type {
  AgentRunCreateRequest,
  AgentRunDetailResponse,
  AgentRunExecutionResponse,
  AgentRunsListResponse,
  ForecastResponse,
  IncidentManagerOut,
  IncidentResolveRequest,
  IncidentsListResponse,
  ManualReadingCreateRequest,
  ProcurementDecisionRequest,
  ProcurementOut,
  ProcurementsListResponse,
  PumpCommandCreateRequest,
  PumpCommandOut,
  ReadingOut,
  RecoveryRunsListResponse,
  SimulationEventRequest,
  SimulationEventResponse,
  SiteReportResponse,
  SiteSettingsOut,
  SiteSettingsPatchRequest,
  SiteStateResponse,
  SitesListResponse,
  SuppliersListResponse,
  SupplyEventCreateRequest,
  SupplyEventOut,
  SupplyEventPatchRequest,
  SupplyEventsListResponse,
  TanksListResponse,
} from '../types/api'

function buildQuery(params: Record<string, string | number | undefined>): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) {
      search.set(key, String(value))
    }
  }
  const qs = search.toString()
  return qs ? `?${qs}` : ''
}

// 1. Sites & site details
export function getSites(accessToken?: string | null): Promise<SitesListResponse> {
  return fetchApiJson<SitesListResponse>('/sites', { method: 'GET', accessToken })
}

export function getSiteSettings(
  siteId: string,
  accessToken?: string | null,
): Promise<SiteSettingsOut> {
  return fetchApiJson<SiteSettingsOut>(`/sites/${siteId}/settings`, {
    method: 'GET',
    accessToken,
  })
}

export function updateSiteSettings(
  siteId: string,
  payload: SiteSettingsPatchRequest,
  accessToken?: string | null,
): Promise<SiteSettingsOut> {
  return fetchApiJson<SiteSettingsOut>(`/sites/${siteId}/settings`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
    accessToken,
  })
}

// 2. Dashboard, tanks, readings & reports
export function getSiteState(
  siteId: string,
  accessToken?: string | null,
): Promise<SiteStateResponse> {
  return fetchApiJson<SiteStateResponse>(`/sites/${siteId}/state`, {
    method: 'GET',
    accessToken,
  })
}

export function getSiteTanks(
  siteId: string,
  accessToken?: string | null,
): Promise<TanksListResponse> {
  return fetchApiJson<TanksListResponse>(`/sites/${siteId}/tanks`, {
    method: 'GET',
    accessToken,
  })
}

export function createManualReading(
  siteId: string,
  payload: ManualReadingCreateRequest,
  accessToken?: string | null,
): Promise<ReadingOut> {
  return fetchApiJson<ReadingOut>(`/sites/${siteId}/readings`, {
    method: 'POST',
    body: JSON.stringify(payload),
    accessToken,
  })
}

export function getSiteReports(
  siteId: string,
  params?: { from?: string; to?: string },
  accessToken?: string | null,
): Promise<SiteReportResponse> {
  const qs = buildQuery({ from: params?.from, to: params?.to })
  return fetchApiJson<SiteReportResponse>(`/sites/${siteId}/reports${qs}`, {
    method: 'GET',
    accessToken,
  })
}

// 3. Forecast & shortage information
export function getSiteForecast(
  siteId: string,
  horizonHours?: number,
  accessToken?: string | null,
): Promise<ForecastResponse> {
  const qs = buildQuery({ horizon_hours: horizonHours })
  return fetchApiJson<ForecastResponse>(`/sites/${siteId}/forecast${qs}`, {
    method: 'GET',
    accessToken,
  })
}

// 4. Supply schedules & tanker recommendations
export function getSupplyEvents(
  siteId: string,
  params?: { status?: string; limit?: number; offset?: number },
  accessToken?: string | null,
): Promise<SupplyEventsListResponse> {
  const qs = buildQuery({
    status: params?.status,
    limit: params?.limit,
    offset: params?.offset,
  })
  return fetchApiJson<SupplyEventsListResponse>(`/sites/${siteId}/supply-events${qs}`, {
    method: 'GET',
    accessToken,
  })
}

export function createSupplyEvent(
  siteId: string,
  payload: SupplyEventCreateRequest,
  accessToken?: string | null,
): Promise<SupplyEventOut> {
  return fetchApiJson<SupplyEventOut>(`/sites/${siteId}/supply-events`, {
    method: 'POST',
    body: JSON.stringify(payload),
    accessToken,
  })
}

export function updateSupplyEvent(
  siteId: string,
  eventId: string,
  payload: SupplyEventPatchRequest,
  accessToken?: string | null,
): Promise<SupplyEventOut> {
  return fetchApiJson<SupplyEventOut>(`/sites/${siteId}/supply-events/${eventId}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
    accessToken,
  })
}

export function getSuppliers(
  siteId: string,
  requiredLiters?: number,
  accessToken?: string | null,
): Promise<SuppliersListResponse> {
  const qs = buildQuery({ required_liters: requiredLiters })
  return fetchApiJson<SuppliersListResponse>(`/sites/${siteId}/suppliers${qs}`, {
    method: 'GET',
    accessToken,
  })
}

// 5. Incidents
export function getIncidents(
  siteId: string,
  params?: { status?: string; limit?: number; offset?: number },
  accessToken?: string | null,
): Promise<IncidentsListResponse> {
  const qs = buildQuery({
    status: params?.status,
    limit: params?.limit,
    offset: params?.offset,
  })
  return fetchApiJson<IncidentsListResponse>(`/sites/${siteId}/incidents${qs}`, {
    method: 'GET',
    accessToken,
  })
}

export function resolveIncident(
  siteId: string,
  incidentId: string,
  payload: IncidentResolveRequest,
  accessToken?: string | null,
): Promise<IncidentManagerOut> {
  return fetchApiJson<IncidentManagerOut>(
    `/sites/${siteId}/incidents/${incidentId}/resolve`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
      accessToken,
    },
  )
}

// 6. Procurement & approvals (Manager-only)
export function getProcurements(
  siteId: string,
  params?: { status?: string; limit?: number; offset?: number },
  accessToken?: string | null,
): Promise<ProcurementsListResponse> {
  const qs = buildQuery({
    status: params?.status,
    limit: params?.limit,
    offset: params?.offset,
  })
  return fetchApiJson<ProcurementsListResponse>(`/sites/${siteId}/procurements${qs}`, {
    method: 'GET',
    accessToken,
  })
}

export function decideProcurement(
  siteId: string,
  procurementId: string,
  payload: ProcurementDecisionRequest,
  accessToken?: string | null,
): Promise<ProcurementOut> {
  return fetchApiJson<ProcurementOut>(
    `/sites/${siteId}/procurements/${procurementId}/decision`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
      accessToken,
    },
  )
}

// 7. AI agent runs & run history (Manager-only)
export function getAgentRuns(
  siteId: string,
  params?: { limit?: number; offset?: number },
  accessToken?: string | null,
): Promise<AgentRunsListResponse> {
  const qs = buildQuery({ limit: params?.limit, offset: params?.offset })
  return fetchApiJson<AgentRunsListResponse>(`/sites/${siteId}/agent-runs${qs}`, {
    method: 'GET',
    accessToken,
  })
}

export function createAgentRun(
  siteId: string,
  payload: AgentRunCreateRequest,
  accessToken?: string | null,
): Promise<AgentRunExecutionResponse> {
  return fetchApiJson<AgentRunExecutionResponse>(`/sites/${siteId}/agent-runs`, {
    method: 'POST',
    body: JSON.stringify(payload),
    accessToken,
  })
}

export function getAgentRunDetail(
  siteId: string,
  runId: string,
  accessToken?: string | null,
): Promise<AgentRunDetailResponse> {
  return fetchApiJson<AgentRunDetailResponse>(`/sites/${siteId}/agent-runs/${runId}`, {
    method: 'GET',
    accessToken,
  })
}

// 8. Simulation & recovery endpoints
export function triggerSimulationEvent(
  siteId: string,
  payload: SimulationEventRequest,
  accessToken?: string | null,
): Promise<SimulationEventResponse> {
  return fetchApiJson<SimulationEventResponse>(`/sites/${siteId}/simulation/events`, {
    method: 'POST',
    body: JSON.stringify(payload),
    accessToken,
  })
}

export function getRecoveryRuns(
  siteId: string,
  params?: { limit?: number; offset?: number },
  accessToken?: string | null,
): Promise<RecoveryRunsListResponse> {
  const qs = buildQuery({ limit: params?.limit, offset: params?.offset })
  return fetchApiJson<RecoveryRunsListResponse>(`/sites/${siteId}/recovery-runs${qs}`, {
    method: 'GET',
    accessToken,
  })
}

export function createPumpCommand(
  siteId: string,
  payload: PumpCommandCreateRequest,
  accessToken?: string | null,
): Promise<PumpCommandOut> {
  return fetchApiJson<PumpCommandOut>(`/sites/${siteId}/pump-commands`, {
    method: 'POST',
    body: JSON.stringify(payload),
    accessToken,
  })
}
