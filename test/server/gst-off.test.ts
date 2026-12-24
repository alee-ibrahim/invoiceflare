/**
 * A business that is not GST-registered (src/lib/gst.ts): nothing it saves
 * carries GST whatever it is sent, nothing it prints or sends mentions it,
 * and turning the setting off and on again changes no stored record.
 */
import { PDFArray, PDFDocument, PDFRawStream, decodePDFRawStream } from "pdf-lib"
import { beforeEach, describe, expect, it } from "vite-plus/test"
import type { DocumentInput, ExpenseInput, ProductInput, RecurringInput } from "@/lib/schemas"
import type { DocumentKind } from "@/lib/status"
import { importColumns } from "@/lib/imports"
import { createBusiness, getBusiness, listBusinesses } from "@/server/business"
import { createCustomer, customerStatement } from "@/server/customers"
import type { Scope } from "@/server/db"
import {
  createDocument,
  ensureShareToken,
  getDocument,
  issueDocument,
  listDocuments,
  updateDocument,
} from "@/server/documents"
import { mailHtml } from "@/server/email"
import { createExpense, getExpense, updateExpense } from "@/server/expenses"
import { runImport } from "@/server/importer"
import { documentPdf, statementPdf } from "@/server/pdf"
import { backfillProducts, createProduct, getProduct, updateProduct } from "@/server/products"
import { projectSheets } from "@/server/project-export"
import { createProject, getProject } from "@/server/projects"
import { handlePublic } from "@/server/public"
import { getRecurring, runSchedule, saveRecurring } from "@/server/recurring"
import { dashboard, profitAndLoss } from "@/server/reports"
import { handleConsoleRoute } from "@/server/routes"
import type { AppEnv } from "@/server/send"
import { defaultMail } from "@/server/send"
import { publicEnv, setupBindings } from "../helpers/bindings"

const bindings = setupBindings()
const BY = "owner@example.com"
const TODAY = "2026-12-09"
/** Anything a customer or the business could read as being about GST. */
const GST_WORDING = /GST|\bTIN\b|tax|out.of.scope|O\/S|zero-rated|exempt/i

let s: Scope
let customerId: string

const setGst = (on: boolean) =>
  s.db
    .prepare("UPDATE businesses SET gst_registered = ? WHERE id = ?")
    .bind(on ? 1 : 0, s.bid)
    .run()

beforeEach(async () => {
  const db = bindings.db
  s = {
    db,
    bid: await createBusiness(db, { name: "Cove Craft", slug: "cove", ownerEmail: BY }, BY),
  }
  await db.prepare("UPDATE businesses SET tin = '1777777GST501' WHERE id = ?").bind(s.bid).run()
  customerId = (
    await createCustomer(
      s,
      {
        name: "Harbour Lights",
        tin: "1000601GST501",
        address: "Example Magu",
        phone: "",
        email: "hello@harbourlights.example",
        notes: "",
        currency: "MVR",
        paymentTermsDays: null,
        contacts: [],
      },
      BY
    )
  ).id
  await setGst(false)
})

/** 10 × 100.00, and 8% GST as a client might still send it. */
const input = (over: Partial<DocumentInput> = {}): DocumentInput => ({
  customerId,
  issueDate: "2026-12-02",
  dueDate: "2027-01-02",
  validUntil: null,
  reference: "",
  currency: "MVR",
  exchangeRate: 10_000,
  taxMode: "document",
  lines: [
    {
      description: "Printed bags",
      unit: "pc",
      quantity: 10_000,
      rate: 10_000,
      taxCategory: "standard",
      taxRate: 800,
    },
  ],
  notes: "",
  terms: "",
  creditedInvoiceId: null,
  ...over,
})

const expense = (over: Partial<ExpenseInput> = {}): ExpenseInput => ({
  date: "2026-12-03",
  vendor: "Paper Traders",
  vendorTin: "1000701GST501",
  billNumber: "B1",
  category: "Cost of goods",
  description: "",
  currency: "MVR",
  exchangeRate: 10_000,
  amount: 10_800,
  gst: 800,
  gstClaimable: true,
  paymentMethod: "cash",
  ...over,
})

