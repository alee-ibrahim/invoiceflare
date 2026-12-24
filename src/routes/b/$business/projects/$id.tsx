import { Link, createFileRoute, useNavigate } from "@tanstack/react-router"
import { createColumnHelper, tableFeatures, useTable } from "@tanstack/react-table"
import type { ColumnDef, RowData } from "@tanstack/react-table"
import {
  DownloadIcon,
  FilePlusIcon,
  MoreHorizontalIcon,
  PencilIcon,
  ReceiptIcon,
  ScrollTextIcon,
  Trash2Icon,
} from "lucide-react"
import * as React from "react"
import { z } from "zod"
import { DataTable } from "@/components/data-table"
import type { ColumnLayout } from "@/components/data-table"
import { ConfirmDialog, useAction } from "@/components/dialogs"
import { DETAIL_PATHS } from "@/components/document-table"
import { Money } from "@/components/money"
import { Page, PageHeader } from "@/components/page-header"
import { ProjectDialog } from "@/components/project-dialog"
import { RangeFilter } from "@/components/range-filter"
import { StatCard } from "@/components/stat"
import { StatusBadge, ToneBadge } from "@/components/status-badge"
import { TabStrip } from "@/components/tab-strip"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty"
import { Progress } from "@/components/ui/progress"
import { Tabs, TabsContent, TabsTrigger } from "@/components/ui/tabs"
import { deleteProjectFn, getProjectFn } from "@/functions"
import { useAppInfo, useBusiness, useCan } from "@/hooks/use-app-info"
import { dateSchema, methodLabel } from "@/lib/schemas"
import { formatDay, formatMonth } from "@/lib/dates"
import type {
  ProjectDocument,
  ProjectExpense,
  ProjectMonth,
  ProjectPayment,
} from "@/server/projects"

export const Route = createFileRoute("/b/$business/projects/$id")({
  validateSearch: z.object({
    from: dateSchema.optional().catch(undefined),
    to: dateSchema.optional().catch(undefined),
  }),
  loaderDeps: ({ search }) => search,
  loader: ({ deps, params }) =>
    getProjectFn({ data: { business: params.business, id: params.id, ...deps } }),
  head: ({ loaderData }) => ({
    meta: [{ title: `${loaderData?.project.name ?? "Project"} · invoiceflare` }],
  }),
  component: ProjectPage,
})

const features = tableFeatures({})

const none = <span className="text-muted-foreground">–</span>

/* Invoices and quotes */
const docHelper = createColumnHelper<typeof features, ProjectDocument>()
const docColumns = (owed: boolean) =>
  docHelper.columns([
    docHelper.accessor("number", {
      header: "Number",
      cell: (i) => (
        <Link
          from="/b/$business"
          to={DETAIL_PATHS[i.row.original.kind]}
          params={{ id: i.row.original.id }}
          className="block truncate font-medium underline-offset-4 hover:underline"
        >
          {i.getValue() ?? <span className="text-muted-foreground italic">Draft</span>}
        </Link>
      ),
    }),
    docHelper.accessor("customerName", { header: "Customer" }),
    docHelper.accessor("issueDate", { header: "Date", cell: (i) => formatDay(i.getValue()) }),
    docHelper.accessor("status", {
      header: "Status",
      cell: (i) => <StatusBadge status={i.getValue()} />,
    }),
    docHelper.accessor("total", {
      header: "Total",
      cell: (i) => <Money value={i.getValue()} currency={i.row.original.currency} />,
    }),
    ...(owed
      ? [
          docHelper.accessor("balanceMvr", {
            header: "Owed (MVR)",
            cell: (i) => (i.getValue() ? <Money value={i.getValue()} hideCurrency /> : none),
          }),
        ]
      : []),
  ])
const DOC_LAYOUT: Partial<Record<string, ColumnLayout>> = {
  number: { card: "title", className: "w-36" },
  status: { card: "badge", className: "w-28" },
  customerName: { card: "subtitle" },
  issueDate: { card: "meta", className: "w-28" },
  total: { card: "amount", className: "w-36 text-right" },
  balanceMvr: { card: "amount", cardLabel: "Owed", className: "w-32 text-right" },
}

