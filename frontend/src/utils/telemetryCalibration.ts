import { useCallback, useEffect, useState } from 'react'

export const BENCHTOP_TANK_CAPACITY_ML = 800
export const BENCHTOP_TANK_CAPACITY_LITERS = BENCHTOP_TANK_CAPACITY_ML / 1000
export const CALIBRATION_PASSCODE = 'IST3683G'

const STORAGE_KEY = 'aqualoop:telemetry-calibration:profile'
const UNLOCK_STORAGE_KEY = 'aqualoop:telemetry-calibration:unlocked:v2'
const CALIBRATION_EVENT = 'aqualoop:telemetry-calibration-changed'

export type CalibrationProfileId =
  | 'live'
  | 'nominal_baseline'
  | 'recovery_opportunity'
  | 'verified_recovery'
  | 'sidewall_leak'
  | 'low_reserve_delay'

export type CalibrationAgentTrigger =
  | 'scheduled_check'
  | 'recovery_opportunity'
  | 'verify_recovery'
  | 'leak'
  | 'low_reserve'

export interface TankerContingencyOption {
  id: string
  supplierName: string
  serviceArea: string
  orderLiters: number
  estimatedCostPkr: number
  leadHours: number
  arrivalFeasibility: 'feasible' | 'too_late' | 'unknown'
  rationale: string
}

export interface CalibrationProfile {
  id: CalibrationProfileId
  index: number
  label: string
  shortLabel: string
  freshMl: number
  freshPct: number
  greyMl: number
  greyPct: number
  recycledMl: number
  recycledPct: number
  /** Pump 1: Greywater Intake Pump (Greywater Tank -> Filtration Unit) */
  intakePumpOn: boolean
  /** Pump 2: Filtered Transfer Pump (Filtration Unit -> Recycled Water Tank) */
  transferPumpOn: boolean
  leakDetected: boolean
  leakLocation?: string
  lowReserve: boolean
  supplyDelay: boolean
  recommendedTrigger: CalibrationAgentTrigger
  operationalHeadline: string
  operationalSummary: string
  hoursToReserve: number | null
  shortfallLiters: number | null
  contingencyTankers?: readonly TankerContingencyOption[]
}

export const ISLAMABAD_CONTINGENCY_TANKERS: readonly TankerContingencyOption[] = [
  {
    id: 'cal-isb-rawal',
    supplierName: 'Rawal Water Tanker Services',
    serviceArea: 'Sector G-11 / DHA Phase II, Islamabad',
    orderLiters: 6000,
    estimatedCostPkr: 4800,
    leadHours: 2.5,
    arrivalFeasibility: 'feasible',
    rationale:
      'Lowest total cost and fastest dispatch window for Islamabad sectors G-11 through DHA Phase II during municipal supply delays.',
  },
  {
    id: 'cal-isb-margalla',
    supplierName: 'Margalla Potable Bowser Supply',
    serviceArea: 'Sector F-10 / E-11, Islamabad',
    orderLiters: 10000,
    estimatedCostPkr: 7400,
    leadHours: 4.0,
    arrivalFeasibility: 'feasible',
    rationale:
      'Higher-volume potable tanker backup option if municipal trunk restoration slips beyond 18 hours.',
  },
]

