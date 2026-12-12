import type { IncidentManagerOut, IncidentResidentOut, PumpStateOut, TankStateOut } from '../types/api'

export interface HumanField {
  label: string
  value: string
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const INLINE_UUID_REGEX =
  /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi

const LABEL_MAP: Record<string, string> = {
  // Forecast plan statuses
  ready: 'Ready',
  degraded_stale_readings: 'Sensor Readings Outdated',
  degraded_sensor_fault: 'Sensor Fault Detected',
  unknown_missing_fresh_reading: 'Fresh Water Reading Missing',
  unknown_missing_demand: 'Usage Estimate Unavailable',

  // Forecast confidence & methods
  measured_consumption: 'Measured Usage',
  manager_fallback: 'Estimated Baseline',
  unavailable: 'Unavailable',
  high: 'High',
  medium: 'Medium',
  low: 'Low',
  none: 'None',

  // Incident types
  leak: 'Leak Detected',
  low_reserve: 'Low Water Reserve',
  supply_delay: 'Supply Delay',
  sensor_stale: 'Outdated Sensor Reading',
  sensor_fault: 'Sensor Fault',
  pump_fault: 'Pump Fault',
  recovery_unverified: 'Recovery Unverified',
  unauthorized_command: 'Unauthorized Command',
  agent_failure: 'AI Check Failed',

  // Incident severities & statuses
  info: 'Info',
  warning: 'Warning',
  critical: 'Critical',
  open: 'Open',
  resolved: 'Resolved',

  // Agent triggers
  manual_review: 'Manual Review',
  recovery_opportunity: 'Recovery Opportunity',
  verify_recovery: 'Verify Water Recovery',
  scheduled_check: 'Scheduled Check',

  // Agent / command / recovery / procurement statuses
  queued: 'Queued',
  running: 'Running',
  completed: 'Completed',
  failed: 'Failed',
  timed_out: 'Timed Out',
  debounced: 'Skipped (Recent Check)',
  succeeded: 'Succeeded',
  denied: 'Blocked by Policy',
  pending_verification: 'Pending Verification',
  verified: 'Verified',
  partial: 'Partially Verified',
  unverified: 'Unverified',
  draft: 'Pending Approval',
  approved: 'Approved',
  rejected: 'Rejected',
  superseded: 'Replaced',
  feasible: 'Arrives On Time',
  too_late: 'Arrives Too Late',
  unknown: 'Unknown',
  scheduled: 'Scheduled',
  confirmed: 'Confirmed',
  delayed: 'Delayed',
  arrived: 'Arrived',
  cancelled: 'Cancelled',
  pending: 'Pending',
  dispatched: 'Dispatched',
  accepted: 'Accepted',
  expired: 'Expired',
  active: 'Active',
  revoked: 'Revoked',

  // Simulation event types
  consume: 'Water Usage',
  refill: 'Tank Refill',
  clear_fault: 'Clear Safety Lock',
  sensor_disconnect: 'Sensor Disconnected',
  pump_complete: 'Complete Pump Cycle',
  pump_fail: 'Pump Fault',

  // Tank kinds, sources, sensor health
  fresh: 'Fresh Water',
  grey: 'Greywater',
  recovered: 'Recovered Non-Potable',
  sensor: 'Live Sensor',
  manual: 'Manual Entry',
  simulated: 'Simulated',
  ok: 'Healthy',
  invalid: 'Invalid Reading',
  disconnected: 'Disconnected',

  // Pumps, roles, modes, scale labels, devices, providers
  bench_test: 'Bench Test Pump',
  transfer: 'Transfer Pump',
  recovery: 'Recovery Pump',
  on: 'Running',
  off: 'Off',
  manager: 'Operations Manager',
  resident: 'Household User',
  real: 'Real Hardware',
  simulation: 'Simulation',
  esp32: 'ESP32 Controller',
  virtual: 'Virtual Device',
  hostel_digital_twin: 'Commercial Site Digital Twin',
  'hostel digital twin': 'Commercial Site Digital Twin',
  bench_prototype_1to1000: 'Bench Prototype (1:1000)',
  vertex_ai: 'Vertex AI',
  gemini_developer_api: 'Gemini API',

  // Lock reasons & fault flags
  leak_detected: 'Leak Detected',
  dry_run: 'Dry-Run Protection',
  source_low: 'Source Tank Low',
  destination_full: 'Destination Tank Full',
  max_runtime_exceeded: 'Max Runtime Limit Reached',
  simulated_leak: 'Simulated Leak',
  simulated_pump_fail: 'Simulated Pump Fault',
  hardware_fault: 'Hardware Safety Fault',
  quick_demo_leak_detected: 'Demo Leak Simulation',
  command_failed: 'Pump Command Failed',
  command_rejected: 'Pump Command Rejected',

  // AI tool names (customer-friendly step descriptions)
  get_water_state: 'Checked Tank & Pump Status',
  get_supply_schedule: 'Reviewed Supply Schedule',
  forecast_demand: 'Forecasted Water Demand',
  calculate_water_plan: 'Calculated Water Reserve Plan',
  compare_tanker_suppliers: 'Compared Tanker Suppliers',
  create_procurement_request: 'Drafted Tanker Order Request',
  schedule_recovery: 'Checked Greywater Recovery Eligibility',
  execute_pump_action: 'Issued Pump Safety Action',
  create_incident: 'Logged Operational Incident',
  verify_operation: 'Verified Water Recovery Volume',
}

const UPPERCASE_WORDS = new Set(['AI', 'PKR', 'PKT', 'UTC', 'ESP32', 'V1', 'V2', 'L'])

export function isUuid(value: string): boolean {
  return UUID_REGEX.test(value.trim())
}

function toTitleCaseWords(text: string): string {
  return text
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean)
    .map((word) => {
      const upper = word.toUpperCase()
      if (UPPERCASE_WORDS.has(upper)) return upper
      return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()
    })
    .join(' ')
}