/* Payments */
const payHelper = createColumnHelper<typeof features, ProjectPayment>()
const payColumns = payHelper.columns([
  payHelper.accessor("customerName", { header: "Customer" }),
  payHelper.accessor("date", { header: "Date", cell: (i) => formatDay(i.getValue()) }),
  payHelper.accessor("invoiceNumber", {
    header: "Invoice",
    cell: (i) => (
      <Link
        from="/b/$business"
        to="/b/$business/invoices/$id"
        params={{ id: i.row.original.invoiceId }}
        className="underline-offset-4 hover:underline"
      >
        {i.getValue() ?? "Invoice"}
      </Link>
    ),
  }),
  payHelper.accessor("method", {
    header: "Method",
    cell: (i) => [methodLabel(i.getValue()), i.row.original.reference].filter(Boolean).join(" · "),
  }),
  payHelper.accessor("amountMvr", {
    header: "Amount (MVR)",
    cell: (i) => <Money value={i.getValue()} hideCurrency className="font-medium" />,
  }),
])
const PAY_LAYOUT: Partial<Record<string, ColumnLayout>> = {
  customerName: { card: "title" },
  date: { card: "meta", className: "w-28" },
  invoiceNumber: { card: "subtitle", className: "w-36" },
  method: { card: "meta", className: "w-48" },
  amountMvr: { card: "amount", className: "w-36 text-right" },
}

/* Expenses */
const expHelper = createColumnHelper<typeof features, ProjectExpense>()
const expColumns = expHelper.columns([
  expHelper.accessor("vendor", {
    header: "Paid to",
    cell: (i) => <span className="font-medium">{i.getValue()}</span>,
  }),
  expHelper.accessor("date", { header: "Date", cell: (i) => formatDay(i.getValue()) }),
  expHelper.accessor("category", { header: "Category" }),
  expHelper.accessor("description", {
    header: "Description",
    cell: (i) => i.getValue() || none,
  }),
  expHelper.accessor("amountMvr", {
    header: "Amount (MVR)",
    cell: (i) => <Money value={i.getValue()} hideCurrency className="font-medium" />,
  }),
])
const EXP_LAYOUT: Partial<Record<string, ColumnLayout>> = {
  vendor: { card: "title" },
  date: { card: "meta", className: "w-28" },
  category: { card: "subtitle", className: "w-44" },
  description: { card: "hidden" },
  amountMvr: { card: "amount", className: "w-36 text-right" },
}

/* By month */
const monthHelper = createColumnHelper<typeof features, ProjectMonth>()
const signed = (v: number) => (
  <Money value={v} hideCurrency className={v < 0 ? "text-red-700 dark:text-red-400" : undefined} />
)
const monthColumns = monthHelper.columns([
  monthHelper.accessor("month", {
    header: "Month",
    cell: (i) => <span className="font-medium">{formatMonth(i.getValue())}</span>,
  }),
  monthHelper.accessor("in", {
    header: "In",
    cell: (i) => (i.getValue() ? <Money value={i.getValue()} hideCurrency /> : none),
  }),
  monthHelper.accessor("out", {
    header: "Out",
    cell: (i) => (i.getValue() ? <Money value={i.getValue()} hideCurrency /> : none),
  }),
  monthHelper.accessor("net", { header: "Net", cell: (i) => signed(i.getValue()) }),
  monthHelper.accessor("balance", { header: "Balance", cell: (i) => signed(i.getValue()) }),
])
const MONTH_LAYOUT: Partial<Record<string, ColumnLayout>> = {
  month: { card: "title" },
  in: { card: "meta", cardLabel: "In", className: "w-36 text-right" },
  out: { card: "meta", cardLabel: "Out", className: "w-36 text-right" },
  net: { card: "hidden", className: "w-36 text-right" },
  balance: { card: "amount", cardLabel: "Balance", className: "w-36 text-right" },
}

function List<T extends RowData>({
  rows,
  columns,
  layout,
  label,
  empty,
  wideAt = "4xl",
}: {
  rows: Array<T>
  // oxlint-disable-next-line typescript/no-explicit-any -- column value types differ per column
  columns: Array<ColumnDef<typeof features, T, any>>
  layout: Partial<Record<string, ColumnLayout>>
  label: string
  empty: string
  wideAt?: "3xl" | "4xl" | "5xl"
}) {
  const table = useTable({ features, columns, data: rows })
  return (
    <DataTable
      table={table}
      layout={layout}
      label={label}
      wideAt={wideAt}
      empty={
        <Empty className="border">
          <EmptyHeader>
            <EmptyTitle>Nothing yet</EmptyTitle>
            <EmptyDescription>{empty}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      }
    />
  )
}

