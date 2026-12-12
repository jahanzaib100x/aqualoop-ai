import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import AppButton from '../../components/AppButton'
import MaterialIcon from '../../components/MaterialIcon'
import StatusBadge from '../../components/StatusBadge'
import { useAuth } from '../../hooks/useAuthContext'
import { useVoiceActionListener } from '../../hooks/useVoiceActionListener'
import { useWorkspace } from '../../hooks/useWorkspaceContext'

type DemoPhase =
  | 'idle'
  | 'scanning'
  | 'safety_check'
  | 'pumping'
  | 'filtering'
  | 'complete'

interface DemoStepInfo {
  phase: DemoPhase
  stepNumber: number
  popupText: string
  subtext: string
  tone: 'info' | 'cyan' | 'normal' | 'warning'
}

interface MilestoneToast {
  id: string
  icon: string
  label: string
  tone: 'sky' | 'emerald' | 'indigo' | 'amber'
}

const TANKER_RATE_PKR = 2.5
const DEMO_TRANSFER_TARGET_L = 20
const HOSTEL_DAILY_CYCLES = 20 // 20 cycles/day = 400 L/day -> 12,000 L/month
const PROJECTED_MONTHLY_LITERS = DEMO_TRANSFER_TARGET_L * HOSTEL_DAILY_CYCLES * 30 // 12,000 L
const PROJECTED_MONTHLY_PKR = PROJECTED_MONTHLY_LITERS * TANKER_RATE_PKR // PKR 30,000

interface AgentDecisionStep {
  id: number
  text: string
  detail: string
  activePhases: DemoPhase[]
  completedPhases: DemoPhase[]
}

const ADK_DECISION_FEED_STEPS: AgentDecisionStep[] = [
  {
    id: 1,
    text: 'ADK Agent reading live ultrasonic & leak telemetry…',
    detail: 'Ingesting 3 tank levels + dry manifold state',
    activePhases: ['scanning'],
    completedPhases: ['safety_check', 'pumping', 'filtering', 'complete'],
  },
  {
    id: 2,
    text: 'Forecasting water demand & verifying safety interlocks…',
    detail: 'Checking reserve horizon & local hardware locks',
    activePhases: ['safety_check'],
    completedPhases: ['pumping', 'filtering', 'complete'],
  },
  {
    id: 3,
    text: 'Autonomously commanding Recovery Pump → ON',
    detail: 'Dispatching bounded recovery transfer through filtration',
    activePhases: ['pumping', 'filtering'],
    completedPhases: ['complete'],
  },
  {
    id: 4,
    text: 'Verified +20 L recovered · Updating savings & Impact Meter',
    detail: 'Post-settlement delta confirmed · PKR 50 offset logged',
    activePhases: [],
    completedPhases: ['complete'],
  },
]

const DEMO_STEPS: Record<DemoPhase, DemoStepInfo> = {
  idle: {
    phase: 'idle',
    stepNumber: 0,
    popupText: 'Ready to simulate the Google ADK AI Agent + Circular V2 loop',
    subtext:
      'Click "Run Interactive Demo" to watch the Google ADK AI Agent read ultrasonic & leak telemetry, verify safety interlocks, command the Recovery Pump, and verify +20 L saved.',
    tone: 'info',
  },
  scanning: {
    phase: 'scanning',
    stepNumber: 1,
    popupText: 'ADK Agent reading live ultrasonic & leak telemetry…',
    subtext:
      'Probes stream Freshwater (68 L), Greywater (78 L), and Recovered Non-Potable (26 L) readings to the Google ADK AI Agent.',
    tone: 'cyan',
  },
  safety_check: {
    phase: 'safety_check',
    stepNumber: 2,
    popupText: 'Forecasting water demand & verifying safety interlocks…',
    subtext:
      'ADK Agent forecasts demand while local ESP32 hardware interlocks confirm a dry leak manifold and open Recovered Tank headroom.',
    tone: 'normal',
  },
  pumping: {
    phase: 'pumping',
    stepNumber: 3,
    popupText: 'Autonomously commanding Recovery Pump → ON',
    subtext:
      'Google ADK Agent dispatches the bounded recovery command; Recovery Pump routes greywater into Multi-Stage Filtration while Freshwater stays isolated.',
    tone: 'cyan',
  },
  filtering: {
    phase: 'filtering',
    stepNumber: 4,
    popupText: 'Filtration in progress · ADK Agent monitoring live transfer',
    subtext:
      'Greywater drops smoothly while purified non-potable water flows into the Recovered Tank (+20 L) under continuous local hardware fail-safe supervision.',
    tone: 'cyan',
  },
  complete: {
    phase: 'complete',
    stepNumber: 5,
    popupText: 'Verified +20 L recovered · Updating savings & Impact Meter',
    subtext:
      'Post-settlement ultrasonic readings confirm +20 L saved (PKR 50 avoided tanker spend). Recovery Pump safely returns to standby.',
    tone: 'normal',
  },
}

const APP_WALKTHROUGH_STEPS = [
  {
    step: '01',
    title: 'Overview',
    path: '/',
    icon: 'dashboard',
    audience: 'Operations & Household',
    summary:
      'Check live water reserves, hours until safety threshold, bold water & PKR savings, animated tank levels, and the Circular V2 flow loop at a glance.',
    checks: [
      'Switch between Live Physical Prototype and Digital Twin from the top bar',
      'Dismiss resolved or acknowledged alerts with one click',
    ],
  },
  {
    step: '02',
    title: 'Impact Meter',
    path: '/impact-meter',
    icon: 'eco',
    audience: 'Operations & Household',
    summary:
      'Explore scientifically grounded community impact: WHO basic water equivalence, diesel tanker CO₂ avoided, aquifer relief, and PKR savings across scale presets.',
    checks: [
      'Slide between 1 Day, 1 Month, 1 Year, and 10 Sites / 1 Year',
      'Review Pakistan urban groundwater & tanker crisis context',
    ],
  },
  {
    step: '03',
    title: 'Circular Recovery',
    path: '/circular-recovery',
    icon: 'recycling',
    audience: 'Operations & Household',
    summary:
      'Track greywater-to-recovered non-potable water cycles. On the Digital Twin, operations managers can run 1-click scenarios and full pump recovery tests safely.',
    checks: [
      'Watch Greywater and Recovered tank levels animate in real time',
      'Every recovery run requires post-settlement volume verification',
    ],
  },
  {
    step: '04',
    title: 'AI Operations',
    path: '/ai-operations',
    icon: 'auto_awesome',
    audience: 'Operations Manager Only',
    summary:
      'Invoke Vertex AI + Gemini to audit tank reserves, check recovery eligibility, verify completed transfers, and draft tanker requests when shortages loom.',
    checks: [
      'Read plain-English operational summaries without cryptic logs',
      'AI never bypasses hardware safety locks or places external orders',
    ],
  },
  {
    step: '05',
    title: 'Supply & Tankers',
    path: '/supply',
    icon: 'local_shipping',
    audience: 'Operations Manager Only',
    summary:
      'Compare ranked tanker suppliers by arrival time and total PKR cost, filter requests by status, and record operations manager approval or rejection intent.',
    checks: [
      'Filter cleanly across Pending Approval, Approved, Rejected, and Replaced',
      'Human operations manager sign-off is always required before any tanker plan proceeds',
    ],
  },
  {
    step: '06',
    title: 'Incidents & Reports',
    path: '/incidents',
    icon: 'warning',
    audience: 'Operations & Household',
    summary:
      'Read clear plain-English incident explanations for leaks, pump locks, or outdated sensors, and view Past, Current, and Future water projection charts in Reports.',
    checks: [
      'Active hardware safety locks show which pump is protected and why',
      'Reports separate Live Physical Prototype data from Lab-Tested Simulation',
    ],
  },
]

