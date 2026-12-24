import { Link, createFileRoute, redirect } from "@tanstack/react-router"
import { cn } from "cn"
import {
  AlertTriangleIcon,
  FilePlusIcon,
  FileTextIcon,
  LandmarkIcon,
  ReceiptIcon,
  ScrollTextIcon,
  SettingsIcon,
  TrendingUpIcon,
  WalletIcon,
} from "lucide-react"
import { DocumentTable } from "@/components/document-table"
import { Money } from "@/components/money"
import { Page, PageHeader } from "@/components/page-header"
import { StatCard, StatGrid } from "@/components/stat"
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
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { dashboardFn, homeFn } from "@/functions"
import { useAppInfo, useCan, useGst } from "@/hooks/use-app-info"
import { formatDay, formatMonth, formatShortDay } from "@/lib/dates"
import { formatAmount, formatMoney } from "@/lib/money"
import { periodLabel } from "@/lib/mira"
import type { UnpaidInvoice } from "@/server/reports"

export const Route = createFileRoute("/b/$business/")({
  loader: async ({ params, parentMatchPromise }) => {
    // Quotes-only staff have no dashboard: their start page is the quotes.
    const parent = await parentMatchPromise
    if (parent.loaderData && !parent.loaderData.permissions["records.read"])
      throw redirect({ to: "/b/$business/quotes", params })
    const data = { business: params.business }
    const [home, figures] = await Promise.all([
      homeFn({ data }),
      // Only roles that may see reports get the figures; others see the lists.
      dashboardFn({ data }).catch(() => null),
    ])
    return { home, figures }
  },
  head: () => ({ meta: [{ title: "Dashboard · invoiceflare" }] }),
  component: DashboardPage,
})

function Stat({
  label,
  value,
  hint,
  icon: Icon,
  tone,
  to,
}: {
  label: string
  value: React.ReactNode
  hint?: React.ReactNode
  icon: React.ComponentType<{ className?: string }>
  tone?: "danger" | "default"
  to?: string
}) {
  return (
    <StatCard
      label={label}
      ring={tone === "danger" ? "danger" : undefined}
      large
      action={
        <Icon
          className={
            tone === "danger"
              ? "size-4 text-red-600 dark:text-red-400"
              : "size-4 text-muted-foreground"
          }
        />
      }
      value={
        to ? (
          <Link from="/b/$business" to={to} className="underline-offset-4 hover:underline">
            {value}
          </Link>
        ) : (
          value
        )
      }
      hint={hint}
    />
  )
}

function MonthChart({
  months,
}: {
  months: Array<{ month: string; sales: number; expenses: number }>
}) {
  const gst = useGst()
  const max = Math.max(1, ...months.flatMap((m) => [m.sales, m.expenses]))
  return (
    <figure className="flex flex-col gap-3">
      <div
        className="grid h-36 grid-cols-12 items-end gap-1.5 sm:h-48 sm:gap-3"
        role="img"
        aria-label="Sales and expenses for the last twelve months"
      >
        {months.map((m) => (
          <div key={m.month} className="flex h-full min-w-0 items-end justify-center gap-0.5">
            <div
              className="w-1/2 max-w-4 rounded-t-sm bg-primary"
              style={{ height: `${Math.max(1, (m.sales / max) * 100)}%` }}
              title={`${formatMonth(m.month)} sales: ${formatMoney(m.sales, "MVR")}`}
            />
            <div
              className="w-1/2 max-w-4 rounded-t-sm bg-amber-500/80"
              style={{ height: `${Math.max(1, (m.expenses / max) * 100)}%` }}
              title={`${formatMonth(m.month)} expenses: ${formatMoney(m.expenses, "MVR")}`}
            />
          </div>
        ))}
      </div>
      <div className="grid grid-cols-12 gap-1.5 text-center text-[10px] text-muted-foreground sm:gap-3 sm:text-xs">
        {months.map((m) => (
          <span key={m.month} className="truncate">
            {formatMonth(m.month).slice(0, 3)}
          </span>
        ))}
      </div>
      <figcaption className="flex gap-4 text-xs text-muted-foreground">
        <span className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-sm bg-primary" /> Sales
          {gst && " (excl. GST)"}
        </span>
        <span className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-sm bg-amber-500/80" /> Expenses
        </span>
      </figcaption>
    </figure>
  )
}

