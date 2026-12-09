/** Add or edit an expense, with a receipt photo straight from the phone's camera. */
import { CameraIcon, FileIcon, XIcon } from "lucide-react"
import * as React from "react"
import { toast } from "sonner"
import { useAction } from "@/components/dialogs"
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
import { Textarea } from "@/components/ui/textarea"
import { createExpenseFn, removeReceiptFn, updateExpenseFn } from "@/functions"
import { useAppInfo, useBusiness } from "@/hooks/use-app-info"
import { FX_SCALE, formatFx, minorToDecimal, parseFx, parseMoney } from "@/lib/money"
import type { ExpenseInput } from "@/lib/schemas"
import { EXPENSE_CATEGORIES, PAYMENT_METHODS, PAYMENT_METHOD_LABELS } from "@/lib/schemas"
import { taxIncluded } from "@/lib/totals"
import type { Expense } from "@/server/expenses"

export async function uploadReceipt(
  business: string,
  expenseId: string,
  file: File
): Promise<void> {
  const body = new FormData()
  body.append("file", file)
  const response = await fetch(`/b/${business}/_receipt/${expenseId}`, { method: "POST", body })
  if (!response.ok) {
    const data = (await response.json().catch(() => null)) as {
      error?: { message?: string }
    } | null
    throw new Error(data?.error?.message ?? "The receipt could not be uploaded.")
  }
}

/** Mounted only while open, so every opening starts from the expense (or blank). */
export function ExpenseDialog(props: React.ComponentProps<typeof ExpenseDialogBody>) {
  return props.open ? <ExpenseDialogBody {...props} /> : null
}

