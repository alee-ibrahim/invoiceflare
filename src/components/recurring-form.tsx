import { useNavigate, useRouter } from "@tanstack/react-router"
import { PackageIcon, PlusIcon, Trash2Icon } from "lucide-react"
import * as React from "react"
import { toast } from "sonner"
import { ConfirmDialog, useAction } from "@/components/dialogs"
import type { CustomerOption } from "@/components/document-editor"
import { Money } from "@/components/money"
import { Page, PageHeader } from "@/components/page-header"
import { ProductPicker } from "@/components/product-picker"
import { ProjectSelect } from "@/components/project-select"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { Textarea } from "@/components/ui/textarea"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { deleteRecurringFn, saveRecurringFn } from "@/functions"
import { useAppInfo, useBusiness, useCan, useGst } from "@/hooks/use-app-info"
import { formatDay } from "@/lib/dates"
import { NO_GST } from "@/lib/gst"
import { RATE_PRESETS } from "@/lib/mira"
import {
  FX_SCALE,
  formatFx,
  formatQuantity,
  minorToDecimal,
  parseFx,
  parseMoney,
  parseQuantity,
} from "@/lib/money"
import type {
  RecurringDocumentTemplate,
  RecurringExpenseTemplate,
  RecurringInput,
} from "@/lib/schemas"
import { EXPENSE_CATEGORIES, PAYMENT_METHODS, PAYMENT_METHOD_LABELS } from "@/lib/schemas"
import type { Frequency } from "@/lib/schedule"
import { FREQUENCIES, FREQUENCY_LABELS, describeSchedule, nextRun } from "@/lib/schedule"
import type { TaxCategory } from "@/lib/totals"
import { computeTotals, taxIncluded } from "@/lib/totals"
import { productDescription } from "@/lib/products"
import type { ProductOption } from "@/server/products"
import type { ProjectOption } from "@/server/projects"
import type { RecurringDetail } from "@/server/recurring"

type Kind = "invoice" | "quote" | "expense"

interface LineState {
  key: string
  description: string
  unit: string
  quantity: string
  rate: string
  tax: string
  productId: string | null
}

let n = 0
const key = () => `r-${++n}`

const taxKey = (c: TaxCategory, r: number) => (c === "standard" ? `standard:${r}` : c)
const parseTax = (k: string) =>
  k.startsWith("standard:")
    ? { taxCategory: "standard" as const, taxRate: Number(k.slice(9)) }
    : { taxCategory: k as TaxCategory, taxRate: 0 }

