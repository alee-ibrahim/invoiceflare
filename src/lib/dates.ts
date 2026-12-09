/**
 * Calendar dates ("YYYY-MM-DD"). Business dates (issue, due, payment, expense)
 * are plain calendar dates in the business's own zone, never instants, so they
 * can be compared as strings and never shift with the viewer's clock.
 */

export const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/

function parts(date: string): [number, number, number] {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number]
  return [y, m, d]
}

function fromUtc(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10)
}

export function isValidDate(date: string): boolean {
  if (!DATE_PATTERN.test(date)) return false
  const [y, m, d] = parts(date)
  return fromUtc(Date.UTC(y, m - 1, d)) === date
}

export function addDays(date: string, days: number): string {
  const [y, m, d] = parts(date)
  return fromUtc(Date.UTC(y, m - 1, d + days))
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

/**
 * Adds calendar months, keeping the day of the month where it exists and
 * otherwise using the month's last day: 31 Jan + 1 month = 28 or 29 Feb.
 * `anchorDay` keeps a schedule on the 31st from drifting to the 28th for good.
 */
export function addMonths(date: string, months: number, anchorDay?: number): string {
  const [y, m, d] = parts(date)
  const index = y * 12 + (m - 1) + months
  const year = Math.floor(index / 12)
  const month = (index % 12) + 1
  const day = Math.min(anchorDay ?? d, daysInMonth(year, month))
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`
}

/** Whole days from `a` to `b` (positive when b is later). */
export function daysBetween(a: string, b: string): number {
  const [ay, am, ad] = parts(a)
  const [by, bm, bd] = parts(b)
  return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86_400_000)
}

/** Today's calendar date in `timeZone`. */
export function today(timeZone: string, now = Date.now()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now)
}

export function startOfMonth(date: string): string {
  return `${date.slice(0, 7)}-01`
}

export function endOfMonth(date: string): string {
  const [y, m] = parts(date)
  return `${date.slice(0, 7)}-${String(daysInMonth(y, m)).padStart(2, "0")}`
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

/** "9 Dec 2026". */
export function formatDay(date: string | null | undefined): string {
  if (!date) return ""
  const [y, m, d] = parts(date)
  return `${d} ${MONTHS[m - 1]} ${y}`
}

/** "9 Dec", with the year only when it is not `now`'s year ("9 Dec 2025"). */
export function formatShortDay(date: string, now: string): string {
  const [y, m, d] = parts(date)
  const day = `${d} ${MONTHS[m - 1]}`
  return date.slice(0, 4) === now.slice(0, 4) ? day : `${day} ${y}`
}

/** "09/12/2026", the way dates are printed on Maldivian documents. */
export function formatDayNumeric(date: string): string {
  const [y, m, d] = parts(date)
  return `${String(d).padStart(2, "0")}/${String(m).padStart(2, "0")}/${y}`
}

/** "Dec 2026". */
export function formatMonth(month: string): string {
  const [y, m] = parts(`${month.slice(0, 7)}-01`)
  return `${MONTHS[m - 1]} ${y}`
}
