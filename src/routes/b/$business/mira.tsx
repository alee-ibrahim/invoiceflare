import { createFileRoute, useNavigate } from "@tanstack/react-router"
import {
  AlertTriangleIcon,
  DownloadIcon,
  ExternalLinkIcon,
  FileSpreadsheetIcon,
} from "lucide-react"
import * as React from "react"
import { z } from "zod"
import { Money } from "@/components/money"
import { Page, PageHeader } from "@/components/page-header"
import { ToneBadge } from "@/components/status-badge"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { gstReturnFn, incomeTaxFn } from "@/functions"
import { useAppInfo } from "@/hooks/use-app-info"
import { daysBetween, formatDay } from "@/lib/dates"
import { formatAmount, formatRate } from "@/lib/money"
import {
  SECTOR_FORMS,
  companyIncomeTaxEstimate,
  isPeriodId,
  periodLabel,
  periodOf,
  recentPeriods,
} from "@/lib/mira"

export const Route = createFileRoute("/b/$business/mira")({
  validateSearch: z.object({ period: z.string().refine(isPeriodId).optional().catch(undefined) }),
  loaderDeps: ({ search }) => ({ period: search.period }),
  loader: async ({ deps, params, parentMatchPromise }) => {
    const root = (await parentMatchPromise).loaderData!
    const period = deps.period ?? periodOf(root.today, root.business.filingPeriod)
    const year = Number(period.slice(0, 4))
    const [gst, income] = await Promise.all([
      gstReturnFn({ data: { business: params.business, period } }),
      incomeTaxFn({ data: { business: params.business, year } }),
    ])
    return { ...gst, income }
  },
  head: () => ({ meta: [{ title: "MIRA GST · invoiceflare" }] }),
  component: MiraPage,
})

function Line({
  box,
  label,
  value,
  tax,
  strong,
  hint,
}: {
  box: string
  label: React.ReactNode
  value?: number | null
  tax?: number | null
  strong?: boolean
  hint?: string
}) {
  return (
    <div
      className={`grid grid-cols-[2.25rem_minmax(0,1fr)] gap-x-3 gap-y-1 border-t py-2.5 sm:grid-cols-[2.25rem_minmax(0,1fr)_10rem_10rem] ${strong ? "font-semibold" : ""}`}
    >
      <span className="text-xs text-muted-foreground tabular-nums sm:text-sm">{box}</span>
      <span className="min-w-0">
        {label}
        {hint && <span className="block text-xs font-normal text-muted-foreground">{hint}</span>}
      </span>
      <span className="col-start-2 text-left sm:col-start-auto sm:text-right">
        {value !== undefined && value !== null && (
          <>
            <span className="mr-2 text-xs text-muted-foreground sm:hidden">Value</span>
            <Money value={value} hideCurrency />
          </>
        )}
      </span>
      <span className="col-start-2 text-left sm:col-start-auto sm:text-right">
        {tax !== undefined && tax !== null && (
          <>
            <span className="mr-2 text-xs text-muted-foreground sm:hidden">GST</span>
            <Money value={tax} hideCurrency />
          </>
        )}
      </span>
    </div>
  )
}

