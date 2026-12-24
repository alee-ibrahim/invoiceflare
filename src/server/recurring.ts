/**
 * Recurring invoices, quotes and expenses. The daily cron (src/server/cron.ts)
 * creates whatever is due; invoices and quotes are left as drafts or issued
 * and emailed, as each schedule says; expenses are simply recorded.
 */
import { addDays } from "@/lib/dates"
import { withoutGst } from "@/lib/gst"
import type {
  RecurringDocumentTemplate,
  RecurringExpenseTemplate,
  RecurringInput,
} from "@/lib/schemas"
import { recurringDocumentTemplate, recurringExpenseTemplate } from "@/lib/schemas"
import type { Frequency } from "@/lib/schedule"
import { dueRuns, nextRun } from "@/lib/schedule"
import { computeTotals } from "@/lib/totals"
import { auditStatement } from "./audit"
import { isGstRegistered } from "./business"
import { newId, now } from "./db"
import type { Scope } from "./db"
import { createDocument } from "./documents"
import { notFound } from "./errors"
import { createExpense, gstToKeep } from "./expenses"
import { checkProject } from "./projects"

export interface RecurringSummary {
  id: string
  kind: "invoice" | "quote" | "expense"
  name: string
  frequency: Frequency
  every: number
  startDate: string
  endDate: string | null
  nextDate: string | null
  action: "draft" | "send"
  active: boolean
  runs: number
  lastRunDate: string | null
  lastError: string | null
  /** Customer or vendor. */
  party: string
  currency: string
  /** Per run, in the schedule's currency. */
  amount: number
}

export interface RecurringDetail extends RecurringSummary {
  template: RecurringDocumentTemplate | RecurringExpenseTemplate
}

interface RecurringRow {
  id: string
  kind: "invoice" | "quote" | "expense"
  name: string
  frequency: Frequency
  every: number
  start_date: string
  end_date: string | null
  next_date: string | null
  action: "draft" | "send"
  template: string
  active: number
  runs: number
  last_run_date: string | null
  last_error: string | null
  party?: string | null
}

function parseTemplate(row: RecurringRow) {
  const json: unknown = JSON.parse(row.template)
  return row.kind === "expense"
    ? recurringExpenseTemplate.parse(json)
    : recurringDocumentTemplate.parse(json)
}

/** `registered` false: a schedule's lines, and so its amount, are without GST, as its runs will be. */
function toDetail(row: RecurringRow, registered: boolean): RecurringDetail {
  const stored = parseTemplate(row)
  const template =
    "lines" in stored && !registered ? { ...stored, lines: withoutGst(stored.lines) } : stored
  let amount = 0
  let party = row.party ?? ""
  if ("lines" in template) {
    amount = computeTotals(template.lines, template.taxMode).total
  } else {
    amount = template.amount
    party = template.vendor
  }
  return {
    id: row.id,
    kind: row.kind,
    name: row.name,
    frequency: row.frequency,
    every: row.every,
    startDate: row.start_date,
    endDate: row.end_date,
    nextDate: row.next_date,
    action: row.action,
    active: row.active === 1,
    runs: row.runs,
    lastRunDate: row.last_run_date,
    lastError: row.last_error,
    party,
    currency: template.currency,
    amount,
    template,
  }
}

const SELECT = `SELECT r.*, c.name AS party FROM recurring r
  LEFT JOIN customers c ON r.kind <> 'expense' AND c.id = json_extract(r.template, '$.customerId')`

export async function listRecurring(s: Scope): Promise<Array<RecurringSummary>> {
  const db = s.db
  const { results } = await db
    .prepare(
      `${SELECT} WHERE r.business_id = ? ORDER BY r.active DESC, r.next_date IS NULL, r.next_date, r.name`
    )
    .bind(s.bid)
    .all<RecurringRow>()
  const registered = await isGstRegistered(s)
  return results.map((r) => {
    const { template: _t, ...summary } = toDetail(r, registered)
    return summary
  })
}

