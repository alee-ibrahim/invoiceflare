import { describe, expect, it } from "vite-plus/test"
import { parseGst, parseImportDate, toRecords } from "@/server/importer"
import { columnName, parseCsv, parseXlsx, toCsv, toXlsx } from "@/lib/sheets"

describe("CSV", () => {
  it("round-trips quotes, commas and line breaks", () => {
    const rows = [
      ["name", "address", "amount"],
      ['Sea "Breeze" Pvt Ltd', "Male', Maldives\nHulhumale", "1,234.50"],
    ]
    const csv = toCsv(rows)
    expect(csv.startsWith("﻿")).toBe(true)
    expect(parseCsv(csv)).toEqual(rows)
  })

  it("defuses spreadsheet formulas in text", () => {
    expect(toCsv([["=HYPERLINK(1)", "-3", 4]])).toContain("'=HYPERLINK(1)")
    expect(toCsv([[-3]])).toContain("-3")
  })
})

describe("XLSX", () => {
  it("writes a workbook that reads back the same", () => {
    const bytes = toXlsx([
      {
        name: "Sales",
        rows: [
          ["No", "Customer", "Value"],
          [1, "Lagoon & Reef <Pvt>", 1234.5],
          [2, "Atoll Traders", null],
        ],
      },
    ])
    expect(bytes[0]).toBe(0x50) // "PK"
    expect(parseXlsx(bytes)).toEqual([
      ["No", "Customer", "Value"],
      ["1", "Lagoon & Reef <Pvt>", "1234.5"],
      ["2", "Atoll Traders"],
    ])
    expect(columnName(0)).toBe("A")
    expect(columnName(27)).toBe("AB")
  })
})

describe("import parsing", () => {
  it("reads dates in the usual Maldivian and ISO forms", () => {
    expect(parseImportDate("2026-07-19")).toBe("2026-07-19")
    expect(parseImportDate("19/07/2026")).toBe("2026-07-19")
    expect(parseImportDate("9.7.2026")).toBe("2026-07-09")
    expect(parseImportDate("46222")).toBe("2026-07-19")
    expect(parseImportDate("31/02/2026")).toBeNull()
    expect(parseImportDate("")).toBeNull()
  })

  it("reads GST rates and categories", () => {
    expect(parseGst("8", 800)).toEqual({ category: "standard", rate: 800 })
    expect(parseGst("17%", 800)).toEqual({ category: "standard", rate: 1700 })
    expect(parseGst("0.08", 800)).toEqual({ category: "standard", rate: 800 })
    expect(parseGst("", 800)).toEqual({ category: "standard", rate: 800 })
    expect(parseGst("0", 800)).toEqual({ category: "zero", rate: 0 })
    expect(parseGst("Exempt", 800)).toEqual({ category: "exempt", rate: 0 })
    expect(parseGst("out of scope", 800)).toEqual({ category: "out_of_scope", rate: 0 })
    expect(parseGst("lots", 800)).toBeNull()
  })

  it("matches headers loosely", () => {
    expect(
      toRecords([
        ["Issue Date", "Customer TIN"],
        ["2026-01-01", "X"],
      ])
    ).toEqual([{ issue_date: "2026-01-01", customer_tin: "X" }])
  })
})
