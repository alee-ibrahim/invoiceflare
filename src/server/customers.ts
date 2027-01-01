/** Customers, their contacts, balances and statements. */
import type { Party } from "@/lib/party"
import type { ContactInput, CustomerInput } from "@/lib/schemas"
import { attachmentsCleanup, deleteObjects } from "./attachments"
import { auditStatement } from "./audit"
import { likePattern, newId, now, pageOf } from "./db"
import type { Page, Scope } from "./db"
import { AppError, notFound } from "./errors"

export interface Contact {
  id: string
  name: string
  role: string
  emails: string
  phone: string
  getsInvoices: boolean
  getsQuotes: boolean
  getsStatements: boolean
  getsReminders: boolean
}

export interface Customer {
  id: string
  name: string
  tin: string
  address: string
  phone: string
  email: string
  notes: string
  currency: "MVR" | "USD"
  paymentTermsDays: number | null
  createdAt: number
  updatedAt: number
  archived: boolean
}

export interface CustomerSummary extends Customer {
  /** Owed, in MVR: issued invoices less payments and credit notes. */
  balanceMvr: number
  overdueMvr: number
  invoiceCount: number
}

export interface CustomerDetail extends CustomerSummary {
  contacts: Array<Contact>
}

interface CustomerRow {
  id: string
  name: string
  tin: string
  address: string
  phone: string
  email: string
  notes: string
  currency: "MVR" | "USD"
  payment_terms_days: number | null
  created_at: number
  updated_at: number
  archived_at: number | null
  balance_mvr?: number
  overdue_mvr?: number
  invoice_count?: number
}

interface ContactRow {
  id: string
  name: string
  role: string
  emails: string
  phone: string
  gets_invoices: number
  gets_quotes: number
  gets_statements: number
  gets_reminders: number
}

const toCustomer = (r: CustomerRow): Customer => ({
  id: r.id,
  name: r.name,
  tin: r.tin,
  address: r.address,
  phone: r.phone,
  email: r.email,
  notes: r.notes,
  currency: r.currency,
  paymentTermsDays: r.payment_terms_days,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  archived: r.archived_at !== null,
})

const toSummary = (r: CustomerRow): CustomerSummary => ({
  ...toCustomer(r),
  balanceMvr: r.balance_mvr ?? 0,
  overdueMvr: r.overdue_mvr ?? 0,
  invoiceCount: r.invoice_count ?? 0,
})

const toContact = (r: ContactRow): Contact => ({
  id: r.id,
  name: r.name,
  role: r.role,
  emails: r.emails,
  phone: r.phone,
  getsInvoices: r.gets_invoices === 1,
  getsQuotes: r.gets_quotes === 1,
  getsStatements: r.gets_statements === 1,
  getsReminders: r.gets_reminders === 1,
})

/**
 * An invoice's balance in MVR: its MVR total scaled by the share still unpaid.
 * Expressed in SQL so lists can sort and sum on it.
 */
export const BALANCE_MVR_SQL = `CASE WHEN d.total = 0 THEN 0 ELSE
  CAST(ROUND(d.total_mvr * 1.0 * (d.total - d.paid - d.credited) / d.total) AS INTEGER) END`

const SUMMARY_SELECT = `SELECT c.*,
  COALESCE((SELECT SUM(${BALANCE_MVR_SQL}) FROM documents d
    WHERE d.customer_id = c.id AND d.kind = 'invoice' AND d.status IN ('sent', 'partial', 'overdue')), 0) AS balance_mvr,
  COALESCE((SELECT SUM(${BALANCE_MVR_SQL}) FROM documents d
    WHERE d.customer_id = c.id AND d.kind = 'invoice' AND d.status = 'overdue'), 0) AS overdue_mvr,
  (SELECT COUNT(*) FROM documents d
    WHERE d.customer_id = c.id AND d.kind = 'invoice' AND d.status <> 'draft') AS invoice_count
  FROM customers c`

