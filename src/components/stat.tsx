import { cn } from "cn"
import type * as React from "react"
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"

/**
 * Stat tiles: two to a row on phones (a lone last tile takes the whole row),
 * `cols` to a row from `sm` (or `xl` for four). `stack` puts them under each other
 * from `lg`, for a side column with only two.
 */
export function StatGrid({
  children,
  cols = 3,
  stack = false,
}: {
  children: React.ReactNode
  cols?: 2 | 3 | 4
  stack?: boolean
}) {
  return (
    <div
      className={cn(
        "grid grid-cols-2 gap-2 sm:gap-4 [&>*:last-child:nth-child(odd)]:col-span-2",
        cols === 3 && "sm:grid-cols-3 sm:[&>*:last-child:nth-child(odd)]:col-span-1",
        cols === 4 && "xl:grid-cols-4",
        stack && "lg:grid-cols-1"
      )}
    >
      {children}
    </div>
  )
}

const TONES = {
  default: "",
  good: "text-emerald-700 dark:text-emerald-400",
  bad: "text-red-700 dark:text-red-400",
}

/** One figure: a label, the value, an optional icon or badge and a hint. */
export function StatCard({
  label,
  value,
  hint,
  action,
  tone = "default",
  ring,
  large = false,
}: {
  label: React.ReactNode
  value: React.ReactNode
  hint?: React.ReactNode
  action?: React.ReactNode
  tone?: keyof typeof TONES
  /** Draws the card's outline in a warning colour. */
  ring?: "danger" | "warning"
  /** A little bigger from `sm` up, for the dashboard. */
  large?: boolean
}) {
  return (
    <Card
      size="sm"
      className={cn(
        "min-w-0",
        ring === "danger" && "ring-red-500/30",
        ring === "warning" && "ring-amber-500/40"
      )}
    >
      <CardHeader className="gap-0.5 sm:gap-1">
        <CardDescription className="text-xs sm:text-sm">{label}</CardDescription>
        {action && <CardAction>{action}</CardAction>}
        <CardTitle
          className={cn(
            "min-w-0 text-base! font-semibold sm:text-xl!",
            large && "lg:text-2xl!",
            TONES[tone]
          )}
        >
          {value}
        </CardTitle>
      </CardHeader>
      {hint && <CardContent className="text-xs text-muted-foreground">{hint}</CardContent>}
    </Card>
  )
}
