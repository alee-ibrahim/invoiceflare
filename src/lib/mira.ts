/**
 * Maldives GST: taxable periods, filing deadlines and the figures of a GST
 * return. Sources for every rule here are listed in docs/mira.md.
 */
import { addMonths, endOfMonth } from "./dates"
import type { TaxCategory } from "./totals"

/** GST rates in force (basis points). General 8% since 1 Jan 2023; tourism 17% since 1 Jul 2025. */
export const GST_RATES = {
  general: 800,
  tourism: 1700,
} as const

export type GstSector = keyof typeof GST_RATES

export const SECTOR_FORMS: Record<GstSector, { form: string; name: string; currency: string }> = {
  general: { form: "MIRA 205", name: "GST Return (General Goods and Services)", currency: "MVR" },
  tourism: { form: "MIRA 206", name: "GST Return (Tourism Goods and Services)", currency: "USD" },
}

/** Rates offered in the editor. */
export const RATE_PRESETS = [
  { label: "General 8%", rate: 800 },
  { label: "Tourism 17%", rate: 1700 },
] as const

export type FilingPeriod = "monthly" | "quarterly"

/** "2026-M03" or "2026-Q1". */
export type PeriodId = string

const PERIOD_PATTERN = /^(\d{4})-(M(0[1-9]|1[0-2])|Q[1-4])$/

export function isPeriodId(value: string): boolean {
  return PERIOD_PATTERN.test(value)
}

/** The taxable period a date falls in. */
export function periodOf(date: string, filing: FilingPeriod): PeriodId {
  const year = date.slice(0, 4)
  const month = Number(date.slice(5, 7))
  return filing === "monthly"
    ? `${year}-M${String(month).padStart(2, "0")}`
    : `${year}-Q${Math.ceil(month / 3)}`
}

export function periodRange(id: PeriodId): { start: string; end: string } {
  const match = PERIOD_PATTERN.exec(id)
  if (!match) throw new RangeError(`Not a period: ${id}`)
  const year = match[1]!
  const part = match[2]!
  if (part.startsWith("M")) {
    const start = `${year}-${part.slice(1)}-01`
    return { start, end: endOfMonth(start) }
  }
  const quarter = Number(part.slice(1))
  const start = `${year}-${String((quarter - 1) * 3 + 1).padStart(2, "0")}-01`
  return { start, end: endOfMonth(addMonths(start, 2)) }
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

/** "Dec 2026" or "Q4 2026 (Oct to Dec)". */
export function periodLabel(id: PeriodId): string {
  const { start, end } = periodRange(id)
  const year = start.slice(0, 4)
  const first = MONTHS[Number(start.slice(5, 7)) - 1]!
  if (id.includes("-M")) return `${first} ${year}`
  const last = MONTHS[Number(end.slice(5, 7)) - 1]!
  return `${id.slice(5)} ${year} (${first} to ${last})`
}

/**
 * The return and payment are due by the 28th of the month after the period.
 * (A deadline on a weekend or public holiday moves to the next working day;
 * holidays are not known here, so this is the statutory date.)
 */
export function filingDueDate(id: PeriodId): string {
  const { end } = periodRange(id)
  return `${addMonths(end.slice(0, 8) + "01", 1).slice(0, 8)}28`
}

export function previousPeriod(id: PeriodId, filing: FilingPeriod): PeriodId {
  const { start } = periodRange(id)
  return periodOf(addMonths(start, filing === "monthly" ? -1 : -3), filing)
}

/** The current period and the `count - 1` before it, newest first. */
export function recentPeriods(today: string, filing: FilingPeriod, count: number): Array<PeriodId> {
  const out: Array<PeriodId> = [periodOf(today, filing)]
  while (out.length < count) out.push(previousPeriod(out[out.length - 1]!, filing))
  return out
}

/** One tax bucket of an issued invoice or credit note, in MVR. */
export interface SaleRow {
  kind: "invoice" | "credit_note"
  category: TaxCategory
  taxRate: number
  taxableMvr: number
  taxMvr: number
}

export interface PurchaseRow {
  amountMvr: number
  gstMvr: number
  claimable: boolean
}

export interface ReturnLine {
  taxRate: number
  /** Value excluding GST. */
  value: number
  tax: number
}

export interface GstReturnFigures {
  standardRated: Array<ReturnLine>
  standardRatedValue: number
  zeroRated: number
  exempt: number
  outOfScope: number
  totalSupplies: number
  outputTax: number
  /** Already netted into the figures above; shown for reference. */
  creditNotesValue: number
  creditNotesTax: number
  purchasesValue: number
  inputTaxClaimable: number
  inputTaxNotClaimed: number
  /** Positive: payable to MIRA. Negative: an excess of input tax. */
  netPayable: number
}

/**
 * The figures of a GST return, from the period's sales (invoices, less credit
 * notes) and purchases. Everything is in MVR minor units.
 */
export function gstReturnFigures(
  sales: ReadonlyArray<SaleRow>,
  purchases: ReadonlyArray<PurchaseRow>
): GstReturnFigures {
  const byRate = new Map<number, ReturnLine>()
  let zeroRated = 0
  let exempt = 0
  let outOfScope = 0
  let creditNotesValue = 0
  let creditNotesTax = 0

  for (const row of sales) {
    const sign = row.kind === "credit_note" ? -1 : 1
    const value = sign * row.taxableMvr
    const tax = sign * row.taxMvr
    if (row.kind === "credit_note") {
      creditNotesValue += row.taxableMvr
      creditNotesTax += row.taxMvr
    }
    switch (row.category) {
      case "standard": {
        const line = byRate.get(row.taxRate) ?? { taxRate: row.taxRate, value: 0, tax: 0 }
        line.value += value
        line.tax += tax
        byRate.set(row.taxRate, line)
        break
      }
      case "zero":
        zeroRated += value
        break
      case "exempt":
        exempt += value
        break
      case "out_of_scope":
        outOfScope += value
        break
    }
  }

  const standardRated = [...byRate.values()].sort((a, b) => b.taxRate - a.taxRate)
  const standardRatedValue = standardRated.reduce((s, l) => s + l.value, 0)
  const outputTax = standardRated.reduce((s, l) => s + l.tax, 0)
  const purchasesValue = purchases.reduce((s, p) => s + p.amountMvr - p.gstMvr, 0)
  const inputTaxClaimable = purchases.reduce((s, p) => s + (p.claimable ? p.gstMvr : 0), 0)
  const inputTaxNotClaimed = purchases.reduce((s, p) => s + (p.claimable ? 0 : p.gstMvr), 0)

  return {
    standardRated,
    standardRatedValue,
    zeroRated,
    exempt,
    outOfScope,
    totalSupplies: standardRatedValue + zeroRated + exempt + outOfScope,
    outputTax,
    creditNotesValue,
    creditNotesTax,
    purchasesValue,
    inputTaxClaimable,
    inputTaxNotClaimed,
    netPayable: outputTax - inputTaxClaimable,
  }
}

/** Income tax (Income Tax Act 25/2019) bands for a summary estimate, in MVR minor units. */
export const INCOME_TAX = {
  company: { taxFree: 50_000_000, rate: 1500 },
} as const

/**
 * A rough company income tax estimate on a year's profit: 0% on the first
 * MVR 500,000, 15% above. Not a computation of taxable income: no adjustments.
 */
export function companyIncomeTaxEstimate(profit: number): number {
  const taxable = Math.max(0, profit - INCOME_TAX.company.taxFree)
  return Math.round((taxable * INCOME_TAX.company.rate) / 10_000)
}
