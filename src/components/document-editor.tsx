/**
 * The editor for quotes, invoices and credit notes. Totals are worked out as
 * you type with the same code the server uses (src/lib/totals.ts), so what you
 * see is exactly what is saved.
 */
import { Link, useNavigate, useRouter } from "@tanstack/react-router"
import { PackageIcon, PlusIcon, Trash2Icon, UserPlusIcon } from "lucide-react"
import * as React from "react"
import { toast } from "sonner"
import { DETAIL_PATHS } from "@/components/document-table"
import { Money } from "@/components/money"
import { Page, PageHeader } from "@/components/page-header"
import { ProductPicker } from "@/components/product-picker"
import { ProjectSelect } from "@/components/project-select"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { Textarea } from "@/components/ui/textarea"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { createDocumentFn, issueDocumentFn, openInvoicesFn, updateDocumentFn } from "@/functions"
import { useAppInfo, useBusiness, useCan, useGst } from "@/hooks/use-app-info"
import { addDays, formatDay } from "@/lib/dates"
import { NO_GST } from "@/lib/gst"
import { RATE_PRESETS } from "@/lib/mira"
import {
  FX_SCALE,
  formatFx,
  formatQuantity,
  formatRate,
  minorToDecimal,
  parseFx,
  parseMoney,
  parseQuantity,
  toMvr,
} from "@/lib/money"
import type { DocumentInput } from "@/lib/schemas"
import type { DocumentKind } from "@/lib/status"
import { KIND_LABELS } from "@/lib/status"
import type { TaxCategory, TaxMode } from "@/lib/totals"
import { TAX_CATEGORY_LABELS, computeTotals } from "@/lib/totals"
import { productDescription } from "@/lib/products"
import type { DocumentDetail, DocumentSummary } from "@/server/documents"
import type { ProductOption } from "@/server/products"
import type { ProjectOption } from "@/server/projects"

export interface CustomerOption {
  id: string
  name: string
  currency: "MVR" | "USD"
  paymentTermsDays: number | null
}

interface LineState {
  key: string
  description: string
  unit: string
  quantity: string
  rate: string
  tax: string
  /** The product the line was filled from; kept while the text is edited. */
  productId: string | null
}

/** "standard:800", "zero", "exempt", "out_of_scope". */
function taxKey(category: TaxCategory, rate: number): string {
  return category === "standard" ? `standard:${rate}` : category
}

function parseTaxKey(key: string): { taxCategory: TaxCategory; taxRate: number } {
  if (key.startsWith("standard:")) return { taxCategory: "standard", taxRate: Number(key.slice(9)) }
  return { taxCategory: key as TaxCategory, taxRate: 0 }
}

let lineCounter = 0
const newKey = () => `line-${++lineCounter}`

function TaxSelect({
  value,
  onChange,
  label,
  className,
  defaultRate,
}: {
  value: string
  onChange: (value: string) => void
  label: string
  className?: string
  defaultRate: number
}) {
  const presets = RATE_PRESETS.some((p) => p.rate === defaultRate)
    ? RATE_PRESETS
    : [...RATE_PRESETS, { label: `GST ${formatRate(defaultRate)}`, rate: defaultRate }]
  const known =
    presets.some((p) => `standard:${p.rate}` === value) || !value.startsWith("standard:")
  return (
    <NativeSelect
      className={className ?? "w-full"}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      aria-label={label}
    >
      {presets.map((p) => (
        <NativeSelectOption key={p.rate} value={`standard:${p.rate}`}>
          {p.label}
        </NativeSelectOption>
      ))}
      {!known && (
        <NativeSelectOption value={value}>
          GST {formatRate(Number(value.slice(9)))}
        </NativeSelectOption>
      )}
      <NativeSelectOption value="zero">Zero-rated (0%)</NativeSelectOption>
      <NativeSelectOption value="exempt">Exempt</NativeSelectOption>
      <NativeSelectOption value="out_of_scope">Out of scope</NativeSelectOption>
    </NativeSelect>
  )
}

