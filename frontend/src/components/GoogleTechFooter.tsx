interface GoogleTechFooterProps {
  compact?: boolean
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
  { name: 'Gemini', href: 'https://gemini.google.com/', Icon: GeminiLogo },
  { name: 'Vertex AI', href: 'https://cloud.google.com/vertex-ai', Icon: VertexAiLogo },
  { name: 'Google Cloud', href: 'https://cloud.google.com/', Icon: GoogleCloudLogo },
  { name: 'Google Stitch', href: 'https://stitch.withgoogle.com/', Icon: GoogleStitchLogo },
  { name: 'Antigravity IDE', href: 'https://antigravity.google/', Icon: AntigravityIdeLogo },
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
        compact ? 'px-4 py-3.5' : 'px-5 py-4'
      }`}
    >
      <div
        className={`flex flex-col gap-3 ${
          compact ? 'items-center text-center' : 'lg:flex-row lg:items-center lg:justify-between'
        }`}
      >
        <div
          className={`flex flex-wrap items-center gap-2 ${
            compact ? 'justify-center' : 'justify-start'
          }`}
        >
          <span className="font-sans text-xs font-medium tracking-normal text-ink-muted mr-1">
            Built with Google Technologies
          </span>
          {GOOGLE_TECH_ITEMS.map(({ name, href, Icon }) => (
            <a
              key={name}
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-full border border-card-border bg-card-bg/90 px-2.5 py-1 text-xs font-medium text-ink-primary transition-all duration-150 hover:border-status-cyan/55 hover:bg-card-elevated hover:text-white focus:outline-none focus:ring-1 focus:ring-status-cyan/60"
            >
              <Icon />
              <span>{name}</span>
            </a>
          ))}
        </div>

        <div
          className={`flex flex-wrap items-center gap-2 text-xs text-ink-secondary ${
            compact ? 'justify-center border-t border-card-border/70 pt-2.5 w-full' : 'shrink-0'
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
