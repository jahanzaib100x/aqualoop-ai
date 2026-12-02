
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
  normal: 'bg-card-elevated border-card-border text-status-cyan font-label text-label-md',
  cyan: 'bg-card-elevated border-card-border text-status-cyan font-label text-label-md',
  warning:
    'bg-pill-warning-bg border-pill-warning-border text-pill-warning-ink font-label text-label-md',
  critical:
    'bg-card-elevated border-status-rose/50 text-status-rose font-label text-label-md',
  rose: 'bg-card-elevated border-status-rose/50 text-status-rose font-label text-label-md',
  info: 'bg-card-elevated border-card-border text-ink-primary font-label text-label-md',
  simulated:
    'bg-card-bg border-card-border text-ink-secondary font-mono text-mono-sm uppercase',
  muted: 'bg-card-elevated border-card-border text-ink-secondary font-label text-label-md',
  mono: 'bg-card-elevated border-card-border text-ink-primary font-mono text-mono-sm uppercase',
  hero: 'bg-shell-bg/60 border-cta-surface/25 text-ink-primary font-mono text-mono-sm uppercase',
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
      className={`inline-flex items-center gap-xs rounded-full border px-sm py-xs shrink-0 ${
        uppercase ? 'uppercase font-mono text-mono-sm' : ''
      } ${statusStyles[status]} ${className}`}
    >
      {icon && <MaterialIcon name={icon} className="text-[16px]" />}
      <span>{label}</span>
    </span>
  )
}