function MiraPage() {
  const { ret, business, income } = Route.useLoaderData()
  const info = useAppInfo()
  const navigate = useNavigate()
  const f = ret.figures
  const form = SECTOR_FORMS[business.gstSector]
  const periods = recentPeriods(info.today, business.filingPeriod, 12)
  if (!periods.includes(ret.period)) periods.push(ret.period)
  const daysLeft = daysBetween(info.today, ret.dueDate)
  const closed = ret.end < info.today
  const base = `/b/${info.business.slug}/_export/gst/${ret.period}`

  return (
    <Page>
      <PageHeader
        title="MIRA GST return"
        description={`${form.form}, ${form.name}. Filed ${business.filingPeriod}, in ${form.currency}.`}
        actions={
          <>
            <NativeSelect
              className="w-full sm:w-64"
              value={ret.period}
              aria-label="Taxable period"
              onChange={(e) =>
                void navigate({
                  from: "/b/$business",
                  to: "/b/$business/mira",
                  search: { period: e.target.value },
                })
              }
            >
              {periods.map((p) => (
                <NativeSelectOption key={p} value={p}>
                  {periodLabel(p)}
                </NativeSelectOption>
              ))}
            </NativeSelect>
            <Button nativeButton={false} render={<a href={`${base}/return.xlsx`} />}>
              <FileSpreadsheetIcon />
              Download XLSX
            </Button>
          </>
        }
      />

      {!business.tin && (
        <Alert>
          <AlertTriangleIcon />
          <AlertTitle>No TIN in settings</AlertTitle>
          <AlertDescription>
            Add your TIN so it appears on the return and on every tax invoice.
          </AlertDescription>
        </Alert>
      )}
      {business.gstSector === "tourism" && (
        <Alert>
          <AlertTriangleIcon />
          <AlertTitle>Tourism sector returns are filed in USD</AlertTitle>
          <AlertDescription>
            The figures below are in MVR. Convert them at the MMA rate for the return, or file USD
            sales from your USD invoices.
          </AlertDescription>
        </Alert>
      )}

      <div className="grid gap-4 sm:grid-cols-3">
        <Card size="sm">
          <CardHeader>
            <CardDescription>Output tax</CardDescription>
            <CardTitle className="text-xl! font-semibold">
              <Money value={f.outputTax} />
            </CardTitle>
          </CardHeader>
        </Card>
        <Card size="sm">
          <CardHeader>
            <CardDescription>Input tax claimable</CardDescription>
            <CardTitle className="text-xl! font-semibold">
              <Money value={f.inputTaxClaimable} />
            </CardTitle>
          </CardHeader>
        </Card>
        <Card
          size="sm"
          className={f.netPayable > 0 && closed && daysLeft < 7 ? "ring-amber-500/40" : undefined}
        >
          <CardHeader>
            <CardDescription>
              {f.netPayable >= 0 ? "Net GST payable" : "Excess input tax"}
            </CardDescription>
            <CardAction>
              {closed ? (
                daysLeft < 0 ? (
                  <ToneBadge tone="danger">Was due {formatDay(ret.dueDate)}</ToneBadge>
                ) : (
                  <ToneBadge tone={daysLeft < 7 ? "warning" : "info"}>
                    Due {formatDay(ret.dueDate)}
                  </ToneBadge>
                )
              ) : (
                <ToneBadge tone="neutral">Period open</ToneBadge>
              )}
            </CardAction>
            <CardTitle className="text-xl! font-semibold">
              <Money value={Math.abs(f.netPayable)} />
            </CardTitle>
          </CardHeader>
        </Card>
      </div>

      <Tabs defaultValue="return">
        <TabsList>
          <TabsTrigger value="return">Return</TabsTrigger>
          <TabsTrigger value="sales">Sales ({ret.sales.length})</TabsTrigger>
          <TabsTrigger value="purchases">Purchases ({ret.purchases.length})</TabsTrigger>
          <TabsTrigger value="income">Income tax</TabsTrigger>
        </TabsList>

        <TabsContent value="return" className="mt-4">
          <Card>
            <CardHeader>
              <CardTitle>{periodLabel(ret.period)}</CardTitle>
              <CardDescription>
                {formatDay(ret.start)} to {formatDay(ret.end)} · MVR · TIN{" "}
                {business.tin || "not set"}
              </CardDescription>
            </CardHeader>
            <CardContent className="text-sm">
              <div className="hidden grid-cols-[2.25rem_minmax(0,1fr)_10rem_10rem] gap-x-3 pb-2 text-xs font-medium text-muted-foreground sm:grid">
                <span>Line</span>
                <span>Supplies</span>
                <span className="text-right">Value excl. GST</span>
                <span className="text-right">GST</span>
              </div>
              {f.standardRated.length === 0 && (
                <Line box="1" label="Standard-rated supplies" value={0} tax={0} />
              )}
              {f.standardRated.map((l, i) => (
                <Line
                  key={l.taxRate}
                  box={`1${f.standardRated.length > 1 ? String.fromCharCode(97 + i) : ""}`}
                  label={`Standard-rated supplies at ${formatRate(l.taxRate)}`}
                  value={l.value}
                  tax={l.tax}
                />
              ))}
              <Line
                box="2"
                label="Zero-rated supplies"
                value={f.zeroRated}
                hint="Exports and other zero-rated goods and services"
              />
              <Line box="3" label="Exempt supplies" value={f.exempt} />
              <Line box="4" label="Out-of-scope supplies" value={f.outOfScope} />
              <Line box="5" label="Total supplies" value={f.totalSupplies} strong />
              <Line box="6" label="Output tax" tax={f.outputTax} strong />
              <Line
                box="7"
                label="Input tax claimable"
                value={f.purchasesValue}
                tax={f.inputTaxClaimable}
                hint="From expenses with a tax invoice, marked claimable. Attach the Input Tax Statement."
              />
              <Line
                box="8"
                label={
                  f.netPayable >= 0
                    ? "Net GST payable"
                    : "Excess input tax (carried forward or refundable)"
                }
                tax={f.netPayable}
                strong
              />
              <p className="mt-4 text-xs text-muted-foreground">
                Credit notes issued in the period are already netted into the lines above (value MVR{" "}
                {formatAmount(f.creditNotesValue)}, GST MVR {formatAmount(f.creditNotesTax)}). GST
                paid that is not claimable: MVR {formatAmount(f.inputTaxNotClaimed)}. Line numbers
                here are this app's; match them to the boxes on the current {form.form} form when
                you file on MIRAconnect.
              </p>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="sales" className="mt-4">
          <ScheduleCard
            title="Sales schedule (output tax)"
            description="Every tax invoice and credit note issued in the period, in MVR."
            csv={`${base}/sales.csv`}
            xlsx={`${base}/sales.xlsx`}
            head={["Date", "Number", "Customer", "TIN", "Value", "GST"]}
            rows={ret.sales.map((s) => [
              formatDay(s.date),
              s.number,
              s.customerName,
              s.customerTin || "–",
              formatAmount(s.valueMvr),
              formatAmount(s.gstMvr),
            ])}
          />
        </TabsContent>
        <TabsContent value="purchases" className="mt-4">
          <ScheduleCard
            title="Purchase schedule (input tax)"
            description="Expenses in the period. Struck-through GST is not claimed."
            csv={`${base}/purchases.csv`}
            xlsx={`${base}/purchases.xlsx`}
            head={["Date", "Bill", "Supplier", "TIN", "Total", "GST"]}
            rows={ret.purchases.map((p) => [
              formatDay(p.date),
              p.billNumber || "–",
              p.vendor,
              p.vendorTin || "–",
              formatAmount(p.totalMvr),
              p.claimable ? (
                formatAmount(p.gstMvr)
              ) : (
                <s key="s" className="text-muted-foreground">
                  {formatAmount(p.gstMvr)}
                </s>
              ),
            ])}
          />
        </TabsContent>
        <TabsContent value="income" className="mt-4">
          <Card>
            <CardHeader>
              <CardTitle>Income tax summary, {income.year}</CardTitle>
              <CardDescription>
                For the annual return (MIRA 604) and interim returns (MIRA 603). An estimate, not a
                computation.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-2 text-sm sm:max-w-lg">
              <SummaryRow
                label="Revenue (sales excl. GST, less credit notes)"
                value={income.revenue}
              />
              <SummaryRow label="Expenses (excl. claimable GST)" value={-income.expenses} />
              <SummaryRow label="Accounting profit" value={income.profit} strong />
              <SummaryRow
                label="Company rate estimate: 0% on the first MVR 500,000, 15% above"
                value={companyIncomeTaxEstimate(income.profit)}
              />
              <p className="mt-2 text-xs text-muted-foreground">
                Sole traders pay the individual rates (0% up to MVR 720,000 a year, then rising).
                Taxable income allows adjustments this app does not make: depreciation, disallowed
                expenses, losses carried forward.
              </p>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      <Card size="sm">
        <CardHeader>
          <CardTitle>Rules used</CardTitle>
          <CardDescription>
            GST 8% general and 17% tourism (from 1 Jul 2025); returns and payment due by the 28th of
            the month after the period; quarterly filing when monthly supplies average under MVR 1
            million.
          </CardDescription>
          <CardAction>
            <Button
              variant="ghost"
              size="sm"
              nativeButton={false}
              render={
                <a
                  href="https://www.mira.gov.mv/Pages/View/gstreturn"
                  target="_blank"
                  rel="noreferrer"
                />
              }
            >
              mira.gov.mv
              <ExternalLinkIcon />
            </Button>
          </CardAction>
        </CardHeader>
      </Card>
    </Page>
  )
}

