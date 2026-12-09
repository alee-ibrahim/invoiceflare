/**
 * MIRA's Excel statements, laid out as MIRA's own templates and the business's
 * earlier Invoice Ninja exports had them (docs/mira.md):
 *
 *   - Input Tax Statement (version 25.1): the claimable input tax of the
 *     period, one row per supplier tax invoice, with the GST split by the rate
 *     charged (6, 8, 12, 16, 17%), the taxable activity number and whether it
 *     was revenue or capital expenditure.
 *   - Output Tax Statement: sheet "TaxInvoices", one row per tax invoice to a
 *     customer with a TIN; sheet "OtherTransactions", one total row for sales to
 *     everyone else.
 *   - The GST return summary, with both statements, as one workbook.
 *
 * All amounts are MVR, converted at each document's own exchange rate.
 */
import { formatDay } from "@/lib/dates"
import { periodLabel } from "@/lib/mira"
import type { Sheet, StyledCell } from "@/lib/sheets"
import { dateToExcelSerial } from "@/lib/sheets"
import type { GstReturn } from "./reports"

export interface StatementBusiness {
  tin: string
  name: string
  taxableActivityNumber: string
}

const money = (minor: number): StyledCell => ({ v: minor / 100, s: "money" })
const date = (d: string): StyledCell => ({ v: dateToExcelSerial(d), s: "date" })
const header = (v: string): StyledCell => ({ v, s: "header" })
const bold = (v: string): StyledCell => ({ v, s: "bold" })

/** MIRA asks for "GST" in a TIN in capitals. */
export const miraTin = (tin: string) => tin.trim().toUpperCase()

/** The statement's GST columns, by rate. */
export const INPUT_TAX_RATES = [600, 800, 1200, 1600, 1700] as const

/** The statement column for a rate: the exact one, else the nearest. */
export function rateColumn(rateBp: number): number {
  let best = 0
  for (let i = 1; i < INPUT_TAX_RATES.length; i++) {
    if (Math.abs(INPUT_TAX_RATES[i]! - rateBp) < Math.abs(INPUT_TAX_RATES[best]! - rateBp)) best = i
  }
  return best
}

export const INPUT_TAX_HEADER = [
  "#",
  "Supplier TIN",
  "Supplier Name",
  "Supplier Invoice Number",
  "Invoice Date",
  "Invoice Total (excluding GST)",
  "GST Charged at 6%",
  "GST Charged at 8%",
  "GST Charged at 12%",
  "GST Charged at 16%",
  "GST Charged at 17%",
  "Your Taxable Activity Number",
  "Revenue / Capital",
] as const

/** The Input Tax Statement: MIRA's version 25.1 template, filled in. */
export function inputTaxStatement(ret: GstReturn, business: StatementBusiness): Sheet {
  const claimed = ret.purchases.filter((p) => p.claimable)
  const rows: Array<Array<StyledCell | string | number | null>> = [
    [null, null, null, null, null, null, null, null, null, null, null, null, "Version 25.1"],
    [{ v: "Input Tax Statement", s: "title" }],
    [],
    [bold("TIN:"), miraTin(business.tin)],
    [bold("Taxpayer Name:"), business.name],
    [bold("Taxable Period:"), `${formatDay(ret.start)} to ${formatDay(ret.end)}`],
    [],
    [
      'Write "Revenue" to indicate revenue expenditure and "Capital" to indicate capital expenditure.',
    ],
    [],
    INPUT_TAX_HEADER.map(header),
    ...claimed.map((p, i) => {
      const gst: Array<StyledCell> = INPUT_TAX_RATES.map(() => money(0))
      gst[rateColumn(p.gstRate)] = money(p.gstMvr)
      return [
        i + 1,
        miraTin(p.vendorTin),
        p.vendor,
        p.billNumber,
        date(p.date),
        money(p.totalMvr - p.gstMvr),
        ...gst,
        business.taxableActivityNumber,
        p.expenditure === "capital" ? "Capital" : "Revenue",
      ]
    }),
  ]
  return {
    name: "Input Tax Statement",
    rows,
    cols: [6.7, 15.7, 30.7, 15.7, 16.7, 15.7, 12.7, 12.7, 12.7, 12.7, 12.7, 15.7, 11.5],
    merges: ["A2:M2"],
    rowHeights: { 2: 23.5, 10: 30 },
    boldFirstRow: false,
  }
}

