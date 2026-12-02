
import type { ButtonHTMLAttributes } from 'react'

type AppButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'cta' | 'indigo' | 'secondary' | 'pill' | 'ghost' | 'danger'
}

const variants = {
  // Stitch canonical primary CTA: #E5E8FF surface with #121742 ink
  primary:
    'rounded-md bg-cta-surface text-cta-ink font-label text-label-md px-lg py-md hover:bg-ink-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-nav-active',
  cta: 'rounded-md bg-cta-surface text-cta-ink font-label text-label-md px-lg py-md hover:bg-ink-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-nav-active',
  indigo:
    'rounded-md bg-nav-active text-ink-primary font-label text-label-md px-md py-sm hover:opacity-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cta-surface',
  secondary:
    'rounded-md bg-card-bg border border-card-border-strong text-ink-primary font-label text-label-md px-md py-md hover:border-ink-secondary',
  pill: 'rounded-full bg-card-bg border border-card-border text-ink-primary font-label text-label-md px-md py-xs hover:border-card-border-strong',
  ghost:
    'rounded-md text-ink-secondary font-label text-label-md px-md py-xs hover:bg-card-bg hover:text-ink-primary',
  danger:
    'rounded-md bg-card-elevated border border-status-rose/50 text-status-rose font-label text-label-md px-md py-sm hover:bg-status-rose/10',
}

export default function AppButton({
  variant = 'primary',
  className = '',
  children,
  type = 'button',
  ...props
}: AppButtonProps) {
  return (
    <button
      type={type}
      className={`inline-flex items-center justify-center gap-sm transition-colors duration-150 ease-out cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 ${variants[variant]} ${className}`}
      {...props}
    >
      {children}
    </button>
  )
}