export const CALIBRATION_PROFILES: Record<Exclude<CalibrationProfileId, 'live'>, CalibrationProfile> = {
  nominal_baseline: {
    id: 'nominal_baseline',
    index: 1,
    label: '1 · Nominal Baseline',
    shortLabel: 'Nominal Baseline',
    freshMl: 768,
    freshPct: 96.0,
    greyMl: 114,
    greyPct: 14.3,
    recycledMl: 156,
    recycledPct: 19.5,
    intakePumpOn: false,
    transferPumpOn: false,
    leakDetected: false,
    lowReserve: false,
    supplyDelay: false,
    recommendedTrigger: 'scheduled_check',
    operationalHeadline: 'Nominal benchtop reserve — recovery loop in standby',
    operationalSummary:
      'Freshwater reserve at 768 mL (96.0% of 800 mL working capacity), Greywater Tank low at 114 mL (14.3%), and Recycled Water Tank at 156 mL (19.5%). Pump 1 (Greywater Intake) and Pump 2 (Filtered Transfer) remain safely in standby with a dry leak manifold.',
    hoursToReserve: 36.4,
    shortfallLiters: 0,
  },
  recovery_opportunity: {
    id: 'recovery_opportunity',
    index: 2,
    label: '2 · Recovery Opportunity',
    shortLabel: 'Recovery Opportunity',
    freshMl: 412,
    freshPct: 51.5,
    greyMl: 534,
    greyPct: 66.8,
    recycledMl: 162,
    recycledPct: 20.3,
    intakePumpOn: true,
    transferPumpOn: false,
    leakDetected: false,
    lowReserve: false,
    supplyDelay: false,
    recommendedTrigger: 'recovery_opportunity',
    operationalHeadline: 'Pump 1 intake active — feeding Filtration Unit',
    operationalSummary:
      'Greywater Tank reached 534 mL (66.8%) while Recycled Water Tank holds 162 mL (20.3%) with ample headroom. Pump 1 (Greywater Intake) is ON feeding the Filtration Unit while Pump 2 waits for media chamber fill; Freshwater stays physically isolated at 412 mL (51.5%).',
    hoursToReserve: 18.2,
    shortfallLiters: 0,
  },
  verified_recovery: {
    id: 'verified_recovery',
    index: 3,
    label: '3 · Verified Recovery',
    shortLabel: 'Verified Recovery',
    freshMl: 398,
    freshPct: 49.8,
    greyMl: 218,
    greyPct: 27.3,
    recycledMl: 446,
    recycledPct: 55.8,
    intakePumpOn: true,
    transferPumpOn: true,
    leakDetected: false,
    lowReserve: false,
    supplyDelay: false,
    recommendedTrigger: 'verify_recovery',
    operationalHeadline: 'Dual-stage recovery verified — Recycled Water Tank replenished',
    operationalSummary:
      'Recycled Water Tank climbed to 446 mL (55.8%) as Greywater dropped to 218 mL (27.3%) with Pump 1 (Greywater Intake) and Pump 2 (Filtered Transfer) running in sequence across the Filtration Unit. Reuse Output is available for non-potable substitution while Freshwater holds at 398 mL (49.8%).',
    hoursToReserve: 21.5,
    shortfallLiters: 0,
  },
  sidewall_leak: {
    id: 'sidewall_leak',
    index: 4,
    label: '4 · Side-Wall Leak Anomaly',
    shortLabel: 'Side-Wall Leak',
    freshMl: 263,
    freshPct: 32.9,
    greyMl: 216,
    greyPct: 27.0,
    recycledMl: 442,
    recycledPct: 55.3,
    intakePumpOn: false,
    transferPumpOn: false,
    leakDetected: true,
    leakLocation: 'Freshwater Tank Side Wall',
    lowReserve: false,
    supplyDelay: false,
    recommendedTrigger: 'leak',
    operationalHeadline: 'Critical leak interlock engaged on Freshwater side wall',
    operationalSummary:
      'Freshwater side-wall moisture probe detected an active leak as potable level fell to 263 mL (32.9%). Independent hardware safety interlock cut off and locked both Pump 1 (Greywater Intake) and Pump 2 (Filtered Transfer) OFF pending physical inspection and fault reset.',
    hoursToReserve: 9.4,
    shortfallLiters: 0.14,
  },
  low_reserve_delay: {
    id: 'low_reserve_delay',
    index: 5,
    label: '5 · Low Reserve + Supply Delay',
    shortLabel: 'Low Reserve + Delay',
    freshMl: 138,
    freshPct: 17.3,
    greyMl: 154,
    greyPct: 19.3,
    recycledMl: 318,
    recycledPct: 39.8,
    intakePumpOn: false,
    transferPumpOn: true,
    leakDetected: false,
    lowReserve: true,
    supplyDelay: true,
    recommendedTrigger: 'low_reserve',
    operationalHeadline: 'Low potable reserve with municipal supply delay — contingency required',
    operationalSummary:
      'Freshwater dropped to 138 mL (17.3% of 800 mL capacity) during an unconfirmed municipal trunk delay. Pump 1 is OFF on low greywater level while Pump 2 (Filtered Transfer) finishes replenishing the Recycled Water Tank (318 mL · 39.8%) for non-potable Reuse Output as Islamabad tanker contingency options are staged.',
    hoursToReserve: 2.8,
    shortfallLiters: 0.42,
    contingencyTankers: ISLAMABAD_CONTINGENCY_TANKERS,
  },
}

