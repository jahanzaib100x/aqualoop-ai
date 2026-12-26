import type { ComponentType } from 'react'
import MaterialIcon from './MaterialIcon'

interface GoogleTechFooterProps {
  compact?: boolean
}

function GoogleCloudRunLogo() {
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

function GoogleAiStudioLogo() {
  return (
    <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="3.5" y="4.5" width="17" height="15" rx="3" stroke="#4285F4" strokeWidth="2" />
      <path
        d="M12 7.8C12.45 10 14 11.55 16.2 12C14 12.45 12.45 14 12 16.2C11.55 14 10 12.45 7.8 12C10 11.55 11.55 10 12 7.8Z"
        fill="#7AD3FF"
      />
    </svg>
  )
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

function VertexAiLogo() {
  return (
    <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M12 3L4.5 18.5H9.2L12 12.4L14.8 18.5H19.5L12 3Z" fill="#4285F4" />
      <circle cx="12" cy="18.5" r="2.2" fill="#7AD3FF" />
      <circle cx="12" cy="4.2" r="1.8" fill="#A8C7FA" />
    </svg>
  )
}

function GoogleWorkspaceLogo() {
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

interface GoogleTechItem {
  name: string
  href: string
  Icon: ComponentType
  featured?: boolean
}

const GOOGLE_TECH_ITEMS: readonly GoogleTechItem[] = [
  {
    name: 'Google Cloud Run',
    href: 'https://cloud.google.com/run',
    Icon: GoogleCloudRunLogo,
    featured: true,
  },
  {
    name: 'Google AI Studio',
    href: 'https://aistudio.google.com/',
    Icon: GoogleAiStudioLogo,
    featured: true,
  },
  {
    name: 'Google ADK',
    href: 'https://google.github.io/adk-docs/',
    Icon: GoogleAdkLogo,
  },
  {
    name: 'Gemini 3.1 Flash-Lite',
    href: 'https://ai.google.dev/',
    Icon: GeminiLogo,
  },
  {
    name: 'Vertex AI',
    href: 'https://cloud.google.com/vertex-ai',
    Icon: VertexAiLogo,
  },
  {
    name: 'Google Workspace',
    href: 'https://workspace.google.com/',
    Icon: GoogleWorkspaceLogo,
  },
]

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
          <span className="font-mono text-[11px] text-ink-muted">6 Core Integrations</span>
        </div>

        {/* Clean 6-Item Google Technologies Grid */}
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
      </div>
    </section>
  )
}