export async function listCustomers(
  s: Scope,
  opts: { q?: string; page: number; archived?: boolean; size?: number }
): Promise<Page<CustomerSummary>> {
  const size = opts.size ?? 25
  const where = [
    "c.business_id = ?",
    opts.archived ? "c.archived_at IS NOT NULL" : "c.archived_at IS NULL",
  ]
  const args: Array<unknown> = [s.bid]
  if (opts.q) {
    where.push(
      "(c.name LIKE ? ESCAPE '\\' OR c.tin LIKE ? ESCAPE '\\' OR c.email LIKE ? ESCAPE '\\')"
    )
    const p = likePattern(opts.q)
    args.push(p, p, p)
  }
  const clause = `WHERE ${where.join(" AND ")}`
  const [count, rows] = await s.db.batch([
    s.db.prepare(`SELECT COUNT(*) AS n FROM customers c ${clause}`).bind(...args),
    s.db
      .prepare(`${SUMMARY_SELECT} ${clause} ORDER BY c.name COLLATE NOCASE LIMIT ? OFFSET ?`)
      .bind(...args, size, (opts.page - 1) * size),
  ])
  const total = (count!.results[0] as { n: number }).n
  return pageOf((rows!.results as Array<CustomerRow>).map(toSummary), total, opts.page, size)
}

/** Names and ids for pickers. */
export async function customerOptions(
  s: Scope
): Promise<
  Array<{ id: string; name: string; currency: "MVR" | "USD"; paymentTermsDays: number | null }>
> {
  const { results } = await s.db
    .prepare(
      "SELECT id, name, currency, payment_terms_days FROM customers WHERE business_id = ? AND archived_at IS NULL ORDER BY name COLLATE NOCASE"
    )
    .bind(s.bid)
    .all<{ id: string; name: string; currency: "MVR" | "USD"; payment_terms_days: number | null }>()
  return results.map((r) => ({
    id: r.id,
    name: r.name,
    currency: r.currency,
    paymentTermsDays: r.payment_terms_days,
  }))
}

export async function listContacts(s: Scope, customerId: string): Promise<Array<Contact>> {
  const { results } = await s.db
    .prepare(
      `SELECT cc.* FROM customer_contacts cc JOIN customers c ON c.id = cc.customer_id
       WHERE cc.customer_id = ? AND c.business_id = ? ORDER BY cc.position`
    )
    .bind(customerId, s.bid)
    .all<ContactRow>()
  return results.map(toContact)
}

export async function getCustomer(s: Scope, id: string): Promise<CustomerDetail> {
  const row = await s.db
    .prepare(`${SUMMARY_SELECT} WHERE c.id = ? AND c.business_id = ?`)
    .bind(id, s.bid)
    .first<CustomerRow>()
  if (!row) throw notFound("That customer")
  return { ...toSummary(row), contacts: await listContacts(s, id) }
}

