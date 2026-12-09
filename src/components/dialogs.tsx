/** Dialogs shared by several pages: confirm, send by email, record a payment. */
import { useRouter } from "@tanstack/react-router"
import * as React from "react"
import { toast } from "sonner"
import { AttachButtons, PendingFiles, uploadAttachment } from "@/components/attachments"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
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
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { Textarea } from "@/components/ui/textarea"
import { recordPaymentFn, sendDocumentFn } from "@/functions"
import { useAppInfo, useBusiness } from "@/hooks/use-app-info"
import { formatAmount, minorToDecimal, parseMoney } from "@/lib/money"
import { PAYMENT_METHODS, PAYMENT_METHOD_LABELS } from "@/lib/schemas"

/** Runs `action` and refreshes the page's data, with a toast either way. */
export function useAction() {
  const router = useRouter()
  const [busy, setBusy] = React.useState(false)
  const run = React.useCallback(
    async <T,>(action: () => Promise<T>, success?: string): Promise<T | undefined> => {
      setBusy(true)
      try {
        const result = await action()
        if (success) toast.success(success)
        await router.invalidate()
        return result
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Something went wrong.")
        return undefined
      } finally {
        setBusy(false)
      }
    },
    [router]
  )
  return { run, busy }
}

export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirm,
  destructive = false,
  onConfirm,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description: React.ReactNode
  confirm: string
  destructive?: boolean
  onConfirm: () => Promise<unknown> | void
}) {
  const [busy, setBusy] = React.useState(false)
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant={destructive ? "destructive" : "default"}
            disabled={busy}
            onClick={async () => {
              setBusy(true)
              try {
                await onConfirm()
                onOpenChange(false)
              } finally {
                setBusy(false)
              }
            }}
          >
            {confirm}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

/** Mounted only while open, so every opening starts from the defaults. */
export function SendDialog(props: React.ComponentProps<typeof SendDialogBody>) {
  return props.open ? <SendDialogBody {...props} /> : null
}

function SendDialogBody({
  open,
  onOpenChange,
  documentId,
  defaults,
  issuesDraft,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  documentId: string
  defaults: { to: Array<string>; subject: string; message: string }
  issuesDraft: boolean
}) {
  const info = useAppInfo()
  const business = useBusiness()
  const { run, busy } = useAction()
  const [to, setTo] = React.useState(defaults.to.join(", "))
  const [cc, setCc] = React.useState("")
  const [subject, setSubject] = React.useState(defaults.subject)
  const [message, setMessage] = React.useState(defaults.message)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Send by email</DialogTitle>
          <DialogDescription>
            The PDF is attached and the message ends with the document's public link.
            {issuesDraft && " Sending a draft issues it first, so it gets its number."}
          </DialogDescription>
        </DialogHeader>
        {info.emailProblem && (
          <Alert variant="destructive">
            <AlertDescription>{info.emailProblem}</AlertDescription>
          </Alert>
        )}
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="send-to">To</FieldLabel>
            <Input
              id="send-to"
              value={to}
              onChange={(e) => setTo(e.target.value)}
              placeholder="name@example.com"
            />
            <FieldDescription>
              From the customer's contacts marked for this kind of document. Separate with commas.
            </FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="send-cc">Cc</FieldLabel>
            <Input
              id="send-cc"
              value={cc}
              onChange={(e) => setCc(e.target.value)}
              placeholder="Optional"
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="send-subject">Subject</FieldLabel>
            <Input id="send-subject" value={subject} onChange={(e) => setSubject(e.target.value)} />
          </Field>
          <Field>
            <FieldLabel htmlFor="send-message">Message</FieldLabel>
            <Textarea
              id="send-message"
              rows={8}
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
                  sendDocumentFn({
                    data: { business, id: documentId, to, cc, subject, message },
                  }),
                "Sent"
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

export function PaymentDialog(props: React.ComponentProps<typeof PaymentDialogBody>) {
  return props.open ? <PaymentDialogBody {...props} /> : null
}

function PaymentDialogBody({
  open,
  onOpenChange,
  invoice,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  invoice: { id: string; number: string | null; currency: string; balance: number }
}) {
  const info = useAppInfo()
  const business = useBusiness()
  const { run, busy } = useAction()
  const [date, setDate] = React.useState(info.today)
  const [amount, setAmount] = React.useState(minorToDecimal(invoice.balance))
  const [method, setMethod] = React.useState<(typeof PAYMENT_METHODS)[number]>("bank_transfer")
  const [bank, setBank] = React.useState("BML")
  const [reference, setReference] = React.useState("")
  const [notes, setNotes] = React.useState("")
  const [files, setFiles] = React.useState<Array<File>>([])
  const [error, setError] = React.useState<string | null>(null)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92svh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Record a payment</DialogTitle>
          <DialogDescription>
            Against {invoice.number}. Still owed: {invoice.currency} {formatAmount(invoice.balance)}
            .
          </DialogDescription>
        </DialogHeader>
        <FieldGroup className="grid gap-4 sm:grid-cols-2">
          <Field>
            <FieldLabel htmlFor="pay-date">Date received</FieldLabel>
            <Input
              id="pay-date"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </Field>
          <Field data-invalid={Boolean(error) || undefined}>
            <FieldLabel htmlFor="pay-amount">Amount ({invoice.currency})</FieldLabel>
            <Input
              id="pay-amount"
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
            {error && <FieldDescription className="text-destructive">{error}</FieldDescription>}
          </Field>
          <Field>
            <FieldLabel htmlFor="pay-method">Method</FieldLabel>
            <NativeSelect
              id="pay-method"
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
            <FieldLabel htmlFor="pay-bank">Bank</FieldLabel>
            <NativeSelect
              id="pay-bank"
              className="w-full"
              value={bank}
              onChange={(e) => setBank(e.target.value)}
            >
              <NativeSelectOption value="BML">BML</NativeSelectOption>
              <NativeSelectOption value="MIB">MIB</NativeSelectOption>
              <NativeSelectOption value="SBI">SBI</NativeSelectOption>
              <NativeSelectOption value="CBM">Commercial Bank</NativeSelectOption>
              <NativeSelectOption value="">Other / none</NativeSelectOption>
            </NativeSelect>
          </Field>
          <Field className="sm:col-span-2">
            <FieldLabel htmlFor="pay-ref">Bank reference</FieldLabel>
            <Input
              id="pay-ref"
              value={reference}
              onChange={(e) => setReference(e.target.value)}
              placeholder="Transfer reference"
            />
          </Field>
          <Field className="sm:col-span-2">
            <FieldLabel htmlFor="pay-notes">Notes</FieldLabel>
            <Input id="pay-notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
          </Field>
          <Field className="min-w-0 sm:col-span-2">
            <FieldLabel>Cheque or slip</FieldLabel>
            <AttachButtons
              id="pay-files"
              cameraLabel="Attach cheque/slip"
              fileLabel="Choose file"
              onFiles={(picked) => setFiles((f) => [...f, ...picked])}
            />
            <PendingFiles
              files={files}
              onRemove={(i) => setFiles((f) => f.filter((_, j) => j !== i))}
            />
            <FieldDescription>
              A photo of the cheque or the transfer slip, or a PDF. Up to 20 MB each.
            </FieldDescription>
          </Field>
        </FieldGroup>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            disabled={busy}
            onClick={async () => {
              const minor = parseMoney(amount)
              if (minor === null || minor <= 0) return setError("Enter an amount above zero.")
              if (minor > invoice.balance) return setError("More than is owed.")
              const ok = await run(async () => {
                const id = await recordPaymentFn({
                  data: {
                    business,
                    invoiceId: invoice.id,
                    date,
                    amount: minor,
                    method,
                    bank,
                    reference,
                    notes,
                  },
                })
                // The payment stands even if a file fails; say which, and it can be added later.
                for (const file of files) {
                  try {
                    await uploadAttachment(business, "payment", id, file)
                  } catch (failure) {
                    toast.error(
                      failure instanceof Error ? failure.message : `${file.name} was not attached.`
                    )
                  }
                }
                return id
              }, "Payment recorded")
              if (ok !== undefined) onOpenChange(false)
            }}
          >
            Record payment
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