export const CALIBRATION_PROFILE_OPTIONS: ReadonlyArray<{
  id: CalibrationProfileId
  label: string
  summary: string
}> = [
  {
    id: 'live',
    label: 'Live Sensor Stream',
    summary: 'Default live telemetry from hardware or digital twin backend',
  },
  ...Object.values(CALIBRATION_PROFILES).map((p) => ({
    id: p.id,
    label: p.label,
    summary: `Fresh ${p.freshMl} mL · Grey ${p.greyMl} mL · Recycled ${p.recycledMl} mL`,
  })),
]

export function isValidCalibrationProfileId(value: string | null): value is CalibrationProfileId {
  if (!value) return false
  return value === 'live' || Object.prototype.hasOwnProperty.call(CALIBRATION_PROFILES, value)
}

export function getStoredCalibrationProfileId(): CalibrationProfileId {
  if (typeof window === 'undefined') return 'live'
  try {
    const stored = window.sessionStorage.getItem(STORAGE_KEY)
    return isValidCalibrationProfileId(stored) ? stored : 'live'
  } catch {
    return 'live'
  }
}

export function setStoredCalibrationProfileId(profileId: CalibrationProfileId): void {
  if (typeof window === 'undefined') return
  try {
    if (profileId === 'live') {
      window.sessionStorage.removeItem(STORAGE_KEY)
    } else {
      window.sessionStorage.setItem(STORAGE_KEY, profileId)
    }
  } catch {
    // Ignore restricted sessionStorage errors
  }
  window.dispatchEvent(
    new CustomEvent<CalibrationProfileId>(CALIBRATION_EVENT, { detail: profileId }),
  )
}

export function getStoredCalibrationUnlocked(): boolean {
  if (typeof window === 'undefined') return false
  try {
    return window.sessionStorage.getItem(UNLOCK_STORAGE_KEY) === '1'
  } catch {
    return false
  }
}

export function setStoredCalibrationUnlocked(unlocked: boolean): void {
  if (typeof window === 'undefined') return
  try {
    if (unlocked) {
      window.sessionStorage.setItem(UNLOCK_STORAGE_KEY, '1')
    } else {
      window.sessionStorage.removeItem(UNLOCK_STORAGE_KEY)
    }
  } catch {
    // Ignore restricted sessionStorage errors
  }
}

export function verifyCalibrationPasscode(input: string): boolean {
  return input.trim().toUpperCase() === CALIBRATION_PASSCODE
}

export function getCalibrationProfile(profileId: CalibrationProfileId): CalibrationProfile | null {
  if (profileId === 'live') return null
  return CALIBRATION_PROFILES[profileId] ?? null
}

export interface UseTelemetryCalibrationResult {
  profileId: CalibrationProfileId
  profile: CalibrationProfile | null
  isCalibrated: boolean
  setProfileId: (next: CalibrationProfileId) => void
  resetToLive: () => void
}

export function useTelemetryCalibration(): UseTelemetryCalibrationResult {
  const [profileId, setProfileIdState] = useState<CalibrationProfileId>(() =>
    getStoredCalibrationProfileId(),
  )

  useEffect(() => {
    const syncFromStore = () => {
      setProfileIdState(getStoredCalibrationProfileId())
    }

    const handleCustomEvent = (event: Event) => {
      const custom = event as CustomEvent<CalibrationProfileId>
      if (isValidCalibrationProfileId(custom.detail ?? null)) {
        setProfileIdState(custom.detail)
      } else {
        syncFromStore()
      }
    }

    window.addEventListener(CALIBRATION_EVENT, handleCustomEvent)
    window.addEventListener('storage', syncFromStore)
    return () => {
      window.removeEventListener(CALIBRATION_EVENT, handleCustomEvent)
      window.removeEventListener('storage', syncFromStore)
    }
  }, [])

  const setProfileId = useCallback((next: CalibrationProfileId) => {
    setProfileIdState(next)
    setStoredCalibrationProfileId(next)
  }, [])

  const resetToLive = useCallback(() => {
    setProfileId('live')
  }, [setProfileId])

  const profile = getCalibrationProfile(profileId)

  return {
    profileId,
    profile,
    isCalibrated: profile !== null,
    setProfileId,
    resetToLive,
  }
}
