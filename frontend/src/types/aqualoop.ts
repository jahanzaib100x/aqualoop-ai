// Contract-aligned domain & UI types for AquaLoop AI (docs/API_CONTRACT.md)

export type SiteMode = 'real' | 'simulation'
export type MemberRole = 'manager' | 'resident'
export type TankKind = 'fresh' | 'grey' | 'recovered'
export type TankSensorHealth = 'ok' | 'invalid' | 'disconnected' | 'unknown'
export type ReadingSource = 'sensor' | 'manual' | 'simulated'
export type SupplyStatus = 'scheduled' | 'confirmed' | 'delayed' | 'arrived' | 'cancelled'
export type ForecastConfidence = 'high' | 'medium' | 'low' | 'none'
export type ProcurementStatus = 'draft' | 'approved' | 'rejected' | 'superseded'
export type IncidentSeverity = 'info' | 'warning' | 'critical' | 'high' | 'medium' | 'low'
export type IncidentWorkflowState = 'Pending' | 'Investigating' | 'Resolved' | 'Unresolved'

export interface MonitoredAsset {
  id: string
  name: string
  kind: TankKind | 'flow_line'
  capacityLiters: number | null // null for flow line
  currentLiters: number | null // null when unavailable or invalid — NEVER 0 as substitute
  sourceLabel: string
  readingSource: ReadingSource | null
  observedAtLocal: string
  freshnessNote: string
  stale: boolean
  sensorHealth: TankSensorHealth
  qualityBadge: string
  qualityTone: 'cyan' | 'warning' | 'rose' | 'muted'
  excludedReason?: string
  fillPercent: number | null
}

export interface FictionalSupplierOption {
  id: string
  name: string
  isFictional: true
  estimatedCostPkr: number
  orderLiters: number
  leadTimeLabel: string
  selected: boolean
  statusBadge: string
}

export interface SupplyHistoryRecord {
  id: string
  sourceName: string
  summaryLine: string
  badgeLabel: string
  badgeTone: 'muted' | 'warning' | 'cyan'
}

export interface AgentTimelineStep {
  stepNumber: number
  title: string
  badgeLabel: string
  badgeTone: 'cyan' | 'warning' | 'rose'
  metaLine: string
  description: string
}

export interface AgentRecommendationItem {
  id: string
  title: string
  badgeLabel: string
  badgeTone: 'warning' | 'cyan' | 'rose'
  metaLine: string
  description: string
}

export interface AgentRunRecord {
  id: string
  windowLabel: string
  badgeLabel: string
  badgeTone: 'cyan' | 'rose' | 'warning'
  summary: string
}

export interface IncidentTimelineEntry {
  step: number
  title: string
  detail: string
  statusLabel: string
  statusTone: 'cyan' | 'warning' | 'muted' | 'rose'
}

export interface ActiveIncidentRecord {
  id: string
  title: string
  severity: 'Critical' | 'High' | 'Medium' | 'Low'
  severityTone: 'rose' | 'warning' | 'cyan'
  workflowState: IncidentWorkflowState
  workflowTone: 'warning' | 'cyan' | 'muted' | 'rose'
  metaLine: string
  summary: string
  detailDescription: string
  affectedAssetAndSource: string
  measuredFacts: string
  verificationSeparation: string
  statusAndRelated: string
  recommendedNextAction: string
  initialObservation: string
  timeline: IncidentTimelineEntry[]
}

export interface PastIncidentRecord {
  id: string
  type: string
  asset: string
  severity: 'Critical' | 'High' | 'Medium' | 'Low'
  severityTone: 'rose' | 'warning' | 'cyan'
  detectedDate: string
  resolvedDate: string
  finalStatus: 'Resolved' | 'Unresolved'
}

export interface RecoveryLogRecord {
  dateTime: string
  collectedLabel: string
  recoveredLabel: string
  usedLabel: string
  remainingLabel: string
  sourceLabel: string
  statusLabel: string
  statusTone: 'warning' | 'cyan' | 'rose'
  isUnavailable?: boolean
}

export interface DailyConsumptionPoint {
  dayLabel: string
  litersLabel: string
  heightPercent: number
  isPeak?: boolean
  isInProgress?: boolean
}

export interface MobileForecastDayPoint {
  dayLabel: string
  percentLabel: string
  heightPercent: number
  variant: 'measured' | 'estimated' | 'warning'
}

export type ResidentUpdateCategory = 'alerts' | 'supply' | 'incidents' | 'announcements'

export interface ResidentNotificationItem {
  id: string
  category: ResidentUpdateCategory
  icon: string
  iconTone: 'warning' | 'cyan' | 'rose'
  title: string
  badgeLabel: string
  badgeTone: 'warning' | 'cyan' | 'rose'
  detailStatusLabel: string
  unread: boolean
  important?: boolean
  isNonPotableSafetyCard?: boolean
  shortSummary: string
  fullBody: string
  relatedAsset: string
  timeShortLocal: string
  timestampLocal: string
  guidance: string
}

export interface PublicBuildingStatusItem {
  id: string
  title: string
  statusLabel: string
  statusTone: 'warning' | 'cyan' | 'rose'
  summary: string
  updatedLabel: string
}

export interface SyntheticSiteDataset {
  synthetic_fixture: true
  data_notice: 'SYNTHETIC MOCK DATA — NOT LIVE TELEMETRY'
  siteId: string
  siteName: string
  siteType: string
  location: string
  timezone: 'Asia/Karachi'
  mode: SiteMode
  demoScaleLabel: string
  headerNoticeBadge: string
  subHeaderModeLabel: string
  usableReservePercent: number | null
  measuredAvailableLiters: number | null
  usableCapacityLiters: number
  totalInstalledCapacityLiters: number
  estimatedDaysRemaining: string
  dailyDemandLiters: number
  preferredThresholdPercent: number
  preferredThresholdLiters: number
  fridayProjectedPercent: number
  fridayProjectedLiters: number
  pumpSafetyStatus: 'Locked' | 'Unlocked (Supervised)'
  pumpSafetyNote: string
  forecastConfidence: string
  forecastMethod: string
  nextMunicipalWindow: string
  nextMunicipalQuantityLabel: string
  nextMunicipalUpdatedLocal: string
  assets: MonitoredAsset[]
  suppliers: FictionalSupplierOption[]
  supplyHistory: SupplyHistoryRecord[]
  contingencyPlan: {
    id: string
    title: string
    supplierName: string
    estimatedLiters: number
    estimatedCostPkr: number
    reasonSummary: string
    rationale: string
  }
  agentTimeline: AgentTimelineStep[]
  agentRecommendations: AgentRecommendationItem[]
  agentRuns: AgentRunRecord[]
  activeIncidents: ActiveIncidentRecord[]
  pastIncidents: PastIncidentRecord[]
  recoveryLogs: RecoveryLogRecord[]
  dailyConsumption: DailyConsumptionPoint[]
  mobileFiveDayOutlook: MobileForecastDayPoint[]
  residentNotifications: ResidentNotificationItem[]
  publicBuildingStatus: PublicBuildingStatusItem[]
  recoveredNonPotableLitersLabel: string
  recoveredNonPotableStatusNote: string
}
