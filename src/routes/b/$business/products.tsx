import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { createColumnHelper, tableFeatures, useTable } from "@tanstack/react-table"
import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  MoreHorizontalIcon,
  PackageIcon,
  PencilIcon,
  PlusIcon,
  SearchIcon,
  SparklesIcon,
  Trash2Icon,
} from "lucide-react"
import * as React from "react"
import { DataPagination } from "@/components/data-pagination"
import { DataTable } from "@/components/data-table"
import type { ColumnLayout } from "@/components/data-table"
import { ConfirmDialog, useAction } from "@/components/dialogs"
import { Money } from "@/components/money"
import { Page, PageHeader } from "@/components/page-header"
import { BackfillDialog, ProductDialog } from "@/components/product-dialog"
import { ToneBadge } from "@/components/status-badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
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
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"
import { Label } from "@/components/ui/label"
import { deleteProductFn, listProductsFn, updateProductFn } from "@/functions"
import { useBusiness, useCan, useGst } from "@/hooks/use-app-info"
import { formatRate } from "@/lib/money"
import type { ProductsSearch } from "@/lib/schemas"
import { productsSearchSchema } from "@/lib/schemas"
import { TAX_CATEGORY_LABELS } from "@/lib/totals"
import type { Product } from "@/server/products"

export const Route = createFileRoute("/b/$business/products")({
  validateSearch: productsSearchSchema,
  loaderDeps: ({ search }) => search,
  loader: ({ deps, params }) => listProductsFn({ data: { ...deps, business: params.business } }),
  head: () => ({ meta: [{ title: "Products · invoiceflare" }] }),
  component: ProductsPage,
})

interface RowActions {
  edit: (p: Product) => void
  remove: (p: Product) => void
  setActive: (p: Product, active: boolean) => void
  canWrite: boolean
  canDelete: boolean
}
const ActionsContext = React.createContext<RowActions | null>(null)

