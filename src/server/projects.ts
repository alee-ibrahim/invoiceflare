/**
 * Projects: a name, an optional client, a status and budget, and the invoices,
 * quotes and expenses assigned to it. Payments belong to a project through
 * their invoice; credit notes through the invoice they credit.
 *
 * The figures, all in MVR (the documents' stored `*_mvr` amounts):
 *
 *   invoiced     issued invoices less issued credit notes against them, incl. GST
 *   received     payments on the project's invoices
 *   outstanding  what is still owed on its open invoices (not part of the balance)
 *   expenses     its expenses, incl. GST: what was paid out
 *   balance      received − expenses: the project's cash position
 *   profit       sales excl. GST − expenses excl. claimable GST, as in Profit and loss
 *                (all of an expense when the business is not GST-registered)
 *
 * With a date range, invoices and credit notes count by issue date, payments
 * and expenses by their own date. That is the Blaze balance tracker's model:
 * money in and out by when it moved, with what is owed shown beside it.
 */
import { addMonths } from "@/lib/dates"
import type { ProjectInput, ProjectsSearch } from "@/lib/schemas"
import type { DocumentStatus } from "@/lib/status"
import { auditStatement } from "./audit"
import { expenseCostSql, isGstRegistered } from "./business"
import { BALANCE_MVR_SQL } from "./customers"
import { likePattern, newId, now, placeholders } from "./db"
import type { Scope } from "./db"
import { invalid, notFound } from "./errors"

export type ProjectStatus = "active" | "closed"

export interface ProjectFigures {
  invoiced: number
  received: number
  outstanding: number
  expenses: number
  /** received − expenses */
  balance: number
  sales: number
  expensesExGst: number
  /** sales − expensesExGst */
  profit: number
}

export interface ProjectSummary {
  id: string
  name: string
  customerId: string | null
  customerName: string | null
  status: ProjectStatus
  budget: number | null
  notes: string
  invoiceCount: number
  expenseCount: number
  createdAt: number
  updatedAt: number
  /** Only for those who may read reports. */
  figures: ProjectFigures | null
}

interface ProjectRow {
  id: string
  business_id: string
  name: string
  customer_id: string | null
  customer_name: string | null
  status: ProjectStatus
  budget: number | null
  notes: string
  invoice_count: number
  expense_count: number
  created_at: number
  updated_at: number
}

const PROJECT_SELECT = `SELECT p.*, c.name AS customer_name,
  (SELECT COUNT(*) FROM documents d WHERE d.project_id = p.id AND d.kind = 'invoice'
    AND d.status <> 'void') AS invoice_count,
  (SELECT COUNT(*) FROM expenses e WHERE e.project_id = p.id) AS expense_count
  FROM projects p LEFT JOIN customers c ON c.id = p.customer_id`

const toSummary = (r: ProjectRow, figures: ProjectFigures | null): ProjectSummary => ({
  id: r.id,
  name: r.name,
  customerId: r.customer_id,
  customerName: r.customer_name,
  status: r.status,
  budget: r.budget,
  notes: r.notes,
  invoiceCount: r.invoice_count,
  expenseCount: r.expense_count,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  figures,
})

export interface DateRange {
  from?: string
  to?: string
}

const EMPTY: ProjectFigures = {
  invoiced: 0,
  received: 0,
  outstanding: 0,
  expenses: 0,
  balance: 0,
  sales: 0,
  expensesExGst: 0,
  profit: 0,
}

/** `AND col BETWEEN …` for the range's ends that are set. */
function rangeSql(column: string, range: DateRange): { sql: string; args: Array<string> } {
  const parts: Array<string> = []
  const args: Array<string> = []
  if (range.from) {
    parts.push(`${column} >= ?`)
    args.push(range.from)
  }
  if (range.to) {
    parts.push(`${column} <= ?`)
    args.push(range.to)
  }
  return { sql: parts.map((p) => ` AND ${p}`).join(""), args }
}

