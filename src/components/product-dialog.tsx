/** Add or edit a product; and build the list from past invoice lines. */
import { PackageIcon } from "lucide-react"
import * as React from "react"
import { toast } from "sonner"
import { useAction } from "@/components/dialogs"
import { Money } from "@/components/money"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import { backfillProductsFn, createProductFn, updateProductFn } from "@/functions"
import { useAppInfo, useBusiness, useGst } from "@/hooks/use-app-info"
import { RATE_PRESETS } from "@/lib/mira"
import { formatRate, minorToDecimal, parseMoney } from "@/lib/money"
import type { ProductInput } from "@/lib/schemas"
import type { TaxCategory } from "@/lib/totals"
import type { BackfillResult, Product } from "@/server/products"

const taxKey = (c: TaxCategory, r: number) => (c === "standard" ? `standard:${r}` : c)
const parseTax = (k: string) =>
  k.startsWith("standard:")
    ? { taxCategory: "standard" as const, taxRate: Number(k.slice(9)) }
    : { taxCategory: k as TaxCategory, taxRate: 0 }

/** Mounted only while open, so every opening starts from the product (or blank). */
export function ProductDialog(props: React.ComponentProps<typeof ProductDialogBody>) {
  return props.open ? <ProductDialogBody {...props} /> : null
}

