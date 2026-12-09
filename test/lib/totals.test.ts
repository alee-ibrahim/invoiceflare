import { describe, expect, it } from "vite-plus/test"
import {
  divRound,
  formatAmount,
  formatFx,
  formatMoney,
  formatQuantity,
  parseFx,
  parseMoney,
  parseQuantity,
  toMvr,
} from "@/lib/money"
import type { LineInput } from "@/lib/totals"
import { computeTotals, lineAmount, mvrTotals, taxIncluded, taxOn } from "@/lib/totals"

const line = (
  quantity: number,
  rate: number,
  taxRate = 800,
  taxCategory: LineInput["taxCategory"] = "standard"
): LineInput => ({
  quantity: quantity * 1000,
  rate,
  taxCategory,
  taxRate,
})

describe("money", () => {
  it("rounds half away from zero", () => {
    expect(divRound(5, 10)).toBe(1)
    expect(divRound(4, 10)).toBe(0)
    expect(divRound(-5, 10)).toBe(-1)
    expect(divRound(-4, 10)).toBe(0)
    expect(divRound(15, 10)).toBe(2)
    expect(divRound(25, 10)).toBe(3)
  })

  it("parses and formats amounts without floating point", () => {
    expect(parseMoney("1,234.5")).toBe(123450)
    expect(parseMoney("MVR 12")).toBe(1200)
    expect(parseMoney("1,104,518.00 MVR")).toBe(110451800)
    expect(formatMoney(110451800, "USD")).toBe("1,104,518.00 USD")
    expect(parseMoney("0.1")).toBe(10)
    expect(parseMoney("-3.07")).toBe(-307)
    expect(parseMoney("1.005")).toBeNull()
    expect(parseMoney("abc")).toBeNull()
    expect(formatAmount(45964800)).toBe("459,648.00")
    expect(formatAmount(-5)).toBe("-0.05")
  })

  it("parses quantities to thousandths and exchange rates to ten-thousandths", () => {
    expect(parseQuantity("2.5")).toBe(2500)
    expect(parseQuantity("3,800")).toBe(3_800_000)
    expect(parseQuantity("0.0001")).toBeNull()
    expect(formatQuantity(2500)).toBe("2.5")
    expect(formatQuantity(3_800_000)).toBe("3,800")
    expect(parseFx("15.42")).toBe(154200)
    expect(parseFx("0")).toBeNull()
    expect(formatFx(154200)).toBe("15.42")
    expect(toMvr(10000, 154200)).toBe(154200)
    expect(toMvr(1, 154200)).toBe(15)
  })
})

describe("totals", () => {
  it("matches a real-world invoice: 3,800 bundles at 112.00, GST 8%", () => {
    const t = computeTotals([line(3800, 11200)], "document")
    expect(t.subtotal).toBe(42_560_000)
    expect(t.taxTotal).toBe(3_404_800)
    expect(t.total).toBe(45_964_800)
    expect(formatAmount(t.total)).toBe("459,648.00")
  })

  it("rounds each line's amount to the laari", () => {
    // 3.333 × 1.00 = 3.333 → 3.33
    expect(lineAmount(3333, 100)).toBe(333)
    expect(lineAmount(1500, 1)).toBe(2) // 1.5 laari rounds up
    expect(taxOn(1, 800)).toBe(0)
    expect(taxOn(7, 800)).toBe(1) // 0.56 → 1
  })

  it("can differ by a laari between GST per line and per document", () => {
    // Three lines of 0.07 at 8%: 0.56 laari of GST each.
    const lines = [line(1, 7), line(1, 7), line(1, 7)]
    const perLine = computeTotals(lines, "line")
    const perDoc = computeTotals(lines, "document")
    expect(perLine.taxTotal).toBe(3) // each rounds up to 1 laari
    expect(perDoc.taxTotal).toBe(2) // 21 × 8% = 1.68 laari, rounded once
    // Document mode still gives lines tax that adds up to the document's.
    expect(perDoc.lines.reduce((s, l) => s + l.tax, 0)).toBe(perDoc.taxTotal)
  })

  it("groups GST by category and rate, standard rates first", () => {
    const t = computeTotals(
      [
        line(1, 10000, 800),
        line(2, 5000, 1700),
        line(1, 3000, 0, "zero"),
        line(1, 2000, 800, "exempt"),
      ],
      "line"
    )
    expect(t.buckets.map((b) => `${b.category}:${b.taxRate}`)).toEqual([
      "standard:1700",
      "standard:800",
      "zero:0",
      "exempt:0",
    ])
    expect(t.buckets[0]).toMatchObject({ taxable: 10000, tax: 1700 })
    expect(t.buckets[1]).toMatchObject({ taxable: 10000, tax: 800 })
    // An exempt line never carries GST, whatever rate it was given.
    expect(t.lines[3]).toMatchObject({ taxRate: 0, tax: 0 })
    expect(t.subtotal).toBe(25000)
    expect(t.taxTotal).toBe(2500)
    expect(t.total).toBe(27500)
  })

  it("handles discounts as negative lines", () => {
    const t = computeTotals([line(1, 10000), line(1, -1000)], "document")
    expect(t.subtotal).toBe(9000)
    expect(t.taxTotal).toBe(720)
  })

  it("converts to MVR per figure, so the MVR total is value plus GST", () => {
    const t = computeTotals([line(22250, 630)], "document") // USD 140,175.00
    expect(t.total).toBe(15_138_900)
    const mvr = mvrTotals(t, 154200)
    expect(mvr.subtotalMvr).toBe(216_149_850)
    expect(mvr.taxTotalMvr).toBe(17_291_988)
    expect(mvr.totalMvr).toBe(mvr.subtotalMvr + mvr.taxTotalMvr)
  })

  it("finds the GST inside a receipt total", () => {
    expect(taxIncluded(10800, 800)).toBe(800)
    expect(taxIncluded(11700, 1700)).toBe(1700)
    expect(taxIncluded(100, 800)).toBe(7)
    expect(taxIncluded(0, 800)).toBe(0)
  })
})