const PROVENANCE_GUIDE_ITEMS = [
  {
    badge: 'Live Sensor · Measured',
    status: 'normal' as const,
    detail:
      'Calibrated ultrasonic telemetry received within the freshness window. Only physical ESP32 controllers produce sensor readings on real sites.',
  },
  {
    badge: 'Manual · Dipstick',
    status: 'info' as const,
    detail:
      'Recorded manually by an authorized operations manager. Automatically flagged as outdated once older than the configured freshness window.',
  },
  {
    badge: 'Lab-Tested Simulation',
    status: 'simulated' as const,
    detail:
      'Digital Twin data built on telemetry recorded from our tested MVP prototype — strictly isolated from physical pumps and ESP32 hardware.',
  },
  {
    badge: 'Unavailable (Never 0 L)',
    status: 'muted' as const,
    detail:
      'Missing or disconnected sensors always render as Reading Unavailable and are excluded from usable water totals — never fabricated as 0 L.',
  },
  {
    badge: 'Invalid · Excluded',
    status: 'critical' as const,
    detail:
      'Out-of-range or failed telemetry validation. Excluded from planning calculations until physically inspected.',
  },
  {
    badge: 'Safety Lock · Hardware',
    status: 'critical' as const,
    detail:
      'Independent local ESP32 pump safety interlock is active. Cannot be bypassed remotely from the web app or cleared without physical/fault reset.',
  },
  {
    badge: 'Demo Supplier · Intent Only',
    status: 'warning' as const,
    detail:
      'Tanker suppliers and PKR cost rankings demonstrate planning decisions. Operations Manager approval records intent only — no external order or payment occurs.',
  },
]

const TOAST_TONE_STYLES: Record<MilestoneToast['tone'], string> = {
  sky: 'border-sky-400/40 bg-slate-900/90 text-sky-100 shadow-sky-950/50',
  emerald: 'border-emerald-400/45 bg-emerald-950/90 text-emerald-100 shadow-emerald-950/50',
  indigo: 'border-indigo-400/40 bg-indigo-950/90 text-indigo-100 shadow-indigo-950/50',
  amber: 'border-amber-400/45 bg-amber-950/90 text-amber-100 shadow-amber-950/50',
}

const TOAST_ICON_STYLES: Record<MilestoneToast['tone'], string> = {
  sky: 'text-sky-300',
  emerald: 'text-emerald-300',
  indigo: 'text-indigo-300',
  amber: 'text-amber-300',
}

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2
}

