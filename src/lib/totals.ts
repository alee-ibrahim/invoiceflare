/**
 * Line and document totals. Shared by the editor (live totals) and the server
 * (the figures that are stored), so both always agree.
 *
 * GST is charged one of two ways, chosen per document:
 *   - "document": GST is worked out once, on the sum of the lines at each rate.
 *     One rounding per rate; this is how most paper invoices are done.
 *   - "line": GST is worked out and rounded on every line, then summed.
 * The two can differ by a laari or two; both are accepted practice.
 */
import { QTY_SCALE, divRound, toMvr } from "./money"

export const TAX_CATEGORIES = ["standard", "zero", "exempt", "out_of_scope"] as const
export type TaxCategory = (typeof TAX_CATEGORIES)[number]

export const TAX_CATEGORY_LABELS: Record<TaxCategory, string> = {
  standard: "Standard-rated",
  zero: "Zero-rated",
  exempt: "Exempt",
  out_of_scope: "Out of scope",
}

export type TaxMode = "line" | "document"

export interface LineInput {
  /** Thousandths. */
  quantity: number
  /** Minor units per unit. */
  rate: number
  taxCategory: TaxCategory
  /** Basis points; ignored unless the category is standard. */
  taxRate: number
}

export interface LineTotals {
  amount: number
  tax: number
  /** The rate actually applied (0 unless standard-rated). */
  taxRate: number
}

export interface TaxBucket {
  category: TaxCategory
  taxRate: number
  /** Value excluding GST. */
  taxable: number
  tax: number
}

export interface DocumentTotals {
  lines: Array<LineTotals>
  /** One per category and rate, in a stable order: standard rates high to low, then the rest. */
  buckets: Array<TaxBucket>
  subtotal: number
  taxTotal: number
  total: number
}

/** A line's value excluding GST: quantity × rate, rounded to the minor unit. */
export function lineAmount(quantity: number, rate: number): number {
  return divRound(quantity * rate, QTY_SCALE)
}

/** GST on a value excluding GST. */
export function taxOn(amount: number, rateBp: number): number {
  return divRound(amount * rateBp, 10_000)
}

export function effectiveRate(line: Pick<LineInput, "taxCategory" | "taxRate">): number {
  return line.taxCategory === "standard" ? line.taxRate : 0
}

const CATEGORY_ORDER: Record<TaxCategory, number> = {
  standard: 0,
  zero: 1,
  exempt: 2,
  out_of_scope: 3,
}

export function computeTotals(lines: ReadonlyArray<LineInput>, mode: TaxMode): DocumentTotals {
  const lineTotals = lines.map((line) => {
    const amount = lineAmount(line.quantity, line.rate)
    const taxRate = effectiveRate(line)
    return { amount, taxRate, tax: taxOn(amount, taxRate) }
  })

  const byKey = new Map<string, TaxBucket>()
  lines.forEach((line, i) => {
    const t = lineTotals[i]!
    const key = `${line.taxCategory}:${t.taxRate}`
    const bucket = byKey.get(key) ?? {
      category: line.taxCategory,
      taxRate: t.taxRate,
      taxable: 0,
      tax: 0,
    }
    bucket.taxable += t.amount
    bucket.tax += t.tax
    byKey.set(key, bucket)
  })

  const buckets = [...byKey.values()].sort(
    (a, b) => CATEGORY_ORDER[a.category] - CATEGORY_ORDER[b.category] || b.taxRate - a.taxRate
  )
  if (mode === "document") {
    // Once per rate, on the bucket's whole value. Lines then carry their share
    // of it so that they still add up: the last line at each rate takes the
    // rounding difference.
    for (const bucket of buckets) bucket.tax = taxOn(bucket.taxable, bucket.taxRate)
    for (const bucket of buckets) {
      const members = lineTotals.filter(
        (t, i) => lines[i]!.taxCategory === bucket.category && t.taxRate === bucket.taxRate
      )
      let left = bucket.tax
      members.forEach((t, i) => {
        if (i === members.length - 1) {
          t.tax = left
        } else {
          t.tax = taxOn(t.amount, t.taxRate)
          left -= t.tax
        }
      })
    }
  }

  const subtotal = buckets.reduce((sum, b) => sum + b.taxable, 0)
  const taxTotal = buckets.reduce((sum, b) => sum + b.tax, 0)
  return { lines: lineTotals, buckets, subtotal, taxTotal, total: subtotal + taxTotal }
}

/** The MVR figures stored beside a document's own, for MIRA and customer balances. */
export function mvrTotals(
  totals: Pick<DocumentTotals, "subtotal" | "taxTotal">,
  fx: number
): { subtotalMvr: number; taxTotalMvr: number; totalMvr: number } {
  const subtotalMvr = toMvr(totals.subtotal, fx)
  const taxTotalMvr = toMvr(totals.taxTotal, fx)
  return { subtotalMvr, taxTotalMvr, totalMvr: subtotalMvr + taxTotalMvr }
}

/**
 * The GST inside an amount that includes it (expenses are entered as the
 * receipt's total): 108.00 at 8% -> 8.00.
 */
export function taxIncluded(gross: number, rateBp: number): number {
  return gross - divRound(gross * 10_000, 10_000 + rateBp)
}
