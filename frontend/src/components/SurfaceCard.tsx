import type { HTMLAttributes, ReactNode } from 'react'

export type SurfaceVariant =
  | 'default'
  | 'elevated'
  | 'hero'
  | 'heroSubtle'
  | 'networkHero'
  | 'safety'
  | 'warning'

type SurfaceCardProps = HTMLAttributes<HTMLElement> & {
  variant?: SurfaceVariant
  as?: 'article' | 'section' | 'div'
  children: ReactNode
}

const variantClasses: Record<SurfaceVariant, string> = {
  default: 'bg-card-bg border border-card-border',
  elevated: 'bg-card-elevated border border-card-border-strong',
  hero: 'bg-gradient-to-br from-hero-start via-hero-mid to-hero-end border border-card-border-strong',
  heroSubtle:
    'bg-gradient-to-br from-hero-start/50 via-card-bg to-hero-end/50 border border-card-border-strong',
  networkHero:
    'bg-gradient-to-br from-hero-start/40 via-card-bg to-card-elevated border border-card-border-strong',
  safety: 'bg-gradient-to-br from-safety-start to-safety-end border border-card-border-strong',
  warning: 'bg-card-bg border border-pill-warning-border',
}

export default function SurfaceCard({
  variant = 'default',
  as: Tag = 'article',
  className = '',
  children,
  ...props
}: SurfaceCardProps) {
  return (
    <Tag
      className={`rounded-xl p-lg flex flex-col gap-md ${variantClasses[variant]} ${className}`}
      {...props}
    >
      {children}
    </Tag>
  )
}
