/**
 * Who may do what, and where:
 *
 *   - the permission matrix per role;
 *   - every server function goes through `secure` (with a permission and the
 *     business from the URL) or `secureInstall`;
 *   - who gets in: the first admin, memberships per business;
 *   - business scoping: one business's data can't be read or changed through
 *     another's scope, and a business hostname reaches its business only.
 */
import { beforeEach, describe, expect, it } from "vite-plus/test"
import { PERMISSIONS, can } from "@/lib/roles"
import type { Permission } from "@/lib/roles"
import { createBusiness } from "@/server/business"
import { createCustomer, getCustomer, listCustomers } from "@/server/customers"
import type { Scope } from "@/server/db"
import { createDocument, documentByToken, getDocument, issueDocument } from "@/server/documents"
import { createExpense, getExpense } from "@/server/expenses"
import { assertHostBusiness, businessOrigin, resolveHost, saveDomain } from "@/server/hosts"
import { gstReturn } from "@/server/reports"
import { authorize, removeMember, resolveActor, resolvePerson, saveMember } from "@/server/users"
import { setupBindings } from "../helpers/bindings"

const functionSources = import.meta.glob<string>("../../src/functions/index.ts", {
  query: "?raw",
  import: "default",
  eager: true,
})

const invoiceInput = (customerId: string) => ({
  customerId,
  issueDate: "2026-12-01",
  dueDate: null,
  validUntil: null,
  reference: "",
  currency: "MVR" as const,
  exchangeRate: 10_000,
  taxMode: "document" as const,
  lines: [
    {
      description: "x",
      unit: "",
      quantity: 1000,
      rate: 100,
      taxCategory: "standard" as const,
      taxRate: 800,
    },
  ],
  notes: "",
  terms: "",
  creditedInvoiceId: null,
})

const actor = (role: "owner" | "accountant" | "staff") => ({
  email: `${role}@x.mv`,
  role,
  level: role,
  isAdmin: false,
  bid: "b1",
})

