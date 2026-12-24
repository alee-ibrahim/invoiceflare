import { Link, createFileRoute, useNavigate } from "@tanstack/react-router"
import { createColumnHelper, tableFeatures, useTable } from "@tanstack/react-table"
import { SearchIcon, UserPlusIcon, UsersRoundIcon } from "lucide-react"
import * as React from "react"
import { z } from "zod"
import { DataPagination } from "@/components/data-pagination"
import { DataTable } from "@/components/data-table"
import type { ColumnLayout } from "@/components/data-table"
import { Money } from "@/components/money"
import { Page, PageHeader } from "@/components/page-header"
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
import { listCustomersFn } from "@/functions"
import { useCan, useGst } from "@/hooks/use-app-info"
import type { CustomerSummary } from "@/server/customers"

const searchSchema = z.object({
  q: z.string().trim().max(200).optional().catch(undefined),
  page: z.number().int().min(1).default(1).catch(1),
})

export const Route = createFileRoute("/b/$business/customers/")({
  validateSearch: searchSchema,
  loaderDeps: ({ search }) => search,
  loader: ({ deps, params }) => listCustomersFn({ data: { ...deps, business: params.business } }),
  head: () => ({ meta: [{ title: "Customers · invoiceflare" }] }),
  component: CustomersPage,
})

const features = tableFeatures({})
const helper = createColumnHelper<typeof features, CustomerSummary>()

const columns = helper.columns([
  helper.accessor("name", {
    header: "Customer",
    cell: (info) => (
      <Link
        from="/b/$business"
        to="/b/$business/customers/$id"
        params={{ id: info.row.original.id }}
        className="block truncate font-medium underline-offset-4 hover:underline"
      >
        {info.getValue()}
      </Link>
    ),
  }),
  helper.accessor("tin", {
    id: "tin",
    header: "TIN",
    cell: (info) => info.getValue() || <span className="text-muted-foreground">–</span>,
  }),
  helper.accessor("phone", {
    header: "Phone",
    cell: (info) => info.getValue() || <span className="text-muted-foreground">–</span>,
  }),
  helper.accessor("invoiceCount", { header: "Invoices" }),
  helper.accessor("overdueMvr", {
    header: "Overdue",
    cell: (info) =>
      info.getValue() > 0 ? (
        <Money value={info.getValue()} className="text-red-700 dark:text-red-400" />
      ) : (
        <span className="text-muted-foreground">–</span>
      ),
  }),
  helper.accessor("balanceMvr", {
    header: "Balance",
    cell: (info) =>
      info.getValue() ? (
        <Money value={info.getValue()} className="font-medium" />
      ) : (
        <span className="text-muted-foreground">–</span>
      ),
  }),
])

const withoutTin = columns.filter((c) => c.id !== "tin")
const LAYOUT: Partial<Record<string, ColumnLayout>> = {
  name: { card: "title" },
  phone: { card: "subtitle", className: "w-36" },
  tin: { card: "meta", cardLabel: "TIN", className: "w-40" },
  invoiceCount: { card: "hidden", className: "w-24 text-right" },
  balanceMvr: { card: "amount", className: "w-40 text-right" },
  overdueMvr: { card: "amount", cardLabel: "Overdue", className: "w-40 text-right" },
}

function CustomersPage() {
  const data = Route.useLoaderData()
  const search = Route.useSearch()
  const navigate = useNavigate()
  const canWrite = useCan("customers.write")
  const [q, setQ] = React.useState(search.q ?? "")
  const gst = useGst()
  const table = useTable({
    features,
    columns: gst ? columns : withoutTin,
    data: data.rows,
    getRowId: (c) => c.id,
  })

  return (
    <Page>
      <PageHeader
        title="Customers"
        description="Who you bill, their contacts, and what they owe."
        actions={
          canWrite && (
            <Button
              nativeButton={false}
              render={<Link from="/b/$business" to="/b/$business/customers/new" />}
            >
              <UserPlusIcon />
              New customer
            </Button>
          )
        }
      />
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void navigate({
            from: "/b/$business",
            to: "/b/$business/customers",
            search: { q: q.trim() || undefined, page: 1 },
          })
        }}
      >
        <InputGroup className="sm:max-w-sm">
          <InputGroupAddon>
            <SearchIcon />
          </InputGroupAddon>
          <InputGroupInput
            type="search"
            placeholder={gst ? "Name, TIN or email" : "Name or email"}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            aria-label="Search customers"
          />
        </InputGroup>
      </form>
      <DataTable
        table={table}
        layout={LAYOUT}
        label="Customers"
        empty={
          <Empty className="border">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <UsersRoundIcon />
              </EmptyMedia>
              <EmptyTitle>{search.q ? "Nothing matches" : "No customers yet"}</EmptyTitle>
              <EmptyDescription>
                {search.q
                  ? `Try another name or ${gst ? "TIN" : "email"}.`
                  : "Add your first customer, or import a list from a spreadsheet."}
              </EmptyDescription>
            </EmptyHeader>
            {!search.q && canWrite && (
              <EmptyContent>
                <Button
                  nativeButton={false}
                  render={<Link from="/b/$business" to="/b/$business/customers/new" />}
                >
                  <UserPlusIcon />
                  New customer
                </Button>
              </EmptyContent>
            )}
          </Empty>
        }
      />
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
        <span>
          {data.total} customer{data.total === 1 ? "" : "s"}
        </span>
        <DataPagination page={data.page} pageCount={data.pageCount} />
      </div>
    </Page>
  )
}
