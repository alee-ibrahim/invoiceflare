import { Link, useNavigate } from "@tanstack/react-router"
import {
  BanknoteIcon,
  CheckIcon,
  CopyIcon,
  DownloadIcon,
  FileMinusIcon,
  FileOutputIcon,
  LinkIcon,
  MailIcon,
  MoreHorizontalIcon,
  PencilIcon,
  SendIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react"
import * as React from "react"
import { toast } from "sonner"
import {
  AttachmentsCard,
  PaymentAttachmentsButton,
  PaymentAttachmentsDialog,
} from "@/components/attachments"
import { ConfirmDialog, PaymentDialog, SendDialog, useAction } from "@/components/dialogs"
import { DETAIL_PATHS, EDIT_PATHS, KIND_PATHS } from "@/components/document-table"
import { Money } from "@/components/money"
import { Page, PageHeader } from "@/components/page-header"
import { PaidStamp } from "@/components/paid-stamp"
import { ProjectSelect } from "@/components/project-select"
import { StatusBadge } from "@/components/status-badge"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Separator } from "@/components/ui/separator"
import {
  assignProjectFn,
  convertQuoteFn,
  deleteDocumentFn,
  deletePaymentFn,
  duplicateDocumentFn,
  issueDocumentFn,
  setQuoteStatusFn,
  shareDocumentFn,
  unshareDocumentFn,
  voidDocumentFn,
} from "@/functions"
import { useAppInfo, useBusiness, useCan, useGst } from "@/hooks/use-app-info"
import { useTimeZone } from "@/hooks/use-time-zone"
import { formatDay } from "@/lib/dates"
import { LOGO_PREVIEW_HEIGHT, hexToRgb, inkOn, letterheadShowsName } from "@/lib/design"
import { documentShowsGst, documentTitle, printedTin } from "@/lib/gst"
import { formatAmount, formatFx, formatMoney, formatQuantity, formatRate } from "@/lib/money"
import { documentParty, partyLines } from "@/lib/party"
import { methodLabel } from "@/lib/schemas"
import { KIND_LABELS, paidStamp } from "@/lib/status"
import { TAX_CATEGORY_LABELS } from "@/lib/totals"
import { formatDateTime } from "@/lib/time"
import type { DocumentDetail } from "@/server/documents"
import type { ProjectOption } from "@/server/projects"

type Confirm = "void" | "delete" | "decline" | "unshare" | null

