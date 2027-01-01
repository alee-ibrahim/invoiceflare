/** The geometry of the PDF totals block: aligned to the line-item table, one grid for every row. */
import { describe, expect, it } from "vite-plus/test"
import { addressLines } from "@/lib/party"
import { deduction, documentTotalsRows } from "@/server/document-content"
import {
  CELL_PAD,
  TOTALS_GAP,
  documentColumns,
  layoutTotals,
  totalsGrid,
  totalsHeight,
} from "@/server/pdf"

const A4_RIGHT = 595.28 - 42

const paidInvoice = {
  kind: "invoice" as const,
  status: "paid" as const,
  currency: "MVR" as const,
  exchangeRate: 10_000,
  subtotal: 30_000_000,
  total: 32_400_000,
  buckets: [{ category: "standard" as const, taxRate: 800, taxable: 30_000_000, tax: 2_400_000 }],
  paid: 32_400_000,
  credited: 0,
  balance: 0,
  subtotalMvr: 30_000_000,
  taxTotalMvr: 2_400_000,
  totalMvr: 32_400_000,
}

describe("totals grid", () => {
  const columns = documentColumns("MVR")
  const amount = columns[columns.length - 1]!
  const grid = totalsGrid(columns, 3)

  it("puts values on the amount column's right edge, with the table's cell padding", () => {
    expect(amount.x + amount.width).toBeCloseTo(A4_RIGHT, 5)
    expect(grid.valueRight).toBeCloseTo(amount.x + amount.width - CELL_PAD, 5)
    expect(grid.right).toBeCloseTo(A4_RIGHT, 5)
    // Labels end where the GST column's values end.
    const gst = columns[5]!
    expect(grid.labelRight).toBeCloseTo(gst.x + gst.width - CELL_PAD, 5)
    expect(grid.left).toBe(columns[3]!.x)
  })

  it("lays every row on one grid below a clear gap, shading exactly the block's width", () => {
    const rows = documentTotalsRows(paidInvoice)
    expect(rows.map((r) => [r.label, r.value])).toEqual([
      ["Sub Total (excl. GST)", "300,000.00"],
      ["GST 8% on 300,000.00", "24,000.00"],
      ["Total (incl. GST) MVR", "324,000.00"],
      ["Less payments received", "(324,000.00)"],
      ["Balance due MVR", "0.00"],
    ])
    const tableBottom = 500
    const placed = layoutTotals(grid, rows, tableBottom)
    expect(placed[0]!.top).toBe(tableBottom - TOTALS_GAP)
    const heights = new Set(placed.map((p) => p.height))
    expect(heights.size).toBe(1)
    placed.forEach((p, i) => {
      if (i > 0) expect(p.top).toBeCloseTo(placed[i - 1]!.top - placed[i - 1]!.height, 5)
      // The baseline sits inside the row, with room for the text above it.
      expect(p.baseline).toBeLessThan(p.top - p.size * 0.7)
      expect(p.baseline).toBeGreaterThan(p.top - p.height)
      if (p.row.strong) {
        expect(p.shade).toEqual({
          x: grid.left,
          y: p.top - p.height,
          width: grid.right - grid.left,
          height: p.height,
        })
      } else {
        expect(p.shade).toBeNull()
      }
    })
    const last = placed[placed.length - 1]!
    expect(tableBottom - (last.top - last.height)).toBeCloseTo(totalsHeight(rows), 5)
  })

  it("adds the MVR equivalent to a USD document, on the same grid", () => {
    const rows = documentTotalsRows({
      ...paidInvoice,
      currency: "USD",
      exchangeRate: 154_200,
      status: "sent",
      paid: 0,
      balance: 32_400_000,
    })
    expect(rows.map((r) => r.label)).toEqual([
      "Sub Total (excl. GST)",
      "GST 8% on 300,000.00",
      "Total (incl. GST) USD",
      "MVR equivalent at 15.42 MVR per USD",
      "Value excl. GST (MVR)",
      "GST (MVR)",
      "Total incl. GST (MVR)",
    ])
  })

  it("without GST drops its column and rows, and still ends on the right edge", () => {
    const plain = documentColumns("MVR", false)
    expect(plain.map((c) => c.label)).toEqual([
      "#",
      "DESCRIPTION",
      "UNIT",
      "QTY",
      "RATE MVR",
      "AMOUNT MVR",
    ])
    const last = plain[plain.length - 1]!
    expect(last.x + last.width).toBeCloseTo(A4_RIGHT, 5)
    expect(documentTotalsRows(paidInvoice, false).map((r) => r.label)).toEqual([
      "Total MVR",
      "Less payments received",
      "Balance due MVR",
    ])
  })

  it("writes deductions in brackets", () => {
    expect(deduction(32_400_000)).toBe("(324,000.00)")
  })
})

describe("bill to", () => {
  it("leaves out address lines that only repeat the name", () => {
    expect(addressLines("Baros Maldives", "Baros Maldives")).toEqual([])
    expect(addressLines("Coral Bay", " coral  bay \nK. Example\n\nMale'")).toEqual([
      "K. Example",
      "Male'",
    ])
  })
})
