/**
 * The PAID stamp (`paidStamp` in src/lib/status.ts) on the PDF and the public
 * page: only on an invoice that payments settled, gone when a payment is
 * removed, and always in the empty space beside the totals.
 */
import { beforeEach, describe, expect, it } from "vite-plus/test"
import type { DocumentInput } from "@/lib/schemas"
import type { DocumentKind } from "@/lib/status"
import { paidStamp } from "@/lib/status"
import { createBusiness, getBusiness } from "@/server/business"
import { createCustomer } from "@/server/customers"
import type { Scope } from "@/server/db"
import { documentTotalsRows } from "@/server/document-content"
import {
  createDocument,
  ensureShareToken,
  getDocument,
  issueDocument,
  setQuoteStatus,
  voidDocument,
} from "@/server/documents"
import { deletePayment, recordPayment } from "@/server/payments"
import {
  documentColumns,
  documentPdf,
  layoutPaidStamp,
  totalsGrid,
  totalsHeight,
} from "@/server/pdf"
import { handlePublic } from "@/server/public"
import type { AppEnv } from "@/server/send"
import { publicEnv, setupBindings } from "../helpers/bindings"
import { pdfPages } from "../helpers/pdf"

const bindings = setupBindings()
const BY = "owner@example.com"
const TODAY = "2026-12-09"
const TOTAL = 108_000

let s: Scope
let customerId: string

