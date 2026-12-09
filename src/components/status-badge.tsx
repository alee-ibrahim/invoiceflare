import { cn } from "cn"
import type * as React from "react"
import { Badge } from "@/components/ui/badge"
import type { StatusTone } from "@/lib/status"
import { STATUS_LABELS, STATUS_TONES } from "@/lib/status"

/**
 * Colours with a meaning, the same everywhere: green settled or accepted, blue
 * out with the customer, amber partly done, red late or refused, grey inert.
 */
const TONE_CLASSES: Record<StatusTone, string> = {
  neutral: "border-border bg-muted text-foreground",
  info: "border-transparent bg-sky-500/12 text-sky-700 dark:bg-sky-400/15 dark:text-sky-300",
  success:
    "border-transparent bg-emerald-500/12 text-emerald-700 dark:bg-emerald-400/15 dark:text-emerald-300",
  warning:
    "border-transparent bg-amber-500/15 text-amber-800 dark:bg-amber-400/15 dark:text-amber-300",
  danger: "border-transparent bg-red-500/12 text-red-700 dark:bg-red-400/15 dark:text-red-300",
  muted: "border-transparent bg-muted text-muted-foreground",
}

export function StatusBadge({ status, className }: { status: string; className?: string }) {
  const tone = STATUS_TONES[status] ?? "neutral"
  return (
    <Badge variant="outline" className={cn(TONE_CLASSES[tone], className)}>
      {STATUS_LABELS[status] ?? status}
    </Badge>
  )
}

export function ToneBadge({ tone, children }: { tone: StatusTone; children: React.ReactNode }) {
  return (
    <Badge variant="outline" className={TONE_CLASSES[tone]}>
      {children}
    </Badge>
  )
}