/** The figures of every project of the business (or one), keyed by project id. */
export async function projectFigures(
  s: Scope,
  range: DateRange,
  projectId?: string
): Promise<Map<string, ProjectFigures>> {
  const db = s.db
  const one = projectId ? " AND d.project_id = ?" : ""
  const oneArg = projectId ? [projectId] : []
  const inv = rangeSql("d.issue_date", range)
  const cn = rangeSql("c.issue_date", range)
  const pay = rangeSql("pm.date", range)
  const exp = rangeSql("e.date", range)
  const cost = expenseCostSql(await isGstRegistered(s), "e.")
  const [invoices, credits, payments, open, expenses] = await db.batch([
    db
      .prepare(
        `SELECT d.project_id AS pid, SUM(d.total_mvr) AS total, SUM(d.subtotal_mvr) AS sales
         FROM documents d WHERE d.business_id = ? AND d.kind = 'invoice'
           AND d.status NOT IN ('draft', 'void') AND d.project_id IS NOT NULL${one}${inv.sql}
         GROUP BY d.project_id`
      )
      .bind(s.bid, ...oneArg, ...inv.args),
    db
      .prepare(
        `SELECT d.project_id AS pid, SUM(c.total_mvr) AS total, SUM(c.subtotal_mvr) AS sales
         FROM documents c JOIN documents d ON d.id = c.credited_invoice_id
         WHERE c.business_id = ? AND c.kind = 'credit_note' AND c.status = 'issued'
           AND d.project_id IS NOT NULL${one}${cn.sql}
         GROUP BY d.project_id`
      )
      .bind(s.bid, ...oneArg, ...cn.args),
    db
      .prepare(
        `SELECT d.project_id AS pid, SUM(pm.amount_mvr) AS total
         FROM payments pm JOIN documents d ON d.id = pm.invoice_id
         WHERE pm.business_id = ? AND d.project_id IS NOT NULL${one}${pay.sql}
         GROUP BY d.project_id`
      )
      .bind(s.bid, ...oneArg, ...pay.args),
    db
      .prepare(
        `SELECT d.project_id AS pid, SUM(${BALANCE_MVR_SQL}) AS total
         FROM documents d WHERE d.business_id = ? AND d.kind = 'invoice'
           AND d.status IN ('sent', 'partial', 'overdue') AND d.project_id IS NOT NULL${one}${inv.sql}
         GROUP BY d.project_id`
      )
      .bind(s.bid, ...oneArg, ...inv.args),
    db
      .prepare(
        `SELECT e.project_id AS pid, SUM(e.amount_mvr) AS total,
           SUM(${cost}) AS ex_gst
         FROM expenses e WHERE e.business_id = ? AND e.project_id IS NOT NULL${projectId ? " AND e.project_id = ?" : ""}${exp.sql}
         GROUP BY e.project_id`
      )
      .bind(s.bid, ...oneArg, ...exp.args),
  ])
  const out = new Map<string, ProjectFigures>()
  const at = (pid: string) => {
    let f = out.get(pid)
    if (!f) out.set(pid, (f = { ...EMPTY }))
    return f
  }
  type Sum = { pid: string; total: number; sales?: number; ex_gst?: number }
  for (const r of invoices!.results as Array<Sum>) {
    at(r.pid).invoiced += r.total
    at(r.pid).sales += r.sales ?? 0
  }
  for (const r of credits!.results as Array<Sum>) {
    at(r.pid).invoiced -= r.total
    at(r.pid).sales -= r.sales ?? 0
  }
  for (const r of payments!.results as Array<Sum>) at(r.pid).received += r.total
  for (const r of open!.results as Array<Sum>) at(r.pid).outstanding += r.total
  for (const r of expenses!.results as Array<Sum>) {
    at(r.pid).expenses += r.total
    at(r.pid).expensesExGst += r.ex_gst ?? 0
  }
  for (const f of out.values()) {
    f.balance = f.received - f.expenses
    f.profit = f.sales - f.expensesExGst
  }
  return out
}

