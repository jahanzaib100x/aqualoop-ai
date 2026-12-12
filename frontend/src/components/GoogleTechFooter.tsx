import type { ComponentType } from 'react'
import MaterialIcon from './MaterialIcon'

interface GoogleTechFooterProps {
  compact?: boolean
}

function GeminiLogo() {
  return (
    <svg className="h-5 w-5 shrink-0" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="gemini-sparkle-grad" x1="2" y1="2" x2="22" y2="22" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#4285F4" />
          <stop offset="50%" stopColor="#8E6BFF" />
          <stop offset="100%" stopColor="#34A853" />
        </linearGradient>
      </defs>
      <path
        d="M12 2C12.9 7.2 16.8 11.1 22 12C16.8 12.9 12.9 16.8 12 22C11.1 16.8 7.2 12.9 2 12C7.2 11.1 11.1 7.2 12 2Z"
        fill="url(#gemini-sparkle-grad)"
      />
    </svg>
  )
}

function VertexAiLogo() {
  return (
    <svg className="h-5 w-5 shrink-0" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M12 3L4.5 18.5H9.2L12 12.4L14.8 18.5H19.5L12 3Z" fill="#4285F4" />
      <circle cx="12" cy="18.5" r="2.2" fill="#7AD3FF" />
      <circle cx="12" cy="4.2" r="1.8" fill="#A8C7FA" />
    </svg>
  )
}

function GoogleCloudLogo() {
  return (
    <svg className="h-5 w-5 shrink-0" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M16.5 9.2A5.5 5.5 0 0 0 6.2 7.8"
        stroke="#EA4335"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      <path
        d="M6.2 7.8A4.2 4.2 0 0 0 6.5 16H11"
        stroke="#4285F4"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      <path
        d="M11 16H17.2A3.6 3.6 0 0 0 20.6 11.8"
        stroke="#34A853"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      <path
        d="M20.6 11.8A3.6 3.6 0 0 0 16.5 9.2"
        stroke="#FBBC05"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
    </svg>
  )
}

function GmailWorkspaceLogo() {
  return (
    <svg className="h-5 w-5 shrink-0" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M3.5 7.5V17.5C3.5 18.3 4.2 19 5 19H7V11.3L12 15L17 11.3V19H19C19.8 19 20.5 18.3 20.5 17.5V7.5"
        stroke="#4285F4"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M3.5 7.5C3.5 6.4 4.8 5.8 5.7 6.5L12 11.2L18.3 6.5C19.2 5.8 20.5 6.4 20.5 7.5"
        stroke="#EA4335"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M17 11.3V19" stroke="#34A853" strokeWidth="2.2" strokeLinecap="round" />
      <path d="M20.5 7.5V11" stroke="#FBBC05" strokeWidth="2.2" strokeLinecap="round" />
    </svg>
  )
}

function WebSpeechVoiceLogo() {
  return (
    <svg className="h-5 w-5 shrink-0" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="9" y="3.5" width="6" height="10.5" rx="3" fill="#4285F4" />
      <path
        d="M6 11.5A6 6 0 0 0 18 11.5"
        stroke="#34A853"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <path d="M12 17.5V20.5M9 20.5H15" stroke="#FBBC05" strokeWidth="2" strokeLinecap="round" />
      <path d="M4.2 8.5V12.5M19.8 8.5V12.5" stroke="#EA4335" strokeWidth="2" strokeLinecap="round" />
    </svg>
  )
}

function PwaLogo() {
  return (
    <svg className="h-5 w-5 shrink-0" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="3" y="4.5" width="13" height="10.5" rx="2" stroke="#4285F4" strokeWidth="2" />
      <rect x="13.5" y="9.5" width="7.5" height="10.5" rx="1.8" fill="#0f172a" stroke="#34A853" strokeWidth="2" />
      <path d="M6.5 18H11" stroke="#FBBC05" strokeWidth="2" strokeLinecap="round" />
      <circle cx="17.25" cy="17.5" r="1" fill="#7AD3FF" />
    </svg>
  )
}

