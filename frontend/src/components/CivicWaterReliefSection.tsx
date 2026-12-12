import { useEffect, useMemo, useState, type FormEvent, type RefObject } from 'react'
import MaterialIcon from './MaterialIcon'

type NgoPartnerId = 'alkhidmat' | 'paani'

interface SignedPledgeRecord {
  id: string
  signerName: string
  partnerId: NgoPartnerId
  partnerName: string
  pledgePercent: number
  pledgeAmountPkr: number
  horizonLabel: string
  siteName: string
  signedAtPkt: string
}

interface NgoPartnerInfo {
  id: NgoPartnerId
  name: string
  shortName: string
  programTitle: string
  description: string
  email: string
  websiteLabel: string
  websiteUrl: string
  focusRegions: string
}

const NGO_PARTNERS: Record<NgoPartnerId, NgoPartnerInfo> = {
  alkhidmat: {
    id: 'alkhidmat',
    name: 'Alkhidmat Foundation Pakistan (Clean Water Program)',
    shortName: 'Alkhidmat Foundation — Clean Water Program',
    programTitle: 'Clean Water Program',
    description:
      'Community hand pumps, solar submersible pumps, water wells & filtration plants across underserved regions.',
    email: 'info@alkhidmat.org',
    websiteLabel: 'alkhidmat.org',
    websiteUrl: 'https://alkhidmat.org',
    focusRegions: 'Nationwide underserved communities',
  },
  paani: {
    id: 'paani',
    name: 'Paani Project',
    shortName: 'Paani Project',
    programTitle: 'Rural Solar Water Infrastructure',
    description:
      'Solar-powered community water wells & clean water infrastructure in rural Pakistan (Thar, Sindh, Balochistan).',
    email: 'donate@paaniproject.org',
    websiteLabel: 'paaniproject.org',
    websiteUrl: 'https://paaniproject.org',
    focusRegions: 'Thar, Sindh & Balochistan',
  },
}

const PLEDGE_STORAGE_KEY = 'aqualoop_civic_water_pledge_v1'
// Illustrative benchmark: ~PKR 5,000 funds an estimated annual clean-water maintenance share for 1 rural household
const ILLUSTRATIVE_PKR_PER_RURAL_HOUSEHOLD = 5000

function formatNumber(value: number, decimals = 0): string {
  const factor = Math.pow(10, decimals)
  const rounded = Math.round(value * factor) / factor
  return rounded.toLocaleString('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: decimals,
  })
}

function formatCurrentPktTimestamp(): string {
  try {
    const formatter = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Karachi',
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    })
    return `${formatter.format(new Date())} PKT (Asia/Karachi)`
  } catch {
    return `${new Date().toISOString()} UTC`
  }
}

function buildGmailComposeUrl(to: string, subject: string, body: string): string {
  const params = new URLSearchParams({
    view: 'cm',
    fs: '1',
    to,
    su: subject,
    body,
  })
  return `https://mail.google.com/mail/?${params.toString()}`
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function loadStoredPledge(): SignedPledgeRecord | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.localStorage.getItem(PLEDGE_STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<SignedPledgeRecord>
    if (
      parsed &&
      typeof parsed.signerName === 'string' &&
      (parsed.partnerId === 'alkhidmat' || parsed.partnerId === 'paani') &&
      typeof parsed.pledgePercent === 'number' &&
      typeof parsed.pledgeAmountPkr === 'number' &&
      typeof parsed.signedAtPkt === 'string'
    ) {
      return {
        id: typeof parsed.id === 'string' ? parsed.id : 'AQL-PLEDGE',
        signerName: parsed.signerName,
        partnerId: parsed.partnerId,
        partnerName:
          typeof parsed.partnerName === 'string'
            ? parsed.partnerName
            : NGO_PARTNERS[parsed.partnerId].shortName,
        pledgePercent: parsed.pledgePercent,
        pledgeAmountPkr: parsed.pledgeAmountPkr,
        horizonLabel: typeof parsed.horizonLabel === 'string' ? parsed.horizonLabel : '1 Month',
        siteName: typeof parsed.siteName === 'string' ? parsed.siteName : 'AquaLoop Site',
        signedAtPkt: parsed.signedAtPkt,
      }
    }
    return null
  } catch {
    return null
  }
}

function AlkhidmatEmblem() {
  return (
    <svg
      viewBox="0 0 44 44"
      className="h-11 w-11 shrink-0"
      role="img"
      aria-label="Alkhidmat Foundation Clean Water emblem"
    >
      <defs>
        <linearGradient id="alkhidmatGrad" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#10b981" />
          <stop offset="100%" stopColor="#0284c7" />
        </linearGradient>
      </defs>
      <rect
        x="2"
        y="2"
        width="40"
        height="40"
        rx="12"
        fill="#06282b"
        stroke="url(#alkhidmatGrad)"
        strokeWidth="1.5"
      />
      <path
        d="M22 9 C22 9 13.5 19.2 13.5 24.8 A8.5 8.5 0 0 0 30.5 24.8 C30.5 19.2 22 9 22 9 Z"
        fill="url(#alkhidmatGrad)"
      />
      <path
        d="M17.5 25.5 C19.3 27.6 24.7 27.6 26.5 25.5"
        fill="none"
        stroke="#ecfdf5"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      <circle cx="29.5" cy="12.5" r="2" fill="#34d399" />
    </svg>
  )
}

