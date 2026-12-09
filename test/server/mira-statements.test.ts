/** MIRA's Excel statements, built from a real (Miniflare) business. */
import { strFromU8, unzipSync } from "fflate"
import { beforeEach, describe, expect, it } from "vite-plus/test"
import { dateToExcelSerial, parseXlsx, toXlsx } from "@/lib/sheets"
import { createBusiness } from "@/server/business"
import { createCustomer } from "@/server/customers"
import type { Scope } from "@/server/db"
import { createDocument, issueDocument } from "@/server/documents"
import { createExpense } from "@/server/expenses"
import {
  INPUT_TAX_HEADER,
  OTHER_TRANSACTIONS_HEADER,
  TAX_INVOICES_HEADER,
  inputTaxStatement,
  outputTaxStatement,
  rateColumn,
} from "@/server/mira-statements"
import { gstReturn } from "@/server/reports"
import { setupBindings } from "../helpers/bindings"

const bindings = setupBindings()
const BY = "owner@example.com"
const who = { tin: "1999999gst501", name: "Palm Thatch Trading", taxableActivityNumber: "001" }
let s: Scope

beforeEach(async () => {
  s = {
    db: bindings.db,
    bid: await createBusiness(bindings.db, { name: "Palm", slug: "palm", ownerEmail: BY }, BY),
  }
})

async function invoice(
  customerTin: string,
  lines: Array<{ rate: number; cat: "standard" | "zero" | "exempt" | "out_of_scope" }>,
  currency: "MVR" | "USD" = "MVR"
) {
  const c = await createCustomer(
    s,
    {
      name: `Customer ${customerTin || "walk-in"}`,
      tin: customerTin,
      address: "",
      phone: "",
      email: "",
      notes: "",
      currency,
      paymentTermsDays: null,
      contacts: [],
    },
    BY
  )
  const id = await createDocument(
    s,
    "invoice",
    {
      customerId: c.id,
      issueDate: "2025-07-01",
      dueDate: null,
      validUntil: null,
      reference: "",
      currency,
      exchangeRate: currency === "USD" ? 154_200 : 10_000,
      taxMode: "line",
      lines: lines.map((l) => ({
        description: "x",
        unit: "",
        quantity: 1000,
        rate: l.rate,
        taxCategory: l.cat,
        taxRate: 800,
      })),
      notes: "",
      terms: "",
      creditedInvoiceId: null,
    },
    BY
  )
  await issueDocument(s, id, BY, "2025-07-02")
}

const expense = (over: Partial<Parameters<typeof createExpense>[1]>) =>
  createExpense(
    s,
    {
      date: "2025-08-15",
      vendor: "Atoll Freight",
      vendorTin: "1000201gst501",
      billNumber: "B1",
      category: "Transport",
      description: "",
      currency: "MVR",
      exchangeRate: 10_000,
      amount: 10_800_00,
      gst: 800_00,
      gstClaimable: true,
      paymentMethod: "cash",
      ...over,
    },
    BY
  )

describe("Input Tax Statement", () => {
  it("follows MIRA's version 25.1 template and lists claimable input tax only", async () => {
    await expense({})
    await expense({
      vendor: "Resort Supplies",
      vendorTin: "1000300GST501",
      billNumber: "B2",
      amount: 11_700_00,
      gst: 1_700_00,
      gstRate: 1700,
      expenditure: "capital",
    })
    await expense({
      vendor: "Corner Café",
      vendorTin: "",
      billNumber: "",
      amount: 108_00,
      gst: 8_00,
      gstClaimable: false,
    })
    const sheet = inputTaxStatement(await gstReturn(s, "2025-Q3"), who)
    expect(sheet.name).toBe("Input Tax Statement")
    expect(sheet.merges).toEqual(["A2:M2"])
    const rows = parseXlsx(toXlsx([sheet]))
    expect(rows[0]![12]).toBe("Version 25.1")
    expect(rows[1]![0]).toBe("Input Tax Statement")
    expect(rows[2]).toEqual(["TIN:", "1999999GST501"])
    expect(rows[3]).toEqual(["Taxpayer Name:", "Palm Thatch Trading"])
    expect(rows[4]).toEqual(["Taxable Period:", "1 Jul 2025 to 30 Sep 2025"])
    expect(rows[6]).toEqual([...INPUT_TAX_HEADER])
    // Two claimable expenses; the café receipt (no tax invoice) is left out.
    expect(rows.slice(7)).toEqual([
      [
        "1",
        "1000201GST501",
        "Atoll Freight",
        "B1",
        String(dateToExcelSerial("2025-08-15")),
        "10000",
        "0",
        "800",
        "0",
        "0",
        "0",
        "001",
        "Revenue",
      ],
      [
        "2",
        "1000300GST501",
        "Resort Supplies",
        "B2",
        String(dateToExcelSerial("2025-08-15")),
        "10000",
        "0",
        "0",
        "0",
        "0",
        "1700",
        "001",
        "Capital",
      ],
    ])
  })

  it("puts GST under the rate charged", () => {
    expect([600, 800, 1200, 1600, 1700, 1650, 0].map(rateColumn)).toEqual([0, 1, 2, 3, 4, 3, 0])
  })

  it("writes dates as '1 July 2025' and amounts in the accounting format", async () => {
    await expense({})
    const zip = unzipSync(toXlsx([inputTaxStatement(await gstReturn(s, "2025-Q3"), who)]))
    const styles = strFromU8(zip["xl/styles.xml"]!)
    expect(styles).toContain('formatCode="d mmmm yyyy"')
    expect(styles).toContain("#,##0.00_)")
    const sheet = strFromU8(zip["xl/worksheets/sheet1.xml"]!)
    expect(sheet).toContain('<mergeCell ref="A2:M2"/>')
    expect(sheet).toContain(`<c r="E11" s="4"><v>${dateToExcelSerial("2025-08-15")}</v></c>`)
  })
})

describe("Output Tax Statement", () => {
  it("lists tax invoices to registered customers and totals the rest", async () => {
    await invoice("1000101gst501", [
      { rate: 100_00, cat: "standard" },
      { rate: 20_00, cat: "zero" },
    ])
    await invoice("", [{ rate: 50_00, cat: "standard" }])
    await invoice("", [{ rate: 30_00, cat: "exempt" }])
    await invoice("1000102GST501", [{ rate: 10_00, cat: "standard" }], "USD")
    const sheets = outputTaxStatement(await gstReturn(s, "2025-Q3"), who)
    expect(sheets.map((x) => x.name)).toEqual(["TaxInvoices", "OtherTransactions"])
    const tax = parseXlsx(toXlsx([sheets[0]!]))
    expect(tax[0]).toEqual([...TAX_INVOICES_HEADER])
    expect(tax.slice(1).map((r) => [r[0], r[4], r[5], r[6], r[7], r[8]])).toEqual([
      ["1000101GST501", "100", "20", "0", "0", "001"],
      // USD 10.00 at 15.42.
      ["1000102GST501", "154.2", "0", "0", "0", "001"],
    ])
    const other = parseXlsx(toXlsx([sheets[1]!]))
    expect(other).toEqual([[...OTHER_TRANSACTIONS_HEADER], ["001", "50", "0", "30", "0"]])
  })
})
