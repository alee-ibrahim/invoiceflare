import { Link } from "@tanstack/react-router"
import { createColumnHelper, tableFeatures, useTable } from "@tanstack/react-table"
import { FileTextIcon } from "lucide-react"
import { cn } from "cn"
import * as React from "react"
import { DataTable } from "@/components/data-table"
import type { ColumnLayout } from "@/components/data-table"
import { Money } from "@/components/money"
import { SelectAllHeader, SelectCell } from "@/components/project-select"
import { StatusBadge } from "@/components/status-badge"
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { useCan } from "@/hooks/use-app-info"
import { formatDay } from "@/lib/dates"
import type { DocumentKind } from "@/lib/status"
import { KIND_LABELS } from "@/lib/status"
import type { DocumentSummary } from "@/server/documents"

const features = tableFeatures({})
const helper = createColumnHelper<typeof features, DocumentSummary>()

export const KIND_PATHS = {
  invoice: "/b/$business/invoices",
  quote: "/b/$business/quotes",
  credit_note: "/b/$business/credit-notes",
} as const

export const DETAIL_PATHS = {
  invoice: "/b/$business/invoices/$id",
  quote: "/b/$business/quotes/$id",
  credit_note: "/b/$business/credit-notes/$id",
} as const

export const EDIT_PATHS = {
  invoice: "/b/$business/invoices/$id/edit",
  quote: "/b/$business/quotes/$id/edit",
  credit_note: "/b/$business/credit-notes/$id/edit",
} as const

export function DocumentLink({ doc }: { doc: Pick<DocumentSummary, "id" | "kind" | "number"> }) {
  return (
    <Link
      from="/b/$business"
      to={DETAIL_PATHS[doc.kind]}
      params={{ id: doc.id }}
      className="block truncate font-medium underline-offset-4 hover:underline"
    >
      {doc.number ?? <span className="text-muted-foreground italic">Draft</span>}
    </Link>
  )
}

/** `customerLinks`: whether customers' pages may be opened (quotes-only staff can't). */
function columnsFor(
  kind: DocumentKind,
  compact: boolean,
  selectable: boolean,
  customerLinks: boolean
) {
  return helper.columns([
    ...(selectable
      ? [
          helper.display({
            id: "select",
            header: () => <SelectAllHeader />,
            cell: (info) => (
              <SelectCell
                id={info.row.original.id}
                label={info.row.original.number ?? `draft for ${info.row.original.customerName}`}
              />
            ),
          }),
        ]
      : []),
    helper.accessor("number", {
      header: KIND_LABELS[kind].one,
      cell: (info) => <DocumentLink doc={info.row.original} />,
    }),
    helper.accessor("customerName", {
      header: "Customer",
      cell: (info) =>
        customerLinks ? (
          <Link
            from="/b/$business"
            to="/b/$business/customers/$id"
            params={{ id: info.row.original.customerId }}
            className="truncate underline-offset-4 hover:underline"
            title={info.getValue()}
          >
            {info.getValue()}
          </Link>
        ) : (
          <span className="truncate" title={info.getValue()}>
            {info.getValue()}
          </span>
        ),
    }),
    helper.accessor("issueDate", {
      header: "Date",
      cell: (info) => formatDay(info.getValue()),
    }),
    ...(compact || kind === "credit_note"
      ? []
      : [
          helper.accessor(kind === "quote" ? "validUntil" : "dueDate", {
            id: "second",
            header: kind === "quote" ? "Valid until" : "Due",
            cell: (info) =>
              info.getValue() ? (
                formatDay(info.getValue())
              ) : (
                <span className="text-muted-foreground">–</span>
              ),
          }),
        ]),
    helper.accessor("status", {
      header: "Status",
      cell: (info) => <StatusBadge status={info.getValue()} />,
    }),
    helper.accessor("total", {
      header: "Total",
      cell: (info) => <Money value={info.getValue()} currency={info.row.original.currency} />,
    }),
    ...(kind === "invoice"
      ? [
          helper.accessor("balance", {
            header: "Balance",
            cell: (info) =>
              info.getValue() > 0 ? (
                <Money
                  value={info.getValue()}
                  currency={info.row.original.currency}
                  className={cn("font-medium", BALANCE_TONES[info.row.original.status])}
                />
              ) : (
                <span className="text-muted-foreground">–</span>
              ),
          }),
        ]
      : []),
  ])
}

/** The balance in its status colour: red when late, amber when partly paid. */
const BALANCE_TONES: Partial<Record<string, string>> = {
  overdue: "text-red-700 dark:text-red-400",
  partial: "text-amber-700 dark:text-amber-300",
}

const LAYOUT: Partial<Record<string, ColumnLayout>> = {
  select: { card: "select", className: "w-10" },
  number: { card: "title", className: "w-36" },
  status: { card: "badge", className: "w-28" },
  customerName: { card: "subtitle" },
  issueDate: { card: "meta", className: "w-28" },
  second: { card: "meta", cardLabel: "due", className: "w-28" },
  total: { card: "amount", className: "w-36 text-right" },
  balance: {
    card: "amount",
    cardLabel: "Balance",
    // On a card the total already says what is owed until something is paid.
    cardShow: (d: DocumentSummary) => d.balance > 0 && d.balance !== d.total,
    className: "w-36 text-right",
  },
}

export function DocumentTable({
  kind,
  rows,
  compact = false,
  selectable = false,
  empty,
}: {
  kind: DocumentKind
  rows: Array<DocumentSummary>
  compact?: boolean
  /** A tick box on each row, read through SelectionContext. */
  selectable?: boolean
  empty?: React.ReactNode
}) {
  const customerLinks = useCan("records.read")
  const columns = React.useMemo(
    () => columnsFor(kind, compact, selectable, customerLinks),
    [kind, compact, selectable, customerLinks]
  )
  const table = useTable({ features, columns, data: rows, getRowId: (d) => d.id })
  return (
    <DataTable
      table={table}
      layout={LAYOUT}
      label={KIND_LABELS[kind].many}
      wideAt={kind === "invoice" ? "5xl" : "4xl"}
      empty={
        empty ?? (
          <Empty className="border">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <FileTextIcon />
              </EmptyMedia>
              <EmptyTitle>No {KIND_LABELS[kind].many.toLowerCase()} yet</EmptyTitle>
              <EmptyDescription>They will show up here once you create one.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        )
      }
    />
  )
}
