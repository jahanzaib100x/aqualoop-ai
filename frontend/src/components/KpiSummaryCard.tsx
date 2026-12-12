import type { ReactNode } from 'react'
import SurfaceCard, { type SurfaceVariant } from './SurfaceCard'
import MaterialIcon from './MaterialIcon'

type KpiSummaryCardProps = {
  label: string
  labelClassName?: string
  value: ReactNode
  valueClassName?: string
  subtitle: string
  subtitleClassName?: string
  badgeLabel?: string
  badgeClassName?: string
  icon?: string
  variant?: SurfaceVariant
  className?: string
}

export default function KpiSummaryCard({
  label,
  labelClassName = 'text-ink-secondary',
  value,
  valueClassName = 'text-ink-primary',
  subtitle,
  subtitleClassName = 'text-ink-secondary',
  badgeLabel,
  badgeClassName = 'bg-card-elevated border-card-border text-ink-primary',
  icon,
  variant = 'default',
  className = '',
}: KpiSummaryCardProps) {
  return (
    <SurfaceCard variant={variant} className={`justify-between gap-sm h-full ${className}`}>
      <header className="flex items-center justify-between gap-sm">
        <span className={`font-sans text-xs font-medium tracking-normal ${labelClassName}`}>
          {label}
        </span>
        {badgeLabel && (
          <span
            className={`px-2.5 py-0.5 rounded-full border font-sans text-xs font-medium tracking-normal shrink-0 ${badgeClassName}`}
          >
            {badgeLabel}
          </span>
        )}
        {!badgeLabel && icon && (
          <span className="inline-flex items-center justify-center w-8 h-8 rounded-md bg-card-elevated border border-card-border text-ink-secondary shrink-0">
            <MaterialIcon name={icon} className="text-[16px]" />
          </span>
        )}
      </header>

      <div className="flex flex-col gap-xs">
        <span className={`font-headline text-headline-sm tabular-nums ${valueClassName}`}>
          {value}
        </span>
        <span className={`font-body text-body-md ${subtitleClassName}`}>{subtitle}</span>
      </div>
    </SurfaceCard>
  )
}
