import { describe, expect, it } from "vite-plus/test"
import { BACKUP_PREFIX, backupDatabase, dumpDatabase, gunzip, restoreSql } from "@/server/backup"
import type { DatabaseDump } from "@/server/backup"
import { createBusiness } from "@/server/business"
import { createCustomer, listCustomers } from "@/server/customers"
import { setupBindings } from "../helpers/bindings"

const bindings = setupBindings()
const BY = "owner@example.com"

describe("database backups", () => {
  it("writes the whole database to R2 and prunes old copies", async () => {
    const bid = await createBusiness(
      bindings.db,
      { name: "Palm", slug: "palm", ownerEmail: BY },
      BY
    )
    await createCustomer(
      { db: bindings.db, bid },
      {
        name: "O'Brien's Resort",
        tin: "",
        address: "",
        phone: "",
        email: "",
        notes: "",
        currency: "MVR",
        paymentTermsDays: null,
        contacts: [],
      },
      BY
    )
    await bindings.bucket.put(`${BACKUP_PREFIX}2026-01-01.json.gz`, "old")
    const result = await backupDatabase(
      bindings.db,
      bindings.bucket,
      new Date("2026-12-09T01:07:00Z")
    )
    expect(result.key).toBe(`${BACKUP_PREFIX}2026-12-09.json.gz`)
    expect(result.deleted).toBe(1)
    expect(await bindings.bucket.head(`${BACKUP_PREFIX}2026-01-01.json.gz`)).toBeNull()

    const object = await bindings.bucket.get(result.key)
    const dump = JSON.parse(await gunzip(await object!.arrayBuffer())) as DatabaseDump
    expect(dump.format).toBe("invoiceflare-d1-dump")
    expect(Object.keys(dump.tables)).toEqual(
      expect.arrayContaining(["businesses", "customers", "documents", "memberships"])
    )
    expect(dump.tables.customers!.rows).toHaveLength(1)
  })

  it("restores into an empty database with the schema", async () => {
    const bid = await createBusiness(
      bindings.db,
      { name: "Palm", slug: "palm", ownerEmail: BY },
      BY
    )
    const s = { db: bindings.db, bid }
    await createCustomer(
      s,
      {
        name: "O'Brien's Resort",
        tin: "",
        address: "",
        phone: "",
        email: "",
        notes: "",
        currency: "MVR",
        paymentTermsDays: null,
        contacts: [],
      },
      BY
    )
    const sql = restoreSql(await dumpDatabase(bindings.db))
    expect(sql).toContain("'O''Brien''s Resort'")
    // Wipe the data, then replay the backup.
    await bindings.db.batch(
      ["customer_contacts", "customers", "memberships", "audit_log", "businesses", "users"].map(
        (t) => bindings.db.prepare(`DELETE FROM ${t}`)
      )
    )
    expect((await listCustomers(s, { page: 1 })).total).toBe(0)
    const statements = sql
      .split("\n")
      .filter((l) => l.trim())
      .map((l) => bindings.db.prepare(l))
    await bindings.db.batch(statements)
    expect((await listCustomers(s, { page: 1 })).rows.map((c) => c.name)).toEqual([
      "O'Brien's Resort",
    ])
  })
})
