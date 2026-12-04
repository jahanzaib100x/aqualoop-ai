/**
 * Formats a UTC ISO8601 timestamp into Asia/Karachi (PKT) local display time.
 *
 * Example:
 *   formatPktTime('2026-11-30T10:00:00Z') // "30 Nov 2026, 15:00 PKT"
 *   formatPktTime(null)                   // "Unavailable"
 */
export function formatPktTime(
  utcIso: string | null | undefined,
  options: { includeDate?: boolean; fallback?: string } = {},
): string {
  const { includeDate = true, fallback = 'Unavailable' } = options
  if (!utcIso || typeof utcIso !== 'string') {
    return fallback
  }

  const parsed = new Date(utcIso)
  if (Number.isNaN(parsed.getTime())) {
    return fallback
  }

  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Karachi',
    ...(includeDate
      ? { day: '2-digit', month: 'short', year: 'numeric' }
      : {}),
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })

  return `${formatter.format(parsed)} PKT`
}
