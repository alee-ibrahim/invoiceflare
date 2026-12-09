/**
 * Role enforcement: the permission matrix, who gets in (owner bootstrap), and
 * that every server function the UI can call goes through `secure` with a
 * permission, which is where the server refuses what a role may not do.
 */
import { describe, expect, it } from "vite-plus/test"
import { PERMISSIONS, can } from "@/lib/roles"
import type { Permission } from "@/lib/roles"
import { authorize, removeUser, resolveActor, saveUser } from "@/server/users"
import { setupBindings } from "../helpers/bindings"

const functionSources = import.meta.glob<string>("../../src/functions/index.ts", {
  query: "?raw",
  import: "default",
  eager: true,
})

describe("permission matrix", () => {
  it("gives owners everything", () => {
    for (const p of Object.keys(PERMISSIONS) as Array<Permission>)
      expect(can("owner", p)).toBe(true)
  })

  it("gives accountants everything except settings and users", () => {
    for (const p of Object.keys(PERMISSIONS) as Array<Permission>) {
      expect(can("accountant", p)).toBe(p !== "settings.write" && p !== "users.manage")
    }
  })

  it("lets staff write quotes, invoices, expenses and customers, but not report or delete", () => {
    for (const p of [
      "app.read",
      "documents.write",
      "expenses.write",
      "customers.write",
      "recurring.write",
    ] as const) {
      expect(can("staff", p)).toBe(true)
    }
    for (const p of [
      "reports.read",
      "delete",
      "finance.write",
      "settings.write",
      "users.manage",
      "import.run",
      "audit.read",
    ] as const) {
      expect(can("staff", p)).toBe(false)
    }
    expect(can(null, "app.read")).toBe(false)
  })

  it("throws for a refused permission", () => {
    expect(() => authorize({ email: "s@x.mv", role: "staff" }, "delete")).toThrow(
      /role does not allow/
    )
    expect(() => authorize({ email: "a@x.mv", role: "accountant" }, "delete")).not.toThrow()
  })
})

describe("server functions", () => {
  const source = Object.values(functionSources)[0]!
  // Each `export const xFn = createServerFn(...)...handler(...)` declaration, up to the next one.
  const declarations = source
    .split(/\nexport const /)
    .slice(1)
    .filter((d) => d.includes("createServerFn("))

  it("all go through secure() with a known permission", () => {
    expect(declarations.length).toBeGreaterThan(40)
    for (const d of declarations) {
      const name = d.slice(0, d.indexOf(" "))
      const uses = [
        ...d.matchAll(/secure\(\s*context,\s*(?:"([^"]+)"|[^,]*\?\s*"([^"]+)"\s*:\s*"([^"]+)")/g),
      ]
      expect(uses.length, `${name} must call secure(context, permission, ...)`).toBeGreaterThan(0)
      for (const u of uses) {
        for (const p of u.slice(1).filter(Boolean)) {
          expect(Object.keys(PERMISSIONS), `${name}: unknown permission ${p}`).toContain(p)
        }
      }
    }
  })

  it("guard the sensitive ones with the right permission", () => {
    const permissionOf = (name: string) => {
      const d = declarations.find((x) => x.startsWith(`${name} `))
      expect(d, name).toBeDefined()
      return /secure\(\s*context,\s*"([^"]+)"/.exec(d!)?.[1]
    }
    expect(permissionOf("deleteDocumentFn")).toBe("delete")
    expect(permissionOf("deleteExpenseFn")).toBe("delete")
    expect(permissionOf("deleteCustomerFn")).toBe("delete")
    expect(permissionOf("deleteRecurringFn")).toBe("delete")
    expect(permissionOf("voidDocumentFn")).toBe("finance.write")
    expect(permissionOf("recordPaymentFn")).toBe("finance.write")
    expect(permissionOf("dashboardFn")).toBe("reports.read")
    expect(permissionOf("reportFn")).toBe("reports.read")
    expect(permissionOf("gstReturnFn")).toBe("reports.read")
    expect(permissionOf("customerStatementFn")).toBe("reports.read")
    expect(permissionOf("saveBusinessFn")).toBe("settings.write")
    expect(permissionOf("runDailyFn")).toBe("settings.write")
    expect(permissionOf("listUsersFn")).toBe("users.manage")
    expect(permissionOf("saveUserFn")).toBe("users.manage")
    expect(permissionOf("runImportFn")).toBe("import.run")
    expect(permissionOf("auditFn")).toBe("audit.read")
  })
})

describe("who gets in", () => {
  const bindings = setupBindings()

  it("makes the first person the owner, and refuses everyone else until added", async () => {
    await expect(resolveActor(bindings.db, "First@Example.com")).resolves.toEqual({
      email: "first@example.com",
      role: "owner",
    })
    await expect(resolveActor(bindings.db, "second@example.com")).rejects.toThrow(
      /has not been added/
    )
    await saveUser(
      bindings.db,
      { email: "second@example.com", name: "", role: "staff", active: true },
      "first@example.com"
    )
    await expect(resolveActor(bindings.db, "second@example.com")).resolves.toEqual({
      email: "second@example.com",
      role: "staff",
    })
  })

  it("with OWNER_EMAIL, only that person can become the owner", async () => {
    await expect(
      resolveActor(bindings.db, "intruder@example.com", "boss@example.com")
    ).rejects.toThrow()
    await expect(
      resolveActor(bindings.db, "boss@example.com", "Boss@Example.com")
    ).resolves.toMatchObject({
      role: "owner",
    })
  })

  it("refuses people who were turned off", async () => {
    await resolveActor(bindings.db, "owner@example.com")
    await saveUser(
      bindings.db,
      { email: "gone@example.com", name: "", role: "accountant", active: false },
      "owner@example.com"
    )
    await expect(resolveActor(bindings.db, "gone@example.com")).rejects.toThrow(/turned off/)
  })

  it("never leaves the business without an active owner", async () => {
    await resolveActor(bindings.db, "owner@example.com")
    await expect(
      saveUser(
        bindings.db,
        { email: "owner@example.com", name: "", role: "staff", active: true },
        "owner@example.com"
      )
    ).rejects.toThrow(/active owner/)
    await saveUser(
      bindings.db,
      { email: "two@example.com", name: "", role: "owner", active: true },
      "owner@example.com"
    )
    await expect(
      removeUser(bindings.db, "owner@example.com", "two@example.com")
    ).resolves.toBeUndefined()
    await expect(removeUser(bindings.db, "two@example.com", "two@example.com")).rejects.toThrow(
      /yourself/
    )
  })
})
