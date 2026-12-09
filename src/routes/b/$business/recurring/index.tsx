import { Link, createFileRoute } from "@tanstack/react-router"
import { createColumnHelper, tableFeatures, useTable } from "@tanstack/react-table"
import { PlayIcon, PlusIcon, RepeatIcon } from "lucide-react"
import { DataTable } from "@/components/data-table"
import type { ColumnLayout } from "@/components/data-table"
import { useAction } from "@/components/dialogs"
import { Money } from "@/components/money"
import { Page, PageHeader } from "@/components/page-header"
import { ToneBadge } from "@/components/status-badge"
import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { listRecurringFn, runDailyFn } from "@/functions"
import { useCan } from "@/hooks/use-app-info"
import { formatDay } from "@/lib/dates"
import { describeSchedule } from "@/lib/schedule"
import type { RecurringSummary } from "@/server/recurring"

export const Route = createFileRoute("/b/$business/recurring/")({
  loader: ({ params }) => listRecurringFn({ data: { business: params.business } }),
  head: () => ({ meta: [{ title: "Recurring · invoiceflare" }] }),
  component: RecurringPage,
})

const KIND_LABEL = { invoice: "Invoice", quote: "Quote", expense: "Expense" } as const

const features = tableFeatures({})
const helper = createColumnHelper<typeof features, RecurringSummary>()
const columns = helper.columns([
  helper.accessor("name", {
    header: "Schedule",
    cell: (i) => (
      <Link
        from="/b/$business"
        to="/b/$business/recurring/$id"
        params={{ id: i.row.original.id }}
        className="block truncate font-medium underline-offset-4 hover:underline"
      >
        {i.getValue()}
      </Link>
    ),
  }),
  helper.accessor("kind", { header: "Creates", cell: (i) => KIND_LABEL[i.getValue()] }),
  helper.accessor("party", {
    header: "For",
    cell: (i) => <span className="truncate">{i.getValue()}</span>,
  }),
  helper.accessor("frequency", {
    header: "Repeats",
    cell: (i) => describeSchedule(i.getValue(), i.row.original.every),
  }),
  helper.accessor("nextDate", {
    header: "Next",
    cell: (i) =>
      i.getValue() ? formatDay(i.getValue()) : <span className="text-muted-foreground">–</span>,
  }),
  helper.accessor("active", {
    header: "Status",
    cell: (i) =>
      i.row.original.lastError ? (
        <ToneBadge tone="danger">Failing</ToneBadge>
      ) : i.getValue() ? (
        <ToneBadge tone="success">
          {i.row.original.kind !== "expense" && i.row.original.action === "send"
            ? "Auto-send"
            : "Active"}
        </ToneBadge>
      ) : (
        <ToneBadge tone="muted">Paused</ToneBadge>
      ),
  }),
  helper.accessor("amount", {
    header: "Each time",
    cell: (i) => <Money value={i.getValue()} currency={i.row.original.currency} />,
  }),
])
const LAYOUT: Partial<Record<string, ColumnLayout>> = {
  name: { card: "title" },
  active: { card: "badge", className: "w-28" },
  kind: { card: "meta", className: "w-24" },
  party: { card: "subtitle" },
  frequency: { card: "meta", className: "w-36" },
  nextDate: { card: "meta", cardLabel: "next", className: "w-32" },
  amount: { card: "amount", className: "w-40 text-right" },
}

function RecurringPage() {
  const rows = Route.useLoaderData()
  const canWrite = useCan("recurring.write")
  const canRun = useCan("settings.write")
  const { run, busy } = useAction()
  const table = useTable({ features, columns, data: rows, getRowId: (r) => r.id })
  return (
    <Page>
      <PageHeader
        title="Recurring"
        description="Invoices, quotes and expenses made for you by the daily run (06:07 Malé time)."
        actions={
          <>
            {canRun && (
              <Button
                variant="outline"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    const r = await runDailyFn()
                    return r
                  }, "Daily run finished")
                }
              >
                <PlayIcon />
                Run now
              </Button>
            )}
            {canWrite && (
              <Button
                nativeButton={false}
                render={<Link from="/b/$business" to="/b/$business/recurring/new" />}
              >
                <PlusIcon />
                New schedule
              </Button>
            )}
          </>
        }
      />
      <DataTable
        table={table}
        layout={LAYOUT}
        label="Recurring schedules"
        wideAt="5xl"
        empty={
          <Empty className="border">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <RepeatIcon />
              </EmptyMedia>
              <EmptyTitle>No schedules yet</EmptyTitle>
              <EmptyDescription>
                Monthly retainers, rent, subscriptions: set them up once and they appear on their
                own.
              </EmptyDescription>
            </EmptyHeader>
            {canWrite && (
              <EmptyContent>
                <Button
                  nativeButton={false}
                  render={<Link from="/b/$business" to="/b/$business/recurring/new" />}
                >
                  <PlusIcon />
                  New schedule
                </Button>
              </EmptyContent>
            )}
          </Empty>
        }
      />
    </Page>
  )
}
