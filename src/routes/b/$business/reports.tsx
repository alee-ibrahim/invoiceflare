import { Link, createFileRoute, useNavigate } from "@tanstack/react-router"
import * as React from "react"
import { z } from "zod"
import { Money } from "@/components/money"
import { Page, PageHeader } from "@/components/page-header"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { StatCard, StatGrid } from "@/components/stat"
import { TabStrip } from "@/components/tab-strip"
import { Tabs, TabsTrigger } from "@/components/ui/tabs"
import { reportFn } from "@/functions"
import { useAppInfo, useGst } from "@/hooks/use-app-info"
import { addMonths, endOfMonth, formatDay, formatMonth, startOfMonth } from "@/lib/dates"
import { formatAmount, formatMoney, formatQuantity } from "@/lib/money"
import { AGING_BUCKETS } from "@/lib/aging"
import { dateSchema } from "@/lib/schemas"

const REPORTS = {
  pl: "Profit and loss",
  aging: "Receivables aging",
  customers: "Sales by customer",
  items: "Sales by item",
  categories: "Expenses by category",
  cash: "Cash in and out",
} as const
type ReportName = keyof typeof REPORTS

export const Route = createFileRoute("/b/$business/reports")({
  validateSearch: z.object({
    report: z
      .enum(Object.keys(REPORTS) as [ReportName, ...Array<ReportName>])
      .default("pl")
      .catch("pl"),
    from: dateSchema.optional().catch(undefined),
    to: dateSchema.optional().catch(undefined),
  }),
  loaderDeps: ({ search }) => search,
  loader: async ({ deps, params, parentMatchPromise }) => {
    const root = (await parentMatchPromise).loaderData!
    const from = deps.from ?? `${root.today.slice(0, 4)}-01-01`
    const to = deps.to ?? root.today
    return {
      result: await reportFn({
        data: { business: params.business, report: deps.report, from, to },
      }),
      from,
      to,
    }
  },
  head: () => ({ meta: [{ title: "Reports · invoiceflare" }] }),
  component: ReportsPage,
})

function presets(today: string) {
  const year = today.slice(0, 4)
  const month = startOfMonth(today)
  const q = Math.floor((Number(today.slice(5, 7)) - 1) / 3)
  const qStart = `${year}-${String(q * 3 + 1).padStart(2, "0")}-01`
  return [
    { label: "This month", from: month, to: today },
    { label: "Last month", from: addMonths(month, -1), to: endOfMonth(addMonths(month, -1)) },
    { label: "This quarter", from: qStart, to: today },
    { label: "This year", from: `${year}-01-01`, to: today },
    { label: "Last year", from: `${Number(year) - 1}-01-01`, to: `${Number(year) - 1}-12-31` },
    { label: "Last 12 months", from: addMonths(month, -11), to: today },
  ]
}

function ReportsPage() {
  const { result, from, to } = Route.useLoaderData()
  const search = Route.useSearch()
  const info = useAppInfo()
  const gst = useGst()
  const navigate = useNavigate()
  const go = (patch: Partial<{ report: ReportName; from: string; to: string }>) =>
    void navigate({
      from: "/b/$business",
      to: "/b/$business/reports",
      search: { report: search.report, from, to, ...patch },
    })
  const options = presets(info.today)
  const current = options.find((p) => p.from === from && p.to === to)?.label ?? ""

  return (
    <Page>
      <PageHeader
        title="Reports"
        description={`All figures in MVR. Sales ${gst ? "exclude GST and " : ""}are net of credit notes.`}
      />
      <Tabs value={search.report} onValueChange={(v: string) => go({ report: v as ReportName })}>
        <TabStrip>
          {(Object.keys(REPORTS) as Array<ReportName>).map((r) => (
            <TabsTrigger key={r} value={r}>
              {REPORTS[r]}
            </TabsTrigger>
          ))}
        </TabStrip>
      </Tabs>
      {search.report !== "aging" && (
        <div className="grid gap-2 sm:flex sm:flex-wrap sm:items-center">
          <NativeSelect
            className="w-full sm:w-48"
            value={current}
            aria-label="Period"
            onChange={(e) => {
              const p = options.find((o) => o.label === e.target.value)
              if (p) go({ from: p.from, to: p.to })
            }}
          >
            <NativeSelectOption value="">Custom range</NativeSelectOption>
            {options.map((p) => (
              <NativeSelectOption key={p.label} value={p.label}>
                {p.label}
              </NativeSelectOption>
            ))}
          </NativeSelect>
          <div className="grid grid-cols-2 gap-2">
            <Input
              type="date"
              aria-label="From"
              value={from}
              onChange={(e) => e.target.value && go({ from: e.target.value })}
            />
            <Input
              type="date"
              aria-label="To"
              value={to}
              onChange={(e) => e.target.value && go({ to: e.target.value })}
            />
          </div>
        </div>
      )}
      <ReportBody result={result} from={from} to={to} />
    </Page>
  )
}

