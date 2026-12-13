import type { ComponentType } from 'react'
import MaterialIcon from './MaterialIcon'
import { TelemetryCalibrationControl } from './TelemetryCalibrationControl'

interface GoogleTechFooterProps {
  compact?: boolean
}

function GoogleAdkLogo() {
  return (
    <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="adk-core-grad" x1="4" y1="4" x2="20" y2="20" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#4285F4" />
          <stop offset="55%" stopColor="#7AD3FF" />
          <stop offset="100%" stopColor="#34A853" />
        </linearGradient>
      </defs>
      <path
        d="M12 6.5V9.2M12 14.8V17.5M6.5 12H9.2M14.8 12H17.5"
        stroke="#7AD3FF"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeOpacity="0.85"
      />
      <circle cx="12" cy="4.5" r="2" fill="#4285F4" />
      <circle cx="19.5" cy="12" r="2" fill="#FBBC05" />
      <circle cx="12" cy="19.5" r="2" fill="#34A853" />
      <circle cx="4.5" cy="12" r="2" fill="#EA4335" />
      <path
        d="M12 8.2C12.45 10.3 13.7 11.55 15.8 12C13.7 12.45 12.45 13.7 12 15.8C11.55 13.7 10.3 12.45 8.2 12C10.3 11.55 11.55 10.3 12 8.2Z"
        fill="url(#adk-core-grad)"
      />
    </svg>
  )
}

function VertexAiLogo() {
  return (
    <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M12 3L4.5 18.5H9.2L12 12.4L14.8 18.5H19.5L12 3Z" fill="#4285F4" />
      <circle cx="12" cy="18.5" r="2.2" fill="#7AD3FF" />
      <circle cx="12" cy="4.2" r="1.8" fill="#A8C7FA" />
    </svg>
  )
}

