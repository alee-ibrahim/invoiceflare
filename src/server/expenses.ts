/** Expenses. Their receipts are attachments (src/server/attachments.ts). */
import { formatMoney, toMvr } from "@/lib/money"
import type { ExpenseInput, ExpensesSearch } from "@/lib/schemas"
import { attachmentsCleanup, deleteObjects } from "./attachments"
import { auditStatement } from "./audit"
import { isGstRegistered } from "./business"
import { likePattern, newId, now, pageOf } from "./db"
import type { Page, Scope } from "./db"
import { invalid, notFound } from "./errors"
import { checkProject } from "./projects"

export interface Expense {
  id: string
  date: string
  vendor: string
  vendorTin: string
  billNumber: string
  category: string
  description: string
  currency: "MVR" | "USD"
  exchangeRate: number
  amount: number
  gst: number
  amountMvr: number
  gstMvr: number
  gstClaimable: boolean
  gstRate: number
  expenditure: "revenue" | "capital"
  paymentMethod: string
  hasReceipt: boolean
  /** The first attachment (the receipt), if any. */
  receiptId: string | null
  attachmentCount: number
  recurringId: string | null
  projectId: string | null
  projectName: string | null
  createdBy: string
  createdAt: number
}

interface ExpenseRow {
  id: string
  date: string
  vendor: string
  vendor_tin: string
  bill_number: string
  category: string
  description: string
  currency: "MVR" | "USD"
  exchange_rate: number
  amount: number
  gst: number
  amount_mvr: number
  gst_mvr: number
  gst_claimable: number
  gst_rate: number
  expenditure: "revenue" | "capital"
  payment_method: string
  receipt_key: string | null
  receipt_type: string | null
  receipt_name: string | null
  receipt_id?: string | null
  attachment_count?: number
  recurring_id: string | null
  project_id: string | null
  project_name?: string | null
  created_by: string
  created_at: number
}

const toExpense = (r: ExpenseRow): Expense => ({
  id: r.id,
  date: r.date,
  vendor: r.vendor,
  vendorTin: r.vendor_tin,
  billNumber: r.bill_number,
  category: r.category,
  description: r.description,
  currency: r.currency,
  exchangeRate: r.exchange_rate,
  amount: r.amount,
  gst: r.gst,
  amountMvr: r.amount_mvr,
  gstMvr: r.gst_mvr,
  gstClaimable: r.gst_claimable === 1,
  gstRate: r.gst_rate,
  expenditure: r.expenditure,
  paymentMethod: r.payment_method,
  hasReceipt: Boolean(r.receipt_id),
  receiptId: r.receipt_id ?? null,
  attachmentCount: r.attachment_count ?? 0,
  recurringId: r.recurring_id,
  projectId: r.project_id,
  projectName: r.project_name ?? null,
  createdBy: r.created_by,
  createdAt: r.created_at,
})

/** An expense with its receipt (first attachment) and attachment count. */
const EXPENSE_SELECT = `SELECT e.*,
  (SELECT a.id FROM attachments a WHERE a.business_id = e.business_id AND a.entity_type = 'expense'
    AND a.entity_id = e.id ORDER BY a.uploaded_at, a.id LIMIT 1) AS receipt_id,
  (SELECT COUNT(*) FROM attachments a WHERE a.business_id = e.business_id AND a.entity_type = 'expense'
    AND a.entity_id = e.id) AS attachment_count,
  (SELECT p.name FROM projects p WHERE p.id = e.project_id) AS project_name
  FROM expenses e`

export interface ExpensePage extends Page<Expense> {
  sumMvr: number
  gstMvr: number
}

export async function listExpenses(
  s: Scope,
  search: ExpensesSearch,
  size = 25
): Promise<ExpensePage> {
  const db = s.db
  const where: Array<string> = ["business_id = ?"]
  const args: Array<unknown> = [s.bid]
  if (search.q) {
    where.push(
      "(vendor LIKE ? ESCAPE '\\' OR description LIKE ? ESCAPE '\\' OR bill_number LIKE ? ESCAPE '\\')"
    )
    const p = likePattern(search.q)
    args.push(p, p, p)
  }
  if (search.category) {
    where.push("category = ?")
    args.push(search.category)
  }
  if (search.from) {
    where.push("date >= ?")
    args.push(search.from)
  }
  if (search.to) {
    where.push("date <= ?")
    args.push(search.to)
  }
  if (search.project) {
    where.push("project_id = ?")
    args.push(search.project)
  }
  const clause = where.length ? `WHERE ${where.join(" AND ")}` : ""
  const [count, rows] = await db.batch([
    db
      .prepare(
        `SELECT COUNT(*) AS n, COALESCE(SUM(amount_mvr), 0) AS sum_mvr, COALESCE(SUM(gst_mvr), 0) AS gst_mvr
         FROM expenses ${clause}`
      )
      .bind(...args),
    db
      .prepare(
        `${EXPENSE_SELECT} ${clause} ORDER BY e.date DESC, e.created_at DESC LIMIT ? OFFSET ?`
      )
      .bind(...args, size, (search.page - 1) * size),
  ])
  const c = count!.results[0] as { n: number; sum_mvr: number; gst_mvr: number }
  return {
    ...pageOf((rows!.results as Array<ExpenseRow>).map(toExpense), c.n, search.page, size),
    sumMvr: c.sum_mvr,
    gstMvr: c.gst_mvr,
  }
}

export async function getExpenseRow(s: Scope, id: string): Promise<ExpenseRow> {
  const db = s.db
  const row = await db
    .prepare(`${EXPENSE_SELECT} WHERE e.id = ? AND e.business_id = ?`)
    .bind(id, s.bid)
    .first<ExpenseRow>()
  if (!row) throw notFound("That expense")
  return row
}