const product = (over: Partial<ProductInput> = {}): ProductInput => ({
  name: "Printed bags",
  unit: "pc",
  code: "",
  notes: "",
  rate: 10_000,
  taxCategory: "standard",
  taxRate: 800,
  active: true,
  ...over,
})

async function issued(kind: DocumentKind = "invoice", over: Partial<DocumentInput> = {}) {
  const id = await createDocument(s, kind, input(over), BY)
  await issueDocument(s, id, BY, TODAY)
  return id
}

const row = (id: string) =>
  s.db.prepare("SELECT * FROM documents WHERE id = ?").bind(id).first<Record<string, unknown>>()
const lineRows = async (id: string) =>
  (await s.db.prepare("SELECT * FROM document_lines WHERE document_id = ?").bind(id).all()).results

/** Every string drawn on a PDF's pages (the standard fonts are written as WinAnsi hex). */
async function pdfText(bytes: Uint8Array): Promise<string> {
  const pdf = await PDFDocument.load(bytes)
  const out: Array<string> = [pdf.getTitle() ?? ""]
  for (const page of pdf.getPages()) {
    const contents = page.node.Contents()
    const streams = contents instanceof PDFArray ? contents.asArray() : [contents]
    for (const ref of streams) {
      const stream = ref instanceof PDFRawStream ? ref : pdf.context.lookup(ref)
      if (!(stream instanceof PDFRawStream)) continue
      const code = new TextDecoder("latin1").decode(decodePDFRawStream(stream).decode())
      for (const [, hex] of code.matchAll(/<([0-9A-Fa-f]+)> Tj/g)) {
        out.push(hex!.replace(/../g, (h) => String.fromCharCode(parseInt(h, 16))))
      }
    }
  }
  return out.join("\n")
}

const invoicePdf = async (id: string) =>
  pdfText(await documentPdf(await getBusiness(s), await getDocument(s, id), { logo: null }))

const env = () => publicEnv(bindings) as unknown as AppEnv

describe("what an unregistered business saves", () => {
  it("strips GST from documents, whatever the client sends", async () => {
    for (const kind of ["invoice", "quote"] as const) {
      const id = await createDocument(s, kind, input(), BY)
      expect(await row(id)).toMatchObject({ subtotal: 100_000, tax_total: 0, total: 100_000 })
      await updateDocument(s, id, input({ reference: "PO-1" }), BY)
      expect(await row(id)).toMatchObject({ tax_total: 0, total: 100_000, total_mvr: 100_000 })
      expect(await lineRows(id)).toMatchObject([
        { tax_category: "out_of_scope", tax_rate: 0, tax: 0 },
      ])
    }
  })

  it("records an expense as what was paid, with no GST split", async () => {
    const id = await createExpense(s, expense(), BY)
    expect(await getExpense(s, id)).toMatchObject({ amount: 10_800, gst: 0, gstClaimable: false })
    const pl = await profitAndLoss(s, "2026-12-01", TODAY)
    expect(pl.expenses).toBe(10_800)
  })

  it("strips GST from products, schedules and what they create", async () => {
    const p = await createProduct(s, product(), BY)
    expect(await getProduct(s, p)).toMatchObject({ taxCategory: "out_of_scope", taxRate: 0 })

    const schedule: RecurringInput = {
      kind: "invoice",
      name: "Monthly bags",
      frequency: "monthly",
      every: 1,
      startDate: TODAY,
      endDate: null,
      active: true,
      action: "draft",
      template: {
        customerId,
        currency: "MVR",
        exchangeRate: 10_000,
        taxMode: "document",
        lines: input().lines,
        notes: "",
        terms: "",
        reference: "",
        days: 30,
      },
    }
    const id = await saveRecurring(s, null, schedule, BY, TODAY)
    const saved = await getRecurring(s, id)
    expect(saved.amount).toBe(100_000)
    const [run] = await runSchedule(s, saved, TODAY)
    expect(await row(run!.id)).toMatchObject({ tax_total: 0, total: 100_000 })
  })

  it("imports documents without GST, and offers no GST columns", async () => {
    const done = await runImport(s, {
      type: "invoices",
      rows: [
        ["number", "customer", "issue_date", "description", "quantity", "rate", "gst_rate"],
        ["OLD-1", "Harbour Lights", "2026-11-01", "Bags", "10", "100", "8"],
      ],
      commit: true,
      by: BY,
      today: TODAY,
      defaultTaxRate: 800,
    })
    expect(done).toMatchObject({ created: 1, errors: 0 })
    expect(
      await s.db.prepare("SELECT total, tax_total FROM documents WHERE number = 'OLD-1'").first()
    ).toEqual({ total: 100_000, tax_total: 0 })
    for (const type of ["customers", "invoices", "quotes", "payments"] as const) {
      const { required, optional } = importColumns(type, false)
      expect([...required, ...optional].join(" ")).not.toMatch(/gst|\btin\b|_tin/)
    }
    expect(importColumns("invoices", true).optional).toContain("gst_rate")
  })
})