function contactStatements(
  db: D1Database,
  customerId: string,
  contacts: ReadonlyArray<ContactInput>
): Array<D1PreparedStatement> {
  return [
    db.prepare("DELETE FROM customer_contacts WHERE customer_id = ?").bind(customerId),
    ...contacts.map((c, position) =>
      db
        .prepare(
          `INSERT INTO customer_contacts (id, customer_id, position, name, role, emails, phone,
            gets_invoices, gets_quotes, gets_statements, gets_reminders)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          c.id ?? newId(),
          customerId,
          position,
          c.name,
          c.role,
          c.emails,
          c.phone,
          c.getsInvoices ? 1 : 0,
          c.getsQuotes ? 1 : 0,
          c.getsStatements ? 1 : 0,
          c.getsReminders ? 1 : 0
        )
    ),
  ]
}

export async function createCustomer(
  s: Scope,
  input: CustomerInput,
  by: string,
  id = newId()
): Promise<CustomerDetail> {
  const t = now()
  await s.db.batch([
    s.db
      .prepare(
        `INSERT INTO customers (id, business_id, name, tin, address, phone, email, notes, currency,
          payment_terms_days, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        id,
        s.bid,
        input.name,
        input.tin,
        input.address,
        input.phone,
        input.email,
        input.notes,
        input.currency,
        input.paymentTermsDays,
        t,
        t
      ),
    ...contactStatements(s.db, id, input.contacts),
    auditStatement(s, {
      actor: by,
      action: "customer.create",
      entity: "customer",
      entityId: id,
      summary: `Added customer ${input.name}`,
    }),
  ])
  return getCustomer(s, id)
}

export async function updateCustomer(
  s: Scope,
  id: string,
  input: CustomerInput,
  by: string
): Promise<CustomerDetail> {
  const before = await getCustomer(s, id)
  const changed = (["name", "tin", "address", "phone", "email", "currency"] as const).filter(
    (k) => before[k] !== input[k]
  )
  await s.db.batch([
    s.db
      .prepare(
        `UPDATE customers SET name = ?, tin = ?, address = ?, phone = ?, email = ?, notes = ?,
          currency = ?, payment_terms_days = ?, updated_at = ? WHERE id = ? AND business_id = ?`
      )
      .bind(
        input.name,
        input.tin,
        input.address,
        input.phone,
        input.email,
        input.notes,
        input.currency,
        input.paymentTermsDays,
        now(),
        id,
        s.bid
      ),
    ...contactStatements(s.db, id, input.contacts),
    auditStatement(s, {
      actor: by,
      action: "customer.update",
      entity: "customer",
      entityId: id,
      summary: `Updated customer ${input.name}${changed.length ? ` (${changed.join(", ")})` : ""}`,
      details: Object.fromEntries(changed.map((k) => [k, { from: before[k], to: input[k] }])),
    }),
  ])
  return getCustomer(s, id)
}

export async function setCustomerArchived(
  s: Scope,
  id: string,
  archived: boolean,
  by: string
): Promise<void> {
  const c = await getCustomer(s, id)
  await s.db.batch([
    s.db
      .prepare(
        "UPDATE customers SET archived_at = ?, updated_at = ? WHERE id = ? AND business_id = ?"
      )
      .bind(archived ? now() : null, now(), id, s.bid),
    auditStatement(s, {
      actor: by,
      action: archived ? "customer.archive" : "customer.unarchive",
      entity: "customer",
      entityId: id,
      summary: `${archived ? "Archived" : "Restored"} customer ${c.name}`,
    }),
  ])
}

/** Only a customer with no documents or payments can be deleted; others can be archived. */
export async function deleteCustomer(
  s: Scope,
  id: string,
  by: string,
  bucket?: R2Bucket
): Promise<void> {
  const c = await getCustomer(s, id)
  const used = await s.db
    .prepare(
      "SELECT (SELECT COUNT(*) FROM documents WHERE customer_id = ?) + (SELECT COUNT(*) FROM payments WHERE customer_id = ?) AS n"
    )
    .bind(id, id)
    .first<{ n: number }>()
  if ((used?.n ?? 0) > 0) {
    throw new AppError(400, "IN_USE", `${c.name} has documents. Archive the customer instead.`)
  }
  const files = await attachmentsCleanup(s, "customer", id)
  await s.db.batch([
    files.statement,
    s.db.prepare("DELETE FROM customers WHERE id = ? AND business_id = ?").bind(id, s.bid),
    auditStatement(s, {
      actor: by,
      action: "customer.delete",
      entity: "customer",
      entityId: id,
      summary: `Deleted customer ${c.name}`,
    }),
  ])
  if (bucket) await deleteObjects(bucket, files.keys)
}

const CONTACT_FLAGS = {
  invoice: "getsInvoices",
  quote: "getsQuotes",
  statement: "getsStatements",
  reminder: "getsReminders",
} as const

const emailList = (emails: string) =>
  emails
    .split(/[,;\s]+/)
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean)

/**
 * The customer as printed on a document: the first contact who gets that kind
 * of document, whose phone and email stand in for the customer's own if those
 * are not filled in. Never their notes, which are the business's.
 */
export function customerParty(
  customer: Pick<Customer, "name" | "tin" | "address" | "phone" | "email">,
  contacts: ReadonlyArray<Contact>,
  purpose: "invoice" | "quote" | "statement"
): Party {
  const contact = contacts.find((c) => c[CONTACT_FLAGS[purpose]])
  return {
    name: customer.name,
    address: customer.address,
    contact: contact?.name ?? "",
    phone: customer.phone || (contact?.phone ?? ""),
    email: customer.email || (emailList(contact?.emails ?? "")[0] ?? ""),
    tin: customer.tin,
  }
}