describe("permission matrix", () => {
  it("gives owners everything", () => {
    for (const p of Object.keys(PERMISSIONS) as Array<Permission>)
      expect(can("owner", p)).toBe(true)
  })

  it("gives accountants everything except settings and members", () => {
    for (const p of Object.keys(PERMISSIONS) as Array<Permission>) {
      expect(can("accountant", p)).toBe(p !== "settings.write" && p !== "users.manage")
    }
  })

  it("lets staff write quotes, invoices, expenses and customers, but not report or delete", () => {
    for (const p of [
      "app.read",
      "records.read",
      "quotes.read",
      "quotes.write",
      "customers.create",
      "documents.write",
      "expenses.write",
      "customers.write",
      "recurring.write",
      "attachments.write",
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
    expect(() => authorize(actor("staff"), "delete")).toThrow(/role does not allow/)
    expect(() => authorize(actor("accountant"), "delete")).not.toThrow()
  })
})

describe("server functions", () => {
  const source = Object.values(functionSources)[0]!
  // Each `export const xFn = createServerFn(...)...handler(...)` declaration, up to the next one.
  const declarations = source
    .split(/\nexport const /)
    .slice(1)
    .filter((d) => d.includes("createServerFn("))
  const nameOf = (d: string) => d.slice(0, d.indexOf(" "))

  it("all go through secure() with the URL's business and a known permission, or secureInstall()", () => {
    expect(declarations.length).toBeGreaterThan(45)
    for (const d of declarations) {
      const name = nameOf(d)
      const business = [
        ...d.matchAll(
          /secure\(\s*context,\s*(?:data\.business|business),\s*(?:"([^"]+)"|[^,]*\?\s*"([^"]+)"\s*:\s*"([^"]+)")/g
        ),
      ]
      const install = /secureInstall\(\s*context,\s*\{ admin: (true|false) \}/.exec(d)
      expect(
        business.length + (install ? 1 : 0),
        `${name} must call secure() or secureInstall()`
      ).toBeGreaterThan(0)
      for (const u of business) {
        for (const p of u.slice(1).filter(Boolean)) {
          expect(Object.keys(PERMISSIONS), `${name}: unknown permission ${p}`).toContain(p)
        }
      }
      if (business.length) {
        // The business comes from validated input, never from a default.
        expect(d, `${name} must validate its business`).toMatch(/validator\(/)
      }
    }
  })

  it("guard the sensitive ones with the right permission", () => {
    const permissionOf = (name: string) => {
      const d = declarations.find((x) => nameOf(x) === name)
      expect(d, name).toBeDefined()
      return /secure\(\s*context,\s*(?:data\.business|business),\s*"([^"]+)"/.exec(d!)?.[1]
    }
    expect(permissionOf("deleteDocumentFn")).toBe("delete")
    expect(permissionOf("deleteExpenseFn")).toBe("delete")
    expect(permissionOf("deleteCustomerFn")).toBe("delete")
    expect(permissionOf("deleteRecurringFn")).toBe("delete")
    expect(permissionOf("deleteAttachmentFn")).toBe("delete")
    expect(permissionOf("updateAttachmentFn")).toBe("attachments.write")
    expect(permissionOf("listAttachmentsFn")).toBe("quotes.read")
    expect(permissionOf("voidDocumentFn")).toBe("finance.write")
    expect(permissionOf("recordPaymentFn")).toBe("finance.write")
    expect(permissionOf("dashboardFn")).toBe("reports.read")
    expect(permissionOf("reportFn")).toBe("reports.read")
    expect(permissionOf("gstReturnFn")).toBe("reports.read")
    expect(permissionOf("customerStatementFn")).toBe("reports.read")
    expect(permissionOf("saveBusinessFn")).toBe("settings.write")
    expect(permissionOf("listMembersFn")).toBe("users.manage")
    expect(permissionOf("saveMemberFn")).toBe("users.manage")
    expect(permissionOf("runImportFn")).toBe("import.run")
    expect(permissionOf("auditFn")).toBe("audit.read")
    expect(permissionOf("deleteProductFn")).toBe("delete")
    expect(permissionOf("deleteProjectFn")).toBe("delete")
    expect(permissionOf("backfillProductsFn")).toBe("import.run")
    expect(permissionOf("createProductFn")).toBe("products.write")
    expect(permissionOf("assignProjectFn")).toBe("projects.write")
  })

  it("show project money only to those who may read reports", () => {
    for (const name of ["listProjectsFn", "getProjectFn"]) {
      const d = declarations.find((x) => nameOf(x) === name)
      expect(d, name).toMatch(/can\(call\.actor\.level, "reports\.read"\)/)
    }
  })

  it("keep business management for admins", () => {
    for (const name of [
      "listBusinessesFn",
      "createBusinessFn",
      "archiveBusinessFn",
      "setAdminFn",
      "listDomainsFn",
      "saveDomainFn",
      "removeDomainFn",
      "runDailyFn",
    ]) {
      const d = declarations.find((x) => nameOf(x) === name)
      expect(d, name).toMatch(/secureInstall\(\s*context,\s*\{ admin: true \}/)
    }
  })
})

describe("who gets in", () => {
  const bindings = setupBindings()

  it("makes the first person an admin, and refuses everyone else until added", async () => {
    await expect(resolvePerson(bindings.db, "First@Example.com")).resolves.toEqual({
      email: "first@example.com",
      isAdmin: true,
    })
    await expect(resolvePerson(bindings.db, "second@example.com")).rejects.toThrow(
      /has not been added/
    )
    const bid = await createBusiness(
      bindings.db,
      { name: "A", slug: "a", ownerEmail: "first@example.com" },
      "first@example.com"
    )
    await saveMember(
      { db: bindings.db, bid },
      { email: "second@example.com", name: "", role: "staff" },
      "first@example.com"
    )
    const second = await resolvePerson(bindings.db, "second@example.com")
    expect(second).toEqual({ email: "second@example.com", isAdmin: false })
    await expect(resolveActor(bindings.db, second, bid)).resolves.toMatchObject({
      role: "staff",
      bid,
    })
  })

  it("with OWNER_EMAIL, only that person becomes an admin", async () => {
    await expect(
      resolvePerson(bindings.db, "intruder@example.com", "boss@example.com")
    ).rejects.toThrow()
    await expect(
      resolvePerson(bindings.db, "boss@example.com", "Boss@Example.com")
    ).resolves.toEqual({
      email: "boss@example.com",
      isAdmin: true,
    })
  })

  it("never leaves a business without an owner", async () => {
    const s = {
      db: bindings.db,
      bid: await createBusiness(
        bindings.db,
        { name: "A", slug: "a", ownerEmail: "o@x.mv" },
        "admin@x.mv"
      ),
    }
    await expect(
      saveMember(s, { email: "o@x.mv", name: "", role: "staff" }, "o@x.mv")
    ).rejects.toThrow(/always have an owner/)
    await saveMember(s, { email: "two@x.mv", name: "", role: "owner" }, "o@x.mv")
    await expect(removeMember(s, "o@x.mv", "two@x.mv")).resolves.toBeUndefined()
    await expect(removeMember(s, "two@x.mv", "two@x.mv")).rejects.toThrow(/yourself/)
  })
})

describe("business scoping", () => {
  const bindings = setupBindings()
  let a: Scope
  let b: Scope
  const OWNER = "owner@example.com"

  beforeEach(async () => {
    const db = bindings.db
    a = {
      db,
      bid: await createBusiness(db, { name: "Alpha", slug: "alpha", ownerEmail: OWNER }, OWNER),
    }
    b = {
      db,
      bid: await createBusiness(
        db,
        { name: "Beta", slug: "beta", ownerEmail: "beta@example.com" },
        OWNER
      ),
    }
  })

  const customer = (s: Scope, name: string) =>
    createCustomer(
      s,
      {
        name,
        tin: "",
        address: "",
        phone: "",
        email: "",
        notes: "",
        currency: "MVR",
        paymentTermsDays: null,
        contacts: [],
      },
      OWNER
    )

  it("refuses a business the person is not a member of", async () => {
    const person = { email: OWNER, isAdmin: true }
    await expect(resolveActor(bindings.db, person, a.bid)).resolves.toMatchObject({ role: "owner" })
    // Even an admin reaches a business's data only through a membership.
    await expect(resolveActor(bindings.db, person, b.bid)).rejects.toThrow(/not a member/)
  })

  it("never shows or changes one business's records through another's scope", async () => {
    const ca = await customer(a, "Alpha's customer")
    await customer(b, "Beta's customer")
    expect((await listCustomers(a, { page: 1 })).rows.map((c) => c.name)).toEqual([
      "Alpha's customer",
    ])
    await expect(getCustomer(b, ca.id)).rejects.toThrow(/does not exist/)

    const inv = await createDocument(
      a,
      "invoice",
      {
        customerId: ca.id,
        issueDate: "2026-12-01",
        dueDate: "2026-12-31",
        validUntil: null,
        reference: "",
        currency: "MVR",
        exchangeRate: 10_000,
        taxMode: "document",
        lines: [
          {
            description: "Panels",
            unit: "",
            quantity: 1000,
            rate: 10_000,
            taxCategory: "standard",
            taxRate: 800,
          },
        ],
        notes: "",
        terms: "",
        creditedInvoiceId: null,
      },
      OWNER
    )
    await expect(getDocument(b, inv)).rejects.toThrow(/does not exist/)
    await expect(issueDocument(b, inv, OWNER, "2026-12-09")).rejects.toThrow(/does not exist/)
    // B can't bill A's customer either.
    await expect(createDocument(b, "invoice", invoiceInput(ca.id), OWNER)).rejects.toThrow(
      /Pick a customer/
    )

    const ex = await createExpense(
      a,
      {
        date: "2026-12-02",
        vendor: "V",
        vendorTin: "",
        billNumber: "",
        category: "Other",
        description: "",
        currency: "MVR",
        exchangeRate: 10_000,
        amount: 10_800,
        gst: 800,
        gstClaimable: true,
        paymentMethod: "cash",
      },
      OWNER
    )
    await expect(getExpense(b, ex)).rejects.toThrow(/does not exist/)

    await issueDocument(a, inv, OWNER, "2026-12-09")
    expect((await gstReturn(a, "2026-Q4")).figures.outputTax).toBe(800)
    expect((await gstReturn(b, "2026-Q4")).figures).toMatchObject({
      outputTax: 0,
      inputTaxClaimable: 0,
    })
  })

  it("numbers each business's documents on its own", async () => {
    const make = async (s: Scope) => {
      const c = await customer(s, "C")
      const id = await createDocument(
        s,
        "invoice",
        {
          customerId: c.id,
          issueDate: "2026-12-01",
          dueDate: null,
          validUntil: null,
          reference: "",
          currency: "MVR",
          exchangeRate: 10_000,
          taxMode: "document",
          lines: [
            {
              description: "x",
              unit: "",
              quantity: 1000,
              rate: 100,
              taxCategory: "standard",
              taxRate: 800,
            },
          ],
          notes: "",
          terms: "",
          creditedInvoiceId: null,
        },
        OWNER
      )
      await issueDocument(s, id, OWNER, "2026-12-09")
      return (await getDocument(s, id)).number
    }
    expect(await make(a)).toBe("INV-2026-0001")
    expect(await make(b)).toBe("INV-2026-0001")
  })

  it("resolves hostnames to their business, and nothing else", async () => {
    const env = {
      CONSOLE_HOST: "app.example.com",
      PUBLIC_HOST: "links.example.com",
      BASE_DOMAIN: "bills.example.com",
    }
    const db = bindings.db
    expect(await resolveHost(db, env, "app.example.com")).toEqual({ kind: "console" })
    expect(await resolveHost(db, env, "links.example.com")).toEqual({ kind: "public" })
    expect(await resolveHost(db, env, "alpha.bills.example.com")).toMatchObject({
      kind: "business",
      bid: a.bid,
      slug: "alpha",
    })
    expect(await resolveHost(db, env, "nobody.bills.example.com")).toBeNull()
    expect(await resolveHost(db, env, "invoiceflare.someone.workers.dev")).toBeNull()

    await saveDomain(
      db,
      env,
      b.bid,
      {
        hostname: "billing.beta.mv",
        verified: false,
        primary: true,
        accessTeam: "",
        accessAud: "",
      },
      OWNER
    )
    // Unverified: not served yet.
    expect(await resolveHost(db, env, "billing.beta.mv")).toBeNull()
    await saveDomain(
      db,
      env,
      b.bid,
      {
        hostname: "billing.beta.mv",
        verified: true,
        primary: true,
        accessTeam: "betateam",
        accessAud: "beta-aud",
      },
      OWNER
    )
    expect(await resolveHost(db, env, "Billing.Beta.mv")).toMatchObject({
      kind: "business",
      bid: b.bid,
      accessTeam: "betateam",
      accessAud: "beta-aud",
    })
    // One hostname, one business.
    await expect(
      saveDomain(
        db,
        env,
        a.bid,
        {
          hostname: "billing.beta.mv",
          verified: true,
          primary: false,
          accessTeam: "",
          accessAud: "",
        },
        OWNER
      )
    ).rejects.toThrow(/another business/)
    await expect(
      saveDomain(
        db,
        env,
        a.bid,
        {
          hostname: "x.bills.example.com",
          verified: true,
          primary: false,
          accessTeam: "",
          accessAud: "",
        },
        OWNER
      )
    ).rejects.toThrow(/app's own/)

    // Links point at the business's own hostname.
    expect(await businessOrigin(db, env, b.bid)).toBe("https://billing.beta.mv")
    expect(await businessOrigin(db, env, a.bid)).toBe("https://alpha.bills.example.com")
    expect(await businessOrigin(db, { CONSOLE_HOST: "app.example.com" }, a.bid)).toBe(
      "https://app.example.com"
    )
  })

  it("lets a business hostname reach its own business only", () => {
    expect(() => assertHostBusiness(a.bid, a.bid)).not.toThrow()
    expect(() => assertHostBusiness(null, b.bid)).not.toThrow()
    expect(() => assertHostBusiness(a.bid, b.bid)).toThrow(/another business/)
  })

  it("finds shared documents by token across businesses, for the public page to scope", async () => {
    const c = await customer(a, "C")
    const id = await createDocument(
      a,
      "invoice",
      {
        customerId: c.id,
        issueDate: "2026-12-01",
        dueDate: null,
        validUntil: null,
        reference: "",
        currency: "MVR",
        exchangeRate: 10_000,
        taxMode: "document",
        lines: [
          {
            description: "x",
            unit: "",
            quantity: 1000,
            rate: 100,
            taxCategory: "standard",
            taxRate: 800,
          },
        ],
        notes: "",
        terms: "",
        creditedInvoiceId: null,
      },
      OWNER
    )
    await issueDocument(a, id, OWNER, "2026-12-09")
    await bindings.db
      .prepare(
        "UPDATE documents SET share_token = 'T' || substr(id, 1, 16) || 'abcdefghijklmnop' WHERE id = ?"
      )
      .bind(id)
      .run()
    const row = await bindings.db
      .prepare("SELECT share_token FROM documents WHERE id = ?")
      .bind(id)
      .first<{ share_token: string }>()
    expect((await documentByToken(bindings.db, row!.share_token))?.business_id).toBe(a.bid)
  })
})
