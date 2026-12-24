import { formatDay } from "@/lib/dates"

/** The PDF's PAID stamp (src/server/pdf.ts) in HTML. Read out as "Paid, last payment 9 Dec 2026". */
export function PaidStamp({ date }: { date: string }) {
  return (
    <div
      role="img"
      aria-label={`Paid, last payment ${formatDay(date)}`}
      className="flex w-fit -rotate-8 flex-col items-center rounded-lg border-[3px] border-double border-emerald-700/80 px-5 py-1.5 text-emerald-700/90 select-none dark:border-emerald-400/80 dark:text-emerald-400/90"
    >
      <span className="text-2xl leading-none font-extrabold tracking-widest">PAID</span>
      <span className="mt-1 text-xs leading-none font-semibold">{formatDay(date)}</span>
    </div>
  )
}
