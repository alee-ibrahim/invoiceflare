import { createFileRoute, useRouter } from "@tanstack/react-router"
import { ImageUpIcon, PlusIcon, Trash2Icon } from "lucide-react"
import * as React from "react"
import { toast } from "sonner"
import { Page, PageHeader } from "@/components/page-header"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { Textarea } from "@/components/ui/textarea"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { getBusinessFn, saveBusinessFn } from "@/functions"
import { useAppInfo, useBusiness } from "@/hooks/use-app-info"
import type { LogoSize } from "@/lib/design"
import {
  ACCENT_PRESETS,
  LOGO_PREVIEW_HEIGHT,
  LOGO_SIZE_LABELS,
  hexToRgb,
  inkOn,
  letterheadShowsName,
} from "@/lib/design"
import { printedTin } from "@/lib/gst"
import { formatFx, parseFx } from "@/lib/money"
import type { BusinessInput } from "@/lib/schemas"
import { businessSchema } from "@/lib/schemas"
import { formatNumber } from "@/lib/numbering"

export const Route = createFileRoute("/b/$business/settings")({
  loader: ({ params }) => getBusinessFn({ data: { business: params.business } }),
  head: () => ({ meta: [{ title: "Settings · invoiceflare" }] }),
  component: SettingsPage,
})

type Bank = BusinessInput["bankAccounts"][number] & { key: string }
let k = 0

