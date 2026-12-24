import { createFileRoute, useRouter } from "@tanstack/react-router"
import { CheckCircle2Icon, FileUpIcon, XCircleIcon } from "lucide-react"
import * as React from "react"
import { toast } from "sonner"
import { Page, PageHeader } from "@/components/page-header"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { runImportFn } from "@/functions"
import { parseCsv, parseXlsx, toCsv } from "@/lib/sheets"
import type { ImportType } from "@/lib/imports"
import { IMPORT_TYPES, importColumns } from "@/lib/imports"
import type { ImportResult } from "@/server/importer"
import { useBusiness, useGst } from "@/hooks/use-app-info"

export const Route = createFileRoute("/b/$business/import")({
  head: () => ({ meta: [{ title: "Import · invoiceflare" }] }),
  component: ImportPage,
})

const LABELS: Record<ImportType, string> = {
  customers: "Customers",
  invoices: "Invoices",
  quotes: "Quotes",
  payments: "Payments",
}

const HELP: Record<ImportType, string> = {
  customers: "One row per customer. Names that already exist are skipped.",
  invoices:
    "One row per line item; rows with the same number make one invoice. Customers are matched by name, or created. status: draft, sent, paid or void; amount_paid and paid_date record a payment.",
  quotes:
    "One row per line item; rows with the same number make one quote. status: draft, sent, accepted, declined or expired.",
  payments:
    "One row per payment, matched to an invoice by its number. method: bank_transfer, cash, cheque, card or other.",
}

const SAMPLES: Record<ImportType, Array<Array<string>>> = {
  customers: [
    [
      "name",
      "tin",
      "address",
      "phone",
      "email",
      "currency",
      "payment_terms_days",
      "contact_name",
      "contact_email",
    ],
    [
      "Coral Bay Resort Pvt Ltd",
      "1000001GST501",
      "K. Example Island",
      "+960 300 0000",
      "accounts@coralbay.example",
      "USD",
      "30",
      "Aisha Ahmed",
      "aisha@coralbay.example",
    ],
  ],
  invoices: [
    [
      "number",
      "customer",
      "issue_date",
      "due_date",
      "currency",
      "exchange_rate",
      "description",
      "unit",
      "quantity",
      "rate",
      "gst_rate",
      "status",
      "amount_paid",
      "paid_date",
    ],
    [
      "INV-2025-0101",
      "Coral Bay Resort Pvt Ltd",
      "2025-11-03",
      "2025-12-03",
      "MVR",
      "",
      "Thatch roofing panels",
      "bundle",
      "1200",
      "95.00",
      "8",
      "paid",
      "123120.00",
      "2025-11-20",
    ],
    [
      "INV-2025-0101",
      "Coral Bay Resort Pvt Ltd",
      "2025-11-03",
      "2025-12-03",
      "MVR",
      "",
      "Delivery to jetty",
      "trip",
      "1",
      "1500.00",
      "8",
      "paid",
      "",
      "",
    ],
  ],
  quotes: [
    [
      "number",
      "customer",
      "issue_date",
      "valid_until",
      "currency",
      "exchange_rate",
      "description",
      "unit",
      "quantity",
      "rate",
      "gst_rate",
      "status",
    ],
    [
      "QUO-2025-0040",
      "Coral Bay Resort Pvt Ltd",
      "2025-10-01",
      "2025-10-31",
      "USD",
      "15.42",
      "Coir rope 12 mm",
      "roll",
      "40",
      "18.50",
      "8",
      "accepted",
    ],
  ],
  payments: [
    ["invoice_number", "date", "amount", "method", "bank", "reference"],
    ["INV-2025-0101", "2025-11-20", "50000.00", "bank_transfer", "BML", "FT2511200001"],
  ],
}

/** The template's rows; without GST registration, only the columns offered and a payment to match. */
function sample(type: ImportType, gst: boolean) {
  if (gst) return SAMPLES[type]
  const { required, optional } = importColumns(type, gst)
  const rows = SAMPLES[type]
  const keep = rows[0]!.map((c) => required.includes(c) || optional.includes(c))
  return rows.map((row) =>
    row.filter((_, i) => keep[i]).map((cell) => (cell === "123120.00" ? "115500.00" : cell))
  )
}

function download(type: ImportType, gst: boolean) {
  const blob = new Blob([toCsv(sample(type, gst))], { type: "text/csv;charset=utf-8" })
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url
  a.download = `invoiceflare-${type}-template.csv`
  a.click()
  URL.revokeObjectURL(url)
}

