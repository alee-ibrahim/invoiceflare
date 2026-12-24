/**
 * What a quote, invoice or credit note says, in the order it says it. The PDF
 * (pdf.ts) and the shared link's page (shared-page.ts) both draw this and
 * nothing else about the document, so they cannot drift apart. Customers read
 * it: internal notes, projects and the like never belong here.
 */
import { formatDayNumeric } from "@/lib/dates"
import { documentShowsGst, documentTitle, printedTin } from "@/lib/gst"
import { formatAmount, formatFx, formatQuantity, formatRate } from "@/lib/money"
import { paidStamp } from "@/lib/status"
import { TAX_CATEGORY_LABELS } from "@/lib/totals"
import type { Business } from "./business"
import type { DocumentDetail, DocumentLine } from "./documents"

export interface TotalsRow {
  label: string
  value: string
  /** Shaded and bold: the total and the balance. */
  strong?: boolean
  /** The smaller print of the MVR equivalent. */
  small?: boolean
  /** Extra space above this row, to start a group. */
  gapBefore?: number
}

export interface DocumentContent {
  title: string
  /** The number, or "DRAFT". */
  number: string
  showsGst: boolean
  businessName: string
  /** Address, phone, email and TIN, a line each. */
  businessDetails: Array<string>
  /** Number, dates, reference and currency, labelled. */
  facts: Array<[string, string]>
  party: { heading: string; name: string; address: Array<string>; tin: string }
  /** A row per line, its cells in the order of `documentColumns` (pdf.ts). */
  lines: Array<Array<string>>
  totals: Array<TotalsRow>
  paid: { date: string } | null
  /** Payment details, notes and terms; empty ones are left out. */
  blocks: Array<{ heading: string; body: string }>
  footerNote: string
  /** The small print at the foot of the page. */
  footer: string
}

export function businessDetails(
  business: Pick<Business, "address" | "phone" | "email">,
  tin: string
): Array<string> {
  return [
    ...business.address.split("\n").filter(Boolean),
    business.phone ? `Phone: ${business.phone}` : "",
    business.email,
    tin ? `TIN: ${tin}` : "",
  ].filter(Boolean)
}

/** The address lines worth printing under `name`: blank lines and lines that only repeat the name are left out. */
export function addressLines(name: string, address: string): Array<string> {
  const same = (a: string) => a.trim().replace(/\s+/g, " ").toLowerCase()
  return address
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && same(l) !== same(name))
}

/** An amount taken off a total: "(324,000.00)". */
export function deduction(minor: number): string {
  return `(${formatAmount(minor)})`
}

/**
 * The totals rows of a document: sub total, GST by rate, total, then payments
 * and the MVR equivalent. Without GST the sub total is the total, so only the
 * total is shown.
 */
export function documentTotalsRows(
  doc: Pick<
    DocumentDetail,
    | "kind"
    | "status"
    | "currency"
    | "exchangeRate"
    | "subtotal"
    | "total"
    | "buckets"
    | "paid"
    | "credited"
    | "balance"
    | "subtotalMvr"
    | "taxTotalMvr"
    | "totalMvr"
  >,
  showsGst = true
): Array<TotalsRow> {
  const rows: Array<TotalsRow> = showsGst
    ? [{ label: "Sub Total (excl. GST)", value: formatAmount(doc.subtotal) }]
    : []
  for (const b of showsGst ? doc.buckets : []) {
    rows.push(
      b.category === "standard"
        ? {
            label: `GST ${formatRate(b.taxRate)} on ${formatAmount(b.taxable)}`,
            value: formatAmount(b.tax),
          }
        : {
            label: `${TAX_CATEGORY_LABELS[b.category]}, no GST, on ${formatAmount(b.taxable)}`,
            value: formatAmount(0),
          }
    )
  }
  rows.push({
    label: showsGst ? `Total (incl. GST) ${doc.currency}` : `Total ${doc.currency}`,
    value: formatAmount(doc.total),
    strong: true,
  })
  if (doc.kind === "invoice" && doc.status !== "draft" && (doc.credited > 0 || doc.paid > 0)) {
    if (doc.credited > 0) rows.push({ label: "Less credit notes", value: deduction(doc.credited) })
    if (doc.paid > 0) rows.push({ label: "Less payments received", value: deduction(doc.paid) })
    rows.push({
      label: `Balance due ${doc.currency}`,
      value: formatAmount(doc.balance),
      strong: true,
    })
  }
  if (doc.currency !== "MVR" && !showsGst) {
    rows.push({
      label: `Total in MVR at ${formatFx(doc.exchangeRate)} per ${doc.currency}`,
      value: formatAmount(doc.totalMvr),
      small: true,
      gapBefore: 8,
    })
  } else if (doc.currency !== "MVR") {
    rows.push(
      {
        label: `MVR equivalent at ${formatFx(doc.exchangeRate)} MVR per ${doc.currency}`,
        value: "",
        small: true,
        gapBefore: 8,
      },
      { label: "Value excl. GST (MVR)", value: formatAmount(doc.subtotalMvr), small: true },
      { label: "GST (MVR)", value: formatAmount(doc.taxTotalMvr), small: true },
      { label: "Total incl. GST (MVR)", value: formatAmount(doc.totalMvr), small: true }
    )
  }
  return rows
}