function SettingsPage() {
  const business = Route.useLoaderData()
  const slug = useBusiness()
  const info = useAppInfo()
  const router = useRouter()
  const [form, setForm] = React.useState(() => ({
    name: business.name,
    address: business.address,
    phone: business.phone,
    email: business.email,
    website: business.website,
    tin: business.tin,
    gstRegistered: business.gstRegistered,
    gstSector: business.gstSector,
    filingPeriod: business.filingPeriod,
    defaultTaxRate: String(business.defaultTaxRate / 100),
    invoicePrefix: business.invoicePrefix,
    invoiceNext: String(business.invoiceNext),
    quotePrefix: business.quotePrefix,
    quoteNext: String(business.quoteNext),
    creditPrefix: business.creditPrefix,
    creditNext: String(business.creditNext),
    numberPadding: String(business.numberPadding),
    paymentTermsDays: String(business.paymentTermsDays),
    quoteValidityDays: String(business.quoteValidityDays),
    invoiceTerms: business.invoiceTerms,
    quoteTerms: business.quoteTerms,
    footerNote: business.footerNote,
    usdRate: formatFx(business.usdRate),
    timeZone: business.timeZone,
    emailProvider: business.emailProvider,
    smtpHost: business.smtp.host,
    smtpPort: String(business.smtp.port),
    smtpSecurity: business.smtp.security,
    smtpUsername: business.smtp.username,
    smtpPassword: "",
    emailFromName: business.emailFromName,
    emailFromAddress: business.emailFromAddress,
    emailReplyTo: business.emailReplyTo,
    remindersEnabled: business.remindersEnabled,
    reminderDays: business.reminderDays.join(", "),
    taxableActivityNumber: business.taxableActivityNumber,
    docShowName: business.design.showName,
    docLogoSize: business.design.logoSize,
    docAccent: business.design.accent,
  }))
  const [banks, setBanks] = React.useState<Array<Bank>>(
    business.bankAccounts.map((b) => ({ ...b, key: `b${++k}` }))
  )
  const [saving, setSaving] = React.useState(false)
  const [logoBusy, setLogoBusy] = React.useState(false)
  const [errors, setErrors] = React.useState<Record<string, string>>({})
  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) =>
    setForm((f) => ({ ...f, [key]: value }))

  async function save() {
    const parsed = businessSchema.safeParse({
      ...form,
      email: form.email.trim().toLowerCase(),
      defaultTaxRate: Math.round(Number(form.defaultTaxRate) * 100),
      // Hidden without registration: they keep what was saved, for turning GST back on.
      ...(!form.gstRegistered && {
        gstSector: business.gstSector,
        filingPeriod: business.filingPeriod,
        defaultTaxRate: business.defaultTaxRate,
        taxableActivityNumber: business.taxableActivityNumber,
      }),
      invoiceNext: Number(form.invoiceNext),
      quoteNext: Number(form.quoteNext),
      creditNext: Number(form.creditNext),
      numberPadding: Number(form.numberPadding),
      paymentTermsDays: Number(form.paymentTermsDays),
      quoteValidityDays: Number(form.quoteValidityDays),
      usdRate: parseFx(form.usdRate) ?? 0,
      emailFromAddress: form.emailFromAddress.trim().toLowerCase(),
      emailReplyTo: form.emailReplyTo.trim().toLowerCase(),
      smtpPort: Number(form.smtpPort),
      smtpPassword: form.smtpPassword || undefined,
      bankAccounts: banks.map(({ key: _k, ...b }) => b),
    })
    if (!parsed.success) {
      const e: Record<string, string> = {}
      for (const issue of parsed.error.issues) e[String(issue.path[0])] ??= issue.message
      setErrors(e)
      toast.error("Check the highlighted fields.")
      return
    }
    setErrors({})
    setSaving(true)
    try {
      await saveBusinessFn({ data: { business: slug, settings: parsed.data } })
      toast.success("Settings saved")
      set("smtpPassword", "")
      await router.invalidate()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save.")
    } finally {
      setSaving(false)
    }
  }

  async function uploadLogo(file: File | null) {
    setLogoBusy(true)
    try {
      const response = file
        ? await fetch(`/b/${slug}/_logo`, {
            method: "POST",
            body: (() => {
              const f = new FormData()
              f.append("file", file)
              return f
            })(),
          })
        : await fetch(`/b/${slug}/_logo`, { method: "DELETE" })
      if (!response.ok) {
        const data = (await response.json().catch(() => null)) as {
          error?: { message?: string }
        } | null
        throw new Error(data?.error?.message ?? "The logo was not saved.")
      }
      toast.success(file ? "Logo uploaded" : "Logo removed")
      await router.invalidate()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "The logo was not saved.")
    } finally {
      setLogoBusy(false)
    }
  }

  const err = (name: string) =>
    errors[name] && <FieldDescription className="text-destructive">{errors[name]}</FieldDescription>
  const sample = formatNumber(
    form.invoicePrefix,
    Number(form.invoiceNext) || 1,
    Number(form.numberPadding) || 4,
    info.today
  )

  return (
    <Page width="narrow">
      <PageHeader
        title="Settings"
        description={`Printed on every document${form.gstRegistered ? " and used for MIRA returns" : ""}.`}
        actions={
          <Button disabled={saving} onClick={() => void save()}>
            Save settings
          </Button>
        }
      />

      <Card>
        <CardHeader>
          <CardTitle>Business</CardTitle>
          <CardDescription>As registered with MIRA.</CardDescription>
        </CardHeader>
        <CardContent>
          <FieldGroup className="grid gap-4 sm:grid-cols-2">
            <Field className="sm:col-span-2" data-invalid={Boolean(errors.name) || undefined}>
              <FieldLabel htmlFor="s-name">Business name</FieldLabel>
              <Input id="s-name" value={form.name} onChange={(e) => set("name", e.target.value)} />
              {err("name")}
            </Field>
            <Field className="sm:col-span-2">
              <FieldLabel htmlFor="s-address">Address</FieldLabel>
              <Textarea
                id="s-address"
                rows={3}
                value={form.address}
                onChange={(e) => set("address", e.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="s-tin">
                TIN{form.gstRegistered && " (GST registration number)"}
              </FieldLabel>
              <Input
                id="s-tin"
                value={form.tin}
                onChange={(e) => set("tin", e.target.value)}
                placeholder={form.gstRegistered ? "1000000GST501" : "1000000"}
              />
              {form.tin && !printedTin(form.gstRegistered, form.tin) && (
                <FieldDescription>A GST number: not printed while GST is off.</FieldDescription>
              )}
            </Field>
            <Field>
              <FieldLabel htmlFor="s-phone">Phone</FieldLabel>
              <Input
                id="s-phone"
                type="tel"
                value={form.phone}
                onChange={(e) => set("phone", e.target.value)}
              />
            </Field>
            <Field data-invalid={Boolean(errors.email) || undefined}>
              <FieldLabel htmlFor="s-email">Email</FieldLabel>
              <Input
                id="s-email"
                type="email"
                value={form.email}
                onChange={(e) => set("email", e.target.value)}
              />
              {err("email")}
            </Field>
            <Field>
              <FieldLabel htmlFor="s-web">Website</FieldLabel>
              <Input
                id="s-web"
                value={form.website}
                onChange={(e) => set("website", e.target.value)}
              />
            </Field>
            <Field className="sm:col-span-2">
              <FieldLabel>Logo</FieldLabel>
              <div className="flex flex-wrap items-center gap-3">
                {business.hasLogo && (
                  <img
                    src={`/b/${slug}/_logo?v=${business.updatedAt ?? 0}`}
                    alt="Current logo"
                    className="h-12 w-auto max-w-40 rounded border bg-white object-contain p-1"
                  />
                )}
                <Button
                  variant="outline"
                  disabled={logoBusy}
                  nativeButton={false}
                  render={<label htmlFor="s-logo" />}
                >
                  <ImageUpIcon />
                  {business.hasLogo ? "Replace" : "Upload"}
                </Button>
                <input
                  id="s-logo"
                  type="file"
                  accept="image/png,image/jpeg"
                  className="sr-only"
                  onChange={(e) => void uploadLogo(e.target.files?.[0] ?? null)}
                />
                {business.hasLogo && (
                  <Button variant="ghost" disabled={logoBusy} onClick={() => void uploadLogo(null)}>
                    Remove
                  </Button>
                )}
              </div>
              <FieldDescription>
                PNG or JPEG, up to 2 MB. Printed at the top left of documents.
              </FieldDescription>
            </Field>
          </FieldGroup>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Document design</CardTitle>
          <CardDescription>
            The top of quotes, invoices, credit notes and statements.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <FieldGroup className="grid gap-4 sm:grid-cols-2">
            <div className="flex min-h-11 items-center gap-2 sm:col-span-2">
              <Checkbox
                id="s-doc-name"
                checked={form.docShowName}
                onCheckedChange={(c) => set("docShowName", c === true)}
              />
              <Label htmlFor="s-doc-name">Show the business name with the logo</Label>
            </div>
            <Field>
              <FieldLabel id="s-doc-size-label">Logo size</FieldLabel>
              <ToggleGroup
                value={[form.docLogoSize]}
                onValueChange={(v: Array<string>) => v[0] && set("docLogoSize", v[0] as LogoSize)}
                variant="outline"
                aria-labelledby="s-doc-size-label"
              >
                {(Object.keys(LOGO_SIZE_LABELS) as Array<LogoSize>).map((size) => (
                  <ToggleGroupItem key={size} value={size}>
                    {LOGO_SIZE_LABELS[size]}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </Field>
            <Field data-invalid={Boolean(errors.docAccent) || undefined}>
              <FieldLabel htmlFor="s-doc-accent">Accent colour</FieldLabel>
              <div className="flex items-center gap-2">
                <NativeSelect
                  id="s-doc-accent"
                  className="w-full min-w-0"
                  value={
                    ACCENT_PRESETS.some((p) => p.value === form.docAccent)
                      ? form.docAccent
                      : "custom"
                  }
                  onChange={(e) => e.target.value !== "custom" && set("docAccent", e.target.value)}
                >
                  {ACCENT_PRESETS.map((p) => (
                    <NativeSelectOption key={p.label} value={p.value}>
                      {p.label}
                    </NativeSelectOption>
                  ))}
                  <NativeSelectOption value="custom">Custom</NativeSelectOption>
                </NativeSelect>
                <Input
                  type="color"
                  aria-label="Pick a custom accent colour"
                  className="w-14 shrink-0 p-1"
                  value={form.docAccent || "#f3f3f3"}
                  onChange={(e) => set("docAccent", e.target.value)}
                />
              </div>
              {err("docAccent")}
            </Field>
            <Field className="sm:col-span-2">
              <FieldLabel>Preview</FieldLabel>
              <DesignPreview
                logo={business.hasLogo ? `/b/${slug}/_logo?v=${business.updatedAt ?? 0}` : null}
                name={form.name}
                showName={form.docShowName}
                logoHeight={LOGO_PREVIEW_HEIGHT[form.docLogoSize]}
                accent={form.docAccent}
              />
              <FieldDescription>
                Without a logo the name is always printed. Turn the name off when the logo already
                spells it.
              </FieldDescription>
            </Field>
          </FieldGroup>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>GST</CardTitle>
          <CardDescription>
            Registration over MVR 1 million turnover a year; tourism businesses always.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <FieldGroup className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1 sm:col-span-2">
              <div className="flex min-h-11 items-center gap-2">
                <Checkbox
                  id="s-gst"
                  checked={form.gstRegistered}
                  onCheckedChange={(c) => set("gstRegistered", c === true)}
                />
                <Label htmlFor="s-gst">
                  Registered for GST{form.gstRegistered && ' (documents say "TAX INVOICE")'}
                </Label>
              </div>
              {!form.gstRegistered && (
                <FieldDescription>
                  Off: GST is not charged, asked for or shown anywhere. Invoices already issued with
                  GST keep it.
                </FieldDescription>
              )}
              {form.gstRegistered && !business.gstRegistered && (
                <FieldDescription>
                  Products and schedules saved while GST was off carry none: set their rate after
                  saving.
                </FieldDescription>
              )}
            </div>
            {form.gstRegistered && (
              <>
                <Field>
                  <FieldLabel htmlFor="s-sector">Sector</FieldLabel>
                  <NativeSelect
                    id="s-sector"
                    className="w-full"
                    value={form.gstSector}
                    onChange={(e) => set("gstSector", e.target.value as "general" | "tourism")}
                  >
                    <NativeSelectOption value="general">
                      General goods and services (MIRA 205)
                    </NativeSelectOption>
                    <NativeSelectOption value="tourism">
                      Tourism goods and services (MIRA 206)
                    </NativeSelectOption>
                  </NativeSelect>
                </Field>
                <Field>
                  <FieldLabel htmlFor="s-period">Filing period</FieldLabel>
                  <NativeSelect
                    id="s-period"
                    className="w-full"
                    value={form.filingPeriod}
                    onChange={(e) => set("filingPeriod", e.target.value as "monthly" | "quarterly")}
                  >
                    <NativeSelectOption value="quarterly">Quarterly</NativeSelectOption>
                    <NativeSelectOption value="monthly">Monthly</NativeSelectOption>
                  </NativeSelect>
                  <FieldDescription>
                    Quarterly while monthly supplies average under MVR 1 million.
                  </FieldDescription>
                </Field>
                <Field>
                  <FieldLabel htmlFor="s-rate">Default GST rate (%)</FieldLabel>
                  <Input
                    id="s-rate"
                    inputMode="decimal"
                    value={form.defaultTaxRate}
                    onChange={(e) => set("defaultTaxRate", e.target.value)}
                  />
                  <FieldDescription>8 general, 17 tourism (from 1 July 2025).</FieldDescription>
                </Field>
                <Field>
                  <FieldLabel htmlFor="s-activity">Taxable activity number</FieldLabel>
                  <Input
                    id="s-activity"
                    value={form.taxableActivityNumber}
                    onChange={(e) => set("taxableActivityNumber", e.target.value)}
                  />
                  <FieldDescription>
                    From your GST registration certificate; on MIRA's statements.
                  </FieldDescription>
                </Field>
              </>
            )}
          </FieldGroup>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Bank accounts</CardTitle>
          <CardDescription>
            Printed under "Payment details" on invoices and statements.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {banks.map((b) => (
            <div
              key={b.key}
              className="grid grid-cols-2 gap-2 rounded-lg border p-3 sm:grid-cols-[7rem_minmax(0,1fr)_minmax(0,1fr)_6rem_2.5rem] sm:border-0 sm:p-0"
            >
              <NativeSelect
                className="w-full"
                value={b.bank}
                aria-label="Bank"
                onChange={(e) =>
                  setBanks((bs) =>
                    bs.map((x) => (x.key === b.key ? { ...x, bank: e.target.value } : x))
                  )
                }
              >
                {["BML", "MIB", "SBI", "CBM", "HBL", "BOC", "Other"].map((name) => (
                  <NativeSelectOption key={name} value={name}>
                    {name}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
              <NativeSelect
                className="w-full sm:order-4"
                value={b.currency}
                aria-label="Currency"
                onChange={(e) =>
                  setBanks((bs) =>
                    bs.map((x) =>
                      x.key === b.key ? { ...x, currency: e.target.value as "MVR" | "USD" } : x
                    )
                  )
                }
              >
                <NativeSelectOption value="MVR">MVR</NativeSelectOption>
                <NativeSelectOption value="USD">USD</NativeSelectOption>
              </NativeSelect>
              <Input
                className="col-span-2 sm:col-span-1"
                placeholder="Account name"
                aria-label="Account name"
                value={b.accountName}
                onChange={(e) =>
                  setBanks((bs) =>
                    bs.map((x) => (x.key === b.key ? { ...x, accountName: e.target.value } : x))
                  )
                }
              />
              <Input
                placeholder="Account number"
                aria-label="Account number"
                value={b.accountNumber}
                onChange={(e) =>
                  setBanks((bs) =>
                    bs.map((x) => (x.key === b.key ? { ...x, accountNumber: e.target.value } : x))
                  )
                }
              />
              <Button
                variant="ghost"
                size="icon"
                className="justify-self-end sm:order-5"
                aria-label="Remove account"
                onClick={() => setBanks((bs) => bs.filter((x) => x.key !== b.key))}
              >
                <Trash2Icon />
              </Button>
            </div>
          ))}
          {errors.bankAccounts && (
            <p className="text-sm text-destructive">Every account needs a name and number.</p>
          )}
          <div>
            <Button
              variant="outline"
              onClick={() =>
                setBanks((bs) => [
                  ...bs,
                  {
                    key: `b${++k}`,
                    bank: "BML",
                    accountName: form.name,
                    accountNumber: "",
                    currency: "MVR",
                  },
                ])
              }
            >
              <PlusIcon />
              Add account
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Numbering and defaults</CardTitle>
          <CardDescription>
            Use {"{YYYY}"}, {"{YY}"} or {"{MM}"} for the issue date. Next invoice:{" "}
            <span className="font-medium text-foreground">{sample}</span>
          </CardDescription>
        </CardHeader>
        <CardContent>
          <FieldGroup className="grid gap-4 sm:grid-cols-3">
            <Field data-invalid={Boolean(errors.invoicePrefix) || undefined}>
              <FieldLabel htmlFor="s-ip">Invoice prefix</FieldLabel>
              <Input
                id="s-ip"
                value={form.invoicePrefix}
                onChange={(e) => set("invoicePrefix", e.target.value)}
              />
              {err("invoicePrefix")}
            </Field>
            <Field>
              <FieldLabel htmlFor="s-in">Next invoice number</FieldLabel>
              <Input
                id="s-in"
                inputMode="numeric"
                value={form.invoiceNext}
                onChange={(e) => set("invoiceNext", e.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="s-pad">Digits</FieldLabel>
              <Input
                id="s-pad"
                inputMode="numeric"
                value={form.numberPadding}
                onChange={(e) => set("numberPadding", e.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="s-qp">Quote prefix</FieldLabel>
              <Input
                id="s-qp"
                value={form.quotePrefix}
                onChange={(e) => set("quotePrefix", e.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="s-qn">Next quote number</FieldLabel>
              <Input
                id="s-qn"
                inputMode="numeric"
                value={form.quoteNext}
                onChange={(e) => set("quoteNext", e.target.value)}
              />
            </Field>
            <div className="hidden sm:block" />
            <Field>
              <FieldLabel htmlFor="s-cp">Credit note prefix</FieldLabel>
              <Input
                id="s-cp"
                value={form.creditPrefix}
                onChange={(e) => set("creditPrefix", e.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="s-cn">Next credit note number</FieldLabel>
              <Input
                id="s-cn"
                inputMode="numeric"
                value={form.creditNext}
                onChange={(e) => set("creditNext", e.target.value)}
              />
            </Field>
            <div className="hidden sm:block" />
            <Field>
              <FieldLabel htmlFor="s-terms">Payment terms (days)</FieldLabel>
              <Input
                id="s-terms"
                inputMode="numeric"
                value={form.paymentTermsDays}
                onChange={(e) => set("paymentTermsDays", e.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="s-valid">Quotes valid for (days)</FieldLabel>
              <Input
                id="s-valid"
                inputMode="numeric"
                value={form.quoteValidityDays}
                onChange={(e) => set("quoteValidityDays", e.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="s-tz">Time zone</FieldLabel>
              <Input
                id="s-tz"
                value={form.timeZone}
                onChange={(e) => set("timeZone", e.target.value)}
              />
            </Field>
            <Field className="sm:col-span-3" data-invalid={Boolean(errors.usdRate) || undefined}>
              <FieldLabel htmlFor="s-usd">Default USD rate (MVR per USD)</FieldLabel>
              <Input
                id="s-usd"
                inputMode="decimal"
                value={form.usdRate}
                onChange={(e) => set("usdRate", e.target.value)}
              />
              <FieldDescription>
                {errors.usdRate ?? "Offered on new USD documents; each document keeps its own."}
              </FieldDescription>
            </Field>
            <Field className="sm:col-span-3">
              <FieldLabel htmlFor="s-it">Default invoice terms</FieldLabel>
              <Textarea
                id="s-it"
                rows={2}
                value={form.invoiceTerms}
                onChange={(e) => set("invoiceTerms", e.target.value)}
              />
            </Field>
            <Field className="sm:col-span-3">
              <FieldLabel htmlFor="s-qt">Default quote terms</FieldLabel>
              <Textarea
                id="s-qt"
                rows={2}
                value={form.quoteTerms}
                onChange={(e) => set("quoteTerms", e.target.value)}
                placeholder="This quotation is valid for 30 days from the issued date."
              />
            </Field>
            <Field className="sm:col-span-3">
              <FieldLabel htmlFor="s-foot">Footer line</FieldLabel>
              <Input
                id="s-foot"
                value={form.footerNote}
                onChange={(e) => set("footerNote", e.target.value)}
              />
            </Field>
          </FieldGroup>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Email</CardTitle>
          <CardDescription>
            How documents, statements and reminders are sent. Each send is logged on the document.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {info.emailProblem && form.emailProvider !== "none" && (
            <Alert>
              <AlertTitle>Not ready to send</AlertTitle>
              <AlertDescription>{info.emailProblem}</AlertDescription>
            </Alert>
          )}
          <FieldGroup className="grid gap-4 sm:grid-cols-2">
            <Field className="sm:col-span-2">
              <FieldLabel htmlFor="s-provider">Provider</FieldLabel>
              <NativeSelect
                id="s-provider"
                className="w-full"
                value={form.emailProvider}
                onChange={(e) =>
                  set("emailProvider", e.target.value as BusinessInput["emailProvider"])
                }
              >
                <NativeSelectOption value="cloudflare">
                  Cloudflare Email Service (EMAIL binding)
                </NativeSelectOption>
                <NativeSelectOption value="resend">
                  Resend (RESEND_API_KEY secret)
                </NativeSelectOption>
                <NativeSelectOption value="smtp">
                  Your own mail account (SMTP, e.g. Gmail app password)
                </NativeSelectOption>
                <NativeSelectOption value="none">
                  None: share links and PDFs only
                </NativeSelectOption>
              </NativeSelect>
              <FieldDescription>
                {form.emailProvider === "smtp"
                  ? "Sent through your own mail account; the From address must be that account (or one of its aliases)."
                  : "The From address must be on a domain you have onboarded with the provider (SPF and DKIM). See the README."}
              </FieldDescription>
            </Field>
            {form.emailProvider === "smtp" && (
              <>
                <Field data-invalid={Boolean(errors.smtpHost) || undefined}>
                  <FieldLabel htmlFor="s-smtphost">SMTP server</FieldLabel>
                  <Input
                    id="s-smtphost"
                    value={form.smtpHost}
                    onChange={(e) => set("smtpHost", e.target.value)}
                    placeholder="smtp.gmail.com"
                    autoComplete="off"
                  />
                  {err("smtpHost")}
                </Field>
                <div className="grid grid-cols-2 gap-4">
                  <Field data-invalid={Boolean(errors.smtpPort) || undefined}>
                    <FieldLabel htmlFor="s-smtpport">Port</FieldLabel>
                    <Input
                      id="s-smtpport"
                      inputMode="numeric"
                      value={form.smtpPort}
                      onChange={(e) => set("smtpPort", e.target.value)}
                    />
                    {err("smtpPort")}
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="s-smtpsec">Security</FieldLabel>
                    <NativeSelect
                      id="s-smtpsec"
                      className="w-full"
                      value={form.smtpSecurity}
                      onChange={(e) => set("smtpSecurity", e.target.value as "tls" | "starttls")}
                    >
                      <NativeSelectOption value="tls">TLS (465)</NativeSelectOption>
                      <NativeSelectOption value="starttls">STARTTLS (587)</NativeSelectOption>
                    </NativeSelect>
                  </Field>
                </div>
                <Field>
                  <FieldLabel htmlFor="s-smtpuser">Username</FieldLabel>
                  <Input
                    id="s-smtpuser"
                    value={form.smtpUsername}
                    onChange={(e) => set("smtpUsername", e.target.value)}
                    placeholder="you@gmail.com"
                    autoComplete="off"
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="s-smtppass">Password</FieldLabel>
                  <Input
                    id="s-smtppass"
                    type="password"
                    value={form.smtpPassword}
                    onChange={(e) => set("smtpPassword", e.target.value)}
                    placeholder={business.smtp.hasPassword ? "Saved: leave empty to keep" : ""}
                    autoComplete="new-password"
                  />
                  <FieldDescription>
                    For Gmail, an app password. Stored encrypted; never shown again.
                  </FieldDescription>
                </Field>
              </>
            )}
            <Field>
              <FieldLabel htmlFor="s-fromname">From name</FieldLabel>
              <Input
                id="s-fromname"
                value={form.emailFromName}
                onChange={(e) => set("emailFromName", e.target.value)}
                placeholder={form.name}
              />
            </Field>
            <Field data-invalid={Boolean(errors.emailFromAddress) || undefined}>
              <FieldLabel htmlFor="s-from">From address</FieldLabel>
              <Input
                id="s-from"
                type="email"
                value={form.emailFromAddress}
                onChange={(e) => set("emailFromAddress", e.target.value)}
                placeholder="billing@yourdomain.mv"
              />
              {err("emailFromAddress")}
            </Field>
            <Field data-invalid={Boolean(errors.emailReplyTo) || undefined}>
              <FieldLabel htmlFor="s-reply">Reply-To</FieldLabel>
              <Input
                id="s-reply"
                type="email"
                value={form.emailReplyTo}
                onChange={(e) => set("emailReplyTo", e.target.value)}
                placeholder="you@gmail.com"
              />
              {err("emailReplyTo") ?? (
                <FieldDescription>Where customers' replies go.</FieldDescription>
              )}
            </Field>
            <div className="hidden sm:block" />
            <div className="flex min-h-11 items-center gap-2">
              <Checkbox
                id="s-rem"
                checked={form.remindersEnabled}
                onCheckedChange={(c) => set("remindersEnabled", c === true)}
              />
              <Label htmlFor="s-rem">Email overdue reminders</Label>
            </div>
            <Field data-invalid={Boolean(errors.reminderDays) || undefined}>
              <FieldLabel htmlFor="s-days">Days after due date</FieldLabel>
              <Input
                id="s-days"
                value={form.reminderDays}
                onChange={(e) => set("reminderDays", e.target.value)}
                placeholder="1, 7, 14, 30"
              />
              {err("reminderDays")}
            </Field>
          </FieldGroup>
        </CardContent>
      </Card>

      <div className="flex justify-end">
        <Button disabled={saving} onClick={() => void save()}>
          Save settings
        </Button>
      </div>
    </Page>
  )
}

/** A sketch of the document header: logo, name and the accent on a table header. */
function DesignPreview(props: {
  logo: string | null
  name: string
  showName: boolean
  logoHeight: number
  accent: string
}) {
  const accent = hexToRgb(props.accent)
  return (
    <div className="flex flex-col gap-3 rounded-lg border bg-white p-3 text-neutral-900">
      <div className="flex min-w-0 flex-col items-start gap-1">
        {props.logo && (
          <img
            src={props.logo}
            alt=""
            className="w-auto max-w-full object-contain"
            style={{ height: props.logoHeight }}
          />
        )}
        {letterheadShowsName(
          { showName: props.showName, logoSize: "m", accent: "" },
          props.logo !== null
        ) && <div className="font-semibold">{props.name || "Your business"}</div>}
      </div>
      <div
        className="flex justify-between rounded-sm bg-neutral-100 px-2 py-1.5 text-xs font-semibold text-neutral-500"
        style={
          accent
            ? {
                backgroundColor: props.accent,
                color: inkOn(accent) === "white" ? "#fff" : "#171717",
              }
            : undefined
        }
      >
        <span>DESCRIPTION</span>
        <span>AMOUNT</span>
      </div>
    </div>
  )
}
