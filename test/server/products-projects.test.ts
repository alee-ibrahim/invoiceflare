/**
 * The product list and projects, against a real D1: building products from
 * past lines, sales by item by product, project figures (the balance maths),
 * business scoping, and who may see the money.
 */
import { beforeEach, describe, expect, it } from "vite-plus/test"
import { itemOfLine } from "@/lib/products"
import { can } from "@/lib/roles"
import type { Role } from "@/lib/roles"
import type { DocumentInput } from "@/lib/schemas"
import { createBusiness } from "@/server/business"
import { createCustomer } from "@/server/customers"
import type { Scope } from "@/server/db"
import { createDocument, getDocument, issueDocument, updateDocument } from "@/server/documents"
import { createExpense, getExpense } from "@/server/expenses"
import { recordPayment } from "@/server/payments"
import {
  backfillProducts,
  createProduct,
  deleteProduct,
  getProduct,
  listProducts,
  updateProduct,
} from "@/server/products"
import { projectLedger } from "@/server/project-export"
import { projectFeed } from "@/server/project-feed"
import {
  assignProject,
  createProject,
  deleteProject,
  getProject,
  listProjects,
} from "@/server/projects"
import { salesByItem } from "@/server/reports"
import { handleConsoleRoute } from "@/server/routes"
import type { AppEnv } from "@/server/send"
import { publicEnv, setupBindings } from "../helpers/bindings"

const bindings = setupBindings()
const BY = "owner@example.com"
const TODAY = "2026-12-09"

let a: Scope
let b: Scope
beforeEach(async () => {
  const db = bindings.db
  a = { db, bid: await createBusiness(db, { name: "Alpha", slug: "alpha", ownerEmail: BY }, BY) }
  b = {
    db,
    bid: await createBusiness(db, { name: "Beta", slug: "beta", ownerEmail: "b@example.com" }, BY),
  }
})

async function customer(s: Scope, name = "Coral Bay Resort") {
  return (
    await createCustomer(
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
      BY
    )
  ).id
}

type Line = DocumentInput["lines"][number]
const line = (description: string, rate: number, extra: Partial<Line> = {}): Line => ({
  description,
  unit: "",
  quantity: 1000,
  rate,
  taxCategory: "standard",
  taxRate: 800,
  ...extra,
})

function doc(customerId: string, lines: Array<Line>, extra: Partial<DocumentInput> = {}) {
  return {
    customerId,
    issueDate: "2026-11-01",
    dueDate: null,
    validUntil: null,
    reference: "",
    currency: "MVR" as const,
    exchangeRate: 10_000,
    taxMode: "document" as const,
    lines,
    notes: "",
    terms: "",
    creditedInvoiceId: null,
    ...extra,
  }
}

async function invoice(
  s: Scope,
  c: string,
  lines: Array<Line>,
  extra: Partial<DocumentInput> = {}
) {
  const id = await createDocument(s, "invoice", doc(c, lines, extra), BY)
  await issueDocument(s, id, BY, TODAY)
  return id
}

const pay = (s: Scope, invoiceId: string, amount: number, date: string) =>
  recordPayment(
    s,
    { invoiceId, date, amount, method: "bank_transfer", bank: "", reference: "", notes: "" },
    BY,
    TODAY
  )

const expense = (s: Scope, amount: number, gst: number, date: string, projectId?: string | null) =>
  createExpense(
    s,
    {
      date,
      vendor: "Hardware shop",
      vendorTin: "",
      billNumber: "",
      category: "Cost of goods",
      description: "",
      currency: "MVR",
      exchangeRate: 10_000,
      amount,
      gst,
      gstClaimable: true,
      paymentMethod: "cash",
      projectId,
    },
    BY
  )

const project = (s: Scope, name = "Resort roofing", customerId: string | null = null) =>
  createProject(s, { name, customerId, status: "active", budget: 100_000, notes: "" }, BY)

describe("item names", () => {
  it("takes the first line of the description, and a bracketed unit when the line has none", () => {
    expect(itemOfLine("Cement [Bag]\nDelivered to site", "")).toEqual({
      name: "Cement",
      unit: "Bag",
    })
    expect(itemOfLine("Coir rope", " Roll ")).toEqual({ name: "Coir rope", unit: "Roll" })
    expect(itemOfLine("Cement [Bag]", "Pack")).toEqual({ name: "Cement", unit: "Pack" })
    expect(itemOfLine("  Sand   and  gravel ", "")).toEqual({ name: "Sand and gravel", unit: "" })
  })
})

