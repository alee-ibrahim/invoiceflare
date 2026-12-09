/** Payments against invoices. Each one updates the invoice's paid figure and status. */
import { formatAmount, toMvr } from "@/lib/money"
import type { PaymentInput } from "@/lib/schemas"
import { attachmentsCleanup, deleteObjects } from "./attachments"
import { auditStatement } from "./audit"
import { likePattern, newId, now, pageOf } from "./db"
import type { Page, Scope } from "./db"
import { getDocumentRow, refreshInvoice } from "./documents"
import { invalid, notFound } from "./errors"

export interface PaymentSummary {
  id: string
  invoiceId: string
  invoiceNumber: string | null
  customerId: string
  customerName: string
  currency: "MVR" | "USD"
  date: string
  amount: number
  amountMvr: number
  method: string
  bank: string
  reference: string
  createdBy: string
  createdAt: number
  attachmentCount: number
}

interface PaymentRow {
  id: string
  invoice_id: string
  invoice_number: string | null
  customer_id: string
  customer_name: string
  currency: "MVR" | "USD"
  date: string
  amount: number
  amount_mvr: number
  method: string
  bank: string
  reference: string
  created_by: string
  created_at: number
  attachment_count?: number
}

const toSummary = (r: PaymentRow): PaymentSummary => ({
  id: r.id,
  invoiceId: r.invoice_id,
  invoiceNumber: r.invoice_number,
  customerId: r.customer_id,
  customerName: r.customer_name,
  currency: r.currency,
  date: r.date,
  amount: r.amount,
  amountMvr: r.amount_mvr,
  method: r.method,
  bank: r.bank,
  reference: r.reference,
  createdBy: r.created_by,
  createdAt: r.created_at,
  attachmentCount: r.attachment_count ?? 0,
})

export async function listPayments(
  s: Scope,
  opts: { q?: string; page: number; size?: number }
): Promise<Page<PaymentSummary>> {
  const db = s.db
  const size = opts.size ?? 25
  const where: Array<string> = ["p.business_id = ?"]
  const args: Array<unknown> = [s.bid]
  if (opts.q) {
    where.push(
      "(d.number LIKE ? ESCAPE '\\' OR d.customer_name LIKE ? ESCAPE '\\' OR p.reference LIKE ? ESCAPE '\\')"
    )
    const p = likePattern(opts.q)
    args.push(p, p, p)
  }
  const clause = where.length ? `WHERE ${where.join(" AND ")}` : ""
  const from = "FROM payments p JOIN documents d ON d.id = p.invoice_id"
  const [count, rows] = await db.batch([
    db.prepare(`SELECT COUNT(*) AS n ${from} ${clause}`).bind(...args),
    db
      .prepare(
        `SELECT p.*, d.number AS invoice_number, d.customer_name, d.currency,
          (SELECT COUNT(*) FROM attachments a WHERE a.business_id = p.business_id
            AND a.entity_type = 'payment' AND a.entity_id = p.id) AS attachment_count
         ${from} ${clause}
         ORDER BY p.date DESC, p.created_at DESC LIMIT ? OFFSET ?`
      )
      .bind(...args, size, (opts.page - 1) * size),
  ])
  const total = (count!.results[0] as { n: number }).n
  return pageOf((rows!.results as Array<PaymentRow>).map(toSummary), total, opts.page, size)
}

export async function recordPayment(
  s: Scope,
  input: PaymentInput,
  by: string,
  today: string
): Promise<string> {
  const db = s.db
  const invoice = await getDocumentRow(s, input.invoiceId)
  if (invoice.kind !== "invoice") throw invalid("Payments are recorded against invoices.")
  if (invoice.status === "draft") throw invalid("Issue the invoice before recording a payment.")
  if (invoice.status === "void") throw invalid("This invoice is void.")
  const balance = invoice.total - invoice.paid - invoice.credited
  if (input.amount > balance) {
    throw invalid(
      `That is more than the ${invoice.currency} ${formatAmount(balance)} still owed on ${invoice.number}.`
    )
  }
  const id = newId()
  await db.batch([
    db
      .prepare(
        `INSERT INTO payments (id, business_id, invoice_id, customer_id, date, amount, amount_mvr, method,
          bank, reference, notes, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        id,
        s.bid,
        invoice.id,
        invoice.customer_id,
        input.date,
        input.amount,
        toMvr(input.amount, invoice.exchange_rate),
        input.method,
        input.bank,
        input.reference,
        input.notes,
        by,
        now()
      ),
    auditStatement(s, {
      actor: by,
      action: "payment.create",
      entity: "invoice",
      entityId: invoice.id,
      summary: `Recorded ${invoice.currency} ${formatAmount(input.amount)} against ${invoice.number}${input.reference ? ` (ref ${input.reference})` : ""}`,
    }),
  ])
  await refreshInvoice(s, invoice.id, today)
  return id
}

export async function deletePayment(
  s: Scope,
  id: string,
  by: string,
  today: string,
  bucket?: R2Bucket
) {
  const db = s.db
  const row = await db
    .prepare(
      "SELECT p.*, d.number AS invoice_number, d.currency FROM payments p JOIN documents d ON d.id = p.invoice_id WHERE p.id = ? AND p.business_id = ?"
    )
    .bind(id, s.bid)
    .first<PaymentRow>()
  if (!row) throw notFound("That payment")
  const files = await attachmentsCleanup(s, "payment", id)
  await db.batch([
    files.statement,
    db.prepare("DELETE FROM payments WHERE id = ?").bind(id),
    auditStatement(s, {
      actor: by,
      action: "payment.delete",
      entity: "invoice",
      entityId: row.invoice_id,
      summary: `Removed a ${row.currency} ${formatAmount(row.amount)} payment from ${row.invoice_number}`,
    }),
  ])
  if (bucket) await deleteObjects(bucket, files.keys)
  await refreshInvoice(s, row.invoice_id, today)
}
