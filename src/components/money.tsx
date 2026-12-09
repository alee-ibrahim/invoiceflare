import { cn } from "cn"
import { formatAmount } from "@/lib/money"

/**
 * An amount followed by its currency code ("1,104,518.00 MVR"), figures aligned.
 * The code is smaller than the figure but stays readable: medium weight, the
 * figure's own colour at 80%, never under 12 px.
 */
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
      {formatAmount(value)}
      {!hideCurrency && (
        <span className="ml-[0.3em] text-[max(12px,0.68em)] font-medium opacity-80">
          {currency}
        </span>
      )}
    </span>
  )
}