function ProjectPage() {
  const { project, customers } = Route.useLoaderData()
  const search = Route.useSearch()
  const business = useBusiness()
  const info = useAppInfo()
  const navigate = useNavigate()
  const canWrite = useCan("projects.write")
  const canDelete = useCan("delete")
  const canCreate = useCan("documents.write")
  const { run } = useAction()
  const [editing, setEditing] = React.useState(false)
  const [confirmDelete, setConfirmDelete] = React.useState(false)
  const f = project.figures
  const range = new URLSearchParams(
    Object.entries({ from: search.from, to: search.to }).filter((e): e is [string, string] =>
      Boolean(e[1])
    )
  ).toString()
  const exportHref = (ext: "xlsx" | "csv") =>
    `/b/${business}/_export/project/${project.id}.${ext}${range ? `?${range}` : ""}`
  const invoiceDocs = React.useMemo(() => docColumns(true), [])
  const quoteDocs = React.useMemo(() => docColumns(false), [])

  return (
    <Page>
      <PageHeader
        eyebrow={
          <Link from="/b/$business" to="/b/$business/projects" className="hover:underline">
            Projects
          </Link>
        }
        title={
          <span className="flex flex-wrap items-center gap-2">
            {project.name}
            {project.status === "active" ? (
              <ToneBadge tone="info">Active</ToneBadge>
            ) : (
              <ToneBadge tone="muted">Closed</ToneBadge>
            )}
          </span>
        }
        description={
          project.customerId ? (
            <Link
              from="/b/$business"
              to="/b/$business/customers/$id"
              params={{ id: project.customerId }}
              className="underline-offset-4 hover:underline"
            >
              {project.customerName}
            </Link>
          ) : (
            "No client"
          )
        }
        actions={
          <>
            {f && (
              <DropdownMenu>
                <DropdownMenuTrigger render={<Button variant="outline" />}>
                  <DownloadIcon />
                  Export
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-44">
                  <DropdownMenuItem render={<a href={exportHref("xlsx")} download />}>
                    Excel workbook
                  </DropdownMenuItem>
                  <DropdownMenuItem render={<a href={exportHref("csv")} download />}>
                    CSV ledger
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            {canWrite && (
              <Button variant="outline" onClick={() => setEditing(true)}>
                <PencilIcon />
                Edit
              </Button>
            )}
            {(canCreate || canDelete) && (
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={<Button variant="outline" size="icon" aria-label="More actions" />}
                >
                  <MoreHorizontalIcon />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-48">
                  {canCreate && (
                    <>
                      <DropdownMenuItem
                        render={
                          <Link
                            from="/b/$business"
                            to="/b/$business/invoices/new"
                            search={{
                              project: project.id,
                              customer: project.customerId ?? undefined,
                            }}
                          />
                        }
                      >
                        <FilePlusIcon />
                        New invoice
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        render={
                          <Link
                            from="/b/$business"
                            to="/b/$business/quotes/new"
                            search={{
                              project: project.id,
                              customer: project.customerId ?? undefined,
                            }}
                          />
                        }
                      >
                        <ScrollTextIcon />
                        New quote
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        render={
                          <Link
                            from="/b/$business"
                            to="/b/$business/expenses"
                            search={{ project: project.id, page: 1 }}
                          />
                        }
                      >
                        <ReceiptIcon />
                        Its expenses
                      </DropdownMenuItem>
                    </>
                  )}
                  {canDelete && (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        variant="destructive"
                        onClick={() => setConfirmDelete(true)}
                      >
                        <Trash2Icon />
                        Delete project
                      </DropdownMenuItem>
                    </>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </>
        }
      />

      {f && (
        <>
          <RangeFilter
            from={search.from}
            to={search.to}
            today={info.today}
            onChange={(r) =>
              void navigate({
                from: "/b/$business",
                to: "/b/$business/projects/$id",
                params: { id: project.id },
                search: r,
              })
            }
          />
          {/* Six tiles: two to a row until there is room for three. */}
          <div className="grid grid-cols-2 gap-2 sm:gap-4 lg:grid-cols-3">
            <StatCard
              label="Balance"
              value={<Money value={f.balance} />}
              tone={f.balance >= 0 ? "good" : "bad"}
            />
            <StatCard label="Received" value={<Money value={f.received} />} />
            <StatCard label="Expenses" value={<Money value={f.expenses} />} />
            <StatCard label="Invoiced" value={<Money value={f.invoiced} />} />
            <StatCard
              label="Outstanding"
              value={<Money value={f.outstanding} />}
              ring={f.outstanding > 0 ? "warning" : undefined}
            />
            <StatCard
              label={f.profit >= 0 ? "Profit" : "Loss"}
              value={<Money value={f.profit} />}
              tone={f.profit >= 0 ? "good" : "bad"}
            />
          </div>
        </>
      )}

      <div className="grid gap-4 sm:gap-6 2xl:grid-cols-[minmax(0,1fr)_20rem]">
        <Tabs defaultValue="invoices" className="min-w-0">
          <TabStrip>
            <TabsTrigger value="invoices">Invoices ({project.invoices.length})</TabsTrigger>
            {project.payments && (
              <TabsTrigger value="payments">Payments ({project.payments.length})</TabsTrigger>
            )}
            <TabsTrigger value="expenses">Expenses ({project.expenses.length})</TabsTrigger>
            <TabsTrigger value="quotes">Quotes ({project.quotes.length})</TabsTrigger>
            {project.months && <TabsTrigger value="months">By month</TabsTrigger>}
          </TabStrip>
          <TabsContent value="invoices" className="mt-4">
            <List
              rows={project.invoices}
              columns={invoiceDocs}
              layout={DOC_LAYOUT}
              label="Invoices"
              wideAt="5xl"
              empty="Put invoices in this project from the Invoices list, an invoice's page, or its editor."
            />
          </TabsContent>
          {project.payments && (
            <TabsContent value="payments" className="mt-4">
              <List
                rows={project.payments}
                columns={payColumns}
                layout={PAY_LAYOUT}
                label="Payments"
                empty="Payments on this project's invoices show here."
              />
            </TabsContent>
          )}
          <TabsContent value="expenses" className="mt-4">
            <List
              rows={project.expenses}
              columns={expColumns}
              layout={EXP_LAYOUT}
              label="Expenses"
              empty="Pick this project when you record an expense, or tick expenses in the list."
            />
          </TabsContent>
          <TabsContent value="quotes" className="mt-4">
            <List
              rows={project.quotes}
              columns={quoteDocs}
              layout={DOC_LAYOUT}
              label="Quotes"
              empty="Quotes for this project show here."
            />
          </TabsContent>
          {project.months && (
            <TabsContent value="months" className="mt-4">
              <List
                rows={project.months}
                columns={monthColumns}
                layout={MONTH_LAYOUT}
                label="By month"
                wideAt="3xl"
                empty="Nothing received or spent in this range."
              />
            </TabsContent>
          )}
        </Tabs>

        <div className="flex min-w-0 flex-col gap-4">
          {project.budget !== null && (
            <Card size="sm">
              <CardHeader>
                <CardTitle>Budget</CardTitle>
                <CardDescription>
                  <Money value={project.budget} />
                </CardDescription>
              </CardHeader>
              {f && (
                <CardContent className="flex flex-col gap-2 text-sm">
                  <Progress
                    value={
                      project.budget > 0
                        ? Math.min(100, Math.round((f.expenses / project.budget) * 100))
                        : 0
                    }
                    aria-label="Budget spent"
                  />
                  <div className="flex justify-between gap-4">
                    <span className="text-muted-foreground">Spent</span>
                    <Money value={f.expenses} />
                  </div>
                  <div className="flex justify-between gap-4 font-medium">
                    <span>{project.budget - f.expenses >= 0 ? "Left" : "Over by"}</span>
                    <Money value={Math.abs(project.budget - f.expenses)} />
                  </div>
                </CardContent>
              )}
            </Card>
          )}
          {project.notes && (
            <Card size="sm">
              <CardHeader>
                <CardTitle>Notes</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-sm whitespace-pre-line">{project.notes}</p>
              </CardContent>
            </Card>
          )}
          {f && (
            <Card size="sm">
              <CardHeader>
                <CardTitle>How it adds up</CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-1 text-xs text-muted-foreground">
                <p>Balance is payments received on its invoices less its expenses, by date paid.</p>
                <p>Outstanding is still owed on its open invoices, and not in the balance.</p>
                <p>
                  Profit is sales less expenses{info.business.gstRegistered && " without GST"}, as
                  in Profit and loss.
                </p>
              </CardContent>
            </Card>
          )}
        </div>
      </div>

      <ProjectDialog
        open={editing}
        onOpenChange={setEditing}
        existing={project}
        customers={customers}
      />
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title="Delete this project?"
        description={`${project.name}. Its invoices, quotes and expenses stay; they just leave the project.`}
        confirm="Delete"
        destructive
        onConfirm={async () => {
          const ok = await run(async () => {
            await deleteProjectFn({ data: { business, id: project.id } })
            return true
          }, "Project deleted")
          if (ok) void navigate({ from: "/b/$business", to: "/b/$business/projects" })
        }}
      />
    </Page>
  )
}
