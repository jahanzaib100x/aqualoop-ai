import type { ReactNode } from 'react'
import MaterialIcon from './MaterialIcon'

type PageHeroProps = {
  eyebrow: string
  title: ReactNode
  subtitle: string
  badgeLabel: string
  badgeIcon?: string
  badgeTone?: 'warning' | 'cyan' | 'rose'
}

export default function PageHero({
  eyebrow,
  title,
  subtitle,
  badgeLabel,
  badgeIcon = 'error_outline',
  badgeTone = 'warning',
}: PageHeroProps) {
  const pillStyle =
    badgeTone === 'cyan'
      ? 'bg-card-elevated border-card-border text-status-cyan'
      : badgeTone === 'rose'
        ? 'bg-card-elevated border-status-rose/50 text-status-rose'
        : 'bg-pill-warning-bg border-pill-warning-border text-pill-warning-ink'

  return (
    <section className="flex flex-col sm:flex-row sm:items-end justify-between gap-md">
      <div className="flex flex-col gap-xs">
        <span className="font-mono text-mono-sm text-ink-muted uppercase">{eyebrow}</span>
        <h1 className="font-headline text-headline-lg-mobile lg:text-headline-lg text-ink-primary text-balance">
          {title}
        </h1>
        <p className="font-body text-body-md text-ink-secondary text-pretty">{subtitle}</p>
      </div>

      <div className="shrink-0">
        <span
          role="status"
          className={`inline-flex items-center gap-sm px-md py-sm rounded-full border font-label text-label-md ${pillStyle}`}
        >
          <MaterialIcon name={badgeIcon} className="text-[16px]" />
          <span>{badgeLabel}</span>
        </span>
      </div>
    </section>
  )
}
