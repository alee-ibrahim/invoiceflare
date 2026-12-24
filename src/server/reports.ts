/**
 * Reports and the MIRA GST return. Every figure is in MVR minor units; sales
 * are issued invoices less issued credit notes, by issue date (GST is due on
 * the invoice, not on payment).
 */
import type { AgingBucket } from "@/lib/aging"
import { agingBucket } from "@/lib/aging"
import { addMonths, daysBetween, startOfMonth } from "@/lib/dates"
import type { FilingPeriod, GstReturnFigures, PeriodId, PurchaseRow, SaleRow } from "@/lib/mira"
import { filingDueDate, gstReturnFigures, periodOf, periodRange } from "@/lib/mira"
import { toMvr } from "@/lib/money"
import { itemKey, itemOfLine } from "@/lib/products"
import type { TaxCategory } from "@/lib/totals"
import { expenseCostSql, isGstRegistered } from "./business"
import { BALANCE_MVR_SQL } from "./customers"
import type { Scope } from "./db"

const ISSUED = "status NOT IN ('draft', 'void')"

export interface MonthPoint {
  month: string
  sales: number
  expenses: number
}

/** An issued invoice still (partly) unpaid, for the dashboard's "To collect" table. */
export interface UnpaidInvoice {
  id: string
  number: string | null
  customerName: string
  issueDate: string
  status: "sent" | "partial" | "overdue"
  /** What is still owed, in MVR. */
  balanceMvr: number
}

/** How many unpaid invoices the dashboard lists before it links to the rest. */
export const DASHBOARD_UNPAID_LIMIT = 8

export interface Dashboard {
  /** Issued invoices only (sent, partly paid, overdue): not drafts, quotes, paid or void. */
  owed: number
  /** The oldest unpaid invoices first, at most DASHBOARD_UNPAID_LIMIT. */
  unpaid: Array<UnpaidInvoice>
  overdue: number
  overdueCount: number
  openCount: number
  salesThisMonth: number
  expensesThisMonth: number
  /** The GST period under way; null when the business is not GST-registered. */
  gst: { period: PeriodId; due: string; netSoFar: number } | null
  draftCount: number
  quotesOpen: number
  quotesOpenValue: number
  months: Array<MonthPoint>
}

async function salesByMonth(s: Scope, from: string, to: string) {
  const db = s.db
  const { results } = await db
    .prepare(
      `SELECT substr(issue_date, 1, 7) AS month,
        SUM(CASE kind WHEN 'credit_note' THEN -subtotal_mvr ELSE subtotal_mvr END) AS value
       FROM documents WHERE business_id = ? AND kind IN ('invoice', 'credit_note') AND ${ISSUED}
         AND issue_date BETWEEN ? AND ? GROUP BY month`
    )
    .bind(s.bid, from, to)
    .all<{ month: string; value: number }>()
  return new Map(results.map((r) => [r.month, r.value]))
}

/** What expenses cost (excluding GST a registered business claims back), by month. */
async function expensesByMonth(s: Scope, from: string, to: string) {
  const db = s.db
  const cost = expenseCostSql(await isGstRegistered(s))
  const { results } = await db
    .prepare(
      `SELECT substr(date, 1, 7) AS month, SUM(${cost}) AS value
       FROM expenses WHERE business_id = ? AND date BETWEEN ? AND ? GROUP BY month`
    )
    .bind(s.bid, from, to)
    .all<{ month: string; value: number }>()
  return new Map(results.map((r) => [r.month, r.value]))
}

function monthsBetween(from: string, to: string): Array<string> {
  const months: Array<string> = []
  for (let m = startOfMonth(from); m <= to; m = addMonths(m, 1)) months.push(m.slice(0, 7))
  return months
}