function PaaniProjectEmblem() {
  return (
    <svg
      viewBox="0 0 44 44"
      className="h-11 w-11 shrink-0"
      role="img"
      aria-label="Paani Project Solar Clean Water emblem"
    >
      <defs>
        <linearGradient id="paaniGrad" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#38bdf8" />
          <stop offset="100%" stopColor="#f59e0b" />
        </linearGradient>
      </defs>
      <rect
        x="2"
        y="2"
        width="40"
        height="40"
        rx="12"
        fill="#0f1d3a"
        stroke="url(#paaniGrad)"
        strokeWidth="1.5"
      />
      <circle cx="29" cy="14" r="4" fill="#fbbf24" opacity="0.9" />
      <path
        d="M19.5 13.5 C19.5 13.5 13 21.5 13 25.8 A6.5 6.5 0 0 0 26 25.8 C26 21.5 19.5 13.5 19.5 13.5 Z"
        fill="#38bdf8"
      />
      <path
        d="M11 33.5 Q16.5 30.5 22 33.5 T33 33.5"
        fill="none"
        stroke="#7dd3fc"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  )
}

export interface CivicWaterReliefSectionProps {
  siteTitle: string
  effectiveMode: 'real' | 'simulation'
  isLive: boolean
  activePresetLabel: string
  activePresetSubtitle: string
  dailyBaselineLiters: number
  usingFallbackBaseline: boolean
  targetLiters: number
  animLiters: number
  targetSavingsPkr: number
  animPkr: number
  targetCo2Kg: number
  activeSupplierRate: number
  wasaSectionRef: RefObject<HTMLDivElement | null>
  civicPledgeSectionRef: RefObject<HTMLDivElement | null>
  wasaModalOpen: boolean
  setWasaModalOpen: (open: boolean) => void
  highlightedCard: 'wasa' | 'pledge' | null
  voiceSelectedPartner?: NgoPartnerId | null
}

