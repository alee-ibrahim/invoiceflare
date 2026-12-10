/**
 * A daily copy of the whole database in R2, from the cron: every table, every
 * row, as gzipped JSON under `backups/db/<date>.json.gz`, kept for
 * BACKUP_DAYS days. It sits beside D1's own Time Travel (any minute of the
 * last 30 days), and outlives it: Time Travel ends with the database, these
 * files don't. `scripts/restore.ts` turns one back into SQL.
 */

export const BACKUP_PREFIX = "backups/db/"
export const BACKUP_DAYS = 60
const PAGE = 500

export interface DatabaseDump {
  format: "invoiceflare-d1-dump"
  version: 1
  at: string
  tables: Record<string, { columns: Array<string>; rows: Array<Array<unknown>> }>
}

/** Every table but SQLite's and Cloudflare's own. */
async function tableNames(db: D1Database): Promise<Array<string>> {
  const { results } = await db
    .prepare(
      `SELECT name FROM sqlite_master WHERE type = 'table'
       AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY name`
    )
    .all<{ name: string }>()
  return results.map((r) => r.name)
}

const quote = (name: string) => `"${name.replace(/"/g, '""')}"`

export async function dumpDatabase(db: D1Database, at = new Date()): Promise<DatabaseDump> {
  const dump: DatabaseDump = {
    format: "invoiceflare-d1-dump",
    version: 1,
    at: at.toISOString(),
    tables: {},
  }
  for (const table of await tableNames(db)) {
    const { results: info } = await db
      .prepare(`PRAGMA table_info(${quote(table)})`)
      .all<{ name: string }>()
    const columns = info.map((c) => c.name)
    const rows: Array<Array<unknown>> = []
    for (let offset = 0; ; offset += PAGE) {
      const { results } = await db
        .prepare(`SELECT * FROM ${quote(table)} ORDER BY rowid LIMIT ? OFFSET ?`)
        .bind(PAGE, offset)
        .all<Record<string, unknown>>()
      for (const r of results) rows.push(columns.map((c) => r[c] ?? null))
      if (results.length < PAGE) break
    }
    dump.tables[table] = { columns, rows }
  }
  return dump
}

async function gzip(text: string): Promise<ArrayBuffer> {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"))
  return new Response(stream).arrayBuffer()
}

export async function gunzip(bytes: ArrayBuffer | Uint8Array): Promise<string> {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream("gzip"))
  return new Response(stream).text()
}

/** Writes today's backup and deletes those older than `keepDays`. Returns the key written. */
export async function backupDatabase(
  db: D1Database,
  bucket: R2Bucket,
  at = new Date(),
  keepDays = BACKUP_DAYS
): Promise<{ key: string; tables: number; rows: number; deleted: number }> {
  const dump = await dumpDatabase(db, at)
  const key = `${BACKUP_PREFIX}${at.toISOString().slice(0, 10)}.json.gz`
  await bucket.put(key, await gzip(JSON.stringify(dump)), {
    httpMetadata: { contentType: "application/json", contentEncoding: "gzip" },
    customMetadata: { at: dump.at },
  })
  const cutoff = new Date(at.getTime() - keepDays * 86_400_000).toISOString().slice(0, 10)
  let deleted = 0
  let cursor: string | undefined
  do {
    const list = await bucket.list({ prefix: BACKUP_PREFIX, cursor })
    const old = list.objects.filter(
      (o) => o.key.slice(BACKUP_PREFIX.length, BACKUP_PREFIX.length + 10) < cutoff
    )
    if (old.length) {
      await bucket.delete(old.map((o) => o.key))
      deleted += old.length
    }
    cursor = list.truncated ? list.cursor : undefined
  } while (cursor)
  return {
    key,
    tables: Object.keys(dump.tables).length,
    rows: Object.values(dump.tables).reduce((n, t) => n + t.rows.length, 0),
    deleted,
  }
}

/** Parents before children, so foreign keys hold row by row. */
const RESTORE_ORDER = [
  "users",
  "businesses",
  "memberships",
  "business_domains",
  "customers",
  "customer_contacts",
  "products",
  "projects",
  "recurring",
  "documents",
  "document_lines",
  "payments",
  "expenses",
  "attachments",
  "email_log",
  "audit_log",
  "access_sync",
]

function sqlValue(v: unknown): string {
  if (v === null || v === undefined) return "NULL"
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "NULL"
  if (typeof v === "boolean") return v ? "1" : "0"
  const text = typeof v === "string" ? v : JSON.stringify(v)
  return `'${text.replace(/'/g, "''")}'`
}

/**
 * SQL that puts a dump's rows back into an empty database that already has
 * the schema (run the migrations first). Parents go in before children, and
 * foreign keys are checked at the end of the transaction.
 */
export function restoreSql(
  dump: DatabaseDump,
  skip: ReadonlyArray<string> = ["d1_migrations"]
): string {
  if ((dump as { format?: unknown }).format !== "invoiceflare-d1-dump") {
    throw new Error("Not an invoiceflare backup.")
  }
  const out: Array<string> = ["PRAGMA defer_foreign_keys = true;"]
  const rank = (t: string) => {
    const i = RESTORE_ORDER.indexOf(t)
    return i === -1 ? RESTORE_ORDER.length : i
  }
  const tables = Object.entries(dump.tables).sort(([a], [b]) => rank(a) - rank(b))
  // Children are emptied before their parents.
  for (const [table] of [...tables].reverse()) {
    if (!skip.includes(table)) out.push(`DELETE FROM ${quote(table)};`)
  }
  for (const [table, { columns, rows }] of tables) {
    if (skip.includes(table)) continue
    for (const row of rows) {
      out.push(
        `INSERT INTO ${quote(table)} (${columns.map(quote).join(", ")}) VALUES (${row.map(sqlValue).join(", ")});`
      )
    }
  }
  return `${out.join("\n")}\n`
}
