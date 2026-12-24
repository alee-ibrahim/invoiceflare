/**
 * A project's figures and records as a workbook (summary, invoices, payments,
 * expenses, months) or as one CSV ledger of money in and out. All in MVR.
 */
import { methodLabel } from "@/lib/schemas"
import type { Row, Sheet, StyledCell } from "@/lib/sheets"
import { dateToExcelSerial } from "@/lib/sheets"
import { STATUS_LABELS } from "@/lib/status"
import type { DateRange, ProjectDetail } from "./projects"

const money = (minor: number): StyledCell => ({ v: minor / 100, s: "money" })
const day = (date: string): StyledCell => ({ v: dateToExcelSerial(date), s: "date" })
const head = (...labels: Array<string>) => labels.map((v): StyledCell => ({ v, s: "header" }))
const decimal = (minor: number) => (minor / 100).toFixed(2)

function rangeText(range: DateRange): string {
  if (range.from && range.to) return `${range.from} to ${range.to}`
  if (range.from) return `From ${range.from}`
  if (range.to) return `Up to ${range.to}`
  return "All dates"
}

export function projectSheets(
  p: ProjectDetail,
  business: { name: string; gstRegistered: boolean },
  range: DateRange
): Array<Sheet> {
  const f = p.figures!
  const gst = business.gstRegistered
  const summary: Sheet = {
    name: "Summary",
    boldFirstRow: false,
    cols: [34, 18],
    rows: [
      [{ v: p.name, s: "title" }],
      [business.name],
      ["Client", p.customerName ?? "–"],
      ["Status", p.status === "active" ? "Active" : "Closed"],
      ["Dates", rangeText(range)],
      [],
      head("Figure (MVR)", "Amount"),
      [`Invoiced (${gst ? "incl. GST, " : ""}less credit notes)`, money(f.invoiced)],
      ["Payments received", money(f.received)],
      ["Outstanding on open invoices", money(f.outstanding)],
      [`Expenses${gst ? " (incl. GST)" : ""}`, money(f.expenses)],
      [{ v: "Balance (received − expenses)", s: "bold" }, money(f.balance)],
      [],
      [`Sales${gst ? " (excl. GST)" : ""}`, money(f.sales)],
      // Without GST this would only repeat the expenses above.
      ...(gst ? [["Expenses (excl. claimable GST)", money(f.expensesExGst)]] : []),
      [{ v: "Profit (sales − expenses)", s: "bold" }, money(f.profit)],
      ...(p.budget !== null
        ? [
            [],
            ["Budget", money(p.budget)],
            ["Budget left after expenses", money(p.budget - f.expenses)],
          ]
        : []),
    ],
  }
  const invoices: Sheet = {
    name: "Invoices",
    boldFirstRow: false,
    cols: [14, 16, 30, 12, 16, 16],
    rows: [
      head("Date", "Number", "Customer", "Status", "Total (MVR)", "Owed (MVR)"),
      ...p.invoices.map((d) => [
        day(d.issueDate),
        d.number ?? "Draft",
        d.customerName,
        STATUS_LABELS[d.status] ?? d.status,
        money(d.totalMvr),
        money(d.balanceMvr),
      ]),
      ...(p.credits ?? []).map((c) => [
        day(c.issueDate),
        c.number ?? "Draft",
        `Credit note on ${c.invoiceNumber ?? "an invoice"}`,
        "Credit note",
        money(-c.totalMvr),
        null,
      ]),
    ],
  }
  const payments: Sheet = {
    name: "Payments",
    boldFirstRow: false,
    cols: [14, 16, 30, 16, 20, 16],
    rows: [
      head("Date", "Invoice", "Customer", "Method", "Reference", "Amount (MVR)"),
      ...(p.payments ?? []).map((x) => [
        day(x.date),
        x.invoiceNumber ?? "",
        x.customerName,
        methodLabel(x.method),
        x.reference,
        money(x.amountMvr),
      ]),
    ],
  }
  const expenses: Sheet = {
    name: "Expenses",
    boldFirstRow: false,
    cols: [14, 26, 22, 36, 16, ...(gst ? [14] : [])],
    rows: [
      head(
        "Date",
        "Paid to",
        "Category",
        "Description",
        "Amount (MVR)",
        ...(gst ? ["GST (MVR)"] : [])
      ),
      ...p.expenses.map((e) => [
        day(e.date),
        e.vendor,
        e.category,
        e.description,
        money(e.amountMvr),
        ...(gst ? [money(e.gstMvr)] : []),
      ]),
    ],
  }
  const months: Sheet = {
    name: "By month",
    boldFirstRow: false,
    cols: [12, 16, 16, 16, 16],
    rows: [
      head("Month", "In (MVR)", "Out (MVR)", "Net (MVR)", "Balance (MVR)"),
      ...(p.months ?? []).map((m) => [
        m.month,
        money(m.in),
        money(m.out),
        money(m.net),
        money(m.balance),
      ]),
    ],
  }
  return [summary, invoices, payments, expenses, months]
}

/** Every movement of the project as one ledger, oldest first. */
export function projectLedger(p: ProjectDetail): Array<Row> {
  type Entry = { date: string; row: Row }
  const entries: Array<Entry> = [
    ...p.invoices
      .filter((d) => d.status !== "draft" && d.status !== "void")
      .map((d) => ({
        date: d.issueDate,
        row: ["Invoice", d.number ?? "", d.customerName, "", decimal(d.totalMvr), "", ""],
      })),
    ...(p.credits ?? []).map((c) => ({
      date: c.issueDate,
      row: [
        "Credit note",
        c.number ?? "",
        `On ${c.invoiceNumber ?? "an invoice"}`,
        "",
        decimal(-c.totalMvr),
        "",
        "",
      ] as Row,
    })),
    ...(p.payments ?? []).map((x) => ({
      date: x.date,
      row: [
        "Payment",
        x.invoiceNumber ?? "",
        x.customerName,
        x.reference || methodLabel(x.method),
        "",
        decimal(x.amountMvr),
        "",
      ] as Row,
    })),
    ...p.expenses.map((e) => ({
      date: e.date,
      row: ["Expense", e.category, e.vendor, e.description, "", "", decimal(e.amountMvr)] as Row,
    })),
  ]
  entries.sort((a, b) => a.date.localeCompare(b.date))
  return [
    [
      "Date",
      "Type",
      "Number or category",
      "Party",
      "Details",
      "Invoiced (MVR)",
      "Received (MVR)",
      "Spent (MVR)",
    ],
    ...entries.map((e) => [e.date, ...e.row]),
  ]
}