export async function dashboard(s: Scope, today: string, filing: FilingPeriod): Promise<Dashboard> {
  const db = s.db
  const monthStart = startOfMonth(today)
  const from12 = addMonths(monthStart, -11)
  const [open, overdue, drafts, quotes, unpaid] = await db.batch([
    db
      .prepare(
        `SELECT COALESCE(SUM(${BALANCE_MVR_SQL}), 0) AS owed, COUNT(*) AS n FROM documents d
       WHERE d.business_id = ? AND d.kind = 'invoice' AND d.status IN ('sent', 'partial', 'overdue')`
      )
      .bind(s.bid),
    db
      .prepare(
        `SELECT COALESCE(SUM(${BALANCE_MVR_SQL}), 0) AS owed, COUNT(*) AS n FROM documents d
       WHERE d.business_id = ? AND d.kind = 'invoice' AND d.status = 'overdue'`
      )
      .bind(s.bid),
    db
      .prepare("SELECT COUNT(*) AS n FROM documents WHERE business_id = ? AND status = 'draft'")
      .bind(s.bid),
    db
      .prepare(
        "SELECT COUNT(*) AS n, COALESCE(SUM(total_mvr), 0) AS value FROM documents WHERE business_id = ? AND kind = 'quote' AND status = 'sent'"
      )
      .bind(s.bid),
    db
      .prepare(
        `SELECT d.id, d.number, d.customer_name AS customerName, d.issue_date AS issueDate,
          d.status, ${BALANCE_MVR_SQL} AS balanceMvr FROM documents d
       WHERE d.business_id = ? AND d.kind = 'invoice' AND d.status IN ('sent', 'partial', 'overdue')
       ORDER BY d.issue_date, d.created_at LIMIT ?`
      )
      .bind(s.bid, DASHBOARD_UNPAID_LIMIT),
  ])
  const sales = await salesByMonth(s, from12, today)
  const expenses = await expensesByMonth(s, from12, today)
  const months = monthsBetween(from12, today).map((month) => ({
    month,
    sales: sales.get(month) ?? 0,
    expenses: expenses.get(month) ?? 0,
  }))
  const period = periodOf(today, filing)
  const gst = (await isGstRegistered(s))
    ? {
        period,
        due: filingDueDate(period),
        netSoFar: (await gstReturn(s, period)).figures.netPayable,
      }
    : null
  const o = open!.results[0] as { owed: number; n: number }
  const od = overdue!.results[0] as { owed: number; n: number }
  const q = quotes!.results[0] as { n: number; value: number }
  return {
    owed: o.owed,
    unpaid: unpaid!.results as Array<UnpaidInvoice>,
    openCount: o.n,
    overdue: od.owed,
    overdueCount: od.n,
    salesThisMonth: sales.get(today.slice(0, 7)) ?? 0,
    expensesThisMonth: expenses.get(today.slice(0, 7)) ?? 0,
    gst,
    draftCount: (drafts!.results[0] as { n: number }).n,
    quotesOpen: q.n,
    quotesOpenValue: q.value,
    months,
  }
}

/* Profit and loss */

export interface ProfitAndLoss {
  from: string
  to: string
  months: Array<MonthPoint & { profit: number }>
  sales: number
  expenses: number
  profit: number
  byCategory: Array<{ category: string; amount: number }>
}

export async function profitAndLoss(s: Scope, from: string, to: string): Promise<ProfitAndLoss> {
  const db = s.db
  const sales = await salesByMonth(s, from, to)
  const expenses = await expensesByMonth(s, from, to)
  const months = monthsBetween(from, to).map((month) => {
    const sold = sales.get(month) ?? 0
    const e = expenses.get(month) ?? 0
    return { month, sales: sold, expenses: e, profit: sold - e }
  })
  const cost = expenseCostSql(await isGstRegistered(s))
  const { results } = await db
    .prepare(
      `SELECT category, SUM(${cost}) AS amount
       FROM expenses WHERE business_id = ? AND date BETWEEN ? AND ? GROUP BY category ORDER BY amount DESC`
    )
    .bind(s.bid, from, to)
    .all<{ category: string; amount: number }>()
  const totalSales = months.reduce((sum, m) => sum + m.sales, 0)
  const totalExpenses = months.reduce((sum, m) => sum + m.expenses, 0)
  return {
    from,
    to,
    months,
    sales: totalSales,
    expenses: totalExpenses,
    profit: totalSales - totalExpenses,
    byCategory: results,
  }
}

/* Receivables aging */

export interface AgingRow {
  customerId: string
  customerName: string
  buckets: Record<AgingBucket, number>
  total: number
}