/** Who gets a kind of mail by default: every flagged contact's addresses, else the customer's own. */
export function defaultRecipients(
  customer: Pick<Customer, "email">,
  contacts: ReadonlyArray<Contact>,
  purpose: keyof typeof CONTACT_FLAGS
): Array<string> {
  const fromContacts = contacts
    .filter((c) => c[CONTACT_FLAGS[purpose]])
    .flatMap((c) => emailList(c.emails))
  const list = fromContacts.length
    ? fromContacts
    : customer.email
      ? [customer.email.toLowerCase()]
      : []
  return [...new Set(list)]
}

/* Statements */

export interface StatementLine {
  date: string
  kind: "invoice" | "payment" | "credit_note" | "opening"
  documentId: string | null
  number: string
  description: string
  /** Invoice amount (charges), in MVR. */
  amount: number
  /** Payments and credits, in MVR. */
  settled: number
  balance: number
}

export interface Statement {
  customer: CustomerDetail
  from: string
  to: string
  opening: number
  lines: Array<StatementLine>
  closing: number
  totalInvoiced: number
  totalSettled: number
}

/**
 * A classic statement of account, in MVR: date, bill number, amount, settled,
 * running balance. Everything before `from` is rolled into the opening balance.
 */
export async function customerStatement(
  s: Scope,
  id: string,
  from: string,
  to: string
): Promise<Statement> {
  const customer = await getCustomer(s, id)
  const [docs, pays] = await s.db.batch([
    s.db
      .prepare(
        `SELECT id, kind, number, issue_date AS date, total_mvr, reference FROM documents
         WHERE customer_id = ? AND business_id = ? AND kind IN ('invoice', 'credit_note')
           AND status NOT IN ('draft', 'void') AND issue_date <= ?
         ORDER BY issue_date, created_at`
      )
      .bind(id, s.bid, to),
    s.db
      .prepare(
        `SELECT p.id, p.date, p.amount_mvr, p.method, p.reference, d.number AS invoice_number
         FROM payments p JOIN documents d ON d.id = p.invoice_id
         WHERE p.customer_id = ? AND p.business_id = ? AND p.date <= ? ORDER BY p.date, p.created_at`
      )
      .bind(id, s.bid, to),
  ])

  type Entry = Omit<StatementLine, "balance">
  const entries: Array<Entry> = []
  for (const d of docs!.results as Array<{
    id: string
    kind: "invoice" | "credit_note"
    number: string
    date: string
    total_mvr: number
    reference: string
  }>) {
    entries.push(
      d.kind === "invoice"
        ? {
            date: d.date,
            kind: "invoice",
            documentId: d.id,
            number: d.number,
            description: d.reference ? `Invoice (ref ${d.reference})` : "Invoice",
            amount: d.total_mvr,
            settled: 0,
          }
        : {
            date: d.date,
            kind: "credit_note",
            documentId: d.id,
            number: d.number,
            description: "Credit note",
            amount: 0,
            settled: d.total_mvr,
          }
    )
  }
  for (const p of pays!.results as Array<{
    date: string
    amount_mvr: number
    method: string
    reference: string
    invoice_number: string
  }>) {
    entries.push({
      date: p.date,
      kind: "payment",
      documentId: null,
      number: p.reference || p.invoice_number,
      description: `Payment for ${p.invoice_number}`,
      amount: 0,
      settled: p.amount_mvr,
    })
  }
  // Charges before settlements on the same day.
  const order = { opening: 0, invoice: 1, credit_note: 2, payment: 3 }
  entries.sort((a, b) => a.date.localeCompare(b.date) || order[a.kind] - order[b.kind])

  let opening = 0
  const lines: Array<StatementLine> = []
  let balance = 0
  let totalInvoiced = 0
  let totalSettled = 0
  for (const e of entries) {
    if (e.date < from) {
      opening += e.amount - e.settled
      continue
    }
    if (lines.length === 0) balance = opening
    balance += e.amount - e.settled
    totalInvoiced += e.amount
    totalSettled += e.settled
    lines.push({ ...e, balance })
  }
  return {
    customer,
    from,
    to,
    opening,
    lines,
    closing: opening + totalInvoiced - totalSettled,
    totalInvoiced,
    totalSettled,
  }
}