function gstCell(line: Pick<DocumentLine, "taxCategory" | "taxRate">): string {
  if (line.taxCategory === "standard") return formatRate(line.taxRate)
  if (line.taxCategory === "zero") return "0%"
  return line.taxCategory === "exempt" ? "Exempt" : "O/S"
}

const NUMBER_LABELS = {
  quote: "Quote No",
  invoice: "Invoice No",
  credit_note: "Credit Note No",
} as const

export function documentContent(business: Business, doc: DocumentDetail): DocumentContent {
  const showsGst = documentShowsGst(business.gstRegistered, doc)
  const title = documentTitle(doc.kind, showsGst)
  const number = doc.number ?? "DRAFT"
  const tin = printedTin(showsGst, business.tin)

  const facts: Array<[string, string]> = [
    [NUMBER_LABELS[doc.kind], number],
    ["Date", formatDayNumeric(doc.issueDate)],
  ]
  if (doc.kind === "invoice" && doc.dueDate) facts.push(["Due date", formatDayNumeric(doc.dueDate)])
  if (doc.kind === "quote" && doc.validUntil)
    facts.push(["Valid until", formatDayNumeric(doc.validUntil)])
  if (doc.kind === "credit_note" && doc.creditedInvoice) {
    facts.push(["For invoice", doc.creditedInvoice.number ?? ""])
  }
  if (doc.reference) facts.push(["Reference", doc.reference])
  facts.push(["Currency", doc.currency])

  const banks = business.bankAccounts
    .filter((b) => b.currency === doc.currency || business.bankAccounts.length <= 2)
    .map((b) => `${b.bank}: ${b.accountName}, ${b.accountNumber} (${b.currency})`)
    .join("\n")

  return {
    title,
    number,
    showsGst,
    businessName: business.name || "Your business",
    businessDetails: businessDetails(business, tin),
    facts,
    party: {
      heading: doc.kind === "quote" ? "QUOTATION FOR" : "BILL TO",
      name: doc.customerName,
      address: addressLines(doc.customerName, doc.customerAddress),
      tin: showsGst ? doc.customerTin : "",
    },
    lines: doc.lines.map((line, i) => [
      String(i + 1),
      line.description,
      line.unit,
      formatQuantity(line.quantity),
      formatAmount(line.rate),
      ...(showsGst ? [gstCell(line)] : []),
      formatAmount(line.amount),
    ]),
    totals: documentTotalsRows(doc, showsGst),
    paid: paidStamp(doc),
    blocks: [
      { heading: "PAYMENT DETAILS", body: doc.kind === "credit_note" ? "" : banks },
      { heading: "NOTES", body: doc.notes },
      { heading: doc.kind === "quote" ? "TERMS OF QUOTATION" : "TERMS", body: doc.terms },
    ].filter((b) => b.body.trim()),
    footerNote: business.footerNote,
    footer: [business.name, tin ? `TIN ${tin}` : "", `${title} ${number}`]
      .filter(Boolean)
      .join("  ·  "),
  }
}
