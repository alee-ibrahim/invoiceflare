/** Receivables aging: how late an unpaid invoice is. */
import { daysBetween } from "./dates"

export const AGING_BUCKETS = ["current", "1-30", "31-60", "61-90", "90+"] as const
export type AgingBucket = (typeof AGING_BUCKETS)[number]

export function agingBucket(dueDate: string | null, today: string): AgingBucket {
  if (!dueDate || dueDate >= today) return "current"
  const late = daysBetween(dueDate, today)
  if (late <= 30) return "1-30"
  if (late <= 60) return "31-60"
  if (late <= 90) return "61-90"
  return "90+"
}
