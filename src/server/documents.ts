/**
 * Quotes, invoices and credit notes. One table, one set of rules:
 *
 *   - Drafts have no number and can be edited or deleted.
 *   - Issuing assigns the next number and freezes an invoice or credit note;
 *     corrections after that are made with a credit note, or by voiding.
 *   - A quote stays editable until it is accepted, declined or converted.
 *   - An issued invoice's status follows its payments, credits and due date.
 *   - A business that is not GST-registered saves and issues documents without
 *     GST, whatever it is sent (src/lib/gst.ts).
 */
import { NO_GST, withoutGst } from "@/lib/gst"
import { FX_SCALE } from "@/lib/money"
import type { Party } from "@/lib/party"
import type { DocumentInput, DocumentsSearch } from "@/lib/schemas"
import type { DocumentKind, DocumentStatus } from "@/lib/status"
import { KIND_LABELS, invoiceStatus } from "@/lib/status"
import type { TaxBucket, TaxCategory, TaxMode } from "@/lib/totals"
import { computeTotals, mvrTotals } from "@/lib/totals"
import { attachmentsCleanup, deleteObjects } from "./attachments"
import { auditStatement } from "./audit"
import { isGstRegistered, takeNumber } from "./business"
import { customerParty, listContacts } from "./customers"
import { likePattern, newId, newToken, now, pageOf } from "./db"
import { ownProductIds } from "./products"
import { checkProject } from "./projects"
import type { Page, Scope } from "./db"
import { AppError, invalid, notFound } from "./errors"

export interface DocumentLine {
  id: string
  description: string
  unit: string
  quantity: number
  rate: number
  taxCategory: TaxCategory
  taxRate: number
  amount: number
  tax: number
  productId: string | null
}

export interface DocumentSummary {
  id: string
  kind: DocumentKind
  number: string | null
  status: DocumentStatus
  customerId: string
  customerName: string
  issueDate: string
  dueDate: string | null
  validUntil: string | null
  reference: string
  currency: "MVR" | "USD"
  total: number
  totalMvr: number
  /** Invoices: still owed, in the document's currency. */
  balance: number
  projectId: string | null
  createdAt: number
}

export interface PaymentRecord {
  id: string
  date: string
  amount: number
  amountMvr: number
  method: string
  bank: string
  reference: string
  notes: string
  createdBy: string
  createdAt: number
  attachmentCount: number
}

export interface EmailRecord {
  id: string
  at: number
  kind: string
  to: string
  cc: string
  subject: string
  provider: string
  status: "sent" | "failed"
  error: string | null
  sentBy: string
}

export interface DocumentDetail extends DocumentSummary {
  customerTin: string
  customerAddress: string
  customerContact: string
  customerPhone: string
  customerEmail: string
  exchangeRate: number
  taxMode: TaxMode
  subtotal: number
  taxTotal: number
  subtotalMvr: number
  taxTotalMvr: number
  paid: number
  credited: number
  notes: string
  /** Never printed, emailed or shared. */
  internalNotes: string
  terms: string
  lines: Array<DocumentLine>
  buckets: Array<TaxBucket>
  sourceQuote: { id: string; number: string | null } | null
  convertedInvoice: { id: string; number: string | null } | null
  creditedInvoice: { id: string; number: string | null } | null
  creditNotes: Array<{ id: string; number: string | null; total: number; status: string }>
  project: { id: string; name: string } | null
  payments: Array<PaymentRecord>
  emails: Array<EmailRecord>
  shareToken: string | null
  /** The file it was imported from, if any. */
  originalName: string | null
  recurringId: string | null
  issuedAt: number | null
  sentAt: number | null
  createdBy: string
  updatedAt: number
}

export interface DocumentRow {
  id: string
  business_id: string
  kind: DocumentKind
  number: string | null
  status: DocumentStatus
  customer_id: string
  customer_name: string
  customer_tin: string
  customer_address: string
  customer_contact: string
  customer_phone: string
  customer_email: string
  issue_date: string
  due_date: string | null
  valid_until: string | null
  reference: string
  currency: "MVR" | "USD"
  exchange_rate: number
  tax_mode: TaxMode
  subtotal: number
  tax_total: number
  total: number
  subtotal_mvr: number
  tax_total_mvr: number
  total_mvr: number
  paid: number
  credited: number
  notes: string
  internal_notes: string
  terms: string
  source_quote_id: string | null
  converted_invoice_id: string | null
  credited_invoice_id: string | null
  recurring_id: string | null
  project_id: string | null
  share_token: string | null
  original_key: string | null
  original_name: string | null
  issued_at: number | null
  sent_at: number | null
  voided_at: number | null
  last_reminder_at: number | null
  reminders_sent: number
  created_by: string
  created_at: number
  updated_at: number
}

