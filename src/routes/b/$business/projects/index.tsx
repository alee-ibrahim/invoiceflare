import { Link, createFileRoute, useNavigate } from "@tanstack/react-router"
import { createColumnHelper, tableFeatures, useTable } from "@tanstack/react-table"
import { FolderKanbanIcon, FolderPlusIcon, SearchIcon } from "lucide-react"
import * as React from "react"
import { DataTable } from "@/components/data-table"
import type { ColumnLayout } from "@/components/data-table"
import { Money } from "@/components/money"
import { Page, PageHeader } from "@/components/page-header"
import { ProjectDialog } from "@/components/project-dialog"
import { RangeFilter } from "@/components/range-filter"
import { StatCard, StatGrid } from "@/components/stat"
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
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { customerOptionsFn, listProjectsFn } from "@/functions"
import { useAppInfo, useCan } from "@/hooks/use-app-info"
import type { ProjectsSearch } from "@/lib/schemas"
import { projectsSearchSchema } from "@/lib/schemas"
import type { ProjectSummary } from "@/server/projects"

export const Route = createFileRoute("/b/$business/projects/")({
  validateSearch: projectsSearchSchema,
  loaderDeps: ({ search }) => search,
  loader: async ({ deps, params }) => {
    const [list, customers] = await Promise.all([
      listProjectsFn({ data: { ...deps, business: params.business } }),
      customerOptionsFn({ data: { business: params.business } }),
    ])
    return { list, customers }
  },
  head: () => ({ meta: [{ title: "Projects · invoiceflare" }] }),
  component: ProjectsPage,
})

const features = tableFeatures({})
const helper = createColumnHelper<typeof features, ProjectSummary>()

const nameColumn = helper.accessor("name", {
  header: "Project",
  cell: (i) => (
    <Link
      from="/b/$business"
      to="/b/$business/projects/$id"
      params={{ id: i.row.original.id }}
      className="block truncate font-medium underline-offset-4 hover:underline"
    >
      {i.getValue()}
    </Link>
  ),
})
const clientColumn = helper.accessor("customerName", {
  header: "Client",
  cell: (i) => i.getValue() ?? <span className="text-muted-foreground">No client</span>,
})
const statusColumn = helper.accessor("status", {
  header: "Status",
  cell: (i) =>
    i.getValue() === "active" ? (
      <ToneBadge tone="info">Active</ToneBadge>
    ) : (
      <ToneBadge tone="muted">Closed</ToneBadge>
    ),
})
const figure = (key: "invoiced" | "received" | "expenses" | "outstanding", header: string) =>
  helper.accessor((p) => p.figures?.[key] ?? 0, {
    id: key,
    header,
    cell: (i) =>
      i.getValue() ? (
        <Money value={i.getValue()} hideCurrency />
      ) : (
        <span className="text-muted-foreground">–</span>
      ),
  })

const MONEY_COLUMNS = helper.columns([
  nameColumn,
  clientColumn,
  statusColumn,
  figure("invoiced", "Invoiced"),
  figure("received", "Received"),
  figure("expenses", "Expenses"),
  helper.accessor((p) => p.figures?.balance ?? 0, {
    id: "balance",
    header: "Balance",
    cell: (i) => (
      <Money
        value={i.getValue()}
        hideCurrency
        className={i.getValue() < 0 ? "font-medium text-red-700 dark:text-red-400" : "font-medium"}
      />
    ),
  }),
  figure("outstanding", "Outstanding"),
])

const PLAIN_COLUMNS = helper.columns([
  nameColumn,
  clientColumn,
  statusColumn,
  helper.accessor("invoiceCount", { header: "Invoices" }),
  helper.accessor("expenseCount", { header: "Expenses" }),
])

const LAYOUT: Partial<Record<string, ColumnLayout>> = {
  name: { card: "title" },
  status: { card: "badge", className: "w-24" },
  customerName: { card: "subtitle", className: "w-44" },
  invoiced: { card: "hidden", className: "w-32 text-right" },
  received: { card: "meta", cardLabel: "In", className: "w-32 text-right" },
  expenses: { card: "meta", cardLabel: "Out", className: "w-32 text-right" },
  balance: { card: "amount", className: "w-32 text-right" },
  outstanding: { card: "amount", cardLabel: "Owed", className: "w-32 text-right" },
  invoiceCount: { card: "meta", cardLabel: "Invoices", className: "w-24 text-right" },
  expenseCount: { card: "meta", cardLabel: "Expenses", className: "w-24 text-right" },
}