export async function getRecurring(s: Scope, id: string): Promise<RecurringDetail> {
  const db = s.db
  const row = await db
    .prepare(`${SELECT} WHERE r.id = ? AND r.business_id = ?`)
    .bind(id, s.bid)
    .first<RecurringRow>()
  if (!row) throw notFound("That schedule")
  return toDetail(row, await isGstRegistered(s))
}

/** The first run on or after `today` (a start date in the past doesn't create a backlog). */
function firstRun(input: RecurringInput, today: string, keepFrom?: string | null): string | null {
  const schedule = {
    frequency: input.frequency,
    every: input.every,
    startDate: input.startDate,
    endDate: input.endDate,
  }
  let date: string | null = keepFrom && keepFrom >= input.startDate ? keepFrom : input.startDate
  while (date && date < today) date = nextRun(schedule, date)
  return date && (!input.endDate || date <= input.endDate) ? date : null
}

/** The schedule as an unregistered business may save it: no GST, except what an expense keeps. */
function withoutScheduleGst(raw: RecurringInput, before: RecurringDetail | null): RecurringInput {
  if (raw.kind !== "expense") {
    return { ...raw, template: { ...raw.template, lines: withoutGst(raw.template.lines) } }
  }
  const old = before?.kind === "expense" ? (before.template as RecurringExpenseTemplate) : null
  return {
    ...raw,
    template: {
      ...raw.template,
      ...gstToKeep(raw.template, old ?? undefined),
      ...(old && {
        vendorTin: old.vendorTin,
        gstRate: old.gstRate,
        expenditure: old.expenditure,
      }),
    },
  }
}

