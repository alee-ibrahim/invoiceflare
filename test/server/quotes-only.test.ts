/**
 * Quotes-only staff (memberships.quotes_only, access level "quotes"): they
 * see and write quotes and nothing else. Checked three ways:
 *
 *   - the permission matrix for the level;
 *   - the membership itself (saved, resolved, audited, ignored for non-staff);
 *   - the server functions and console routes they can reach, against a real D1.
 */
import { beforeEach, describe, expect, it } from "vite-plus/test"
import { PERMISSIONS, can, levelOf } from "@/lib/roles"
import type { Permission } from "@/lib/roles"
import { addAttachment } from "@/server/attachments"
import { createBusiness } from "@/server/business"
import { createCustomer } from "@/server/customers"
import type { Scope } from "@/server/db"
import { createDocument, issueDocument } from "@/server/documents"
import { createExpense } from "@/server/expenses"
import { handleConsoleRoute } from "@/server/routes"
import type { AppEnv } from "@/server/send"
import type { Actor } from "@/server/users"
import {
  authorizeAttachmentsRead,
  authorizeDocumentRead,
  listMembers,
  resolveActor,
  saveMember,
} from "@/server/users"
import { publicEnv, setupBindings } from "../helpers/bindings"

const functionSources = import.meta.glob<string>("../../src/functions/index.ts", {
  query: "?raw",
  import: "default",
  eager: true,
})

/** Everything quotes-only staff may do. */
const QUOTES_PERMISSIONS: ReadonlyArray<Permission> = [
  "app.read",
  "quotes.read",
  "quotes.write",
  "customers.create",
]

describe("the quotes level", () => {
  it("has the quote permissions and nothing else", () => {
    for (const p of Object.keys(PERMISSIONS) as Array<Permission>)
      expect(can("quotes", p), p).toBe(QUOTES_PERMISSIONS.includes(p))
  })

  it("leaves every role with everything quotes-only staff have", () => {
    for (const role of ["owner", "accountant", "staff"] as const)
      for (const p of QUOTES_PERMISSIONS) expect(can(role, p), `${role} ${p}`).toBe(true)
    for (const role of ["owner", "accountant", "staff"] as const)
      expect(can(role, "records.read")).toBe(true)
  })

  it("narrows staff only", () => {
    expect(levelOf("staff", true)).toBe("quotes")
    expect(levelOf("staff", false)).toBe("staff")
    expect(levelOf("owner", true)).toBe("owner")
    expect(levelOf("accountant", true)).toBe("accountant")
  })
})

