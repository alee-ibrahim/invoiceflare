import { Link, createFileRoute, useNavigate } from "@tanstack/react-router"
import {
  ArchiveIcon,
  DownloadIcon,
  FilePlusIcon,
  MailIcon,
  MoreHorizontalIcon,
  PencilIcon,
  PhoneIcon,
  ScrollTextIcon,
  SendIcon,
  Trash2Icon,
} from "lucide-react"
import * as React from "react"
import { ConfirmDialog, useAction } from "@/components/dialogs"
import { DocumentTable } from "@/components/document-table"
import { Money } from "@/components/money"
import { Page, PageHeader } from "@/components/page-header"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import {
  archiveCustomerFn,
  customerStatementFn,
  deleteCustomerFn,
  getCustomerFn,
  sendStatementFn,
} from "@/functions"
import { useAppInfo, useBusiness, useCan } from "@/hooks/use-app-info"
import { addMonths, formatDay, formatDayNumeric, startOfMonth } from "@/lib/dates"
import { formatAmount } from "@/lib/money"

export const Route = createFileRoute("/b/$business/customers/$id/")({
  loader: ({ params }) => getCustomerFn({ data: { id: params.id, business: params.business } }),
  head: ({ loaderData }) => ({
    meta: [{ title: `${loaderData?.customer.name ?? "Customer"} · invoiceflare` }],
  }),
  component: CustomerPage,
})

