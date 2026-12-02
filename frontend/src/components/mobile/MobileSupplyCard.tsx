import MaterialIcon from '../MaterialIcon'
import type { SyntheticSiteDataset } from '../../types/aqualoop'

type MobileSupplyCardProps = {
  site: SyntheticSiteDataset
  eyebrow: string
  sourceRowLabel: string
  quantityRowValue: string
  note?: string
}

export default function MobileSupplyCard({
  site,
  eyebrow,
  sourceRowLabel,
  quantityRowValue,
  note,
}: MobileSupplyCardProps) {
  return (
    <section className="rounded-xl bg-card-bg border border-pill-warning-border p-md flex flex-col gap-sm">
      <header className="flex items-start justify-between gap-sm">
        <div className="flex flex-col gap-xs">
          <span className="font-mono text-mono-sm text-cta-surface uppercase">{eyebrow}</span>
          <h2 className="font-headline text-headline-sm text-ink-primary">
            {site.nextMunicipalWindow}
          </h2>
        </div>
        <MaterialIcon name="schedule" className="text-[20px] text-pill-warning-ink shrink-0" />
      </header>

      <div className="flex flex-wrap items-center gap-xs">
        <span className="px-sm py-xs rounded-full bg-pill-warning-bg border border-pill-warning-border font-mono text-mono-sm text-pill-warning-ink uppercase">
          SCHEDULED — NOT CONFIRMED
        </span>
      </div>

      <div className="flex items-center justify-between gap-sm pt-xs">
        <span className="font-body text-sm text-cta-surface">{sourceRowLabel}</span>
        <span className="font-mono text-sm text-ink-primary tabular-nums">{quantityRowValue}</span>
      </div>

      {note && <p className="font-body text-body-sm text-ink-secondary text-pretty">{note}</p>}
    </section>
  )
}
