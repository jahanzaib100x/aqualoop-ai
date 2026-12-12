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
      {/* Agent orchestration links */}
      <path
        d="M12 6.5V9.2M12 14.8V17.5M6.5 12H9.2M14.8 12H17.5"
        stroke="#7AD3FF"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeOpacity="0.85"
      />
      {/* Outer agent nodes in Google colors */}
      <circle cx="12" cy="4.5" r="2" fill="#4285F4" />
      <circle cx="19.5" cy="12" r="2" fill="#FBBC05" />
      <circle cx="12" cy="19.5" r="2" fill="#34A853" />
      <circle cx="4.5" cy="12" r="2" fill="#EA4335" />
      {/* Central agentic spark hub */}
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

function GdgBracketLogo() {
  return (
    <svg className="h-4 w-7 shrink-0" viewBox="0 0 36 20" fill="none" aria-hidden="true">
      {/* Left bracket < : Blue top arm, Red bottom arm */}
      <path d="M13 3L5 10" stroke="#4285F4" strokeWidth="3.2" strokeLinecap="round" />
      <path d="M5 10L13 17" stroke="#EA4335" strokeWidth="3.2" strokeLinecap="round" />
      {/* Right bracket > : Yellow top arm, Green bottom arm */}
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

const GOOGLE_TECH_ITEMS = [
  {
    name: 'Google ADK',
    href: 'https://google.github.io/adk-docs/',
    Icon: GoogleAdkLogo,
    featured: true,
  },
  { name: 'Gemini', href: 'https://gemini.google.com/', Icon: GeminiLogo, featured: false },
  {
    name: 'Vertex AI',
    href: 'https://cloud.google.com/vertex-ai',
    Icon: VertexAiLogo,
    featured: false,
  },
  {
    name: 'Google Cloud',
    href: 'https://cloud.google.com/',
    Icon: GoogleCloudLogo,
    featured: false,
  },
  {
    name: 'Google Stitch',
    href: 'https://stitch.withgoogle.com/',
    Icon: GoogleStitchLogo,
    featured: false,
  },
  {
    name: 'Antigravity IDE',
    href: 'https://antigravity.google/',
    Icon: AntigravityIdeLogo,
    featured: false,
  },
]

const GDGOC_IST_URL =
  'https://gdg.community.dev/gdg-on-campus-institute-of-space-technology-islamabad-pakistan/'
const GDGOC_IST_LINKEDIN_URL = 'https://www.linkedin.com/company/gdgoc-ist/'
const GDGOC_IST_INSTAGRAM_URL = 'https://www.instagram.com/gdgoc_ist?gwpx=c2dxemszNnF1M2Zl'

export function GoogleTechFooter({ compact = false }: GoogleTechFooterProps) {
  return (
    <div
      aria-label="Built with Google Technologies"
      className={`w-full rounded-xl border border-card-border bg-shell-bg/80 ${
        compact ? 'px-3.5 py-3 sm:px-4 sm:py-3.5' : 'px-3.5 py-3.5 sm:px-5 sm:py-4'
      }`}
    >
      <div
        className={`flex flex-col gap-3 ${
          compact
            ? 'items-center text-center'
            : 'xl:flex-row xl:items-center xl:justify-between xl:gap-4'
        }`}
      >
        <div className="flex flex-wrap items-center justify-center gap-1.5 sm:gap-2">
          <span className="w-full text-center sm:w-auto font-sans text-xs font-medium tracking-normal text-ink-muted sm:mr-1">
            Built with Google Technologies
          </span>
          {GOOGLE_TECH_ITEMS.map(({ name, href, Icon, featured }) => (
            <a
              key={name}
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className={
                featured
                  ? 'inline-flex items-center gap-1.5 rounded-full border border-sky-400/45 bg-gradient-to-r from-[#1c2a6b] to-[#1a225c] px-2.5 py-1 text-xs font-semibold text-white shadow-2xs shadow-sky-500/15 transition-all duration-150 hover:border-sky-300/80 hover:from-[#243685] hover:to-[#212c73] focus:outline-none focus:ring-1 focus:ring-status-cyan/70'
                  : 'inline-flex items-center gap-1.5 rounded-full border border-card-border bg-card-bg/90 px-2.5 py-1 text-xs font-medium text-ink-primary transition-all duration-150 hover:border-status-cyan/55 hover:bg-card-elevated hover:text-white focus:outline-none focus:ring-1 focus:ring-status-cyan/60'
              }
            >
              <Icon />
              <span>{name}</span>
            </a>
          ))}
          <span className="inline-flex items-center rounded-full border border-card-border/60 bg-card-bg/45 px-2.5 py-1 font-sans text-xs font-medium text-slate-400">
            &amp; more
          </span>
        </div>

        <div
          className={`flex flex-wrap items-center justify-center gap-2 text-xs text-ink-secondary ${
            compact
              ? 'border-t border-card-border/70 pt-2.5 w-full'
              : 'shrink-0 border-t border-card-border/60 pt-2.5 xl:justify-end xl:border-t-0 xl:pt-0'
          }`}
        >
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

          <div className="inline-flex items-center gap-1.5 ml-0.5">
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
    </div>
  )
}
