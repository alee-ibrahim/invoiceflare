import { Link, createFileRoute } from "@tanstack/react-router"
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
import { dashboardFn, homeFn } from "@/functions"
import { useAppInfo, useCan } from "@/hooks/use-app-info"
import { formatDay, formatMonth } from "@/lib/dates"
import { formatAmount } from "@/lib/money"
import { periodLabel } from "@/lib/mira"

export const Route = createFileRoute("/b/$business/")({
  loader: async ({ params }) => {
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
    <Card size="sm" className={tone === "danger" ? "ring-red-500/30" : undefined}>
      <CardHeader>
        <CardDescription>{label}</CardDescription>
        <CardAction>
          <Icon
            className={
              tone === "danger"
                ? "size-4 text-red-600 dark:text-red-400"
                : "size-4 text-muted-foreground"
            }
          />
        </CardAction>
        <CardTitle className="text-xl! font-semibold sm:text-2xl!">
          {to ? (
            <Link from="/b/$business" to={to} className="underline-offset-4 hover:underline">
              {value}
            </Link>
          ) : (
            value
          )}
        </CardTitle>
      </CardHeader>
      {hint && <CardContent className="text-xs text-muted-foreground">{hint}</CardContent>}
    </Card>
  )
}

function MonthChart({
  months,
}: {
  months: Array<{ month: string; sales: number; expenses: number }>
}) {
  const max = Math.max(1, ...months.flatMap((m) => [m.sales, m.expenses]))
  return (
    <figure className="flex flex-col gap-3">
      <div
        className="grid h-48 grid-cols-12 items-end gap-1.5 sm:gap-3"
        role="img"
        aria-label="Sales and expenses for the last twelve months"
      >
        {months.map((m) => (
          <div key={m.month} className="flex h-full min-w-0 items-end justify-center gap-0.5">
            <div
              className="w-1/2 max-w-4 rounded-t-sm bg-primary"
              style={{ height: `${Math.max(1, (m.sales / max) * 100)}%` }}
              title={`${formatMonth(m.month)} sales: MVR ${formatAmount(m.sales)}`}
            />
            <div
              className="w-1/2 max-w-4 rounded-t-sm bg-amber-500/80"
              style={{ height: `${Math.max(1, (m.expenses / max) * 100)}%` }}
              title={`${formatMonth(m.month)} expenses: MVR ${formatAmount(m.expenses)}`}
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
          <span className="size-2.5 rounded-sm bg-primary" /> Sales (excl. GST)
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
            Your name, TIN, address and bank accounts go on every invoice.{" "}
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
          <div className="grid grid-cols-1 gap-4 min-[480px]:grid-cols-2 xl:grid-cols-4">
            <Stat
              label="Owed to you"
              value={<Money value={figures.owed} />}
              hint={`${figures.openCount} open invoice${figures.openCount === 1 ? "" : "s"}`}
              icon={WalletIcon}
              to="/b/$business/invoices"
            />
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
              hint={`Expenses MVR ${formatAmount(figures.expensesThisMonth)}`}
              icon={TrendingUpIcon}
            />
            <Stat
              label={`GST so far, ${periodLabel(figures.gstPeriod)}`}
              value={<Money value={figures.gstNetSoFar} />}
              hint={`Return due by ${formatDay(figures.gstPeriodDue)}`}
              icon={LandmarkIcon}
              to="/b/$business/mira"
            />
          </div>

          <div className="grid gap-4 lg:grid-cols-3">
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
                    figures.quotesOpen ? `MVR ${formatAmount(figures.quotesOpenValue)}` : undefined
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