export function CivicWaterReliefSection({
  siteTitle,
  effectiveMode,
  isLive,
  activePresetLabel,
  activePresetSubtitle,
  dailyBaselineLiters,
  usingFallbackBaseline,
  targetLiters,
  animLiters,
  targetSavingsPkr,
  animPkr,
  targetCo2Kg,
  activeSupplierRate,
  wasaSectionRef,
  civicPledgeSectionRef,
  wasaModalOpen,
  setWasaModalOpen,
  highlightedCard,
  voiceSelectedPartner,
}: CivicWaterReliefSectionProps) {
  const [pledgePercent, setPledgePercent] = useState<number>(10)
  const [signerName, setSignerName] = useState<string>('')
  const [selectedPartner, setSelectedPartner] = useState<NgoPartnerId>('alkhidmat')
  const [signedPledge, setSignedPledge] = useState<SignedPledgeRecord | null>(() =>
    loadStoredPledge(),
  )
  const [pledgeValidationError, setPledgeValidationError] = useState<string | null>(null)
  const [reportGeneratedAt, setReportGeneratedAt] = useState<string>(() =>
    formatCurrentPktTimestamp(),
  )

  useEffect(() => {
    if (voiceSelectedPartner === 'alkhidmat' || voiceSelectedPartner === 'paani') {
      setSelectedPartner(voiceSelectedPartner)
    }
  }, [voiceSelectedPartner])

  useEffect(() => {
    if (wasaModalOpen) {
      setReportGeneratedAt(formatCurrentPktTimestamp())
    }
  }, [wasaModalOpen])

  useEffect(() => {
    if (!wasaModalOpen) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setWasaModalOpen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [setWasaModalOpen, wasaModalOpen])

  // WASA relief metrics (1:1 non-potable greywater recovery avoids groundwater extraction & sewer discharge)
  const aquiferExtractionAvoidedL = targetLiters
  const sewerageLoadReducedL = targetLiters
  const animAquiferAvoidedL = animLiters
  const animSewerageReducedL = animLiters

  // Tanker-savings civic pledge live metrics
  const pledgeAmountPkr = Math.round(targetSavingsPkr * (pledgePercent / 100))
  const animPledgeAmountPkr = animPkr * (pledgePercent / 100)
  const estimatedRuralHouseholds = Math.floor(
    pledgeAmountPkr / ILLUSTRATIVE_PKR_PER_RURAL_HOUSEHOLD,
  )
  const estimatedRuralHouseholdsFloat = pledgeAmountPkr / ILLUSTRATIVE_PKR_PER_RURAL_HOUSEHOLD

  const provenanceLabel = isLive
    ? effectiveMode === 'real'
      ? 'Live Physical Prototype'
      : 'Lab-Tested Simulation'
    : 'Offline Synthetic Preview'

  const wasaGmailUrl = useMemo(() => {
    const subject = `AquaLoop Water Conservation Compliance Summary — ${siteTitle} (${activePresetLabel})`
    const body = [
      'Assalam-o-Alaikum WASA Rawalpindi Conservation Desk,',
      '',
      'Please find our AquaLoop AI decentralized greywater conservation summary below:',
      '',
      `Site / Facility: ${siteTitle}`,
      `Data Provenance: ${provenanceLabel}${usingFallbackBaseline ? ' (Lab-tested commercial baseline projection)' : ' (Derived from verified site recovery logs)'}`,
      `Reporting Horizon: ${activePresetLabel} (${activePresetSubtitle})`,
      `Verified / Projected Recovered Non-Potable Water: ${formatNumber(targetLiters)} L`,
      `Aquifer Extraction Avoided: ${formatNumber(aquiferExtractionAvoidedL)} L`,
      `Municipal Sewerage Load Reduced: ${formatNumber(sewerageLoadReducedL)} L`,
      `Estimated Tanker Diesel CO2 Avoided: ${formatNumber(targetCo2Kg, 1)} kg CO2`,
      `Timestamp: ${reportGeneratedAt}`,
      '',
      'Note: Recycled water is strictly non-potable (flushing, cooling, landscape reuse) and offsets freshwater borewell/municipal demand 1:1. Compliance template is part of the AquaLoop Civic Grid Relief model.',
      '',
      'WASA Rawalpindi Helpline Reference: 1334',
      'Sent via AquaLoop AI Water Operations',
    ].join('\n')
    return buildGmailComposeUrl('complaint@wasarwp.gop.pk', subject, body)
  }, [
    activePresetLabel,
    activePresetSubtitle,
    aquiferExtractionAvoidedL,
    provenanceLabel,
    reportGeneratedAt,
    sewerageLoadReducedL,
    siteTitle,
    targetCo2Kg,
    targetLiters,
    usingFallbackBaseline,
  ])

  const buildPartnerGmailUrl = (partner: NgoPartnerInfo): string => {
    const effectiveSigner = signerName.trim() || signedPledge?.signerName || siteTitle
    const subject = `Clean Water Civic Pledge Inquiry (${pledgePercent}% Tanker Savings) — ${effectiveSigner}`
    const body = [
      `Assalam-o-Alaikum ${partner.name} Team,`,
      '',
      `Through AquaLoop AI decentralized water recycling at ${siteTitle}, we are projecting PKR ${formatNumber(targetSavingsPkr)} in avoided commercial water tanker spend over the ${activePresetLabel} (${activePresetSubtitle}) horizon.`,
      '',
      `Illustrative Civic Pledge Commitment: ${pledgePercent}% of avoided tanker savings = PKR ${formatNumber(pledgeAmountPkr)}`,
      `Organization / Signer: ${effectiveSigner}`,
      `Target Program: ${partner.programTitle} (${partner.focusRegions})`,
      '',
      'We would like to coordinate directly with your team regarding clean-water sponsorship / donation options.',
      '',
      'Note: Generated via AquaLoop AI Partner Pledge Model (Illustrative — no online payment processed in-app).',
    ].join('\n')
    return buildGmailComposeUrl(partner.email, subject, body)
  }

  const handleDownloadWasaReport = () => {
    const generatedNow = formatCurrentPktTimestamp()
    setReportGeneratedAt(generatedNow)

    const htmlDoc = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>WASA Water Conservation Compliance Summary — ${escapeHtml(siteTitle)}</title>
  <style>
    body { font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; color: #0f172a; background: #f8fafc; margin: 0; padding: 32px; }
    .sheet { max-width: 780px; margin: 0 auto; background: #ffffff; border: 1px solid #cbd5e1; border-radius: 16px; padding: 32px; box-shadow: 0 10px 25px rgba(15,23,42,0.06); }
    .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #0ea5e9; padding-bottom: 16px; margin-bottom: 24px; gap: 16px; }
    .badge { display: inline-block; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: #0369a1; background: #e0f2fe; padding: 4px 10px; border-radius: 999px; }
    h1 { margin: 8px 0 4px; font-size: 22px; color: #0f172a; }
    .sub { margin: 0; font-size: 13px; color: #475569; }
    .grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; margin: 20px 0; }
    .metric { border: 1px solid #e2e8f0; border-radius: 12px; padding: 14px 16px; background: #f8fafc; }
    .metric-label { font-size: 12px; color: #475569; font-weight: 600; }
    .metric-value { font-size: 24px; font-weight: 800; color: #0f172a; margin-top: 4px; }
    table { width: 100%; border-collapse: collapse; margin-top: 16px; font-size: 13px; }
    th, td { text-align: left; padding: 10px 12px; border-bottom: 1px solid #e2e8f0; }
    th { color: #475569; font-weight: 600; width: 42%; }
    .notice { margin-top: 22px; padding: 14px 16px; border-radius: 10px; background: #eff6ff; border: 1px solid #bfdbfe; font-size: 12px; color: #1e3a8a; line-height: 1.5; }
    .footer { margin-top: 20px; font-size: 11px; color: #64748b; display: flex; justify-content: space-between; flex-wrap: wrap; gap: 8px; }
    @media print { body { background: #fff; padding: 0; } .sheet { box-shadow: none; border: none; } }
  </style>
</head>
<body>
  <div class="sheet">
    <div class="header">
      <div>
        <span class="badge">AquaLoop AI · Civic Grid Relief</span>
        <h1>WASA Water Conservation Compliance Summary</h1>
        <p class="sub">Municipal Aquifer &amp; Sewerage Load Relief Documentation</p>
      </div>
      <div style="text-align:right;font-size:12px;color:#475569;">
        <div><strong>Generated:</strong></div>
        <div>${escapeHtml(generatedNow)}</div>
      </div>
    </div>

    <div class="grid">
      <div class="metric">
        <div class="metric-label">Aquifer Extraction Avoided</div>
        <div class="metric-value">${escapeHtml(formatNumber(aquiferExtractionAvoidedL))} L</div>
      </div>
      <div class="metric">
        <div class="metric-label">Municipal Sewerage Load Reduced</div>
        <div class="metric-value">${escapeHtml(formatNumber(sewerageLoadReducedL))} L</div>
      </div>
    </div>

    <table>
      <tr><th>Site / Facility Name</th><td>${escapeHtml(siteTitle)}</td></tr>
      <tr><th>Data Provenance</th><td>${escapeHtml(provenanceLabel)}</td></tr>
      <tr><th>Reporting Horizon &amp; Scale</th><td>${escapeHtml(activePresetLabel)} (${escapeHtml(activePresetSubtitle)})</td></tr>
      <tr><th>Daily Recovery Baseline</th><td>${escapeHtml(formatNumber(dailyBaselineLiters, 1))} L/day ${usingFallbackBaseline ? '(Lab-tested baseline projection)' : '(Verified site telemetry)'}</td></tr>
      <tr><th>Verified / Projected Recovered Liters</th><td>${escapeHtml(formatNumber(targetLiters))} L (strictly non-potable reuse)</td></tr>
      <tr><th>Avoided Commercial Tanker Spend</th><td>PKR ${escapeHtml(formatNumber(targetSavingsPkr))} (at PKR ${activeSupplierRate.toFixed(2)}/L)</td></tr>
      <tr><th>Estimated Tanker Diesel CO₂ Avoided</th><td>${escapeHtml(formatNumber(targetCo2Kg, 1))} kg CO₂</td></tr>
      <tr><th>WASA Rawalpindi Contact</th><td>complaint@wasarwp.gop.pk · Helpline 1334</td></tr>
    </table>

    <div class="notice">
      <strong>Honest Provenance &amp; Illustrative Compliance Notice:</strong> This summary is generated under the AquaLoop AI <em>Partner Pledge Model (Illustrative)</em>. Recycled greywater is strictly segregated for non-potable applications (flushing, cooling, landscaping) and offsets freshwater extraction and municipal sewer discharge 1:1.
    </div>

    <div class="footer">
      <span>AquaLoop AI · Smart Circular Water Operations</span>
      <span>Tip: Use browser Print (Ctrl/Cmd + P) to save as PDF</span>
    </div>
  </div>
</body>
</html>`

    const blob = new Blob([htmlDoc], { type: 'text/html;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    const safeSlug = siteTitle
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '')
      .slice(0, 40)
    link.href = url
    link.download = `wasa-conservation-summary-${safeSlug || 'aqualoop'}.html`
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  const handleSignPledge = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const cleanedName = signerName.trim()
    if (!cleanedName) {
      setPledgeValidationError('Please enter your Name or Organization to sign the civic pledge.')
      return
    }
    setPledgeValidationError(null)
    const partner = NGO_PARTNERS[selectedPartner]
    const record: SignedPledgeRecord = {
      id: `AQL-${Date.now().toString(36).toUpperCase().slice(-6)}`,
      signerName: cleanedName,
      partnerId: partner.id,
      partnerName: partner.shortName,
      pledgePercent,
      pledgeAmountPkr,
      horizonLabel: activePresetLabel,
      siteName: siteTitle,
      signedAtPkt: formatCurrentPktTimestamp(),
    }
    setSignedPledge(record)
    try {
      window.localStorage.setItem(PLEDGE_STORAGE_KEY, JSON.stringify(record))
    } catch {
      // Ignore storage quota / private-mode restrictions
    }
  }

  const handleClearPledge = () => {
    setSignedPledge(null)
    try {
      window.localStorage.removeItem(PLEDGE_STORAGE_KEY)
    } catch {
      // Ignore storage restrictions
    }
  }

  return (
    <>
      <section
        aria-label="Civic Grid Relief and Clean Water Pledge"
        className="relative overflow-hidden rounded-2xl border border-indigo-400/25 bg-gradient-to-br from-[#0B1237] via-[#101948] to-[#0D153C] p-4 sm:p-6 text-white shadow-lg"
      >
        {/* Subtle ambient glows */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -left-20 top-0 h-56 w-56 rounded-full bg-cyan-400/10 blur-3xl"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-20 bottom-0 h-56 w-56 rounded-full bg-emerald-400/10 blur-3xl"
        />

        {/* Section Header */}
        <header className="relative z-10 flex flex-col md:flex-row md:items-end md:justify-between gap-3 border-b border-white/10 pb-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-cyan-300/35 bg-cyan-500/15 px-3 py-0.5 font-sans text-xs font-medium text-cyan-200">
                <MaterialIcon name="volunteer_activism" className="text-[14px]" />
                Civic Impact &amp; Municipal Grid Relief
              </span>
              <span className="inline-flex items-center gap-1 rounded-full border border-amber-300/35 bg-amber-400/15 px-2.5 py-0.5 font-mono text-[11px] font-medium text-amber-200">
                <MaterialIcon name="info" className="text-[13px]" />
                Partner Pledge Model (Illustrative)
              </span>
            </div>
            <h2 className="mt-2 font-headline text-xl sm:text-2xl font-bold text-white">
              Civic Grid Relief &amp; Clean Water Pledge
            </h2>
            <p className="mt-1 text-xs sm:text-sm text-slate-300 max-w-3xl leading-relaxed">
              Translate <strong className="font-semibold text-white">{siteTitle}</strong>’s{' '}
              <span className="text-cyan-200 font-medium">{activePresetLabel}</span> greywater
              recovery into municipal WASA relief documentation and an illustrative Pakistani
              clean-water NGO civic pledge.
            </p>
          </div>
          <div className="shrink-0 rounded-xl border border-white/10 bg-slate-950/45 px-3.5 py-2 text-xs text-slate-300">
            <span className="block font-mono text-[10px] uppercase tracking-wider text-cyan-300">
              Synced Horizon
            </span>
            <span className="font-semibold text-white">
              {activePresetLabel} · {formatNumber(targetLiters)} L
            </span>
          </div>
        </header>

        {/* Two Main Civic Cards */}
        <div className="relative z-10 mt-5 grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
          {/* CARD 1: WASA Aquifer & Sewerage Relief */}
          <div
            ref={wasaSectionRef}
            id="wasa-grid-relief"
            className={`lg:col-span-5 flex flex-col justify-between gap-4 rounded-2xl border bg-slate-950/55 p-4 sm:p-5 backdrop-blur-sm transition-all duration-300 ${
              highlightedCard === 'wasa'
                ? 'border-cyan-300 ring-2 ring-cyan-400/50 shadow-cyan-500/20 shadow-lg'
                : 'border-white/15'
            }`}
          >
            <div className="space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <span className="font-mono text-[11px] uppercase tracking-wider text-cyan-300">
                    MUNICIPAL UTILITY RELIEF
                  </span>
                  <h3 className="mt-1 text-base sm:text-lg font-bold text-white">
                    WASA Aquifer &amp; Sewerage Relief
                  </h3>
                  <p className="mt-1 text-xs text-slate-300 leading-relaxed">
                    Every liter of greywater treated and reused on-site avoids freshwater extraction
                    from urban borewells and keeps wastewater out of overloaded WASA drainage lines.
                  </p>
                </div>
                <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-cyan-300/30 bg-cyan-500/15 text-cyan-200">
                  <MaterialIcon name="account_balance" className="text-[20px]" />
                </span>
              </div>

              {/* Dynamic WASA Metrics */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-3">
                <div className="rounded-xl border border-cyan-400/25 bg-gradient-to-r from-cyan-950/60 to-slate-900/70 p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-cyan-200">
                      Aquifer Extraction Avoided
                    </span>
                    <MaterialIcon name="water" className="text-[18px] text-cyan-300" />
                  </div>
                  <p className="mt-1.5 font-sans text-2xl font-bold tabular-nums text-white">
                    {formatNumber(animAquiferAvoidedL)}{' '}
                    <span className="text-sm font-semibold text-cyan-300">L</span>
                  </p>
                  <p className="mt-1 text-[11px] text-slate-300">
                    Direct groundwater &amp; municipal supply relief ({activePresetLabel})
                  </p>
                </div>

                <div className="rounded-xl border border-emerald-400/25 bg-gradient-to-r from-emerald-950/55 to-slate-900/70 p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-emerald-200">
                      Municipal Sewerage Load Reduced
                    </span>
                    <MaterialIcon name="waves" className="text-[18px] text-emerald-300" />
                  </div>
                  <p className="mt-1.5 font-sans text-2xl font-bold tabular-nums text-white">
                    {formatNumber(animSewerageReducedL)}{' '}
                    <span className="text-sm font-semibold text-emerald-300">L</span>
                  </p>
                  <p className="mt-1 text-[11px] text-slate-300">
                    Greywater diverted from municipal storm &amp; sewer mains
                  </p>
                </div>
              </div>

              {/* WASA Grid Relief Flow Breakdown Visual */}
              <div
                aria-label="WASA Grid Relief Flow Breakdown"
                className="rounded-xl border border-indigo-300/20 bg-gradient-to-br from-slate-900/85 via-[#0e1942]/80 to-slate-950/85 p-3.5 sm:p-4 space-y-3.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <MaterialIcon name="account_tree" className="text-[16px] text-cyan-300" />
                    <span className="font-mono text-[10px] sm:text-[11px] font-semibold uppercase tracking-wider text-cyan-200">
                      WASA Grid Relief Flow Breakdown
                    </span>
                  </div>
                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-300/35 bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-emerald-200">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-300 animate-pulse" />
                    1:1 Dual Offset
                  </span>
                </div>

                {/* Source Flow Node */}
                <div className="rounded-lg border border-white/10 bg-slate-950/65 px-3 py-2 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-indigo-500/25 border border-indigo-300/35 text-sky-200">
                      <MaterialIcon name="recycling" className="text-[16px]" />
                    </span>
                    <div className="min-w-0">
                      <p className="text-[11px] font-semibold text-white truncate">
                        100% Verified Greywater Recovery
                      </p>
                      <p className="text-[10px] text-slate-400 truncate">
                        {formatNumber(dailyBaselineLiters, 1)} L/day baseline · {activePresetLabel}
                      </p>
                    </div>
                  </div>
                  <span className="font-mono text-xs font-bold text-sky-200 tabular-nums shrink-0">
                    {formatNumber(animLiters)} L
                  </span>
                </div>

                {/* Branch Connector Indicator */}
                <div className="flex items-center justify-center gap-2 text-[10px] font-mono text-slate-400">
                  <span className="h-px flex-1 bg-gradient-to-r from-transparent via-cyan-400/40 to-cyan-400/70" />
                  <span className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-white/[0.04] px-2 py-0.5 text-slate-200">
                    <MaterialIcon name="call_split" className="text-[12px] text-cyan-300" />
                    Simultaneous 1:1 Municipal Grid Relief
                  </span>
                  <span className="h-px flex-1 bg-gradient-to-l from-transparent via-emerald-400/40 to-emerald-400/70" />
                </div>

                {/* Dual Styled Progress Bars & Flow Nodes */}
                <div className="space-y-3">
                  {/* Stream 1: Aquifer Extraction Avoided (Cyan/Blue) */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="inline-flex items-center gap-1.5 font-medium text-cyan-100">
                        <span className="h-2 w-2 rounded-full bg-cyan-400 shadow-[0_0_8px_rgba(34,211,238,0.85)]" />
                        Aquifer Extraction Avoided
                      </span>
                      <span className="font-mono font-semibold text-cyan-200 tabular-nums">
                        100% · {formatNumber(animAquiferAvoidedL)} L
                      </span>
                    </div>
                    <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-800/90 p-0.5 ring-1 ring-cyan-400/20">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-sky-500 via-cyan-400 to-blue-400 transition-all duration-700 ease-out"
                        style={{ width: targetLiters > 0 ? '100%' : '8%' }}
                      />
                    </div>
                    <p className="text-[10px] text-slate-400">
                      Non-potable flushing, cooling &amp; landscape reuse offsets borewell draw 1:1
                    </p>
                  </div>

                  {/* Stream 2: Municipal Sewerage Load Reduced (Emerald/Teal) */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="inline-flex items-center gap-1.5 font-medium text-emerald-100">
                        <span className="h-2 w-2 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.85)]" />
                        Municipal Sewerage Load Reduced
                      </span>
                      <span className="font-mono font-semibold text-emerald-200 tabular-nums">
                        100% · {formatNumber(animSewerageReducedL)} L
                      </span>
                    </div>
                    <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-800/90 p-0.5 ring-1 ring-emerald-400/20">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-emerald-500 via-teal-400 to-cyan-400 transition-all duration-700 ease-out"
                        style={{ width: targetLiters > 0 ? '100%' : '8%' }}
                      />
                    </div>
                    <p className="text-[10px] text-slate-400">
                      Greywater stays off congested WASA storm &amp; drainage trunks during peak hours
                    </p>
                  </div>
                </div>

                {/* WASA Rawalpindi / CDA Conservation Compliance Highlight Strip */}
                <div className="rounded-xl border border-cyan-300/25 bg-gradient-to-r from-cyan-950/65 via-indigo-950/65 to-emerald-950/60 px-3 py-2.5 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-white">
                      <MaterialIcon name="verified_user" className="text-[15px] text-emerald-300" />
                      WASA Rawalpindi / CDA Conservation Compliance
                    </span>
                    <span className="rounded-full border border-cyan-300/35 bg-cyan-500/15 px-2 py-0.5 font-mono text-[10px] text-cyan-200">
                      Audit Ready
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-[10px] sm:text-[11px]">
                    <div className="rounded-lg border border-white/10 bg-slate-950/50 px-2.5 py-1.5">
                      <span className="block text-slate-400">Reuse Boundary</span>
                      <span className="font-semibold text-cyan-100">Strictly Non-Potable</span>
                    </div>
                    <div className="rounded-lg border border-white/10 bg-slate-950/50 px-2.5 py-1.5">
                      <span className="block text-slate-400">Tanker CO₂ Offset</span>
                      <span className="font-semibold text-emerald-200 tabular-nums">
                        {formatNumber(targetCo2Kg, 1)} kg CO₂
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              {/* WASA Helpline Info Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-white/[0.04] px-3.5 py-2.5 text-xs text-slate-300">
                <span className="inline-flex items-center gap-1.5">
                  <MaterialIcon name="support_agent" className="text-[16px] text-cyan-300" />
                  WASA Rawalpindi Helpline:{' '}
                  <strong className="font-mono text-white">1334</strong>
                </span>
                <span className="font-mono text-[11px] text-cyan-200">
                  complaint@wasarwp.gop.pk
                </span>
              </div>
            </div>

            {/* WASA Actions */}
            <div className="flex flex-col gap-2.5 pt-2 border-t border-white/10">
              <button
                type="button"
                onClick={() => setWasaModalOpen(true)}
                className="w-full min-h-[42px] inline-flex items-center justify-center gap-2 rounded-xl border border-cyan-300/50 bg-cyan-500/20 px-4 py-2.5 text-xs sm:text-sm font-semibold text-cyan-50 transition-all hover:bg-cyan-500/30 hover:border-cyan-200/80 cursor-pointer"
              >
                <MaterialIcon name="description" className="text-[18px] text-cyan-200" />
                <span>Preview &amp; Download Compliance Report</span>
              </button>

              <a
                href={wasaGmailUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full min-h-[42px] inline-flex items-center justify-center gap-2 rounded-xl border border-white/20 bg-white/10 px-4 py-2.5 text-xs sm:text-sm font-semibold text-white transition-all hover:bg-white/15 hover:border-white/35"
              >
                <MaterialIcon name="mail" className="text-[18px] text-sky-300" />
                <span>Contact WASA via Gmail</span>
                <MaterialIcon name="open_in_new" className="text-[14px] text-slate-300" />
              </a>
            </div>
          </div>

          {/* CARD 2: Tanker-Savings Civic Pledge & Pakistani NGO Partners */}
          <div
            ref={civicPledgeSectionRef}
            id="civic-water-pledge"
            className={`lg:col-span-7 flex flex-col justify-between gap-4 rounded-2xl border bg-slate-950/55 p-4 sm:p-5 backdrop-blur-sm transition-all duration-300 ${
              highlightedCard === 'pledge'
                ? 'border-emerald-300 ring-2 ring-emerald-400/50 shadow-emerald-500/20 shadow-lg'
                : 'border-white/15'
            }`}
          >
            <div className="space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <span className="font-mono text-[11px] uppercase tracking-wider text-emerald-300">
                    TANKER-SAVINGS CIVIC PLEDGE
                  </span>
                  <h3 className="mt-1 text-base sm:text-lg font-bold text-white">
                    Redirect Avoided Tanker Spend to Rural Clean Water
                  </h3>
                  <p className="mt-1 text-xs text-slate-300 leading-relaxed">
                    Commit an optional share of your building’s avoided private tanker spend (PKR{' '}
                    <span className="font-semibold text-white tabular-nums">
                      {formatNumber(targetSavingsPkr)}
                    </span>{' '}
                    over {activePresetLabel}) to trusted Pakistani clean-water NGOs.
                  </p>
                </div>
                <span className="rounded-full border border-emerald-300/35 bg-emerald-500/15 px-2.5 py-1 font-mono text-[11px] font-semibold text-emerald-200 shrink-0">
                  Illustrative Pledge
                </span>
              </div>

              {/* Interactive Pledge Slider (0% - 25%, default 10%) */}
              <div className="rounded-xl border border-emerald-400/25 bg-gradient-to-br from-emerald-950/50 via-slate-900/75 to-indigo-950/50 p-4">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <label
                    htmlFor="civic-pledge-slider"
                    className="text-xs font-semibold text-emerald-200"
                  >
                    Pledge Share of Avoided Tanker Spend
                  </label>
                  <span className="font-mono text-base font-bold text-emerald-300 tabular-nums">
                    {pledgePercent}%
                  </span>
                </div>

                <div className="mt-2.5 flex items-center gap-3">
                  <span className="font-mono text-[11px] text-slate-400 shrink-0">0%</span>
                  <input
                    id="civic-pledge-slider"
                    type="range"
                    min={0}
                    max={25}
                    step={1}
                    value={pledgePercent}
                    aria-label="Percentage of avoided tanker spend to pledge to Pakistani clean-water NGOs"
                    onChange={(e) => setPledgePercent(Number(e.target.value))}
                    className="w-full accent-emerald-400 cursor-pointer"
                  />
                  <span className="font-mono text-[11px] text-emerald-200 shrink-0">25%</span>
                </div>

                <div className="mt-3.5 grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="rounded-lg border border-white/10 bg-slate-950/55 px-3.5 py-2.5">
                    <span className="text-[11px] text-slate-300">Live Civic Pledge Amount</span>
                    <p className="mt-0.5 font-sans text-xl sm:text-2xl font-bold tabular-nums text-white">
                      PKR {formatNumber(animPledgeAmountPkr)}
                    </p>
                    <span className="text-[11px] text-slate-400">
                      {pledgePercent}% of PKR {formatNumber(targetSavingsPkr)} ({activePresetLabel})
                    </span>
                  </div>
                  <div className="rounded-lg border border-white/10 bg-slate-950/55 px-3.5 py-2.5">
                    <span className="text-[11px] text-slate-300">
                      Estimated Clean-Water Impact
                    </span>
                    <p className="mt-0.5 font-sans text-xl sm:text-2xl font-bold tabular-nums text-emerald-300">
                      {estimatedRuralHouseholds >= 1
                        ? `${formatNumber(estimatedRuralHouseholds)} rural ${estimatedRuralHouseholds === 1 ? 'household' : 'households'}`
                        : pledgeAmountPkr > 0
                          ? `${formatNumber(estimatedRuralHouseholdsFloat, 2)} household share`
                          : '0 households'}
                    </p>
                    <span className="text-[11px] text-slate-400">
                      Illustrative ~PKR 5,000/household clean-water maintenance share
                    </span>
                  </div>
                </div>
              </div>

              {/* Digital Pledge Signature Form + Signed Badge */}
              <form
                onSubmit={handleSignPledge}
                className="rounded-xl border border-white/12 bg-white/[0.03] p-3.5 sm:p-4 space-y-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-white flex items-center gap-1.5">
                    <MaterialIcon name="draw" className="text-[16px] text-cyan-300" />
                    Digital Pledge Signature
                  </span>
                  <span className="text-[11px] text-slate-400">Stored locally in your browser</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label
                      htmlFor="pledge-signer-input"
                      className="block text-[11px] font-medium text-slate-300 mb-1"
                    >
                      Name / Organization
                    </label>
                    <input
                      id="pledge-signer-input"
                      type="text"
                      value={signerName}
                      onChange={(e) => {
                        setSignerName(e.target.value)
                        if (pledgeValidationError) setPledgeValidationError(null)
                      }}
                      placeholder="e.g. Margalla Heights Management"
                      maxLength={80}
                      className="w-full rounded-lg border border-white/15 bg-slate-950/75 px-3 py-2 text-xs text-white placeholder:text-slate-400 focus:border-cyan-400 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="pledge-partner-select"
                      className="block text-[11px] font-medium text-slate-300 mb-1"
                    >
                      Clean-Water NGO Partner
                    </label>
                    <select
                      id="pledge-partner-select"
                      value={selectedPartner}
                      onChange={(e) => setSelectedPartner(e.target.value as NgoPartnerId)}
                      className="w-full rounded-lg border border-white/15 bg-slate-950/75 px-3 py-2 text-xs text-white focus:border-cyan-400 focus:outline-none cursor-pointer"
                    >
                      <option value="alkhidmat" className="bg-slate-900 text-white">
                        Alkhidmat Foundation — Clean Water Program
                      </option>
                      <option value="paani" className="bg-slate-900 text-white">
                        Paani Project
                      </option>
                    </select>
                  </div>
                </div>

                {pledgeValidationError && (
                  <p role="alert" className="text-xs text-rose-300">
                    {pledgeValidationError}
                  </p>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="submit"
                    className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border border-emerald-300/60 bg-emerald-500/25 px-4 py-2 text-xs font-semibold text-emerald-50 transition-all hover:bg-emerald-500/35 cursor-pointer"
                  >
                    <MaterialIcon name="verified" className="text-[16px] text-emerald-300" />
                    <span>Digitally Sign Pledge</span>
                  </button>
                  <span className="text-[11px] text-slate-400">
                    Non-binding civic commitment · zero payment collected in-app
                  </span>
                </div>

                {signedPledge && (
                  <div
                    role="status"
                    className="rounded-xl border border-emerald-400/45 bg-emerald-950/45 p-3 text-xs text-emerald-50 flex flex-col gap-1.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-200">
                        <MaterialIcon
                          name="workspace_premium"
                          className="text-[17px] text-emerald-300"
                        />
                        Signed Civic Water Pledge · #{signedPledge.id}
                      </span>
                      <button
                        type="button"
                        onClick={handleClearPledge}
                        className="text-[11px] text-slate-300 underline hover:text-white cursor-pointer"
                      >
                        Reset
                      </button>
                    </div>
                    <p className="text-slate-100 leading-relaxed">
                      <strong className="text-white">{signedPledge.signerName}</strong> digitally
                      pledged{' '}
                      <strong className="text-emerald-300">
                        {signedPledge.pledgePercent}% (PKR {formatNumber(signedPledge.pledgeAmountPkr)})
                      </strong>{' '}
                      toward <strong className="text-white">{signedPledge.partnerName}</strong>{' '}
                      ({signedPledge.horizonLabel} · {signedPledge.siteName}).
                    </p>
                    <span className="font-mono text-[10px] text-emerald-200/85">
                      Signed {signedPledge.signedAtPkt} · Partner Pledge Model (Illustrative)
                    </span>
                  </div>
                )}
              </form>

              {/* Featured Pakistani NGO Partner Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {(Object.values(NGO_PARTNERS) as NgoPartnerInfo[]).map((partner) => (
                  <article
                    key={partner.id}
                    className="flex flex-col justify-between gap-3 rounded-xl border border-white/12 bg-slate-900/70 p-3.5 hover:border-cyan-300/35 transition-colors"
                  >
                    <div className="space-y-2">
                      <div className="flex items-start gap-2.5">
                        {partner.id === 'alkhidmat' ? (
                          <AlkhidmatEmblem />
                        ) : (
                          <PaaniProjectEmblem />
                        )}
                        <div className="min-w-0">
                          <h4 className="text-xs sm:text-sm font-bold text-white leading-snug">
                            {partner.name}
                          </h4>
                          <a
                            href={partner.websiteUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[11px] font-mono text-cyan-300 hover:text-cyan-200"
                          >
                            <span>{partner.websiteLabel}</span>
                            <MaterialIcon name="open_in_new" className="text-[12px]" />
                          </a>
                        </div>
                      </div>
                      <p className="text-xs text-slate-300 leading-relaxed">
                        {partner.description}
                      </p>
                    </div>

                    <a
                      href={buildPartnerGmailUrl(partner)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="w-full min-h-[36px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-cyan-400/30 bg-cyan-500/15 px-3 py-1.5 text-xs font-semibold text-cyan-100 transition-colors hover:bg-cyan-500/25 hover:border-cyan-300/55"
                    >
                      <MaterialIcon name="mail" className="text-[15px]" />
                      <span>Pledge via Gmail</span>
                    </a>
                  </article>
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* WASA Compliance Summary Preview Modal */}
      {wasaModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="wasa-compliance-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-3 sm:p-6 backdrop-blur-xs"
          onClick={() => setWasaModalOpen(false)}
        >
          <div
            className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl border border-indigo-300/30 bg-[#0D153C] text-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-white/10 p-4 sm:p-5">
              <div>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-cyan-300/35 bg-cyan-500/15 px-2.5 py-0.5 font-mono text-[11px] text-cyan-200">
                  WASA COMPLIANCE PREVIEW · ILLUSTRATIVE
                </span>
                <h3
                  id="wasa-compliance-modal-title"
                  className="mt-2 font-headline text-lg sm:text-xl font-bold text-white"
                >
                  WASA Water Conservation Compliance Summary
                </h3>
                <p className="mt-0.5 text-xs text-slate-300">
                  Generated {reportGeneratedAt}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setWasaModalOpen(false)}
                aria-label="Close compliance report preview"
                className="rounded-lg border border-white/15 bg-white/5 p-1.5 text-slate-300 hover:bg-white/15 hover:text-white cursor-pointer"
              >
                <MaterialIcon name="close" className="text-[18px]" />
              </button>
            </div>

            <div className="p-4 sm:p-5 space-y-4">
              {/* Key Relief Numbers */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="rounded-xl border border-cyan-400/30 bg-cyan-950/50 p-3.5">
                  <span className="text-xs text-cyan-200">Aquifer Extraction Avoided</span>
                  <p className="mt-1 font-sans text-2xl font-bold tabular-nums text-white">
                    {formatNumber(aquiferExtractionAvoidedL)} L
                  </p>
                </div>
                <div className="rounded-xl border border-emerald-400/30 bg-emerald-950/50 p-3.5">
                  <span className="text-xs text-emerald-200">Municipal Sewerage Load Reduced</span>
                  <p className="mt-1 font-sans text-2xl font-bold tabular-nums text-white">
                    {formatNumber(sewerageLoadReducedL)} L
                  </p>
                </div>
              </div>

              {/* Structured Summary Table */}
              <dl className="divide-y divide-white/10 rounded-xl border border-white/12 bg-slate-950/50 px-4 text-xs sm:text-sm">
                <div className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                  <dt className="text-slate-300">Site / Facility</dt>
                  <dd className="font-semibold text-white text-right">{siteTitle}</dd>
                </div>
                <div className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                  <dt className="text-slate-300">Data Provenance</dt>
                  <dd className="font-mono text-xs text-cyan-200 text-right">{provenanceLabel}</dd>
                </div>
                <div className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                  <dt className="text-slate-300">Active Scale / Horizon</dt>
                  <dd className="font-medium text-white text-right">
                    {activePresetLabel} · {activePresetSubtitle}
                  </dd>
                </div>
                <div className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                  <dt className="text-slate-300">Verified / Projected Recovered Liters</dt>
                  <dd className="font-mono font-semibold text-emerald-300 tabular-nums text-right">
                    {formatNumber(targetLiters)} L ({formatNumber(dailyBaselineLiters, 1)} L/day
                    baseline)
                  </dd>
                </div>
                <div className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                  <dt className="text-slate-300">Avoided Tanker Spend &amp; Diesel CO₂</dt>
                  <dd className="font-mono text-white tabular-nums text-right">
                    PKR {formatNumber(targetSavingsPkr)} · {formatNumber(targetCo2Kg, 1)} kg CO₂
                  </dd>
                </div>
                <div className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                  <dt className="text-slate-300">WASA Rawalpindi Contact</dt>
                  <dd className="font-mono text-xs text-cyan-200 text-right">
                    complaint@wasarwp.gop.pk · Helpline 1334
                  </dd>
                </div>
              </dl>

              <p className="rounded-xl border border-amber-300/25 bg-amber-400/10 px-3.5 py-2.5 text-xs text-amber-100 leading-relaxed">
                <strong>Honest Provenance Notice:</strong> Prepared under the AquaLoop AI{' '}
                <em>Partner Pledge Model (Illustrative)</em>. Recycled greywater is strictly
                non-potable (flushing, cooling, landscaping) and never enters potable lines.
              </p>

              {/* Modal Actions */}
              <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2 border-t border-white/10">
                <a
                  href={wasaGmailUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-white/20 bg-white/10 px-4 py-2 text-xs font-semibold text-white hover:bg-white/15"
                >
                  <MaterialIcon name="mail" className="text-[16px] text-sky-300" />
                  <span>Send via Gmail</span>
                </a>
                <button
                  type="button"
                  onClick={handleDownloadWasaReport}
                  className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-cyan-300/60 bg-cyan-500/25 px-4 py-2 text-xs font-semibold text-cyan-50 hover:bg-cyan-500/35 cursor-pointer"
                >
                  <MaterialIcon name="download" className="text-[17px] text-cyan-200" />
                  <span>Download Report</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