function DashboardPage() {
  const { home, figures } = Route.useLoaderData()
  const info = useAppInfo()
  const canSettings = useCan("settings.write")

  return (
    <Page>
      <PageHeader
        title="Dashboard"
        description={`${formatDay(info.today)} · ${info.business.name || "Set up your business to start"}`}
        actions={
          <>
            <Button
              variant="outline"
              nativeButton={false}
              render={<Link from="/b/$business" to="/b/$business/quotes/new" />}
            >
              <ScrollTextIcon />
              New quote
            </Button>
            <Button
              nativeButton={false}
              render={<Link from="/b/$business" to="/b/$business/invoices/new" />}
            >
              <FilePlusIcon />
              New invoice
            </Button>
          </>
        }
      />

      {!info.business.configured && canSettings && (
        <Alert>
          <SettingsIcon />
          <AlertTitle>Add your business details</AlertTitle>
          <AlertDescription>
            Your name, {info.business.gstRegistered && "TIN, "}address and bank accounts go on every
            invoice.{" "}
            <Link
              from="/b/$business"
              to="/b/$business/settings"
              className="font-medium text-foreground underline underline-offset-4"
            >
              Open settings
            </Link>
          </AlertDescription>
        </Alert>
      )}

      {figures && (
        <>
          <div className="grid items-start gap-3 sm:gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
            <ToCollect
              rows={figures.unpaid}
              total={figures.owed}
              count={figures.openCount}
              today={info.today}
            />
            <StatGrid cols={2} stack={!figures.gst}>
              <Stat
                label="Overdue"
                value={<Money value={figures.overdue} />}
                hint={`${figures.overdueCount} invoice${figures.overdueCount === 1 ? "" : "s"} past due`}
                icon={AlertTriangleIcon}
                tone={figures.overdue > 0 ? "danger" : "default"}
              />
              <Stat
                label="Sales this month"
                value={<Money value={figures.salesThisMonth} />}
                hint={`Expenses ${formatMoney(figures.expensesThisMonth, "MVR")}`}
                icon={TrendingUpIcon}
              />
              {figures.gst && (
                <Stat
                  label={`GST so far, ${periodLabel(figures.gst.period)}`}
                  value={<Money value={figures.gst.netSoFar} />}
                  hint={`Return due by ${formatDay(figures.gst.due)}`}
                  icon={LandmarkIcon}
                  to="/b/$business/mira"
                />
              )}
            </StatGrid>
          </div>

          <div className="grid gap-3 sm:gap-4 lg:grid-cols-3">
            <Card className="lg:col-span-2">
              <CardHeader>
                <CardTitle>Sales and expenses</CardTitle>
                <CardDescription>Last twelve months, MVR</CardDescription>
              </CardHeader>
              <CardContent>
                <MonthChart months={figures.months} />
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Needs attention</CardTitle>
                <CardDescription>What is waiting on you or on customers</CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-3 text-sm">
                <AttentionRow
                  icon={FileTextIcon}
                  label="Draft documents"
                  value={figures.draftCount}
                  to="/b/$business/invoices"
                />
                <AttentionRow
                  icon={ScrollTextIcon}
                  label="Quotes awaiting reply"
                  value={figures.quotesOpen}
                  extra={
                    figures.quotesOpen ? formatMoney(figures.quotesOpenValue, "MVR") : undefined
                  }
                  to="/b/$business/quotes"
                />
                <AttentionRow
                  icon={AlertTriangleIcon}
                  label="Overdue invoices"
                  value={figures.overdueCount}
                  to="/b/$business/invoices"
                  danger={figures.overdueCount > 0}
                />
                <AttentionRow
                  icon={ReceiptIcon}
                  label="Record an expense"
                  to="/b/$business/expenses"
                />
              </CardContent>
            </Card>
          </div>
        </>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Recent invoices</CardTitle>
          <CardDescription>The latest six, drafts included</CardDescription>
          <CardAction>
            <Button
              variant="ghost"
              size="sm"
              nativeButton={false}
              render={<Link from="/b/$business" to="/b/$business/invoices" />}
            >
              View all
            </Button>
          </CardAction>
        </CardHeader>
        <CardContent>
          <DocumentTable kind="invoice" rows={home.invoices} compact />
        </CardContent>
      </Card>
    </Page>
  )
}

/** "690,768" when every figure in the table is whole, "690,768.00" otherwise, so the column lines up. */
const owedFigure = (minor: number, whole: boolean) =>
  whole ? formatAmount(minor).replace(/\.00$/, "") : formatAmount(minor)

/**
 * Who owes what, at a glance: one row per issued invoice not yet settled
 * (sent, partly paid or overdue; never drafts, quotes or void), oldest first,
 * in MVR. A real three-column table at every width: it is narrow enough.
 */
function ToCollect({
  rows,
  total,
  count,
  today,
}: {
  rows: Array<UnpaidInvoice>
  total: number
  count: number
  today: string
}) {
  const more = count > rows.length
  const whole = total % 100 === 0 && rows.every((r) => r.balanceMvr % 100 === 0)
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <WalletIcon className="size-4 text-muted-foreground" />
          To collect
        </CardTitle>
        <CardDescription>
          {count === 0
            ? "Every issued invoice is paid."
            : `${count} unpaid invoice${count === 1 ? "" : "s"}, oldest first`}
        </CardDescription>
        {count > 0 && (
          <CardAction>
            <Button
              variant="ghost"
              size="sm"
              nativeButton={false}
              render={
                <Link
                  from="/b/$business"
                  to="/b/$business/invoices"
                  search={{ status: "unpaid", page: 1 }}
                />
              }
            >
              {more ? `View all ${count}` : "View all"}
            </Button>
          </CardAction>
        )}
      </CardHeader>
      {count > 0 && (
        <CardContent>
          <Table className="table-fixed text-[13px] sm:text-sm" aria-label="Unpaid invoices">
            <TableHeader>
              <TableRow>
                <TableHead className="h-8 w-[32%] px-2 sm:w-[38%]">Customer</TableHead>
                <TableHead className="h-8 px-2">Invoice</TableHead>
                <TableHead className="h-8 w-[5.75rem] px-2 text-right sm:w-36">
                  Owed (MVR)
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id} className="relative">
                  <TableCell
                    className="px-2 py-1.5 font-medium whitespace-normal"
                    title={r.customerName}
                  >
                    <span className="line-clamp-2 break-words">{r.customerName}</span>
                  </TableCell>
                  <TableCell className="px-2 py-1.5">
                    <Link
                      from="/b/$business"
                      to="/b/$business/invoices/$id"
                      params={{ id: r.id }}
                      className="figures block truncate underline-offset-4 after:absolute after:inset-0 hover:underline"
                    >
                      {r.number}
                    </Link>
                    <span className="block text-xs text-muted-foreground">
                      {formatShortDay(r.issueDate, today)}
                      {r.status === "partial" && (
                        <span className="block text-amber-700 dark:text-amber-300">
                          partly paid
                        </span>
                      )}
                      {r.status === "overdue" && (
                        <span className="block text-red-700 dark:text-red-300">overdue</span>
                      )}
                    </span>
                  </TableCell>
                  <TableCell
                    className={cn(
                      "figures px-2 py-1.5 text-right font-medium",
                      r.status === "overdue" && "text-red-700 dark:text-red-400"
                    )}
                  >
                    {owedFigure(r.balanceMvr, whole)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
            <TableFooter>
              <TableRow>
                <TableCell className="px-2 py-2 font-semibold">
                  {more ? `Total, all ${count}` : "Total"}
                </TableCell>
                <TableCell className="px-2 py-2" />
                <TableCell className="figures px-2 py-2 text-right font-semibold">
                  {owedFigure(total, whole)}
                </TableCell>
              </TableRow>
            </TableFooter>
          </Table>
        </CardContent>
      )}
    </Card>
  )
}

function AttentionRow({
  icon: Icon,
  label,
  value,
  extra,
  to,
  danger,
}: {
  icon: React.ComponentType<{ className?: string }>
  label: string
  value?: number
  extra?: string
  to: string
  danger?: boolean
}) {
  return (
    <Link
      from="/b/$business"
      to={to}
      className="flex min-h-11 items-center gap-3 rounded-lg border px-3 py-2 transition-colors hover:bg-muted"
    >
      <Icon
        className={
          danger ? "size-4 text-red-600 dark:text-red-400" : "size-4 text-muted-foreground"
        }
      />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {extra && <span className="figures text-xs text-muted-foreground">{extra}</span>}
      {value !== undefined && <span className="figures font-semibold">{value}</span>}
    </Link>
  )
}