export default function HowItWorksPage() {
  const navigate = useNavigate()
  const { session, activeSite, syntheticPreviewMode } = useAuth()
  const { role } = useWorkspace()
  const isManager =
    !syntheticPreviewMode && Boolean(session)
      ? activeSite?.role === 'manager'
      : role === 'manager'
  const [phase, setPhase] = useState<DemoPhase>('idle')
  const [freshPct] = useState(68)
  const [transferredLiters, setTransferredLiters] = useState(0)
  const [toasts, setToasts] = useState<MilestoneToast[]>([])
  const [reducedMotion, setReducedMotion] = useState(false)

  const timersRef = useRef<number[]>([])
  const rafRef = useRef<number | null>(null)

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    const sync = () => setReducedMotion(mq.matches)
    sync()
    mq.addEventListener('change', sync)
    return () => mq.removeEventListener('change', sync)
  }, [])

  const clearDemoTimers = () => {
    for (const id of timersRef.current) {
      window.clearTimeout(id)
    }
    timersRef.current = []
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current)
      rafRef.current = null
    }
  }

  useEffect(() => {
    return () => clearDemoTimers()
  }, [])

  const resetDemo = () => {
    clearDemoTimers()
    setPhase('idle')
    setTransferredLiters(0)
    setToasts([])
  }

  const runInteractiveDemo = () => {
    clearDemoTimers()
    setTransferredLiters(0)
    setToasts([
      {
        id: 'scan',
        icon: 'sensors',
        label: 'Ultrasonic Probes: 3/3 Online',
        tone: 'sky',
      },
    ])
    setPhase('scanning')

    const schedule = (ms: number, fn: () => void) => {
      const id = window.setTimeout(fn, ms)
      timersRef.current.push(id)
    }

    schedule(1400, () => {
      setPhase('safety_check')
      setToasts([
        {
          id: 'leak-clear',
          icon: 'verified_user',
          label: 'Leak Sensors: All Clear',
          tone: 'emerald',
        },
        {
          id: 'esp-ready',
          icon: 'memory',
          label: 'ESP32 Interlocks Verified',
          tone: 'indigo',
        },
      ])
    })

    schedule(2900, () => {
      setPhase('pumping')
      setToasts([
        {
          id: 'pump-on',
          icon: 'water_drop',
          label: 'Recovery Pump Active',
          tone: 'sky',
        },
        {
          id: 'leak-clear',
          icon: 'verified_user',
          label: 'Leak Sensors: All Clear',
          tone: 'emerald',
        },
      ])
    })

    schedule(4100, () => {
      setPhase('filtering')

      if (reducedMotion) {
        setTransferredLiters(DEMO_TRANSFER_TARGET_L)
        return
      }

      const durationMs = 3300
      const startTime = performance.now()
      let midpointToastShown = false

      const tick = (now: number) => {
        const rawProgress = Math.min(1, (now - startTime) / durationMs)
        const eased = easeInOutCubic(rawProgress)
        const currentL = Math.round(eased * DEMO_TRANSFER_TARGET_L * 10) / 10
        setTransferredLiters(currentL)

        if (!midpointToastShown && rawProgress >= 0.48) {
          midpointToastShown = true
          setToasts([
            {
              id: 'mid-transfer',
              icon: 'filter_alt',
              label: '+10 L Filtered · Flow Steady',
              tone: 'sky',
            },
            {
              id: 'mid-pkr',
              icon: 'savings',
              label: 'PKR 25 Saved So Far',
              tone: 'amber',
            },
          ])
        }

        if (rawProgress < 1) {
          rafRef.current = window.requestAnimationFrame(tick)
        } else {
          rafRef.current = null
          setTransferredLiters(DEMO_TRANSFER_TARGET_L)
        }
      }

      rafRef.current = window.requestAnimationFrame(tick)
    })

    schedule(7600, () => {
      setTransferredLiters(DEMO_TRANSFER_TARGET_L)
      setPhase('complete')
      setToasts([
        {
          id: 'done-transferred',
          icon: 'swap_horiz',
          label: '+20 L Transferred',
          tone: 'sky',
        },
        {
          id: 'done-water',
          icon: 'water_drop',
          label: 'Water Saved: 20 L',
          tone: 'emerald',
        },
        {
          id: 'done-pkr',
          icon: 'savings',
          label: 'PKR 50 Saved',
          tone: 'amber',
        },
        {
          id: 'done-leak',
          icon: 'verified_user',
          label: 'Leak Sensors: All Clear',
          tone: 'indigo',
        },
      ])
    })
  }

  useVoiceActionListener({
    RUN_INTERACTIVE_DEMO: () => {
      runInteractiveDemo()
    },
  })

  const greyLiters = Math.round((78 - transferredLiters) * 10) / 10
  const recoveredLiters = Math.round((26 + transferredLiters) * 10) / 10
  const transferProgress = Math.min(1, transferredLiters / DEMO_TRANSFER_TARGET_L)
  const demoSavedPkr = Math.round(transferredLiters * TANKER_RATE_PKR)

  // Live animated chart values that grow smoothly during the demo
  const chartProgress = phase === 'idle' ? 0.12 : Math.max(0.15, transferProgress)
  const animatedMonthlyLiters = Math.round(PROJECTED_MONTHLY_LITERS * transferProgress)
  const animatedMonthlyPkr = Math.round(PROJECTED_MONTHLY_PKR * transferProgress)

  const isRunning = phase !== 'idle' && phase !== 'complete'
  const isScanning = phase === 'scanning' || phase === 'complete'
  const isEspActive = phase !== 'idle'
  const isPumpActive = phase === 'pumping' || phase === 'filtering'
  const isFiltering = phase === 'filtering'
  const isFlowGlowing = isPumpActive || isFiltering || phase === 'complete'
  const isLeakClear = phase !== 'idle'
  const stepInfo = DEMO_STEPS[phase]

  // Build SVG Growth Curve coordinates (Days 0 -> 30)
  const curveDays = [0, 5, 10, 15, 20, 25, 30]
  const chartW = 460
  const chartH = 152
  const padL = 46
  const padR = 16
  const padT = 16
  const padB = 26
  const innerW = chartW - padL - padR
  const innerH = chartH - padT - padB

  const curvePoints = curveDays.map((day, index) => {
    const ratio = index / (curveDays.length - 1)
    // Gentle upward curve reflecting consistent daily cycles scaling across the month
    const targetValue = PROJECTED_MONTHLY_PKR * Math.pow(ratio, 1.06)
    const animatedVal = targetValue * chartProgress
    const x = padL + ratio * innerW
    const y = padT + innerH - (animatedVal / PROJECTED_MONTHLY_PKR) * innerH
    return { day, x, y, pkr: Math.round(animatedVal) }
  })

  const linePath = curvePoints
    .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`)
    .join(' ')
  const areaPath = `${linePath} L ${(padL + innerW).toFixed(1)} ${(padT + innerH).toFixed(1)} L ${padL.toFixed(1)} ${(padT + innerH).toFixed(1)} Z`

  return (
    <div className="space-y-6">
      {/* SECTION A: Interactive Hardware Architecture & Live Flow Demo */}
      <section
        aria-label="Interactive Hardware Architecture & Live Flow Demo"
        className="overflow-x-hidden rounded-2xl border border-slate-200 bg-white p-4 sm:p-6 shadow-sm"
      >
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-50 border border-indigo-200/80 px-2.5 py-0.5 font-sans text-xs font-medium tracking-normal text-indigo-700">
                <MaterialIcon name="hub" className="text-[14px]" />
                Autonomous Google ADK Agent + IoT Architecture
              </span>
              <StatusBadge
                status="normal"
                label="Circular V2 Blueprint"
                className="bg-emerald-50 border-emerald-200/80 text-emerald-700"
              />
            </div>
            <h1 className="mt-2 text-xl sm:text-2xl font-bold text-slate-900">
              How AquaLoop Works
            </h1>
            <p className="mt-1 text-sm text-slate-600 max-w-2xl">
              AquaLoop is an <strong className="font-semibold text-slate-800">autonomous AI-agent-driven water platform</strong>:
              the Google ADK AI Agent orchestrates demand forecasting, circular recovery decisions,
              incident triage, and tanker procurement, while independent local hardware interlocks
              guarantee instant fail-safe shutoff.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
            <AppButton
              variant="indigo"
              disabled={isRunning}
              onClick={runInteractiveDemo}
              className="shadow-sm w-full sm:w-auto min-h-[44px] sm:min-h-0 justify-center"
            >
              <MaterialIcon
                name={isRunning ? 'autorenew' : 'play_arrow'}
                className={`text-[18px] ${isRunning ? 'animate-spin' : ''}`}
              />
              <span>{isRunning ? 'Demo Running…' : 'Run Interactive Demo'}</span>
            </AppButton>
            {phase !== 'idle' && (
              <AppButton variant="secondary" onClick={resetDemo} className="w-full sm:w-auto min-h-[40px] sm:min-h-0 justify-center">
                Reset
              </AppButton>
            )}
          </div>
        </div>

        {/* Live Step-by-Step Status Banner */}
        <div
          role="status"
          aria-live="polite"
          className={`mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3.5 transition-all duration-300 ${
            phase === 'complete'
              ? 'border-emerald-300 bg-emerald-50 text-emerald-950'
              : isRunning
                ? 'border-sky-300 bg-sky-50 text-sky-950'
                : 'border-slate-200 bg-slate-50 text-slate-800'
          }`}
        >
          <div className="flex items-start gap-3">
            <span
              className={`mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${
                phase === 'complete'
                  ? 'bg-emerald-600 text-white'
                  : isRunning
                    ? 'bg-sky-600 text-white animate-pulse'
                    : 'bg-slate-200 text-slate-700'
              }`}
            >
              <MaterialIcon
                name={
                  phase === 'complete'
                    ? 'verified'
                    : phase === 'scanning'
                      ? 'sensors'
                      : phase === 'pumping' || phase === 'filtering'
                        ? 'water_drop'
                        : 'bolt'
                }
                className="text-[18px]"
              />
            </span>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                {stepInfo.stepNumber > 0 && (
                  <span className="rounded-full bg-white/90 px-2.5 py-0.5 font-sans text-xs font-medium text-slate-700 border border-slate-200">
                    Step {stepInfo.stepNumber} of 5
                  </span>
                )}
                <p className="text-sm sm:text-base font-bold">{stepInfo.popupText}</p>
              </div>
              <p className="mt-0.5 text-xs opacity-90">{stepInfo.subtext}</p>
            </div>
          </div>

          {transferredLiters > 0 && (
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-300 bg-white px-3 py-1 font-sans text-xs font-semibold text-emerald-800 tabular-nums">
                <MaterialIcon name="water_drop" className="text-[15px] text-emerald-600" />+
                {transferredLiters.toFixed(transferredLiters % 1 === 0 ? 0 : 1)} L Recovered
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-sky-200 bg-white px-3 py-1 font-sans text-xs font-semibold text-sky-800 tabular-nums">
                <MaterialIcon name="savings" className="text-[15px] text-sky-600" />
                PKR {demoSavedPkr} Saved
              </span>
            </div>
          )}
        </div>

        {/* High-Fi Interactive Hardware Diagram Canvas */}
        <div className="relative mt-5 rounded-2xl border border-slate-800/80 bg-gradient-to-b from-[#0A102E] via-[#0E163B] to-[#0B1033] p-3.5 sm:p-6 text-white overflow-hidden">
          {/* Subtle ambient radial spotlight behind active pipeline */}
          <div
            aria-hidden="true"
            className={`pointer-events-none absolute -top-24 right-1/4 h-72 w-72 rounded-full blur-3xl transition-opacity duration-700 ${
              isFlowGlowing ? 'bg-emerald-500/15 opacity-100' : 'bg-sky-500/10 opacity-40'
            }`}
          />

          {/* Floating Animated Milestone Toast / Pop-Up Badges Over Diagram */}
          {toasts.length > 0 && (
            <div
              aria-label="Live demo milestone notifications"
              className="relative z-20 mb-4 flex flex-wrap items-center justify-end gap-2"
            >
              {toasts.map((toast, idx) => (
                <div
                  key={`${phase}-${toast.id}`}
                  style={{ animationDelay: `${idx * 70}ms` }}
                  className={`toast-float-in inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 font-sans text-xs font-medium tracking-normal shadow-lg backdrop-blur-md ${TOAST_TONE_STYLES[toast.tone]}`}
                >
                  <MaterialIcon
                    name={toast.icon}
                    className={`text-[15px] ${TOAST_ICON_STYLES[toast.tone]}`}
                  />
                  <span>{toast.label}</span>
                </div>
              ))}
            </div>
          )}

          {/* CENTERPIECE: Glowing Google ADK AI Agent (Autonomous Brain) + Synchronized Live Agent Decision Feed */}
          <div className="relative z-10">
            <div
              className={`relative mx-auto max-w-4xl rounded-2xl border p-4 sm:p-5 transition-all duration-500 ${
                phase === 'complete'
                  ? 'border-emerald-400/55 bg-gradient-to-br from-[#141c54] via-[#17265c] to-[#0f2942] shadow-[0_0_42px_rgba(52,211,153,0.22)]'
                  : isRunning
                    ? 'border-indigo-400/75 bg-gradient-to-br from-[#181f63] via-[#1f2473] to-[#131d52] shadow-[0_0_48px_rgba(99,102,241,0.34)]'
                    : 'border-indigo-400/45 bg-gradient-to-br from-[#151c52] via-[#192060] to-[#121948] shadow-[0_0_32px_rgba(99,102,241,0.20)]'
              }`}
            >
              {/* Subtle top glow accent bar */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-8 top-0 h-px bg-gradient-to-r from-transparent via-sky-300/80 to-transparent"
              />

              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex items-start gap-3 min-w-0">
                  <div
                    className={`relative flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border ${
                      isRunning
                        ? 'border-sky-300/70 bg-indigo-500/30 text-sky-200'
                        : 'border-indigo-300/40 bg-indigo-500/20 text-indigo-200'
                    }`}
                  >
                    {isRunning && !reducedMotion && (
                      <span
                        aria-hidden="true"
                        className="absolute inset-0 rounded-xl border border-sky-300/60 animate-ping opacity-40"
                      />
                    )}
                    <MaterialIcon name="hub" className="text-[24px]" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-base sm:text-lg font-bold tracking-tight text-white">
                        Google ADK AI Agent{' '}
                        <span className="font-semibold text-sky-300">(Autonomous Brain)</span>
                      </h2>
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-indigo-300/40 bg-indigo-500/20 px-2.5 py-0.5 font-sans text-[11px] font-semibold text-indigo-100">
                        <span className="relative flex h-2 w-2" aria-hidden="true">
                          <span
                            className={`absolute inline-flex h-full w-full rounded-full opacity-75 ${
                              isRunning ? 'animate-ping bg-sky-300' : 'animate-ping bg-violet-400'
                            }`}
                          />
                          <span
                            className={`relative inline-flex h-2 w-2 rounded-full ${
                              phase === 'complete'
                                ? 'bg-emerald-400'
                                : isRunning
                                  ? 'bg-sky-300'
                                  : 'bg-indigo-300'
                            }`}
                          />
                        </span>
                        {phase === 'idle'
                          ? 'Autonomous Standby'
                          : phase === 'scanning'
                            ? 'Reading Telemetry'
                            : phase === 'safety_check'
                              ? 'Forecasting & Safety Audit'
                              : phase === 'pumping' || phase === 'filtering'
                                ? 'Commanding Recovery → ON'
                                : 'Cycle Verified (+20 L)'}
                      </span>
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-slate-200">
                      Orchestrates <strong className="font-semibold text-white">demand forecasting</strong>,{' '}
                      <strong className="font-semibold text-white">autonomous circular recovery</strong>,{' '}
                      <strong className="font-semibold text-white">incident triage</strong>, and{' '}
                      <strong className="font-semibold text-white">tanker procurement</strong> — while
                      independent local hardware interlocks guarantee instant fail-safe shutoff.
                    </p>
                  </div>
                </div>

                {isManager && (
                  <button
                    type="button"
                    onClick={() => navigate('/ai-operations')}
                    className="shrink-0 inline-flex items-center gap-1.5 rounded-full border border-sky-300/40 bg-white/10 px-3 py-1.5 font-sans text-xs font-semibold text-sky-100 transition-colors hover:border-sky-300/80 hover:bg-white/15 hover:text-white cursor-pointer"
                  >
                    <span>Inspect Live AI Runs</span>
                    <span aria-hidden="true">→</span>
                  </button>
                )}
              </div>

              {/* Synchronized Live Agent Decision Feed */}
              <div
                aria-label="Live Agent Decision Feed"
                className="mt-3.5 rounded-xl border border-white/12 bg-slate-950/55 p-3"
              >
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-sans text-[11px] font-semibold uppercase tracking-wider text-sky-300">
                    <MaterialIcon name="auto_awesome" className="text-[14px]" />
                    Live Agent Decision Feed
                  </span>
                  <span className="font-sans text-[11px] text-slate-400">
                    {phase === 'idle'
                      ? 'Click "Run Interactive Demo" to watch real-time autonomous reasoning'
                      : phase === 'complete'
                        ? 'All 4 autonomous reasoning steps verified'
                        : 'Synchronized with live hardware telemetry & pump flow'}
                  </span>
                </div>

                <ol className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
                  {ADK_DECISION_FEED_STEPS.map((step) => {
                    const isStepDone = step.completedPhases.includes(phase)
                    const isStepActive = step.activePhases.includes(phase)
                    return (
                      <li
                        key={step.id}
                        className={`flex flex-col justify-between rounded-lg border px-3 py-2 transition-all duration-300 ${
                          isStepDone
                            ? 'border-emerald-400/50 bg-emerald-500/12 text-emerald-50'
                            : isStepActive
                              ? 'border-sky-300/75 bg-sky-500/18 text-white ring-1 ring-sky-300/40'
                              : 'border-white/10 bg-white/[0.03] text-slate-300'
                        }`}
                      >
                        <div className="flex items-start gap-2">
                          <span
                            className={`mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${
                              isStepDone
                                ? 'bg-emerald-400 text-slate-950'
                                : isStepActive
                                  ? 'bg-sky-300 text-slate-950 animate-pulse'
                                  : 'bg-white/10 text-slate-300'
                            }`}
                          >
                            {isStepDone ? '✓' : step.id}
                          </span>
                          <p className="text-xs font-semibold leading-snug">{step.text}</p>
                        </div>
                        <p
                          className={`mt-1.5 pl-7 text-[11px] leading-snug ${
                            isStepDone
                              ? 'text-emerald-200/85'
                              : isStepActive
                                ? 'text-sky-200'
                                : 'text-slate-400'
                          }`}
                        >
                          {step.detail}
                        </p>
                      </li>
                    )
                  })}
                </ol>
              </div>
            </div>

            {/* Animated SVG Telemetry-In & Autonomous Command-Out Bus connecting ADK Brain <-> Sensors & Pump */}
            <svg
              viewBox="0 0 900 68"
              className="w-full h-auto max-h-[72px] overflow-visible hidden md:block"
              role="img"
              aria-label="Animated dashed telemetry lines flowing from ultrasonic and leak sensors into the Google ADK AI Agent and autonomous command lines flowing out to the recovery controller"
            >
              <defs>
                <path id="adk-telemetry-left" d="M 150 66 L 150 38 Q 150 26 164 26 L 418 26 Q 430 26 430 14 L 430 2" fill="none" />
                <path id="adk-telemetry-mid" d="M 442 66 L 442 2" fill="none" />
                <path id="adk-telemetry-right" d="M 750 66 L 750 38 Q 750 26 736 26 L 482 26 Q 470 26 470 14 L 470 2" fill="none" />
                <path id="adk-command-out" d="M 458 2 L 458 66" fill="none" />
              </defs>

              {/* Dashed Telemetry-In Lines (Sensors -> ADK Agent) */}
              <path
                d="M 150 66 L 150 38 Q 150 26 164 26 L 418 26 Q 430 26 430 14 L 430 2"
                fill="none"
                stroke={isScanning || isRunning ? '#38bdf8' : '#475569'}
                strokeWidth={isScanning ? '2.4' : '1.6'}
                strokeOpacity={isScanning || isRunning ? '0.9' : '0.6'}
                className={isScanning ? 'circular-flow-dash-fast' : 'circular-flow-dash'}
              />
              <path
                d="M 442 66 L 442 2"
                fill="none"
                stroke={isScanning || isRunning ? '#38bdf8' : '#475569'}
                strokeWidth={isScanning ? '2.4' : '1.6'}
                strokeOpacity={isScanning || isRunning ? '0.9' : '0.6'}
                className={isScanning ? 'circular-flow-dash-fast' : 'circular-flow-dash'}
              />
              <path
                d="M 750 66 L 750 38 Q 750 26 736 26 L 482 26 Q 470 26 470 14 L 470 2"
                fill="none"
                stroke={isScanning || isRunning ? '#38bdf8' : '#475569'}
                strokeWidth={isScanning ? '2.4' : '1.6'}
                strokeOpacity={isScanning || isRunning ? '0.9' : '0.6'}
                className={isScanning ? 'circular-flow-dash-fast' : 'circular-flow-dash'}
              />

              {/* Dashed Autonomous Command-Out Line (ADK Agent -> Recovery Pump / Controller) */}
              <path
                d="M 458 2 L 458 66"
                fill="none"
                stroke={isPumpActive || phase === 'complete' ? '#34d399' : '#818cf8'}
                strokeWidth={isPumpActive ? '2.8' : '2'}
                strokeOpacity="0.95"
                className={isPumpActive ? 'circular-flow-dash-fast' : 'circular-flow-dash'}
              />

              {/* Directional Arrowheads */}
              <polygon points="425,11 430,2 435,11" fill={isScanning || isRunning ? '#38bdf8' : '#64748b'} />
              <polygon points="465,11 470,2 475,11" fill={isScanning || isRunning ? '#38bdf8' : '#64748b'} />
              <polygon points="453,57 458,66 463,57" fill={isPumpActive || phase === 'complete' ? '#34d399' : '#818cf8'} />

              {/* Animated Telemetry & Command Signal Pulses */}
              {!reducedMotion && (
                <>
                  <circle r="3.4" fill="#38bdf8">
                    <animateMotion dur={isScanning ? '1.2s' : '2.8s'} repeatCount="indefinite">
                      <mpath href="#adk-telemetry-left" />
                    </animateMotion>
                  </circle>
                  <circle r="3.4" fill="#38bdf8">
                    <animateMotion dur={isScanning ? '1.2s' : '2.8s'} begin="0.4s" repeatCount="indefinite">
                      <mpath href="#adk-telemetry-right" />
                    </animateMotion>
                  </circle>
                  <circle r="3.8" fill={isPumpActive ? '#34d399' : '#a78bfa'}>
                    <animateMotion dur={isPumpActive ? '0.9s' : '2.2s'} repeatCount="indefinite">
                      <mpath href="#adk-command-out" />
                    </animateMotion>
                  </circle>
                </>
              )}

              {/* Pill Labels on Bus */}
              <rect x="205" y="13" width="174" height="22" rx="11" fill="#0c153c" stroke="#38bdf8" strokeOpacity="0.45" />
              <text
                x="292"
                y="27.5"
                textAnchor="middle"
                fill="#bae6fd"
                fontSize="10.5"
                fontWeight="600"
                fontFamily="Instrument Sans, sans-serif"
              >
                ↑ Telemetry In (Ultrasonic &amp; Leak)
              </text>

              <rect x="515" y="13" width="194" height="22" rx="11" fill="#0c153c" stroke={isPumpActive ? '#34d399' : '#818cf8'} strokeOpacity="0.55" />
              <text
                x="612"
                y="27.5"
                textAnchor="middle"
                fill={isPumpActive ? '#a7f3d0' : '#c7d2fe'}
                fontSize="10.5"
                fontWeight="600"
                fontFamily="Instrument Sans, sans-serif"
              >
                ↓ Autonomous Commands Out
              </text>
            </svg>

            {/* Compact mobile connector badge */}
            <div className="my-3 flex flex-wrap items-center justify-center gap-2 md:hidden">
              <span className="inline-flex items-center gap-1 rounded-full border border-sky-400/35 bg-sky-500/15 px-2.5 py-0.5 text-[11px] font-medium text-sky-200">
                ↑ Telemetry In (Ultrasonic &amp; Leak)
              </span>
              <span className="inline-flex items-center gap-1 rounded-full border border-indigo-400/40 bg-indigo-500/20 px-2.5 py-0.5 text-[11px] font-medium text-indigo-100">
                ↓ Autonomous Commands Out
              </span>
            </div>
          </div>

          {/* Top Row: 3 Realistic Tanks with Mounted Ultrasonic Sensors */}
          <div className="relative z-10 grid grid-cols-1 gap-5 md:grid-cols-3">
            {/* Tank 1: Freshwater Tank (Isolated Drinking Reserve) */}
            <div className="flex flex-col items-center rounded-xl border border-sky-400/25 bg-white/[0.04] p-4">
              <div
                className={`mb-3 inline-flex items-center gap-1.5 rounded-full border px-3 py-1 font-sans text-xs font-medium transition-all ${
                  isScanning
                    ? 'border-sky-300/80 bg-sky-400/20 text-sky-100 ring-2 ring-sky-400/30'
                    : 'border-white/15 bg-white/5 text-slate-300'
                }`}
              >
                <MaterialIcon
                  name="sensors"
                  className={`text-[15px] ${isScanning ? 'animate-pulse text-sky-300' : ''}`}
                />
                <span>Ultrasonic Sensor #1</span>
              </div>

              <div className="relative h-44 w-32 overflow-hidden rounded-2xl border-2 border-sky-300/55 bg-slate-950/90 shadow-inner">
                <div className="pointer-events-none absolute inset-y-3 left-2 z-10 flex flex-col justify-between font-sans text-[10px] font-medium text-white/45">
                  <span>100%</span>
                  <span>50%</span>
                  <span>0%</span>
                </div>
                <div
                  style={{ height: `${freshPct}%` }}
                  className="water-surface-shimmer absolute inset-x-0 bottom-0 bg-gradient-to-t from-sky-700 via-sky-500 to-cyan-300 transition-[height] duration-300 ease-out"
                >
                  <div className="water-wave-crest absolute -top-1.5 inset-x-0 h-3 bg-cyan-200/35 rounded-full blur-[1px]" />
                </div>
                <div className="absolute inset-0 z-10 flex flex-col items-center justify-center text-center drop-shadow">
                  <span className="font-sans text-xl font-bold tabular-nums text-white">
                    {freshPct}%
                  </span>
                  <span className="font-sans text-xs font-medium text-white/90 tabular-nums">
                    {freshPct} L / 100 L
                  </span>
                </div>
              </div>

              <h3 className="mt-3 text-sm font-bold text-white">Freshwater Tank</h3>
              <span className="mt-1 rounded-full border border-sky-400/30 bg-sky-500/15 px-2.5 py-0.5 font-sans text-xs font-medium text-sky-200">
                Potable · Physically Isolated
              </span>
            </div>

            {/* Tank 2: Greywater Tank */}
            <div
              className={`flex flex-col items-center rounded-xl border p-4 transition-all duration-300 ${
                isPumpActive
                  ? 'border-teal-300/60 bg-teal-500/[0.08] shadow-lg shadow-teal-950/40'
                  : 'border-teal-400/25 bg-white/[0.04]'
              }`}
            >
              <div
                className={`mb-3 inline-flex items-center gap-1.5 rounded-full border px-3 py-1 font-sans text-xs font-medium transition-all ${
                  isScanning
                    ? 'border-teal-300/80 bg-teal-400/20 text-teal-100 ring-2 ring-teal-400/30'
                    : 'border-white/15 bg-white/5 text-slate-300'
                }`}
              >
                <MaterialIcon
                  name="sensors"
                  className={`text-[15px] ${isScanning ? 'animate-pulse text-teal-300' : ''}`}
                />
                <span>Ultrasonic Sensor #2</span>
              </div>

              <div className="relative h-44 w-32 overflow-hidden rounded-2xl border-2 border-teal-300/60 bg-slate-950/90 shadow-inner">
                <div className="pointer-events-none absolute inset-y-3 left-2 z-10 flex flex-col justify-between font-sans text-[10px] font-medium text-white/45">
                  <span>100%</span>
                  <span>50%</span>
                  <span>0%</span>
                </div>
                <div
                  style={{ height: `${greyLiters}%` }}
                  className="water-surface-shimmer absolute inset-x-0 bottom-0 bg-gradient-to-t from-slate-700 via-teal-600 to-teal-300 transition-[height] duration-150 ease-linear"
                >
                  <div className="water-wave-crest absolute -top-1.5 inset-x-0 h-3 bg-teal-200/40 rounded-full blur-[1px]" />
                </div>
                <div className="absolute inset-0 z-10 flex flex-col items-center justify-center text-center drop-shadow">
                  <span className="font-sans text-xl font-bold tabular-nums text-white">
                    {Math.round(greyLiters)}%
                  </span>
                  <span className="font-sans text-xs font-medium text-white/90 tabular-nums">
                    {greyLiters.toFixed(greyLiters % 1 === 0 ? 0 : 1)} L / 100 L
                  </span>
                  {transferredLiters > 0 && (
                    <span className="mt-0.5 rounded-full bg-slate-950/70 px-2 py-0.5 font-sans text-[11px] font-semibold text-teal-200 tabular-nums">
                      -{transferredLiters.toFixed(transferredLiters % 1 === 0 ? 0 : 1)} L
                    </span>
                  )}
                </div>
              </div>

              <h3 className="mt-3 text-sm font-bold text-white">Greywater Tank</h3>
              <span className="mt-1 rounded-full border border-teal-400/30 bg-teal-500/15 px-2.5 py-0.5 font-sans text-xs font-medium text-teal-200">
                Collection Source
              </span>
            </div>

            {/* Tank 3: Recovered Non-Potable Tank */}
            <div
              className={`flex flex-col items-center rounded-xl border p-4 transition-all duration-300 ${
                isFiltering || phase === 'complete'
                  ? 'border-emerald-300/65 bg-emerald-500/[0.09] shadow-lg shadow-emerald-950/40'
                  : 'border-emerald-400/25 bg-white/[0.04]'
              }`}
            >
              <div
                className={`mb-3 inline-flex items-center gap-1.5 rounded-full border px-3 py-1 font-sans text-xs font-medium transition-all ${
                  isScanning
                    ? 'border-emerald-300/80 bg-emerald-400/20 text-emerald-100 ring-2 ring-emerald-400/30'
                    : 'border-white/15 bg-white/5 text-slate-300'
                }`}
              >
                <MaterialIcon
                  name="sensors"
                  className={`text-[15px] ${isScanning ? 'animate-pulse text-emerald-300' : ''}`}
                />
                <span>Ultrasonic Sensor #3</span>
              </div>

              <div className="relative h-44 w-32 overflow-hidden rounded-2xl border-2 border-emerald-300/60 bg-slate-950/90 shadow-inner">
                <div className="pointer-events-none absolute inset-y-3 left-2 z-10 flex flex-col justify-between font-sans text-[10px] font-medium text-white/45">
                  <span>100%</span>
                  <span>50%</span>
                  <span>0%</span>
                </div>
                <div
                  style={{ height: `${recoveredLiters}%` }}
                  className="water-surface-shimmer absolute inset-x-0 bottom-0 bg-gradient-to-t from-emerald-700 via-emerald-500 to-teal-300 transition-[height] duration-150 ease-linear"
                >
                  <div className="water-wave-crest absolute -top-1.5 inset-x-0 h-3 bg-emerald-200/45 rounded-full blur-[1px]" />
                </div>
                <div className="absolute inset-0 z-10 flex flex-col items-center justify-center text-center drop-shadow">
                  <span className="font-sans text-xl font-bold tabular-nums text-white">
                    {Math.round(recoveredLiters)}%
                  </span>
                  <span className="font-sans text-xs font-medium text-white/90 tabular-nums">
                    {recoveredLiters.toFixed(recoveredLiters % 1 === 0 ? 0 : 1)} L / 100 L
                  </span>
                  {transferredLiters > 0 && (
                    <span className="mt-0.5 rounded-full bg-emerald-950/80 px-2 py-0.5 font-sans text-[11px] font-semibold text-emerald-200 tabular-nums">
                      +{transferredLiters.toFixed(transferredLiters % 1 === 0 ? 0 : 1)} L
                    </span>
                  )}
                </div>
              </div>

              <h3 className="mt-3 text-sm font-bold text-white">Recovered Non-Potable Tank</h3>
              <span className="mt-1 rounded-full border border-emerald-400/30 bg-emerald-500/15 px-2.5 py-0.5 font-sans text-xs font-medium text-emerald-200">
                Flushing &amp; Cooling Reuse
              </span>
            </div>
          </div>

          {/* ACTUAL CONNECTED SVG PLUMBING MANIFOLD (Desktop/Tablet) + Mobile Vertical Flow Card */}
          <div className="relative z-10 mt-3 md:hidden rounded-xl border border-white/12 bg-slate-950/60 p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-sky-200">Circular Recovery Pipe Loop</span>
              <span className="rounded-full border border-sky-400/35 bg-sky-500/15 px-2 py-0.5 text-[11px] font-medium text-sky-100">
                Potable Tank Isolated
              </span>
            </div>
            <div className="grid grid-cols-3 items-center gap-2 text-center text-[11px]">
              <div
                className={`rounded-lg border p-2 ${
                  isPumpActive
                    ? 'border-sky-300/70 bg-sky-500/20 text-sky-100'
                    : 'border-white/12 bg-white/[0.04] text-slate-300'
                }`}
              >
                <p className="font-bold">Recovery Pump</p>
                <p className="text-[10px] opacity-85">{isPumpActive ? 'Active' : 'Standby'}</p>
              </div>
              <div
                className={`rounded-lg border p-2 ${
                  isFiltering || phase === 'complete'
                    ? 'border-emerald-300/70 bg-emerald-500/20 text-emerald-100'
                    : 'border-white/12 bg-white/[0.04] text-slate-300'
                }`}
              >
                <p className="font-bold">Filtration Unit</p>
                <p className="text-[10px] opacity-85">
                  {isFiltering ? 'Filtering…' : phase === 'complete' ? 'Verified' : 'Multi-Stage'}
                </p>
              </div>
              <div className="rounded-lg border border-emerald-400/35 bg-emerald-500/15 p-2 text-emerald-100">
                <p className="font-bold tabular-nums">+{transferredLiters.toFixed(0)} L</p>
                <p className="text-[10px] opacity-85">To Recovered</p>
              </div>
            </div>
          </div>

          <div className="relative z-10 mt-1 hidden md:block">
            <svg
              viewBox="0 0 900 132"
              className="w-full h-auto max-h-[144px] overflow-visible"
              role="img"
              aria-label="Animated SVG pipes connecting Greywater Tank through the Recovery Pump and Filtration Unit into the Recovered Non-Potable Tank, with Freshwater Tank physically isolated"
            >
              <defs>
                <linearGradient id="pipe-shell-grad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#334155" />
                  <stop offset="50%" stopColor="#1e293b" />
                  <stop offset="100%" stopColor="#0f172a" />
                </linearGradient>
                <linearGradient id="grey-flow-grad" x1="0" y1="0" x2="1" y2="0">
                  <stop offset="0%" stopColor="#2dd4bf" />
                  <stop offset="100%" stopColor="#38bdf8" />
                </linearGradient>
                <linearGradient id="clean-flow-grad" x1="0" y1="0" x2="1" y2="0">
                  <stop offset="0%" stopColor="#38bdf8" />
                  <stop offset="100%" stopColor="#34d399" />
                </linearGradient>
                <filter id="droplet-glow" x="-60%" y="-60%" width="220%" height="220%">
                  <feGaussianBlur stdDeviation="2.4" result="blur" />
                  <feMerge>
                    <feMergeNode in="blur" />
                    <feMergeNode in="SourceGraphic" />
                  </feMerge>
                </filter>

                {/* Exact geometry paths for droplet animation */}
                <path
                  id="aqualoop-pipe-intake"
                  d="M 450 2 L 450 62 Q 450 78 466 78 L 575 78"
                  fill="none"
                />
                <path
                  id="aqualoop-pipe-return"
                  d="M 625 78 L 734 78 Q 750 78 750 62 L 750 2"
                  fill="none"
                />
              </defs>

              {/* Left Side: Isolated Freshwater Potable Outlet + Physical Separation Barrier */}
              <g opacity="0.9">
                {/* Short isolated drinking manifold stub */}
                <path
                  d="M 150 2 L 150 56"
                  stroke="url(#pipe-shell-grad)"
                  strokeWidth="12"
                  strokeLinecap="round"
                  fill="none"
                />
                <path
                  d="M 150 2 L 150 56"
                  stroke="#38bdf8"
                  strokeWidth="3.5"
                  strokeOpacity="0.65"
                  strokeLinecap="round"
                  fill="none"
                />
                <rect
                  x="62"
                  y="60"
                  width="176"
                  height="38"
                  rx="10"
                  fill="#0f1b44"
                  stroke="#38bdf8"
                  strokeOpacity="0.35"
                  strokeWidth="1.2"
                />
                <text
                  x="150"
                  y="77"
                  textAnchor="middle"
                  fill="#e0f2fe"
                  fontSize="11.5"
                  fontWeight="600"
                  fontFamily="Instrument Sans, sans-serif"
                >
                  Potable Distribution Only
                </text>
                <text
                  x="150"
                  y="91"
                  textAnchor="middle"
                  fill="#7dd3fc"
                  fontSize="10"
                  fontFamily="Instrument Sans, sans-serif"
                >
                  Zero greywater cross-connection
                </text>

                {/* Dashed physical separation wall between Tank 1 and Tank 2 */}
                <line
                  x1="300"
                  y1="10"
                  x2="300"
                  y2="122"
                  stroke="#64748b"
                  strokeOpacity="0.45"
                  strokeWidth="1.5"
                  strokeDasharray="5 5"
                />
              </g>

              {/* Pipe Segment 1: Greywater Tank Outlet -> Filtration Unit */}
              <path
                d="M 450 2 L 450 62 Q 450 78 466 78 L 575 78"
                stroke="url(#pipe-shell-grad)"
                strokeWidth="16"
                strokeLinecap="round"
                fill="none"
              />
              <path
                d="M 450 2 L 450 62 Q 450 78 466 78 L 575 78"
                stroke="#0b122b"
                strokeWidth="10"
                strokeLinecap="round"
                fill="none"
              />
              <path
                d="M 450 2 L 450 62 Q 450 78 466 78 L 575 78"
                stroke={isPumpActive || isFiltering ? 'url(#grey-flow-grad)' : '#475569'}
                strokeWidth={isPumpActive || isFiltering ? '4.5' : '3'}
                strokeLinecap="round"
                fill="none"
                className={
                  isPumpActive || isFiltering ? 'circular-flow-dash-fast' : 'circular-flow-dash'
                }
              />

              {/* Pipe Segment 2: Filtration Unit -> Recovered Non-Potable Tank Inlet */}
              <path
                d="M 625 78 L 734 78 Q 750 78 750 62 L 750 2"
                stroke="url(#pipe-shell-grad)"
                strokeWidth="16"
                strokeLinecap="round"
                fill="none"
              />
              <path
                d="M 625 78 L 734 78 Q 750 78 750 62 L 750 2"
                stroke="#0b122b"
                strokeWidth="10"
                strokeLinecap="round"
                fill="none"
              />
              <path
                d="M 625 78 L 734 78 Q 750 78 750 62 L 750 2"
                stroke={isFiltering || phase === 'complete' ? 'url(#clean-flow-grad)' : '#475569'}
                strokeWidth={isFiltering || phase === 'complete' ? '4.5' : '3'}
                strokeLinecap="round"
                fill="none"
                className={
                  isFiltering
                    ? 'circular-flow-dash-fast'
                    : isPumpActive || phase === 'complete'
                      ? 'circular-flow-dash'
                      : ''
                }
              />

              {/* Pipe Connectors / Flanges at Tank Ports */}
              <rect x="438" y="0" width="24" height="7" rx="3" fill="#475569" />
              <rect x="738" y="0" width="24" height="7" rx="3" fill="#475569" />
              {/* Upward inlet arrow into Recovered Tank */}
              <polygon
                points="742,18 750,6 758,18"
                fill={isFiltering || phase === 'complete' ? '#34d399' : '#64748b'}
              />

              {/* Inline Recovery Pump Node on Pipe 1 */}
              <g transform="translate(495, 78)">
                <circle
                  r="17"
                  fill={isPumpActive ? '#0284c7' : '#1e293b'}
                  stroke={isPumpActive ? '#7dd3fc' : '#475569'}
                  strokeWidth="2"
                />
                <circle
                  r="7"
                  fill="none"
                  stroke={isPumpActive ? '#e0f2fe' : '#94a3b8'}
                  strokeWidth="2"
                  strokeDasharray="4 3"
                />
                <text
                  x="0"
                  y="33"
                  textAnchor="middle"
                  fill={isPumpActive ? '#bae6fd' : '#cbd5e1'}
                  fontSize="11"
                  fontWeight="600"
                  fontFamily="Instrument Sans, sans-serif"
                >
                  Recovery Pump
                </text>
              </g>

              {/* Inline Multi-Stage Filtration Unit Node in Center */}
              <g transform="translate(600, 78)">
                <rect
                  x="-42"
                  y="-22"
                  width="84"
                  height="44"
                  rx="11"
                  fill={isFiltering ? '#065f46' : '#172554'}
                  stroke={isFiltering || phase === 'complete' ? '#34d399' : '#475569'}
                  strokeWidth="2"
                />
                {/* Mesh / Carbon stage bars inside filter */}
                <line x1="-22" y1="-12" x2="-22" y2="12" stroke="#38bdf8" strokeWidth="2.2" strokeOpacity="0.85" />
                <line x1="0" y1="-12" x2="0" y2="12" stroke="#2dd4bf" strokeWidth="2.2" strokeOpacity="0.9" />
                <line x1="22" y1="-12" x2="22" y2="12" stroke="#34d399" strokeWidth="2.2" strokeOpacity="0.95" />
                <text
                  x="0"
                  y="38"
                  textAnchor="middle"
                  fill={isFiltering || phase === 'complete' ? '#a7f3d0' : '#cbd5e1'}
                  fontSize="11.5"
                  fontWeight="600"
                  fontFamily="Instrument Sans, sans-serif"
                >
                  Filtration Unit
                </text>
              </g>

              {/* Animated Water Droplets Travelling Along Exact SVG Pipe Paths */}
              {!reducedMotion && (isPumpActive || isFiltering) && (
                <g filter="url(#droplet-glow)">
                  {[0, 0.35, 0.7, 1.05].map((delay) => (
                    <circle key={`in-${delay}`} r="4.2" fill="#7dd3fc">
                      <animateMotion
                        dur="1.4s"
                        begin={`${delay}s`}
                        repeatCount="indefinite"
                      >
                        <mpath href="#aqualoop-pipe-intake" />
                      </animateMotion>
                    </circle>
                  ))}
                </g>
              )}

              {!reducedMotion && isFiltering && (
                <g filter="url(#droplet-glow)">
                  {[0, 0.35, 0.7, 1.05].map((delay) => (
                    <circle key={`out-${delay}`} r="4.4" fill="#6ee7b7">
                      <animateMotion
                        dur="1.35s"
                        begin={`${delay}s`}
                        repeatCount="indefinite"
                      >
                        <mpath href="#aqualoop-pipe-return" />
                      </animateMotion>
                    </circle>
                  ))}
                </g>
              )}

              {/* Subtle ambient droplets in idle/complete state so pipes always feel alive */}
              {!reducedMotion && !isPumpActive && !isFiltering && (
                <g opacity="0.55">
                  <circle r="3" fill="#38bdf8">
                    <animateMotion dur="3.4s" repeatCount="indefinite">
                      <mpath href="#aqualoop-pipe-intake" />
                    </animateMotion>
                  </circle>
                  <circle r="3" fill="#34d399">
                    <animateMotion dur="3.4s" begin="1.7s" repeatCount="indefinite">
                      <mpath href="#aqualoop-pipe-return" />
                    </animateMotion>
                  </circle>
                </g>
              )}
            </svg>
          </div>

          {/* Live Animated Savings Growth Chart + Electronics Safety Deck */}
          <div className="relative z-10 mt-4 grid grid-cols-1 gap-4 lg:grid-cols-[1.35fr_1fr]">
            {/* Live Animated Savings Growth Chart (SVG) */}
            <div className="rounded-xl border border-emerald-400/25 bg-white/[0.04] p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-white">
                    Live Savings Growth Projection
                  </h3>
                  <p className="text-xs text-slate-300">
                    Demo cycle savings vs. projected 30-day commercial site savings (PKR 2.50/L
                    tanker rate)
                  </p>
                </div>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/30 bg-emerald-500/15 px-2.5 py-0.5 font-sans text-xs font-medium text-emerald-200">
                  {phase === 'complete'
                    ? 'Cycle Verified'
                    : isRunning
                      ? 'Animating Live…'
                      : 'Ready to Project'}
                </span>
              </div>

              {/* Responsive SVG Area & Line Growth Chart */}
              <div className="mt-3">
                <svg
                  viewBox={`0 0 ${chartW} ${chartH}`}
                  className="w-full h-auto"
                  role="img"
                  aria-label="Animated savings growth chart comparing demo cycle savings against projected 30-day commercial site savings"
                >
                  <defs>
                    <linearGradient id="savings-area-grad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#34d399" stopOpacity="0.42" />
                      <stop offset="100%" stopColor="#34d399" stopOpacity="0.02" />
                    </linearGradient>
                    <linearGradient id="savings-line-grad" x1="0" y1="0" x2="1" y2="0">
                      <stop offset="0%" stopColor="#38bdf8" />
                      <stop offset="100%" stopColor="#34d399" />
                    </linearGradient>
                  </defs>

                  {/* Horizontal Grid Lines & Y-Axis Labels */}
                  {[0, 0.5, 1].map((frac) => {
                    const y = padT + innerH - frac * innerH
                    const labelVal = Math.round(PROJECTED_MONTHLY_PKR * frac)
                    return (
                      <g key={frac}>
                        <line
                          x1={padL}
                          y1={y}
                          x2={chartW - padR}
                          y2={y}
                          stroke="#334155"
                          strokeOpacity="0.6"
                          strokeDasharray={frac === 0 ? undefined : '4 4'}
                        />
                        <text
                          x={padL - 8}
                          y={y + 3.5}
                          textAnchor="end"
                          fill="#94a3b8"
                          fontSize="10"
                          fontFamily="Instrument Sans, sans-serif"
                        >
                          {labelVal === 0 ? '0' : `${labelVal / 1000}k`}
                        </text>
                      </g>
                    )
                  })}

                  {/* Area & Curve */}
                  <path d={areaPath} fill="url(#savings-area-grad)" />
                  <path
                    d={linePath}
                    fill="none"
                    stroke="url(#savings-line-grad)"
                    strokeWidth="3"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />

                  {/* Data Point Dots & X-Axis Labels */}
                  {curvePoints.map((pt, idx) => (
                    <g key={pt.day}>
                      <circle
                        cx={pt.x}
                        cy={pt.y}
                        r={idx === curvePoints.length - 1 ? 4.5 : 3}
                        fill={idx === curvePoints.length - 1 ? '#6ee7b7' : '#38bdf8'}
                        stroke="#0b1033"
                        strokeWidth="1.5"
                      />
                      <text
                        x={pt.x}
                        y={chartH - 7}
                        textAnchor="middle"
                        fill="#94a3b8"
                        fontSize="10"
                        fontFamily="Instrument Sans, sans-serif"
                      >
                        Day {pt.day}
                      </text>
                    </g>
                  ))}
                </svg>
              </div>

              {/* Side-by-Side Comparison Bars: Demo Cycle vs Projected Monthly */}
              <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="rounded-lg border border-sky-400/25 bg-slate-950/60 p-3">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-sky-200">Demo Cycle Savings</span>
                    <span className="font-bold text-white tabular-nums">
                      {transferredLiters.toFixed(transferredLiters % 1 === 0 ? 0 : 1)} L · PKR{' '}
                      {demoSavedPkr}
                    </span>
                  </div>
                  <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-800">
                    <div
                      style={{ width: `${Math.max(4, transferProgress * 100)}%` }}
                      className="h-full rounded-full bg-gradient-to-r from-sky-500 to-cyan-300 transition-[width] duration-150"
                    />
                  </div>
                  <p className="mt-1.5 text-[11px] text-slate-400">
                    Single verified bench recovery batch (+20 L)
                  </p>
                </div>

                <div className="rounded-lg border border-emerald-400/25 bg-slate-950/60 p-3">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-emerald-200">Projected Monthly</span>
                    <span className="font-bold text-white tabular-nums">
                      {(animatedMonthlyLiters || PROJECTED_MONTHLY_LITERS).toLocaleString('en-US')}{' '}
                      L · PKR{' '}
                      {(animatedMonthlyPkr || PROJECTED_MONTHLY_PKR).toLocaleString('en-US')}
                    </span>
                  </div>
                  <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-800">
                    <div
                      style={{
                        width: `${Math.max(
                          phase === 'idle' ? 12 : 4,
                          transferProgress * 100,
                        )}%`,
                      }}
                      className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-teal-300 transition-[width] duration-150"
                    />
                  </div>
                  <p className="mt-1.5 text-[11px] text-slate-400">
                    Commercial site scale: 20 cycles/day × 30 days
                  </p>
                </div>
              </div>
            </div>

            {/* Hardware Safety & Electronics Deck */}
            <div className="flex flex-col justify-between gap-3">
              {/* ESP32 Controller */}
              <div
                className={`flex items-center gap-3 rounded-xl border p-3.5 transition-all ${
                  isEspActive
                    ? 'border-indigo-400/65 bg-indigo-500/15 ring-1 ring-indigo-400/35'
                    : 'border-white/12 bg-white/[0.04]'
                }`}
              >
                <span
                  className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${
                    isEspActive ? 'bg-indigo-400 text-slate-950' : 'bg-white/10 text-indigo-300'
                  }`}
                >
                  <MaterialIcon name="memory" className="text-[22px]" />
                </span>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <p className="text-sm font-bold text-white">ESP32 Controller</p>
                    <span
                      className={`h-2 w-2 rounded-full ${
                        isEspActive ? 'bg-emerald-400 animate-ping' : 'bg-emerald-400'
                      }`}
                    />
                  </div>
                  <p className="text-xs text-slate-300">
                    Independent local safety cutoffs · HTTPS telemetry to Cloud Run
                  </p>
                </div>
              </div>

              {/* Breadboard */}
              <div
                className={`flex items-center gap-3 rounded-xl border p-3.5 transition-all ${
                  isScanning || isPumpActive
                    ? 'border-amber-300/60 bg-amber-400/10'
                    : 'border-white/12 bg-white/[0.04]'
                }`}
              >
                <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-white/10 text-amber-300">
                  <MaterialIcon name="developer_board" className="text-[22px]" />
                </span>
                <div className="min-w-0">
                  <p className="text-sm font-bold text-white">Breadboard &amp; Relay Bus</p>
                  <p className="text-xs text-slate-300">
                    Routes 3 ultrasonic probes, leak sensor &amp; interlocked pump relay
                  </p>
                </div>
              </div>

              {/* Leak Sensor */}
              <div
                className={`flex items-center gap-3 rounded-xl border p-3.5 transition-all ${
                  isLeakClear
                    ? 'border-emerald-400/60 bg-emerald-500/15'
                    : 'border-white/12 bg-white/[0.04]'
                }`}
              >
                <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-emerald-500/20 text-emerald-300">
                  <MaterialIcon name="verified_user" className="text-[22px]" />
                </span>
                <div className="min-w-0">
                  <p className="text-sm font-bold text-white">Leak Sensor Manifold</p>
                  <p className="text-xs text-emerald-200">
                    {isLeakClear
                      ? 'All Clear · Dry (Instant Pump Lock Ready)'
                      : 'Monitoring Manifold · Dry'}
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* SECTION B: Visual Step-by-Step App Guide & Provenance Reference */}
      <section
        aria-label="Visual Step-by-Step App Guide"
        className="overflow-x-hidden rounded-2xl border border-slate-200 bg-white p-4 sm:p-6 shadow-sm space-y-6"
      >
        <div className="border-b border-slate-100 pb-4">
          <span className="inline-flex items-center rounded-full bg-emerald-50 border border-emerald-200/80 px-2.5 py-0.5 font-sans text-xs font-medium tracking-normal text-emerald-700">
            30-Second Walkthrough
          </span>
          <h2 className="mt-2 text-xl font-bold text-slate-900">How to Use AquaLoop</h2>
          <p className="mt-1 text-sm text-slate-600">
            A quick visual guide to every section of the console — designed for both operations
            managers (hotels, offices, universities, mosques, schools, apartments) and household
            users.
          </p>
        </div>

        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {APP_WALKTHROUGH_STEPS.map((item) => (
            <div
              key={item.step}
              className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-slate-50/70 p-4 sm:p-5"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-600 text-white">
                      <MaterialIcon name={item.icon} className="text-[19px]" />
                    </span>
                    <div>
                      <span className="font-sans text-xs font-medium text-indigo-700">
                        Step {item.step}
                      </span>
                      <h3 className="text-base font-bold text-slate-900">{item.title}</h3>
                    </div>
                  </div>
                  <StatusBadge
                    status={item.audience === 'Operations Manager Only' ? 'warning' : 'normal'}
                    label={item.audience}
                    className={
                      item.audience === 'Operations Manager Only'
                        ? 'bg-amber-50 border-amber-200/90 text-amber-800'
                        : 'bg-emerald-50 border-emerald-200/90 text-emerald-700'
                    }
                  />
                </div>

                <p className="mt-3 text-sm leading-relaxed text-slate-600">{item.summary}</p>

                <ul className="mt-3 space-y-1.5">
                  {item.checks.map((check) => (
                    <li key={check} className="flex items-start gap-2 text-xs text-slate-700">
                      <MaterialIcon
                        name="check_circle"
                        className="mt-0.5 text-[15px] text-emerald-600 shrink-0"
                      />
                      <span>{check}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="mt-4 pt-3 border-t border-slate-200/70">
                {item.audience === 'Operations Manager Only' && !isManager ? (
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-500">
                    <MaterialIcon name="lock" className="text-[14px]" />
                    <span>Operations Manager access only</span>
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => navigate(item.path)}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-700 hover:text-indigo-900 cursor-pointer"
                  >
                    <span>Open {item.title}</span>
                    <MaterialIcon name="arrow_forward" className="text-[15px]" />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>

        {/* Reading & Safety Provenance Guide */}
        <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-5">
          <div className="mb-4">
            <h3 className="text-base font-bold text-slate-900">
              Reading &amp; Safety Provenance Guide
            </h3>
            <p className="mt-0.5 text-xs text-slate-600">
              Every metric in AquaLoop clearly separates live sensor readings, manual logs,
              lab-tested simulation data, unavailable readings, and hardware safety interlocks.
              All timestamps use Asia/Karachi (PKT) with units in Liters (L) and PKR.
            </p>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            {PROVENANCE_GUIDE_ITEMS.map((item) => (
              <div
                key={item.badge}
                className="flex flex-col gap-2 rounded-xl border border-slate-200 bg-white p-3.5"
              >
                <div>
                  <StatusBadge status={item.status} label={item.badge} />
                </div>
                <p className="text-xs leading-relaxed text-slate-600">{item.detail}</p>
              </div>
            ))}
          </div>
        </div>
      </section>
    </div>
  )
}
