import { Link, createFileRoute, useNavigate } from "@tanstack/react-router"
import { createColumnHelper, tableFeatures, useTable } from "@tanstack/react-table"
import { BanknoteIcon, SearchIcon } from "lucide-react"
import * as React from "react"
import { z } from "zod"
import { DataPagination } from "@/components/data-pagination"
import { DataTable } from "@/components/data-table"
import type { ColumnLayout } from "@/components/data-table"
import { Money } from "@/components/money"
import { Page, PageHeader } from "@/components/page-header"
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"
import { listPaymentsFn } from "@/functions"
import { formatDay } from "@/lib/dates"
import { methodLabel } from "@/lib/schemas"
import type { PaymentSummary } from "@/server/payments"

export const Route = createFileRoute("/b/$business/payments")({
  validateSearch: z.object({
    q: z.string().trim().max(200).optional().catch(undefined),
    page: z.number().int().min(1).default(1).catch(1),
  }),
  loaderDeps: ({ search }) => search,
  loader: ({ deps, params }) => listPaymentsFn({ data: { ...deps, business: params.business } }),
  head: () => ({ meta: [{ title: "Payments · invoiceflare" }] }),
  component: PaymentsPage,
})

const features = tableFeatures({})
const helper = createColumnHelper<typeof features, PaymentSummary>()
const columns = helper.columns([
  helper.accessor("date", { header: "Date", cell: (i) => formatDay(i.getValue()) }),
  helper.accessor("customerName", {
    header: "Customer",
    cell: (i) => (
      <Link
        from="/b/$business"
        to="/b/$business/customers/$id"
        params={{ id: i.row.original.customerId }}
        className="truncate font-medium underline-offset-4 hover:underline"
      >
        {i.getValue()}
      </Link>
    ),
  }),
  helper.accessor("invoiceNumber", {
    header: "Invoice",
    cell: (i) => (
      <Link
        from="/b/$business"
        to="/b/$business/invoices/$id"
        params={{ id: i.row.original.invoiceId }}
        className="underline-offset-4 hover:underline"
      >
        {i.getValue()}
      </Link>
    ),
  }),
  helper.accessor("method", {
    header: "Method",
    cell: (i) =>
      `${methodLabel(i.getValue())}${i.row.original.bank ? ` · ${i.row.original.bank}` : ""}`,
  }),
  helper.accessor("reference", {
    header: "Reference",
    cell: (i) => i.getValue() || <span className="text-muted-foreground">–</span>,
  }),
  helper.accessor("amount", {
    header: "Amount",
    cell: (i) => (
      <Money value={i.getValue()} currency={i.row.original.currency} className="font-medium" />
    ),
  }),
])
const LAYOUT: Partial<Record<string, ColumnLayout>> = {
  date: { className: "w-32" },
  customerName: { card: "title" },
  invoiceNumber: { className: "w-40" },
  method: { className: "w-44" },
  reference: { className: "w-40" },
  amount: { className: "w-40 text-right" },
}

function PaymentsPage() {
  const data = Route.useLoaderData()
  const search = Route.useSearch()
  const navigate = useNavigate()
  const [q, setQ] = React.useState(search.q ?? "")
  const table = useTable({ features, columns, data: data.rows, getRowId: (p) => p.id })
  return (
    <Page>
      <PageHeader
        title="Payments"
        description="Money received against invoices. Record new ones from the invoice."
      />
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void navigate({
            from: "/b/$business",
            to: "/b/$business/payments",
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
            placeholder="Invoice, customer or reference"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            aria-label="Search payments"
          />
        </InputGroup>
      </form>
      <DataTable
        table={table}
        layout={LAYOUT}
        label="Payments"
        wideAt="5xl"
        empty={
          <Empty className="border">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <BanknoteIcon />
              </EmptyMedia>
              <EmptyTitle>No payments yet</EmptyTitle>
              <EmptyDescription>Open an issued invoice and choose Record payment.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        }
      />
      <div className="flex justify-end">
        <DataPagination page={data.page} pageCount={data.pageCount} />
      </div>
    </Page>
  )
}