interface LineRow {
  id: string
  description: string
  unit: string
  quantity: number
  rate: number
  tax_category: TaxCategory
  tax_rate: number
  amount: number
  tax: number
  product_id: string | null
}

/**
 * A row as the business sees it: a draft left over from before GST was turned
 * off is shown without it, which is how it would be issued. The stored row is
 * untouched, so turning GST back on brings it back.
 */
function asShown(r: DocumentRow, registered: boolean): DocumentRow {
  if (registered || r.status !== "draft") return r
  return {
    ...r,
    tax_total: 0,
    total: r.subtotal,
    tax_total_mvr: 0,
    total_mvr: r.subtotal_mvr,
  }
}

const toSummary = (r: DocumentRow): DocumentSummary => ({
  id: r.id,
  kind: r.kind,
  number: r.number,
  status: r.status,
  customerId: r.customer_id,
  customerName: r.customer_name,
  issueDate: r.issue_date,
  dueDate: r.due_date,
  validUntil: r.valid_until,
  reference: r.reference,
  currency: r.currency,
  total: r.total,
  totalMvr: r.total_mvr,
  balance:
    r.kind === "invoice" && r.status !== "void" && r.status !== "draft"
      ? r.total - r.paid - r.credited
      : 0,
  projectId: r.project_id,
  createdAt: r.created_at,
})

const toLine = (r: LineRow): DocumentLine => ({
  id: r.id,
  description: r.description,
  unit: r.unit,
  quantity: r.quantity,
  rate: r.rate,
  taxCategory: r.tax_category,
  taxRate: r.tax_rate,
  amount: r.amount,
  tax: r.tax,
  productId: r.product_id,
})

export async function getDocumentRow(s: Scope, id: string): Promise<DocumentRow> {
  const db = s.db
  const row = await db
    .prepare("SELECT * FROM documents WHERE id = ? AND business_id = ?")
    .bind(id, s.bid)
    .first<DocumentRow>()
  if (!row) throw notFound("That document")
  return row
}

export async function listDocuments(
  s: Scope,
  kind: DocumentKind,
  search: DocumentsSearch,
  size = 25
): Promise<Page<DocumentSummary>> {
  const db = s.db
  const where = ["business_id = ?", "kind = ?"]
  const args: Array<unknown> = [s.bid, kind]
  if (search.status === "unpaid") {
    where.push("status IN ('sent', 'partial', 'overdue')")
  } else if (search.status) {
    where.push("status = ?")
    args.push(search.status)
  }
  if (search.customer) {
    where.push("customer_id = ?")
    args.push(search.customer)
  }
  if (search.project) {
    where.push("project_id = ?")
    args.push(search.project)
  }
  if (search.q) {
    where.push(
      "(number LIKE ? ESCAPE '\\' OR customer_name LIKE ? ESCAPE '\\' OR reference LIKE ? ESCAPE '\\')"
    )
    const p = likePattern(search.q)
    args.push(p, p, p)
  }
  const clause = `WHERE ${where.join(" AND ")}`
  const [count, rows] = await db.batch([
    db.prepare(`SELECT COUNT(*) AS n FROM documents ${clause}`).bind(...args),
    db
      .prepare(
        `SELECT * FROM documents ${clause}
         ORDER BY issue_date DESC, created_at DESC LIMIT ? OFFSET ?`
      )
      .bind(...args, size, (search.page - 1) * size),
  ])
  const total = (count!.results[0] as { n: number }).n
  const registered = await isGstRegistered(s)
  return pageOf(
    (rows!.results as Array<DocumentRow>).map((r) => toSummary(asShown(r, registered))),
    total,
    search.page,
    size
  )
}

