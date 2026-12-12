import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import AppButton from '../../components/AppButton'
import MaterialIcon from '../../components/MaterialIcon'
import StatusBadge from '../../components/StatusBadge'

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

const DEMO_STEPS: Record<DemoPhase, DemoStepInfo> = {
  idle: {
    phase: 'idle',
    stepNumber: 0,
    popupText: 'Ready to simulate the AquaLoop Circular V2 hardware cycle',
    subtext:
      'Click "Run Interactive Demo" to watch live ultrasonic sensing, ESP32 safety checks, greywater filtration, and verified tank recovery.',
    tone: 'info',
  },
  scanning: {
    phase: 'scanning',
    stepNumber: 1,
    popupText: 'Ultrasonic sensors reading tank levels',
    subtext:
      'All 3 ultrasonic probes measure Freshwater (68 L), Greywater (78 L), and Recovered Non-Potable (26 L) tank levels via the breadboard bus.',
    tone: 'cyan',
  },
  safety_check: {
    phase: 'safety_check',
    stepNumber: 2,
    popupText: 'Leak sensors: All clear · ESP32 verified pump interlocks',
    subtext:
      'ESP32 confirms dry leak sensor, sufficient greywater source level, and open headroom in the Recovered Non-Potable tank.',
    tone: 'normal',
  },
  pumping: {
    phase: 'pumping',
    stepNumber: 3,
    popupText: 'ESP32 activated Recovery Pump',
    subtext:
      'Recovery Pump energizes and routes greywater into the multi-stage Filtration Unit while Freshwater stays strictly isolated.',
    tone: 'cyan',
  },
  filtering: {
    phase: 'filtering',
    stepNumber: 4,
    popupText: 'Filtration in progress · Transferring recovered non-potable water',
    subtext:
      'Greywater level drops smoothly as filtered non-potable water fills the Recovered Tank (+20 L transfer).',
    tone: 'cyan',
  },
  complete: {
    phase: 'complete',
    stepNumber: 5,
    popupText: 'Filtration complete: +20 L recovered · Leak sensors: All clear',
    subtext:
      'Post-settlement ultrasonic readings verify +20 L recovered (Est. PKR 50 saved). Recovery Pump safely returns to standby.',
    tone: 'normal',
  },
}

const APP_WALKTHROUGH_STEPS = [
  {
    step: '01',
    title: 'Overview',
    path: '/',
    icon: 'dashboard',
    audience: 'Manager & Resident',
    summary:
      'Check live water reserves, hours until safety threshold, bold water & PKR savings, animated tank levels, and the Circular V2 flow loop at a glance.',
    checks: [
      'Switch between Live Physical Prototype and Digital Twin from the top bar',
      'Dismiss resolved or acknowledged alerts with one click',
    ],
  },
  {
    step: '02',
    title: 'Circular Recovery',
    path: '/circular-recovery',
    icon: 'recycling',
    audience: 'Manager & Resident',
    summary:
      'Track greywater-to-recovered non-potable water cycles. On the Digital Twin, managers can run 1-click scenarios and full pump recovery tests safely.',
    checks: [
      'Watch Greywater and Recovered tank levels animate in real time',
      'Every recovery run requires post-settlement volume verification',
    ],
  },
  {
    step: '03',
    title: 'AI Operations',
    path: '/ai-operations',
    icon: 'auto_awesome',
    audience: 'Manager Only',
    summary:
      'Invoke Vertex AI + Gemini to audit tank reserves, check recovery eligibility, verify completed transfers, and draft tanker requests when shortages loom.',
    checks: [
      'Read plain-English operational summaries without cryptic logs',
      'AI never bypasses hardware safety locks or places external orders',
    ],
  },
  {
    step: '04',
    title: 'Supply & Tankers',
    path: '/supply',
    icon: 'local_shipping',
    audience: 'Manager Only',
    summary:
      'Compare ranked tanker suppliers by arrival time and total PKR cost, filter requests by status, and record manager approval or rejection intent.',
    checks: [
      'Filter cleanly across Pending Approval, Approved, Rejected, and Replaced',
      'Human manager sign-off is always required before any tanker plan proceeds',
    ],
  },
  {
    step: '05',
    title: 'Incidents & Reports',
    path: '/incidents',
    icon: 'warning',
    audience: 'Manager & Resident',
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
      'Recorded manually by an authorized hostel manager. Automatically flagged as outdated once older than the configured freshness window.',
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
      'Tanker suppliers and PKR cost rankings demonstrate planning decisions. Manager approval records intent only — no external order or payment occurs.',
  },
]