export const TAX_INVOICES_HEADER = [
  "Customer TIN",
  "Customer Name",
  "Invoice No.",
  "Invoice Date",
  "Value of Supplies Subject to GST at 8% or 17%",
  "Value of Zero-Rated Supplies",
  "Value of Exempt Supplies",
  "Value of Out-of-Scope Supplies",
  "Your Taxable Activity No.",
] as const

export const OTHER_TRANSACTIONS_HEADER = [
  "Your Taxable Activity No.",
  "Value of Supplies Subject to GST at 8% or 17%",
  "Value of Zero-Rated Supplies",
  "Value of Exempt Supplies",
  "Value of Out-of-Scope Supplies",
] as const

/**
 * The Output Tax Statement. Tax invoices (and credit notes, as negative
 * values) to customers with a TIN are listed one by one; everything else is
 * one total. Values exclude GST.
 */
export function outputTaxStatement(ret: GstReturn, business: StatementBusiness): Array<Sheet> {
  const registered = ret.sales.filter((s) => miraTin(s.customerTin) !== "")
  const others = ret.sales.filter((s) => miraTin(s.customerTin) === "")
  const activity = business.taxableActivityNumber || "1"
  const sum = (key: "standardMvr" | "zeroRatedMvr" | "exemptMvr" | "outOfScopeMvr") =>
    others.reduce((total, s) => total + s[key], 0)
  return [
    {
      name: "TaxInvoices",
      rows: [
        TAX_INVOICES_HEADER.map(header),
        ...registered.map((s) => [
          miraTin(s.customerTin),
          s.customerName,
          s.number,
          date(s.date),
          money(s.standardMvr),
          money(s.zeroRatedMvr),
          money(s.exemptMvr),
          money(s.outOfScopeMvr),
          activity,
        ]),
      ],
      cols: [16, 32, 18, 16, 20, 18, 18, 18, 16],
      rowHeights: { 1: 45 },
      boldFirstRow: false,
    },
    {
      name: "OtherTransactions",
      rows: [
        OTHER_TRANSACTIONS_HEADER.map(header),
        ...(others.length
          ? [
              [
                activity,
                money(sum("standardMvr")),
                money(sum("zeroRatedMvr")),
                money(sum("exemptMvr")),
                money(sum("outOfScopeMvr")),
              ],
            ]
          : []),
      ],
      cols: [16, 20, 18, 18, 18],
      rowHeights: { 1: 45 },
      boldFirstRow: false,
    },
  ]
}

/** The return's figures: one sheet to check the statements against before filing. */
export function returnSummary(ret: GstReturn, business: StatementBusiness, form: string): Sheet {
  const f = ret.figures
  const line = (label: string, value: number | null, tax: number | null) => [
    label,
    value === null ? null : money(value),
    tax === null ? null : money(tax),
  ]
  return {
    name: "GST Return",
    rows: [
      [{ v: `${form}: ${periodLabel(ret.period)}`, s: "title" }],
      [bold("TIN:"), miraTin(business.tin)],
      [bold("Taxpayer Name:"), business.name],
      [bold("Taxable Period:"), `${formatDay(ret.start)} to ${formatDay(ret.end)}`],
      [bold("Due by:"), date(ret.dueDate)],
      [],
      [header("Supplies"), header("Value excl. GST (MVR)"), header("GST (MVR)")],
      ...f.standardRated.map((l) => line(`Standard-rated at ${l.taxRate / 100}%`, l.value, l.tax)),
      line("Zero-rated", f.zeroRated, null),
      line("Exempt", f.exempt, null),
      line("Out of scope", f.outOfScope, null),
      line("Total supplies", f.totalSupplies, f.outputTax),
      [],
      line("Output tax", null, f.outputTax),
      line("Input tax claimable (Input Tax Statement)", f.purchasesValue, f.inputTaxClaimable),
      line(f.netPayable >= 0 ? "Net GST payable" : "Excess input tax", null, f.netPayable),
      [],
      line("Credit notes (already netted above)", -f.creditNotesValue, -f.creditNotesTax),
      line("GST paid but not claimable", null, f.inputTaxNotClaimed),
    ],
    cols: [44, 22, 18],
    boldFirstRow: false,
  }
}
