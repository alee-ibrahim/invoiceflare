/** The whole life of quotes, invoices, payments and credit notes, against a real D1. */
import { beforeEach, describe, expect, it } from "vite-plus/test"
import type { DocumentInput, RecurringInput } from "@/lib/schemas"
import { createBusiness, getBusiness, takeNumber } from "@/server/business"
import type { Scope } from "@/server/db"
import { createCustomer, customerStatement, getCustomer } from "@/server/customers"
import {
  convertQuote,
  createDocument,
  deleteDocument,
  documentByToken,
  ensureShareToken,
  getDocument,
  issueDocument,
  refreshInvoice,
  updateDocument,
  voidDocument,
} from "@/server/documents"
import { createExpense } from "@/server/expenses"
import { runImport } from "@/server/importer"
import { documentPdf, statementPdf } from "@/server/pdf"
import { deletePayment, recordPayment } from "@/server/payments"
import { dueSchedules, getRecurring, runSchedule, saveRecurring } from "@/server/recurring"
import { defaultMail } from "@/server/send"
import { arAging, dashboard, gstReturn, profitAndLoss } from "@/server/reports"
import { setupBindings } from "../helpers/bindings"

const bindings = setupBindings()
const BY = "owner@example.com"
const TODAY = "2026-12-09"

/** A fresh business for every test, created through the same code the admin page uses. */
let s: Scope
beforeEach(async () => {
  const db = bindings.db
  s = {
    db,
    bid: await createBusiness(
      db,
      { name: "Palm Thatch Trading", slug: "palm", ownerEmail: BY },
      BY
    ),
  }
})

async function customer(name = "Coral Bay Resort") {
  return (
    await createCustomer(
      s,
      {
        name,
        tin: "1000001GST501",
        address: "K. Example Island",
        phone: "",
        email: "accounts@coralbay.example",
        notes: "",
        currency: "MVR",
        paymentTermsDays: 30,
        contacts: [
          {
            name: "Aisha",
            role: "Accounts",
            emails: "aisha@coralbay.example",
            phone: "",
            getsInvoices: true,
            getsQuotes: false,
            getsStatements: true,
            getsReminders: true,
          },
        ],
      },
      BY
    )
  ).id
}

function input(customerId: string, overrides: Partial<DocumentInput> = {}): DocumentInput {
  return {
    customerId,
    issueDate: "2026-11-02",
    dueDate: "2026-12-02",
    validUntil: null,
    reference: "",
    currency: "MVR",
    exchangeRate: 10_000,
    taxMode: "document",
    lines: [
      {
        description: "Thatch panels",
        unit: "bundle",
        quantity: 3_800_000,
        rate: 11_200,
        taxCategory: "standard",
        taxRate: 800,
      },
    ],
    notes: "",
    terms: "",
    creditedInvoiceId: null,
    ...overrides,
  }
}

