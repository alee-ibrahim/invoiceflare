import { cn } from "cn"
import { formatAmount } from "@/lib/money"

/** An amount with its currency in a quieter tone, figures aligned. */
export function Money({
  value,
  currency = "MVR",
  className,
  hideCurrency = false,
}: {
  value: number
  currency?: string
  className?: string
  hideCurrency?: boolean
}) {
  return (
    <span className={cn("figures whitespace-nowrap", className)}>
      {!hideCurrency && <span className="mr-1 text-xs text-muted-foreground">{currency}</span>}
      {formatAmount(value)}
    </span>
  )
}
