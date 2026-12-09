/** Document numbers. */

/** "INV-{YYYY}-" + 7 at 4 digits in 2026 -> "INV-2026-0007". */
export function formatNumber(prefix: string, n: number, padding: number, date: string): string {
  const resolved = prefix
    .replaceAll("{YYYY}", date.slice(0, 4))
    .replaceAll("{YY}", date.slice(2, 4))
    .replaceAll("{MM}", date.slice(5, 7))
  return `${resolved}${String(n).padStart(padding, "0")}`
}