beforeEach(async () => {
  const db = bindings.db
  s = {
    db,
    bid: await createBusiness(db, { name: "Cove Craft", slug: "cove", ownerEmail: BY }, BY),
  }
  await db.prepare("UPDATE businesses SET gst_registered = 1 WHERE id = ?").bind(s.bid).run()
  customerId = (
    await createCustomer(
      s,
      {
        name: "Harbour Lights",
        tin: "",
        address: "Example Magu",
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
})

/** 10 × 100.00 and 8% GST: 1,080.00. */
async function issued(kind: DocumentKind = "invoice", over: Partial<DocumentInput> = {}) {
  const id = await createDocument(
    s,
    kind,
    {
      customerId,
      issueDate: "2026-11-02",
      dueDate: kind === "invoice" ? "2027-01-02" : null,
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
    },
    BY
  )
  await issueDocument(s, id, BY, TODAY)
  return id
}

const pay = (invoiceId: string, amount: number, date: string) =>
  recordPayment(
    s,
    { invoiceId, date, amount, method: "cash", bank: "", reference: "", notes: "" },
    BY,
    TODAY
  )

/** The pages of the PDF that carry the stamp (1-based), and whether the public page does. */
async function stamped(id: string) {
  const doc = await getDocument(s, id)
  const pages = await pdfPages(await documentPdf(await getBusiness(s), doc, { logo: null }))
  return {
    status: doc.status,
    stamp: paidStamp(doc),
    pages: pages.flatMap((text, i) => (/^PAID$/m.test(text) ? [i + 1] : [])),
    of: pages.length,
    text: pages.join("\n"),
  }
}

async function publicPage(id: string) {
  const env = publicEnv(bindings) as unknown as AppEnv
  const token = await ensureShareToken(s, id)
  const get = (path: string) =>
    handlePublic(new Request(`https://i.example.com/s/${token}${path}`), env, null)
  const page = await get("")
  const pdf = await get(".pdf")
  return {
    html: await page.text(),
    pdf: (await pdfPages(new Uint8Array(await pdf.arrayBuffer()))).join("\n"),
    caching: [page.headers.get("Cache-Control"), pdf.headers.get("Cache-Control")],
  }
}

const NOT_STAMPED = { stamp: null, pages: [] }

describe("the PAID stamp", () => {
  it("is on a paid invoice with the last payment's date, whether or not GST is on", async () => {
    for (const gst of [1, 0]) {
      await s.db
        .prepare("UPDATE businesses SET gst_registered = ? WHERE id = ?")
        .bind(gst, s.bid)
        .run()
      const id = await issued()
      const { total } = await getDocument(s, id)
      // Recorded out of order: the later date counts, not the later entry.
      await pay(id, 50_000, "2026-12-08")
      await pay(id, total - 50_000, "2026-12-01")
      const result = await stamped(id)
      expect(result).toMatchObject({ status: "paid", stamp: { date: "2026-12-08" }, pages: [1] })
      expect(result.text).toContain("08/12/2026")
    }
  })

  it("comes and goes with the payment, on the public link too, which is never cached", async () => {
    const id = await issued()
    const before = await publicPage(id)
    expect(before.html).not.toContain("<b>PAID</b>")
    expect(before.pdf).not.toMatch(/^PAID$/m)

    const payment = await pay(id, TOTAL, "2026-12-08")
    const after = await publicPage(id)
    expect(after.html).toContain('aria-label="Paid, last payment 8 Dec 2026"')
    expect(after.pdf).toMatch(/^PAID$/m)
    for (const header of after.caching) expect(header).toContain("no-store")

    await deletePayment(s, payment, BY, TODAY)
    expect(await stamped(id)).toMatchObject({ status: "sent", ...NOT_STAMPED })
    const removed = await publicPage(id)
    expect(removed.html).not.toContain("<b>PAID</b>")
    expect(removed.pdf).not.toMatch(/^PAID$/m)
  })

  it("is not on draft, sent, partly paid, overdue or void invoices", async () => {
    const id = await issued()
    expect(await stamped(id)).toMatchObject({ status: "sent", ...NOT_STAMPED })
    await pay(id, TOTAL - 1, "2026-12-08")
    expect(await stamped(id)).toMatchObject({ status: "partial", ...NOT_STAMPED })

    const late = await issued("invoice", { dueDate: "2026-12-01" })
    await pay(late, 100, "2026-12-08")
    expect(await stamped(late)).toMatchObject({ status: "overdue", ...NOT_STAMPED })

    const gone = await issued()
    await voidDocument(s, gone, BY, TODAY)
    expect(await stamped(gone)).toMatchObject({ status: "void", ...NOT_STAMPED })
    expect(paidStamp({ kind: "invoice", status: "draft", payments: [] })).toBeNull()
  })

  it("is not on quotes or credit notes", async () => {
    const quote = await issued("quote")
    await setQuoteStatus(s, quote, "accepted", BY)
    expect(await stamped(quote)).toMatchObject({ status: "accepted", ...NOT_STAMPED })
    const credit = await issued("credit_note", { creditedInvoiceId: await issued() })
    expect(await stamped(credit)).toMatchObject({ status: "issued", ...NOT_STAMPED })
  })

  it("is not on an invoice closed by a credit note alone, but is when a payment closed the rest", async () => {
    const credited = await issued()
    await issued("credit_note", { creditedInvoiceId: credited })
    expect(await stamped(credited)).toMatchObject({ status: "paid", ...NOT_STAMPED })

    const both = await issued()
    await issued("credit_note", {
      creditedInvoiceId: both,
      lines: [
        {
          description: "One bag short",
          unit: "pc",
          quantity: 1_000,
          rate: 10_000,
          taxCategory: "standard",
          taxRate: 800,
        },
      ],
    })
    const { balance } = await getDocument(s, both)
    await pay(both, balance, "2026-12-08")
    expect(await stamped(both)).toMatchObject({ status: "paid", pages: [1] })
  })

  it("is once on a long invoice, on the page with the totals", async () => {
    const line = {
      description: "Printed bags",
      unit: "pc",
      quantity: 1_000,
      rate: 10_000,
      taxCategory: "standard" as const,
      taxRate: 800,
    }
    const id = await issued("invoice", { lines: Array.from({ length: 70 }, () => line) })
    await pay(id, (await getDocument(s, id)).total, "2026-12-08")
    const result = await stamped(id)
    expect(result.of).toBeGreaterThan(2)
    expect(result.pages).toEqual([result.of])
  })
})

describe("where the stamp goes", () => {
  const figures = {
    kind: "invoice" as const,
    status: "paid" as const,
    exchangeRate: 154_200,
    subtotal: 100_000,
    total: TOTAL,
    buckets: [{ category: "standard" as const, taxRate: 800, taxable: 100_000, tax: 8_000 }],
    paid: TOTAL,
    credited: 0,
    balance: 0,
    subtotalMvr: 1_542_000,
    taxTotalMvr: 123_360,
    totalMvr: 1_665_360,
  }

  it("fits left of the totals, below the lines and above what follows", () => {
    for (const currency of ["MVR", "USD"] as const) {
      for (const showsGst of [true, false]) {
        const grid = totalsGrid(documentColumns(currency, showsGst), 3)
        const rows = documentTotalsRows({ ...figures, currency }, showsGst)
        const { box } = layoutPaidStamp(grid, rows, 500)
        expect(box.left).toBeGreaterThan(42)
        expect(box.right).toBeLessThan(grid.left)
        expect(box.top).toBeLessThan(500)
        // The next heading's capitals start 12 pt below the totals.
        expect(box.bottom).toBeGreaterThan(500 - totalsHeight(rows) - 12)
      }
    }
  })
})
