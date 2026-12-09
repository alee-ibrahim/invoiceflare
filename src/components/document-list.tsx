import { Link, useNavigate } from "@tanstack/react-router"
import { FilePlusIcon, FileTextIcon, SearchIcon } from "lucide-react"
import * as React from "react"
import { DataPagination } from "@/components/data-pagination"
import { DocumentTable, KIND_PATHS } from "@/components/document-table"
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
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { useCan } from "@/hooks/use-app-info"
import type { DocumentsSearch } from "@/lib/schemas"
import type { DocumentKind } from "@/lib/status"
import {
  CREDIT_NOTE_STATUSES,
  INVOICE_STATUSES,
  KIND_LABELS,
  QUOTE_STATUSES,
  STATUS_LABELS,
} from "@/lib/status"
import type { Page as PageOf } from "@/server/db"
import type { DocumentSummary } from "@/server/documents"

const NEW_PATHS = {
  invoice: "/b/$business/invoices/new",
  quote: "/b/$business/quotes/new",
  credit_note: "/b/$business/credit-notes/new",
} as const

const STATUSES: Record<DocumentKind, ReadonlyArray<string>> = {
  invoice: INVOICE_STATUSES,
  quote: QUOTE_STATUSES,
  credit_note: CREDIT_NOTE_STATUSES,
}

const DESCRIPTIONS: Record<DocumentKind, string> = {
  invoice: "Tax invoices you have issued, and drafts on the way.",
  quote: "Quotations, ready to turn into an invoice when accepted.",
  credit_note: "Corrections and refunds against issued invoices.",
}

export function DocumentList({
  kind,
  data,
  search,
}: {
  kind: DocumentKind
  data: PageOf<DocumentSummary>
  search: DocumentsSearch
}) {
  const navigate = useNavigate()
  const canCreate = useCan(kind === "credit_note" ? "finance.write" : "documents.write")
  const [q, setQ] = React.useState(search.q ?? "")
  const label = KIND_LABELS[kind]
  const base = KIND_PATHS[kind]
  const filtered = Boolean(search.q || search.status || search.customer)

  const update = (patch: Partial<DocumentsSearch>) =>
    void navigate({ from: "/b/$business", to: base, search: { ...search, ...patch, page: 1 } })

  return (
    <Page>
      <PageHeader
        title={label.many}
        description={DESCRIPTIONS[kind]}
        actions={
          canCreate && (
            <Button nativeButton={false} render={<Link from="/b/$business" to={NEW_PATHS[kind]} />}>
              <FilePlusIcon />
              New {label.one.toLowerCase()}
            </Button>
          )
        }
      />
      <form
        className="flex flex-col gap-2 sm:flex-row"
        onSubmit={(e) => {
          e.preventDefault()
          update({ q: q.trim() || undefined })
        }}
      >
        <InputGroup className="sm:max-w-sm">
          <InputGroupAddon>
            <SearchIcon />
          </InputGroupAddon>
          <InputGroupInput
            type="search"
            placeholder="Number, customer or reference"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onBlur={() =>
              (q.trim() || undefined) !== search.q && update({ q: q.trim() || undefined })
            }
            aria-label="Search"
          />
        </InputGroup>
        <NativeSelect
          className="w-full sm:w-44"
          value={search.status ?? ""}
          onChange={(e) =>
            update({ status: (e.target.value || undefined) as DocumentsSearch["status"] })
          }
          aria-label="Status"
        >
          <NativeSelectOption value="">All statuses</NativeSelectOption>
          {kind === "invoice" && <NativeSelectOption value="unpaid">Unpaid</NativeSelectOption>}
          {STATUSES[kind].map((s) => (
            <NativeSelectOption key={s} value={s}>
              {STATUS_LABELS[s]}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </form>
      <DocumentTable
        kind={kind}
        rows={data.rows}
        empty={
          <Empty className="border">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <FileTextIcon />
              </EmptyMedia>
              <EmptyTitle>
                {filtered ? "Nothing matches" : `No ${label.many.toLowerCase()} yet`}
              </EmptyTitle>
              <EmptyDescription>
                {filtered ? "Try another search or status." : DESCRIPTIONS[kind]}
              </EmptyDescription>
            </EmptyHeader>
            {!filtered && canCreate && (
              <EmptyContent>
                <Button
                  nativeButton={false}
                  render={<Link from="/b/$business" to={NEW_PATHS[kind]} />}
                >
                  <FilePlusIcon />
                  New {label.one.toLowerCase()}
                </Button>
              </EmptyContent>
            )}
          </Empty>
        }
      />
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
        <span>
          {data.total.toLocaleString("en")}{" "}
          {data.total === 1 ? label.one.toLowerCase() : label.many.toLowerCase()}
        </span>
        <DataPagination page={data.page} pageCount={data.pageCount} />
      </div>
    </Page>
  )
}