function GdgBracketLogo() {
  return (
    <svg className="h-4 w-7 shrink-0" viewBox="0 0 36 20" fill="none" aria-hidden="true">
      <path d="M13 3L5 10" stroke="#4285F4" strokeWidth="3.2" strokeLinecap="round" />
      <path d="M5 10L13 17" stroke="#EA4335" strokeWidth="3.2" strokeLinecap="round" />
      <path d="M23 3L31 10" stroke="#FBBC05" strokeWidth="3.2" strokeLinecap="round" />
      <path d="M31 10L23 17" stroke="#34A853" strokeWidth="3.2" strokeLinecap="round" />
    </svg>
  )
}

function LinkedInIcon() {
  return (
    <svg className="h-3.5 w-3.5 shrink-0" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M19 3A2 2 0 0 1 21 5V19A2 2 0 0 1 19 21H5A2 2 0 0 1 3 19V5A2 2 0 0 1 5 3H19ZM8.34 17.34V9.85H5.85V17.34H8.34ZM7.1 8.83A1.44 1.44 0 1 0 7.1 5.95A1.44 1.44 0 0 0 7.1 8.83ZM18.15 17.34V13.23C18.15 11.03 16.98 9.65 15.13 9.65C13.74 9.65 13.12 10.41 12.78 10.95V9.85H10.3C10.33 10.57 10.3 17.34 10.3 17.34H12.78V13.16C12.78 12.93 12.8 12.71 12.87 12.55C13.05 12.1 13.46 11.64 14.15 11.64C15.05 11.64 15.66 12.32 15.66 13.32V17.34H18.15Z" />
    </svg>
  )
}

function InstagramIcon() {
  return (
    <svg className="h-3.5 w-3.5 shrink-0" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="3" y="3" width="18" height="18" rx="5" stroke="currentColor" strokeWidth="2" />
      <circle cx="12" cy="12" r="4" stroke="currentColor" strokeWidth="2" />
      <circle cx="17.5" cy="6.5" r="1.2" fill="currentColor" />
    </svg>
  )
}

interface GoogleTechShowcaseItem {
  name: string
  description: string
  href: string
  Icon: ComponentType
  accentClass: string
}

const GOOGLE_TECH_ITEMS: readonly GoogleTechShowcaseItem[] = [
  {
    name: 'Gemini 3.1 Flash-Lite',
    description: 'Multimodal voice-to-action reasoning & real-time tool calling',
    href: 'https://ai.google.dev',
    Icon: GeminiLogo,
    accentClass: 'hover:border-sky-400/60 hover:bg-sky-500/[0.07]',
  },
  {
    name: 'Vertex AI',
    description: 'Enterprise generative AI model hosting & low-latency inference',
    href: 'https://cloud.google.com/vertex-ai',
    Icon: VertexAiLogo,
    accentClass: 'hover:border-indigo-400/60 hover:bg-indigo-500/[0.07]',
  },
  {
    name: 'Google Cloud Platform (GCP)',
    description: 'Scalable cloud architecture, container runtime & deployment infrastructure',
    href: 'https://cloud.google.com',
    Icon: GoogleCloudLogo,
    accentClass: 'hover:border-emerald-400/60 hover:bg-emerald-500/[0.07]',
  },
  {
    name: 'Google Gmail & Workspace',
    description: 'Automated WASA conservation reporting & NGO partner outreach',
    href: 'https://workspace.google.com/products/gmail',
    Icon: GmailWorkspaceLogo,
    accentClass: 'hover:border-rose-400/60 hover:bg-rose-500/[0.07]',
  },
  {
    name: 'Google Web Speech & Voice AI',
    description: 'Hands-free voice capture & spoken operational telemetry',
    href: 'https://developer.chrome.com/docs/capabilities/web-apis',
    Icon: WebSpeechVoiceLogo,
    accentClass: 'hover:border-amber-400/60 hover:bg-amber-500/[0.07]',
  },
  {
    name: 'Google Progressive Web App (PWA)',
    description: 'Installable cross-device mobile & desktop field experience',
    href: 'https://web.dev/explore/progressive-web-apps',
    Icon: PwaLogo,
    accentClass: 'hover:border-cyan-400/60 hover:bg-cyan-500/[0.07]',
  },
]

const GDGOC_IST_URL =
  'https://gdg.community.dev/gdg-on-campus-institute-of-space-technology-islamabad-pakistan/'