describe("invoices", () => {
  it("stores totals, numbers on issue, and follows payments to paid", async () => {
    const c = await customer()
    const id = await createDocument(s, "invoice", input(c), BY)
    let doc = await getDocument(s, id)
    expect(doc).toMatchObject({
      status: "draft",
      number: null,
      subtotal: 42_560_000,
      taxTotal: 3_404_800,
      total: 45_964_800,
    })

    await issueDocument(s, id, BY, TODAY)
    doc = await getDocument(s, id)
    expect(doc.number).toBe("INV-2026-0001")
    expect(doc.status).toBe("overdue") // due 2 Dec, today 9 Dec
    await expect(updateDocument(s, id, input(c), BY)).rejects.toThrow(/can't be edited/)

    await recordPayment(
      s,
      {
        invoiceId: id,
        date: TODAY,
        amount: 20_000_000,
        method: "bank_transfer",
        bank: "BML",
        reference: "FT1",
        notes: "",
      },
      BY,
      TODAY
    )
    doc = await getDocument(s, id)
    expect(doc).toMatchObject({ paid: 20_000_000, balance: 25_964_800, status: "overdue" })
    await expect(
      recordPayment(
        s,
        {
          invoiceId: id,
          date: TODAY,
          amount: 30_000_000,
          method: "cash",
          bank: "",
          reference: "",
          notes: "",
        },
        BY,
        TODAY
      )
    ).rejects.toThrow(/still owed/)
    const pid = await recordPayment(
      s,
      {
        invoiceId: id,
        date: TODAY,
        amount: 25_964_800,
        method: "cash",
        bank: "",
        reference: "",
        notes: "",
      },
      BY,
      TODAY
    )
    expect((await getDocument(s, id)).status).toBe("paid")

    await deletePayment(s, pid, BY, TODAY)
    expect((await getDocument(s, id)).status).toBe("overdue")
    await expect(voidDocument(s, id, BY, TODAY)).rejects.toThrow(/Remove its payments/)
  })

  it("marks a partly paid invoice that is not yet due as partial", async () => {
    const c = await customer()
    const id = await createDocument(s, "invoice", input(c, { dueDate: "2026-12-31" }), BY)
    await issueDocument(s, id, BY, TODAY)
    expect((await getDocument(s, id)).status).toBe("sent")
    await recordPayment(
      s,
      {
        invoiceId: id,
        date: TODAY,
        amount: 100,
        method: "cash",
        bank: "",
        reference: "",
        notes: "",
      },
      BY,
      TODAY
    )
    expect((await getDocument(s, id)).status).toBe("partial")
    // The cron turns it overdue once the due date passes.
    await refreshInvoice(s, id, "2027-01-01")
    expect((await getDocument(s, id)).status).toBe("overdue")
  })

  it("never hands out the same number twice", async () => {
    const numbers = await Promise.all(
      Array.from({ length: 10 }, () => takeNumber(s, "invoice", TODAY))
    )
    expect(new Set(numbers).size).toBe(10)
    expect((await getBusiness(s)).invoiceNext).toBe(11)
  })

  it("numbers each kind in its own series, even with the same prefix", async () => {
    // Invoice Ninja numbers quotes and invoices separately: "0001" can be both.
    await s.db
      .prepare("UPDATE businesses SET invoice_prefix = '', quote_prefix = '' WHERE id = ?")
      .bind(s.bid)
      .run()
    const c = await customer()
    const quote = await createDocument(s, "quote", input(c, { dueDate: null }), BY)
    const invoice = await createDocument(s, "invoice", input(c), BY)
    await issueDocument(s, quote, BY, TODAY)
    await issueDocument(s, invoice, BY, TODAY)
    expect((await getDocument(s, quote)).number).toBe("0001")
    expect((await getDocument(s, invoice)).number).toBe("0001")
    // Within a kind a number is still taken once.
    await expect(
      s.db
        .prepare("UPDATE documents SET number = '0001' WHERE id = ?")
        .bind(await createDocument(s, "invoice", input(c), BY))
        .run()
    ).rejects.toThrow(/UNIQUE/)
  })

  it("converts USD documents to MVR at their own rate", async () => {
    const c = await customer()
    const id = await createDocument(
      s,
      "invoice",
      input(c, {
        currency: "USD",
        exchangeRate: 154_200,
        lines: [
          {
            description: "Rope",
            unit: "roll",
            quantity: 10_000,
            rate: 1_000,
            taxCategory: "standard",
            taxRate: 800,
          },
        ],
      }),
      BY
    )
    const doc = await getDocument(s, id)
    expect(doc).toMatchObject({
      subtotal: 10_000,
      taxTotal: 800,
      total: 10_800,
      subtotalMvr: 154_200,
      taxTotalMvr: 12_336,
      totalMvr: 166_536,
    })
    await expect(
      createDocument(s, "invoice", input(c, { exchangeRate: 154_200 }), BY)
    ).rejects.toThrow(/exchange rate is 1/)
  })
})

describe("quotes and credit notes", () => {
  it("converts an accepted quote into a draft invoice with the same lines", async () => {
    const c = await customer()
    const q = await createDocument(
      s,
      "quote",
      input(c, { dueDate: null, validUntil: "2026-12-31" }),
      BY
    )
    await issueDocument(s, q, BY, TODAY)
    expect((await getDocument(s, q)).number).toBe("QUO-2026-0001")
    const inv = await convertQuote(s, q, BY, TODAY, 30)
    expect(await convertQuote(s, q, BY, TODAY, 30)).toBe(inv) // idempotent
    const invoice = await getDocument(s, inv)
    expect(invoice).toMatchObject({
      kind: "invoice",
      status: "draft",
      total: 45_964_800,
      dueDate: "2027-01-08",
    })
    expect(invoice.sourceQuote?.id).toBe(q)
    expect((await getDocument(s, q)).status).toBe("accepted")
    await expect(deleteDocument(s, q, BY)).rejects.toThrow()
  })

  it("credits an invoice, reducing what is owed and the GST due", async () => {
    const c = await customer()
    const inv = await createDocument(
      s,
      "invoice",
      input(c, { issueDate: "2026-10-05", dueDate: "2026-12-31" }),
      BY
    )
    await issueDocument(s, inv, BY, TODAY)
    const half = [
      {
        description: "Returned panels",
        unit: "bundle",
        quantity: 1_900_000,
        rate: 11_200,
        taxCategory: "standard" as const,
        taxRate: 800,
      },
    ]
    await expect(
      createDocument(
        s,
        "credit_note",
        input(c, {
          issueDate: "2026-11-01",
          lines: [{ ...half[0]!, quantity: 9_000_000 }],
          creditedInvoiceId: inv,
        }),
        BY
      )
    ).rejects.toThrow(/more than what is still owed/)
    const cn = await createDocument(
      s,
      "credit_note",
      input(c, { issueDate: "2026-11-01", lines: half, creditedInvoiceId: inv }),
      BY
    )
    await issueDocument(s, cn, BY, TODAY)
    const invoice = await getDocument(s, inv)
    expect(invoice.credited).toBe(22_982_400)
    expect(invoice.balance).toBe(22_982_400)
    expect(invoice.status).toBe("partial")
    expect((await getDocument(s, cn)).number).toBe("CN-2026-0001")

    const ret = await gstReturn(s, "2026-Q4")
    expect(ret.figures.outputTax).toBe(3_404_800 - 1_702_400)
    expect(ret.sales.map((row) => row.kind)).toEqual(["invoice", "credit_note"])

    await voidDocument(s, cn, BY, TODAY)
    expect((await getDocument(s, inv)).credited).toBe(0)
  })
})

describe("customers, reports and sharing", () => {
  it("builds a statement with a running balance and an opening balance", async () => {
    const c = await customer()
    const a = await createDocument(
      s,
      "invoice",
      input(c, { issueDate: "2026-09-10", dueDate: "2026-10-10" }),
      BY
    )
    const b = await createDocument(
      s,
      "invoice",
      input(c, { issueDate: "2026-11-10", dueDate: "2026-12-10" }),
      BY
    )
    await issueDocument(s, a, BY, TODAY)
    await issueDocument(s, b, BY, TODAY)
    await recordPayment(
      s,
      {
        invoiceId: a,
        date: "2026-11-15",
        amount: 45_964_800,
        method: "bank_transfer",
        bank: "BML",
        reference: "FT9",
        notes: "",
      },
      BY,
      TODAY
    )
    const st = await customerStatement(s, c, "2026-10-01", TODAY)
    expect(st.opening).toBe(45_964_800)
    expect(st.lines.map((l) => [l.kind, l.balance])).toEqual([
      ["invoice", 91_929_600],
      ["payment", 45_964_800],
    ])
    expect(st.closing).toBe(45_964_800)
    expect((await getCustomer(s, c)).balanceMvr).toBe(45_964_800)

    const aging = await arAging(s, TODAY)
    expect(aging.total).toBe(45_964_800)
    expect(aging.rows[0]!.buckets.current).toBe(45_964_800)

    const pdf = await statementPdf(await getBusiness(s), st, { logo: null })
    expect(new TextDecoder().decode(pdf.slice(0, 5))).toBe("%PDF-")
  })

  it("keeps internal notes apart from the printed notes", async () => {
    const c = await customer()
    const id = await createDocument(
      s,
      "invoice",
      input(c, { notes: "Delivered by dhoni.", internalNotes: "Imported from old.pdf" }),
      BY
    )
    expect(await getDocument(s, id)).toMatchObject({
      notes: "Delivered by dhoni.",
      internalNotes: "Imported from old.pdf",
    })
    // An update without them leaves them alone; an empty one clears them.
    await updateDocument(s, id, input(c, { notes: "Delivered by dhoni." }), BY)
    expect((await getDocument(s, id)).internalNotes).toBe("Imported from old.pdf")
    await updateDocument(s, id, input(c, { internalNotes: "" }), BY)
    expect((await getDocument(s, id)).internalNotes).toBe("")
  })

  it("draws a tax invoice PDF", async () => {
    const c = await customer("Lagoon Traders → ދިވެހި")
    const id = await createDocument(s, "invoice", input(c), BY)
    await issueDocument(s, id, BY, TODAY)
    const pdf = await documentPdf(await getBusiness(s), await getDocument(s, id), { logo: null })
    expect(new TextDecoder().decode(pdf.slice(0, 5))).toBe("%PDF-")
    expect(pdf.length).toBeGreaterThan(1500)
  })

  it("shares issued documents only, by an unguessable token", async () => {
    const c = await customer()
    const id = await createDocument(s, "invoice", input(c), BY)
    await expect(ensureShareToken(s, id)).rejects.toThrow(/Issue/)
    await issueDocument(s, id, BY, TODAY)
    const token = await ensureShareToken(s, id)
    expect(token).toMatch(/^[A-Za-z0-9]{32}$/)
    expect(await ensureShareToken(s, id)).toBe(token)
    expect((await documentByToken(s.db, token))?.id).toBe(id)
  })

  it("adds up the dashboard, P&L and GST return", async () => {
    const c = await customer()
    const id = await createDocument(
      s,
      "invoice",
      input(c, { issueDate: "2026-12-01", dueDate: "2026-12-31" }),
      BY
    )
    await issueDocument(s, id, BY, TODAY)
    await createExpense(
      s,
      {
        date: "2026-12-03",
        vendor: "Island Hardware",
        vendorTin: "",
        billNumber: "B1",
        category: "Cost of goods",
        description: "",
        currency: "MVR",
        exchangeRate: 10_000,
        amount: 108_000,
        gst: 8_000,
        gstClaimable: true,
        paymentMethod: "cash",
      },
      BY
    )
    await createExpense(
      s,
      {
        date: "2026-12-04",
        vendor: "Cafe",
        vendorTin: "",
        billNumber: "",
        category: "Travel",
        description: "",
        currency: "MVR",
        exchangeRate: 10_000,
        amount: 10_800,
        gst: 800,
        gstClaimable: false,
        paymentMethod: "cash",
      },
      BY
    )
    const d = await dashboard(s, TODAY, "quarterly")
    expect(d.salesThisMonth).toBe(42_560_000)
    expect(d.expensesThisMonth).toBe(100_000 + 10_800)
    expect(d.owed).toBe(45_964_800)
    expect(d.gst?.netSoFar).toBe(3_404_800 - 8_000)
    const pl = await profitAndLoss(s, "2026-12-01", TODAY)
    expect(pl.profit).toBe(42_560_000 - 110_800)
    const ret = await gstReturn(s, "2026-Q4")
    expect(ret.figures.inputTaxClaimable).toBe(8_000)
    expect(ret.figures.inputTaxNotClaimed).toBe(800)
    expect(ret.dueDate).toBe("2027-01-28")
  })
})

describe("recurring and import", () => {
  it("creates each run once, even when run twice, and catches up missed runs", async () => {
    const c = await customer()
    const id = await saveRecurring(
      s,
      null,
      {
        kind: "invoice",
        name: "Monthly maintenance",
        frequency: "monthly",
        every: 1,
        startDate: "2026-12-09",
        endDate: null,
        active: true,
        action: "draft",
        template: {
          customerId: c,
          currency: "MVR",
          exchangeRate: 10_000,
          taxMode: "document",
          lines: input(c).lines,
          notes: "",
          terms: "",
          reference: "",
          days: 14,
        },
      },
      BY,
      "2026-10-01"
    )
    const schedule = await getRecurring(s, id)
    expect(schedule.nextDate).toBe("2026-12-09")
    const first = await runSchedule(s, schedule, "2027-02-10")
    expect(first.map((r) => r.date)).toEqual(["2026-12-09", "2027-01-09", "2027-02-09"])
    expect(await runSchedule(s, schedule, "2027-02-10")).toEqual([])
    const after = await getRecurring(s, id)
    expect(after).toMatchObject({ runs: 3, nextDate: "2027-03-09" })
    const doc = await getDocument(s, first[1]!.id)
    expect(doc).toMatchObject({
      status: "draft",
      issueDate: "2027-01-09",
      dueDate: "2027-01-23",
      recurringId: id,
    })
  })

  it("resumes a paused schedule at its next date, with no backlog for the dates it missed", async () => {
    const c = await customer()
    const schedule: RecurringInput = {
      kind: "invoice",
      name: "Monthly maintenance",
      frequency: "monthly",
      every: 1,
      startDate: "2026-08-01",
      endDate: null,
      active: false,
      action: "draft",
      template: {
        customerId: c,
        currency: "MVR",
        exchangeRate: 10_000,
        taxMode: "document",
        lines: input(c).lines,
        notes: "",
        terms: "",
        reference: "",
        days: 0,
      },
    }
    const id = await saveRecurring(s, null, schedule, BY, "2026-08-01")
    expect(await getRecurring(s, id)).toMatchObject({ active: false, nextDate: null })
    // Paused through August to December, resumed on 10 December.
    await saveRecurring(s, id, { ...schedule, active: true }, BY, "2026-12-10")
    const resumed = await getRecurring(s, id)
    expect(resumed).toMatchObject({ active: true, nextDate: "2027-01-01", runs: 0 })
    expect(await dueSchedules(s, "2026-12-10")).toEqual([])
    expect(await runSchedule(s, resumed, "2026-12-10")).toEqual([])
    expect(await dueSchedules(s, "2026-12-31")).toEqual([])
    const due = await dueSchedules(s, "2027-01-01")
    expect(due.map((d) => d.id)).toEqual([id])
    const created = await runSchedule(s, due[0]!, "2027-01-01")
    expect(created.map((r) => r.date)).toEqual(["2027-01-01"])
    expect(await getRecurring(s, id)).toMatchObject({ runs: 1, nextDate: "2027-02-01" })
  })

  it("calls it a tax invoice in the email only for a GST-registered business", async () => {
    const c = await customer()
    const doc = await getDocument(s, await createDocument(s, "invoice", input(c), BY))
    const business = await getBusiness(s)
    expect(defaultMail({ ...business, gstRegistered: true }, doc).message).toContain(
      "attached tax invoice"
    )
    const noGst = { ...doc, taxTotal: 0, total: doc.subtotal }
    const plain = defaultMail({ ...business, gstRegistered: false }, noGst).message
    expect(plain).toContain("attached invoice")
    expect(plain).not.toContain("tax invoice")
  })

  it("records recurring expenses", async () => {
    const id = await saveRecurring(
      s,
      null,
      {
        kind: "expense",
        name: "Office rent",
        frequency: "monthly",
        every: 1,
        startDate: "2026-12-01",
        endDate: "2027-01-31",
        active: true,
        action: "draft",
        template: {
          vendor: "Landlord",
          vendorTin: "",
          billNumber: "",
          category: "Rent",
          description: "",
          currency: "MVR",
          exchangeRate: 10_000,
          amount: 1_500_000,
          gst: 0,
          gstClaimable: false,
          paymentMethod: "bank_transfer",
        },
      },
      BY,
      "2026-12-01"
    )
    const runs = await runSchedule(s, await getRecurring(s, id), "2027-03-01")
    expect(runs).toHaveLength(2)
    expect(await getRecurring(s, id)).toMatchObject({ active: false, nextDate: null })
  })

  it("imports invoices with their lines and payments, after a dry run", async () => {
    const rows = [
      [
        "Number",
        "Customer",
        "Issue date",
        "Due date",
        "Description",
        "Unit",
        "Quantity",
        "Rate",
        "GST rate",
        "Status",
        "Amount paid",
        "Paid date",
      ],
      [
        "OLD-1",
        "Atoll Traders",
        "03/11/2025",
        "03/12/2025",
        "Coir rope",
        "roll",
        "40",
        "185.00",
        "8",
        "paid",
        "",
        "20/11/2025",
      ],
      [
        "OLD-1",
        "Atoll Traders",
        "03/11/2025",
        "03/12/2025",
        "Delivery",
        "trip",
        "1",
        "150",
        "8",
        "paid",
        "",
        "",
      ],
      ["OLD-2", "Atoll Traders", "2025-11-05", "", "Panels", "bundle", "x", "1", "8", "", "", ""],
    ]
    const dry = await runImport(s, {
      type: "invoices",
      rows,
      commit: false,
      by: BY,
      today: TODAY,
      defaultTaxRate: 800,
    })
    expect(dry.created).toBe(2)
    expect(dry.errors).toBe(1)
    expect(
      await s.db.prepare("SELECT COUNT(*) AS n FROM documents").first<{ n: number }>()
    ).toEqual({ n: 0 })
    const real = await runImport(s, {
      type: "invoices",
      rows,
      commit: true,
      by: BY,
      today: TODAY,
      defaultTaxRate: 800,
    })
    expect(real.created).toBe(2)
    const row = await s.db
      .prepare("SELECT * FROM documents WHERE number = 'OLD-1'")
      .first<{ id: string }>()
    const doc = await getDocument(s, row!.id)
    expect(doc).toMatchObject({
      total: 815_400,
      paid: 815_400,
      status: "paid",
      issueDate: "2025-11-03",
    })
    expect(doc.lines).toHaveLength(2)
  })
})

describe("imported originals", () => {
  it("names the original file when a document has one", async () => {
    const c = await customer()
    const id = await createDocument(s, "invoice", input(c), BY)
    expect((await getDocument(s, id)).originalName).toBeNull()
    await s.db
      .prepare("UPDATE documents SET original_key = ?, original_name = ? WHERE id = ?")
      .bind(`b/${s.bid}/originals/${id}.pdf`, "INV19072026.pdf", id)
      .run()
    expect((await getDocument(s, id)).originalName).toBe("INV19072026.pdf")
  })
})
