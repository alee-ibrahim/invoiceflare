/** A date range: all dates, a preset (this month, this year…) or two dates. */
import { Input } from "@/components/ui/input"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { addMonths, endOfMonth, startOfMonth } from "@/lib/dates"

export function rangePresets(today: string) {
  const year = today.slice(0, 4)
  const month = startOfMonth(today)
  const q = Math.floor((Number(today.slice(5, 7)) - 1) / 3)
  const qStart = `${year}-${String(q * 3 + 1).padStart(2, "0")}-01`
  return [
    { label: "This month", from: month, to: today },
    { label: "Last month", from: addMonths(month, -1), to: endOfMonth(addMonths(month, -1)) },
    { label: "This quarter", from: qStart, to: today },
    { label: "This year", from: `${year}-01-01`, to: today },
    { label: "Last year", from: `${Number(year) - 1}-01-01`, to: `${Number(year) - 1}-12-31` },
    { label: "Last 12 months", from: addMonths(month, -11), to: today },
  ]
}

export function RangeFilter({
  from,
  to,
  today,
  onChange,
}: {
  from?: string
  to?: string
  today: string
  onChange: (range: { from?: string; to?: string }) => void
}) {
  const options = rangePresets(today)
  const current =
    !from && !to ? "all" : (options.find((p) => p.from === from && p.to === to)?.label ?? "")
  return (
    <div className="grid gap-2 sm:flex sm:flex-wrap sm:items-center">
      <NativeSelect
        className="w-full sm:w-44"
        value={current}
        aria-label="Dates"
        onChange={(e) => {
          if (e.target.value === "all") return onChange({ from: undefined, to: undefined })
          const p = options.find((o) => o.label === e.target.value)
          if (p) onChange({ from: p.from, to: p.to })
        }}
      >
        <NativeSelectOption value="all">All dates</NativeSelectOption>
        {options.map((p) => (
          <NativeSelectOption key={p.label} value={p.label}>
            {p.label}
          </NativeSelectOption>
        ))}
        <NativeSelectOption value="">Custom range</NativeSelectOption>
      </NativeSelect>
      <div className="grid grid-cols-2 gap-2">
        <Input
          type="date"
          aria-label="From"
          className="sm:w-40"
          value={from ?? ""}
          onChange={(e) => onChange({ from: e.target.value || undefined, to })}
        />
        <Input
          type="date"
          aria-label="To"
          className="sm:w-40"
          value={to ?? ""}
          onChange={(e) => onChange({ from, to: e.target.value || undefined })}
        />
      </div>
    </div>
  )
}