describe("what an unregistered business shows", () => {
  it("prints invoices, quotes, credit notes and statements with nothing about GST", async () => {
    const invoice = await issued()
    const quote = await issued("quote", { dueDate: null })
    const credit = await issued("credit_note", {
      creditedInvoiceId: invoice,
      lines: [{ ...input().lines[0]!, quantity: 1000 }],
    })
    const usd = await issued("invoice", { currency: "USD", exchangeRate: 154_200 })
    for (const id of [invoice, quote, credit, usd]) {
      expect(await invoicePdf(id)).not.toMatch(GST_WORDING)
    }
    const text = await invoicePdf(invoice)
    expect(text).toContain("INVOICE")
    expect(text).toContain("Total MVR")
    expect(text).not.toMatch(/sub ?total/i)
    expect(await invoicePdf(usd)).toContain("Total in MVR at 15.42 per USD")

    const statement = await customerStatement(s, customerId, "2026-12-01", TODAY)
    const pdf = await statementPdf(await getBusiness(s), statement, { logo: null })
    expect(await pdfText(pdf)).not.toMatch(GST_WORDING)
  })

  it("still prints a plain TIN, which is not a GST number", async () => {
    const id = await issued()
    await s.db.prepare("UPDATE businesses SET tin = '1777777' WHERE id = ?").bind(s.bid).run()
    expect(await invoicePdf(id)).toContain("TIN 1777777")
  })

  it("keeps it off the public page and out of emails", async () => {
    const id = await issued()
    const token = await ensureShareToken(s, id)
    const page = await handlePublic(new Request(`https://i.example.com/s/${token}`), env(), null)
    const html = await page.text()
    expect(page.status).toBe(200)
    expect(html).toContain("<h1>INVOICE ")
    expect(html).not.toMatch(GST_WORDING)

    const business = await getBusiness(s)
    const mail = defaultMail(business, await getDocument(s, id))
    expect(mail.subject + mail.message).not.toMatch(GST_WORDING)
    expect(mailHtml(business, mail.message, null, "")).not.toMatch(GST_WORDING)
  })

  it("has no GST figures on the dashboard, in project exports or in the business list", async () => {
    const p = await createProject(
      s,
      { name: "Rebrand", customerId, status: "active", budget: null, notes: "" },
      BY
    )
    await issued("invoice", { projectId: p })
    await createExpense(s, expense({ projectId: p }), BY)
    expect((await dashboard(s, TODAY, "quarterly")).gst).toBeNull()
    const project = await getProject(s, p, {}, true)
    const sheets = JSON.stringify(projectSheets(project, await getBusiness(s), {}))
    expect(sheets).not.toMatch(GST_WORDING)
    expect(project.figures).toMatchObject({ sales: 100_000, expensesExGst: 10_800 })
    expect((await listBusinesses(s.db))[0]!.tin).toBe("")
  })

  it("has no GST return to download", async () => {
    const path = "/_export/mira/2026-Q4/gst-return.xlsx"
    const get = async () =>
      (await handleConsoleRoute(
        new Request(`https://app.example.com/b/cove${path}`),
        env(),
        { email: BY, isAdmin: false, role: "owner", level: "owner", bid: s.bid },
        path
      ))!.status
    expect(await get()).toBe(404)
    await setGst(true)
    expect(await get()).toBe(200)
  })
})

