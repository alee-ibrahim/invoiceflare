/**
 * Every date the console shows or filters on is in the viewer's time zone,
 * named explicitly. The server renders the first page, and a Worker's own zone
 * is UTC, so formatting with the runtime's default zone would make the server
 * and the browser disagree.
 */

export const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz })
    return true
  } catch {
    return false
  }
}

/** Minutes east of UTC that `tz` is at the instant `at`. */
export function tzOffsetMinutes(at: number, tz: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(at)
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value)
  const asUtc = Date.UTC(
    get("year"),
    get("month") - 1,
    get("day"),
    get("hour"),
    get("minute"),
    get("second")
  )
  return Math.round((asUtc - Math.floor(at / 1000) * 1000) / 60_000)
}

/** The instant a calendar date ("YYYY-MM-DD") begins in `tz`. */
export function startOfDate(date: string, tz: string): number {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number]
  const guess = Date.UTC(y, m - 1, d)
  // Two passes settle dates whose offset differs from the guess's (DST edges).
  const first = guess - tzOffsetMinutes(guess, tz) * 60_000
  const second = guess - tzOffsetMinutes(first, tz) * 60_000
  // Where the clocks jump forward at midnight, 00:00 never happens: the second
  // pass lands in the day before, and the day starts at the jump, which is the
  // first pass.
  return dateString(second, tz) === date ? second : first
}

/** The calendar date ("YYYY-MM-DD") an instant falls on in `tz`. */
export function dateString(at: number, tz: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(at)
}

/** "YYYY-MM-DD" for a Date whose local fields hold the calendar date (react-day-picker's convention). */
export function localDateString(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** The inverse of `localDateString`. */
export function parseLocalDate(date: string): Date {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number]
  return new Date(y, m - 1, d)
}

export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number]
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10)
}

export function formatDateTime(at: number, tz: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: tz,
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(at)
}

export function formatDate(at: number, tz: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: tz,
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(at)
}

/** A short label for a calendar date: "3 Nov", or "3 Nov 2025" outside the current year. */
export function formatCalendarDate(date: string, currentYear: number): string {
  const d = parseLocalDate(date)
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    ...(d.getFullYear() === currentYear ? {} : { year: "numeric" }),
  }).format(d)
}