function SummaryRow({ label, value, strong }: { label: string; value: number; strong?: boolean }) {
  return (
    <div
      className={`flex items-center justify-between gap-4 border-t pt-2 ${strong ? "font-semibold" : ""}`}
    >
      <span className="text-muted-foreground">{label}</span>
      <Money value={value} />
    </div>
  )
}

function ScheduleCard({
  title,
  description,
  csv,
  xlsx,
  head,
  rows,
}: {
  title: string
  description: string
  csv: string
  xlsx: string
  head: Array<string>
  rows: Array<Array<React.ReactNode>>
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
        <CardAction className="flex gap-2">
          <Button variant="outline" size="sm" nativeButton={false} render={<a href={csv} />}>
            <DownloadIcon />
            CSV
          </Button>
          <Button variant="outline" size="sm" nativeButton={false} render={<a href={xlsx} />}>
            <DownloadIcon />
            XLSX
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="@container">
        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing in this period.</p>
        ) : (
          <>
            <div className="hidden overflow-hidden rounded-lg border @3xl:block">
              <table className="w-full table-fixed text-sm">
                <thead className="bg-muted/50 text-xs text-muted-foreground">
                  <tr>
                    {head.map((h, i) => (
                      <th
                        key={h}
                        className={`px-3 py-2 font-medium ${i >= 4 ? "w-32 text-right" : i === 2 ? "text-left" : "w-36 text-left"}`}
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
                        <td key={j} className={`truncate px-3 py-2 ${j >= 4 ? "text-right" : ""}`}>
                          {c}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <ul className="flex flex-col gap-2 @3xl:hidden">
              {rows.map((r, i) => (
                <li key={i} className="rounded-lg border p-3 text-sm">
                  <div className="flex justify-between gap-2 font-medium">
                    <span className="truncate">{r[2]}</span>
                    <span className="figures">{r[4]}</span>
                  </div>
                  <div className="flex justify-between gap-2 text-xs text-muted-foreground">
                    <span className="truncate">
                      {r[0]} · {r[1]} · TIN {r[3]}
                    </span>
                    <span className="figures">GST {r[5]}</span>
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
      </CardContent>
    </Card>
  )
}