export async function getDocument(s: Scope, id: string): Promise<DocumentDetail> {
  const db = s.db
  const registered = await isGstRegistered(s)
  const row = asShown(await getDocumentRow(s, id), registered)
  const linkedIds = [row.source_quote_id, row.converted_invoice_id, row.credited_invoice_id].filter(
    (v): v is string => v !== null
  )
  const [lines, payments, credits, emails, linked, project] = await db.batch([
    db.prepare("SELECT * FROM document_lines WHERE document_id = ? ORDER BY position").bind(id),
    db
      .prepare(
        `SELECT p.*, (SELECT COUNT(*) FROM attachments a WHERE a.business_id = p.business_id
           AND a.entity_type = 'payment' AND a.entity_id = p.id) AS attachment_count
         FROM payments p WHERE p.invoice_id = ? ORDER BY p.date, p.created_at`
      )
      .bind(id),
    db
      .prepare(
        "SELECT id, number, total, status FROM documents WHERE credited_invoice_id = ? ORDER BY created_at"
      )
      .bind(id),
    db.prepare("SELECT * FROM email_log WHERE document_id = ? ORDER BY at DESC").bind(id),
    db
      .prepare(
        `SELECT id, number FROM documents WHERE id IN (${linkedIds.map(() => "?").join(",") || "NULL"})`
      )
      .bind(...linkedIds),
    db
      .prepare("SELECT id, name FROM projects WHERE id = ? AND business_id = ?")
      .bind(row.project_id ?? "", s.bid),
  ])
  const stored = (lines!.results as Array<LineRow>).map(toLine)
  const lineList =
    registered || row.status !== "draft"
      ? stored
      : withoutGst(stored).map((l) => ({ ...l, tax: 0 }))
  const linkedMap = new Map(
    (linked!.results as Array<{ id: string; number: string | null }>).map((r) => [r.id, r])
  )
  const link = (lid: string | null) =>
    lid ? (linkedMap.get(lid) ?? { id: lid, number: null }) : null
  const totals = computeTotals(lineList, row.tax_mode)

  return {
    ...toSummary(row),
    customerTin: row.customer_tin,
    customerAddress: row.customer_address,
    customerContact: row.customer_contact,
    customerPhone: row.customer_phone,
    customerEmail: row.customer_email,
    exchangeRate: row.exchange_rate,
    taxMode: row.tax_mode,
    subtotal: row.subtotal,
    taxTotal: row.tax_total,
    subtotalMvr: row.subtotal_mvr,
    taxTotalMvr: row.tax_total_mvr,
    paid: row.paid,
    credited: row.credited,
    notes: row.notes,
    internalNotes: row.internal_notes,
    terms: row.terms,
    lines: lineList,
    buckets: totals.buckets,
    sourceQuote: link(row.source_quote_id),
    convertedInvoice: link(row.converted_invoice_id),
    creditedInvoice: link(row.credited_invoice_id),
    creditNotes: credits!.results as Array<{
      id: string
      number: string | null
      total: number
      status: string
    }>,
    project: (project!.results[0] as { id: string; name: string } | undefined) ?? null,
    payments: (
      payments!.results as Array<{
        id: string
        date: string
        amount: number
        amount_mvr: number
        method: string
        bank: string
        reference: string
        notes: string
        created_by: string
        created_at: number
        attachment_count: number
      }>
    ).map((p) => ({
      id: p.id,
      date: p.date,
      amount: p.amount,
      amountMvr: p.amount_mvr,
      method: p.method,
      bank: p.bank,
      reference: p.reference,
      notes: p.notes,
      attachmentCount: p.attachment_count,
      createdBy: p.created_by,
      createdAt: p.created_at,
    })),
    emails: (
      emails!.results as Array<{
        id: string
        at: number
        kind: string
        to_addrs: string
        cc_addrs: string
        subject: string
        provider: string
        status: "sent" | "failed"
        error: string | null
        sent_by: string
      }>
    ).map((e) => ({
      id: e.id,
      at: e.at,
      kind: e.kind,
      to: e.to_addrs,
      cc: e.cc_addrs,
      subject: e.subject,
      provider: e.provider,
      status: e.status,
      error: e.error,
      sentBy: e.sent_by,
    })),
    shareToken: row.share_token,
    originalName: row.original_key ? (row.original_name ?? "original.pdf") : null,
    recurringId: row.recurring_id,
    issuedAt: row.issued_at,
    sentAt: row.sent_at,
    createdBy: row.created_by,
    updatedAt: row.updated_at,
  }
}