export interface ProjectList {
  rows: Array<ProjectSummary>
  /** The listed projects' figures added up; null without reports.read. */
  totals: ProjectFigures | null
}

export async function listProjects(
  s: Scope,
  search: ProjectsSearch,
  withFigures: boolean
): Promise<ProjectList> {
  const where = ["p.business_id = ?"]
  const args: Array<unknown> = [s.bid]
  const status = search.status ?? "active"
  if (status !== "all") {
    where.push("p.status = ?")
    args.push(status)
  }
  if (search.q) {
    where.push("(p.name LIKE ? ESCAPE '\\' OR c.name LIKE ? ESCAPE '\\')")
    const q = likePattern(search.q)
    args.push(q, q)
  }
  const { results } = await s.db
    .prepare(
      `${PROJECT_SELECT} WHERE ${where.join(" AND ")}
       ORDER BY p.status, p.name COLLATE NOCASE LIMIT 500`
    )
    .bind(...args)
    .all<ProjectRow>()
  if (!withFigures) return { rows: results.map((r) => toSummary(r, null)), totals: null }
  const figures = await projectFigures(s, search)
  const rows = results.map((r) => toSummary(r, figures.get(r.id) ?? { ...EMPTY }))
  const totals = { ...EMPTY }
  for (const r of rows) {
    for (const k of Object.keys(totals) as Array<keyof ProjectFigures>) totals[k] += r.figures![k]
  }
  return { rows, totals }
}

export interface ProjectOption {
  id: string
  name: string
  status: ProjectStatus
  customerId: string | null
}

/** Every project, for pickers (closed ones last). */
export async function projectOptions(s: Scope): Promise<Array<ProjectOption>> {
  const { results } = await s.db
    .prepare(
      `SELECT id, name, status, customer_id FROM projects WHERE business_id = ?
       ORDER BY status, name COLLATE NOCASE LIMIT 2000`
    )
    .bind(s.bid)
    .all<{ id: string; name: string; status: ProjectStatus; customer_id: string | null }>()
  return results.map((r) => ({
    id: r.id,
    name: r.name,
    status: r.status,
    customerId: r.customer_id,
  }))
}

async function getProjectRow(s: Scope, id: string): Promise<ProjectRow> {
  const row = await s.db
    .prepare(`${PROJECT_SELECT} WHERE p.id = ? AND p.business_id = ?`)
    .bind(id, s.bid)
    .first<ProjectRow>()
  if (!row) throw notFound("That project")
  return row
}

/** A project id from input: this business's, or refused. Null clears it. */
export async function checkProject(
  s: Scope,
  projectId: string | null | undefined
): Promise<string | null> {
  if (!projectId) return null
  const row = await s.db
    .prepare("SELECT id FROM projects WHERE id = ? AND business_id = ?")
    .bind(projectId, s.bid)
    .first<{ id: string }>()
  if (!row) throw invalid("Pick a project.")
  return row.id
}

async function checkCustomer(s: Scope, customerId: string | null): Promise<void> {
  if (!customerId) return
  const row = await s.db
    .prepare("SELECT id FROM customers WHERE id = ? AND business_id = ?")
    .bind(customerId, s.bid)
    .first()
  if (!row) throw invalid("Pick a customer.")
}