export async function arAging(s: Scope, today: string) {
  const db = s.db
  const { results } = await db
    .prepare(
      `SELECT d.customer_id, d.customer_name, d.due_date, ${BALANCE_MVR_SQL} AS balance
       FROM documents d WHERE d.business_id = ? AND d.kind = 'invoice' AND d.status IN ('sent', 'partial', 'overdue')`
    )
    .bind(s.bid)
    .all<{ customer_id: string; customer_name: string; due_date: string | null; balance: number }>()
  const rows = new Map<string, AgingRow>()
  const totals: Record<AgingBucket, number> = {
    current: 0,
    "1-30": 0,
    "31-60": 0,
    "61-90": 0,
    "90+": 0,
  }
  for (const r of results) {
    const row = rows.get(r.customer_id) ?? {
      customerId: r.customer_id,
      customerName: r.customer_name,
      buckets: { current: 0, "1-30": 0, "31-60": 0, "61-90": 0, "90+": 0 },
      total: 0,
    }
    const bucket = agingBucket(r.due_date, today)
    row.buckets[bucket] += r.balance
    row.total += r.balance
    totals[bucket] += r.balance
    rows.set(r.customer_id, row)
  }
  return {
    rows: [...rows.values()].sort((a, b) => b.total - a.total),
    totals,
    total: Object.values(totals).reduce((a, b) => a + b, 0),
  }
}

/* Sales and expenses breakdowns */

export async function salesByCustomer(s: Scope, from: string, to: string) {
  const db = s.db
  const { results } = await db
    .prepare(
      `SELECT customer_id AS customerId, MAX(customer_name) AS customerName,
        SUM(CASE kind WHEN 'invoice' THEN 1 ELSE 0 END) AS invoices,
        SUM(CASE kind WHEN 'credit_note' THEN -subtotal_mvr ELSE subtotal_mvr END) AS value,
        SUM(CASE kind WHEN 'credit_note' THEN -tax_total_mvr ELSE tax_total_mvr END) AS tax
       FROM documents WHERE business_id = ? AND kind IN ('invoice', 'credit_note') AND ${ISSUED}
         AND issue_date BETWEEN ? AND ? GROUP BY customer_id ORDER BY value DESC`
    )
    .bind(s.bid, from, to)
    .all<{
      customerId: string
      customerName: string
      invoices: number
      value: number
      tax: number
    }>()
  return results
}

export async function salesByItem(s: Scope, from: string, to: string) {
  const db = s.db
  const { results } = await db
    .prepare(
      `SELECT l.description, l.unit, l.quantity, l.amount, d.exchange_rate AS fx, d.kind,
         p.id AS product_id, p.name AS product_name, p.unit AS product_unit, p.code AS product_code
       FROM document_lines l JOIN documents d ON d.id = l.document_id
       LEFT JOIN products p ON p.id = l.product_id AND p.business_id = d.business_id
       WHERE d.business_id = ? AND d.kind IN ('invoice', 'credit_note') AND d.${ISSUED} AND d.issue_date BETWEEN ? AND ?`
    )
    .bind(s.bid, from, to)
    .all<{
      description: string
      unit: string
      quantity: number
      amount: number
      fx: number
      kind: string
      product_id: string | null
      product_name: string | null
      product_unit: string | null
      product_code: string | null
    }>()
  const items = new Map<
    string,
    {
      item: string
      unit: string
      productId: string | null
      code: string
      quantity: number
      value: number
      lines: number
    }
  >()
  for (const r of results) {
    // Lines from the product list group by product; the rest by their text.
    const own = itemOfLine(r.description, r.unit)
    const key = r.product_id ? `product:${r.product_id}` : `text:${itemKey(own)}`
    const sign = r.kind === "credit_note" ? -1 : 1
    const item = items.get(key) ?? {
      item: r.product_name ?? own.name,
      unit: r.product_id ? (r.product_unit ?? "") : own.unit,
      productId: r.product_id,
      code: r.product_code ?? "",
      quantity: 0,
      value: 0,
      lines: 0,
    }
    item.quantity += sign * r.quantity
    item.value += sign * toMvr(r.amount, r.fx)
    item.lines += 1
    items.set(key, item)
  }
  return [...items.values()].sort((a, b) => b.value - a.value)
}

