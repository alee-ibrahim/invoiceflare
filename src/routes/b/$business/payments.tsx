import { Link, createFileRoute, useNavigate } from "@tanstack/react-router"
import { createColumnHelper, tableFeatures, useTable } from "@tanstack/react-table"
import { BanknoteIcon, SearchIcon } from "lucide-react"
import * as React from "react"
import { z } from "zod"
import { PaymentAttachmentsButton, PaymentAttachmentsDialog } from "@/components/attachments"
import { DataPagination } from "@/components/data-pagination"
import { DataTable } from "@/components/data-table"
import type { ColumnLayout } from "@/components/data-table"
import { Money } from "@/components/money"
import { Page, PageHeader } from "@/components/page-header"
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"
import { listPaymentsFn } from "@/functions"
import { formatDay } from "@/lib/dates"
import { formatMoney } from "@/lib/money"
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

/** Opens a payment's attachments from its row. */
const FilesContext = React.createContext<(p: PaymentSummary) => void>(() => {})

function FilesCell({ payment }: { payment: PaymentSummary }) {
  const open = React.useContext(FilesContext)
  return (
    <div className="flex justify-end">
      <PaymentAttachmentsButton
        count={payment.attachmentCount}
        label={`${payment.customerName} ${formatMoney(payment.amount, payment.currency)}`}
        onClick={() => open(payment)}
      />
    </div>
  )
}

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
  helper.display({
    id: "files",
    header: () => <span className="sr-only">Attachments</span>,
    cell: (i) => <FilesCell payment={i.row.original} />,
  }),
])
const LAYOUT: Partial<Record<string, ColumnLayout>> = {
  date: { card: "meta", className: "w-32" },
  customerName: { card: "title" },
  invoiceNumber: { card: "subtitle", className: "w-40" },
  method: { card: "meta", className: "w-44" },
  reference: { card: "meta", className: "w-40" },
  amount: { card: "amount", className: "w-40 text-right" },
  files: { className: "w-20", card: "actions" },
}

function PaymentsPage() {
  const data = Route.useLoaderData()
  const search = Route.useSearch()
  const navigate = useNavigate()
  const [q, setQ] = React.useState(search.q ?? "")
  const [files, setFiles] = React.useState<{ id: string; label: string } | null>(null)
  const openFiles = React.useCallback(
    (p: PaymentSummary) =>
      setFiles({
        id: p.id,
        label: `${p.customerName} · ${p.invoiceNumber ?? ""} · ${formatMoney(p.amount, p.currency)} on ${formatDay(p.date)}${p.reference ? ` · ${p.reference}` : ""}`,
      }),
    []
  )
  const table = useTable({ features, columns, data: data.rows, getRowId: (p) => p.id })
  return (
    <FilesContext.Provider value={openFiles}>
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
                <EmptyDescription>
                  Open an issued invoice and choose Record payment.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          }
        />
        <div className="flex justify-end">
          <DataPagination page={data.page} pageCount={data.pageCount} />
        </div>
        <PaymentAttachmentsDialog payment={files} onOpenChange={(o) => !o && setFiles(null)} />
      </Page>
    </FilesContext.Provider>
  )
}