/** The customer as a new document freezes them. */
export async function customerSnapshot(
  s: Scope,
  customerId: string,
  kind: DocumentKind
): Promise<Party> {
  const db = s.db
  const c = await db
    .prepare(
      "SELECT name, tin, address, phone, email FROM customers WHERE id = ? AND business_id = ?"
    )
    .bind(customerId, s.bid)
    .first<{ name: string; tin: string; address: string; phone: string; email: string }>()
  if (!c) throw invalid("Pick a customer.")
  const contacts = await listContacts(s, customerId)
  return customerParty(c, contacts, kind === "quote" ? "quote" : "invoice")
}

function checkInput(kind: DocumentKind, input: DocumentInput) {
  if (input.currency === "MVR" && input.exchangeRate !== FX_SCALE) {
    throw invalid("An MVR document's exchange rate is 1.")
  }
  if (kind === "invoice" && input.dueDate && input.dueDate < input.issueDate) {
    throw invalid("The due date is before the issue date.")
  }
  if (kind === "quote" && input.validUntil && input.validUntil < input.issueDate) {
    throw invalid("The quote expires before it is issued.")
  }
  if (kind === "credit_note" && !input.creditedInvoiceId) {
    throw invalid("A credit note must name the invoice it credits.")
  }
  // Negative lines (discounts) are fine, as long as the total is not negative.
}

