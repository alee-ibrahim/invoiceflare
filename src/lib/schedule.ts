/** Recurring schedules: when the next invoice, quote or expense is due. */
import { addDays, addMonths } from "./dates"

export const FREQUENCIES = ["weekly", "monthly", "quarterly", "yearly"] as const
export type Frequency = (typeof FREQUENCIES)[number]

export const FREQUENCY_LABELS: Record<Frequency, { one: string; many: string }> = {
  weekly: { one: "week", many: "weeks" },
  monthly: { one: "month", many: "months" },
  quarterly: { one: "quarter", many: "quarters" },
  yearly: { one: "year", many: "years" },
}

export function describeSchedule(frequency: Frequency, every: number): string {
  const label = FREQUENCY_LABELS[frequency]
  return every === 1 ? `Every ${label.one}` : `Every ${every} ${label.many}`
}

export interface Schedule {
  frequency: Frequency
  every: number
  startDate: string
  endDate: string | null
}

/**
 * The run after `date`. Monthly schedules stay on the start date's day of the
 * month (the 31st falls back to the month's last day, then returns to the 31st).
 * Returns null once the schedule has ended.
 */
export function nextRun(schedule: Schedule, date: string): string | null {
  const anchor = Number(schedule.startDate.slice(8, 10))
  let next: string
  switch (schedule.frequency) {
    case "weekly":
      next = addDays(date, 7 * schedule.every)
      break
    case "monthly":
      next = addMonths(date, schedule.every, anchor)
      break
    case "quarterly":
      next = addMonths(date, 3 * schedule.every, anchor)
      break
    case "yearly":
      next = addMonths(date, 12 * schedule.every, anchor)
      break
  }
  return schedule.endDate && next > schedule.endDate ? null : next
}

/**
 * Every run date from `from` up to and including `today`, for a cron that
 * missed days. Capped, so a schedule left off for years can't flood the books.
 */
export function dueRuns(schedule: Schedule, from: string, today: string, cap = 12): Array<string> {
  const runs: Array<string> = []
  let date: string | null = from
  while (date && date <= today && runs.length < cap) {
    if (schedule.endDate && date > schedule.endDate) break
    runs.push(date)
    date = nextRun(schedule, date)
  }
  return runs
}
