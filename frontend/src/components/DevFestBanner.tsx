interface DevFestBannerProps {
  compact?: boolean
}

const DEVFEST_ISB_URL = 'https://www.instagram.com/googledevs_isb?jplx=YjR4cmMyNDVjZmg4'

function GdgSmallBrackets() {
  return (
    <svg className="h-3.5 w-6 shrink-0" viewBox="0 0 36 20" fill="none" aria-hidden="true">
      <path d="M13 3L5 10" stroke="#4285F4" strokeWidth="3.2" strokeLinecap="round" />
      <path d="M5 10L13 17" stroke="#EA4335" strokeWidth="3.2" strokeLinecap="round" />
      <path d="M23 3L31 10" stroke="#FBBC05" strokeWidth="3.2" strokeLinecap="round" />
      <path d="M31 10L23 17" stroke="#34A853" strokeWidth="3.2" strokeLinecap="round" />
    </svg>
  )
}

export function DevFestBanner({ compact = false }: DevFestBannerProps) {
  return (
    <aside
      aria-label="DevFest Islamabad 2026 Promotion"
      className="relative w-full overflow-hidden rounded-xl border border-indigo-400/20 bg-gradient-to-r from-[#0f172a] via-[#131d3a] to-[#0f172a] text-white shadow-md"
    >
      {/* 4-Color Google Top Accent Bar */}
      <div className="grid h-1 w-full grid-cols-4" aria-hidden="true">
        <div className="bg-[#4285F4]" />
        <div className="bg-[#EA4335]" />
        <div className="bg-[#FBBC05]" />
        <div className="bg-[#34A853]" />
      </div>

      {/* Subtle Decorative Colorful Kite & Geometric SVG Accents */}
      <svg
        aria-hidden="true"
        viewBox="0 0 320 120"
        className="pointer-events-none absolute right-2 top-1/2 h-28 w-72 -translate-y-1/2 opacity-25 hidden sm:block"
      >
        {/* Stylized 4-color festive kite 1 */}
        <g transform="translate(210, 14) rotate(16)">
          <polygon points="22,0 44,24 22,52 0,24" fill="#4285F4" fillOpacity="0.65" />
          <polygon points="22,0 44,24 22,24" fill="#FBBC05" fillOpacity="0.85" />
          <polygon points="22,24 44,24 22,52" fill="#34A853" fillOpacity="0.8" />
          <polygon points="22,24 0,24 22,52" fill="#EA4335" fillOpacity="0.8" />
          <path
            d="M22 52 Q 16 66 26 78 T 20 100"
            fill="none"
            stroke="#FBBC05"
            strokeWidth="1.5"
            strokeDasharray="3 3"
          />
        </g>

        {/* Stylized smaller kite 2 */}
        <g transform="translate(135, 38) rotate(-14)">
          <polygon points="14,0 28,15 14,32 0,15" fill="#EA4335" fillOpacity="0.7" />
          <polygon points="14,0 28,15 14,15" fill="#34A853" fillOpacity="0.85" />
          <path d="M14 32 Q 18 44 10 54" fill="none" stroke="#4285F4" strokeWidth="1.2" />
        </g>

        {/* Geometric dots & brackets */}
        <circle cx="48" cy="24" r="4" fill="#4285F4" fillOpacity="0.7" />
        <circle cx="88" cy="86" r="3" fill="#FBBC05" fillOpacity="0.75" />
        <circle cx="292" cy="88" r="4.5" fill="#34A853" fillOpacity="0.7" />
        <rect
          x="104"
          y="16"
          width="9"
          height="9"
          rx="2"
          transform="rotate(24 104 16)"
          fill="#EA4335"
          fillOpacity="0.65"
        />
      </svg>

      {/* Content */}
      <div
        className={`relative z-10 flex flex-col gap-3 ${
          compact
            ? 'px-4 py-3.5 items-center text-center'
            : 'px-5 py-4 md:flex-row md:items-center md:justify-between'
        }`}
      >
        <div className={`flex flex-col gap-1.5 ${compact ? 'items-center' : 'items-start'}`}>
          {/* Top Community Eyebrow */}
          <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-medium text-slate-300">
            <GdgSmallBrackets />
            <span>Google Developer Groups Islamabad</span>
            <span className="text-slate-500" aria-hidden="true">
              |
            </span>
            <span className="text-sky-300">Women Techmakers Islamabad</span>
          </div>

          {/* Bold 4-Color DevFest Title + Islamabad 2026 Badge + Red Live Now Pill */}
          <div
            className={`flex flex-wrap items-center gap-2.5 ${
              compact ? 'justify-center' : 'justify-start'
            }`}
          >
            <span className="font-headline text-xl sm:text-2xl font-extrabold tracking-tight leading-none">
              <span className="text-[#4285F4]">D</span>
              <span className="text-[#EA4335]">e</span>
              <span className="text-[#FBBC05]">v</span>
              <span className="text-[#4285F4]">F</span>
              <span className="text-[#34A853]">e</span>
              <span className="text-[#EA4335]">s</span>
              <span className="text-[#FBBC05]">t</span>
            </span>

            <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.07] px-2.5 py-0.5 font-sans text-xs font-medium text-slate-100">
              <span className="text-[#4285F4] font-semibold">&lt;&gt;</span>
              <span>Islamabad</span>
              <span className="text-slate-500">|</span>
              <span className="text-[#FBBC05] font-semibold">2026</span>
              <span lang="ur" className="text-slate-200 font-normal">
                اسلام آباد
              </span>
            </span>

            <span className="inline-flex items-center gap-1.5 rounded-full border border-red-500/40 bg-red-500/15 px-2.5 py-0.5 font-sans text-[11px] font-semibold text-red-200">
              <span className="relative flex h-2 w-2" aria-hidden="true">
                <span className="absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75 animate-ping" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-[#EA4335]" />
              </span>
              Live now
            </span>
          </div>

          <p className="font-sans text-xs text-slate-300">
            <strong className="font-semibold text-white">We’re live!</strong> Join developers,
            builders, and tech leaders at Islamabad’s flagship Google developer festival.
          </p>
        </div>

        {/* High-Contrast Google Yellow CTA */}
        <div className={compact ? 'pt-0.5' : 'shrink-0'}>
          <a
            href={DEVFEST_ISB_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center justify-center gap-1.5 rounded-full bg-[#FBBC05] px-5 py-2 font-sans text-xs sm:text-sm font-bold text-[#0f172a] shadow-sm shadow-[#FBBC05]/25 transition-all duration-150 hover:bg-[#fcd34d] hover:shadow-md hover:shadow-[#FBBC05]/35 active:scale-[0.98] focus:outline-none focus:ring-2 focus:ring-[#FBBC05]/70"
          >
            <span>Apply Now</span>
            <span aria-hidden="true">→</span>
          </a>
        </div>
      </div>
    </aside>
  )
}