const GDGOC_IST_LINKEDIN_URL = 'https://www.linkedin.com/company/gdgoc-ist/'
const GDGOC_IST_INSTAGRAM_URL = 'https://www.instagram.com/gdgoc_ist?gwpx=c2dxemszNnF1M2Zl'

export function GoogleTechFooter({ compact = false }: GoogleTechFooterProps) {
  return (
    <section
      aria-label="Built with Google Technologies"
      className={`w-full rounded-xl border border-card-border bg-shell-bg/85 ${
        compact ? 'p-3.5 sm:p-4' : 'p-4 sm:p-5'
      }`}
    >
      <div className="flex flex-col gap-4">
        {/* Header Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-card-border/70 pb-3">
          <div className="flex items-center gap-2 min-w-0">
            <span className="inline-flex h-2 w-2 rounded-full bg-[#4285F4]" aria-hidden="true" />
            <h2 className="font-headline text-sm sm:text-base font-bold text-ink-primary">
              Built with Google Technologies
            </h2>
          </div>
          <span className="font-mono text-[11px] text-ink-muted">
            6 Core Google Stack Pillars
          </span>
        </div>

        {/* Balanced 6-Item Symmetric Grid (3x2 desktop, 2x3 tablet, 1x6 mobile) */}
        <div
          className={`grid gap-2.5 sm:gap-3 ${
            compact
              ? 'grid-cols-1 sm:grid-cols-2'
              : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3'
          }`}
        >
          {GOOGLE_TECH_ITEMS.map(({ name, description, href, Icon, accentClass }) => (
            <a
              key={name}
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className={`group flex items-start gap-3 rounded-xl border border-card-border bg-card-bg/85 p-3 sm:p-3.5 text-left transition-all duration-150 focus:outline-none focus:ring-2 focus:ring-status-cyan/60 ${accentClass}`}
            >
              <span className="mt-0.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-card-border/90 bg-shell-bg/90 shadow-inner">
                <Icon />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-1.5">
                  <span className="font-title text-xs sm:text-sm font-semibold text-ink-primary group-hover:text-white leading-snug">
                    {name}
                  </span>
                  <MaterialIcon
                    name="open_in_new"
                    className="text-[14px] text-ink-muted shrink-0 transition-transform duration-150 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-status-cyan"
                  />
                </div>
                <p className="mt-1 font-body text-[11px] sm:text-xs leading-relaxed text-ink-secondary">
                  {description}
                </p>
              </div>
            </a>
          ))}
        </div>

        {/* Community Attribution Strip */}
        <div className="flex flex-wrap items-center justify-center sm:justify-between gap-2.5 border-t border-card-border/70 pt-3 text-xs text-ink-secondary">
          <a
            href={GDGOC_IST_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-2 font-medium text-ink-primary transition-colors hover:text-white group"
          >
            <GdgBracketLogo />
            <span>
              An initiative by{' '}
              <span className="text-cta-surface underline decoration-cta-surface/35 underline-offset-2 transition-colors group-hover:text-white group-hover:decoration-status-cyan">
                Google Developer Groups on Campus — IST
              </span>
            </span>
          </a>

          <div className="inline-flex items-center gap-1.5">
            <a
              href={GDGOC_IST_LINKEDIN_URL}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="GDGoC IST on LinkedIn"
              title="GDGoC IST on LinkedIn"
              className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-card-border bg-card-bg/90 text-ink-secondary transition-all duration-150 hover:border-sky-400/55 hover:bg-sky-500/15 hover:text-sky-200 focus:outline-none focus:ring-1 focus:ring-sky-400/60"
            >
              <LinkedInIcon />
            </a>
            <a
              href={GDGOC_IST_INSTAGRAM_URL}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="GDGoC IST on Instagram"
              title="GDGoC IST on Instagram"
              className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-card-border bg-card-bg/90 text-ink-secondary transition-all duration-150 hover:border-pink-400/55 hover:bg-pink-500/15 hover:text-pink-200 focus:outline-none focus:ring-1 focus:ring-pink-400/60"
            >
              <InstagramIcon />
            </a>
          </div>
        </div>
      </div>
    </section>
  )
}
