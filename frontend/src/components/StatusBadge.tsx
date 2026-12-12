
import MaterialIcon from './MaterialIcon'

export type StatusType =
  | 'normal'
  | 'cyan'
  | 'warning'
  | 'critical'
  | 'rose'
  | 'info'
  | 'simulated'
  | 'muted'
  | 'mono'
  | 'hero'

type StatusBadgeProps = {
  label: string
  status?: StatusType
  icon?: string
  uppercase?: boolean
  className?: string
}

const statusStyles: Record<StatusType, string> = {
  normal: 'bg-card-elevated/95 border-card-border/80 text-status-cyan',
  cyan: 'bg-card-elevated/95 border-card-border/80 text-status-cyan',
  warning: 'bg-pill-warning-bg/95 border-pill-warning-border/80 text-pill-warning-ink',
  critical: 'bg-card-elevated/95 border-status-rose/35 text-status-rose',
  rose: 'bg-card-elevated/95 border-status-rose/35 text-status-rose',
  info: 'bg-card-elevated/95 border-card-border/80 text-ink-primary',
  simulated: 'bg-card-bg/95 border-card-border/80 text-ink-secondary',
  muted: 'bg-card-elevated/90 border-card-border/75 text-ink-secondary',
  mono: 'bg-card-elevated/95 border-card-border/80 text-ink-primary',
  hero: 'bg-shell-bg/65 border-white/15 text-ink-primary',
}

export default function StatusBadge({
  label,
  status = 'normal',
  icon,
  uppercase = false,
  className = '',
}: StatusBadgeProps) {
  return (
    <span
      role="status"
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-sans text-xs font-medium tracking-normal leading-5 shrink-0 ${
        uppercase ? 'uppercase tracking-wide text-[11px]' : ''
      } ${statusStyles[status]} ${className}`}
    >
      {icon && <MaterialIcon name={icon} className="text-[15px]" />}
      <span>{label}</span>
    </span>
  )
}