export function RecurringForm({
  existing,
  customers,
  products = [],
  projects = [],
}: {
  existing?: RecurringDetail
  customers: Array<CustomerOption>
  products?: Array<ProductOption>
  projects?: Array<ProjectOption>
}) {
  const business = useBusiness()
  const info = useAppInfo()
  const registered = useGst()
  const navigate = useNavigate()
  const router = useRouter()
  const canDelete = useCan("delete")
  const { run } = useAction()
  const b = info.business
  const docTemplate =
    existing && existing.kind !== "expense"
      ? (existing.template as RecurringDocumentTemplate)
      : null
  const expTemplate =
    existing?.kind === "expense" ? (existing.template as RecurringExpenseTemplate) : null

  const [kind, setKind] = React.useState<Kind>(existing?.kind ?? "invoice")
  const [name, setName] = React.useState(existing?.name ?? "")
  const [frequency, setFrequency] = React.useState<Frequency>(existing?.frequency ?? "monthly")
  const [every, setEvery] = React.useState(String(existing?.every ?? 1))
  const [startDate, setStartDate] = React.useState(existing?.startDate ?? info.today)
  const [endDate, setEndDate] = React.useState(existing?.endDate ?? "")
  const [active, setActive] = React.useState(existing?.active ?? true)
  const [action, setAction] = React.useState<"draft" | "send">(existing?.action ?? "draft")
  // Invoices and quotes.
  const [customerId, setCustomerId] = React.useState(docTemplate?.customerId ?? "")
  const [currency, setCurrency] = React.useState<"MVR" | "USD">(
    docTemplate?.currency ?? expTemplate?.currency ?? "MVR"
  )
  const [fx, setFx] = React.useState(
    formatFx(
      docTemplate?.currency === "USD"
        ? docTemplate.exchangeRate
        : expTemplate?.currency === "USD"
          ? expTemplate.exchangeRate
          : b.usdRate
    )
  )
  const [days, setDays] = React.useState(
    String(docTemplate?.days ?? (kind === "quote" ? b.quoteValidityDays : b.paymentTermsDays))
  )
  const [lines, setLines] = React.useState<Array<LineState>>(
    docTemplate?.lines.map((l) => ({
      key: key(),
      description: l.description,
      unit: l.unit,
      quantity: formatQuantity(l.quantity).replace(/,/g, ""),
      rate: minorToDecimal(l.rate),
      tax: taxKey(l.taxCategory, l.taxRate),
      productId: l.productId ?? null,
    })) ?? [
      {
        key: key(),
        description: "",
        unit: "",
        quantity: "1",
        rate: "",
        tax: `standard:${b.defaultTaxRate}`,
        productId: null,
      },
    ]
  )
  const [projectId, setProjectId] = React.useState(
    docTemplate?.projectId ?? expTemplate?.projectId ?? ""
  )
  const [picking, setPicking] = React.useState<string | null>(null)
  const pickProduct = (product: ProductOption | null) => {
    if (!picking) return
    setLines((ls) =>
      ls.map((x) =>
        x.key !== picking
          ? x
          : product
            ? {
                ...x,
                description: productDescription(product),
                unit: product.unit,
                rate: minorToDecimal(product.rate),
                tax: taxKey(product.taxCategory, product.taxRate),
                productId: product.id,
              }
            : { ...x, productId: null }
      )
    )
  }
  const [notes, setNotes] = React.useState(docTemplate?.notes ?? "")
  // Expenses.
  const [vendor, setVendor] = React.useState(expTemplate?.vendor ?? "")
  const [vendorTin, setVendorTin] = React.useState(expTemplate?.vendorTin ?? "")
  const [category, setCategory] = React.useState<string>(expTemplate?.category ?? "Rent")
  const [amount, setAmount] = React.useState(expTemplate ? minorToDecimal(expTemplate.amount) : "")
  const [gst, setGst] = React.useState(expTemplate ? minorToDecimal(expTemplate.gst) : "")
  const [claimable, setClaimable] = React.useState(expTemplate?.gstClaimable ?? true)
  const [method, setMethod] = React.useState<(typeof PAYMENT_METHODS)[number]>(
    expTemplate?.paymentMethod ?? "bank_transfer"
  )
  const [description, setDescription] = React.useState(expTemplate?.description ?? "")
  const [saving, setSaving] = React.useState(false)
  const [confirmDelete, setConfirmDelete] = React.useState(false)

  const parsedLines = lines.map((l) => ({
    description: l.description.trim(),
    unit: l.unit.trim(),
    quantity: parseQuantity(l.quantity),
    rate: parseMoney(l.rate),
    ...(registered ? parseTax(l.tax) : NO_GST),
    productId: l.productId,
  }))
  const total = computeTotals(
    parsedLines.map((l) => ({ ...l, quantity: l.quantity ?? 0, rate: l.rate ?? 0 })),
    "document"
  ).total
  const everyN = Math.max(1, Math.min(24, Number(every) || 1))
  const preview: Array<string> = []
  for (
    let d: string | null = startDate;
    d && preview.length < 3;
    d = nextRun({ frequency, every: everyN, startDate, endDate: endDate || null }, d)
  ) {
    if (d >= info.today) preview.push(d)
  }

  function build(): RecurringInput | string {
    if (!name.trim()) return "Name the schedule."
    const fxValue = currency === "MVR" ? FX_SCALE : parseFx(fx)
    if (!fxValue) return "Enter the exchange rate."
    const schedule = {
      name: name.trim(),
      frequency,
      every: everyN,
      startDate,
      endDate: endDate || null,
      active,
    }
    if (kind === "expense") {
      const amountMinor = parseMoney(amount)
      const gstMinor = registered && gst.trim() ? parseMoney(gst) : 0
      if (!vendor.trim()) return "Who is paid?"
      if (amountMinor === null || amountMinor < 0) return "Enter the amount."
      if (gstMinor === null || gstMinor > amountMinor) return "Check the GST."
      return {
        kind,
        ...schedule,
        action: "draft",
        template: {
          vendor: vendor.trim(),
          vendorTin: vendorTin.trim(),
          billNumber: "",
          category,
          description: description.trim(),
          currency,
          exchangeRate: fxValue,
          amount: amountMinor,
          gst: gstMinor,
          gstClaimable: registered && claimable,
          paymentMethod: method,
          projectId: projectId || null,
        },
      }
    }
    if (!customerId) return "Pick a customer."
    if (parsedLines.some((l) => !l.description || l.quantity === null || l.rate === null)) {
      return "Every line needs a description, quantity and rate."
    }
    return {
      kind,
      ...schedule,
      action,
      template: {
        customerId,
        currency,
        exchangeRate: fxValue,
        taxMode: "document",
        lines: parsedLines.map((l) => ({ ...l, quantity: l.quantity!, rate: l.rate! })),
        notes: notes.trim(),
        terms: kind === "quote" ? b.quoteTerms : b.invoiceTerms,
        reference: "",
        days: Math.max(0, Number(days) || 0),
        projectId: projectId || null,
      },
    }
  }

  async function save() {
    const input = build()
    if (typeof input === "string") return void toast.error(input)
    setSaving(true)
    try {
      const id = await saveRecurringFn({
        data: { business, id: existing?.id ?? null, schedule: input },
      })
      toast.success("Schedule saved")
      await router.invalidate()
      void navigate({ from: "/b/$business", to: "/b/$business/recurring/$id", params: { id } })
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save.")
    } finally {
      setSaving(false)
    }
  }

  return (
    <Page width="narrow">
      <PageHeader
        title={existing ? existing.name : "New schedule"}
        description={
          existing
            ? `${describeSchedule(existing.frequency, existing.every)} · ${existing.runs} run${existing.runs === 1 ? "" : "s"} so far${existing.nextDate ? ` · next ${formatDay(existing.nextDate)}` : ""}`
            : "Made automatically by the daily run, from the start date on."
        }
        actions={
          <>
            {existing && canDelete && (
              <Button variant="outline" onClick={() => setConfirmDelete(true)}>
                <Trash2Icon />
                Delete
              </Button>
            )}
            <Button disabled={saving} onClick={() => void save()}>
              Save schedule
            </Button>
          </>
        }
      />
      {existing?.lastError && (
        <p className="rounded-lg border border-red-500/30 bg-red-500/5 p-3 text-sm text-red-700 dark:text-red-300">
          Last run failed: {existing.lastError}
        </p>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Schedule</CardTitle>
        </CardHeader>
        <CardContent>
          <FieldGroup className="grid gap-4 sm:grid-cols-2">
            <Field className="sm:col-span-2">
              <FieldLabel>Creates</FieldLabel>
              <ToggleGroup
                value={[kind]}
                onValueChange={(v: Array<string>) => v[0] && !existing && setKind(v[0] as Kind)}
                variant="outline"
                aria-label="What the schedule creates"
                disabled={Boolean(existing)}
              >
                <ToggleGroupItem value="invoice">Invoices</ToggleGroupItem>
                <ToggleGroupItem value="quote">Quotes</ToggleGroupItem>
                <ToggleGroupItem value="expense">Expenses</ToggleGroupItem>
              </ToggleGroup>
            </Field>
            <Field className="sm:col-span-2">
              <FieldLabel htmlFor="rc-name">Name</FieldLabel>
              <Input
                id="rc-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Monthly maintenance, Office rent…"
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="rc-every">Every</FieldLabel>
              <div className="flex gap-2">
                <Input
                  id="rc-every"
                  className="w-20"
                  inputMode="numeric"
                  value={every}
                  onChange={(e) => setEvery(e.target.value)}
                />
                <NativeSelect
                  className="w-full"
                  value={frequency}
                  onChange={(e) => setFrequency(e.target.value as Frequency)}
                  aria-label="Frequency"
                >
                  {FREQUENCIES.map((f) => (
                    <NativeSelectOption key={f} value={f}>
                      {everyN === 1 ? FREQUENCY_LABELS[f].one : FREQUENCY_LABELS[f].many}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </div>
            </Field>
            <Field>
              <FieldLabel htmlFor="rc-start">Starts</FieldLabel>
              <Input
                id="rc-start"
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="rc-end">Ends (optional)</FieldLabel>
              <Input
                id="rc-end"
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel>Next runs</FieldLabel>
              <p className="flex min-h-8 items-center text-sm text-muted-foreground">
                {preview.length ? preview.map(formatDay).join(", ") : "None"}
              </p>
            </Field>
            {kind !== "expense" && (
              <Field className="sm:col-span-2">
                <FieldLabel>Each time</FieldLabel>
                <ToggleGroup
                  value={[action]}
                  onValueChange={(v: Array<string>) => v[0] && setAction(v[0] as "draft" | "send")}
                  variant="outline"
                  aria-label="What happens each time"
                >
                  <ToggleGroupItem value="draft">Create a draft</ToggleGroupItem>
                  <ToggleGroupItem value="send">Issue and email it</ToggleGroupItem>
                </ToggleGroup>
                <FieldDescription>
                  {action === "send"
                    ? `Emailed to the customer's contacts ticked for ${kind === "quote" ? "quotes" : "invoices"}.${info.emailProblem ? ` Email is not ready: ${info.emailProblem}` : ""}`
                    : "You review and send it yourself."}
                </FieldDescription>
              </Field>
            )}
            {projects.length > 0 && (
              <Field className="sm:col-span-2">
                <FieldLabel htmlFor="rc-project">Project</FieldLabel>
                <ProjectSelect
                  id="rc-project"
                  projects={projects}
                  value={projectId}
                  onChange={setProjectId}
                />
              </Field>
            )}
            <div className="flex min-h-11 items-center gap-2 sm:col-span-2">
              <Checkbox
                id="rc-active"
                checked={active}
                onCheckedChange={(c) => setActive(c === true)}
              />
              <Label htmlFor="rc-active">Active</Label>
            </div>
          </FieldGroup>
        </CardContent>
      </Card>

      {kind !== "expense" ? (
        <Card>
          <CardHeader>
            <CardTitle>{kind === "invoice" ? "Invoice" : "Quote"}</CardTitle>
            <CardDescription>
              Each one is dated on its run day. Total each time:{" "}
              <Money value={total} currency={currency} />
            </CardDescription>
          </CardHeader>
          <CardContent>
            <FieldGroup className="grid gap-4 sm:grid-cols-2">
              <Field className="sm:col-span-2">
                <FieldLabel htmlFor="rc-customer">Customer</FieldLabel>
                <NativeSelect
                  id="rc-customer"
                  className="w-full"
                  value={customerId}
                  onChange={(e) => setCustomerId(e.target.value)}
                >
                  <NativeSelectOption value="">Choose a customer…</NativeSelectOption>
                  {customers.map((c) => (
                    <NativeSelectOption key={c.id} value={c.id}>
                      {c.name}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </Field>
              <Field>
                <FieldLabel htmlFor="rc-days">
                  {kind === "invoice" ? "Due after (days)" : "Valid for (days)"}
                </FieldLabel>
                <Input
                  id="rc-days"
                  inputMode="numeric"
                  value={days}
                  onChange={(e) => setDays(e.target.value)}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="rc-currency">Currency</FieldLabel>
                <NativeSelect
                  id="rc-currency"
                  className="w-full"
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value as "MVR" | "USD")}
                >
                  <NativeSelectOption value="MVR">MVR</NativeSelectOption>
                  <NativeSelectOption value="USD">USD</NativeSelectOption>
                </NativeSelect>
              </Field>
              {currency !== "MVR" && (
                <Field>
                  <FieldLabel htmlFor="rc-fx">Exchange rate (MVR per USD)</FieldLabel>
                  <Input
                    id="rc-fx"
                    inputMode="decimal"
                    value={fx}
                    onChange={(e) => setFx(e.target.value)}
                  />
                </Field>
              )}
            </FieldGroup>
            <div className="@container mt-4 flex flex-col gap-3">
              {lines.map((l, i) => (
                <div
                  key={l.key}
                  className={`grid grid-cols-2 gap-2 rounded-lg border p-3 @2xl:border-0 @2xl:p-0 ${registered ? "@2xl:grid-cols-[minmax(0,1fr)_5rem_6rem_7rem_9rem_2.5rem]" : "@2xl:grid-cols-[minmax(0,1fr)_5rem_6rem_7rem_2.5rem]"}`}
                >
                  <div className="col-span-2 flex min-w-0 gap-2 @2xl:col-span-1">
                    <Input
                      className="min-w-0 flex-1"
                      placeholder="Description"
                      aria-label={`Line ${i + 1} description`}
                      value={l.description}
                      onChange={(e) =>
                        setLines((ls) =>
                          ls.map((x) =>
                            x.key === l.key ? { ...x, description: e.target.value } : x
                          )
                        )
                      }
                    />
                    {products.length > 0 && (
                      <Button
                        variant={l.productId ? "secondary" : "outline"}
                        size="icon"
                        className="shrink-0"
                        aria-label={`Pick a product for line ${i + 1}`}
                        onClick={() => setPicking(l.key)}
                      >
                        <PackageIcon />
                      </Button>
                    )}
                  </div>
                  <Input
                    placeholder="Unit"
                    aria-label={`Line ${i + 1} unit`}
                    value={l.unit}
                    onChange={(e) =>
                      setLines((ls) =>
                        ls.map((x) => (x.key === l.key ? { ...x, unit: e.target.value } : x))
                      )
                    }
                  />
                  <Input
                    className="text-right"
                    inputMode="decimal"
                    placeholder="Qty"
                    aria-label={`Line ${i + 1} quantity`}
                    value={l.quantity}
                    onChange={(e) =>
                      setLines((ls) =>
                        ls.map((x) => (x.key === l.key ? { ...x, quantity: e.target.value } : x))
                      )
                    }
                  />
                  <Input
                    className="text-right"
                    inputMode="decimal"
                    placeholder="Rate"
                    aria-label={`Line ${i + 1} rate`}
                    value={l.rate}
                    onChange={(e) =>
                      setLines((ls) =>
                        ls.map((x) => (x.key === l.key ? { ...x, rate: e.target.value } : x))
                      )
                    }
                  />
                  {registered && (
                    <NativeSelect
                      className="w-full"
                      value={l.tax}
                      aria-label={`Line ${i + 1} GST`}
                      onChange={(e) =>
                        setLines((ls) =>
                          ls.map((x) => (x.key === l.key ? { ...x, tax: e.target.value } : x))
                        )
                      }
                    >
                      {RATE_PRESETS.map((p) => (
                        <NativeSelectOption key={p.rate} value={`standard:${p.rate}`}>
                          {p.label}
                        </NativeSelectOption>
                      ))}
                      <NativeSelectOption value="zero">Zero-rated</NativeSelectOption>
                      <NativeSelectOption value="exempt">Exempt</NativeSelectOption>
                      <NativeSelectOption value="out_of_scope">Out of scope</NativeSelectOption>
                    </NativeSelect>
                  )}
                  <Button
                    variant="ghost"
                    size="icon"
                    className={registered ? undefined : "justify-self-end"}
                    aria-label={`Remove line ${i + 1}`}
                    disabled={lines.length === 1}
                    onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}
                  >
                    <Trash2Icon />
                  </Button>
                </div>
              ))}
              <div>
                <Button
                  variant="outline"
                  onClick={() =>
                    setLines((ls) => [
                      ...ls,
                      {
                        key: key(),
                        description: "",
                        unit: "",
                        quantity: "1",
                        rate: "",
                        tax: `standard:${b.defaultTaxRate}`,
                        productId: null,
                      },
                    ])
                  }
                >
                  <PlusIcon />
                  Add line
                </Button>
              </div>
              <ProductPicker
                open={picking !== null}
                onOpenChange={(o) => !o && setPicking(null)}
                products={products}
                currentId={lines.find((x) => x.key === picking)?.productId ?? null}
                currency={currency}
                onPick={pickProduct}
              />
              <Field>
                <FieldLabel htmlFor="rc-notes">Notes</FieldLabel>
                <Textarea
                  id="rc-notes"
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                />
              </Field>
            </div>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>Expense</CardTitle>
            <CardDescription>Recorded on each run day, as paid.</CardDescription>
          </CardHeader>
          <CardContent>
            <FieldGroup className="grid gap-4 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="rc-vendor">Paid to</FieldLabel>
                <Input id="rc-vendor" value={vendor} onChange={(e) => setVendor(e.target.value)} />
              </Field>
              {registered && (
                <Field>
                  <FieldLabel htmlFor="rc-vtin">Supplier TIN</FieldLabel>
                  <Input
                    id="rc-vtin"
                    value={vendorTin}
                    onChange={(e) => setVendorTin(e.target.value)}
                  />
                </Field>
              )}
              <Field>
                <FieldLabel htmlFor="rc-cat">Category</FieldLabel>
                <NativeSelect
                  id="rc-cat"
                  className="w-full"
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                >
                  {EXPENSE_CATEGORIES.map((c) => (
                    <NativeSelectOption key={c} value={c}>
                      {c}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </Field>
              <Field>
                <FieldLabel htmlFor="rc-method">Paid by</FieldLabel>
                <NativeSelect
                  id="rc-method"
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
                <FieldLabel htmlFor="rc-ecur">Currency</FieldLabel>
                <NativeSelect
                  id="rc-ecur"
                  className="w-full"
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value as "MVR" | "USD")}
                >
                  <NativeSelectOption value="MVR">MVR</NativeSelectOption>
                  <NativeSelectOption value="USD">USD</NativeSelectOption>
                </NativeSelect>
              </Field>
              {currency !== "MVR" ? (
                <Field>
                  <FieldLabel htmlFor="rc-efx">Exchange rate</FieldLabel>
                  <Input
                    id="rc-efx"
                    inputMode="decimal"
                    value={fx}
                    onChange={(e) => setFx(e.target.value)}
                  />
                </Field>
              ) : (
                // Keeps the total and its GST side by side.
                registered && <div className="hidden sm:block" />
              )}
              <Field className={!registered && currency === "MVR" ? "sm:col-span-2" : undefined}>
                <FieldLabel htmlFor="rc-amount">Total{registered && " incl. GST"}</FieldLabel>
                <Input
                  id="rc-amount"
                  inputMode="decimal"
                  value={amount}
                  onChange={(e) => {
                    setAmount(e.target.value)
                    const m = parseMoney(e.target.value)
                    if (m !== null) setGst(minorToDecimal(taxIncluded(m, b.defaultTaxRate)))
                  }}
                />
              </Field>
              {registered && (
                <>
                  <Field>
                    <FieldLabel htmlFor="rc-gst">GST</FieldLabel>
                    <Input
                      id="rc-gst"
                      inputMode="decimal"
                      value={gst}
                      onChange={(e) => setGst(e.target.value)}
                    />
                  </Field>
                  <div className="flex min-h-11 items-center gap-2 sm:col-span-2">
                    <Checkbox
                      id="rc-claim"
                      checked={claimable}
                      onCheckedChange={(c) => setClaimable(c === true)}
                    />
                    <Label htmlFor="rc-claim">Claim the GST as input tax</Label>
                  </div>
                </>
              )}
              <Field className="sm:col-span-2">
                <FieldLabel htmlFor="rc-desc">Description</FieldLabel>
                <Textarea
                  id="rc-desc"
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                />
              </Field>
            </FieldGroup>
          </CardContent>
        </Card>
      )}

      {existing && (
        <ConfirmDialog
          open={confirmDelete}
          onOpenChange={setConfirmDelete}
          title={`Delete "${existing.name}"?`}
          description="Nothing more is created. Documents and expenses it already made stay."
          confirm="Delete"
          destructive
          onConfirm={async () => {
            const ok = await run(
              () => deleteRecurringFn({ data: { business, id: existing.id } }),
              "Schedule deleted"
            )
            if (ok !== undefined)
              void navigate({ from: "/b/$business", to: "/b/$business/recurring" })
          }}
        />
      )}
    </Page>
  )
}
