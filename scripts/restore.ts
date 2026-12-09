/**
 * Turns a backup from R2 (backups/db/<date>.json.gz) into SQL for D1:
 *
 *   pnpm exec wrangler r2 object get invoiceflare/backups/db/2026-12-09.json.gz --remote --file backup.json.gz
 *   vpx scripts/restore.ts backup.json.gz > restore.sql
 *   pnpm exec wrangler d1 execute DB --remote --file restore.sql
 *
 * The SQL empties each table and inserts the backup's rows, so run it on a
 * database that has the schema (all migrations applied). See README, Backups.
 */
import { readFileSync } from "node:fs"
import { gunzip, restoreSql } from "../src/server/backup"
import type { DatabaseDump } from "../src/server/backup"

const file = process.argv[2]
if (!file) {
  console.error("Usage: vpx scripts/restore.ts <backup.json.gz | backup.json>")
  process.exit(1)
}
const bytes = readFileSync(file)
const text = file.endsWith(".gz") ? await gunzip(bytes) : bytes.toString("utf8")
process.stdout.write(restoreSql(JSON.parse(text) as DatabaseDump))
