import { describe, expect, it } from "vite-plus/test"
import { agingBucket } from "@/lib/aging"
import { addMonths, daysBetween } from "@/lib/dates"
import {
  GST_RATES,
  companyIncomeTaxEstimate,
  filingDueDate,
  gstReturnFigures,
  isPeriodId,
  periodLabel,
  periodOf,
  periodRange,
  previousPeriod,
  recentPeriods,
} from "@/lib/mira"
import { formatNumber } from "@/lib/numbering"
import { dueRuns, nextRun } from "@/lib/schedule"
import { invoiceStatus, quoteStatus } from "@/lib/status"

describe("MIRA periods", () => {
  it("knows the rates in force", () => {
    expect(GST_RATES.general).toBe(800)
    expect(GST_RATES.tourism).toBe(1700)
  })

  it("places dates in monthly and quarterly periods", () => {
    expect(periodOf("2026-12-09", "monthly")).toBe("2026-M12")
    expect(periodOf("2026-12-09", "quarterly")).toBe("2026-Q4")
    expect(periodOf("2026-01-01", "quarterly")).toBe("2026-Q1")
    expect(periodOf("2026-03-31", "quarterly")).toBe("2026-Q1")
    expect(periodOf("2026-04-01", "quarterly")).toBe("2026-Q2")
    expect(isPeriodId("2026-Q5")).toBe(false)
    expect(isPeriodId("2026-M13")).toBe(false)
  })

  it("gives each period's first and last day, leap years included", () => {
    expect(periodRange("2028-M02")).toEqual({ start: "2028-02-01", end: "2028-02-29" })
    expect(periodRange("2026-M02")).toEqual({ start: "2026-02-01", end: "2026-02-28" })
    expect(periodRange("2026-Q1")).toEqual({ start: "2026-01-01", end: "2026-03-31" })
    expect(periodRange("2026-Q4")).toEqual({ start: "2026-10-01", end: "2026-12-31" })
  })

  it("is due on the 28th of the month after the period", () => {
    expect(filingDueDate("2026-Q1")).toBe("2026-04-28")
    expect(filingDueDate("2026-Q2")).toBe("2026-07-28")
    expect(filingDueDate("2026-Q3")).toBe("2026-10-28")
    expect(filingDueDate("2026-Q4")).toBe("2027-01-28")
    expect(filingDueDate("2026-M01")).toBe("2026-02-28")
    expect(filingDueDate("2026-M12")).toBe("2027-01-28")
  })

  it("steps back across year ends", () => {
    expect(previousPeriod("2026-Q1", "quarterly")).toBe("2025-Q4")
    expect(previousPeriod("2026-M01", "monthly")).toBe("2025-M12")
    expect(recentPeriods("2026-02-10", "quarterly", 3)).toEqual(["2026-Q1", "2025-Q4", "2025-Q3"])
    expect(periodLabel("2026-Q4")).toBe("Q4 2026 (Oct to Dec)")
    expect(periodLabel("2026-M03")).toBe("Mar 2026")
  })
})

describe("GST return figures", () => {
  it("nets credit notes, splits supplies by kind, and claims only claimable input tax", () => {
    const f = gstReturnFigures(
      [
        {
          kind: "invoice",
          category: "standard",
          taxRate: 800,
          taxableMvr: 100_000_00,
          taxMvr: 8_000_00,
        },
        {
          kind: "invoice",
          category: "standard",
          taxRate: 1700,
          taxableMvr: 10_000_00,
          taxMvr: 1_700_00,
        },
        { kind: "invoice", category: "zero", taxRate: 0, taxableMvr: 5_000_00, taxMvr: 0 },
        { kind: "invoice", category: "exempt", taxRate: 0, taxableMvr: 2_000_00, taxMvr: 0 },
        {
          kind: "credit_note",
          category: "standard",
          taxRate: 800,
          taxableMvr: 10_000_00,
          taxMvr: 800_00,
        },
      ],
      [
        { amountMvr: 10_800_00, gstMvr: 800_00, claimable: true },
        { amountMvr: 1_080_00, gstMvr: 80_00, claimable: false },
        { amountMvr: 500_00, gstMvr: 0, claimable: false },
      ]
    )
    expect(f.standardRated).toEqual([
      { taxRate: 1700, value: 10_000_00, tax: 1_700_00 },
      { taxRate: 800, value: 90_000_00, tax: 7_200_00 },
    ])
    expect(f.standardRatedValue).toBe(100_000_00)
    expect(f.zeroRated).toBe(5_000_00)
    expect(f.exempt).toBe(2_000_00)
    expect(f.totalSupplies).toBe(107_000_00)
    expect(f.outputTax).toBe(8_900_00)
    expect(f.creditNotesValue).toBe(10_000_00)
    expect(f.inputTaxClaimable).toBe(800_00)
    expect(f.inputTaxNotClaimed).toBe(80_00)
    expect(f.netPayable).toBe(8_100_00)
  })

  it("shows an excess of input tax as a negative net", () => {
    const f = gstReturnFigures([], [{ amountMvr: 1080_00, gstMvr: 80_00, claimable: true }])
    expect(f.netPayable).toBe(-80_00)
  })

  it("estimates company income tax: 0% to MVR 500,000, 15% above", () => {
    expect(companyIncomeTaxEstimate(400_000_00)).toBe(0)
    expect(companyIncomeTaxEstimate(600_000_00)).toBe(15_000_00)
    expect(companyIncomeTaxEstimate(-10)).toBe(0)
  })
})