export async function expensesByCategory(s: Scope, from: string, to: string) {
  const db = s.db
  const { results } = await db
    .prepare(
      `SELECT category, COUNT(*) AS count, SUM(amount_mvr) AS amount, SUM(gst_mvr) AS gst
       FROM expenses WHERE business_id = ? AND date BETWEEN ? AND ? GROUP BY category ORDER BY amount DESC`
    )
    .bind(s.bid, from, to)
    .all<{ category: string; count: number; amount: number; gst: number }>()
  return results
}

/** Money in (payments received) and out (expenses), by month. */
export async function cashFlow(s: Scope, from: string, to: string) {
  const db = s.db
  const [ins, outs] = await db.batch([
    db
      .prepare(
        "SELECT substr(date, 1, 7) AS month, SUM(amount_mvr) AS value FROM payments WHERE business_id = ? AND date BETWEEN ? AND ? GROUP BY month"
      )
      .bind(s.bid, from, to),
    db
      .prepare(
        "SELECT substr(date, 1, 7) AS month, SUM(amount_mvr) AS value FROM expenses WHERE business_id = ? AND date BETWEEN ? AND ? GROUP BY month"
      )
      .bind(s.bid, from, to),
  ])
  const inMap = new Map(
    (ins!.results as Array<{ month: string; value: number }>).map((r) => [r.month, r.value])
  )
  const outMap = new Map(
    (outs!.results as Array<{ month: string; value: number }>).map((r) => [r.month, r.value])
  )
  const months = monthsBetween(from, to).map((month) => {
    const i = inMap.get(month) ?? 0
    const o = outMap.get(month) ?? 0
    return { month, in: i, out: o, net: i - o }
  })
  return {
    months,
    in: months.reduce((sum, m) => sum + m.in, 0),
    out: months.reduce((sum, m) => sum + m.out, 0),
  }
}

/* MIRA GST return */

export interface SalesScheduleRow {
  /** Value excluding GST by kind of supply, in MVR (negative for credit notes). */
  standardMvr: number
  zeroRatedMvr: number
  exemptMvr: number
  outOfScopeMvr: number
  date: string
  number: string
  kind: "invoice" | "credit_note"
  customerName: string
  customerTin: string
  currency: string
  exchangeRate: number
  valueMvr: number
  gstMvr: number
  totalMvr: number
}

export interface PurchaseScheduleRow {
  /** The rate the supplier charged, in basis points. */
  gstRate: number
  expenditure: "revenue" | "capital"
  date: string
  vendor: string
  vendorTin: string
  billNumber: string
  category: string
  totalMvr: number
  gstMvr: number
  claimable: boolean
}

export interface GstReturn {
  period: PeriodId
  start: string
  end: string
  dueDate: string
  figures: GstReturnFigures
  sales: Array<SalesScheduleRow>
  purchases: Array<PurchaseScheduleRow>
}