export function DocumentEditor({
  kind,
  customers,
  existing,
  initialCustomerId,
  initialInvoiceId,
  initialProjectId,
  products = [],
  projects = [],
}: {
  kind: DocumentKind
  customers: Array<CustomerOption>
  existing?: DocumentDetail
  initialCustomerId?: string
  initialInvoiceId?: string
  initialProjectId?: string
  products?: Array<ProductOption>
  projects?: Array<ProjectOption>
}) {
  const business = useBusiness()
  const info = useAppInfo()
  const gst = useGst()
  const canAddCustomer = useCan("customers.create")
  const navigate = useNavigate()
  const router = useRouter()
  const label = KIND_LABELS[kind]
  const b = info.business
  const defaultTax = taxKey("standard", b.defaultTaxRate)

  const [customerId, setCustomerId] = React.useState(
    existing?.customerId ?? initialCustomerId ?? ""
  )
  const customer = customers.find((c) => c.id === customerId)
  const [issueDate, setIssueDate] = React.useState(existing?.issueDate ?? info.today)
  const [dueDate, setDueDate] = React.useState(
    existing?.dueDate ?? addDays(info.today, customer?.paymentTermsDays ?? b.paymentTermsDays)
  )
  const [validUntil, setValidUntil] = React.useState(
    existing?.validUntil ?? addDays(info.today, b.quoteValidityDays)
  )
  const [reference, setReference] = React.useState(existing?.reference ?? "")
  const [chosenCurrency, setCurrency] = React.useState<"MVR" | "USD">(
    existing?.currency ?? customer?.currency ?? "MVR"
  )
  const [fx, setFx] = React.useState(
    existing && existing.currency !== "MVR" ? formatFx(existing.exchangeRate) : formatFx(b.usdRate)
  )
  const [taxMode, setTaxMode] = React.useState<TaxMode>(existing?.taxMode ?? "document")
  const [docTax, setDocTax] = React.useState(
    existing?.lines[0]
      ? taxKey(existing.lines[0].taxCategory, existing.lines[0].taxRate)
      : defaultTax
  )
  const gstPerLine = gst && taxMode === "line"
  const lineGrid = gstPerLine
    ? "@2xl:grid-cols-[minmax(0,1fr)_5rem_6rem_8rem_9rem_8rem_2.5rem]"
    : "@2xl:grid-cols-[minmax(0,1fr)_5rem_6rem_8rem_8rem_2.5rem]"
  const [lines, setLines] = React.useState<Array<LineState>>(() =>
    existing
      ? existing.lines.map((l) => ({
          key: newKey(),
          description: l.description,
          unit: l.unit,
          quantity: formatQuantity(l.quantity).replace(/,/g, ""),
          rate: minorToDecimal(l.rate),
          tax: taxKey(l.taxCategory, l.taxRate),
          productId: l.productId,
        }))
      : [
          {
            key: newKey(),
            description: "",
            unit: "",
            quantity: "1",
            rate: "",
            tax: defaultTax,
            productId: null,
          },
        ]
  )
  const [projectId, setProjectId] = React.useState(
    existing ? (existing.project?.id ?? "") : (initialProjectId ?? "")
  )
  // The line a product is being picked for, or "new" for a new line.
  const [picking, setPicking] = React.useState<string | null>(null)
  const pickingLine = lines.find((l) => l.key === picking)
  const productName = (id: string) =>
    products.find((p) => p.id === id)?.name ?? "a product no longer listed"
  const [notes, setNotes] = React.useState(existing?.notes ?? "")
  const [internalNotes, setInternalNotes] = React.useState(existing?.internalNotes ?? "")
  const [terms, setTerms] = React.useState(
    existing?.terms ?? (kind === "quote" ? b.quoteTerms : kind === "invoice" ? b.invoiceTerms : "")
  )
  const [creditedInvoiceId, setCreditedInvoiceId] = React.useState(
    existing?.creditedInvoice?.id ?? initialInvoiceId ?? ""
  )
  const [invoices, setInvoices] = React.useState<Array<DocumentSummary>>([])
  const [saving, setSaving] = React.useState(false)
  const [errors, setErrors] = React.useState<Record<string, string>>({})

  // Credit notes pick from the customer's open invoices.
  React.useEffect(() => {
    if (kind !== "credit_note" || !customerId) return
    let cancelled = false
    openInvoicesFn({ data: { business, customerId } }).then(
      (rows) => !cancelled && setInvoices(rows),
      () => undefined
    )
    return () => {
      cancelled = true
    }
  }, [business, kind, customerId])

  const creditedInvoice = invoices.find((i) => i.id === creditedInvoiceId)
  // A credit note is always in its invoice's currency.
  const currency =
    kind === "credit_note" && creditedInvoice ? creditedInvoice.currency : chosenCurrency

  const parsedLines = lines.map((l) => {
    const tax = gst ? parseTaxKey(taxMode === "document" ? docTax : l.tax) : NO_GST
    return {
      description: l.description.trim(),
      unit: l.unit.trim(),
      quantity: parseQuantity(l.quantity),
      rate: parseMoney(l.rate),
      ...tax,
      productId: l.productId,
    }
  })
  const valid = parsedLines.map((l) => ({ ...l, quantity: l.quantity ?? 0, rate: l.rate ?? 0 }))
  const totals = computeTotals(valid, taxMode)
  const fxValue = currency === "MVR" ? FX_SCALE : (parseFx(fx) ?? 0)

  const setLine = (key: string, patch: Partial<LineState>) =>
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)))

  /** Fills a line (or a new one) from a product; null unlinks the line. */
  function applyProduct(target: string, product: ProductOption | null) {
    if (!product) return setLine(target, { productId: null })
    const filled = {
      description: productDescription(product),
      unit: product.unit,
      rate: minorToDecimal(product.rate),
      tax: taxKey(product.taxCategory, product.taxRate),
      productId: product.id,
    }
    if (target !== "new") return setLine(target, filled)
    setLines((ls) => {
      // An untouched blank line is filled instead of adding another.
      const blank = ls.length === 1 && !ls[0]!.description.trim() && !ls[0]!.rate.trim()
      const line = { key: newKey(), quantity: "1", ...filled }
      return blank ? [line] : [...ls, line]
    })
  }

  function validate(): DocumentInput | null {
    const e: Record<string, string> = {}
    if (!customerId) e.customer = "Pick a customer."
    if (kind === "credit_note" && !creditedInvoiceId) e.invoice = "Pick the invoice this credits."
    if (kind === "invoice" && dueDate && dueDate < issueDate) e.dueDate = "Due before it is issued."
    if (currency !== "MVR" && !parseFx(fx)) e.fx = "Enter the MVR rate, e.g. 15.42."
    parsedLines.forEach((l, i) => {
      if (!l.description) e[`line-${i}-description`] = "Describe it."
      if (l.quantity === null) e[`line-${i}-quantity`] = "A number, up to 3 decimals."
      if (l.rate === null) e[`line-${i}-rate`] = "An amount, up to 2 decimals."
    })
    if (!lines.length) e.lines = "Add at least one line."
    if (totals.total < 0) e.lines = "The total can't be negative."
    setErrors(e)
    if (Object.keys(e).length) {
      toast.error("Check the highlighted fields.")
      return null
    }
    return {
      customerId,
      issueDate,
      dueDate: kind === "invoice" ? dueDate || null : null,
      validUntil: kind === "quote" ? validUntil || null : null,
      reference: reference.trim(),
      currency,
      exchangeRate: fxValue,
      taxMode,
      lines: parsedLines.map((l) => ({ ...l, quantity: l.quantity!, rate: l.rate! })),
      notes: notes.trim(),
      internalNotes: internalNotes.trim(),
      terms: terms.trim(),
      creditedInvoiceId: kind === "credit_note" ? creditedInvoiceId : null,
      ...(kind === "credit_note" ? {} : { projectId: projectId || null }),
    }
  }

  async function save(issue: boolean) {
    const document = validate()
    if (!document) return
    setSaving(true)
    try {
      let id = existing?.id
      if (id) await updateDocumentFn({ data: { business, id, document } })
      else id = await createDocumentFn({ data: { business, kind, document } })
      if (issue) await issueDocumentFn({ data: { business, id } })
      toast.success(issue ? `${label.one} issued` : "Draft saved")
      await router.invalidate()
      void navigate({ from: "/b/$business", to: DETAIL_PATHS[kind], params: { id } })
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save.")
    } finally {
      setSaving(false)
    }
  }

  const isDraft = !existing || existing.status === "draft"
  const title = existing
    ? `Edit ${existing.number ?? `draft ${label.one.toLowerCase()}`}`
    : `New ${label.one.toLowerCase()}`

  return (
    <Page>
      <PageHeader
        title={title}
        description={
          kind === "invoice"
            ? `${gst ? "A tax invoice. It" : "An invoice"} gets its number when you issue it.`
            : kind === "quote"
              ? "A quotation. Convert it to an invoice once accepted."
              : "Credits part or all of an issued invoice."
        }
        actions={
          <>
            <Button variant="outline" disabled={saving} onClick={() => void save(false)}>
              {isDraft ? "Save draft" : "Save"}
            </Button>
            {isDraft && (
              <Button disabled={saving} onClick={() => void save(true)}>
                Save and issue
              </Button>
            )}
          </>
        }
      />

      <div className="grid gap-4 sm:gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="flex min-w-0 flex-col gap-4 sm:gap-6">
          <Card>
            <CardHeader>
              <CardTitle>Customer and dates</CardTitle>
            </CardHeader>
            <CardContent>
              <FieldGroup className="grid gap-4 sm:grid-cols-2">
                <Field
                  data-invalid={Boolean(errors.customer) || undefined}
                  className="sm:col-span-2"
                >
                  <FieldLabel htmlFor="customer">Customer</FieldLabel>
                  <div className="flex gap-2">
                    <NativeSelect
                      id="customer"
                      className="w-full"
                      value={customerId}
                      aria-invalid={Boolean(errors.customer) || undefined}
                      onChange={(e) => {
                        const next = customers.find((c) => c.id === e.target.value)
                        setCustomerId(e.target.value)
                        setCreditedInvoiceId("")
                        if (next && !existing) {
                          setCurrency(next.currency)
                          if (kind === "invoice")
                            setDueDate(
                              addDays(issueDate, next.paymentTermsDays ?? b.paymentTermsDays)
                            )
                        }
                      }}
                    >
                      <NativeSelectOption value="">Choose a customer…</NativeSelectOption>
                      {customers.map((c) => (
                        <NativeSelectOption key={c.id} value={c.id}>
                          {c.name}
                        </NativeSelectOption>
                      ))}
                    </NativeSelect>
                    {canAddCustomer && (
                      <Button
                        variant="outline"
                        size="icon"
                        aria-label="New customer"
                        nativeButton={false}
                        render={
                          <Link
                            from="/b/$business"
                            to="/b/$business/customers/new"
                            search={{ back: kind }}
                          />
                        }
                      >
                        <UserPlusIcon />
                      </Button>
                    )}
                  </div>
                  {errors.customer && (
                    <FieldDescription className="text-destructive">
                      {errors.customer}
                    </FieldDescription>
                  )}
                </Field>

                {kind === "credit_note" && (
                  <Field
                    data-invalid={Boolean(errors.invoice) || undefined}
                    className="sm:col-span-2"
                  >
                    <FieldLabel htmlFor="invoice">Invoice being credited</FieldLabel>
                    <NativeSelect
                      id="invoice"
                      className="w-full"
                      value={creditedInvoiceId}
                      onChange={(e) => setCreditedInvoiceId(e.target.value)}
                      disabled={!customerId}
                    >
                      <NativeSelectOption value="">
                        {customerId
                          ? invoices.length
                            ? "Choose an invoice…"
                            : "No open invoices"
                          : "Pick a customer first"}
                      </NativeSelectOption>
                      {existing?.creditedInvoice &&
                        !invoices.some((i) => i.id === existing.creditedInvoice!.id) && (
                          <NativeSelectOption value={existing.creditedInvoice.id}>
                            {existing.creditedInvoice.number}
                          </NativeSelectOption>
                        )}
                      {invoices.map((i) => (
                        <NativeSelectOption key={i.id} value={i.id}>
                          {i.number} · {formatDay(i.issueDate)} · {minorToDecimal(i.balance)}{" "}
                          {i.currency} owed
                        </NativeSelectOption>
                      ))}
                    </NativeSelect>
                    {errors.invoice && (
                      <FieldDescription className="text-destructive">
                        {errors.invoice}
                      </FieldDescription>
                    )}
                  </Field>
                )}

                <Field>
                  <FieldLabel htmlFor="issueDate">
                    {kind === "quote" ? "Quote date" : "Issue date"}
                  </FieldLabel>
                  <Input
                    id="issueDate"
                    type="date"
                    value={issueDate}
                    onChange={(e) => setIssueDate(e.target.value)}
                    required
                  />
                </Field>
                {kind === "invoice" && (
                  <Field data-invalid={Boolean(errors.dueDate) || undefined}>
                    <FieldLabel htmlFor="dueDate">Due date</FieldLabel>
                    <Input
                      id="dueDate"
                      type="date"
                      value={dueDate}
                      onChange={(e) => setDueDate(e.target.value)}
                    />
                    {errors.dueDate && (
                      <FieldDescription className="text-destructive">
                        {errors.dueDate}
                      </FieldDescription>
                    )}
                  </Field>
                )}
                {kind === "quote" && (
                  <Field>
                    <FieldLabel htmlFor="validUntil">Valid until</FieldLabel>
                    <Input
                      id="validUntil"
                      type="date"
                      value={validUntil}
                      onChange={(e) => setValidUntil(e.target.value)}
                    />
                  </Field>
                )}
                {kind !== "credit_note" && projects.length > 0 && (
                  <Field>
                    <FieldLabel htmlFor="project">Project</FieldLabel>
                    <ProjectSelect
                      id="project"
                      projects={projects}
                      value={projectId}
                      onChange={setProjectId}
                    />
                  </Field>
                )}
                <Field>
                  <FieldLabel htmlFor="reference">Reference</FieldLabel>
                  <Input
                    id="reference"
                    value={reference}
                    placeholder="PO number, project…"
                    onChange={(e) => setReference(e.target.value)}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="currency">Currency</FieldLabel>
                  <NativeSelect
                    id="currency"
                    className="w-full"
                    value={currency}
                    disabled={kind === "credit_note" && Boolean(creditedInvoice)}
                    onChange={(e) => setCurrency(e.target.value as "MVR" | "USD")}
                  >
                    <NativeSelectOption value="MVR">MVR, Maldivian rufiyaa</NativeSelectOption>
                    <NativeSelectOption value="USD">USD, US dollar</NativeSelectOption>
                  </NativeSelect>
                </Field>
                {currency !== "MVR" && (
                  <Field data-invalid={Boolean(errors.fx) || undefined}>
                    <FieldLabel htmlFor="fx">Exchange rate (MVR per {currency})</FieldLabel>
                    <Input
                      id="fx"
                      inputMode="decimal"
                      value={fx}
                      onChange={(e) => setFx(e.target.value)}
                    />
                    <FieldDescription>
                      {errors.fx ??
                        `${gst ? "MIRA: within 2% of the MMA rate on the date of supply. " : ""}Stored with the document.`}
                    </FieldDescription>
                  </Field>
                )}
              </FieldGroup>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <CardTitle>Items</CardTitle>
                <CardDescription>
                  Description, unit, quantity and rate{gst && " excluding GST"}.
                </CardDescription>
              </div>
              {gst && (
                <div className="flex flex-wrap items-center gap-2">
                  <ToggleGroup
                    value={[taxMode]}
                    onValueChange={(v: Array<string>) => v[0] && setTaxMode(v[0] as TaxMode)}
                    variant="outline"
                    size="sm"
                    aria-label="How GST is charged"
                  >
                    <ToggleGroupItem value="document">GST per document</ToggleGroupItem>
                    <ToggleGroupItem value="line">Per line</ToggleGroupItem>
                  </ToggleGroup>
                  {taxMode === "document" && (
                    <TaxSelect
                      value={docTax}
                      onChange={setDocTax}
                      label="GST for the document"
                      className="w-44"
                      defaultRate={b.defaultTaxRate}
                    />
                  )}
                </div>
              )}
            </CardHeader>
            <CardContent className="@container flex flex-col gap-3">
              <div
                className={`hidden gap-2 px-1 text-xs font-medium text-muted-foreground @2xl:grid ${lineGrid}`}
              >
                <span>Description</span>
                <span>Unit</span>
                <span className="text-right">Qty</span>
                <span className="text-right">Rate</span>
                {gstPerLine && <span>GST</span>}
                <span className="text-right">Amount</span>
                <span />
              </div>
              {lines.map((line, i) => (
                <div
                  key={line.key}
                  className={`grid grid-cols-2 gap-2 rounded-lg border p-3 @2xl:items-start @2xl:rounded-none @2xl:border-0 @2xl:p-0 ${lineGrid}`}
                >
                  <div className="col-span-2 flex min-w-0 gap-2 @2xl:col-span-1">
                    <Textarea
                      className="min-h-9 min-w-0 flex-1"
                      rows={1}
                      placeholder="Description"
                      aria-label={`Line ${i + 1} description`}
                      aria-invalid={Boolean(errors[`line-${i}-description`]) || undefined}
                      value={line.description}
                      onChange={(e) => setLine(line.key, { description: e.target.value })}
                    />
                    {products.length > 0 && (
                      <Button
                        variant={line.productId ? "secondary" : "outline"}
                        size="icon"
                        className="shrink-0"
                        aria-label={
                          line.productId
                            ? `Line ${i + 1}: ${productName(line.productId)}. Change product`
                            : `Pick a product for line ${i + 1}`
                        }
                        title={line.productId ? productName(line.productId) : "Pick a product"}
                        onClick={() => setPicking(line.key)}
                      >
                        <PackageIcon />
                      </Button>
                    )}
                  </div>
                  <Input
                    placeholder="Unit"
                    aria-label={`Line ${i + 1} unit`}
                    value={line.unit}
                    onChange={(e) => setLine(line.key, { unit: e.target.value })}
                  />
                  <Input
                    className="text-right"
                    inputMode="decimal"
                    placeholder="Qty"
                    aria-label={`Line ${i + 1} quantity`}
                    aria-invalid={Boolean(errors[`line-${i}-quantity`]) || undefined}
                    value={line.quantity}
                    onChange={(e) => setLine(line.key, { quantity: e.target.value })}
                  />
                  <Input
                    className="text-right"
                    inputMode="decimal"
                    placeholder="Rate"
                    aria-label={`Line ${i + 1} rate`}
                    aria-invalid={Boolean(errors[`line-${i}-rate`]) || undefined}
                    value={line.rate}
                    onChange={(e) => setLine(line.key, { rate: e.target.value })}
                  />
                  {gstPerLine && (
                    <TaxSelect
                      value={line.tax}
                      onChange={(tax) => setLine(line.key, { tax })}
                      label={`Line ${i + 1} GST`}
                      defaultRate={b.defaultTaxRate}
                    />
                  )}
                  <div className="flex items-center justify-end gap-1 @2xl:contents">
                    <div className="flex h-8 items-center justify-end text-sm font-medium @2xl:h-9">
                      <Money value={totals.lines[i]?.amount ?? 0} hideCurrency />
                    </div>
                    <div className="flex justify-end">
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`Remove line ${i + 1}`}
                        disabled={lines.length === 1}
                        onClick={() => setLines((ls) => ls.filter((l) => l.key !== line.key))}
                      >
                        <Trash2Icon />
                      </Button>
                    </div>
                  </div>
                </div>
              ))}
              {errors.lines && <p className="text-sm text-destructive">{errors.lines}</p>}
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  onClick={() =>
                    setLines((ls) => [
                      ...ls,
                      {
                        key: newKey(),
                        description: "",
                        unit: ls.at(-1)?.unit ?? "",
                        quantity: "1",
                        rate: "",
                        tax: ls.at(-1)?.tax ?? defaultTax,
                        productId: null,
                      },
                    ])
                  }
                >
                  <PlusIcon />
                  Add line
                </Button>
                {products.length > 0 && (
                  <Button variant="outline" onClick={() => setPicking("new")}>
                    <PackageIcon />
                    Add product
                  </Button>
                )}
              </div>
              <ProductPicker
                open={picking !== null}
                onOpenChange={(o) => !o && setPicking(null)}
                products={products}
                currentId={pickingLine?.productId ?? null}
                currency={currency}
                onPick={(product) => picking && applyProduct(picking, product)}
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Notes and terms</CardTitle>
              <CardDescription>Printed on the document.</CardDescription>
            </CardHeader>
            <CardContent>
              <FieldGroup className="grid gap-4 md:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor="notes">Notes</FieldLabel>
                  <Textarea
                    id="notes"
                    rows={4}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Delivery details, thanks…"
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="terms">
                    {kind === "quote" ? "Terms of quotation" : "Terms"}
                  </FieldLabel>
                  <Textarea
                    id="terms"
                    rows={4}
                    value={terms}
                    onChange={(e) => setTerms(e.target.value)}
                  />
                </Field>
              </FieldGroup>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Internal notes</CardTitle>
              <CardDescription>
                For your team only. Never printed, emailed or shared.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Field>
                <FieldLabel htmlFor="internal-notes" className="sr-only">
                  Internal notes
                </FieldLabel>
                <Textarea
                  id="internal-notes"
                  rows={3}
                  value={internalNotes}
                  onChange={(e) => setInternalNotes(e.target.value)}
                  placeholder="Where it came from, who asked for it…"
                />
              </Field>
            </CardContent>
          </Card>
        </div>

        <div className="xl:sticky xl:top-20 xl:self-start">
          <Card>
            <CardHeader>
              <CardTitle>Totals</CardTitle>
              {gst && (
                <CardDescription>
                  {taxMode === "document"
                    ? "GST worked out once per rate."
                    : "GST worked out on each line."}
                </CardDescription>
              )}
            </CardHeader>
            <CardContent>
              <dl className="flex flex-col gap-2 text-sm">
                {gst && (
                  <div className="flex justify-between gap-4">
                    <dt className="text-muted-foreground">Subtotal (excl. GST)</dt>
                    <dd>
                      <Money value={totals.subtotal} currency={currency} />
                    </dd>
                  </div>
                )}
                {gst &&
                  totals.buckets.map((bucket) => (
                    <div
                      key={`${bucket.category}:${bucket.taxRate}`}
                      className="flex justify-between gap-4"
                    >
                      <dt className="text-muted-foreground">
                        {bucket.category === "standard"
                          ? `GST ${formatRate(bucket.taxRate)}`
                          : `${TAX_CATEGORY_LABELS[bucket.category]} value`}
                      </dt>
                      <dd>
                        <Money
                          value={bucket.category === "standard" ? bucket.tax : bucket.taxable}
                          currency={currency}
                        />
                      </dd>
                    </div>
                  ))}
                <div
                  className={`flex justify-between gap-4 text-base font-semibold ${gst ? "mt-1 border-t pt-3" : ""}`}
                >
                  <dt>Total</dt>
                  <dd>
                    <Money value={totals.total} currency={currency} />
                  </dd>
                </div>
                {currency !== "MVR" && fxValue > 0 && (
                  <div className="flex justify-between gap-4 text-xs text-muted-foreground">
                    <dt>In MVR at {formatFx(fxValue)}</dt>
                    <dd>
                      <Money
                        value={toMvr(totals.subtotal, fxValue) + toMvr(totals.taxTotal, fxValue)}
                      />
                    </dd>
                  </div>
                )}
                {kind === "credit_note" && creditedInvoice && (
                  <div className="flex justify-between gap-4 text-xs text-muted-foreground">
                    <dt>Still owed on {creditedInvoice.number}</dt>
                    <dd>
                      <Money value={creditedInvoice.balance} currency={creditedInvoice.currency} />
                    </dd>
                  </div>
                )}
              </dl>
            </CardContent>
          </Card>
        </div>
      </div>
    </Page>
  )
}
