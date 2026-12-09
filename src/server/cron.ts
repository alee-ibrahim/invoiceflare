/**
 * The daily run, in this order:
 *
 *   1. Recurring schedules: create today's (and any missed) invoices, quotes
 *      and expenses; issue and email the ones set to "send".
 *   2. Statuses: invoices past their due date become overdue, sent quotes past
 *      their validity date expire.
 *   3. Reminders: overdue invoices get an email on each of the reminder days.
 *
 * Before any of that, Cloudflare Access is re-synced with the members
 * (src/server/access-sync.ts), which repairs any sync that failed.
 *
 * Every business is run in turn. Each step catches its own failures, so one
 * bad schedule, bounced address or broken business does not stop the rest.
 */
import { today as todayIn } from "@/lib/dates"
import { syncAccess } from "./access-sync"
import { getBusiness } from "./business"
import { auditStatement } from "./audit"
import { now } from "./db"
import type { Scope } from "./db"
import { emailProblem } from "./email"
import { getDocument, issueDocument, refreshInvoice } from "./documents"
import { dueSchedules, runSchedule } from "./recurring"
import { reminderDue } from "./reports"
import type { AppEnv } from "./send"
import { businessOrigin } from "./hosts"
import { defaultMail, documentRecipients, sendDocument, sendReminder } from "./send"

export interface CronReport {
  business: string
  today: string
  created: number
  sent: number
  overdue: number
  expired: number
  reminders: number
  errors: Array<string>
}

/** The daily run for every business in the install. */
export async function runDaily(env: AppEnv, at = Date.now()): Promise<Array<CronReport>> {
  // Repairs any Cloudflare Access sync that failed since yesterday. Never throws.
  const access = await syncAccess(env, { actor: "cron" })
  if (access.status === "failed") console.error("daily access sync failed", access.error)
  const { results } = await env.DB.prepare(
    "SELECT id, slug FROM businesses WHERE archived_at IS NULL ORDER BY created_at"
  ).all<{ id: string; slug: string }>()
  const reports: Array<CronReport> = []
  for (const b of results) {
    try {
      reports.push(await runBusinessDaily(env, { db: env.DB, bid: b.id }, at))
    } catch (error) {
      console.error("daily run failed for", b.slug, error)
    }
  }
  return reports
}

/** The daily run for one business, in its own time zone. */
export async function runBusinessDaily(
  env: AppEnv,
  s: Scope,
  at = Date.now()
): Promise<CronReport> {
  const db = s.db
  const business = await getBusiness(s)
  const today = todayIn(business.timeZone, at)
  const origin = await businessOrigin(db, env, s.bid)
  const report: CronReport = {
    business: business.slug,
    today,
    created: 0,
    sent: 0,
    overdue: 0,
    expired: 0,
    reminders: 0,
    errors: [],
  }
  const canEmail = emailProblem(env, business) === null

  // 1. Schedules.
  for (const schedule of await dueSchedules(s, today)) {
    try {
      const created = await runSchedule(s, schedule, today)
      report.created += created.length
      for (const item of created) {
        if (item.kind === "expense" || item.action !== "send") continue
        try {
          if (!canEmail) {
            // Issue it anyway, so it is numbered and ready; it just isn't emailed.
            await issueDocument(s, item.id, "cron", today)
            throw new Error("Email isn't set up, so it was issued but not sent.")
          }
          const doc = await getDocument(s, item.id)
          const to = await documentRecipients(s, doc)
          if (!to.length) throw new Error(`${doc.customerName} has no email address.`)
          const mail = defaultMail(business, doc)
          await sendDocument(env, s, { id: item.id, to, cc: [], ...mail }, "cron", today, origin)
          report.sent += 1
        } catch (error) {
          report.errors.push(
            `${schedule.name}: ${error instanceof Error ? error.message : String(error)}`
          )
        }
      }
    } catch (error) {
      report.errors.push(
        `${schedule.name}: ${error instanceof Error ? error.message : String(error)}`
      )
    }
  }

  // 2. Statuses.
  const overdue = await db
    .prepare(
      "SELECT id FROM documents WHERE business_id = ? AND kind = 'invoice' AND status IN ('sent', 'partial') AND due_date < ?"
    )
    .bind(s.bid, today)
    .all<{ id: string }>()
  for (const { id } of overdue.results) {
    await refreshInvoice(s, id, today)
    report.overdue += 1
  }
  const expired = await db
    .prepare(
      "UPDATE documents SET status = 'expired', updated_at = ? WHERE business_id = ? AND kind = 'quote' AND status = 'sent' AND valid_until < ? RETURNING id"
    )
    .bind(now(), s.bid, today)
    .all<{ id: string }>()
  report.expired = expired.results.length

  // 3. Reminders.
  if (business.remindersEnabled && canEmail && business.reminderDays.length) {
    const { results } = await db
      .prepare(
        "SELECT id, number, due_date, reminders_sent FROM documents WHERE business_id = ? AND kind = 'invoice' AND status = 'overdue'"
      )
      .bind(s.bid)
      .all<{ id: string; number: string; due_date: string; reminders_sent: number }>()
    for (const invoice of results) {
      const step = reminderDue(
        invoice.due_date,
        today,
        business.reminderDays,
        invoice.reminders_sent
      )
      if (step === null) continue
      try {
        // Count it first: a failure is logged, and not retried every day.
        await db
          .prepare("UPDATE documents SET reminders_sent = ?, last_reminder_at = ? WHERE id = ?")
          .bind(step, now(), invoice.id)
          .run()
        await sendReminder(env, s, invoice.id, origin)
        report.reminders += 1
      } catch (error) {
        report.errors.push(
          `Reminder for ${invoice.number}: ${error instanceof Error ? error.message : String(error)}`
        )
      }
    }
  }

  if (report.created || report.sent || report.expired || report.reminders || report.errors.length) {
    await auditStatement(s, {
      actor: "cron",
      action: "cron.daily",
      entity: "system",
      summary: `Daily run: ${report.created} created, ${report.sent} sent, ${report.reminders} reminders, ${report.expired} quotes expired${report.errors.length ? `, ${report.errors.length} problems` : ""}`,
      details: report.errors.length ? { errors: report.errors } : undefined,
    }).run()
  }
  return report
}
