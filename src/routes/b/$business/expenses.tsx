import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { createColumnHelper, tableFeatures, useTable } from "@tanstack/react-table"
import {
  MoreHorizontalIcon,
  PaperclipIcon,
  PencilIcon,
  PlusIcon,
  ReceiptIcon,
  SearchIcon,
  Trash2Icon,
} from "lucide-react"
import * as React from "react"
import { DataPagination } from "@/components/data-pagination"
import { DataTable } from "@/components/data-table"
import type { ColumnLayout } from "@/components/data-table"
import { ConfirmDialog, useAction } from "@/components/dialogs"
import { ExpenseDialog } from "@/components/expense-dialog"
import { Money } from "@/components/money"
import { StatCard, StatGrid } from "@/components/stat"
import { Page, PageHeader } from "@/components/page-header"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { Input } from "@/components/ui/input"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import {
  AssignProjectBar,
  ProjectSelect,
  SelectAllHeader,
  SelectCell,
  SelectionContext,
  useSelection,
} from "@/components/project-select"
import { deleteExpenseFn, expenseCategoriesFn, listExpensesFn, projectOptionsFn } from "@/functions"
import { useBusiness, useCan, useGst } from "@/hooks/use-app-info"
import { formatDay } from "@/lib/dates"
import type { ExpensesSearch } from "@/lib/schemas"
import { EXPENSE_CATEGORIES, expensesSearchSchema } from "@/lib/schemas"
import type { Expense } from "@/server/expenses"

export const Route = createFileRoute("/b/$business/expenses")({
  validateSearch: expensesSearchSchema,
  loaderDeps: ({ search }) => search,
  loader: async ({ deps, params }) => {
    const [page, categories, projects] = await Promise.all([
      listExpensesFn({ data: { ...deps, business: params.business } }),
      expenseCategoriesFn({ data: { business: params.business } }),
      projectOptionsFn({ data: { business: params.business } }),
    ])
    return { page, categories, projects }
  },
  head: () => ({ meta: [{ title: "Expenses · invoiceflare" }] }),
  component: ExpensesPage,
})

interface RowActions {
  edit: (e: Expense) => void
  remove: (e: Expense) => void
  canDelete: boolean
  canWrite: boolean
}
const ActionsContext = React.createContext<RowActions | null>(null)