export default function HowItWorksPage() {
  const navigate = useNavigate()
  const [phase, setPhase] = useState<DemoPhase>('idle')
  const [freshPct, setFreshPct] = useState(68)
  const [greyPct, setGreyPct] = useState(78)
  const [recoveredPct, setRecoveredPct] = useState(26)
  const [recoveredDelta, setRecoveredDelta] = useState(0)
  const timersRef = useRef<number[]>([])

  const clearDemoTimers = () => {
    for (const id of timersRef.current) {
      window.clearTimeout(id)
    }
    timersRef.current = []
  }

  useEffect(() => {
    return () => clearDemoTimers()
  }, [])

  const resetDemo = () => {
    clearDemoTimers()
    setPhase('idle')
    setFreshPct(68)
    setGreyPct(78)
    setRecoveredPct(26)
    setRecoveredDelta(0)
  }

  const runInteractiveDemo = () => {
    clearDemoTimers()
    setFreshPct(68)
    setGreyPct(78)
    setRecoveredPct(26)
    setRecoveredDelta(0)
    setPhase('scanning')

    const schedule = (ms: number, fn: () => void) => {
      const id = window.setTimeout(fn, ms)
      timersRef.current.push(id)
    }

    schedule(1800, () => {
      setPhase('safety_check')
    })
    schedule(3600, () => {
      setPhase('pumping')
    })
    schedule(5200, () => {
      setPhase('filtering')
      setGreyPct(64)
      setRecoveredPct(38)
      setRecoveredDelta(10)
    })
    schedule(6800, () => {
      setGreyPct(58)
      setRecoveredPct(46)
      setRecoveredDelta(20)
    })
    schedule(8400, () => {
      setPhase('complete')
    })
  }

  const isRunning = phase !== 'idle' && phase !== 'complete'
  const isScanning = phase === 'scanning' || phase === 'complete'
  const isEspActive = phase !== 'idle'
  const isPumpActive = phase === 'pumping' || phase === 'filtering'
  const isFiltering = phase === 'filtering'
  const isLeakClear = phase !== 'idle'
  const stepInfo = DEMO_STEPS[phase]

  return (
    <div className="space-y-6">
      {/* SECTION A: Interactive Hardware Architecture & Live Flow Demo */}
      <section
        aria-label="Interactive Hardware Architecture & Live Flow Demo"
        className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-sm"
      >
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-indigo-700">
                Interactive Hardware Architecture
              </span>
              <StatusBadge status="normal" label="Circular V2 Blueprint" />
            </div>
            <h1 className="mt-2 text-xl sm:text-2xl font-bold text-slate-900">
              How AquaLoop Works
            </h1>
            <p className="mt-1 text-sm text-slate-600 max-w-2xl">
              Explore our isolated 3-tank hardware loop, ESP32 safety interlocks, ultrasonic level
              sensing, and greywater filtration — then run the live animated demo below.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <AppButton
              variant="indigo"
              disabled={isRunning}
              onClick={runInteractiveDemo}
              className="shadow-sm"
            >
              <MaterialIcon
                name={isRunning ? 'autorenew' : 'play_arrow'}
                className={`text-[18px] ${isRunning ? 'animate-spin' : ''}`}
              />
              <span>{isRunning ? 'Demo Running…' : 'Run Interactive Demo'}</span>
            </AppButton>
            {phase !== 'idle' && (
              <AppButton variant="secondary" onClick={resetDemo}>
                Reset
              </AppButton>
            )}
          </div>
        </div>

        {/* Live Step-by-Step Status Popup at Top of Diagram */}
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
                  <span className="rounded-full bg-white/90 px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide text-slate-700 border border-slate-200">
                    Step {stepInfo.stepNumber} / 5
                  </span>
                )}
                <p className="text-sm sm:text-base font-bold">{stepInfo.popupText}</p>
              </div>
              <p className="mt-0.5 text-xs opacity-90">{stepInfo.subtext}</p>
            </div>
          </div>

          {recoveredDelta > 0 && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-300 bg-white px-3 py-1 text-xs font-bold text-emerald-800 tabular-nums shrink-0">
              <MaterialIcon name="savings" className="text-[16px] text-emerald-600" />
              +{recoveredDelta} L Recovered
            </span>
          )}
        </div>

        {/* Sleek Hardware Diagram Canvas */}
        <div className="mt-5 rounded-2xl border border-slate-200 bg-gradient-to-b from-slate-950 via-[#0E163B] to-[#0B1033] p-5 sm:p-6 text-white">
          {/* Top Row: 3 Realistic Tanks with Mounted Ultrasonic Sensors */}
          <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
            {/* Tank 1: Freshwater Tank (Isolated Drinking Reserve) */}
            <div className="flex flex-col items-center rounded-xl border border-sky-400/30 bg-white/5 p-4">
              {/* Ultrasonic Sensor Node */}
              <div
                className={`mb-3 inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-semibold transition-all ${
                  isScanning
                    ? 'border-sky-300 bg-sky-400/20 text-sky-200 ring-2 ring-sky-400/40'
                    : 'border-white/15 bg-white/5 text-slate-300'
                }`}
              >
                <MaterialIcon
                  name="sensors"
                  className={`text-[15px] ${isScanning ? 'animate-pulse text-sky-300' : ''}`}
                />
                <span>Ultrasonic Sensor #1</span>
              </div>

              {/* Realistic Vertical Tank Visual */}
              <div className="relative h-40 w-32 overflow-hidden rounded-2xl border-2 border-sky-300/60 bg-slate-900/90 shadow-inner">
                {/* Graduated markings */}
                <div className="pointer-events-none absolute inset-y-3 left-2 z-10 flex flex-col justify-between text-[9px] font-mono text-white/45">
                  <span>100%</span>
                  <span>50%</span>
                  <span>0%</span>
                </div>
                <div
                  style={{ height: `${freshPct}%` }}
                  className="water-surface-shimmer absolute inset-x-0 bottom-0 bg-gradient-to-t from-sky-700 via-sky-500 to-cyan-300 transition-all duration-1000 ease-out"
                />
                <div className="absolute inset-0 z-10 flex flex-col items-center justify-center text-center drop-shadow">
                  <span className="font-sans text-xl font-bold tabular-nums text-white">
                    {freshPct}%
                  </span>
                  <span className="text-[11px] font-semibold text-white/90 tabular-nums">
                    {freshPct} L / 100 L
                  </span>
                </div>
              </div>

              <h3 className="mt-3 text-sm font-bold text-white">Freshwater Tank</h3>
              <span className="mt-1 rounded-full border border-sky-400/40 bg-sky-500/15 px-2.5 py-0.5 text-[11px] font-medium text-sky-200">
                Potable · Strictly Isolated
              </span>
            </div>

            {/* Tank 2: Greywater Tank */}
            <div className="flex flex-col items-center rounded-xl border border-teal-400/30 bg-white/5 p-4">
              <div
                className={`mb-3 inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-semibold transition-all ${
                  isScanning
                    ? 'border-teal-300 bg-teal-400/20 text-teal-200 ring-2 ring-teal-400/40'
                    : 'border-white/15 bg-white/5 text-slate-300'
                }`}
              >
                <MaterialIcon
                  name="sensors"
                  className={`text-[15px] ${isScanning ? 'animate-pulse text-teal-300' : ''}`}
                />
                <span>Ultrasonic Sensor #2</span>
              </div>

              <div className="relative h-40 w-32 overflow-hidden rounded-2xl border-2 border-teal-300/60 bg-slate-900/90 shadow-inner">
                <div className="pointer-events-none absolute inset-y-3 left-2 z-10 flex flex-col justify-between text-[9px] font-mono text-white/45">
                  <span>100%</span>
                  <span>50%</span>
                  <span>0%</span>
                </div>
                <div
                  style={{ height: `${greyPct}%` }}
                  className="water-surface-shimmer absolute inset-x-0 bottom-0 bg-gradient-to-t from-slate-700 via-teal-600 to-teal-400 transition-all duration-1000 ease-out"
                />
                <div className="absolute inset-0 z-10 flex flex-col items-center justify-center text-center drop-shadow">
                  <span className="font-sans text-xl font-bold tabular-nums text-white">
                    {greyPct}%
                  </span>
                  <span className="text-[11px] font-semibold text-white/90 tabular-nums">
                    {greyPct} L / 100 L
                  </span>
                </div>
              </div>

              <h3 className="mt-3 text-sm font-bold text-white">Greywater Tank</h3>
              <span className="mt-1 rounded-full border border-teal-400/40 bg-teal-500/15 px-2.5 py-0.5 text-[11px] font-medium text-teal-200">
                Collection Source
              </span>
            </div>

            {/* Tank 3: Recovered Non-Potable Tank */}
            <div className="flex flex-col items-center rounded-xl border border-emerald-400/35 bg-white/5 p-4">
              <div
                className={`mb-3 inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-semibold transition-all ${
                  isScanning
                    ? 'border-emerald-300 bg-emerald-400/20 text-emerald-200 ring-2 ring-emerald-400/40'
                    : 'border-white/15 bg-white/5 text-slate-300'
                }`}
              >
                <MaterialIcon
                  name="sensors"
                  className={`text-[15px] ${isScanning ? 'animate-pulse text-emerald-300' : ''}`}
                />
                <span>Ultrasonic Sensor #3</span>
              </div>

              <div className="relative h-40 w-32 overflow-hidden rounded-2xl border-2 border-emerald-300/60 bg-slate-900/90 shadow-inner">
                <div className="pointer-events-none absolute inset-y-3 left-2 z-10 flex flex-col justify-between text-[9px] font-mono text-white/45">
                  <span>100%</span>
                  <span>50%</span>
                  <span>0%</span>
                </div>
                <div
                  style={{ height: `${recoveredPct}%` }}
                  className="water-surface-shimmer absolute inset-x-0 bottom-0 bg-gradient-to-t from-emerald-700 via-emerald-500 to-teal-300 transition-all duration-1000 ease-out"
                />
                <div className="absolute inset-0 z-10 flex flex-col items-center justify-center text-center drop-shadow">
                  <span className="font-sans text-xl font-bold tabular-nums text-white">
                    {recoveredPct}%
                  </span>
                  <span className="text-[11px] font-semibold text-white/90 tabular-nums">
                    {recoveredPct} L / 100 L
                  </span>
                </div>
              </div>

              <h3 className="mt-3 text-sm font-bold text-white">Recovered Non-Potable Tank</h3>
              <span className="mt-1 rounded-full border border-emerald-400/40 bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-medium text-emerald-200">
                Flushing &amp; Cooling Reuse
              </span>
            </div>
          </div>

          {/* Animated Pipe & Circular Transfer Pipeline (Greywater -> Recovery Pump -> Filtration Unit -> Recovered Tank) */}
          <div className="mt-5 rounded-xl border border-teal-400/25 bg-white/5 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-teal-200">
              <span className="font-semibold uppercase tracking-wider">
                Circular V2 Recovery Pipeline
              </span>
              <span className="text-slate-300">
                Greywater Tank → Recovery Pump → Filtration Unit → Recovered Tank
              </span>
            </div>

            <div className="mt-3 grid grid-cols-1 items-center gap-3 md:grid-cols-[1fr_auto_1fr_auto_1fr]">
              {/* Node: Recovery Pump */}
              <div
                className={`flex items-center gap-3 rounded-xl border p-3 transition-all ${
                  isPumpActive
                    ? 'border-sky-400 bg-sky-500/20 ring-2 ring-sky-400/40'
                    : 'border-white/15 bg-slate-900/70'
                }`}
              >
                <span
                  className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${
                    isPumpActive ? 'bg-sky-400 text-slate-950' : 'bg-white/10 text-sky-300'
                  }`}
                >
                  <MaterialIcon
                    name="settings"
                    className={`text-[22px] ${isPumpActive ? 'animate-spin' : ''}`}
                  />
                </span>
                <div className="min-w-0">
                  <p className="text-sm font-bold text-white">Recovery Pump</p>
                  <p className="text-xs text-slate-300">
                    {isPumpActive ? 'Active · Pumping' : 'Standby · Interlocked'}
                  </p>
                </div>
              </div>

              {/* Animated Pipe Segment 1 */}
              <div className="flex justify-center">
                <svg viewBox="0 0 84 24" className="h-6 w-20" aria-hidden="true">
                  <path d="M 4 12 L 72 12" stroke="#1e293b" strokeWidth="8" strokeLinecap="round" />
                  <path
                    d="M 4 12 L 72 12"
                    stroke={isPumpActive ? '#38bdf8' : '#475569'}
                    strokeWidth="3.5"
                    strokeLinecap="round"
                    className={isPumpActive ? 'circular-flow-dash-fast' : 'circular-flow-dash'}
                  />
                  <polygon
                    points="68,6 80,12 68,18"
                    fill={isPumpActive ? '#38bdf8' : '#64748b'}
                  />
                </svg>
              </div>

              {/* Node: Filtration Unit */}
              <div
                className={`flex items-center gap-3 rounded-xl border p-3 transition-all ${
                  isFiltering
                    ? 'border-emerald-400 bg-emerald-500/20 ring-2 ring-emerald-400/40'
                    : 'border-white/15 bg-slate-900/70'
                }`}
              >
                <span
                  className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${
                    isFiltering ? 'bg-emerald-400 text-slate-950' : 'bg-white/10 text-emerald-300'
                  }`}
                >
                  <MaterialIcon
                    name="filter_alt"
                    className={`text-[22px] ${isFiltering ? 'animate-pulse' : ''}`}
                  />
                </span>
                <div className="min-w-0">
                  <p className="text-sm font-bold text-white">Filtration Unit</p>
                  <p className="text-xs text-slate-300">
                    {isFiltering
                      ? 'Filtering Greywater…'
                      : phase === 'complete'
                        ? 'Complete (+20 L)'
                        : 'Multi-Stage Mesh & Carbon'}
                  </p>
                </div>
              </div>

              {/* Animated Pipe Segment 2 */}
              <div className="flex justify-center">
                <svg viewBox="0 0 84 24" className="h-6 w-20" aria-hidden="true">
                  <path d="M 4 12 L 72 12" stroke="#1e293b" strokeWidth="8" strokeLinecap="round" />
                  <path
                    d="M 4 12 L 72 12"
                    stroke={isFiltering || phase === 'complete' ? '#34d399' : '#475569'}
                    strokeWidth="3.5"
                    strokeLinecap="round"
                    className={
                      isFiltering
                        ? 'circular-flow-dash-fast'
                        : isPumpActive
                          ? 'circular-flow-dash'
                          : ''
                    }
                  />
                  <polygon
                    points="68,6 80,12 68,18"
                    fill={isFiltering || phase === 'complete' ? '#34d399' : '#64748b'}
                  />
                </svg>
              </div>

              {/* Output Pill */}
              <div
                className={`flex items-center gap-3 rounded-xl border p-3 transition-all ${
                  phase === 'complete'
                    ? 'border-emerald-400 bg-emerald-500/20'
                    : 'border-white/15 bg-slate-900/70'
                }`}
              >
                <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-emerald-500/20 text-emerald-300">
                  <MaterialIcon name="recycling" className="text-[22px]" />
                </span>
                <div className="min-w-0">
                  <p className="text-sm font-bold text-white">Verified Reuse</p>
                  <p className="text-xs text-emerald-200 tabular-nums">
                    {recoveredDelta > 0 ? `+${recoveredDelta} L Verified` : 'Awaiting Cycle'}
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* Bottom Hardware Electronics Deck: ESP32 Controller, Breadboard, Leak Sensor */}
          <div className="mt-4 grid grid-cols-1 gap-3.5 md:grid-cols-3">
            {/* ESP32 Controller */}
            <div
              className={`flex items-center gap-3 rounded-xl border p-3.5 transition-all ${
                isEspActive
                  ? 'border-indigo-400 bg-indigo-500/20 ring-1 ring-indigo-400/50'
                  : 'border-white/15 bg-white/5'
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
                  Local safety cutoffs · HTTPS telemetry to Cloud Run
                </p>
              </div>
            </div>

            {/* Breadboard */}
            <div
              className={`flex items-center gap-3 rounded-xl border p-3.5 transition-all ${
                isScanning || isPumpActive
                  ? 'border-amber-300/70 bg-amber-400/10'
                  : 'border-white/15 bg-white/5'
              }`}
            >
              <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-white/10 text-amber-300">
                <MaterialIcon name="developer_board" className="text-[22px]" />
              </span>
              <div className="min-w-0">
                <p className="text-sm font-bold text-white">Breadboard &amp; Relay Bus</p>
                <p className="text-xs text-slate-300">
                  Routes 3 ultrasonic signals, leak probe &amp; pump relay
                </p>
              </div>
            </div>

            {/* Leak Sensor */}
            <div
              className={`flex items-center gap-3 rounded-xl border p-3.5 transition-all ${
                isLeakClear
                  ? 'border-emerald-400/70 bg-emerald-500/15'
                  : 'border-white/15 bg-white/5'
              }`}
            >
              <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-emerald-500/20 text-emerald-300">
                <MaterialIcon name="verified_user" className="text-[22px]" />
              </span>
              <div className="min-w-0">
                <p className="text-sm font-bold text-white">Leak Sensor</p>
                <p className="text-xs text-emerald-200">
                  {isLeakClear ? 'All Clear · Dry (Instant Pump Lock Ready)' : 'Monitoring Manifold · Dry'}
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* SECTION B: Visual Step-by-Step App Guide & Provenance Reference */}
      <section
        aria-label="Visual Step-by-Step App Guide"
        className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-sm space-y-6"
      >
        <div className="border-b border-slate-100 pb-4">
          <span className="inline-flex items-center rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-emerald-700">
            30-Second Walkthrough
          </span>
          <h2 className="mt-2 text-xl font-bold text-slate-900">
            How to Use AquaLoop
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            A quick visual guide to every section of the console — designed for both hostel
            managers and residents.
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
                      <span className="text-[11px] font-bold uppercase tracking-wider text-indigo-700">
                        Step {item.step}
                      </span>
                      <h3 className="text-base font-bold text-slate-900">{item.title}</h3>
                    </div>
                  </div>
                  <StatusBadge
                    status={item.audience === 'Manager Only' ? 'warning' : 'normal'}
                    label={item.audience}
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
                <button
                  type="button"
                  onClick={() => navigate(item.path)}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-700 hover:text-indigo-900 cursor-pointer"
                >
                  <span>Open {item.title}</span>
                  <MaterialIcon name="arrow_forward" className="text-[15px]" />
                </button>
              </div>
            </div>
          ))}
        </div>

        {/* Reading & Safety Provenance Guide (migrated cleanly from the old popup modal) */}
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