describe("statuses, aging and schedules", () => {
  const inv = { status: "sent", total: 1000, paid: 0, credited: 0, dueDate: "2026-12-01" }
  it("derives an issued invoice's status from its figures", () => {
    expect(invoiceStatus({ ...inv, dueDate: "2026-12-31" }, "2026-12-09")).toBe("sent")
    expect(invoiceStatus(inv, "2026-12-09")).toBe("overdue")
    expect(invoiceStatus({ ...inv, paid: 400, dueDate: "2026-12-31" }, "2026-12-09")).toBe(
      "partial"
    )
    expect(invoiceStatus({ ...inv, paid: 600, credited: 400 }, "2026-12-09")).toBe("paid")
    expect(invoiceStatus({ ...inv, status: "void" }, "2026-12-09")).toBe("void")
    expect(invoiceStatus({ ...inv, status: "draft" }, "2026-12-09")).toBe("draft")
    expect(quoteStatus({ status: "sent", validUntil: "2026-12-01" }, "2026-12-09")).toBe("expired")
    expect(quoteStatus({ status: "accepted", validUntil: "2026-12-01" }, "2026-12-09")).toBe(
      "accepted"
    )
  })

  it("buckets receivables by days late", () => {
    expect(agingBucket("2026-12-09", "2026-12-09")).toBe("current")
    expect(agingBucket("2026-12-08", "2026-12-09")).toBe("1-30")
    expect(agingBucket("2026-11-09", "2026-12-09")).toBe("1-30")
    expect(agingBucket("2026-11-08", "2026-12-09")).toBe("31-60")
    expect(agingBucket("2026-01-01", "2026-12-09")).toBe("90+")
    expect(agingBucket(null, "2026-12-09")).toBe("current")
  })

  it("keeps monthly schedules on their day, and stops at the end date", () => {
    const s = { frequency: "monthly" as const, every: 1, startDate: "2026-01-31", endDate: null }
    expect(nextRun(s, "2026-01-31")).toBe("2026-02-28")
    expect(nextRun(s, "2026-02-28")).toBe("2026-03-31")
    expect(nextRun({ ...s, endDate: "2026-03-15" }, "2026-02-28")).toBeNull()
    expect(nextRun({ ...s, frequency: "quarterly" }, "2026-01-31")).toBe("2026-04-30")
    expect(nextRun({ ...s, frequency: "weekly", every: 2 }, "2026-01-31")).toBe("2026-02-14")
    expect(nextRun({ ...s, frequency: "yearly", startDate: "2024-02-29" }, "2024-02-29")).toBe(
      "2025-02-28"
    )
    expect(dueRuns(s, "2026-01-31", "2026-04-01")).toEqual([
      "2026-01-31",
      "2026-02-28",
      "2026-03-31",
    ])
    expect(dueRuns({ ...s, frequency: "weekly" }, "2020-01-01", "2026-01-01")).toHaveLength(12)
  })

  it("does calendar arithmetic on dates, not instants", () => {
    expect(addMonths("2026-12-15", 1)).toBe("2027-01-15")
    expect(addMonths("2026-03-31", -1)).toBe("2026-02-28")
    expect(daysBetween("2026-12-31", "2027-01-01")).toBe(1)
  })

  it("formats document numbers", () => {
    expect(formatNumber("INV-{YYYY}-", 7, 4, "2026-12-09")).toBe("INV-2026-0007")
    expect(formatNumber("INV/{YY}{MM}/", 12, 3, "2026-07-19")).toBe("INV/2607/012")
  })
})