/**
 * Convert any snake_case, lowercase enum, or technical status into a clean
 * Title Case customer-friendly label with zero underscores.
 */
export function humanizeLabel(raw: string | null | undefined, fallback = '—'): string {
  if (!raw) return fallback
  const trimmed = raw.trim()
  if (!trimmed) return fallback
  if (isUuid(trimmed)) return fallback

  const normalized = trimmed.toLowerCase()
  if (normalized in LABEL_MAP) {
    return LABEL_MAP[normalized]
  }

  // Handle common scale labels like "bench_1_to_1000" or "hostel_pilot"
  return toTitleCaseWords(trimmed)
}

/**
 * Format provider + model names cleanly for customer-facing cards.
 */
export function humanizeModelLabel(
  provider: string | null | undefined,
  modelName: string | null | undefined,
): string {
  const providerLabel = provider ? humanizeLabel(provider) : 'Vertex AI'
  if (!modelName) return providerLabel
  const cleanModel = modelName
    .replace(/^models\//i, '')
    .replace(/-/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase())
  return `${providerLabel} · ${cleanModel}`
}

/**
 * Strip trailing technical bracketed metadata like
 * `[procurement_drafts=1, recovery_runs=2, tokens=26550]`
 * and replace raw technical snake_case tokens/UUIDs in AI summaries.
 */
export function cleanAgentSummary(summary: string | null | undefined): string {
  if (!summary) return ''
  let cleaned = summary
    // Strip trailing bracketed metrics e.g. [procurement_drafts=1, recovery_runs=2, tokens=26550]
    .replace(/\s*\[(?:[a-z0-9_]+\s*=\s*[^,\]]+(?:,\s*)?)+\]\s*$/gi, '')
    // Strip any inline [tokens=...] bracket groups
    .replace(/\s*\[(?:[^[\]]*tokens\s*=\s*\d+[^[\]]*)\]/gi, '')
    // Remove parenthetical raw UUID references like "(id: 62df3cd5-...)" or "(62df3cd5-...)"
    .replace(/\s*\((?:[a-z_\s]*:?\s*)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\)/gi, '')
    // Remove standalone UUIDs
    .replace(INLINE_UUID_REGEX, '')
    // Replace known snake_case tokens inside prose
    .replace(
      /\b(degraded_stale_readings|degraded_sensor_fault|unknown_missing_fresh_reading|unknown_missing_demand|manual_review|low_reserve|supply_delay|recovery_opportunity|verify_recovery|scheduled_check|pending_verification|pump_fault|sensor_stale|sensor_fault|recovery_unverified|unauthorized_command|agent_failure|measured_consumption|manager_fallback|hostel_digital_twin)\b/gi,
      (match) => humanizeLabel(match),
    )
    // Clean up extra spaces before punctuation
    .replace(/\s+([.,;:])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim()

  // Remove empty quote pairs if a UUID was inside quotes
  cleaned = cleaned.replace(/['"`]\s*['"`]/g, '').trim()
  return cleaned
}

export function humanizeValue(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—'
  if (typeof value === 'boolean') return value ? 'Yes' : 'No'
  if (typeof value === 'number') {
    return Number.isInteger(value) ? value.toLocaleString('en-US') : value.toFixed(2)
  }
  if (typeof value === 'string') {
    if (isUuid(value)) return 'Assigned'
    if (/^[a-z0-9_]+$/i.test(value) && (value.includes('_') || value.toLowerCase() in LABEL_MAP)) {
      return humanizeLabel(value)
    }
    return value.replace(INLINE_UUID_REGEX, '').replace(/_/g, ' ').replace(/\s{2,}/g, ' ').trim() || '—'
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return 'None'
    if (value.every((v) => typeof v === 'string' && isUuid(v))) {
      return `${value.length} item${value.length === 1 ? '' : 's'}`
    }
    if (value.every((v) => v === null || typeof v !== 'object')) {
      return value.map(humanizeValue).join(', ')
    }
    return `${value.length} item${value.length === 1 ? '' : 's'}`
  }
  if (typeof value === 'object') {
    const parts = Object.entries(value as Record<string, unknown>)
      .filter(([k, v]) => !k.endsWith('_id') && k !== 'id' && (v === null || typeof v !== 'object'))
      .slice(0, 4)
      .map(([k, v]) => `${humanizeLabel(k)}: ${humanizeValue(v)}`)
    return parts.length > 0 ? parts.join(' · ') : 'Details available'
  }
  return String(value)
}

const IGNORED_TECHNICAL_KEYS = new Set([
  'id',
  'site_id',
  'device_id',
  'tank_id',
  'pump_id',
  'command_id',
  'event_id',
  'incident_id',
  'run_id',
  'active_run_id',
  'supply_event_id',
  'supplier_id',
  'supersedes_id',
  'shortage_fingerprint',
  'idempotency_key',
  'boot_session_id',
  'settlement_seconds',
])

/** Flatten a record into labelled, customer-friendly fields (zero raw UUIDs or JSON). */
export function humanizeRecord(
  record: Record<string, unknown> | null | undefined,
  max = 8,
  context?: { pumps?: PumpStateOut[]; tanks?: TankStateOut[] },
): HumanField[] {
  if (!record) return []

  const pumpById = new Map((context?.pumps ?? []).map((p) => [p.id, p.name]))
  const tankById = new Map((context?.tanks ?? []).map((t) => [t.id, t.name]))

  const fields: HumanField[] = []

  for (const [key, value] of Object.entries(record)) {
    if (value === undefined || value === null || value === '') continue
    if (fields.length >= max) break

    const lowerKey = key.toLowerCase()

    // Special friendly handling for locked_pumps array of UUIDs
    if (lowerKey === 'locked_pumps' && Array.isArray(value)) {
      if (value.length === 0) continue
      const resolvedNames = value
        .map((id) => (typeof id === 'string' ? pumpById.get(id) : undefined))
        .filter((name): name is string => Boolean(name))
      const pumpText =
        resolvedNames.length > 0
          ? resolvedNames.join(', ')
          : value.length === 1
            ? 'Recovery Pump'
            : `${value.length} Pumps`
      fields.push({
        label: 'Safety Lock',
        value: `Safety lock active on ${pumpText}`,
      })
      continue
    }

    // Resolve tank_id / pump_id to friendly asset names if we know them, otherwise skip raw UUID
    if (lowerKey === 'pump_id' && typeof value === 'string') {
      const name = pumpById.get(value)
      if (name) {
        fields.push({ label: 'Pump', value: name })
      }
      continue
    }
    if (lowerKey === 'tank_id' && typeof value === 'string') {
      const name = tankById.get(value)
      if (name) {
        fields.push({ label: 'Tank', value: name })
      }
      continue
    }

    // Friendly environment field for simulated flag
    if (lowerKey === 'simulated' && typeof value === 'boolean') {
      fields.push({
        label: 'Environment',
        value: value ? 'Digital Twin Simulation' : 'Physical Hardware',
      })
      continue
    }

    // Skip raw IDs and internal keys
    if (IGNORED_TECHNICAL_KEYS.has(lowerKey) || lowerKey.endsWith('_id')) continue
    if (typeof value === 'string' && isUuid(value)) continue

    fields.push({
      label: humanizeLabel(key),
      value: humanizeValue(value),
    })
  }

  return fields
}

/**
 * Build a clear 1–2 sentence plain-English explanation of an incident:
 * what happened, when, any safety lock in place, and what action is needed.
 */
export function buildIncidentExplanation(
  incident: IncidentManagerOut | IncidentResidentOut,
  options: {
    formattedCreatedAt: string
    formattedResolvedAt?: string | null
    pumps?: PumpStateOut[]
    tanks?: TankStateOut[]
  },
): string {
  const details = 'details' in incident && incident.details ? incident.details : {}
  const pumpById = new Map((options.pumps ?? []).map((p) => [p.id, p.name]))
  const tankById = new Map((options.tanks ?? []).map((t) => [t.id, t.name]))

  const lockedPumpIds = Array.isArray(details.locked_pumps)
    ? (details.locked_pumps as unknown[]).filter((x): x is string => typeof x === 'string')
    : []
  const singlePumpId = typeof details.pump_id === 'string' ? details.pump_id : null
  const singleTankId = typeof details.tank_id === 'string' ? details.tank_id : null

  const lockedPumpNames = lockedPumpIds
    .map((id) => pumpById.get(id))
    .filter((n): n is string => Boolean(n))

  const pumpLabel =
    lockedPumpNames.length > 0
      ? lockedPumpNames.join(' and ')
      : singlePumpId && pumpById.get(singlePumpId)
        ? pumpById.get(singlePumpId)!
        : 'Recovery Pump'

  const tankLabel = singleTankId && tankById.get(singleTankId) ? tankById.get(singleTankId)! : 'a water tank'

  const isOpen = incident.status === 'open'
  const whenText = options.formattedCreatedAt
  const resolvedSuffix =
    !isOpen && options.formattedResolvedAt
      ? ` This incident was marked resolved on ${options.formattedResolvedAt}.`
      : ''

  switch (incident.type) {
    case 'leak': {
      const lockText =
        lockedPumpIds.length > 0 || isOpen
          ? ` Safety lock active on ${pumpLabel} to prevent further water loss.`
          : ''
      const actionText = isOpen
        ? ' Inspect pipes and fittings for moisture, clear the hardware safety lock once dry, and mark the incident resolved.'
        : resolvedSuffix
      return `A water leak was detected on ${whenText}.${lockText}${actionText}`
    }
    case 'pump_fault': {
      const reasonRaw =
        typeof details.lock_reason === 'string'
          ? details.lock_reason
          : typeof details.reason === 'string'
            ? details.reason
            : null
      const reasonText = reasonRaw ? ` (${humanizeLabel(reasonRaw)})` : ''
      const actionText = isOpen
        ? ` Safety lock active on ${pumpLabel}. Inspect the pump and clear the safety lock before resuming recovery.`
        : resolvedSuffix
      return `${pumpLabel} reported a safety fault${reasonText} on ${whenText}.${actionText}`
    }
    case 'low_reserve': {
      const actionText = isOpen
        ? ' Review the water forecast and approve a tanker delivery or reduce non-essential usage to protect drinking-water reserves.'
        : resolvedSuffix
      return `Available fresh water dropped below the site safety reserve threshold on ${whenText}.${actionText}`
    }
    case 'supply_delay': {
      const actionText = isOpen
        ? ' Check the updated arrival schedule and review backup tanker options in Supply & Tankers if reserves are tightening.'
        : resolvedSuffix
      return `A scheduled water delivery was delayed on ${whenText}.${actionText}`
    }
    case 'sensor_stale': {
      const actionText = isOpen
        ? ' Check sensor connectivity or record a fresh reading so water forecasts stay accurate.'
        : resolvedSuffix
      return `Water level readings from ${tankLabel} became outdated on ${whenText}.${actionText}`
    }
    case 'sensor_fault': {
      const actionText = isOpen
        ? ' Inspect the level sensor wiring and calibration, and avoid relying on automated levels until healthy readings resume.'
        : resolvedSuffix
      return `A sensor health issue was detected on ${tankLabel} on ${whenText}.${actionText}`
    }
    case 'recovery_unverified': {
      const actionText = isOpen
        ? ' Check source and recovered tank levels manually and confirm the transfer line is unobstructed before starting another cycle.'
        : resolvedSuffix
      return `A greywater recovery run on ${whenText} could not be confirmed by post-transfer tank readings.${actionText}`
    }
    case 'unauthorized_command': {
      const actionText = isOpen
        ? ' Review recent account activity and confirm pump safety locks remain properly configured.'
        : resolvedSuffix
      return `A blocked or unauthorized pump control request was intercepted on ${whenText}.${actionText}`
    }
    case 'agent_failure': {
      const actionText = isOpen
        ? ' Retry the AI operational check from AI Operations or review current tank status manually.'
        : resolvedSuffix
      return `An automated AI operational check could not complete on ${whenText}.${actionText}`
    }
    default: {
      const actionText = isOpen
        ? ' Please review the details below and take action as needed.'
        : resolvedSuffix
      return `${humanizeLabel(incident.type)} was recorded on ${whenText}.${actionText}`
    }
  }
}
