/**
 * The page behind a public link: it says what the PDF says, no more and no
 * less, on a page with no scripts that shows nothing of the business beyond
 * the document.
 */
import { beforeEach, describe, expect, it } from "vite-plus/test"
import type { DocumentInput } from "@/lib/schemas"
import type { DocumentKind } from "@/lib/status"
import { createBusiness, getBusiness } from "@/server/business"
import { createCustomer } from "@/server/customers"
import type { Scope } from "@/server/db"
import {
  createDocument,
  ensureShareToken,
  getDocument,
  issueDocument,
  refreshInvoice,
  revokeShareToken,
  voidDocument,
} from "@/server/documents"
import { recordPayment } from "@/server/payments"
import { documentPdf } from "@/server/pdf"
import { createProject } from "@/server/projects"
import { handlePublic } from "@/server/public"
import { publicEnv, setupBindings } from "../helpers/bindings"
import { pdfPages } from "../helpers/pdf"

const bindings = setupBindings()
const BY = "owner@example.com"
const TODAY = "2026-12-09"

let s: Scope
let customerId: string

async function newBusiness(slug: string): Promise<Scope> {
  const db = bindings.db
  const bid = await createBusiness(db, { name: "Cove Craft", slug, ownerEmail: BY }, BY)
  await db
    .prepare(
      `UPDATE businesses SET gst_registered = 1, tin = '1777777GST501', address = ?,
       phone = '3000000', email = 'hello@cove.example', footer_note = 'Thank you for your business',
       bank_accounts = ? WHERE id = ?`
    )
    .bind(
      "Example Magu 1\nMale'",
      JSON.stringify([
        { bank: "BML", accountName: "Cove Craft", accountNumber: "7700000000001", currency: "MVR" },
        { bank: "MIB", accountName: "Cove Craft", accountNumber: "9900000000001", currency: "USD" },
      ]),
      bid
    )
    .run()
  return { db, bid }
}

const customer = async (over: { name?: string; address?: string } = {}) =>
  (
    await createCustomer(
      s,
      {
        name: "Harbour Lights",
        tin: "1000601GST501",
        address: "Beach Road\nK. Example",
        phone: "",
        email: "",
        notes: "",
        currency: "MVR",
        paymentTermsDays: null,
        contacts: [],
        ...over,
      },
      BY
    )
  ).id

beforeEach(async () => {
  s = await newBusiness("cove")
  customerId = await customer()
})

const line = {
  description: "Printed bags\nwith handles",
  unit: "pc",
  quantity: 10_000,
  rate: 10_000,
  taxCategory: "standard" as const,
  taxRate: 800,
}

async function issued(kind: DocumentKind = "invoice", over: Partial<DocumentInput> = {}) {
  const id = await createDocument(
    s,
    kind,
    {
      customerId,
      issueDate: "2026-11-02",
      dueDate: kind === "invoice" ? "2027-01-02" : null,
      validUntil: kind === "quote" ? "2027-01-15" : null,
      reference: "PO-118",
      currency: "MVR",
      exchangeRate: 10_000,
      taxMode: "document",
      lines: [line, { ...line, description: "Tags", taxCategory: "zero", taxRate: 0 }],
      notes: "Delivered to the jetty.",
      terms: "Payment within 30 days.",
      creditedInvoiceId: null,
      ...over,
    },
    BY
  )
  await issueDocument(s, id, BY, TODAY)
  return id
}

const pay = (invoiceId: string, amount: number) =>
  recordPayment(
    s,
    { invoiceId, date: TODAY, amount, method: "cash", bank: "", reference: "", notes: "" },
    BY,
    TODAY
  )

const open = (path: string, hostBid: string | null = null) =>
  handlePublic(new Request(`https://i.example.com${path}`), publicEnv(bindings), hostBid)

async function page(id: string) {
  const token = await ensureShareToken(s, id)
  const response = await open(`/s/${token}`)
  expect(response.status).toBe(200)
  const html = await response.text()
  return { token, response, html, body: html.replace(/<style>.*?<\/style>/s, "") }
}