export async function createProject(s: Scope, input: ProjectInput, by: string): Promise<string> {
  await checkCustomer(s, input.customerId)
  const id = newId()
  const t = now()
  await s.db.batch([
    s.db
      .prepare(
        `INSERT INTO projects (id, business_id, name, customer_id, status, budget, notes, created_by,
          created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        id,
        s.bid,
        input.name,
        input.customerId,
        input.status,
        input.budget,
        input.notes,
        by,
        t,
        t
      ),
    auditStatement(s, {
      actor: by,
      action: "project.create",
      entity: "project",
      entityId: id,
      summary: `Created project ${input.name}`,
    }),
  ])
  return id
}

export async function updateProject(
  s: Scope,
  id: string,
  input: ProjectInput,
  by: string
): Promise<void> {
  const before = await getProjectRow(s, id)
  await checkCustomer(s, input.customerId)
  await s.db.batch([
    s.db
      .prepare(
        `UPDATE projects SET name = ?, customer_id = ?, status = ?, budget = ?, notes = ?,
          updated_at = ? WHERE id = ? AND business_id = ?`
      )
      .bind(
        input.name,
        input.customerId,
        input.status,
        input.budget,
        input.notes,
        now(),
        id,
        s.bid
      ),
    auditStatement(s, {
      actor: by,
      action: "project.update",
      entity: "project",
      entityId: id,
      summary:
        before.status !== input.status
          ? `${input.status === "closed" ? "Closed" : "Reopened"} project ${input.name}`
          : `Edited project ${input.name}`,
    }),
  ])
}

/** Deletes a project. Its invoices, quotes and expenses stay, without a project. */
export async function deleteProject(s: Scope, id: string, by: string): Promise<void> {
  const row = await getProjectRow(s, id)
  const db = s.db
  await db.batch([
    db
      .prepare("UPDATE documents SET project_id = NULL WHERE business_id = ? AND project_id = ?")
      .bind(s.bid, id),
    db
      .prepare("UPDATE expenses SET project_id = NULL WHERE business_id = ? AND project_id = ?")
      .bind(s.bid, id),
    db
      .prepare(
        `UPDATE recurring SET template = json_remove(template, '$.projectId')
         WHERE business_id = ? AND json_extract(template, '$.projectId') = ?`
      )
      .bind(s.bid, id),
    db.prepare("DELETE FROM projects WHERE id = ? AND business_id = ?").bind(id, s.bid),
    auditStatement(s, {
      actor: by,
      action: "project.delete",
      entity: "project",
      entityId: id,
      summary: `Deleted project ${row.name} (${row.invoice_count} invoices and ${row.expense_count} expenses unassigned)`,
    }),
  ])
}

export type AssignTarget = "document" | "expense"

/**
 * Puts invoices and quotes, or expenses, in a project (or takes them out, with
 * null). Works on issued invoices too: the project is the business's own
 * bookkeeping, never printed. Records of other businesses, and credit notes,
 * are left alone. Returns how many changed.
 */
export async function assignProject(
  s: Scope,
  target: AssignTarget,
  ids: ReadonlyArray<string>,
  projectId: string | null,
  by: string
): Promise<number> {
  const pid = await checkProject(s, projectId)
  const name = pid ? (await getProjectRow(s, pid)).name : null
  const unique = [...new Set(ids)]
  let changed = 0
  for (let i = 0; i < unique.length; i += 90) {
    const chunk = unique.slice(i, i + 90)
    const result = await s.db
      .prepare(
        target === "document"
          ? `UPDATE documents SET project_id = ?, updated_at = ? WHERE business_id = ?
               AND kind IN ('invoice', 'quote') AND id IN (${placeholders(chunk.length)})`
          : `UPDATE expenses SET project_id = ?, updated_at = ? WHERE business_id = ?
               AND id IN (${placeholders(chunk.length)})`
      )
      .bind(pid, now(), s.bid, ...chunk)
      .run()
    changed += result.meta.changes
  }
  const what = target === "document" ? "document" : "expense"
  await s.db.batch([
    auditStatement(s, {
      actor: by,
      action: pid ? "project.assign" : "project.unassign",
      entity: "project",
      entityId: pid,
      summary: pid
        ? `Put ${changed} ${what}${changed === 1 ? "" : "s"} in project ${name}`
        : `Took ${changed} ${what}${changed === 1 ? "" : "s"} out of their project`,
      details: { target, ids: unique },
    }),
  ])
  return changed
}

/* One project in full */

export interface ProjectDocument {
  id: string
  kind: "invoice" | "quote"
  number: string | null
  status: DocumentStatus
  customerName: string
  issueDate: string
  currency: "MVR" | "USD"
  total: number
  totalMvr: number
  /** Invoices: still owed, in MVR. */
  balanceMvr: number
}

export interface ProjectPayment {
  id: string
  date: string
  invoiceId: string
  invoiceNumber: string | null
  customerName: string
  method: string
  reference: string
  amountMvr: number
}

export interface ProjectExpense {
  id: string
  date: string
  vendor: string
  category: string
  description: string
  amountMvr: number
  gstMvr: number
}

export interface ProjectCredit {
  id: string
  number: string | null
  invoiceNumber: string | null
  issueDate: string
  totalMvr: number
}

export interface ProjectMonth {
  month: string
  in: number
  out: number
  net: number
  /** The running balance at the month's end, from the start of the range. */
  balance: number
}

export interface ProjectDetail extends ProjectSummary {
  invoices: Array<ProjectDocument>
  quotes: Array<ProjectDocument>
  /** Null without reports.read. */
  payments: Array<ProjectPayment> | null
  credits: Array<ProjectCredit> | null
  expenses: Array<ProjectExpense>
  months: Array<ProjectMonth> | null
}

const LIST_LIMIT = 1000

/** Money in and out by month, with the running balance, from monthly sums. */
export function projectMonths(
  ins: ReadonlyMap<string, number>,
  outs: ReadonlyMap<string, number>
): Array<ProjectMonth> {
  const keys = [...new Set([...ins.keys(), ...outs.keys()])].sort()
  if (!keys.length) return []
  const months: Array<ProjectMonth> = []
  let balance = 0
  for (let m = `${keys[0]}-01`; m.slice(0, 7) <= keys.at(-1)!; m = addMonths(m, 1)) {
    const key = m.slice(0, 7)
    const i = ins.get(key) ?? 0
    const o = outs.get(key) ?? 0
    balance += i - o
    months.push({ month: key, in: i, out: o, net: i - o, balance })
  }
  return months
}

export async function getProject(
  s: Scope,
  id: string,
  range: DateRange,
  withFigures: boolean
): Promise<ProjectDetail> {
  const db = s.db
  const row = await getProjectRow(s, id)
  const inv = rangeSql("d.issue_date", range)
  const pay = rangeSql("pm.date", range)
  const exp = rangeSql("e.date", range)
  const cn = rangeSql("c.issue_date", range)
  // Drafts are listed as they would be issued: without GST for an unregistered business.
  const draftNet = (await isGstRegistered(s)) ? "0" : "d.status = 'draft'"
  const [docs, payments, expenses, credits, inByMonth, outByMonth] = await db.batch([
    db
      .prepare(
        `SELECT d.id, d.kind, d.number, d.status, d.customer_name, d.issue_date, d.currency,
           CASE WHEN ${draftNet} THEN d.subtotal ELSE d.total END AS total,
           CASE WHEN ${draftNet} THEN d.subtotal_mvr ELSE d.total_mvr END AS total_mvr, CASE WHEN d.kind = 'invoice' AND d.status IN ('sent', 'partial', 'overdue')
             THEN ${BALANCE_MVR_SQL} ELSE 0 END AS balance_mvr
         FROM documents d WHERE d.business_id = ? AND d.project_id = ?${inv.sql}
         ORDER BY d.issue_date DESC, d.created_at DESC LIMIT ${LIST_LIMIT}`
      )
      .bind(s.bid, id, ...inv.args),
    db
      .prepare(
        `SELECT pm.id, pm.date, pm.invoice_id, d.number, d.customer_name, pm.method, pm.reference,
           pm.amount_mvr
         FROM payments pm JOIN documents d ON d.id = pm.invoice_id
         WHERE pm.business_id = ? AND d.project_id = ?${pay.sql}
         ORDER BY pm.date DESC, pm.created_at DESC LIMIT ${LIST_LIMIT}`
      )
      .bind(s.bid, id, ...pay.args),
    db
      .prepare(
        `SELECT e.id, e.date, e.vendor, e.category, e.description, e.amount_mvr, e.gst_mvr
         FROM expenses e WHERE e.business_id = ? AND e.project_id = ?${exp.sql}
         ORDER BY e.date DESC, e.created_at DESC LIMIT ${LIST_LIMIT}`
      )
      .bind(s.bid, id, ...exp.args),
    db
      .prepare(
        `SELECT c.id, c.number, d.number AS invoice_number, c.issue_date, c.total_mvr
         FROM documents c JOIN documents d ON d.id = c.credited_invoice_id
         WHERE c.business_id = ? AND c.kind = 'credit_note' AND c.status = 'issued'
           AND d.project_id = ?${cn.sql}
         ORDER BY c.issue_date DESC LIMIT ${LIST_LIMIT}`
      )
      .bind(s.bid, id, ...cn.args),
    db
      .prepare(
        `SELECT substr(pm.date, 1, 7) AS month, SUM(pm.amount_mvr) AS total
         FROM payments pm JOIN documents d ON d.id = pm.invoice_id
         WHERE pm.business_id = ? AND d.project_id = ?${pay.sql} GROUP BY month`
      )
      .bind(s.bid, id, ...pay.args),
    db
      .prepare(
        `SELECT substr(e.date, 1, 7) AS month, SUM(e.amount_mvr) AS total
         FROM expenses e WHERE e.business_id = ? AND e.project_id = ?${exp.sql} GROUP BY month`
      )
      .bind(s.bid, id, ...exp.args),
  ])
  const monthMap = (r: D1Result) =>
    new Map((r.results as Array<{ month: string; total: number }>).map((m) => [m.month, m.total]))
  type DocRow = {
    id: string
    kind: "invoice" | "quote"
    number: string | null
    status: DocumentStatus
    customer_name: string
    issue_date: string
    currency: "MVR" | "USD"
    total: number
    total_mvr: number
    balance_mvr: number
  }
  const documents = (docs!.results as Array<DocRow>).map((d): ProjectDocument => ({
    id: d.id,
    kind: d.kind,
    number: d.number,
    status: d.status,
    customerName: d.customer_name,
    issueDate: d.issue_date,
    currency: d.currency,
    total: d.total,
    totalMvr: d.total_mvr,
    balanceMvr: d.balance_mvr,
  }))
  const paymentList = (
    payments!.results as Array<{
      id: string
      date: string
      invoice_id: string
      number: string | null
      customer_name: string
      method: string
      reference: string
      amount_mvr: number
    }>
  ).map((p) => ({
    id: p.id,
    date: p.date,
    invoiceId: p.invoice_id,
    invoiceNumber: p.number,
    customerName: p.customer_name,
    method: p.method,
    reference: p.reference,
    amountMvr: p.amount_mvr,
  }))
  const expenseList = (
    expenses!.results as Array<{
      id: string
      date: string
      vendor: string
      category: string
      description: string
      amount_mvr: number
      gst_mvr: number
    }>
  ).map((e) => ({
    id: e.id,
    date: e.date,
    vendor: e.vendor,
    category: e.category,
    description: e.description,
    amountMvr: e.amount_mvr,
    gstMvr: e.gst_mvr,
  }))
  const creditList = (
    credits!.results as Array<{
      id: string
      number: string | null
      invoice_number: string | null
      issue_date: string
      total_mvr: number
    }>
  ).map((c) => ({
    id: c.id,
    number: c.number,
    invoiceNumber: c.invoice_number,
    issueDate: c.issue_date,
    totalMvr: c.total_mvr,
  }))
  const figures = withFigures
    ? ((await projectFigures(s, range, id)).get(id) ?? { ...EMPTY })
    : null
  return {
    ...toSummary(row, figures),
    invoices: documents.filter((d) => d.kind === "invoice"),
    quotes: documents.filter((d) => d.kind === "quote"),
    payments: withFigures ? paymentList : null,
    credits: withFigures ? creditList : null,
    expenses: expenseList,
    months: withFigures ? projectMonths(monthMap(inByMonth!), monthMap(outByMonth!)) : null,
  }
}