function lineStatements(
  db: D1Database,
  documentId: string,
  input: DocumentInput,
  products: ReadonlySet<string>
): { statements: Array<D1PreparedStatement>; totals: ReturnType<typeof computeTotals> } {
  const totals = computeTotals(input.lines, input.taxMode)
  if (totals.total < 0) throw invalid("The total can't be negative.")
  const statements = [
    db.prepare("DELETE FROM document_lines WHERE document_id = ?").bind(documentId),
    ...input.lines.map((line, position) => {
      const t = totals.lines[position]!
      return db
        .prepare(
          `INSERT INTO document_lines (id, document_id, position, description, unit, quantity, rate,
            tax_category, tax_rate, amount, tax, product_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          newId(),
          documentId,
          position,
          line.description,
          line.unit,
          line.quantity,
          line.rate,
          line.taxCategory,
          t.taxRate,
          t.amount,
          t.tax,
          line.productId && products.has(line.productId) ? line.productId : null
        )
    }),
  ]
  return { statements, totals }
}

async function checkCreditedInvoice(
  s: Scope,
  input: DocumentInput,
  creditTotal: number,
  excludeCreditId?: string
) {
  const db = s.db
  const invoice = await getDocumentRow(s, input.creditedInvoiceId!)
  if (invoice.kind !== "invoice" || invoice.status === "draft" || invoice.status === "void") {
    throw invalid("Credit notes can only be raised against an issued invoice.")
  }
  if (invoice.customer_id !== input.customerId) throw invalid("That invoice is another customer's.")
  if (invoice.currency !== input.currency) {
    throw invalid(`The credit note must be in ${invoice.currency}, like the invoice.`)
  }
  const pending = await db
    .prepare(
      `SELECT COALESCE(SUM(total), 0) AS n FROM documents
       WHERE credited_invoice_id = ? AND status = 'issued' AND id <> ?`
    )
    .bind(invoice.id, excludeCreditId ?? "")
    .first<{ n: number }>()
  const room = invoice.total - invoice.paid - (pending?.n ?? 0)
  if (creditTotal > room) {
    throw invalid(`The credit is more than what is still owed on ${invoice.number}.`)
  }
  return invoice
}

/** The input as it may be saved: without GST for a business that is not registered. */
async function allowedInput(s: Scope, input: DocumentInput): Promise<DocumentInput> {
  return (await isGstRegistered(s)) ? input : { ...input, lines: withoutGst(input.lines) }
}

export async function createDocument(
  s: Scope,
  kind: DocumentKind,
  raw: DocumentInput,
  by: string,
  extra: { recurringId?: string; sourceQuoteId?: string } = {}
): Promise<string> {
  const db = s.db
  const input = await allowedInput(s, raw)
  checkInput(kind, input)
  const customer = await customerSnapshot(s, input.customerId, kind)
  // Credit notes follow the invoice they credit.
  const projectId = kind === "credit_note" ? null : await checkProject(s, input.projectId)
  const products = await ownProductIds(
    s,
    input.lines.map((l) => l.productId)
  )
  const id = newId()
  const { statements, totals } = lineStatements(db, id, input, products)
  if (kind === "credit_note") await checkCreditedInvoice(s, input, totals.total)
  const mvr = mvrTotals(totals, input.exchangeRate)
  const t = now()
  await db.batch([
    db
      .prepare(
        `INSERT INTO documents (id, business_id, kind, status, customer_id, customer_name, customer_tin,
          customer_address, customer_contact, customer_phone, customer_email,
          issue_date, due_date, valid_until, reference, currency, exchange_rate,
          tax_mode, subtotal, tax_total, total, subtotal_mvr, tax_total_mvr, total_mvr, notes, internal_notes, terms,
          source_quote_id, credited_invoice_id, recurring_id, project_id, created_by, created_at, updated_at)
         VALUES (?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        id,
        s.bid,
        kind,
        input.customerId,
        customer.name,
        customer.tin,
        customer.address,
        customer.contact,
        customer.phone,
        customer.email,
        input.issueDate,
        kind === "invoice" ? input.dueDate : null,
        kind === "quote" ? input.validUntil : null,
        input.reference,
        input.currency,
        input.exchangeRate,
        input.taxMode,
        totals.subtotal,
        totals.taxTotal,
        totals.total,
        mvr.subtotalMvr,
        mvr.taxTotalMvr,
        mvr.totalMvr,
        input.notes,
        input.internalNotes ?? "",
        input.terms,
        extra.sourceQuoteId ?? null,
        kind === "credit_note" ? input.creditedInvoiceId : null,
        extra.recurringId ?? null,
        projectId,
        by,
        t,
        t
      ),
    ...statements,
    auditStatement(s, {
      actor: by,
      action: `${kind}.create`,
      entity: kind,
      entityId: id,
      summary: `Drafted ${KIND_LABELS[kind].one.toLowerCase()} for ${customer.name}`,
    }),
  ])
  return id
}

function editable(row: DocumentRow): boolean {
  if (row.status === "draft") return true
  return row.kind === "quote" && row.status === "sent" && row.converted_invoice_id === null
}

export async function updateDocument(
  s: Scope,
  id: string,
  raw: DocumentInput,
  by: string
): Promise<void> {
  const db = s.db
  const input = await allowedInput(s, raw)
  const row = await getDocumentRow(s, id)
  if (!editable(row)) {
    throw new AppError(
      409,
      "LOCKED",
      row.kind === "quote"
        ? "This quote can no longer be edited."
        : `An issued ${KIND_LABELS[row.kind].one.toLowerCase()} can't be edited. Raise a credit note, or void it.`
    )
  }
  checkInput(row.kind, input)
  const customer = await customerSnapshot(s, input.customerId, row.kind)
  const projectId =
    row.kind === "credit_note"
      ? null
      : input.projectId === undefined
        ? row.project_id
        : await checkProject(s, input.projectId)
  const products = await ownProductIds(
    s,
    input.lines.map((l) => l.productId)
  )
  const { statements, totals } = lineStatements(db, id, input, products)
  if (row.kind === "credit_note") await checkCreditedInvoice(s, input, totals.total, id)
  const mvr = mvrTotals(totals, input.exchangeRate)
  await db.batch([
    db
      .prepare(
        `UPDATE documents SET customer_id = ?, customer_name = ?, customer_tin = ?, customer_address = ?,
          customer_contact = ?, customer_phone = ?, customer_email = ?,
          issue_date = ?, due_date = ?, valid_until = ?, reference = ?, currency = ?, exchange_rate = ?,
          tax_mode = ?, subtotal = ?, tax_total = ?, total = ?, subtotal_mvr = ?, tax_total_mvr = ?,
          total_mvr = ?, notes = ?, internal_notes = ?, terms = ?, credited_invoice_id = ?, project_id = ?,
          updated_at = ?
         WHERE id = ?`
      )
      .bind(
        input.customerId,
        customer.name,
        customer.tin,
        customer.address,
        customer.contact,
        customer.phone,
        customer.email,
        input.issueDate,
        row.kind === "invoice" ? input.dueDate : null,
        row.kind === "quote" ? input.validUntil : null,
        input.reference,
        input.currency,
        input.exchangeRate,
        input.taxMode,
        totals.subtotal,
        totals.taxTotal,
        totals.total,
        mvr.subtotalMvr,
        mvr.taxTotalMvr,
        mvr.totalMvr,
        input.notes,
        input.internalNotes ?? row.internal_notes,
        input.terms,
        row.kind === "credit_note" ? input.creditedInvoiceId : null,
        projectId,
        now(),
        id
      ),
    ...statements,
    auditStatement(s, {
      actor: by,
      action: `${row.kind}.update`,
      entity: row.kind,
      entityId: id,
      summary: `Edited ${row.number ?? `draft ${KIND_LABELS[row.kind].one.toLowerCase()}`} (total ${row.currency} ${(row.total / 100).toFixed(2)} → ${(totals.total / 100).toFixed(2)})`,
    }),
  ])
}

/** Recomputes an invoice's paid and credited figures and its status. */
export async function refreshInvoice(s: Scope, invoiceId: string, today: string): Promise<void> {
  const db = s.db
  const sums = await db
    .prepare(
      `SELECT
        (SELECT COALESCE(SUM(amount), 0) FROM payments WHERE invoice_id = ?1) AS paid,
        (SELECT COALESCE(SUM(total), 0) FROM documents WHERE credited_invoice_id = ?1 AND status = 'issued') AS credited`
    )
    .bind(invoiceId)
    .first<{ paid: number; credited: number }>()
  const row = await getDocumentRow(s, invoiceId)
  const status = invoiceStatus(
    {
      status: row.status,
      total: row.total,
      paid: sums!.paid,
      credited: sums!.credited,
      dueDate: row.due_date,
    },
    today
  )
  await db
    .prepare("UPDATE documents SET paid = ?, credited = ?, status = ?, updated_at = ? WHERE id = ?")
    .bind(sums!.paid, sums!.credited, status, now(), invoiceId)
    .run()
}

/**
 * Issues a draft: gives it its number and makes it final. Invoices become
 * "sent" (then follow their figures), quotes "sent", credit notes "issued".
 * Issuing an issued document is a no-op. A business that is not GST-registered
 * can't charge GST, so a draft from before it was turned off loses it here.
 */
export async function issueDocument(
  s: Scope,
  id: string,
  by: string,
  today: string
): Promise<DocumentRow> {
  const db = s.db
  const registered = await isGstRegistered(s)
  const row = asShown(await getDocumentRow(s, id), registered)
  if (row.status !== "draft") return row
  if (row.total < 0) throw invalid("The total can't be negative.")
  const lineCount = await db
    .prepare("SELECT COUNT(*) AS n FROM document_lines WHERE document_id = ?")
    .bind(id)
    .first<{ n: number }>()
  if (!lineCount?.n) throw invalid("Add at least one line first.")
  if (row.kind === "credit_note") {
    await checkCreditedInvoice(
      s,
      {
        customerId: row.customer_id,
        currency: row.currency,
        creditedInvoiceId: row.credited_invoice_id,
      } as DocumentInput,
      row.total,
      id
    )
  }
  const number = await takeNumber(s, row.kind, row.issue_date)
  const status = row.kind === "credit_note" ? "issued" : "sent"
  const t = now()
  await db.batch([
    ...(registered
      ? []
      : [
          db
            .prepare(
              `UPDATE document_lines SET tax_category = ?, tax_rate = ?, tax = 0 WHERE document_id =
                (SELECT id FROM documents WHERE id = ? AND status = 'draft')`
            )
            .bind(NO_GST.taxCategory, NO_GST.taxRate, id),
          db
            .prepare(
              `UPDATE documents SET tax_total = 0, total = subtotal, tax_total_mvr = 0,
                total_mvr = subtotal_mvr WHERE id = ? AND status = 'draft'`
            )
            .bind(id),
        ]),
    db
      .prepare(
        "UPDATE documents SET number = ?, status = ?, issued_at = ?, updated_at = ? WHERE id = ? AND status = 'draft'"
      )
      .bind(number, status, t, t, id),
    auditStatement(s, {
      actor: by,
      action: `${row.kind}.issue`,
      entity: row.kind,
      entityId: id,
      summary: `Issued ${number} to ${row.customer_name} for ${row.currency} ${(row.total / 100).toFixed(2)}`,
    }),
  ])
  if (row.kind === "invoice") await refreshInvoice(s, id, today)
  if (row.kind === "credit_note" && row.credited_invoice_id) {
    await refreshInvoice(s, row.credited_invoice_id, today)
  }
  return getDocumentRow(s, id)
}

export async function setQuoteStatus(
  s: Scope,
  id: string,
  status: "accepted" | "declined" | "sent",
  by: string
): Promise<void> {
  const db = s.db
  const row = await getDocumentRow(s, id)
  if (row.kind !== "quote") throw invalid("Only quotes can be accepted or declined.")
  if (row.status === "draft") throw invalid("Issue the quote first.")
  if (row.converted_invoice_id) throw invalid("This quote has already been converted.")
  await db.batch([
    db
      .prepare("UPDATE documents SET status = ?, updated_at = ? WHERE id = ?")
      .bind(status, now(), id),
    auditStatement(s, {
      actor: by,
      action: `quote.${status}`,
      entity: "quote",
      entityId: id,
      summary: `Marked ${row.number} ${status}`,
    }),
  ])
}

async function linesAsInput(s: Scope, id: string): Promise<DocumentInput["lines"]> {
  const db = s.db
  const { results } = await db
    .prepare("SELECT * FROM document_lines WHERE document_id = ? ORDER BY position")
    .bind(id)
    .all<LineRow>()
  return results.map((l) => ({
    description: l.description,
    unit: l.unit,
    quantity: l.quantity,
    rate: l.rate,
    taxCategory: l.tax_category,
    taxRate: l.tax_rate,
    productId: l.product_id,
  }))
}

/** A quote becomes a draft invoice with the same lines; the quote is marked accepted. */
export async function convertQuote(
  s: Scope,
  id: string,
  by: string,
  today: string,
  paymentTermsDays: number
): Promise<string> {
  const db = s.db
  const row = await getDocumentRow(s, id)
  if (row.kind !== "quote") throw invalid("Only quotes can be converted.")
  if (row.converted_invoice_id) return row.converted_invoice_id
  if (row.status === "declined") throw invalid("This quote was declined.")
  const customer = await db
    .prepare("SELECT payment_terms_days FROM customers WHERE id = ? AND business_id = ?")
    .bind(row.customer_id, s.bid)
    .first<{ payment_terms_days: number | null }>()
  const terms = customer?.payment_terms_days ?? paymentTermsDays
  const due = new Date(Date.parse(`${today}T00:00:00Z`) + terms * 86_400_000)
    .toISOString()
    .slice(0, 10)
  const invoiceId = await createDocument(
    s,
    "invoice",
    {
      customerId: row.customer_id,
      issueDate: today,
      dueDate: due,
      validUntil: null,
      reference: row.reference || row.number || "",
      currency: row.currency,
      exchangeRate: row.exchange_rate,
      taxMode: row.tax_mode,
      lines: await linesAsInput(s, id),
      notes: row.notes,
      internalNotes: row.internal_notes,
      terms: "",
      creditedInvoiceId: null,
      projectId: row.project_id,
    },
    by,
    { sourceQuoteId: id }
  )
  await db.batch([
    db
      .prepare(
        "UPDATE documents SET status = 'accepted', converted_invoice_id = ?, updated_at = ? WHERE id = ?"
      )
      .bind(invoiceId, now(), id),
    auditStatement(s, {
      actor: by,
      action: "quote.convert",
      entity: "quote",
      entityId: id,
      summary: `Converted ${row.number ?? "a draft quote"} to an invoice`,
    }),
  ])
  return invoiceId
}

/** A new draft with the same customer and lines, dated today. */
export async function duplicateDocument(s: Scope, id: string, by: string, today: string) {
  const row = await getDocumentRow(s, id)
  const kind = row.kind === "credit_note" ? "invoice" : row.kind
  const shift = (date: string | null) =>
    date
      ? new Date(
          Date.parse(`${today}T00:00:00Z`) +
            (Date.parse(`${date}T00:00:00Z`) - Date.parse(`${row.issue_date}T00:00:00Z`))
        )
          .toISOString()
          .slice(0, 10)
      : null
  return createDocument(
    s,
    kind,
    {
      customerId: row.customer_id,
      issueDate: today,
      dueDate: shift(row.due_date),
      validUntil: shift(row.valid_until),
      reference: "",
      currency: row.currency,
      exchangeRate: row.exchange_rate,
      taxMode: row.tax_mode,
      lines: await linesAsInput(s, id),
      notes: row.notes,
      internalNotes: row.internal_notes,
      terms: row.terms,
      creditedInvoiceId: null,
      projectId: row.project_id,
    },
    by
  )
}

/** Voids an issued invoice (with nothing paid or credited) or credit note. The number stays used. */
export async function voidDocument(s: Scope, id: string, by: string, today: string): Promise<void> {
  const db = s.db
  const row = await getDocumentRow(s, id)
  if (row.kind === "quote") throw invalid("Decline or delete a quote instead.")
  if (row.status === "draft") throw invalid("Delete the draft instead.")
  if (row.status === "void") return
  if (row.kind === "invoice" && (row.paid > 0 || row.credited > 0)) {
    throw invalid("Remove its payments and credit notes before voiding this invoice.")
  }
  await db.batch([
    db
      .prepare("UPDATE documents SET status = 'void', voided_at = ?, updated_at = ? WHERE id = ?")
      .bind(now(), now(), id),
    auditStatement(s, {
      actor: by,
      action: `${row.kind}.void`,
      entity: row.kind,
      entityId: id,
      summary: `Voided ${row.number}`,
    }),
  ])
  if (row.kind === "credit_note" && row.credited_invoice_id) {
    await refreshInvoice(s, row.credited_invoice_id, today)
  }
}

/** Drafts can be deleted, and quotes that were never converted. Issued invoices are voided instead. */
export async function deleteDocument(
  s: Scope,
  id: string,
  by: string,
  bucket?: R2Bucket
): Promise<void> {
  const db = s.db
  const row = await getDocumentRow(s, id)
  const deletable = row.status === "draft" || (row.kind === "quote" && !row.converted_invoice_id)
  if (!deletable)
    throw invalid("Only drafts and unconverted quotes can be deleted. Void it instead.")
  const files = await attachmentsCleanup(s, "document", id)
  await db.batch([
    files.statement,
    db
      .prepare("UPDATE documents SET converted_invoice_id = NULL WHERE converted_invoice_id = ?")
      .bind(id),
    db.prepare("UPDATE documents SET source_quote_id = NULL WHERE source_quote_id = ?").bind(id),
    db.prepare("DELETE FROM document_lines WHERE document_id = ?").bind(id),
    db.prepare("DELETE FROM documents WHERE id = ?").bind(id),
    auditStatement(s, {
      actor: by,
      action: `${row.kind}.delete`,
      entity: row.kind,
      entityId: id,
      summary: `Deleted ${row.number ?? "a draft"} (${row.customer_name})`,
    }),
  ])
  if (bucket) await deleteObjects(bucket, files.keys)
}

/** The document's public link token, made on first use. */
export async function ensureShareToken(s: Scope, id: string): Promise<string> {
  const db = s.db
  const row = await getDocumentRow(s, id)
  if (row.share_token) return row.share_token
  if (row.status === "draft") throw invalid("Issue the document before sharing it.")
  const token = newToken()
  await db
    .prepare("UPDATE documents SET share_token = ? WHERE id = ? AND share_token IS NULL")
    .bind(token, id)
    .run()
  return (await getDocumentRow(s, id)).share_token!
}

export async function revokeShareToken(s: Scope, id: string, by: string): Promise<void> {
  const db = s.db
  const row = await getDocumentRow(s, id)
  await db.batch([
    db.prepare("UPDATE documents SET share_token = NULL WHERE id = ?").bind(id),
    auditStatement(s, {
      actor: by,
      action: `${row.kind}.unshare`,
      entity: row.kind,
      entityId: id,
      summary: `Turned off the public link for ${row.number}`,
    }),
  ])
}

export async function documentByToken(db: D1Database, token: string): Promise<DocumentRow | null> {
  return db
    .prepare("SELECT * FROM documents WHERE share_token = ? AND status NOT IN ('draft', 'void')")
    .bind(token)
    .first<DocumentRow>()
}

/** Issued invoices the customer can still pay, for the payment dialog and credit notes. */
export async function openInvoices(s: Scope, customerId?: string): Promise<Array<DocumentSummary>> {
  const db = s.db
  const { results } = await db
    .prepare(
      `SELECT * FROM documents WHERE business_id = ? AND kind = 'invoice'
         AND status IN ('sent', 'partial', 'overdue')
       ${customerId ? "AND customer_id = ?" : ""} ORDER BY issue_date, created_at LIMIT 500`
    )
    .bind(s.bid, ...(customerId ? [customerId] : []))
    .all<DocumentRow>()
  return results.map(toSummary)
}