describe("a registered business", () => {
  it("prints and saves GST as before", async () => {
    await setGst(true)
    const id = await issued()
    expect(await row(id)).toMatchObject({ subtotal: 100_000, tax_total: 8_000, total: 108_000 })
    const text = await invoicePdf(id)
    for (const part of [
      "TAX INVOICE",
      "TIN 1777777GST501",
      "1000601GST501",
      "Sub Total (excl. GST)",
      "GST 8% on 1,000.00",
      "Total (incl. GST) MVR",
    ]) {
      expect(text).toContain(part)
    }
    const e = await createExpense(s, expense(), BY)
    expect(await getExpense(s, e)).toMatchObject({ gst: 800, gstClaimable: true })
    expect((await dashboard(s, TODAY, "quarterly")).gst?.netSoFar).toBe(8_000 - 800)
    expect((await profitAndLoss(s, "2026-12-01", TODAY)).expenses).toBe(10_000)
  })
})

describe("turning GST off and on", () => {
  it("leaves an issued invoice as the tax invoice it was", async () => {
    await setGst(true)
    const id = await issued()
    const before = [await row(id), await lineRows(id)]
    const text = await invoicePdf(id)
    await setGst(false)
    // Its total includes GST, so it goes on saying so.
    expect(await invoicePdf(id)).toBe(text)
    expect(await getDocument(s, id)).toMatchObject({ taxTotal: 8_000, total: 108_000 })
    expect([await row(id), await lineRows(id)]).toEqual(before)
  })

  it("shows a draft without GST, and brings the GST back when it is on again", async () => {
    await setGst(true)
    const id = await createDocument(s, "invoice", input(), BY)
    const before = [await row(id), await lineRows(id)]
    await setGst(false)
    expect(await getDocument(s, id)).toMatchObject({ taxTotal: 0, total: 100_000 })
    const list = await listDocuments(s, "invoice", { page: 1 }, 25)
    expect(list.rows[0]!.total).toBe(100_000)
    expect([await row(id), await lineRows(id)]).toEqual(before)
    await setGst(true)
    expect((await getDocument(s, id)).total).toBe(108_000)
    // Issued while off, it is issued without.
    await setGst(false)
    await issueDocument(s, id, BY, TODAY)
    expect(await row(id)).toMatchObject({ tax_total: 0, total: 100_000, total_mvr: 100_000 })
    await setGst(true)
    expect((await getDocument(s, id)).total).toBe(100_000)
  })

  it("keeps an expense's GST through an edit that does not change what was paid", async () => {
    await setGst(true)
    const id = await createExpense(s, expense(), BY)
    await setGst(false)
    // As the form sends it: no GST, no supplier TIN.
    const sent = expense({ vendorTin: "", gst: 0, gstClaimable: false, category: "Travel" })
    await updateExpense(s, id, sent, BY)
    await setGst(true)
    expect(await getExpense(s, id)).toMatchObject({
      category: "Travel",
      vendorTin: "1000701GST501",
      gst: 800,
      gstClaimable: true,
    })
    await setGst(false)
    await updateExpense(s, id, { ...sent, amount: 500 }, BY)
    expect(await getExpense(s, id)).toMatchObject({ amount: 500, gst: 0, gstClaimable: false })
  })

  it("keeps a product's rate, and builds new ones from old lines without GST", async () => {
    await setGst(true)
    const id = await createProduct(s, product({ name: "Signboard" }), BY)
    await issued()
    await setGst(false)
    await updateProduct(
      s,
      id,
      product({ name: "Signboard", rate: 20_000, taxCategory: "out_of_scope", taxRate: 0 }),
      BY
    )
    expect(await getProduct(s, id)).toMatchObject({
      rate: 20_000,
      taxCategory: "standard",
      taxRate: 800,
    })
    const built = await backfillProducts(s, BY, false)
    expect(built.items).toMatchObject([{ taxCategory: "out_of_scope", taxRate: 0 }])
  })
})