export async function getExpense(s: Scope, id: string): Promise<Expense> {
  return toExpense(await getExpenseRow(s, id))
}

/** Categories in use, most used first, for the picker beside the standard list. */
export async function expenseCategories(s: Scope): Promise<Array<string>> {
  const db = s.db
  const { results } = await db
    .prepare(
      "SELECT category FROM expenses WHERE business_id = ? GROUP BY category ORDER BY COUNT(*) DESC LIMIT 50"
    )
    .bind(s.bid)
    .all<{ category: string }>()
  return results.map((r) => r.category)
}

function check(input: ExpenseInput) {
  if (input.gst > input.amount) throw invalid("GST can't be more than the total.")
  if (input.currency === "MVR" && input.exchangeRate !== 10_000) {
    throw invalid("An MVR expense's exchange rate is 1.")
  }
}

type Priced = Pick<ExpenseInput, "currency" | "exchangeRate" | "amount" | "gst" | "gstClaimable">

/**
 * What an unregistered business may save as an expense's GST: none. Editing one
 * recorded while it was registered keeps the GST it has (hidden, and back when
 * GST is turned on again) as long as what was paid is unchanged.
 */
export function gstToKeep(
  input: Priced,
  before?: Priced
): Pick<ExpenseInput, "gst" | "gstClaimable"> {
  const samePrice =
    before !== undefined &&
    before.amount === input.amount &&
    before.currency === input.currency &&
    before.exchangeRate === input.exchangeRate
  return samePrice
    ? { gst: before.gst, gstClaimable: before.gstClaimable }
    : { gst: 0, gstClaimable: false }
}

export async function createExpense(
  s: Scope,
  raw: ExpenseInput,
  by: string,
  recurringId: string | null = null
): Promise<string> {
  const db = s.db
  const input = (await isGstRegistered(s)) ? raw : { ...raw, ...gstToKeep(raw) }
  check(input)
  const projectId = await checkProject(s, input.projectId)
  const id = newId()
  const t = now()
  await db.batch([
    db
      .prepare(
        `INSERT INTO expenses (id, business_id, date, vendor, vendor_tin, bill_number, category, description,
          currency, exchange_rate, amount, gst, amount_mvr, gst_mvr, gst_claimable, payment_method,
          recurring_id, created_by, created_at, updated_at, gst_rate, expenditure, project_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        id,
        s.bid,
        input.date,
        input.vendor,
        input.vendorTin,
        input.billNumber,
        input.category,
        input.description,
        input.currency,
        input.exchangeRate,
        input.amount,
        input.gst,
        toMvr(input.amount, input.exchangeRate),
        toMvr(input.gst, input.exchangeRate),
        input.gstClaimable ? 1 : 0,
        input.paymentMethod,
        recurringId,
        by,
        t,
        t,
        input.gstRate ?? 800,
        input.expenditure ?? "revenue",
        projectId
      ),
    auditStatement(s, {
      actor: by,
      action: "expense.create",
      entity: "expense",
      entityId: id,
      summary: `Recorded ${formatMoney(input.amount, input.currency)} to ${input.vendor} (${input.category})${recurringId ? " on schedule" : ""}`,
    }),
  ])
  return id
}

export async function updateExpense(
  s: Scope,
  id: string,
  raw: ExpenseInput,
  by: string
): Promise<void> {
  const db = s.db
  const before = await getExpenseRow(s, id)
  const input = (await isGstRegistered(s))
    ? raw
    : {
        ...raw,
        ...gstToKeep(raw, toExpense(before)),
        vendorTin: before.vendor_tin,
        gstRate: before.gst_rate,
        expenditure: before.expenditure,
      }
  check(input)
  const projectId =
    input.projectId === undefined ? before.project_id : await checkProject(s, input.projectId)
  await db.batch([
    db
      .prepare(
        `UPDATE expenses SET date = ?, vendor = ?, vendor_tin = ?, bill_number = ?, category = ?,
          description = ?, currency = ?, exchange_rate = ?, amount = ?, gst = ?, amount_mvr = ?,
          gst_mvr = ?, gst_claimable = ?, payment_method = ?, gst_rate = ?, expenditure = ?,
          project_id = ?, updated_at = ?
         WHERE id = ?`
      )
      .bind(
        input.date,
        input.vendor,
        input.vendorTin,
        input.billNumber,
        input.category,
        input.description,
        input.currency,
        input.exchangeRate,
        input.amount,
        input.gst,
        toMvr(input.amount, input.exchangeRate),
        toMvr(input.gst, input.exchangeRate),
        input.gstClaimable ? 1 : 0,
        input.paymentMethod,
        input.gstRate ?? 800,
        input.expenditure ?? "revenue",
        projectId,
        now(),
        id
      ),
    auditStatement(s, {
      actor: by,
      action: "expense.update",
      entity: "expense",
      entityId: id,
      summary: `Edited expense to ${input.vendor}: ${formatMoney(before.amount, before.currency)} → ${formatMoney(input.amount, input.currency)}`,
    }),
  ])
}

export async function deleteExpense(
  s: Scope,
  bucket: R2Bucket,
  id: string,
  by: string
): Promise<void> {
  const db = s.db
  const row = await getExpenseRow(s, id)
  const files = await attachmentsCleanup(s, "expense", id)
  await db.batch([
    files.statement,
    db.prepare("DELETE FROM expenses WHERE id = ?").bind(id),
    auditStatement(s, {
      actor: by,
      action: "expense.delete",
      entity: "expense",
      entityId: id,
      summary: `Deleted expense to ${row.vendor}, ${formatMoney(row.amount, row.currency)} on ${row.date}`,
    }),
  ])
  await deleteObjects(bucket, row.receipt_key ? [...files.keys, row.receipt_key] : files.keys)
}
