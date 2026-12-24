/**
 * Document statuses. Drafts, "sent" and "void" are set by people; for issued
 * invoices, partial, paid and overdue follow from the figures, and are
 * recomputed whenever a payment or credit note changes and by the daily cron.
 */

export const QUOTE_STATUSES = ["draft", "sent", "accepted", "declined", "expired"] as const
export type QuoteStatus = (typeof QUOTE_STATUSES)[number]

export const INVOICE_STATUSES = ["draft", "sent", "partial", "paid", "overdue", "void"] as const
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number]

export const CREDIT_NOTE_STATUSES = ["draft", "issued", "void"] as const
export type CreditNoteStatus = (typeof CREDIT_NOTE_STATUSES)[number]

export type DocumentStatus = QuoteStatus | InvoiceStatus | CreditNoteStatus

export const DOCUMENT_KINDS = ["quote", "invoice", "credit_note"] as const
export type DocumentKind = (typeof DOCUMENT_KINDS)[number]

export const KIND_LABELS: Record<DocumentKind, { one: string; many: string; title: string }> = {
  quote: { one: "Quote", many: "Quotes", title: "QUOTATION" },
  invoice: { one: "Invoice", many: "Invoices", title: "TAX INVOICE" },
  credit_note: { one: "Credit note", many: "Credit notes", title: "CREDIT NOTE" },
}

export interface InvoiceFigures {
  status: string
  total: number
  paid: number
  credited: number
  dueDate: string | null
}

/** What an issued invoice's status is, given its figures and today's date. */
export function invoiceStatus(invoice: InvoiceFigures, today: string): InvoiceStatus {
  if (invoice.status === "draft" || invoice.status === "void") return invoice.status
  const balance = invoice.total - invoice.paid - invoice.credited
  if (balance <= 0) return "paid"
  if (invoice.dueDate && invoice.dueDate < today) return "overdue"
  if (invoice.paid + invoice.credited > 0) return "partial"
  return "sent"
}

/**
 * Whether a document gets the PAID stamp, and the last payment's date to print
 * under it. Worked out each time and never stored, so removing a payment takes
 * the stamp away. An invoice settled by credit notes alone has the status
 * "paid", but nobody paid it, so it gets no stamp.
 */
export function paidStamp(doc: {
  kind: DocumentKind
  status: string
  payments: ReadonlyArray<{ date: string }>
}): { date: string } | null {
  if (doc.kind !== "invoice" || doc.status !== "paid" || !doc.payments.length) return null
  return { date: doc.payments.reduce((last, p) => (p.date > last ? p.date : last), "") }
}

/** A sent quote past its validity date has expired. Accepted or declined ones stay put. */
export function quoteStatus(quote: { status: string; validUntil: string | null }, today: string) {
  if (quote.status === "sent" && quote.validUntil && quote.validUntil < today) return "expired"
  return quote.status as QuoteStatus
}

/** Badge colours with a meaning: green settled, amber waiting, red late or refused, grey inert. */
export type StatusTone = "neutral" | "info" | "success" | "warning" | "danger" | "muted"

export const STATUS_TONES: Record<string, StatusTone> = {
  draft: "neutral",
  sent: "info",
  issued: "info",
  accepted: "success",
  paid: "success",
  partial: "warning",
  overdue: "danger",
  declined: "danger",
  expired: "muted",
  void: "muted",
}

export const STATUS_LABELS: Record<string, string> = {
  draft: "Draft",
  sent: "Sent",
  issued: "Issued",
  accepted: "Accepted",
  declined: "Declined",
  expired: "Expired",
  partial: "Partly paid",
  paid: "Paid",
  overdue: "Overdue",
  void: "Void",
}