function GoogleCloudLogo() {
  return (
    <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" fill="none" aria-hidden="true">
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

function WebSpeechVoiceLogo() {
  return (
    <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" fill="none" aria-hidden="true">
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

function GoogleStitchLogo() {
  return (
    <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="3" y="4" width="7.5" height="7.5" rx="2" fill="#4285F4" />
      <rect x="13.5" y="4" width="7.5" height="7.5" rx="2" fill="#FBBC05" />
      <rect x="3" y="13.5" width="7.5" height="7.5" rx="2" fill="#34A853" />
      <path
        d="M14 17.25H20.5M17.25 14V20.5"
        stroke="#EA4335"
        strokeWidth="2.2"
        strokeLinecap="round"
      />
    </svg>
  )
}

function AntigravityIdeLogo() {
  return (
    <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="agy-orbit-grad" x1="3" y1="3" x2="21" y2="21" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#7AD3FF" />
          <stop offset="55%" stopColor="#4B5CFA" />
          <stop offset="100%" stopColor="#C084FC" />
        </linearGradient>
      </defs>
      <path
        d="M12 3.5L5.2 19.5H8.6L10.1 15.8H13.9L15.4 19.5H18.8L12 3.5ZM11.1 13.1L12 10.6L12.9 13.1H11.1Z"
        fill="url(#agy-orbit-grad)"
      />
      <ellipse
        cx="12"
        cy="13.5"
        rx="9.5"
        ry="3.2"
        transform="rotate(-14 12 13.5)"
        stroke="#7AD3FF"
        strokeWidth="1.2"
        strokeOpacity="0.85"
      />
    </svg>
  )
}

function GmailWorkspaceLogo() {
  return (
    <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" fill="none" aria-hidden="true">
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

function GeminiLogo() {
  return (
    <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" fill="none" aria-hidden="true">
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

function CloudIamLogo() {
  return (
    <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M12 2.8L4.8 5.8V11.6C4.8 16.1 7.9 20.1 12 21.4C16.1 20.1 19.2 16.1 19.2 11.6V5.8L12 2.8Z"
        stroke="#4285F4"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <path
        d="M9.2 12.2L11.2 14.2L15.2 10.2"
        stroke="#34A853"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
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

interface GoogleTechItem {
  name: string
  href: string
  Icon: ComponentType
  featured?: boolean
}

const GOOGLE_TECH_ITEMS: readonly GoogleTechItem[] = [
  {
    name: 'Google ADK',
    href: 'https://google.github.io/adk-docs/',
    Icon: GoogleAdkLogo,
    featured: true,
  },
  {
    name: 'Vertex AI (API Auth)',
    href: 'https://cloud.google.com/vertex-ai',
    Icon: VertexAiLogo,
  },
  {
    name: 'Google Cloud',
    href: 'https://cloud.google.com/',
    Icon: GoogleCloudLogo,
  },
  {
    name: 'Google Speech / Voice',
    href: 'https://developer.chrome.com/blog/web-apps-that-talk-introduction-to-the-speech-synthesis-api',
    Icon: WebSpeechVoiceLogo,
  },
  {
    name: 'Google Stitch',
    href: 'https://stitch.withgoogle.com/',
    Icon: GoogleStitchLogo,
  },
  {
    name: 'Antigravity IDE',
    href: 'https://antigravity.google/',
    Icon: AntigravityIdeLogo,
  },
  {
    name: 'Gmail (Google Workspace)',
    href: 'https://workspace.google.com/products/gmail',
    Icon: GmailWorkspaceLogo,
  },
  {
    name: 'Google AI Studio / Gemini Models',
    href: 'https://ai.google.dev/',
    Icon: GeminiLogo,
  },
  {
    name: 'Cloud IAM & Secret Redaction',
    href: 'https://cloud.google.com/iam',
    Icon: CloudIamLogo,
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
      className={`w-full max-w-full overflow-x-hidden rounded-xl border border-card-border bg-shell-bg/85 ${
        compact ? 'px-3.5 py-3' : 'px-4 py-3.5 sm:px-5 sm:py-4'
      }`}
    >
      <div className="flex flex-col gap-3">
        {/* Compact Strip Header */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="inline-flex h-1.5 w-1.5 rounded-full bg-[#4285F4]" aria-hidden="true" />
            <span className="font-sans text-xs font-semibold tracking-normal text-ink-secondary">
              Built with Google Technologies
            </span>
          </div>
          <span className="font-mono text-[11px] text-ink-muted">9 Core Integrations</span>
        </div>

        {/* Sleek Compact 9-Item Mini-Tile Grid (~44-48px tall) */}
        <div
          className={`grid gap-2 ${
            compact
              ? 'grid-cols-1 sm:grid-cols-2'
              : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3'
          }`}
        >
          {GOOGLE_TECH_ITEMS.map(({ name, href, Icon, featured }) => (
            <a
              key={name}
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className={`group flex min-h-[44px] min-w-0 items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left transition-colors duration-150 focus:outline-none focus-visible:ring-1 focus-visible:ring-status-cyan/70 ${
                featured
                  ? 'border-sky-400/40 bg-gradient-to-r from-[#1a265f] to-[#172052] text-white hover:border-sky-300/70'
                  : 'border-card-border/90 bg-card-bg/80 text-ink-primary hover:border-status-cyan/45 hover:bg-card-elevated/90 hover:text-white'
              }`}
            >
              <span className="flex items-center gap-2.5 min-w-0 flex-1">
                <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-white/10 bg-shell-bg/85">
                  <Icon />
                </span>
                <span className="font-sans text-xs font-medium leading-snug break-words">
                  {name}
                </span>
              </span>
              <MaterialIcon
                name="open_in_new"
                className="text-[13px] text-ink-muted shrink-0 opacity-70 transition-opacity group-hover:opacity-100 group-hover:text-status-cyan"
              />
            </a>
          ))}
        </div>

        {/* GDGoC IST Attribution Bar */}
        <div className="flex flex-wrap items-center justify-center sm:justify-between gap-2 border-t border-card-border/65 pt-2.5 text-xs text-ink-secondary">
          <a
            href={GDGOC_IST_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-2 font-medium text-ink-primary transition-colors hover:text-white group min-w-0"
          >
            <GdgBracketLogo />
            <span className="break-words">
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
              className="inline-flex h-8 w-8 sm:h-7 sm:w-7 items-center justify-center rounded-full border border-card-border bg-card-bg/90 text-ink-secondary transition-colors duration-150 hover:border-sky-400/55 hover:bg-sky-500/15 hover:text-sky-200 focus:outline-none focus-visible:ring-1 focus-visible:ring-sky-400/60"
            >
              <LinkedInIcon />
            </a>
            <a
              href={GDGOC_IST_INSTAGRAM_URL}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="GDGoC IST on Instagram"
              title="GDGoC IST on Instagram"
              className="inline-flex h-8 w-8 sm:h-7 sm:w-7 items-center justify-center rounded-full border border-card-border bg-card-bg/90 text-ink-secondary transition-colors duration-150 hover:border-pink-400/55 hover:bg-pink-500/15 hover:text-pink-200 focus:outline-none focus-visible:ring-1 focus-visible:ring-pink-400/60"
            >
              <InstagramIcon />
            </a>
          </div>
        </div>

        {/* Discreet Benchtop Telemetry Calibration Utility Bar */}
        <div className="border-t border-card-border/45 pt-2">
          <TelemetryCalibrationControl />
        </div>
      </div>
    </section>
  )
}