function ExpenseDialogBody({
  open,
  onOpenChange,
  existing,
  categories,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  existing: Expense | null
  categories: Array<string>
}) {
  const business = useBusiness()
  const info = useAppInfo()
  const { run, busy } = useAction()
  const [date, setDate] = React.useState(existing?.date ?? info.today)
  const [vendor, setVendor] = React.useState(existing?.vendor ?? "")
  const [vendorTin, setVendorTin] = React.useState(existing?.vendorTin ?? "")
  const [billNumber, setBillNumber] = React.useState(existing?.billNumber ?? "")
  const [category, setCategory] = React.useState<string>(
    existing?.category ?? EXPENSE_CATEGORIES[0]
  )
  const [description, setDescription] = React.useState(existing?.description ?? "")
  const [currency, setCurrency] = React.useState<"MVR" | "USD">(existing?.currency ?? "MVR")
  const [fx, setFx] = React.useState(
    formatFx(
      existing && existing.currency !== "MVR" ? existing.exchangeRate : info.business.usdRate
    )
  )
  const [amount, setAmount] = React.useState(existing ? minorToDecimal(existing.amount) : "")
  const [gst, setGst] = React.useState(existing ? minorToDecimal(existing.gst) : "")
  const [gstTouched, setGstTouched] = React.useState(Boolean(existing))
  const [claimable, setClaimable] = React.useState(existing?.gstClaimable ?? true)
  const [gstRate, setGstRate] = React.useState(existing?.gstRate ?? info.business.defaultTaxRate)
  const [expenditure, setExpenditure] = React.useState<"revenue" | "capital">(
    existing?.expenditure ?? "revenue"
  )
  const [method, setMethod] = React.useState<(typeof PAYMENT_METHODS)[number]>(
    (PAYMENT_METHODS as ReadonlyArray<string>).includes(existing?.paymentMethod ?? "")
      ? (existing!.paymentMethod as (typeof PAYMENT_METHODS)[number])
      : "bank_transfer"
  )
  const [file, setFile] = React.useState<File | null>(null)
  const [errors, setErrors] = React.useState<Record<string, string>>({})

  // GST follows the total at the default rate until it is typed in by hand.
  const onAmount = (value: string) => {
    setAmount(value)
    if (!gstTouched) {
      const minor = parseMoney(value)
      setGst(minor === null ? "" : minorToDecimal(taxIncluded(minor, gstRate)))
    }
  }

  const allCategories = [...new Set([...EXPENSE_CATEGORIES, ...categories])]

  async function save() {
    const e: Record<string, string> = {}
    const amountMinor = parseMoney(amount)
    const gstMinor = gst.trim() ? parseMoney(gst) : 0
    const fxValue = currency === "MVR" ? FX_SCALE : parseFx(fx)
    if (!vendor.trim()) e.vendor = "Who was paid?"
    if (amountMinor === null || amountMinor < 0) e.amount = "Enter the total paid."
    if (gstMinor === null || gstMinor < 0) e.gst = "An amount, or leave it empty."
    else if (amountMinor !== null && gstMinor > amountMinor) e.gst = "More than the total."
    if (!fxValue) e.fx = "Enter the MVR rate."
    setErrors(e)
    if (Object.keys(e).length) return
    const input: ExpenseInput = {
      date,
      vendor: vendor.trim(),
      vendorTin: vendorTin.trim(),
      billNumber: billNumber.trim(),
      category,
      description: description.trim(),
      currency,
      exchangeRate: fxValue!,
      amount: amountMinor!,
      gst: gstMinor!,
      gstClaimable: claimable,
      gstRate,
      expenditure,
      paymentMethod: method,
    }
    const ok = await run(
      async () => {
        const id = existing
          ? (await updateExpenseFn({ data: { business, id: existing.id, expense: input } }),
            existing.id)
          : await createExpenseFn({ data: { business, expense: input } })
        if (file) {
          try {
            await uploadReceipt(business, id, file)
          } catch (error) {
            toast.error(error instanceof Error ? error.message : "The receipt was not saved.")
          }
        }
        return id
      },
      existing ? "Expense saved" : "Expense recorded"
    )
    if (ok !== undefined) onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{existing ? "Edit expense" : "Record an expense"}</DialogTitle>
          <DialogDescription>
            Enter the receipt's total. GST is the tax shown on it.
          </DialogDescription>
        </DialogHeader>
        <FieldGroup className="grid gap-4 sm:grid-cols-2">
          <Field data-invalid={Boolean(errors.vendor) || undefined}>
            <FieldLabel htmlFor="ex-vendor">Paid to</FieldLabel>
            <Input
              id="ex-vendor"
              value={vendor}
              onChange={(e) => setVendor(e.target.value)}
              placeholder="Supplier"
            />
            {errors.vendor && (
              <FieldDescription className="text-destructive">{errors.vendor}</FieldDescription>
            )}
          </Field>
          <Field>
            <FieldLabel htmlFor="ex-date">Date</FieldLabel>
            <Input
              id="ex-date"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="ex-category">Category</FieldLabel>
            <NativeSelect
              id="ex-category"
              className="w-full"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
            >
              {allCategories.map((c) => (
                <NativeSelectOption key={c} value={c}>
                  {c}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
          <Field>
            <FieldLabel htmlFor="ex-method">Paid by</FieldLabel>
            <NativeSelect
              id="ex-method"
              className="w-full"
              value={method}
              onChange={(e) => setMethod(e.target.value as (typeof PAYMENT_METHODS)[number])}
            >
              {PAYMENT_METHODS.map((m) => (
                <NativeSelectOption key={m} value={m}>
                  {PAYMENT_METHOD_LABELS[m]}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
          <Field>
            <FieldLabel htmlFor="ex-currency">Currency</FieldLabel>
            <NativeSelect
              id="ex-currency"
              className="w-full"
              value={currency}
              onChange={(e) => setCurrency(e.target.value as "MVR" | "USD")}
            >
              <NativeSelectOption value="MVR">MVR</NativeSelectOption>
              <NativeSelectOption value="USD">USD</NativeSelectOption>
            </NativeSelect>
          </Field>
          {currency !== "MVR" ? (
            <Field data-invalid={Boolean(errors.fx) || undefined}>
              <FieldLabel htmlFor="ex-fx">Exchange rate (MVR per USD)</FieldLabel>
              <Input
                id="ex-fx"
                inputMode="decimal"
                value={fx}
                onChange={(e) => setFx(e.target.value)}
              />
            </Field>
          ) : (
            <div className="hidden sm:block" />
          )}
          <Field data-invalid={Boolean(errors.amount) || undefined}>
            <FieldLabel htmlFor="ex-amount">Total paid, incl. GST ({currency})</FieldLabel>
            <Input
              id="ex-amount"
              inputMode="decimal"
              value={amount}
              onChange={(e) => onAmount(e.target.value)}
              placeholder="0.00"
            />
            {errors.amount && (
              <FieldDescription className="text-destructive">{errors.amount}</FieldDescription>
            )}
          </Field>
          <Field data-invalid={Boolean(errors.gst) || undefined}>
            <FieldLabel htmlFor="ex-gst">GST on the receipt ({currency})</FieldLabel>
            <Input
              id="ex-gst"
              inputMode="decimal"
              value={gst}
              onChange={(e) => {
                setGst(e.target.value)
                setGstTouched(true)
              }}
              placeholder="0.00"
            />
            <FieldDescription>
              {errors.gst ?? "Filled in at the default rate; change it to match the receipt."}
            </FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="ex-tin">Supplier TIN</FieldLabel>
            <Input id="ex-tin" value={vendorTin} onChange={(e) => setVendorTin(e.target.value)} />
          </Field>
          <Field>
            <FieldLabel htmlFor="ex-bill">Bill / invoice number</FieldLabel>
            <Input
              id="ex-bill"
              value={billNumber}
              onChange={(e) => setBillNumber(e.target.value)}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="ex-rate">GST rate charged</FieldLabel>
            <NativeSelect
              id="ex-rate"
              className="w-full"
              value={String(gstRate)}
              onChange={(e) => setGstRate(Number(e.target.value))}
            >
              {[600, 800, 1200, 1600, 1700].map((r) => (
                <NativeSelectOption key={r} value={r}>
                  {r / 100}%
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
          <Field>
            <FieldLabel htmlFor="ex-kind">Expenditure</FieldLabel>
            <NativeSelect
              id="ex-kind"
              className="w-full"
              value={expenditure}
              onChange={(e) => setExpenditure(e.target.value as "revenue" | "capital")}
            >
              <NativeSelectOption value="revenue">Revenue (running costs)</NativeSelectOption>
              <NativeSelectOption value="capital">Capital (assets)</NativeSelectOption>
            </NativeSelect>
          </Field>
          <div className="flex min-h-11 items-start gap-2 sm:col-span-2">
            <Checkbox
              id="ex-claim"
              checked={claimable}
              onCheckedChange={(c) => setClaimable(c === true)}
              className="mt-0.5"
            />
            <div className="grid gap-1">
              <Label htmlFor="ex-claim">Claim the GST as input tax</Label>
              <p className="text-xs text-muted-foreground">
                Only with a full tax invoice (supplier and your TIN on it), for your taxable
                business.
              </p>
            </div>
          </div>
          <Field className="sm:col-span-2">
            <FieldLabel htmlFor="ex-desc">Description</FieldLabel>
            <Textarea
              id="ex-desc"
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </Field>
          <Field className="sm:col-span-2">
            <FieldLabel>Receipt</FieldLabel>
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" nativeButton={false} render={<label htmlFor="ex-camera" />}>
                <CameraIcon />
                Take photo
              </Button>
              <Button variant="outline" nativeButton={false} render={<label htmlFor="ex-file" />}>
                <FileIcon />
                Choose file
              </Button>
              <input
                id="ex-camera"
                type="file"
                accept="image/*"
                capture="environment"
                className="sr-only"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              />
              <input
                id="ex-file"
                type="file"
                accept="image/jpeg,image/png,image/webp,image/heic,application/pdf"
                className="sr-only"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              />
              {file && <span className="truncate text-sm">{file.name}</span>}
              {!file && existing?.hasReceipt && (
                <span className="flex items-center gap-1 text-sm">
                  <a
                    href={`/b/${business}/_receipt/${existing.id}`}
                    target="_blank"
                    rel="noreferrer"
                    className="underline underline-offset-4"
                  >
                    Current receipt
                  </a>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label="Remove receipt"
                    onClick={() =>
                      void run(
                        () => removeReceiptFn({ data: { business, id: existing.id } }),
                        "Receipt removed"
                      )
                    }
                  >
                    <XIcon />
                  </Button>
                </span>
              )}
            </div>
            <FieldDescription>
              A photo or PDF, up to 15 MB. Kept in R2 with the expense.
            </FieldDescription>
          </Field>
        </FieldGroup>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button disabled={busy} onClick={() => void save()}>
            {existing ? "Save" : "Record expense"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