describe("products", () => {
  it("builds the list from past lines, links them, and groups sales by product", async () => {
    const c = await customer(a)
    await invoice(
      a,
      c,
      [line("Coir rope", 18_000, { unit: "Roll" }), line("Cement [Bag]\nTo site", 10_000)],
      {
        issueDate: "2026-10-01",
      }
    )
    await invoice(a, c, [line("coir  ROPE", 22_000, { unit: "roll" })], { issueDate: "2026-11-01" })

    const preview = await backfillProducts(a, BY, false)
    expect(preview.committed).toBe(false)
    expect(preview.linked).toBe(3)
    expect(preview.items.map((i) => [i.name, i.unit, i.lines, i.rate])).toEqual([
      // The newest line gives the rate.
      ["coir ROPE", "roll", 2, 22_000],
      ["Cement", "Bag", 1, 10_000],
    ])
    expect((await listProducts(a, { page: 1 })).total).toBe(0)

    const done = await backfillProducts(a, BY, true)
    expect(done).toMatchObject({ created: 2, linked: 3, committed: true })
    const products = (await listProducts(a, { page: 1 })).rows
    expect(products.map((p) => [p.name, p.lineCount])).toEqual([
      ["Cement", 1],
      ["coir ROPE", 2],
    ])
    // Again: nothing left to do.
    expect(await backfillProducts(a, BY, true)).toMatchObject({ created: 0, linked: 0 })

    // Renamed, the product still gathers its lines, whatever their text.
    const rope = products.find((p) => p.unit === "roll")!
    await updateProduct(a, rope.id, { ...rope, name: "Coir rope", unit: "Roll" }, BY)
    const sales = await salesByItem(a, "2026-01-01", "2026-12-31")
    expect(sales.map((r) => [r.item, r.unit, r.quantity, r.value])).toEqual([
      ["Coir rope", "Roll", 2000, 40_000],
      ["Cement", "Bag", 1000, 10_000],
    ])

    // In use: made inactive, not deleted.
    await expect(deleteProduct(a, rope.id, BY)).rejects.toThrow(/inactive instead/)
  })

  it("keeps a product to its business", async () => {
    const product = await createProduct(
      a,
      {
        name: "Sand",
        unit: "Bag",
        code: "S1",
        notes: "",
        rate: 7_000,
        taxCategory: "standard",
        taxRate: 800,
        active: true,
      },
      BY
    )
    await expect(getProduct(b, product)).rejects.toThrow(/does not exist/)
    await expect(deleteProduct(b, product, BY)).rejects.toThrow(/does not exist/)
    await expect(
      createProduct(
        a,
        {
          name: "Other sand",
          unit: "",
          code: "s1",
          notes: "",
          rate: 0,
          taxCategory: "zero",
          taxRate: 0,
          active: true,
        },
        BY
      )
    ).rejects.toThrow(/already Sand's/)
    // Beta naming Alpha's product on a line: the line keeps its text, not the link.
    const cb = await customer(b)
    const id = await createDocument(
      b,
      "invoice",
      doc(cb, [line("Sand", 7_000, { productId: product })]),
      BY
    )
    expect((await getDocument(b, id)).lines[0]!.productId).toBeNull()
    const ca = await customer(a)
    const own = await createDocument(
      a,
      "invoice",
      doc(ca, [line("Sand", 7_000, { productId: product })]),
      BY
    )
    expect((await getDocument(a, own)).lines[0]!.productId).toBe(product)
    // A product with no lines can go.
    const spare = await createProduct(
      a,
      {
        name: "Spare",
        unit: "",
        code: "",
        notes: "",
        rate: 0,
        taxCategory: "standard",
        taxRate: 800,
        active: false,
      },
      BY
    )
    await expect(deleteProduct(a, spare, BY)).resolves.toBeUndefined()
  })
})

describe("project figures", () => {
  it("balance is received less expenses; outstanding apart; profit without GST", async () => {
    const c = await customer(a)
    const p = await project(a, "Resort roofing", c)
    // 100.00 + 8% = 108.00, issued 1 Nov; 50.00 paid 10 Nov; 10.80 credited 15 Nov.
    const inv1 = await invoice(a, c, [line("Cadjan", 10_000, { quantity: 10_000 })], {
      projectId: p,
    })
    await pay(a, inv1, 50_000, "2026-11-10")
    const cn = await createDocument(
      a,
      "credit_note",
      doc(c, [line("Return", 10_000)], { issueDate: "2026-11-15", creditedInvoiceId: inv1 }),
      BY
    )
    await issueDocument(a, cn, BY, TODAY)
    // 500.00 + 8% = 540.00, issued 1 Dec and paid in full 5 Dec.
    const inv2 = await invoice(a, c, [line("Rope", 50_000)], {
      issueDate: "2026-12-01",
      projectId: p,
    })
    await pay(a, inv2, 54_000, "2026-12-05")
    // Not counted: a draft in the project, an invoice and an expense outside it.
    await createDocument(a, "invoice", doc(c, [line("Draft", 99_000)], { projectId: p }), BY)
    const other = await invoice(a, c, [line("Other", 77_000)])
    await pay(a, other, 1_000, "2026-11-20")
    await expense(a, 9_999, 0, "2026-11-06", null)
    // 216.00 with 16.00 claimable GST; 50.00 without GST.
    await expense(a, 21_600, 1_600, "2026-11-05", p)
    await expense(a, 5_000, 0, "2026-12-02", p)

    const all = await getProject(a, p, {}, true)
    expect(all.figures).toEqual({
      invoiced: 108_000 + 54_000 - 10_800,
      received: 104_000,
      outstanding: 108_000 - 50_000 - 10_800,
      expenses: 26_600,
      balance: 104_000 - 26_600,
      sales: 100_000 + 50_000 - 10_000,
      expensesExGst: 25_000,
      profit: 140_000 - 25_000,
    })
    expect(all.invoices).toHaveLength(3)
    expect(all.payments!.map((x) => x.amountMvr)).toEqual([54_000, 50_000])
    expect(all.credits!.map((x) => x.totalMvr)).toEqual([10_800])
    expect(all.months).toEqual([
      { month: "2026-11", in: 50_000, out: 21_600, net: 28_400, balance: 28_400 },
      { month: "2026-12", in: 54_000, out: 5_000, net: 49_000, balance: 77_400 },
    ])

    const december = await getProject(a, p, { from: "2026-12-01", to: "2026-12-31" }, true)
    expect(december.figures).toEqual({
      invoiced: 54_000,
      received: 54_000,
      outstanding: 0,
      expenses: 5_000,
      balance: 49_000,
      sales: 50_000,
      expensesExGst: 5_000,
      profit: 45_000,
    })
    expect(december.expenses).toHaveLength(1)

    // The list shows the same figures, and adds them up.
    const list = await listProjects(a, {}, true)
    expect(list.rows[0]!.figures).toEqual(all.figures)
    expect(list.totals!.balance).toBe(77_400)

    // The CSV ledger: every movement, oldest first.
    const ledger = projectLedger(all)
    expect(ledger[0]![0]).toBe("Date")
    expect(ledger.slice(1).map((r) => [r[0], r[1]])).toEqual([
      ["2026-11-01", "Invoice"],
      ["2026-11-05", "Expense"],
      ["2026-11-10", "Payment"],
      ["2026-11-15", "Credit note"],
      ["2026-12-01", "Invoice"],
      ["2026-12-02", "Expense"],
      ["2026-12-05", "Payment"],
    ])
  })

  it("leaves the money out for those who may not read reports", async () => {
    const c = await customer(a)
    const p = await project(a)
    const inv = await invoice(a, c, [line("Cadjan", 10_000)], { projectId: p })
    await pay(a, inv, 10_800, "2026-11-02")
    const detail = await getProject(a, p, {}, false)
    expect(detail.figures).toBeNull()
    expect(detail.payments).toBeNull()
    expect(detail.months).toBeNull()
    expect(detail.invoices).toHaveLength(1)
    const list = await listProjects(a, {}, false)
    expect(list.totals).toBeNull()
    expect(list.rows[0]!.figures).toBeNull()
  })
})

describe("project feed (service binding)", () => {
  it("serves only the projects SHARED_PROJECTS lists, with their figures", async () => {
    const c = await customer(a)
    const p = await project(a)
    const inv = await invoice(a, c, [line("Cadjan", 10_000)], { projectId: p })
    await pay(a, inv, 10_800, "2026-11-02")
    await expense(a, 2_000, 0, "2026-11-03", p)
    const hidden = await project(a, "Not shared")

    const env = { SHARED_PROJECTS: ` x1, ${p} ` }
    const feed = await projectFeed(bindings.db, env, p)
    expect(feed.businessName).toBe("Alpha")
    expect(feed.project.id).toBe(p)
    expect(feed.project.figures!.balance).toBe(10_800 - 2_000)
    expect(feed.project.payments).toHaveLength(1)
    expect(feed.project.months).toHaveLength(1)

    await expect(projectFeed(bindings.db, env, hidden)).rejects.toThrow(/does not exist/)
    await expect(projectFeed(bindings.db, {}, p)).rejects.toThrow(/does not exist/)
    await expect(projectFeed(bindings.db, { SHARED_PROJECTS: "nope" }, "nope")).rejects.toThrow(
      /does not exist/
    )
  })
})

describe("assigning to projects", () => {
  it("puts invoices (issued or not) and expenses in a project, and never another business's", async () => {
    const c = await customer(a)
    const p = await project(a)
    const issued = await invoice(a, c, [line("Cadjan", 10_000)])
    const draft = await createDocument(a, "invoice", doc(c, [line("Rope", 5_000)]), BY)
    const ex = await expense(a, 1_000, 0, "2026-11-03")
    expect(await assignProject(a, "document", [issued, draft], p, BY)).toBe(2)
    expect(await assignProject(a, "expense", [ex], p, BY)).toBe(1)
    expect((await getDocument(a, issued)).project).toEqual({ id: p, name: "Resort roofing" })
    expect((await getExpense(a, ex)).projectName).toBe("Resort roofing")

    // Editing a draft without naming a project leaves it where it is.
    await updateDocument(a, draft, doc(c, [line("Rope", 6_000)]), BY)
    expect((await getDocument(a, draft)).project?.id).toBe(p)

    // Beta can't use Alpha's project, nor move Alpha's records into its own.
    const pb = await project(b, "Beta's")
    await expect(assignProject(b, "document", [issued], p, BY)).rejects.toThrow(/Pick a project/)
    expect(await assignProject(b, "document", [issued], pb, BY)).toBe(0)
    expect(await assignProject(b, "expense", [ex], pb, BY)).toBe(0)
    await expect(expense(b, 1_000, 0, "2026-11-03", p)).rejects.toThrow(/Pick a project/)
    await expect(getProject(b, p, {}, true)).rejects.toThrow(/does not exist/)
    await expect(deleteProject(b, p, BY)).rejects.toThrow(/does not exist/)
    expect((await getDocument(a, issued)).project?.id).toBe(p)

    // Taking them out, then deleting the project, keeps the records.
    expect(await assignProject(a, "document", [issued], null, BY)).toBe(1)
    await deleteProject(a, p, BY)
    expect((await getDocument(a, draft)).project).toBeNull()
    expect((await getExpense(a, ex)).projectId).toBeNull()
  })
})

describe("roles", () => {
  it("lets everyone keep products and projects, but only finance see the figures", () => {
    for (const role of ["owner", "accountant", "staff"] as Array<Role>) {
      expect(can(role, "products.write")).toBe(true)
      expect(can(role, "projects.write")).toBe(true)
    }
    expect(can("staff", "reports.read")).toBe(false)
    expect(can("accountant", "reports.read")).toBe(true)
  })

  it("serves a project's export to finance only", async () => {
    const p = await project(a)
    const env = publicEnv(bindings) as unknown as AppEnv
    const get = async (role: Role, path: string, query = "") =>
      (await handleConsoleRoute(
        new Request(`https://app.example.com/b/alpha${path}${query}`),
        env,
        { email: `${role}@example.com`, isAdmin: false, role, level: role, bid: a.bid },
        path
      ))!
    expect((await get("staff", `/_export/project/${p}.csv`)).status).toBe(403)
    const csv = await get("accountant", `/_export/project/${p}.csv`)
    expect(csv.status).toBe(200)
    expect(csv.headers.get("Content-Type")).toMatch(/text\/csv/)
    const xlsx = await get("owner", `/_export/project/${p}.xlsx`, "?from=2026-01-01&to=2026-12-31")
    expect(xlsx.status).toBe(200)
    expect(new Uint8Array(await xlsx.arrayBuffer()).slice(0, 2)).toEqual(
      new Uint8Array([0x50, 0x4b])
    )
    // Another business's project is not found through this one.
    const pb = await project(b, "Beta's")
    expect((await get("owner", `/_export/project/${pb}.csv`)).status).toBe(404)
  })
})
