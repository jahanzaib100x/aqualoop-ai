export interface HumanField {
  label: string
  value: string
}

function titleCase(key: string): string {
  const s = key.replace(/_/g, ' ').trim()
  return s.charAt(0).toUpperCase() + s.slice(1)
}

export function humanizeValue(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—'
  if (typeof value === 'boolean') return value ? 'Yes' : 'No'
  if (typeof value === 'number') return Number.isInteger(value) ? String(value) : value.toFixed(2)
  if (typeof value === 'string') return value.replace(/_/g, ' ')
  if (Array.isArray(value)) {
    if (value.length === 0) return 'None'
    if (value.every((v) => v === null || typeof v !== 'object')) {
      return value.map(humanizeValue).join(', ')
    }
    return `${value.length} item${value.length === 1 ? '' : 's'}`
  }
  if (typeof value === 'object') {
    const parts = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v === null || typeof v !== 'object')
      .slice(0, 4)
      .map(([k, v]) => `${titleCase(k).toLowerCase()}: ${humanizeValue(v)}`)
    return parts.length > 0 ? parts.join(' · ') : 'Details available'
  }
  return String(value)
}

/** Flatten a record into labelled, human-readable fields (no raw JSON). */
export function humanizeRecord(
  record: Record<string, unknown> | null | undefined,
  max = 8,
): HumanField[] {
  if (!record) return []
  return Object.entries(record)
    .filter(([, v]) => v !== undefined)
    .slice(0, max)
    .map(([k, v]) => ({ label: titleCase(k), value: humanizeValue(v) }))
}