function Actions({ product }: { product: Product }) {
  const a = React.useContext(ActionsContext)!
  if (!a.canWrite) return null
  return (
    <div className="flex justify-end">
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${product.name}`} />
          }
        >
          <MoreHorizontalIcon />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-48">
          <DropdownMenuItem onClick={() => a.edit(product)}>
            <PencilIcon />
            Edit
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => a.setActive(product, !product.active)}>
            {product.active ? <ArchiveIcon /> : <ArchiveRestoreIcon />}
            {product.active ? "Make inactive" : "Make active"}
          </DropdownMenuItem>
          {a.canDelete && product.lineCount === 0 && (
            <DropdownMenuItem variant="destructive" onClick={() => a.remove(product)}>
              <Trash2Icon />
              Delete
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}

const taxLabel = (p: Product) =>
  p.taxCategory === "standard" ? `GST ${formatRate(p.taxRate)}` : TAX_CATEGORY_LABELS[p.taxCategory]

const features = tableFeatures({})
const helper = createColumnHelper<typeof features, Product>()
const columns = helper.columns([
  helper.accessor("name", {
    header: "Product",
    cell: (i) => (
      <span className="flex min-w-0 items-baseline gap-2">
        <span className="truncate font-medium">{i.getValue()}</span>
        {i.row.original.code && (
          <span className="shrink-0 text-xs text-muted-foreground">{i.row.original.code}</span>
        )}
      </span>
    ),
  }),
  helper.accessor("active", {
    header: "Status",
    cell: (i) =>
      i.getValue() ? (
        <ToneBadge tone="success">Active</ToneBadge>
      ) : (
        <ToneBadge tone="muted">Inactive</ToneBadge>
      ),
  }),
  helper.accessor("unit", {
    header: "Unit",
    cell: (i) => i.getValue() || <span className="text-muted-foreground">–</span>,
  }),
  helper.accessor("taxCategory", {
    id: "taxCategory",
    header: "GST",
    cell: (i) => taxLabel(i.row.original),
  }),
  helper.accessor("lineCount", {
    header: "Lines",
    cell: (i) => (i.getValue() ? i.getValue().toLocaleString("en") : "–"),
  }),
  helper.accessor("rate", {
    header: "Rate",
    cell: (i) => <Money value={i.getValue()} hideCurrency className="font-medium" />,
  }),
  helper.display({
    id: "actions",
    header: () => <span className="sr-only">Actions</span>,
    cell: (i) => <Actions product={i.row.original} />,
  }),
])
const withoutGst = columns.filter((c) => c.id !== "taxCategory")
const LAYOUT: Partial<Record<string, ColumnLayout>> = {
  name: { card: "title" },
  active: { card: "badge", className: "w-28", cardShow: (p: Product) => !p.active },
  unit: { card: "subtitle", className: "w-28" },
  taxCategory: { card: "meta", className: "w-32" },
  lineCount: { card: "meta", cardLabel: "Lines", className: "w-24 text-right" },
  rate: { card: "amount", className: "w-36 text-right" },
  actions: { card: "actions", className: "w-14" },
}

function ProductsPage() {
  const business = useBusiness()
  const data = Route.useLoaderData()
  const search = Route.useSearch()
  const navigate = useNavigate()
  const canWrite = useCan("products.write")
  const canDelete = useCan("delete")
  const canBackfill = useCan("import.run")
  const { run } = useAction()
  const [editing, setEditing] = React.useState<Product | null | undefined>(undefined)
  const [removing, setRemoving] = React.useState<Product | null>(null)
  const [backfill, setBackfill] = React.useState(false)
  const [q, setQ] = React.useState(search.q ?? "")
  const actions = React.useMemo<RowActions>(
    () => ({
      edit: setEditing,
      remove: setRemoving,
      setActive: (p, active) =>
        void run(
          () =>
            updateProductFn({
              data: {
                business,
                id: p.id,
                product: {
                  name: p.name,
                  unit: p.unit,
                  code: p.code,
                  notes: p.notes,
                  rate: p.rate,
                  taxCategory: p.taxCategory,
                  taxRate: p.taxRate,
                  active,
                },
              },
            }),
          active ? `${p.name} is active` : `${p.name} is inactive`
        ),
      canWrite,
      canDelete,
    }),
    [business, run, canWrite, canDelete]
  )
  const table = useTable({
    features,
    columns: useGst() ? columns : withoutGst,
    data: data.rows,
    getRowId: (p) => p.id,
  })
  const update = (patch: Partial<ProductsSearch>) =>
    void navigate({
      from: "/b/$business",
      to: "/b/$business/products",
      search: { ...search, ...patch, page: 1 },
    })
  const filtered = Boolean(search.q)

  return (
    <Page>
      <PageHeader
        title="Products"
        description="What you sell, with its unit and usual rate. Pick them on invoice lines."
        actions={
          <>
            {canBackfill && (
              <Button variant="outline" onClick={() => setBackfill(true)}>
                <SparklesIcon />
                Build from invoices
              </Button>
            )}
            {canWrite && (
              <Button onClick={() => setEditing(null)}>
                <PlusIcon />
                Add product
              </Button>
            )}
          </>
        }
      />
      <form
        className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-4"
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
            placeholder="Name or code"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onBlur={() =>
              (q.trim() || undefined) !== search.q && update({ q: q.trim() || undefined })
            }
            aria-label="Search products"
          />
        </InputGroup>
        <div className="flex min-h-11 items-center gap-2">
          <Checkbox
            id="pr-all"
            checked={Boolean(search.all)}
            onCheckedChange={(c) => update({ all: c === true ? true : undefined })}
          />
          <Label htmlFor="pr-all">Show inactive</Label>
        </div>
      </form>
      <ActionsContext.Provider value={actions}>
        <DataTable
          table={table}
          layout={LAYOUT}
          label="Products"
          empty={
            <Empty className="border">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <PackageIcon />
                </EmptyMedia>
                <EmptyTitle>{filtered ? "Nothing matches" : "No products yet"}</EmptyTitle>
                <EmptyDescription>
                  {filtered
                    ? "Try another name or code."
                    : "Add what you sell, or build the list from the lines of your past invoices."}
                </EmptyDescription>
              </EmptyHeader>
              {!filtered && (canWrite || canBackfill) && (
                <EmptyContent className="flex-row flex-wrap justify-center">
                  {canBackfill && (
                    <Button variant="outline" onClick={() => setBackfill(true)}>
                      <SparklesIcon />
                      Build from invoices
                    </Button>
                  )}
                  {canWrite && (
                    <Button onClick={() => setEditing(null)}>
                      <PlusIcon />
                      Add product
                    </Button>
                  )}
                </EmptyContent>
              )}
            </Empty>
          }
        />
      </ActionsContext.Provider>
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
        <span>
          {data.total} product{data.total === 1 ? "" : "s"}
        </span>
        <DataPagination page={data.page} pageCount={data.pageCount} />
      </div>
      <ProductDialog
        open={editing !== undefined}
        onOpenChange={(o) => !o && setEditing(undefined)}
        existing={editing ?? null}
      />
      <BackfillDialog open={backfill} onOpenChange={setBackfill} />
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(o) => !o && setRemoving(null)}
        title="Delete this product?"
        description={removing ? `${removing.name}. No line uses it.` : ""}
        confirm="Delete"
        destructive
        onConfirm={() =>
          run(() => deleteProductFn({ data: { business, id: removing!.id } }), "Product deleted")
        }
      />
    </Page>
  )
}