function ImportPage() {
  const business = useBusiness()
  const router = useRouter()
  const [type, setType] = React.useState<ImportType>("customers")
  const [rows, setRows] = React.useState<Array<Array<string>> | null>(null)
  const [fileName, setFileName] = React.useState("")
  const [result, setResult] = React.useState<ImportResult | null>(null)
  const [busy, setBusy] = React.useState(false)
  const gst = useGst()
  const columns = importColumns(type, gst)

  async function readFile(file: File) {
    setResult(null)
    setFileName(file.name)
    try {
      const parsed = /\.xlsx$/i.test(file.name)
        ? parseXlsx(new Uint8Array(await file.arrayBuffer()))
        : parseCsv(await file.text())
      if (parsed.length < 2) throw new Error("The file has no rows under its header.")
      if (parsed.length > 5001) throw new Error("At most 5,000 rows at a time.")
      setRows(parsed)
    } catch (error) {
      setRows(null)
      toast.error(error instanceof Error ? error.message : "Could not read that file.")
    }
  }

  async function submit(commit: boolean) {
    if (!rows) return
    setBusy(true)
    try {
      const r = await runImportFn({ data: { business, type, rows, commit } })
      setResult(r)
      if (commit) {
        toast.success(`Imported ${r.created} row${r.created === 1 ? "" : "s"}`)
        await router.invalidate()
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Import failed.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <Page width="narrow">
      <PageHeader
        title="Import"
        description="Bring customers, invoices, quotes and payments in from CSV or Excel (XLSX)."
      />
      <Card>
        <CardHeader>
          <CardTitle>1. Choose what and the file</CardTitle>
          <CardDescription>
            The first row must be column names. Dates as YYYY-MM-DD or DD/MM/YYYY.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="im-type">Import</FieldLabel>
              <NativeSelect
                id="im-type"
                className="w-full sm:w-64"
                value={type}
                onChange={(e) => {
                  setType(e.target.value as ImportType)
                  setResult(null)
                }}
              >
                {IMPORT_TYPES.map((t) => (
                  <NativeSelectOption key={t} value={t}>
                    {LABELS[t]}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
              <FieldDescription>{HELP[type]}</FieldDescription>
            </Field>
            <div className="rounded-lg bg-muted/50 p-3 text-sm">
              <div>
                <span className="font-medium">Required:</span> {columns.required.join(", ")}
              </div>
              <div className="text-muted-foreground">
                <span className="font-medium text-foreground">Optional:</span>{" "}
                {columns.optional.join(", ")}
              </div>
              <Button variant="link" className="h-auto px-0" onClick={() => download(type, gst)}>
                Download a template
              </Button>
            </div>
            <Field>
              <FieldLabel htmlFor="im-file">File</FieldLabel>
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="outline" nativeButton={false} render={<label htmlFor="im-file" />}>
                  <FileUpIcon />
                  Choose CSV or XLSX
                </Button>
                <input
                  id="im-file"
                  type="file"
                  accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                  className="sr-only"
                  onChange={(e) => {
                    const f = e.target.files?.[0]
                    if (f) void readFile(f)
                  }}
                />
                {fileName && (
                  <span className="text-sm text-muted-foreground">
                    {fileName}
                    {rows ? ` · ${rows.length - 1} rows` : ""}
                  </span>
                )}
              </div>
            </Field>
          </FieldGroup>
        </CardContent>
      </Card>

      {rows && (
        <Card>
          <CardHeader>
            <CardTitle>2. Check, then import</CardTitle>
            <CardDescription>
              Checking writes nothing. Importing writes every row that passed.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" disabled={busy} onClick={() => void submit(false)}>
                Check rows
              </Button>
              <Button
                disabled={busy || !result || result.committed || result.created === 0}
                onClick={() => void submit(true)}
              >
                Import{" "}
                {result && !result.committed
                  ? `${result.created} row${result.created === 1 ? "" : "s"}`
                  : ""}
              </Button>
            </div>
            {result && (
              <div className="flex flex-col gap-2">
                <p className="text-sm">
                  {result.committed ? "Imported" : "Would import"}:{" "}
                  <span className="font-medium">{result.created}</span> ok,{" "}
                  <span
                    className={result.errors ? "font-medium text-red-700 dark:text-red-400" : ""}
                  >
                    {result.errors}
                  </span>{" "}
                  skipped.
                </p>
                <ul className="max-h-96 overflow-y-auto rounded-lg border text-sm">
                  {result.results.map((r, i) => (
                    <li
                      key={i}
                      className="flex items-start gap-2 border-b px-3 py-2 last:border-b-0"
                    >
                      {r.ok ? (
                        <CheckCircle2Icon className="mt-0.5 size-4 shrink-0 text-emerald-600" />
                      ) : (
                        <XCircleIcon className="mt-0.5 size-4 shrink-0 text-red-600" />
                      )}
                      <span className="w-14 shrink-0 text-muted-foreground">Row {r.row}</span>
                      <span className="min-w-0 break-words">{r.message}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </CardContent>
        </Card>
      )}
    </Page>
  )
}