type Result = Awaited<ReturnType<typeof reportFn>>

function Table({
  head,
  rows,
  foot,
  align,
}: {
  head: Array<string>
  rows: Array<Array<React.ReactNode>>
  foot?: Array<React.ReactNode>
  align: Array<"l" | "r">
}) {
  if (!rows.length) return <p className="text-sm text-muted-foreground">Nothing in this range.</p>
  return (
    <>
      <div className="hidden overflow-hidden rounded-lg border @3xl:block">
        <table className="w-full table-fixed text-sm">
          <thead className="bg-muted/50 text-xs text-muted-foreground">
            <tr>
              {head.map((h, i) => (
                <th
                  key={h}
                  className={`px-3 py-2 font-medium ${align[i] === "r" ? "w-36 text-right" : "text-left"}`}
                >
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="figures">
            {rows.map((r, i) => (
              <tr key={i} className="border-t">
                {r.map((c, j) => (
                  <td
                    key={j}
                    className={`truncate px-3 py-2 ${align[j] === "r" ? "text-right" : ""}`}
                  >
                    {c}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
          {foot && (
            <tfoot className="figures border-t bg-muted/40 font-semibold">
              <tr>
                {foot.map((c, j) => (
                  <td key={j} className={`px-3 py-2 ${align[j] === "r" ? "text-right" : ""}`}>
                    {c}
                  </td>
                ))}
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      <ul className="flex flex-col gap-2 @3xl:hidden">
        {[...rows, ...(foot ? [foot] : [])].map((r, i) => (
          <li
            key={i}
            className={`rounded-lg border p-3 text-sm ${foot && i === rows.length ? "bg-muted/40 font-semibold" : ""}`}
          >
            <div className="mb-1 truncate font-medium">{r[0]}</div>
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1">
              {r.slice(1).map((c, j) => (
                <React.Fragment key={j}>
                  <dt className="text-muted-foreground">{head[j + 1]}</dt>
                  <dd className="figures truncate text-right">{c}</dd>
                </React.Fragment>
              ))}
            </dl>
          </li>
        ))}
      </ul>
    </>
  )
}

const m = (v: number) => formatAmount(v)

function ReportBody({ result, from, to }: { result: Result; from: string; to: string }) {
  const gst = useGst()
  const range = `${formatDay(from)} to ${formatDay(to)}`
  switch (result.report) {
    case "pl": {
      const d = result.data
      return (
        <div className="flex flex-col gap-3 sm:gap-4">
          <StatGrid>
            <Figure label={gst ? "Sales (excl. GST)" : "Sales"} value={d.sales} />
            <Figure
              label={gst ? "Expenses (excl. claimable GST)" : "Expenses"}
              value={d.expenses}
            />
            <Figure
              label={d.profit >= 0 ? "Profit" : "Loss"}
              value={d.profit}
              tone={d.profit >= 0 ? "good" : "bad"}
            />
          </StatGrid>
          <Card>
            <CardHeader>
              <CardTitle>By month</CardTitle>
              <CardDescription>{range}</CardDescription>
            </CardHeader>
            <CardContent className="@container">
              <Table
                head={["Month", "Sales", "Expenses", "Profit"]}
                align={["l", "r", "r", "r"]}
                rows={d.months.map((x) => [
                  formatMonth(x.month),
                  m(x.sales),
                  m(x.expenses),
                  m(x.profit),
                ])}
                foot={["Total", m(d.sales), m(d.expenses), m(d.profit)]}
              />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Expenses by category</CardTitle>
            </CardHeader>
            <CardContent className="@container">
              <Table
                head={["Category", "Amount"]}
                align={["l", "r"]}
                rows={d.byCategory.map((c) => [c.category, m(c.amount)])}
              />
            </CardContent>
          </Card>
        </div>
      )
    }
    case "aging": {
      const d = result.data
      const labels = {
        current: "Not yet due",
        "1-30": "1–30 days",
        "31-60": "31–60",
        "61-90": "61–90",
        "90+": "Over 90",
      }
      return (
        <Card>
          <CardHeader>
            <CardTitle>Who owes what, by how late</CardTitle>
            <CardDescription>
              Open invoices today, in MVR. Total owed {formatMoney(d.total, "MVR")}.
            </CardDescription>
          </CardHeader>
          <CardContent className="@container">
            <Table
              head={["Customer", ...AGING_BUCKETS.map((b) => labels[b]), "Total"]}
              align={["l", "r", "r", "r", "r", "r", "r"]}
              rows={d.rows.map((r) => [
                <Link
                  key="c"
                  from="/b/$business"
                  to="/b/$business/customers/$id"
                  params={{ id: r.customerId }}
                  className="underline-offset-4 hover:underline"
                >
                  {r.customerName}
                </Link>,
                ...AGING_BUCKETS.map((b) => (r.buckets[b] ? m(r.buckets[b]) : "–")),
                m(r.total),
              ])}
              foot={["Total", ...AGING_BUCKETS.map((b) => m(d.totals[b])), m(d.total)]}
            />
          </CardContent>
        </Card>
      )
    }
    case "customers":
      return (
        <Card>
          <CardHeader>
            <CardTitle>Sales by customer</CardTitle>
            <CardDescription>{range}</CardDescription>
          </CardHeader>
          <CardContent className="@container">
            <Table
              head={["Customer", "Invoices", "Sales", ...(gst ? ["GST"] : [])]}
              align={["l", "r", "r", "r"]}
              rows={result.data.map((r) => [
                r.customerName,
                r.invoices,
                m(r.value),
                ...(gst ? [m(r.tax)] : []),
              ])}
              foot={[
                "Total",
                result.data.reduce((s, r) => s + r.invoices, 0),
                m(result.data.reduce((s, r) => s + r.value, 0)),
                ...(gst ? [m(result.data.reduce((s, r) => s + r.tax, 0))] : []),
              ]}
            />
          </CardContent>
        </Card>
      )
    case "items":
      return (
        <Card>
          <CardHeader>
            <CardTitle>Sales by item</CardTitle>
            <CardDescription>
              {range}. Lines picked from the product list group by product; the rest by the first
              line of their description and unit.
            </CardDescription>
          </CardHeader>
          <CardContent className="@container">
            <Table
              head={["Item", "Unit", "Quantity", "Sales"]}
              align={["l", "l", "r", "r"]}
              rows={result.data.map((r) => [
                r.code ? `${r.item} (${r.code})` : r.item,
                r.unit || "–",
                formatQuantity(r.quantity),
                m(r.value),
              ])}
            />
          </CardContent>
        </Card>
      )
    case "categories":
      return (
        <Card>
          <CardHeader>
            <CardTitle>Expenses by category</CardTitle>
            <CardDescription>
              {range}
              {gst && ", including GST"}
            </CardDescription>
          </CardHeader>
          <CardContent className="@container">
            <Table
              head={["Category", "Count", "Amount", ...(gst ? ["GST"] : [])]}
              align={["l", "r", "r", "r"]}
              rows={result.data.map((r) => [
                r.category,
                r.count,
                m(r.amount),
                ...(gst ? [m(r.gst)] : []),
              ])}
              foot={[
                "Total",
                result.data.reduce((s, r) => s + r.count, 0),
                m(result.data.reduce((s, r) => s + r.amount, 0)),
                ...(gst ? [m(result.data.reduce((s, r) => s + r.gst, 0))] : []),
              ]}
            />
          </CardContent>
        </Card>
      )
    case "cash": {
      const d = result.data
      return (
        <div className="flex flex-col gap-3 sm:gap-4">
          <StatGrid>
            <Figure label="Money in (payments)" value={d.in} />
            <Figure label="Money out (expenses)" value={d.out} />
            <Figure label="Net" value={d.in - d.out} tone={d.in >= d.out ? "good" : "bad"} />
          </StatGrid>
          <Card>
            <CardHeader>
              <CardTitle>By month</CardTitle>
              <CardDescription>{range}</CardDescription>
            </CardHeader>
            <CardContent className="@container">
              <Table
                head={["Month", "In", "Out", "Net"]}
                align={["l", "r", "r", "r"]}
                rows={d.months.map((x) => [formatMonth(x.month), m(x.in), m(x.out), m(x.net)])}
                foot={["Total", m(d.in), m(d.out), m(d.in - d.out)]}
              />
            </CardContent>
          </Card>
        </div>
      )
    }
  }
}

function Figure({ label, value, tone }: { label: string; value: number; tone?: "good" | "bad" }) {
  return <StatCard label={label} value={<Money value={value} />} tone={tone} />
}