export function DocumentView({
  doc,
  shareUrl,
  mail,
  projects = [],
}: {
  doc: DocumentDetail
  shareUrl: string | null
  mail: { to: Array<string>; subject: string; message: string }
  projects?: Array<ProjectOption>
}) {
  const business = useBusiness()
  const info = useAppInfo()
  const gst = useGst()
  const navigate = useNavigate()
  const timeZone = useTimeZone()
  const { run, busy } = useAction()
  const canWrite = useCan(
    doc.kind === "credit_note"
      ? "finance.write"
      : doc.kind === "quote"
        ? "quotes.write"
        : "documents.write"
  )
  // Quotes-only staff can't convert quotes or open invoices.
  const canInvoice = useCan("documents.write")
  const canRecords = useCan("records.read")
  const canFinance = useCan("finance.write")
  const canDelete = useCan("delete")
  const [sending, setSending] = React.useState(false)
  const [paying, setPaying] = React.useState(false)
  const [confirm, setConfirm] = React.useState<Confirm>(null)
  const [paymentFiles, setPaymentFiles] = React.useState<{ id: string; label: string } | null>(null)
  const label = KIND_LABELS[doc.kind]
  const isDraft = doc.status === "draft"
  const editable =
    isDraft || (doc.kind === "quote" && doc.status === "sent" && !doc.convertedInvoice)
  const open = doc.kind === "invoice" && ["sent", "partial", "overdue"].includes(doc.status)
  const deletable = isDraft || (doc.kind === "quote" && !doc.convertedInvoice)
  const pdfHref = `/b/${business}/_pdf/${doc.id}`
  const mailDefaults = React.useMemo(() => mail, [mail])

  const copyLink = async () => {
    const url = shareUrl ?? (await run(() => shareDocumentFn({ data: { business, id: doc.id } })))
    if (!url) return
    try {
      await navigator.clipboard.writeText(url)
      toast.success("Link copied")
    } catch {
      toast.message(url)
    }
  }

  const primary = (() => {
    if (!canWrite) return null
    if (isDraft)
      return (
        <Button
          disabled={busy}
          onClick={() =>
            void run(
              () => issueDocumentFn({ data: { business, id: doc.id } }),
              `${label.one} issued`
            )
          }
        >
          <CheckIcon />
          Issue
        </Button>
      )
    if (open && canFinance)
      return (
        <Button onClick={() => setPaying(true)}>
          <BanknoteIcon />
          Record payment
        </Button>
      )
    if (canInvoice && doc.kind === "quote" && !doc.convertedInvoice && doc.status !== "declined")
      return (
        <Button
          disabled={busy}
          onClick={async () => {
            const id = await run(
              () => convertQuoteFn({ data: { business, id: doc.id } }),
              "Converted to a draft invoice"
            )
            if (id)
              void navigate({
                from: "/b/$business",
                to: "/b/$business/invoices/$id",
                params: { id },
              })
          }}
        >
          <FileOutputIcon />
          Convert to invoice
        </Button>
      )
    return null
  })()

  return (
    <Page>
      <PageHeader
        eyebrow={
          <Link from="/b/$business" to={KIND_PATHS[doc.kind]} className="hover:text-foreground">
            {label.many}
          </Link>
        }
        title={
          <span className="flex flex-wrap items-center gap-3">
            {doc.number ?? `Draft ${label.one.toLowerCase()}`}
            <StatusBadge status={doc.status} />
          </span>
        }
        description={`${doc.customerName} · ${formatDay(doc.issueDate)} · ${formatMoney(doc.total, doc.currency)}`}
        actions={
          <>
            <Button
              variant="outline"
              nativeButton={false}
              render={<a href={`${pdfHref}?download`} />}
            >
              <DownloadIcon />
              PDF
            </Button>
            {canWrite && doc.status !== "void" && (
              <Button variant="outline" onClick={() => setSending(true)}>
                <SendIcon />
                Send
              </Button>
            )}
            {primary}
            <DropdownMenu>
              <DropdownMenuTrigger
                render={<Button variant="outline" size="icon" aria-label="More actions" />}
              >
                <MoreHorizontalIcon />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuGroup>
                  {canWrite && editable && (
                    <DropdownMenuItem
                      render={
                        <Link
                          from="/b/$business"
                          to={EDIT_PATHS[doc.kind]}
                          params={{ id: doc.id }}
                        />
                      }
                    >
                      <PencilIcon />
                      Edit
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem render={<a href={pdfHref} target="_blank" rel="noreferrer" />}>
                    <FileOutputIcon />
                    Open PDF
                  </DropdownMenuItem>
                  {doc.originalName && (
                    <DropdownMenuItem
                      render={
                        <a
                          href={`/b/${business}/_original/${doc.id}`}
                          target="_blank"
                          rel="noreferrer"
                        />
                      }
                    >
                      <FileOutputIcon />
                      Original file
                    </DropdownMenuItem>
                  )}
                  {!isDraft && doc.status !== "void" && (
                    <DropdownMenuItem onClick={() => void copyLink()}>
                      <LinkIcon />
                      {shareUrl ? "Copy public link" : "Create public link"}
                    </DropdownMenuItem>
                  )}
                  {canWrite && doc.kind !== "credit_note" && (
                    <DropdownMenuItem
                      onClick={async () => {
                        const id = await run(
                          () => duplicateDocumentFn({ data: { business, id: doc.id } }),
                          "Copied to a new draft"
                        )
                        if (id)
                          void navigate({
                            from: "/b/$business",
                            to: DETAIL_PATHS[doc.kind],
                            params: { id },
                          })
                      }}
                    >
                      <CopyIcon />
                      Duplicate
                    </DropdownMenuItem>
                  )}
                </DropdownMenuGroup>
                {doc.kind === "quote" &&
                  canWrite &&
                  doc.status !== "draft" &&
                  !doc.convertedInvoice && (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuGroup>
                        {doc.status !== "accepted" && (
                          <DropdownMenuItem
                            onClick={() =>
                              void run(
                                () =>
                                  setQuoteStatusFn({
                                    data: { business, id: doc.id, status: "accepted" },
                                  }),
                                "Marked accepted"
                              )
                            }
                          >
                            <CheckIcon />
                            Mark accepted
                          </DropdownMenuItem>
                        )}
                        {doc.status !== "declined" && (
                          <DropdownMenuItem onClick={() => setConfirm("decline")}>
                            <XIcon />
                            Mark declined
                          </DropdownMenuItem>
                        )}
                      </DropdownMenuGroup>
                    </>
                  )}
                {doc.kind === "invoice" && open && canFinance && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      render={
                        <Link
                          from="/b/$business"
                          to="/b/$business/credit-notes/new"
                          search={{ customer: doc.customerId, invoice: doc.id }}
                        />
                      }
                    >
                      <FileMinusIcon />
                      Raise a credit note
                    </DropdownMenuItem>
                  </>
                )}
                {(shareUrl ||
                  (canFinance && !isDraft && doc.status !== "void" && doc.kind !== "quote") ||
                  (canDelete && deletable)) && <DropdownMenuSeparator />}
                <DropdownMenuGroup>
                  {shareUrl && canWrite && (
                    <DropdownMenuItem onClick={() => setConfirm("unshare")}>
                      <LinkIcon />
                      Turn off public link
                    </DropdownMenuItem>
                  )}
                  {canFinance && !isDraft && doc.status !== "void" && doc.kind !== "quote" && (
                    <DropdownMenuItem variant="destructive" onClick={() => setConfirm("void")}>
                      <XIcon />
                      Void
                    </DropdownMenuItem>
                  )}
                  {canDelete && deletable && (
                    <DropdownMenuItem variant="destructive" onClick={() => setConfirm("delete")}>
                      <Trash2Icon />
                      Delete
                    </DropdownMenuItem>
                  )}
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        }
      />

      <div className="grid gap-4 sm:gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <DocumentPreview doc={doc} />

        <div className="flex min-w-0 flex-col gap-4">
          {doc.kind !== "credit_note" && (doc.project || projects.length > 0) && (
            <ProjectCard doc={doc} projects={projects} />
          )}

          {doc.internalNotes && (
            <Card size="sm">
              <CardHeader>
                <CardTitle>Internal notes</CardTitle>
                <CardDescription>Not printed or shared.</CardDescription>
              </CardHeader>
              <CardContent>
                <p className="text-sm whitespace-pre-line">{doc.internalNotes}</p>
              </CardContent>
            </Card>
          )}

          {doc.kind === "invoice" && !isDraft && (
            <Card size="sm">
              <CardHeader>
                <CardTitle>Balance</CardTitle>
                <CardDescription>
                  {doc.dueDate ? `Due ${formatDay(doc.dueDate)}` : "No due date"}
                </CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-2 text-sm">
                <Row label="Total" value={<Money value={doc.total} currency={doc.currency} />} />
                {doc.credited > 0 && (
                  <Row
                    label="Credited"
                    value={<Money value={-doc.credited} currency={doc.currency} />}
                  />
                )}
                <Row label="Paid" value={<Money value={-doc.paid} currency={doc.currency} />} />
                <Separator />
                <Row
                  label={<span className="font-medium text-foreground">Balance due</span>}
                  value={
                    <Money
                      value={doc.balance}
                      currency={doc.currency}
                      className="text-base font-semibold"
                    />
                  }
                />
              </CardContent>
            </Card>
          )}

          {(doc.sourceQuote ||
            doc.convertedInvoice ||
            doc.creditedInvoice ||
            doc.creditNotes.length > 0 ||
            doc.recurringId) && (
            <Card size="sm">
              <CardHeader>
                <CardTitle>Linked</CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-2 text-sm">
                {doc.sourceQuote && (
                  <Row
                    label="From quote"
                    value={
                      <Link
                        from="/b/$business"
                        to="/b/$business/quotes/$id"
                        params={{ id: doc.sourceQuote.id }}
                        className="underline underline-offset-4"
                      >
                        {doc.sourceQuote.number ?? "Draft"}
                      </Link>
                    }
                  />
                )}
                {doc.convertedInvoice && (
                  <Row
                    label="Invoice"
                    value={
                      canRecords ? (
                        <Link
                          from="/b/$business"
                          to="/b/$business/invoices/$id"
                          params={{ id: doc.convertedInvoice.id }}
                          className="underline underline-offset-4"
                        >
                          {doc.convertedInvoice.number ?? "Draft"}
                        </Link>
                      ) : (
                        (doc.convertedInvoice.number ?? "Draft")
                      )
                    }
                  />
                )}
                {doc.creditedInvoice && (
                  <Row
                    label="Credits invoice"
                    value={
                      <Link
                        from="/b/$business"
                        to="/b/$business/invoices/$id"
                        params={{ id: doc.creditedInvoice.id }}
                        className="underline underline-offset-4"
                      >
                        {doc.creditedInvoice.number}
                      </Link>
                    }
                  />
                )}
                {doc.creditNotes.map((c) => (
                  <Row
                    key={c.id}
                    label={
                      <Link
                        from="/b/$business"
                        to="/b/$business/credit-notes/$id"
                        params={{ id: c.id }}
                        className="underline underline-offset-4"
                      >
                        {c.number ?? "Draft credit note"}
                      </Link>
                    }
                    value={<Money value={c.total} currency={doc.currency} />}
                  />
                ))}
                {doc.recurringId && (
                  <Row
                    label="Created by"
                    value={
                      <Link
                        from="/b/$business"
                        to="/b/$business/recurring/$id"
                        params={{ id: doc.recurringId }}
                        className="underline underline-offset-4"
                      >
                        a schedule
                      </Link>
                    }
                  />
                )}
              </CardContent>
            </Card>
          )}

          {doc.kind === "invoice" && !isDraft && (
            <Card size="sm">
              <CardHeader>
                <CardTitle>Payments</CardTitle>
                <CardDescription>
                  {doc.payments.length ? `${doc.payments.length} recorded` : "None yet"}
                </CardDescription>
              </CardHeader>
              {doc.payments.length > 0 && (
                <CardContent className="flex flex-col gap-3 text-sm">
                  {doc.payments.map((p) => (
                    <div key={p.id} className="flex items-start gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="font-medium">
                          <Money value={p.amount} currency={doc.currency} />
                        </div>
                        <div className="truncate text-xs text-muted-foreground">
                          {formatDay(p.date)} · {methodLabel(p.method)}
                          {p.bank ? ` · ${p.bank}` : ""}
                          {p.reference ? ` · ${p.reference}` : ""}
                        </div>
                      </div>
                      <PaymentAttachmentsButton
                        count={p.attachmentCount}
                        label={`${formatDay(p.date)} ${formatMoney(p.amount, doc.currency)}`}
                        onClick={() =>
                          setPaymentFiles({
                            id: p.id,
                            label: `${formatMoney(p.amount, doc.currency)} on ${formatDay(p.date)} · ${methodLabel(p.method)}${p.reference ? ` · ${p.reference}` : ""}`,
                          })
                        }
                      />
                      {canFinance && (
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label="Remove payment"
                          onClick={() =>
                            void run(
                              () => deletePaymentFn({ data: { business, id: p.id } }),
                              "Payment removed"
                            )
                          }
                        >
                          <Trash2Icon />
                        </Button>
                      )}
                    </div>
                  ))}
                </CardContent>
              )}
            </Card>
          )}

          <AttachmentsCard
            entityType="document"
            entityId={doc.id}
            description={
              doc.kind === "quote"
                ? "Signed copies, specs, the customer's PO"
                : "Signed copies, delivery notes, the customer's PO"
            }
          />

          <Card size="sm">
            <CardHeader>
              <CardTitle>Emails</CardTitle>
              <CardDescription>
                {doc.emails.length
                  ? "Every send, newest first"
                  : info.emailProblem
                    ? info.emailProblem
                    : "Not sent by email yet"}
              </CardDescription>
            </CardHeader>
            {doc.emails.length > 0 && (
              <CardContent className="flex flex-col gap-3 text-sm">
                {doc.emails.map((e) => (
                  <div key={e.id} className="flex flex-col gap-0.5">
                    <div className="flex items-center gap-2">
                      <MailIcon className="size-3.5 text-muted-foreground" />
                      <span className="min-w-0 flex-1 truncate font-medium" title={e.to}>
                        {e.to}
                      </span>
                      <Badge variant={e.status === "sent" ? "secondary" : "destructive"}>
                        {e.kind === "reminder"
                          ? "Reminder"
                          : e.status === "sent"
                            ? "Sent"
                            : "Failed"}
                      </Badge>
                    </div>
                    {e.cc && (
                      <span className="truncate text-xs text-muted-foreground">Cc {e.cc}</span>
                    )}
                    <span className="text-xs text-muted-foreground">
                      {formatDateTime(e.at, timeZone)} · {e.sentBy}
                    </span>
                    {e.error && <span className="text-xs text-destructive">{e.error}</span>}
                  </div>
                ))}
              </CardContent>
            )}
          </Card>

          {shareUrl && (
            <Card size="sm">
              <CardHeader>
                <CardTitle>Public link</CardTitle>
                <CardDescription>
                  Anyone with it can view and download this {label.one.toLowerCase()}.
                </CardDescription>
              </CardHeader>
              <CardContent className="flex items-center gap-2">
                <code className="min-w-0 flex-1 truncate rounded bg-muted px-2 py-1 text-xs">
                  {shareUrl}
                </code>
                <Button
                  variant="outline"
                  size="icon-sm"
                  aria-label="Copy link"
                  onClick={() => void copyLink()}
                >
                  <CopyIcon />
                </Button>
              </CardContent>
            </Card>
          )}
        </div>
      </div>

      <SendDialog
        open={sending}
        onOpenChange={setSending}
        documentId={doc.id}
        defaults={mailDefaults}
        issuesDraft={isDraft}
      />
      {doc.kind === "invoice" && (
        <PaymentDialog
          open={paying}
          onOpenChange={setPaying}
          invoice={{ id: doc.id, number: doc.number, currency: doc.currency, balance: doc.balance }}
        />
      )}
      <PaymentAttachmentsDialog
        payment={paymentFiles}
        onOpenChange={(o) => !o && setPaymentFiles(null)}
      />
      <ConfirmDialog
        open={confirm === "void"}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={`Void ${doc.number}?`}
        description={`It stays in your records with its number, marked void, and no longer counts in balances${gst ? " or GST" : ""}.`}
        confirm="Void"
        destructive
        onConfirm={() => run(() => voidDocumentFn({ data: { business, id: doc.id } }), "Voided")}
      />
      <ConfirmDialog
        open={confirm === "delete"}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={`Delete this ${label.one.toLowerCase()}?`}
        description="It is removed for good. The audit log keeps a note that it existed."
        confirm="Delete"
        destructive
        onConfirm={async () => {
          const ok = await run(
            () => deleteDocumentFn({ data: { business, id: doc.id } }),
            "Deleted"
          )
          if (ok !== undefined) void navigate({ from: "/b/$business", to: KIND_PATHS[doc.kind] })
        }}
      />
      <ConfirmDialog
        open={confirm === "decline"}
        onOpenChange={(o) => !o && setConfirm(null)}
        title="Mark this quote declined?"
        description="You can still mark it accepted later."
        confirm="Mark declined"
        onConfirm={() =>
          run(
            () => setQuoteStatusFn({ data: { business, id: doc.id, status: "declined" } }),
            "Marked declined"
          )
        }
      />
      <ConfirmDialog
        open={confirm === "unshare"}
        onOpenChange={(o) => !o && setConfirm(null)}
        title="Turn off the public link?"
        description="The link stops working at once. Sharing again makes a new one."
        confirm="Turn off"
        onConfirm={() =>
          run(() => unshareDocumentFn({ data: { business, id: doc.id } }), "Link turned off")
        }
      />
    </Page>
  )
}

/** The document's project: shown, and changeable at any status (it is never printed). */
function ProjectCard({ doc, projects }: { doc: DocumentDetail; projects: Array<ProjectOption> }) {
  const business = useBusiness()
  const canAssign = useCan("projects.write")
  const { run, busy } = useAction()
  const current = doc.project?.id ?? ""
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>Project</CardTitle>
        <CardDescription>For your books only; not printed.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-2 text-sm">
        {canAssign && projects.length > 0 ? (
          <ProjectSelect
            projects={projects}
            value={current}
            label={`Project of ${doc.number ?? "this draft"}`}
            onChange={(projectId) => {
              if (busy || projectId === current) return
              const name = projects.find((p) => p.id === projectId)?.name
              void run(
                () =>
                  assignProjectFn({
                    data: {
                      business,
                      target: "document",
                      ids: [doc.id],
                      projectId: projectId || null,
                    },
                  }),
                name ? `Put in ${name}` : "Taken out of the project"
              )
            }}
          />
        ) : (
          <p>{doc.project?.name ?? "None"}</p>
        )}
        {doc.project && (
          <Link
            from="/b/$business"
            to="/b/$business/projects/$id"
            params={{ id: doc.project.id }}
            className="underline underline-offset-4"
          >
            Open {doc.project.name}
          </Link>
        )}
      </CardContent>
    </Card>
  )
}