const ENTITIES: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
}
/** The text of each element, unescaped. */
const texts = (html: string) =>
  html
    .split(/<[^>]*>/)
    .map((t) => t.replace(/&[a-z0-9#]+;/g, (m) => ENTITIES[m] ?? m).trim())
    .filter(Boolean)
const squash = (text: string) => text.replace(/\s+/g, "")

/** Everything on the PDF is on the page's sheet, and the other way round. */
async function expectSameAsPdf(id: string) {
  const { html } = await page(id)
  const sheet = texts(/<main.*<\/main>/s.exec(html)![0])
  const pdf = (
    await pdfPages(
      await documentPdf(await getBusiness(s), await getDocument(s, id), { logo: null })
    )
  )
    .join("\n")
    .split("\n")
  const onSheet = squash(sheet.join(""))
  const onPdf = squash(pdf.join(""))
  expect(pdf.filter((t) => !onSheet.includes(squash(t)))).toEqual([])
  expect(sheet.filter((t) => !onPdf.includes(squash(t)))).toEqual([])
  return sheet
}

describe("the shared page says what the PDF says", () => {
  const setGst = (on: number) =>
    s.db.prepare("UPDATE businesses SET gst_registered = ? WHERE id = ?").bind(on, s.bid).run()

  for (const gst of [1, 0]) {
    for (const money of [
      { currency: "MVR" as const, exchangeRate: 10_000 },
      { currency: "USD" as const, exchangeRate: 154_200 },
    ]) {
      const where = `${money.currency}, GST ${gst ? "on" : "off"}`
      it(`for invoices, quotes and credit notes (${where})`, async () => {
        await setGst(gst)
        const invoice = await issued("invoice", money)
        const sheet = await expectSameAsPdf(invoice)
        expect(sheet).toContain(gst ? "TAX INVOICE" : "INVOICE")
        expect(sheet).toContain("PO-118")
        expect(sheet).toContain("PAYMENT DETAILS")
        expect(sheet).toContain("TIN: 1000601GST501")
        if (!gst) {
          const rest = sheet.filter((t) => t !== "TIN: 1000601GST501")
          expect(rest.join("\n")).not.toMatch(/GST|\bTIN\b|tax/i)
        }

        expect(await expectSameAsPdf(await issued("quote", money))).toContain("TERMS OF QUOTATION")
        const credit = await issued("credit_note", { ...money, creditedInvoiceId: invoice })
        expect(await expectSameAsPdf(credit)).toContain("CREDIT NOTE")
      })
    }
  }

  it("for partly paid and paid invoices", async () => {
    const id = await issued()
    await pay(id, 50_000)
    expect(await expectSameAsPdf(id)).toContain("(500.00)")
    await pay(id, (await getDocument(s, id)).balance)
    const sheet = await expectSameAsPdf(id)
    expect(sheet).toContain("PAID")
    expect(sheet).toContain("Balance due MVR")
  })
})

describe("the bar above it", () => {
  it("says what is owed and the reference to quote until it is paid", async () => {
    const id = await issued()
    const { number, balance } = await getDocument(s, id)
    const bar = async () => texts(/<header.*<\/header>/s.exec((await page(id)).html)![0]).join(" ")
    expect(await bar()).toMatch(/^Sent Balance due 2,080\.00 MVR/)
    expect(await bar()).toContain(`Please quote ${number} as the reference.`)
    await refreshInvoice(s, id, "2027-02-01")
    expect(await bar()).toMatch(/^Overdue Balance due/)
    await pay(id, 8_000)
    expect(await bar()).toMatch(/^Partly paid Balance due 2,000\.00 MVR/)
    await pay(id, balance - 8_000)
    expect(await bar()).toMatch(/^Paid Invoice/)
    expect(await bar()).not.toContain("Balance due")
  })

  it("links the PDF to view and to download", async () => {
    const { token, html } = await page(await issued("quote"))
    expect(html).toContain(`href="/s/${token}.pdf"`)
    expect(html).toContain(`href="/s/${token}.pdf?download"`)
    const pdf = await open(`/s/${token}.pdf?download`)
    expect(pdf.headers.get("Content-Disposition")).toMatch(/^attachment/)
  })
})

describe("what the shared page keeps to itself", () => {
  it("escapes everything it is given", async () => {
    const evil = `"><script>alert('x')</script><img src=x onerror=y>`
    customerId = await customer({ name: evil, address: evil })
    await s.db
      .prepare("UPDATE businesses SET name = ?1, address = ?1, footer_note = ?1 WHERE id = ?2")
      .bind(evil, s.bid)
      .run()
    const { html } = await page(
      await issued("invoice", {
        reference: `"><script>`,
        notes: evil,
        terms: evil,
        lines: [{ ...line, description: evil, unit: "<b>" }],
      })
    )
    expect(html).not.toMatch(/<script|<img|<b><|onerror=y>/)
    expect(html).toContain("&lt;script&gt;alert(&#39;x&#39;)&lt;/script&gt;")
  })

  it("leaves out internal notes, the project, payments' details and who made it", async () => {
    const project = await createProject(
      s,
      { name: "Secret rebrand", customerId, status: "active", budget: null, notes: "" },
      BY
    )
    const id = await issued("invoice", { projectId: project })
    await s.db
      .prepare("UPDATE documents SET internal_notes = 'Charge them double' WHERE id = ?")
      .bind(id)
      .run()
    await recordPayment(
      s,
      {
        invoiceId: id,
        date: TODAY,
        amount: 100,
        method: "cheque",
        bank: "Atoll Bank",
        reference: "CHQ-9",
        notes: "bounced once",
      },
      BY,
      TODAY
    )
    const doc = await getDocument(s, id)
    expect(doc).toMatchObject({ internalNotes: "Charge them double", project: { id: project } })
    const { html } = await page(id)
    for (const secret of [
      "Charge them double",
      "Secret rebrand",
      "Atoll Bank",
      "CHQ-9",
      "bounced",
      BY,
      id,
      s.bid,
      customerId,
    ]) {
      expect(html).not.toContain(secret)
    }
  })

  it("allows no scripts, framing, indexing, caching or outside sources", async () => {
    const { response, html } = await page(await issued())
    const csp = response.headers.get("Content-Security-Policy")!
    expect(csp).toContain("default-src 'none'")
    expect(csp).toContain("img-src 'self'")
    expect(csp).toContain("frame-ancestors 'none'")
    expect(csp).not.toMatch(/script-src|https?:|\*/)
    expect(response.headers.get("X-Frame-Options")).toBe("DENY")
    expect(response.headers.get("Referrer-Policy")).toBe("no-referrer")
    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff")
    expect(response.headers.get("X-Robots-Tag")).toBe("noindex")
    expect(response.headers.get("Cache-Control")).toContain("no-store")
    expect(html).toContain('<meta name="robots" content="noindex">')
    expect(html).not.toMatch(/https?:\/\/|<script/)
  })
})

describe("who can open it", () => {
  it("nobody once the document is void or the link is off, nor on another business's host", async () => {
    const id = await issued()
    const { token } = await page(id)
    const other = await newBusiness("other")
    for (const path of ["", ".pdf", "/logo"]) {
      expect((await open(`/s/${token}${path}`, other.bid)).status).toBe(404)
    }
    expect((await open(`/s/${token}`, s.bid)).status).toBe(200)

    await voidDocument(s, id, BY, TODAY)
    const gone = await open(`/s/${token}`)
    expect(gone.status).toBe(404)
    expect(await gone.text()).toContain("This link is no longer available")

    const second = await issued()
    const { token: revoked } = await page(second)
    await revokeShareToken(s, second, BY)
    expect((await open(`/s/${revoked}`)).status).toBe(404)
  })
})

describe("the logo", () => {
  const setLogo = async (type: string) => {
    await bindings.bucket.put("logo/test", new Uint8Array([1, 2, 3]))
    await s.db
      .prepare(
        "UPDATE businesses SET logo_key = 'logo/test', logo_type = ?, doc_show_name = 0, doc_logo_size = 'l', doc_accent = '#0f766e' WHERE id = ?"
      )
      .bind(type, s.bid)
      .run()
  }

  it("follows the design, and is served only under a working link", async () => {
    const id = await issued()
    const before = await page(id)
    expect(before.html).not.toContain("<img")
    expect((await open(`/s/${before.token}/logo`)).status).toBe(404)

    await setLogo("image/png")
    const { html, token } = await page(id)
    expect(html).toContain(`<img class="logo" src="/s/${token}/logo" alt="Cove Craft">`)
    expect(html).toContain("--head:rgb(15 118 110);--head-ink:#fff")
    expect(html).toContain("--logo-w:170;--logo-h:80")
    const logo = await open(`/s/${token}/logo`)
    expect(logo.status).toBe(200)
    expect(logo.headers.get("Content-Type")).toBe("image/png")
    expect(logo.headers.get("X-Content-Type-Options")).toBe("nosniff")
    expect(new Uint8Array(await logo.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]))

    await voidDocument(s, id, BY, TODAY)
    expect((await open(`/s/${token}/logo`)).status).toBe(404)
  })

  it("is never served as anything but an image", async () => {
    await setLogo("text/html")
    const { html, token } = await page(await issued())
    expect(html).not.toContain("<img")
    expect((await open(`/s/${token}/logo`)).status).toBe(404)
  })
})