export async function gstReturn(s: Scope, period: PeriodId): Promise<GstReturn> {
  const db = s.db
  const { start, end } = periodRange(period)
  const [buckets, docs, expenses] = await db.batch([
    db
      .prepare(
        `SELECT d.id AS doc_id, d.kind, d.exchange_rate AS fx, l.tax_category AS category, l.tax_rate AS rate,
          SUM(l.amount) AS taxable, SUM(l.tax) AS tax
         FROM document_lines l JOIN documents d ON d.id = l.document_id
         WHERE d.business_id = ? AND d.kind IN ('invoice', 'credit_note') AND d.${ISSUED} AND d.issue_date BETWEEN ? AND ?
         GROUP BY d.id, l.tax_category, l.tax_rate`
      )
      .bind(s.bid, start, end),
    db
      .prepare(
        `SELECT id, issue_date, number, kind, customer_name, customer_tin, currency, exchange_rate,
          subtotal_mvr, tax_total_mvr, total_mvr
         FROM documents WHERE business_id = ? AND kind IN ('invoice', 'credit_note') AND ${ISSUED} AND issue_date BETWEEN ? AND ?
         ORDER BY issue_date, number`
      )
      .bind(s.bid, start, end),
    db
      .prepare(
        `SELECT date, vendor, vendor_tin, bill_number, category, amount_mvr, gst_mvr, gst_claimable,
          gst_rate, expenditure
         FROM expenses WHERE business_id = ? AND date BETWEEN ? AND ? ORDER BY date, created_at`
      )
      .bind(s.bid, start, end),
  ])
  const bucketRows = buckets!.results as Array<{
    doc_id: string
    kind: "invoice" | "credit_note"
    fx: number
    category: TaxCategory
    rate: number
    taxable: number
    tax: number
  }>
  // Each document's value by kind of supply, in MVR, for the Output Tax Statement.
  const byDoc = new Map<string, Record<TaxCategory, number>>()
  for (const b of bucketRows) {
    const split = byDoc.get(b.doc_id) ?? { standard: 0, zero: 0, exempt: 0, out_of_scope: 0 }
    split[b.category] += toMvr(b.taxable, b.fx)
    byDoc.set(b.doc_id, split)
  }
  const saleRows: Array<SaleRow> = (
    bucketRows as Array<{
      kind: "invoice" | "credit_note"
      fx: number
      category: TaxCategory
      rate: number
      taxable: number
      tax: number
    }>
  ).map((b) => ({
    kind: b.kind,
    category: b.category,
    taxRate: b.rate,
    taxableMvr: toMvr(b.taxable, b.fx),
    taxMvr: toMvr(b.tax, b.fx),
  }))
  const expenseRows = expenses!.results as Array<{
    date: string
    vendor: string
    vendor_tin: string
    bill_number: string
    category: string
    amount_mvr: number
    gst_mvr: number
    gst_claimable: number
    gst_rate: number
    expenditure: "revenue" | "capital"
  }>
  const purchaseRows: Array<PurchaseRow> = expenseRows.map((e) => ({
    amountMvr: e.amount_mvr,
    gstMvr: e.gst_mvr,
    claimable: e.gst_claimable === 1 && e.gst_mvr > 0,
  }))
  return {
    period,
    start,
    end,
    dueDate: filingDueDate(period),
    figures: gstReturnFigures(saleRows, purchaseRows),
    sales: (
      docs!.results as Array<{
        id: string
        issue_date: string
        number: string
        kind: "invoice" | "credit_note"
        customer_name: string
        customer_tin: string
        currency: string
        exchange_rate: number
        subtotal_mvr: number
        tax_total_mvr: number
        total_mvr: number
      }>
    ).map((d) => {
      const sign = d.kind === "credit_note" ? -1 : 1
      const split = byDoc.get(d.id) ?? { standard: 0, zero: 0, exempt: 0, out_of_scope: 0 }
      return {
        standardMvr: sign * split.standard,
        zeroRatedMvr: sign * split.zero,
        exemptMvr: sign * split.exempt,
        outOfScopeMvr: sign * split.out_of_scope,
        date: d.issue_date,
        number: d.number,
        kind: d.kind,
        customerName: d.customer_name,
        customerTin: d.customer_tin,
        currency: d.currency,
        exchangeRate: d.exchange_rate,
        valueMvr: sign * d.subtotal_mvr,
        gstMvr: sign * d.tax_total_mvr,
        totalMvr: sign * d.total_mvr,
      }
    }),
    purchases: expenseRows.map((e) => ({
      date: e.date,
      vendor: e.vendor,
      vendorTin: e.vendor_tin,
      billNumber: e.bill_number,
      category: e.category,
      totalMvr: e.amount_mvr,
      gstMvr: e.gst_mvr,
      claimable: e.gst_claimable === 1 && e.gst_mvr > 0,
      gstRate: e.gst_rate,
      expenditure: e.expenditure,
    })),
  }
}

/** Figures for an income tax summary over a calendar year. */
export async function incomeTaxSummary(s: Scope, year: number) {
  const from = `${year}-01-01`
  const to = `${year}-12-31`
  const pl = await profitAndLoss(s, from, to)
  return { year, from, to, revenue: pl.sales, expenses: pl.expenses, profit: pl.profit }
}

/** Invoices whose reminder is due today: overdue by one of `days`, not yet reminded for that step. */
export function reminderDue(
  dueDate: string,
  today: string,
  days: ReadonlyArray<number>,
  sent: number
) {
  const late = daysBetween(dueDate, today)
  const step = days.filter((d) => d <= late).length
  return step > sent ? step : null
}
