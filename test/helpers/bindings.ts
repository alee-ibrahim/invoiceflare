/**
 * A real local D1 and R2 (in workerd) from Miniflare. Each test gets a
 * brand-new database, with every migration applied, and a brand-new bucket.
 */
import { Miniflare, convertV4MiniflareOptions } from "miniflare"
import { afterAll, beforeAll, beforeEach } from "vite-plus/test"

const migrationFiles = import.meta.glob<string>("../../migrations/*.sql", {
  query: "?raw",
  import: "default",
  eager: true,
})

/** Every migration's statements, in file order. */
export const MIGRATION_STATEMENTS: Array<string> = Object.entries(migrationFiles)
  .sort(([a], [b]) => a.localeCompare(b))
  .flatMap(([, sql]) =>
    sql
      .split("\n")
      .map((line) => line.replace(/--.*$/, ""))
      .join("\n")
      .split(";")
      .map((statement) => statement.trim())
      .filter((statement) => statement !== "")
  )

/** New ids mean a new, empty, in-memory database and bucket. */
function options() {
  const run = crypto.randomUUID()
  return convertV4MiniflareOptions({
    modules: true,
    script: "export default { fetch() { return new Response(null, { status: 404 }) } }",
    d1Databases: { DB: `test-${run}` },
    r2Buckets: { FILES: `test-${run}` },
  })
}

export interface Bindings {
  readonly db: D1Database
  readonly bucket: R2Bucket
}

/** One Miniflare per test file; fresh bindings per test. Read them inside a test or hook. */
export function setupBindings(): Bindings {
  let mf: Miniflare | undefined
  let db: D1Database | undefined
  let bucket: R2Bucket | undefined
  let unused = false

  beforeAll(() => {
    mf = new Miniflare(options())
    unused = true
  })

  beforeEach(async () => {
    if (!mf) throw new Error("setupBindings: Miniflare did not start")
    // The constructor's bindings are still empty for the first test.
    if (!unused) await mf.setOptions(options())
    unused = false
    db = (await mf.getD1Database("DB")) as unknown as D1Database
    bucket = (await mf.getR2Bucket("FILES")) as unknown as R2Bucket
    await db.batch(MIGRATION_STATEMENTS.map((sql) => db!.prepare(sql)))
  })

  afterAll(async () => {
    await mf?.dispose()
  })

  return {
    get db() {
      if (!db) throw new Error("setupBindings: there is no database outside a test")
      return db
    },
    get bucket() {
      if (!bucket) throw new Error("setupBindings: there is no bucket outside a test")
      return bucket
    },
  }
}

export const PUBLIC_HOST = "i.example.com"

export function publicEnv(bindings: Bindings, overrides: Partial<Record<string, string>> = {}) {
  return {
    DB: bindings.db,
    FILES: bindings.bucket,
    PUBLIC_HOST,
    MAX_UPLOAD_MB: "1",
    TRASH_DAYS: "30",
    ...overrides,
  }
}
