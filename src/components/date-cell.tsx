import { useTimeZone } from "@/hooks/use-time-zone"
import { formatDate, formatDateTime } from "@/lib/time"

/** A date in the viewer's time zone, with the full date and time on hover. */
export function DateCell({
  at,
  withTime = false,
  never = "Never",
}: {
  at: number | null
  withTime?: boolean
  never?: string
}) {
  const timeZone = useTimeZone()
  if (at === null) return <span className="text-muted-foreground">{never}</span>
  return (
    <time dateTime={new Date(at).toISOString()} title={formatDateTime(at, timeZone)}>
      {withTime ? formatDateTime(at, timeZone) : formatDate(at, timeZone)}
    </time>
  )
}