function Row({ label, value }: { label: React.ReactNode; value: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-right">{value}</span>
    </div>
  )
}

/** The document as the customer will see it, in HTML: readable on a phone, unlike a PDF. */
export function DocumentPreview({ doc }: { doc: DocumentDetail }) {
  const business = useBusiness()
  const info = useAppInfo()
  const showsGst = documentShowsGst(useGst(), doc)
  const tin = printedTin(showsGst, info.business.tin)
  const paid = paidStamp(doc)
  const design = info.business.design
  const accent = hexToRgb(design.accent)
  const headerStyle = accent
    ? { backgroundColor: design.accent, color: inkOn(accent) === "white" ? "#fff" : "#171717" }
    : undefined
  return (
    <Card className="min-w-0">
      <CardContent className="@container flex flex-col gap-4 sm:gap-6 sm:p-2">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex min-w-0 items-start gap-3">
            {info.business.hasLogo && (
              <img
                src={`/b/${business}/_logo`}
                alt={design.showName ? "" : info.business.name}
                className="w-auto max-w-[45vw] object-contain sm:max-w-56"
                style={{ height: LOGO_PREVIEW_HEIGHT[design.logoSize] }}
              />
            )}
            <div className="min-w-0">
              {letterheadShowsName(design, info.business.hasLogo) && (
                <div className="text-base font-semibold">
                  {info.business.name || "Your business"}
                </div>
              )}
              <div className="text-xs text-muted-foreground">
                {tin ? `TIN ${tin}` : showsGst ? "Supplier" : null}
              </div>
            </div>
          </div>
          <div className="text-right">
            <div className="text-lg font-bold tracking-wide sm:text-xl">
              {documentTitle(doc.kind, showsGst)}
            </div>
            <div className="text-sm text-muted-foreground">{doc.number ?? "Draft"}</div>
          </div>
        </div>

        <div className="grid gap-4 text-sm sm:grid-cols-2">
          <div className="min-w-0">
            <div className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              {doc.kind === "quote" ? "Quotation for" : "Bill to"}
            </div>
            <div className="font-medium wrap-anywhere">{doc.customerName}</div>
            {partyLines(documentParty(doc)).map((line, i) => (
              <div key={i} className="wrap-anywhere text-muted-foreground">
                {line}
              </div>
            ))}
          </div>
          <dl className="grid grid-cols-[auto_1fr] content-start gap-x-4 gap-y-1 sm:justify-self-end">
            <dt className="text-muted-foreground">Date</dt>
            <dd className="text-right">{formatDay(doc.issueDate)}</dd>
            {doc.dueDate && (
              <>
                <dt className="text-muted-foreground">Due</dt>
                <dd className="text-right">{formatDay(doc.dueDate)}</dd>
              </>
            )}
            {doc.validUntil && (
              <>
                <dt className="text-muted-foreground">Valid until</dt>
                <dd className="text-right">{formatDay(doc.validUntil)}</dd>
              </>
            )}
            {doc.reference && (
              <>
                <dt className="text-muted-foreground">Reference</dt>
                <dd className="truncate text-right">{doc.reference}</dd>
              </>
            )}
            <dt className="text-muted-foreground">Currency</dt>
            <dd className="text-right">{doc.currency}</dd>
          </dl>
        </div>

        <div className="hidden overflow-hidden rounded-lg border @2xl:block">
          <table className="w-full table-fixed text-sm">
            <thead className="bg-muted/50 text-xs text-muted-foreground" style={headerStyle}>
              <tr>
                <th className="w-10 px-3 py-2 text-left font-medium">#</th>
                <th className="px-3 py-2 text-left font-medium">Description</th>
                <th className="w-24 px-3 py-2 text-right font-medium">Qty</th>
                <th className="w-32 px-3 py-2 text-right font-medium">Rate</th>
                {showsGst && <th className="w-20 px-3 py-2 text-right font-medium">GST</th>}
                <th className="w-36 px-3 py-2 text-right font-medium">Amount</th>
              </tr>
            </thead>
            <tbody>
              {doc.lines.map((l, i) => (
                <tr key={l.id} className="border-t align-top">
                  <td className="px-3 py-2 text-muted-foreground">{i + 1}</td>
                  <td className="px-3 py-2 break-words whitespace-pre-line">{l.description}</td>
                  <td className="figures px-3 py-2 text-right">
                    {formatQuantity(l.quantity)}{" "}
                    {l.unit && <span className="text-muted-foreground">{l.unit}</span>}
                  </td>
                  <td className="figures px-3 py-2 text-right">{formatAmount(l.rate)}</td>
                  {showsGst && (
                    <td className="px-3 py-2 text-right text-muted-foreground">
                      {l.taxCategory === "standard"
                        ? formatRate(l.taxRate)
                        : TAX_CATEGORY_LABELS[l.taxCategory]}
                    </td>
                  )}
                  <td className="figures px-3 py-2 text-right font-medium">
                    {formatAmount(l.amount)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <ul className="flex flex-col gap-2 @2xl:hidden">
          {doc.lines.map((l) => (
            <li key={l.id} className="rounded-lg border p-3 text-sm">
              <div className="font-medium break-words whitespace-pre-line">{l.description}</div>
              <div className="mt-1 flex justify-between gap-2 text-muted-foreground">
                <span className="figures">
                  {formatQuantity(l.quantity)} {l.unit} × {formatAmount(l.rate)}
                </span>
                <span className="figures font-medium text-foreground">
                  {formatAmount(l.amount)}
                </span>
              </div>
            </li>
          ))}
        </ul>

        <div className="flex flex-wrap items-center gap-4">
          {paid && (
            <div className="mx-auto px-2 py-3">
              <PaidStamp date={paid.date} />
            </div>
          )}
          <div className="flex w-full flex-col gap-1.5 text-sm sm:ml-auto sm:w-80">
            {/* Without GST the subtotal is the total: one row says it. */}
            {showsGst && (
              <>
                <Row
                  label="Subtotal (excl. GST)"
                  value={<Money value={doc.subtotal} currency={doc.currency} />}
                />
                {doc.buckets.map((b) => (
                  <Row
                    key={`${b.category}:${b.taxRate}`}
                    label={
                      b.category === "standard"
                        ? `GST ${formatRate(b.taxRate)} on ${formatAmount(b.taxable)}`
                        : `${TAX_CATEGORY_LABELS[b.category]} value`
                    }
                    value={
                      <Money
                        value={b.category === "standard" ? b.tax : b.taxable}
                        currency={doc.currency}
                      />
                    }
                  />
                ))}
                <Separator className="my-1" />
              </>
            )}
            <Row
              label={
                <span className="font-semibold text-foreground">
                  Total{showsGst && " (incl. GST)"}
                </span>
              }
              value={
                <Money
                  value={doc.total}
                  currency={doc.currency}
                  className="text-base font-semibold"
                />
              }
            />
            {doc.currency !== "MVR" && (
              <div className="mt-1 rounded-md bg-muted/60 p-2 text-xs text-muted-foreground">
                At {formatFx(doc.exchangeRate)} MVR per {doc.currency}:{" "}
                {showsGst &&
                  `value ${formatMoney(doc.subtotalMvr, "MVR")}, GST ${formatMoney(doc.taxTotalMvr, "MVR")}, total `}
                {formatMoney(doc.totalMvr, "MVR")}.
              </div>
            )}
          </div>
        </div>

        {(doc.notes || doc.terms) && (
          <div className="grid gap-4 text-sm sm:grid-cols-2">
            {doc.notes && (
              <div>
                <div className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                  Notes
                </div>
                <p className="whitespace-pre-line">{doc.notes}</p>
              </div>
            )}
            {doc.terms && (
              <div>
                <div className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                  Terms
                </div>
                <p className="whitespace-pre-line">{doc.terms}</p>
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  )
}
