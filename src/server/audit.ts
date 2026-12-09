/**
 * Who changed what. Every write in the app adds a row here, in the same batch
 * where it can. Rows belong to a business, or (bid null) to the install.
 */
import { now, pageOf } from "./db"
import type { Page } from "./db"

export interface AuditEntry {
  id: number
  at: number
  actor: string
  action: string
  entity: string
  entityId: string | null
  summary: string
  details: string | null
}

export interface AuditInput {
  actor: string
  action: string
  entity: string
  entityId?: string | null
  summary: string
  details?: unknown
}

/** A business's log (bid), or the install's own (bid null). */
export interface AuditScope {
  db: D1Database
  bid: string | null
}

export function auditStatement(s: AuditScope, entry: AuditInput): D1PreparedStatement {
  return s.db
    .prepare(
      `INSERT INTO audit_log (business_id, at, actor, action, entity, entity_id, summary, details)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      s.bid,
      now(),
      entry.actor,
      entry.action,
      entry.entity,
      entry.entityId ?? null,
      entry.summary,
      entry.details === undefined ? null : JSON.stringify(entry.details)
    )
}

export async function audit(s: AuditScope, entry: AuditInput): Promise<void> {
  await auditStatement(s, entry).run()
}

interface AuditRow {
  id: number
  at: number
  actor: string
  action: string
  entity: string
  entity_id: string | null
  summary: string
  details: string | null
}

const toEntry = (r: AuditRow): AuditEntry => ({
  id: r.id,
  at: r.at,
  actor: r.actor,
  action: r.action,
  entity: r.entity,
  entityId: r.entity_id,
  summary: r.summary,
  details: r.details,
})

/** One business's log, or the install's (bid null). */
export async function listAudit(
  s: AuditScope,
  opts: { page: number; entity?: string; entityId?: string; size?: number }
): Promise<Page<AuditEntry>> {
  const size = opts.size ?? 50
  const where: Array<string> = [s.bid === null ? "business_id IS NULL" : "business_id = ?"]
  const args: Array<unknown> = s.bid === null ? [] : [s.bid]
  if (opts.entity) {
    where.push("entity = ?")
    args.push(opts.entity)
  }
  if (opts.entityId) {
    where.push("entity_id = ?")
    args.push(opts.entityId)
  }
  const clause = `WHERE ${where.join(" AND ")}`
  const [count, rows] = await s.db.batch([
    s.db.prepare(`SELECT COUNT(*) AS n FROM audit_log ${clause}`).bind(...args),
    s.db
      .prepare(`SELECT * FROM audit_log ${clause} ORDER BY at DESC, id DESC LIMIT ? OFFSET ?`)
      .bind(...args, size, (opts.page - 1) * size),
  ])
  const total = (count!.results[0] as { n: number }).n
  return pageOf((rows!.results as Array<AuditRow>).map(toEntry), total, opts.page, size)
}