function CustomerPage() {
  const business = useBusiness()
  const { customer, invoices, quotes } = Route.useLoaderData()
  const navigate = useNavigate()
  const canWrite = useCan("customers.write")
  const canDelete = useCan("delete")
  const canReports = useCan("reports.read")
  const { run } = useAction()
  const [confirmDelete, setConfirmDelete] = React.useState(false)

  return (
    <Page>
      <PageHeader
        eyebrow={
          <Link from="/b/$business" to="/b/$business/customers" className="hover:text-foreground">
            Customers
          </Link>
        }
        title={
          <span className="flex flex-wrap items-center gap-3">
            {customer.name}
            {customer.archived && <Badge variant="secondary">Archived</Badge>}
          </span>
        }
        description={[customer.tin && `TIN ${customer.tin}`, customer.currency]
          .filter(Boolean)
          .join(" · ")}
        actions={
          <>
            <Button
              variant="outline"
              nativeButton={false}
              render={
                <Link
                  from="/b/$business"
                  to="/b/$business/quotes/new"
                  search={{ customer: customer.id }}
                />
              }
            >
              <ScrollTextIcon />
              Quote
            </Button>
            <Button
              nativeButton={false}
              render={
                <Link
                  from="/b/$business"
                  to="/b/$business/invoices/new"
                  search={{ customer: customer.id }}
                />
              }
            >
              <FilePlusIcon />
              Invoice
            </Button>
            {canWrite && (
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={<Button variant="outline" size="icon" aria-label="More actions" />}
                >
                  <MoreHorizontalIcon />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-48">
                  <DropdownMenuItem
                    render={
                      <Link
                        from="/b/$business"
                        to="/b/$business/customers/$id/edit"
                        params={{ id: customer.id }}
                      />
                    }
                  >
                    <PencilIcon />
                    Edit
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() =>
                      void run(
                        () =>
                          archiveCustomerFn({
                            data: { business, id: customer.id, archived: !customer.archived },
                          }),
                        customer.archived ? "Restored" : "Archived"
                      )
                    }
                  >
                    <ArchiveIcon />
                    {customer.archived ? "Restore" : "Archive"}
                  </DropdownMenuItem>
                  {canDelete && (
                    <DropdownMenuItem variant="destructive" onClick={() => setConfirmDelete(true)}>
                      <Trash2Icon />
                      Delete
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </>
        }
      />

      <div className="grid gap-4 sm:grid-cols-3">
        <Card size="sm">
          <CardHeader>
            <CardDescription>Balance owed</CardDescription>
            <CardTitle className="text-xl! font-semibold">
              <Money value={customer.balanceMvr} />
            </CardTitle>
          </CardHeader>
        </Card>
        <Card size="sm" className={customer.overdueMvr > 0 ? "ring-red-500/30" : undefined}>
          <CardHeader>
            <CardDescription>Overdue</CardDescription>
            <CardTitle
              className={
                customer.overdueMvr > 0
                  ? "text-xl! font-semibold text-red-700 dark:text-red-400"
                  : "text-xl! font-semibold"
              }
            >
              <Money value={customer.overdueMvr} />
            </CardTitle>
          </CardHeader>
        </Card>
        <Card size="sm">
          <CardHeader>
            <CardDescription>Invoices issued</CardDescription>
            <CardTitle className="text-xl! font-semibold">{customer.invoiceCount}</CardTitle>
          </CardHeader>
        </Card>
      </div>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <Tabs defaultValue="invoices" className="min-w-0">
          <TabsList>
            <TabsTrigger value="invoices">Invoices</TabsTrigger>
            <TabsTrigger value="quotes">Quotes</TabsTrigger>
            {canReports && <TabsTrigger value="statement">Statement</TabsTrigger>}
          </TabsList>
          <TabsContent value="invoices" className="mt-4">
            <DocumentTable kind="invoice" rows={invoices} />
          </TabsContent>
          <TabsContent value="quotes" className="mt-4">
            <DocumentTable kind="quote" rows={quotes} />
          </TabsContent>
          {canReports && (
            <TabsContent value="statement" className="mt-4">
              <StatementPanel customerId={customer.id} />
            </TabsContent>
          )}
        </Tabs>

        <div className="flex flex-col gap-4">
          <Card size="sm">
            <CardHeader>
              <CardTitle>Details</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-2 text-sm">
              {customer.address && <p className="whitespace-pre-line">{customer.address}</p>}
              {customer.phone && (
                <a
                  href={`tel:${customer.phone}`}
                  className="flex items-center gap-2 underline-offset-4 hover:underline"
                >
                  <PhoneIcon className="size-3.5 text-muted-foreground" />
                  {customer.phone}
                </a>
              )}
              {customer.email && (
                <a
                  href={`mailto:${customer.email}`}
                  className="flex items-center gap-2 underline-offset-4 hover:underline"
                >
                  <MailIcon className="size-3.5 text-muted-foreground" />
                  {customer.email}
                </a>
              )}
              {customer.paymentTermsDays !== null && (
                <p className="text-muted-foreground">
                  Pays within {customer.paymentTermsDays} days
                </p>
              )}
              {customer.notes && <p className="text-muted-foreground">{customer.notes}</p>}
            </CardContent>
          </Card>
          <Card size="sm">
            <CardHeader>
              <CardTitle>Contacts</CardTitle>
              <CardDescription>
                {customer.contacts.length ? "Ticks show what each one receives" : "None yet"}
              </CardDescription>
            </CardHeader>
            {customer.contacts.length > 0 && (
              <CardContent className="flex flex-col gap-3 text-sm">
                {customer.contacts.map((c) => (
                  <div key={c.id} className="flex flex-col gap-1">
                    <div className="font-medium">
                      {c.name}{" "}
                      {c.role && (
                        <span className="font-normal text-muted-foreground">· {c.role}</span>
                      )}
                    </div>
                    {c.emails && <div className="truncate text-muted-foreground">{c.emails}</div>}
                    {c.phone && <div className="text-muted-foreground">{c.phone}</div>}
                    <div className="flex flex-wrap gap-1">
                      {c.getsInvoices && <Badge variant="secondary">Invoices</Badge>}
                      {c.getsQuotes && <Badge variant="secondary">Quotes</Badge>}
                      {c.getsStatements && <Badge variant="secondary">Statements</Badge>}
                      {c.getsReminders && <Badge variant="secondary">Reminders</Badge>}
                    </div>
                  </div>
                ))}
              </CardContent>
            )}
          </Card>
        </div>
      </div>

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Delete ${customer.name}?`}
        description="Only customers with no documents can be deleted. Others can be archived."
        confirm="Delete"
        destructive
        onConfirm={async () => {
          const ok = await run(
            () => deleteCustomerFn({ data: { business, id: customer.id } }),
            "Customer deleted"
          )
          if (ok !== undefined)
            void navigate({ from: "/b/$business", to: "/b/$business/customers" })
        }}
      />
    </Page>
  )
}

type StatementData = Awaited<ReturnType<typeof customerStatementFn>>

function StatementPanel({ customerId }: { customerId: string }) {
  const business = useBusiness()
  const info = useAppInfo()
  const [from, setFrom] = React.useState(startOfMonth(addMonths(info.today, -5)))
  const [to, setTo] = React.useState(info.today)
  const [data, setData] = React.useState<StatementData | null>(null)
  const [error, setError] = React.useState<string | null>(null)
  const [sending, setSending] = React.useState(false)

  React.useEffect(() => {
    let cancelled = false
    customerStatementFn({ data: { business, id: customerId, from, to } }).then(
      (d) => {
        if (cancelled) return
        setData(d)
        setError(null)
      },
      (e: unknown) => !cancelled && setError(e instanceof Error ? e.message : "Could not load.")
    )
    return () => {
      cancelled = true
    }
  }, [business, customerId, from, to])

  const s = data?.statement
  return (
    <Card>
      <CardHeader>
        <CardTitle>Statement of account</CardTitle>
        <CardDescription>
          Date, bill number, amount, settled and running balance, in MVR.
        </CardDescription>
        <CardAction className="flex gap-2">
          <Button
            variant="outline"
            size="sm"
            nativeButton={false}
            render={
              <a href={`/b/${business}/_statement/${customerId}?from=${from}&to=${to}&download`} />
            }
          >
            <DownloadIcon />
            PDF
          </Button>
          <Button size="sm" onClick={() => setSending(true)} disabled={!data}>
            <SendIcon />
            Email
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="grid grid-cols-2 gap-3 sm:max-w-md">
          <Field>
            <FieldLabel htmlFor="st-from">From</FieldLabel>
            <Input
              id="st-from"
              type="date"
              value={from}
              onChange={(e) => e.target.value && setFrom(e.target.value)}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="st-to">To</FieldLabel>
            <Input
              id="st-to"
              type="date"
              value={to}
              onChange={(e) => e.target.value && setTo(e.target.value)}
            />
          </Field>
        </div>
        {error && <p className="text-sm text-destructive">{error}</p>}
        {s && (
          <div className="overflow-hidden rounded-lg border">
            <table className="w-full table-fixed text-sm">
              <thead className="bg-muted/50 text-xs text-muted-foreground">
                <tr>
                  <th className="w-24 px-3 py-2 text-left font-medium">Date</th>
                  <th className="px-3 py-2 text-left font-medium">Bill no</th>
                  <th className="hidden w-32 px-3 py-2 text-right font-medium sm:table-cell">
                    Amount
                  </th>
                  <th className="hidden w-32 px-3 py-2 text-right font-medium sm:table-cell">
                    Settled
                  </th>
                  <th className="w-32 px-3 py-2 text-right font-medium">Balance</th>
                </tr>
              </thead>
              <tbody className="figures">
                <tr className="border-t text-muted-foreground">
                  <td className="px-3 py-2">{formatDayNumeric(s.from)}</td>
                  <td className="px-3 py-2">Opening balance</td>
                  <td className="hidden sm:table-cell" />
                  <td className="hidden sm:table-cell" />
                  <td className="px-3 py-2 text-right">{formatAmount(s.opening)}</td>
                </tr>
                {s.lines.map((l, i) => (
                  <tr key={i} className="border-t">
                    <td className="px-3 py-2">{formatDayNumeric(l.date)}</td>
                    <td className="truncate px-3 py-2" title={l.description}>
                      {l.number}
                      <span className="block truncate text-xs text-muted-foreground sm:hidden">
                        {l.amount ? `+${formatAmount(l.amount)}` : `-${formatAmount(l.settled)}`}
                      </span>
                    </td>
                    <td className="hidden px-3 py-2 text-right sm:table-cell">
                      {l.amount ? formatAmount(l.amount) : ""}
                    </td>
                    <td className="hidden px-3 py-2 text-right sm:table-cell">
                      {l.settled ? formatAmount(l.settled) : ""}
                    </td>
                    <td className="px-3 py-2 text-right">{formatAmount(l.balance)}</td>
                  </tr>
                ))}
                <tr className="border-t bg-muted/40 font-semibold">
                  <td className="px-3 py-2" colSpan={2}>
                    Balance due {formatDay(s.to)}
                  </td>
                  <td className="hidden px-3 py-2 text-right sm:table-cell">
                    {formatAmount(s.totalInvoiced)}
                  </td>
                  <td className="hidden px-3 py-2 text-right sm:table-cell">
                    {formatAmount(s.totalSettled)}
                  </td>
                  <td className="px-3 py-2 text-right">{formatAmount(s.closing)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        )}
      </CardContent>
      {data && (
        <SendStatementDialog
          open={sending}
          onOpenChange={setSending}
          customerId={customerId}
          from={from}
          to={to}
          recipients={data.recipients}
          customerName={data.statement.customer.name}
        />
      )}
    </Card>
  )
}

function SendStatementDialog({
  open,
  onOpenChange,
  customerId,
  from,
  to,
  recipients,
  customerName,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  customerId: string
  from: string
  to: string
  recipients: Array<string>
  customerName: string
}) {
  const business = useBusiness()
  const info = useAppInfo()
  const { run, busy } = useAction()
  const [toList, setToList] = React.useState(recipients.join(", "))
  const [cc, setCc] = React.useState("")
  const [message, setMessage] = React.useState(
    `Dear ${customerName},\n\nPlease find attached your statement of account from ${formatDay(from)} to ${formatDay(to)}.\n\nThank you,\n${info.business.name}`
  )
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Email the statement</DialogTitle>
          <DialogDescription>
            {info.emailProblem ?? "The statement PDF is attached."}
          </DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="ss-to">To</FieldLabel>
            <Input id="ss-to" value={toList} onChange={(e) => setToList(e.target.value)} />
          </Field>
          <Field>
            <FieldLabel htmlFor="ss-cc">Cc</FieldLabel>
            <Input
              id="ss-cc"
              value={cc}
              onChange={(e) => setCc(e.target.value)}
              placeholder="Optional"
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="ss-msg">Message</FieldLabel>
            <Textarea
              id="ss-msg"
              rows={7}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
            />
          </Field>
        </FieldGroup>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            disabled={busy || Boolean(info.emailProblem)}
            onClick={async () => {
              const ok = await run(
                () =>
                  sendStatementFn({
                    data: {
                      business,
                      id: customerId,
                      from,
                      to,
                      recipients: toList,
                      cc,
                      message,
                    },
                  }),
                "Statement sent"
              )
              if (ok !== undefined) onOpenChange(false)
            }}
          >
            Send
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