function ProjectsPage() {
  const { list, customers } = Route.useLoaderData()
  const search = Route.useSearch()
  const info = useAppInfo()
  const navigate = useNavigate()
  const canWrite = useCan("projects.write")
  const money = list.totals !== null
  const [creating, setCreating] = React.useState(false)
  const [q, setQ] = React.useState(search.q ?? "")
  const table = useTable({
    features,
    columns: money ? MONEY_COLUMNS : PLAIN_COLUMNS,
    data: list.rows,
    getRowId: (p) => p.id,
  })
  const update = (patch: Partial<ProjectsSearch>) =>
    void navigate({
      from: "/b/$business",
      to: "/b/$business/projects",
      search: { ...search, ...patch },
    })
  const filtered = Boolean(search.q) || (search.status ?? "active") !== "active"
  const t = list.totals

  return (
    <Page>
      <PageHeader
        title="Projects"
        description={
          money
            ? "What each piece of work brought in and spent. Balance is received less expenses."
            : "Group invoices, quotes and expenses by piece of work."
        }
        actions={
          canWrite && (
            <Button onClick={() => setCreating(true)}>
              <FolderPlusIcon />
              New project
            </Button>
          )
        }
      />
      {t && (
        <StatGrid cols={4}>
          <StatCard label="Received" value={<Money value={t.received} />} />
          <StatCard label="Expenses" value={<Money value={t.expenses} />} />
          <StatCard
            label="Balance"
            value={<Money value={t.balance} />}
            tone={t.balance >= 0 ? "good" : "bad"}
          />
          <StatCard label="Outstanding" value={<Money value={t.outstanding} />} />
        </StatGrid>
      )}
      <form
        className="grid gap-2 sm:flex sm:flex-wrap sm:items-center"
        onSubmit={(e) => {
          e.preventDefault()
          update({ q: q.trim() || undefined })
        }}
      >
        <InputGroup className="sm:w-64">
          <InputGroupAddon>
            <SearchIcon />
          </InputGroupAddon>
          <InputGroupInput
            type="search"
            placeholder="Project or client"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onBlur={() =>
              (q.trim() || undefined) !== search.q && update({ q: q.trim() || undefined })
            }
            aria-label="Search projects"
          />
        </InputGroup>
        <NativeSelect
          className="w-full sm:w-36"
          value={search.status ?? "active"}
          aria-label="Status"
          onChange={(e) =>
            update({
              status:
                e.target.value === "active" ? undefined : (e.target.value as "closed" | "all"),
            })
          }
        >
          <NativeSelectOption value="active">Active</NativeSelectOption>
          <NativeSelectOption value="closed">Closed</NativeSelectOption>
          <NativeSelectOption value="all">All</NativeSelectOption>
        </NativeSelect>
        {money && (
          <RangeFilter
            from={search.from}
            to={search.to}
            today={info.today}
            onChange={(r) => update(r)}
          />
        )}
      </form>
      <DataTable
        table={table}
        layout={LAYOUT}
        label="Projects"
        wideAt={money ? "5xl" : "4xl"}
        empty={
          <Empty className="border">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <FolderKanbanIcon />
              </EmptyMedia>
              <EmptyTitle>{filtered ? "Nothing matches" : "No projects yet"}</EmptyTitle>
              <EmptyDescription>
                {filtered
                  ? "Try another search or status."
                  : "Make a project, then put its invoices and expenses in it."}
              </EmptyDescription>
            </EmptyHeader>
            {!filtered && canWrite && (
              <EmptyContent>
                <Button onClick={() => setCreating(true)}>
                  <FolderPlusIcon />
                  New project
                </Button>
              </EmptyContent>
            )}
          </Empty>
        }
      />
      <p className="text-sm text-muted-foreground">
        {list.rows.length} project{list.rows.length === 1 ? "" : "s"}
        {money ? ". Figures in MVR." : ""}
      </p>
      <ProjectDialog
        open={creating}
        onOpenChange={setCreating}
        existing={null}
        customers={customers}
      />
    </Page>
  )
}