describe("server functions for quotes-only staff", () => {
  const source = Object.values(functionSources)[0]!
  const declarations = source
    .split(/\nexport const /)
    .slice(1)
    .filter((d) => d.includes("createServerFn("))
  const nameOf = (d: string) => d.slice(0, d.indexOf(" "))
  const permissionsOf = (d: string) =>
    [
      ...d.matchAll(
        /secure\(\s*context,\s*(?:data\.business|business),\s*(?:"([^"]+)"|[^,]*\?\s*"([^"]+)"\s*:\s*"([^"]+)")/g
      ),
    ].flatMap((m) => m.slice(1).filter(Boolean))

  // Every function the quotes level gets past `secure` with, and why that is safe.
  const REACHABLE: Record<string, RegExp | null> = {
    getAppInfo: null,
    customerOptionsFn: null,
    productOptionsFn: null,
    projectOptionsFn: null,
    editorOptionsFn: null,
    createCustomerFn: null,
    // Quotes only, or records.read.
    listDocumentsFn: /kind === "quote" \? "quotes\.read" : "records\.read"/,
    getDocumentFn: /authorizeDocumentRead\(call\.actor, doc\.kind\)/,
    listAttachmentsFn: /authorizeAttachmentsRead\(/,
    // setQuoteStatus refuses anything but a quote.
    setQuoteStatusFn: /setQuoteStatus\(/,
    createDocumentFn: /authorizeWrite\(call, data\.kind\)/,
    updateDocumentFn: /authorizeWrite\(call, /,
    issueDocumentFn: /authorizeWrite\(call, /,
    duplicateDocumentFn: /authorizeWrite\(call, /,
    shareDocumentFn: /authorizeWrite\(call, /,
    unshareDocumentFn: /authorizeWrite\(call, /,
    sendDocumentFn: /authorizeWrite\(call, /,
  }

  it("reach only the quote functions, each with its own kind check", () => {
    const reachable = declarations
      .filter((d) => permissionsOf(d).some((p) => can("quotes", p as Permission)))
      .map(nameOf)
    expect(reachable.sort()).toEqual(Object.keys(REACHABLE).sort())
    for (const d of declarations) {
      const check = REACHABLE[nameOf(d)]
      if (check) expect(d, nameOf(d)).toMatch(check)
    }
  })

  it("keep converting quotes to invoices for those who may write invoices", () => {
    const d = declarations.find((x) => nameOf(x) === "convertQuoteFn")!
    expect(permissionsOf(d)).toEqual(["documents.write"])
  })
})

describe("quotes-only members", () => {
  const bindings = setupBindings()
  const OWNER = "owner@example.com"
  let s: Scope

  beforeEach(async () => {
    s = {
      db: bindings.db,
      bid: await createBusiness(
        bindings.db,
        { name: "Palm", slug: "palm", ownerEmail: OWNER },
        "admin@example.com"
      ),
    }
  })

  const actorOf = (email: string) => resolveActor(bindings.db, { email, isAdmin: false }, s.bid)

  it("are saved, resolved to the quotes level, listed and audited", async () => {
    await saveMember(
      s,
      { email: "q@example.com", name: "Q", role: "staff", quotesOnly: true },
      OWNER
    )
    expect(await actorOf("q@example.com")).toMatchObject({ role: "staff", level: "quotes" })
    expect((await listMembers(s)).find((m) => m.email === "q@example.com")).toMatchObject({
      role: "staff",
      quotesOnly: true,
    })
    const { results } = await bindings.db
      .prepare("SELECT action, summary FROM audit_log WHERE business_id = ? AND entity_id = ?")
      .bind(s.bid, "q@example.com")
      .all<{ action: string; summary: string }>()
    expect(results).toEqual([
      { action: "member.add", summary: "Added q@example.com as staff (quotes only)" },
    ])

    // Widening them back to staff is a change like any other.
    await saveMember(s, { email: "q@example.com", name: "", role: "staff" }, OWNER)
    expect(await actorOf("q@example.com")).toMatchObject({ level: "staff" })
  })

  it("can't be anything but staff", async () => {
    await saveMember(
      s,
      { email: "acc@example.com", name: "", role: "accountant", quotesOnly: true },
      OWNER
    )
    expect(await actorOf("acc@example.com")).toMatchObject({ level: "accountant" })
    const row = await bindings.db
      .prepare("SELECT quotes_only FROM memberships WHERE business_id = ? AND email = ?")
      .bind(s.bid, "acc@example.com")
      .first<{ quotes_only: number }>()
    expect(row?.quotes_only).toBe(0)
  })

  async function records() {
    const customer = await createCustomer(
      s,
      {
        name: "Coral Bay Resort",
        tin: "",
        address: "",
        phone: "",
        email: "",
        notes: "",
        currency: "MVR",
        paymentTermsDays: 30,
        contacts: [],
      },
      OWNER
    )
    const doc = {
      customerId: customer.id,
      issueDate: "2026-12-01",
      dueDate: null,
      validUntil: null,
      reference: "",
      currency: "MVR" as const,
      exchangeRate: 10_000,
      taxMode: "document" as const,
      lines: [
        {
          description: "Thatch",
          unit: "",
          quantity: 1000,
          rate: 100_000,
          taxCategory: "standard" as const,
          taxRate: 800,
        },
      ],
      notes: "",
      terms: "",
      creditedInvoiceId: null,
    }
    const quote = await createDocument(s, "quote", doc, OWNER)
    const invoice = await createDocument(s, "invoice", doc, OWNER)
    await issueDocument(s, quote, OWNER, "2026-12-09")
    await issueDocument(s, invoice, OWNER, "2026-12-09")
    const expense = await createExpense(
      s,
      {
        date: "2026-12-02",
        vendor: "STO",
        vendorTin: "",
        billNumber: "",
        category: "Supplies",
        description: "",
        currency: "MVR",
        exchangeRate: 10_000,
        amount: 10_800,
        gst: 800,
        gstClaimable: true,
        gstRate: 800,
        expenditure: "revenue",
        paymentMethod: "cash",
      },
      OWNER
    )
    const file = (entity: "document" | "expense", id: string) =>
      addAttachment(
        s,
        bindings.bucket,
        entity,
        id,
        {
          bytes: new TextEncoder().encode("%PDF-1.7\n%%EOF\n").slice().buffer,
          filename: "f.pdf",
        },
        OWNER
      )
    return {
      quote,
      invoice,
      expense,
      quoteFile: (await file("document", quote)).id,
      invoiceFile: (await file("document", invoice)).id,
    }
  }

  it("read quotes and their files, never invoices, expenses or their files", async () => {
    await saveMember(
      s,
      { email: "q@example.com", name: "", role: "staff", quotesOnly: true },
      OWNER
    )
    const q = await actorOf("q@example.com")
    const r = await records()
    expect(() => authorizeDocumentRead(q, "quote")).not.toThrow()
    expect(() => authorizeDocumentRead(q, "invoice")).toThrow(/not allow/)
    expect(() => authorizeDocumentRead(q, "credit_note")).toThrow(/not allow/)
    await expect(authorizeAttachmentsRead(s, q, "document", r.quote)).resolves.toBeUndefined()
    await expect(authorizeAttachmentsRead(s, q, "document", r.invoice)).rejects.toThrow(/not allow/)
    await expect(authorizeAttachmentsRead(s, q, "expense", r.expense)).rejects.toThrow(/not allow/)

    const env = publicEnv(bindings) as unknown as AppEnv
    const get = async (actor: Actor, path: string) =>
      (await handleConsoleRoute(
        new Request(`https://app.example.com/b/palm${path}`),
        env,
        actor,
        path
      ))!
    expect((await get(q, `/_attachment/${r.quoteFile}`)).status).toBe(200)
    expect((await get(q, `/_attachment/${r.invoiceFile}`)).status).toBe(403)
    expect((await get(q, `/_pdf/${r.invoice}`)).status).toBe(403)
    expect((await get(q, `/_original/${r.invoice}`)).status).toBe(403)
    expect((await get(q, `/_receipt/${r.expense}`)).status).toBe(403)

    // Plain staff still see it all.
    await saveMember(s, { email: "s@example.com", name: "", role: "staff" }, OWNER)
    const staff = await actorOf("s@example.com")
    expect((await get(staff, `/_attachment/${r.invoiceFile}`)).status).toBe(200)
    expect(() => authorizeDocumentRead(staff, "invoice")).not.toThrow()
  })
})