function Actions({ expense }: { expense: Expense }) {
  const a = React.useContext(ActionsContext)!
  const business = useBusiness()
  if (!a.canWrite && !expense.hasReceipt) return null
  return (
    <div className="flex justify-end">
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${expense.vendor}`} />
          }
        >
          <MoreHorizontalIcon />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-44">
          {a.canWrite && (
            <DropdownMenuItem onClick={() => a.edit(expense)}>
              <PencilIcon />
              Edit
            </DropdownMenuItem>
          )}
          {expense.receiptId && (
            <DropdownMenuItem
              render={
                <a
                  href={`/b/${business}/_attachment/${expense.receiptId}`}
                  target="_blank"
                  rel="noreferrer"
                />
              }
            >
              <PaperclipIcon />
              View receipt
            </DropdownMenuItem>
          )}
          {a.canDelete && (
            <DropdownMenuItem variant="destructive" onClick={() => a.remove(expense)}>
              <Trash2Icon />
              Delete
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}

const features = tableFeatures({})
const helper = createColumnHelper<typeof features, Expense>()
const selectColumn = helper.display({
  id: "select",
  header: () => <SelectAllHeader />,
  cell: (i) => (
    <SelectCell
      id={i.row.original.id}
      label={`${i.row.original.vendor}, ${formatDay(i.row.original.date)}`}
    />
  ),
})
const columns = helper.columns([
  helper.accessor("vendor", {
    header: "Paid to",
    cell: (i) => (
      <span className="flex min-w-0 items-center gap-1.5 font-medium">
        <span className="truncate">{i.getValue()}</span>
        {i.row.original.hasReceipt && (
          <PaperclipIcon
            className="size-3.5 shrink-0 text-muted-foreground"
            aria-label={
              i.row.original.attachmentCount > 1
                ? `${i.row.original.attachmentCount} attachments`
                : "Has a receipt"
            }
          />
        )}
      </span>
    ),
  }),
  helper.accessor("date", { header: "Date", cell: (i) => formatDay(i.getValue()) }),
  helper.accessor("category", {
    header: "Category",
    cell: (i) =>
      i.row.original.projectName ? (
        <span className="truncate">
          {i.getValue()}
          <span className="text-muted-foreground"> · {i.row.original.projectName}</span>
        </span>
      ) : (
        i.getValue()
      ),
  }),
  helper.accessor("gst", {
    id: "gst",
    header: "GST",
    cell: (i) =>
      i.getValue() ? (
        <Money
          value={i.getValue()}
          currency={i.row.original.currency}
          className={i.row.original.gstClaimable ? "" : "text-muted-foreground line-through"}
        />
      ) : (
        <span className="text-muted-foreground">–</span>
      ),
  }),
  helper.accessor("amount", {
    header: "Total",
    cell: (i) => (
      <Money value={i.getValue()} currency={i.row.original.currency} className="font-medium" />
    ),
  }),
  helper.display({
    id: "actions",
    header: () => <span className="sr-only">Actions</span>,
    cell: (i) => <Actions expense={i.row.original} />,
  }),
])
const withoutGst = columns.filter((c) => c.id !== "gst")
const LAYOUT: Partial<Record<string, ColumnLayout>> = {
  select: { card: "select", className: "w-10" },
  vendor: { card: "title" },
  date: { card: "meta", className: "w-32" },
  category: { card: "subtitle", className: "w-56" },
  gst: { card: "amount", cardLabel: "GST", className: "w-36 text-right" },
  amount: { card: "amount", className: "w-40 text-right" },
  actions: { className: "w-14", card: "actions" },
}

function ExpensesPage() {
  const business = useBusiness()
  const { page, categories, projects } = Route.useLoaderData()
  const search = Route.useSearch()
  const navigate = useNavigate()
  const canWrite = useCan("expenses.write")
  const canDelete = useCan("delete")
  const canAssign = useCan("projects.write") && projects.length > 0
  const selection = useSelection(React.useMemo(() => page.rows.map((e) => e.id), [page.rows]))
  const { run } = useAction()
  const [editing, setEditing] = React.useState<Expense | null | undefined>(undefined)
  const [removing, setRemoving] = React.useState<Expense | null>(null)
  const [q, setQ] = React.useState(search.q ?? "")
  const actions = React.useMemo<RowActions>(
    () => ({ edit: setEditing, remove: setRemoving, canDelete, canWrite }),
    [canDelete, canWrite]
  )
  const gst = useGst()
  const shown = React.useMemo(() => {
    const base = gst ? columns : withoutGst
    return canAssign ? helper.columns([selectColumn, ...base]) : base
  }, [gst, canAssign])
  const table = useTable({
    features,
    columns: shown,
    data: page.rows,
    getRowId: (e) => e.id,
  })
  const update = (patch: Partial<ExpensesSearch>) =>
    void navigate({
      from: "/b/$business",
      to: "/b/$business/expenses",
      search: { ...search, ...patch, page: 1 },
    })
  const filtered = Boolean(
    search.q || search.category || search.from || search.to || search.project
  )

  return (
    <Page>
      <PageHeader
        title="Expenses"
        description={`What the business spends, with receipts${gst ? " and the GST you can claim back" : ""}.`}
        actions={
          canWrite && (
            <Button onClick={() => setEditing(null)}>
              <PlusIcon />
              Record expense
            </Button>
          )
        }
      />
      <StatGrid cols={2}>
        <StatCard
          label={filtered ? "Total, filtered" : "Total, all time"}
          value={<Money value={page.sumMvr} />}
        />
        {gst ? (
          <StatCard label="GST paid on these" value={<Money value={page.gstMvr} />} />
        ) : (
          <StatCard label={filtered ? "Expenses, filtered" : "Expenses"} value={page.total} />
        )}
      </StatGrid>
      <form
        className="grid gap-2 sm:grid-cols-2 lg:flex lg:flex-wrap"
        onSubmit={(e) => {
          e.preventDefault()
          update({ q: q.trim() || undefined })
        }}
      >
        <InputGroup className="lg:w-72">
          <InputGroupAddon>
            <SearchIcon />
          </InputGroupAddon>
          <InputGroupInput
            type="search"
            placeholder="Supplier, bill or note"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            aria-label="Search expenses"
          />
        </InputGroup>
        <NativeSelect
          className="w-full lg:w-56"
          value={search.category ?? ""}
          onChange={(e) => update({ category: e.target.value || undefined })}
          aria-label="Category"
        >
          <NativeSelectOption value="">All categories</NativeSelectOption>
          {[...new Set([...EXPENSE_CATEGORIES, ...categories])].map((c) => (
            <NativeSelectOption key={c} value={c}>
              {c}
            </NativeSelectOption>
          ))}
        </NativeSelect>
        <Input
          type="date"
          className="lg:w-40"
          value={search.from ?? ""}
          aria-label="From"
          onChange={(e) => update({ from: e.target.value || undefined })}
        />
        <Input
          type="date"
          className="lg:w-40"
          value={search.to ?? ""}
          aria-label="To"
          onChange={(e) => update({ to: e.target.value || undefined })}
        />
        {projects.length > 0 && (
          <ProjectSelect
            projects={projects}
            value={search.project ?? ""}
            onChange={(v) => update({ project: v || undefined })}
            label="Project"
            emptyLabel="All projects"
            className="w-full lg:w-52"
          />
        )}
      </form>
      <SelectionContext.Provider value={canAssign ? selection : null}>
        <ActionsContext.Provider value={actions}>
          <DataTable
            table={table}
            layout={LAYOUT}
            label="Expenses"
            empty={
              <Empty className="border">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <ReceiptIcon />
                  </EmptyMedia>
                  <EmptyTitle>{filtered ? "Nothing matches" : "No expenses yet"}</EmptyTitle>
                  <EmptyDescription>
                    {filtered
                      ? "Try other filters."
                      : "Record what you spend; snap the receipt with your phone."}
                  </EmptyDescription>
                </EmptyHeader>
                {!filtered && canWrite && (
                  <EmptyContent>
                    <Button onClick={() => setEditing(null)}>
                      <PlusIcon />
                      Record expense
                    </Button>
                  </EmptyContent>
                )}
              </Empty>
            }
          />
        </ActionsContext.Provider>
      </SelectionContext.Provider>
      {canAssign && (
        <AssignProjectBar
          target="expense"
          ids={[...selection.selected]}
          projects={projects}
          onDone={selection.clear}
        />
      )}
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
        <span>
          {page.total} expense{page.total === 1 ? "" : "s"}
        </span>
        <DataPagination page={page.page} pageCount={page.pageCount} />
      </div>
      <ExpenseDialog
        open={editing !== undefined}
        onOpenChange={(o) => !o && setEditing(undefined)}
        existing={editing ?? null}
        categories={categories}
        projects={projects}
        defaultProjectId={search.project}
      />
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(o) => !o && setRemoving(null)}
        title="Delete this expense?"
        description={
          removing
            ? `${removing.vendor}, ${formatDay(removing.date)}. Its receipt is deleted too.`
            : ""
        }
        confirm="Delete"
        destructive
        onConfirm={() =>
          run(() => deleteExpenseFn({ data: { business, id: removing!.id } }), "Expense deleted")
        }
      />
    </Page>
  )
}
