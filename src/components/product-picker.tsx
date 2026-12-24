/**
 * Picks a product from the list for a document line: searchable by name or
 * code, one tap to choose. The line takes the product's text, unit, rate and
 * GST, all still editable.
 */
import { PackageIcon, SearchIcon } from "lucide-react"
import * as React from "react"
import { Money } from "@/components/money"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"
import { useGst } from "@/hooks/use-app-info"
import { formatRate } from "@/lib/money"
import { TAX_CATEGORY_LABELS } from "@/lib/totals"
import type { ProductOption } from "@/server/products"

export function ProductPicker({
  open,
  onOpenChange,
  products,
  currentId,
  currency,
  onPick,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  products: ReadonlyArray<ProductOption>
  /** The product the line names now, if any. */
  currentId?: string | null
  currency: string
  /** A product, or null to unlink the line from its product. */
  onPick: (product: ProductOption | null) => void
}) {
  const gst = useGst()
  const [q, setQ] = React.useState("")
  const needle = q.trim().toLowerCase()
  const shown = needle
    ? products.filter(
        (p) => p.name.toLowerCase().includes(needle) || p.code.toLowerCase().includes(needle)
      )
    : products
  const pick = (product: ProductOption | null) => {
    onPick(product)
    onOpenChange(false)
    setQ("")
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[88svh] flex-col sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Pick a product</DialogTitle>
          <DialogDescription>Fills the line; you can still change it.</DialogDescription>
        </DialogHeader>
        <InputGroup>
          <InputGroupAddon>
            <SearchIcon />
          </InputGroupAddon>
          <InputGroupInput
            type="search"
            placeholder="Name or code"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            aria-label="Search products"
            autoFocus
          />
        </InputGroup>
        <div className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1">
          {shown.length ? (
            <ul className="flex flex-col gap-1" aria-label="Products">
              {shown.map((p) => (
                <li key={p.id}>
                  <button
                    type="button"
                    onClick={() => pick(p)}
                    aria-current={p.id === currentId || undefined}
                    className="flex min-h-11 w-full items-center gap-3 rounded-md border px-3 py-2 text-left text-sm transition-colors outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 aria-[current]:border-primary aria-[current]:bg-muted"
                  >
                    <PackageIcon className="size-4 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{p.name}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {[
                          p.unit || null,
                          p.code || null,
                          !gst
                            ? null
                            : p.taxCategory === "standard"
                              ? `GST ${formatRate(p.taxRate)}`
                              : TAX_CATEGORY_LABELS[p.taxCategory],
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </span>
                    <Money value={p.rate} currency={currency} className="shrink-0" />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <Empty className="border">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <PackageIcon />
                </EmptyMedia>
                <EmptyTitle>{products.length ? "Nothing matches" : "No products yet"}</EmptyTitle>
                <EmptyDescription>
                  {products.length
                    ? "Try another name or code."
                    : "Add products on the Products page to pick them here."}
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          )}
        </div>
        <DialogFooter>
          {currentId && (
            <Button variant="outline" onClick={() => pick(null)}>
              Unlink product
            </Button>
          )}
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