export async function saveRecurring(
  s: Scope,
  id: string | null,
  raw: RecurringInput,
  by: string,
  today: string
): Promise<string> {
  const db = s.db
  const t = now()
  const existing = id ? await getRecurring(s, id) : null
  const input = (await isGstRegistered(s)) ? raw : withoutScheduleGst(raw, existing)
  if (input.kind !== "expense") {
    const customer = await db
      .prepare("SELECT id FROM customers WHERE id = ? AND business_id = ?")
      .bind(input.template.customerId, s.bid)
      .first()
    if (!customer) throw notFound("That customer")
  }
  // A project must be this business's; checked again on every run.
  await checkProject(s, input.template.projectId)
  if (id && existing) {
    const next = input.active ? firstRun(input, today) : null
    await db.batch([
      db
        .prepare(
          `UPDATE recurring SET kind = ?, name = ?, frequency = ?, every = ?, start_date = ?, end_date = ?,
            next_date = ?, action = ?, template = ?, active = ?, last_error = NULL, updated_at = ? WHERE id = ?`
        )
        .bind(
          input.kind,
          input.name,
          input.frequency,
          input.every,
          input.startDate,
          input.endDate,
          next,
          input.action,
          JSON.stringify(input.template),
          input.active ? 1 : 0,
          t,
          id
        ),
      auditStatement(s, {
        actor: by,
        action: "recurring.update",
        entity: "recurring",
        entityId: id,
        summary: `Edited schedule "${input.name}"${existing.active !== input.active ? (input.active ? " (resumed)" : " (paused)") : ""}`,
      }),
    ])
    return id
  }
  const newIdValue = newId()
  await db.batch([
    db
      .prepare(
        `INSERT INTO recurring (id, business_id, kind, name, frequency, every, start_date, end_date,
          next_date, action, template, active, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        newIdValue,
        s.bid,
        input.kind,
        input.name,
        input.frequency,
        input.every,
        input.startDate,
        input.endDate,
        input.active ? firstRun(input, today) : null,
        input.action,
        JSON.stringify(input.template),
        input.active ? 1 : 0,
        by,
        t,
        t
      ),
    auditStatement(s, {
      actor: by,
      action: "recurring.create",
      entity: "recurring",
      entityId: newIdValue,
      summary: `Created ${input.kind} schedule "${input.name}"`,
    }),
  ])
  return newIdValue
}

export async function deleteRecurring(s: Scope, id: string, by: string): Promise<void> {
  const db = s.db
  const r = await getRecurring(s, id)
  await db.batch([
    db.prepare("DELETE FROM recurring WHERE id = ?").bind(id),
    auditStatement(s, {
      actor: by,
      action: "recurring.delete",
      entity: "recurring",
      entityId: id,
      summary: `Deleted schedule "${r.name}"`,
    }),
  ])
}

export interface CreatedByRun {
  recurringId: string
  kind: "invoice" | "quote" | "expense"
  id: string
  date: string
  action: "draft" | "send"
}

/**
 * Creates everything due up to `today` for one schedule, advancing next_date
 * past each run first, so that a failure never creates the same run twice.
 */
export async function runSchedule(
  s: Scope,
  schedule: RecurringDetail,
  today: string
): Promise<Array<CreatedByRun>> {
  const db = s.db
  if (!schedule.active || !schedule.nextDate) return []
  const runs = dueRuns(
    {
      frequency: schedule.frequency,
      every: schedule.every,
      startDate: schedule.startDate,
      endDate: schedule.endDate,
    },
    schedule.nextDate,
    today
  )
  const created: Array<CreatedByRun> = []
  for (const date of runs) {
    const next = nextRun(
      {
        frequency: schedule.frequency,
        every: schedule.every,
        startDate: schedule.startDate,
        endDate: schedule.endDate,
      },
      date
    )
    // Claim this run: only one cron invocation can move next_date off `date`.
    const claim = await db
      .prepare(
        "UPDATE recurring SET next_date = ?, runs = runs + 1, last_run_date = ?, updated_at = ? WHERE id = ? AND next_date = ?"
      )
      .bind(next, date, now(), schedule.id, date)
      .run()
    if (claim.meta.changes !== 1) break
    try {
      let id: string
      if (schedule.kind === "expense") {
        const t = schedule.template as RecurringExpenseTemplate
        id = await createExpense(s, { ...t, date }, "cron", schedule.id)
      } else {
        const t = schedule.template as RecurringDocumentTemplate
        id = await createDocument(
          s,
          schedule.kind,
          {
            customerId: t.customerId,
            issueDate: date,
            dueDate: schedule.kind === "invoice" ? addDays(date, t.days) : null,
            validUntil: schedule.kind === "quote" ? addDays(date, t.days) : null,
            reference: t.reference,
            currency: t.currency,
            exchangeRate: t.exchangeRate,
            taxMode: t.taxMode,
            lines: t.lines,
            notes: t.notes,
            terms: t.terms,
            creditedInvoiceId: null,
            projectId: t.projectId ?? null,
          },
          "cron",
          { recurringId: schedule.id }
        )
      }
      created.push({
        recurringId: schedule.id,
        kind: schedule.kind,
        id,
        date,
        action: schedule.action,
      })
      await db
        .prepare("UPDATE recurring SET last_error = NULL WHERE id = ?")
        .bind(schedule.id)
        .run()
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      await db.batch([
        db
          .prepare("UPDATE recurring SET last_error = ? WHERE id = ?")
          .bind(message.slice(0, 500), schedule.id),
        auditStatement(s, {
          actor: "cron",
          action: "recurring.failed",
          entity: "recurring",
          entityId: schedule.id,
          summary: `Schedule "${schedule.name}" failed for ${date}: ${message}`,
        }),
      ])
      break
    }
  }
  if (schedule.endDate && runs.length && !(await getRecurring(s, schedule.id)).nextDate) {
    await db.prepare("UPDATE recurring SET active = 0 WHERE id = ?").bind(schedule.id).run()
  }
  return created
}

export async function dueSchedules(s: Scope, today: string): Promise<Array<RecurringDetail>> {
  const db = s.db
  const { results } = await db
    .prepare(
      `${SELECT} WHERE r.business_id = ? AND r.active = 1 AND r.next_date IS NOT NULL AND r.next_date <= ?`
    )
    .bind(s.bid, today)
    .all<RecurringRow>()
  const registered = await isGstRegistered(s)
  return results.map((r) => toDetail(r, registered))
}