function ProductDialogBody({
  open,
  onOpenChange,
  existing,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  existing: Product | null
}) {
  const business = useBusiness()
  const info = useAppInfo()
  const gst = useGst()
  const { run, busy } = useAction()
  const [name, setName] = React.useState(existing?.name ?? "")
  const [unit, setUnit] = React.useState(existing?.unit ?? "")
  const [code, setCode] = React.useState(existing?.code ?? "")
  const [rate, setRate] = React.useState(existing ? minorToDecimal(existing.rate) : "")
  const [tax, setTax] = React.useState(
    existing
      ? taxKey(existing.taxCategory, existing.taxRate)
      : gst
        ? `standard:${info.business.defaultTaxRate}`
        : "out_of_scope"
  )
  const [notes, setNotes] = React.useState(existing?.notes ?? "")
  const [active, setActive] = React.useState(existing?.active ?? true)
  const [errors, setErrors] = React.useState<Record<string, string>>({})
  const presets = RATE_PRESETS.some((p) => p.rate === info.business.defaultTaxRate)
    ? RATE_PRESETS
    : [
        ...RATE_PRESETS,
        {
          label: `GST ${formatRate(info.business.defaultTaxRate)}`,
          rate: info.business.defaultTaxRate,
        },
      ]

  async function save() {
    const e: Record<string, string> = {}
    const minor = rate.trim() ? parseMoney(rate) : 0
    if (!name.trim()) e.name = "Name the product."
    if (minor === null || minor < 0) e.rate = "An amount, up to 2 decimals."
    setErrors(e)
    if (Object.keys(e).length) return
    const product: ProductInput = {
      name: name.trim(),
      unit: unit.trim(),
      code: code.trim(),
      notes: notes.trim(),
      rate: minor!,
      ...parseTax(tax),
      active,
    }
    const ok = await run(
      async () => {
        if (existing) await updateProductFn({ data: { business, id: existing.id, product } })
        else await createProductFn({ data: { business, product } })
        return true
      },
      existing ? "Product saved" : "Product added"
    )
    if (ok) onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{existing ? "Edit product" : "Add a product"}</DialogTitle>
          <DialogDescription>
            Picked on a line, it fills the description, unit{gst ? ", rate and GST" : " and rate"}.
          </DialogDescription>
        </DialogHeader>
        <FieldGroup className="grid gap-4 sm:grid-cols-2">
          <Field className="sm:col-span-2" data-invalid={Boolean(errors.name) || undefined}>
            <FieldLabel htmlFor="pr-name">Name</FieldLabel>
            <Input
              id="pr-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Coconut cadjan roofing"
            />
            {errors.name && (
              <FieldDescription className="text-destructive">{errors.name}</FieldDescription>
            )}
          </Field>
          <Field>
            <FieldLabel htmlFor="pr-unit">Unit</FieldLabel>
            <Input
              id="pr-unit"
              value={unit}
              onChange={(e) => setUnit(e.target.value)}
              placeholder="Bundle, Roll, Bag…"
              list="pr-units"
            />
            <datalist id="pr-units">
              {["Bundle", "Roll", "Bag", "Pack", "Piece", "Box", "Kg", "Metre", "Hour", "Day"].map(
                (u) => (
                  <option key={u} value={u} />
                )
              )}
            </datalist>
          </Field>
          <Field>
            <FieldLabel htmlFor="pr-code">Code (optional)</FieldLabel>
            <Input id="pr-code" value={code} onChange={(e) => setCode(e.target.value)} />
          </Field>
          <Field
            className={gst ? undefined : "sm:col-span-2"}
            data-invalid={Boolean(errors.rate) || undefined}
          >
            <FieldLabel htmlFor="pr-rate">Default rate{gst && ", excl. GST"}</FieldLabel>
            <Input
              id="pr-rate"
              inputMode="decimal"
              value={rate}
              onChange={(e) => setRate(e.target.value)}
              placeholder="0.00"
            />
            <FieldDescription>
              {errors.rate ?? "In the document's currency; change it on any line."}
            </FieldDescription>
          </Field>
          {gst && (
            <Field>
              <FieldLabel htmlFor="pr-tax">GST</FieldLabel>
              <NativeSelect
                id="pr-tax"
                className="w-full"
                value={tax}
                onChange={(e) => setTax(e.target.value)}
              >
                {presets.map((p) => (
                  <NativeSelectOption key={p.rate} value={`standard:${p.rate}`}>
                    {p.label}
                  </NativeSelectOption>
                ))}
                <NativeSelectOption value="zero">Zero-rated (0%)</NativeSelectOption>
                <NativeSelectOption value="exempt">Exempt</NativeSelectOption>
                <NativeSelectOption value="out_of_scope">Out of scope</NativeSelectOption>
              </NativeSelect>
            </Field>
          )}
          <Field className="sm:col-span-2">
            <FieldLabel htmlFor="pr-notes">Second line (optional)</FieldLabel>
            <Textarea
              id="pr-notes"
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Size, grade, delivery terms…"
            />
          </Field>
          <div className="flex min-h-11 items-center gap-2 sm:col-span-2">
            <Checkbox
              id="pr-active"
              checked={active}
              onCheckedChange={(c) => setActive(c === true)}
            />
            <Label htmlFor="pr-active">Active (offered on new lines)</Label>
          </div>
        </FieldGroup>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button disabled={busy} onClick={() => void save()}>
            {existing ? "Save" : "Add product"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/**
 * Builds the product list from the business's past lines: first a preview of
 * what would be created and linked, then, on confirm, the real thing.
 */
export function BackfillDialog(props: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return props.open ? <BackfillDialogBody {...props} /> : null
}

function BackfillDialogBody({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const business = useBusiness()
  const { run, busy } = useAction()
  const [preview, setPreview] = React.useState<BackfillResult | null>(null)
  const [error, setError] = React.useState<string | null>(null)

  React.useEffect(() => {
    let cancelled = false
    backfillProductsFn({ data: { business, commit: false } }).then(
      (r) => !cancelled && setPreview(r),
      (e: unknown) => !cancelled && setError(e instanceof Error ? e.message : "Could not look.")
    )
    return () => {
      cancelled = true
    }
  }, [business])

  const newOnes = preview?.items.filter((i) => !i.existingId).length ?? 0

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[88svh] flex-col sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Build from past invoices</DialogTitle>
          <DialogDescription>
            One product per item (first line of the description, and unit) on lines that have no
            product yet. Each product takes the rate of its latest line. Nothing on the documents
            changes except the link.
          </DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {error ? (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : !preview ? (
            <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
              <Spinner /> Looking at past lines…
            </div>
          ) : preview.items.length === 0 ? (
            <p className="py-4 text-sm text-muted-foreground">
              Every line already names a product. Nothing to do.
            </p>
          ) : (
            <>
              <p className="mb-2 text-sm">
                {newOnes} new product{newOnes === 1 ? "" : "s"}, {preview.linked} line
                {preview.linked === 1 ? "" : "s"} linked.
              </p>
              <ul className="flex flex-col gap-1 text-sm" aria-label="Items found">
                {preview.items.map((i) => (
                  <li
                    key={`${i.name}|${i.unit}`}
                    className="flex items-center gap-2 rounded-md border px-3 py-2"
                  >
                    <PackageIcon className="size-4 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{i.name}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {[
                          i.unit || "no unit",
                          `${i.lines} line${i.lines === 1 ? "" : "s"}`,
                          i.existingId ? "existing product" : "new",
                        ].join(" · ")}
                      </span>
                    </span>
                    <Money value={i.rate} hideCurrency className="shrink-0" />
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            disabled={busy || !preview || preview.items.length === 0}
            onClick={async () => {
              const done = await run(() => backfillProductsFn({ data: { business, commit: true } }))
              if (done) {
                onOpenChange(false)
                toast.success(
                  `${done.created} product${done.created === 1 ? "" : "s"} added, ${done.linked} line${done.linked === 1 ? "" : "s"} linked`
                )
              }
            }}
          >
            Create and link
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
