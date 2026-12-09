/** Expenses and their receipts (photos or PDFs in R2). */
import { formatAmount, toMvr } from "@/lib/money"
import type { ExpenseInput, ExpensesSearch } from "@/lib/schemas"
import { auditStatement } from "./audit"
import { filePrefix } from "./business"
import { likePattern, newId, now, pageOf } from "./db"
import type { Page, Scope } from "./db"
import { AppError, invalid, notFound } from "./errors"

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
  receiptType: string | null
  receiptName: string | null
  recurringId: string | null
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
  recurring_id: string | null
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
  hasReceipt: r.receipt_key !== null,
  receiptType: r.receipt_type,
  receiptName: r.receipt_name,
  recurringId: r.recurring_id,
  createdBy: r.created_by,
  createdAt: r.created_at,
})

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
        `SELECT * FROM expenses ${clause} ORDER BY date DESC, created_at DESC LIMIT ? OFFSET ?`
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
    .prepare("SELECT * FROM expenses WHERE id = ? AND business_id = ?")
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

export async function createExpense(
  s: Scope,
  input: ExpenseInput,
  by: string,
  recurringId: string | null = null
): Promise<string> {
  const db = s.db
  check(input)
  const id = newId()
  const t = now()
  await db.batch([
    db
      .prepare(
        `INSERT INTO expenses (id, business_id, date, vendor, vendor_tin, bill_number, category, description,
          currency, exchange_rate, amount, gst, amount_mvr, gst_mvr, gst_claimable, payment_method,
          recurring_id, created_by, created_at, updated_at, gst_rate, expenditure)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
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
        input.expenditure ?? "revenue"
      ),
    auditStatement(s, {
      actor: by,
      action: "expense.create",
      entity: "expense",
      entityId: id,
      summary: `Recorded ${input.currency} ${formatAmount(input.amount)} to ${input.vendor} (${input.category})${recurringId ? " on schedule" : ""}`,
    }),
  ])
  return id
}

export async function updateExpense(
  s: Scope,
  id: string,
  input: ExpenseInput,
  by: string
): Promise<void> {
  const db = s.db
  check(input)
  const before = await getExpenseRow(s, id)
  await db.batch([
    db
      .prepare(
        `UPDATE expenses SET date = ?, vendor = ?, vendor_tin = ?, bill_number = ?, category = ?,
          description = ?, currency = ?, exchange_rate = ?, amount = ?, gst = ?, amount_mvr = ?,
          gst_mvr = ?, gst_claimable = ?, payment_method = ?, gst_rate = ?, expenditure = ?, updated_at = ?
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
        now(),
        id
      ),
    auditStatement(s, {
      actor: by,
      action: "expense.update",
      entity: "expense",
      entityId: id,
      summary: `Edited expense to ${input.vendor}: ${before.currency} ${formatAmount(before.amount)} → ${input.currency} ${formatAmount(input.amount)}`,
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
  await db.batch([
    db.prepare("DELETE FROM expenses WHERE id = ?").bind(id),
    auditStatement(s, {
      actor: by,
      action: "expense.delete",
      entity: "expense",
      entityId: id,
      summary: `Deleted expense to ${row.vendor}, ${row.currency} ${formatAmount(row.amount)} on ${row.date}`,
    }),
  ])
  if (row.receipt_key) await bucket.delete(row.receipt_key)
}

export const RECEIPT_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "application/pdf",
]
export const MAX_RECEIPT_BYTES = 15 * 1024 * 1024

export async function attachReceipt(
  s: Scope,
  bucket: R2Bucket,
  id: string,
  file: File,
  by: string
): Promise<void> {
  const db = s.db
  if (!RECEIPT_TYPES.includes(file.type)) {
    throw new AppError(
      415,
      "UNSUPPORTED",
      "Receipts can be photos (JPEG, PNG, WebP, HEIC) or PDFs."
    )
  }
  if (file.size > MAX_RECEIPT_BYTES) throw invalid("Receipts are limited to 15 MB.")
  const row = await getExpenseRow(s, id)
  const key = `${filePrefix(s.bid)}receipts/${id}/${crypto.randomUUID()}`
  await bucket.put(key, await file.arrayBuffer(), { httpMetadata: { contentType: file.type } })
  const name = file.name.slice(0, 200) || "receipt"
  await db.batch([
    db
      .prepare(
        "UPDATE expenses SET receipt_key = ?, receipt_type = ?, receipt_name = ?, updated_at = ? WHERE id = ?"
      )
      .bind(key, file.type, name, now(), id),
    auditStatement(s, {
      actor: by,
      action: "expense.receipt",
      entity: "expense",
      entityId: id,
      summary: `Attached a receipt to the expense to ${row.vendor}`,
    }),
  ])
  if (row.receipt_key) await bucket.delete(row.receipt_key)
}

export async function removeReceipt(s: Scope, bucket: R2Bucket, id: string, by: string) {
  const db = s.db
  const row = await getExpenseRow(s, id)
  if (!row.receipt_key) return
  await db.batch([
    db
      .prepare(
        "UPDATE expenses SET receipt_key = NULL, receipt_type = NULL, receipt_name = NULL, updated_at = ? WHERE id = ?"
      )
      .bind(now(), id),
    auditStatement(s, {
      actor: by,
      action: "expense.receipt_remove",
      entity: "expense",
      entityId: id,
      summary: `Removed the receipt from the expense to ${row.vendor}`,
    }),
  ])
  await bucket.delete(row.receipt_key)
}
