import { useNavigate, useRouter } from "@tanstack/react-router"
import { PlusIcon, Trash2Icon } from "lucide-react"
import * as React from "react"
import { toast } from "sonner"
import { Page, PageHeader } from "@/components/page-header"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { Textarea } from "@/components/ui/textarea"
import { createCustomerFn, updateCustomerFn } from "@/functions"
import type { ContactInput } from "@/lib/schemas"
import { customerSchema } from "@/lib/schemas"
import type { CustomerDetail } from "@/server/customers"
import { useBusiness, useGst } from "@/hooks/use-app-info"

type ContactState = ContactInput & { key: string }

let counter = 0
const key = () => `c-${++counter}`

const FLAGS = [
  ["getsInvoices", "Invoices"],
  ["getsQuotes", "Quotes"],
  ["getsStatements", "Statements"],
  ["getsReminders", "Reminders"],
] as const

export function CustomerForm({ existing, back }: { existing?: CustomerDetail; back?: string }) {
  const business = useBusiness()
  const gst = useGst()
  const navigate = useNavigate()
  const router = useRouter()
  const [name, setName] = React.useState(existing?.name ?? "")
  const [tin, setTin] = React.useState(existing?.tin ?? "")
  const [address, setAddress] = React.useState(existing?.address ?? "")
  const [phone, setPhone] = React.useState(existing?.phone ?? "")
  const [email, setEmail] = React.useState(existing?.email ?? "")
  const [currency, setCurrency] = React.useState<"MVR" | "USD">(existing?.currency ?? "MVR")
  const [terms, setTerms] = React.useState(existing?.paymentTermsDays?.toString() ?? "")
  const [notes, setNotes] = React.useState(existing?.notes ?? "")
  const [contacts, setContacts] = React.useState<Array<ContactState>>(
    existing?.contacts.map((c) => ({ ...c, key: key() })) ?? []
  )
  const [errors, setErrors] = React.useState<Record<string, string>>({})
  const [saving, setSaving] = React.useState(false)

  const setContact = (k: string, patch: Partial<ContactState>) =>
    setContacts((cs) => cs.map((c) => (c.key === k ? { ...c, ...patch } : c)))

  async function save() {
    const parsed = customerSchema.safeParse({
      name,
      tin,
      address,
      phone,
      email: email.trim().toLowerCase(),
      notes,
      currency,
      paymentTermsDays: terms.trim() ? Number(terms) : null,
      contacts: contacts.map(({ key: _k, ...c }) => c),
    })
    if (!parsed.success) {
      const e: Record<string, string> = {}
      for (const issue of parsed.error.issues) e[issue.path.join(".")] ??= issue.message
      setErrors(e)
      toast.error("Check the highlighted fields.")
      return
    }
    setErrors({})
    setSaving(true)
    try {
      let id = existing?.id
      if (id) await updateCustomerFn({ data: { business, id, customer: parsed.data } })
      else id = await createCustomerFn({ data: { business, customer: parsed.data } })
      toast.success(existing ? "Customer saved" : "Customer added")
      await router.invalidate()
      if (back === "invoice")
        void navigate({
          from: "/b/$business",
          to: "/b/$business/invoices/new",
          search: { customer: id },
        })
      else if (back === "quote")
        void navigate({
          from: "/b/$business",
          to: "/b/$business/quotes/new",
          search: { customer: id },
        })
      else void navigate({ from: "/b/$business", to: "/b/$business/customers/$id", params: { id } })
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save.")
    } finally {
      setSaving(false)
    }
  }

  return (
    <Page width="narrow">
      <PageHeader
        title={existing ? `Edit ${existing.name}` : "New customer"}
        description={
          gst
            ? "Their TIN and address are printed on tax invoices."
            : "Their name and address are printed on invoices and quotes."
        }
        actions={
          <Button disabled={saving} onClick={() => void save()}>
            Save customer
          </Button>
        }
      />
      <Card>
        <CardHeader>
          <CardTitle>Details</CardTitle>
        </CardHeader>
        <CardContent>
          <FieldGroup className="grid gap-4 sm:grid-cols-2">
            <Field className="sm:col-span-2" data-invalid={Boolean(errors.name) || undefined}>
              <FieldLabel htmlFor="name">Name</FieldLabel>
              <Input
                id="name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Company or person"
              />
              {errors.name && (
                <FieldDescription className="text-destructive">{errors.name}</FieldDescription>
              )}
            </Field>
            {gst && (
              <Field>
                <FieldLabel htmlFor="tin">TIN</FieldLabel>
                <Input
                  id="tin"
                  value={tin}
                  onChange={(e) => setTin(e.target.value)}
                  placeholder="1000000GST501"
                />
                <FieldDescription>
                  Needed on a tax invoice to a GST-registered buyer.
                </FieldDescription>
              </Field>
            )}
            <Field className={gst ? undefined : "sm:col-span-2"}>
              <FieldLabel htmlFor="currency">Default currency</FieldLabel>
              <NativeSelect
                id="currency"
                className="w-full"
                value={currency}
                onChange={(e) => setCurrency(e.target.value as "MVR" | "USD")}
              >
                <NativeSelectOption value="MVR">MVR</NativeSelectOption>
                <NativeSelectOption value="USD">USD</NativeSelectOption>
              </NativeSelect>
            </Field>
            <Field className="sm:col-span-2">
              <FieldLabel htmlFor="address">Address</FieldLabel>
              <Textarea
                id="address"
                rows={3}
                value={address}
                onChange={(e) => setAddress(e.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="phone">Phone</FieldLabel>
              <Input
                id="phone"
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
              />
            </Field>
            <Field data-invalid={Boolean(errors.email) || undefined}>
              <FieldLabel htmlFor="email">Email</FieldLabel>
              <Input
                id="email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
              <FieldDescription>
                {errors.email ?? "Used when no contact is marked for a document."}
              </FieldDescription>
            </Field>
            <Field>
              <FieldLabel htmlFor="terms">Payment terms (days)</FieldLabel>
              <Input
                id="terms"
                inputMode="numeric"
                value={terms}
                onChange={(e) => setTerms(e.target.value)}
                placeholder="Business default"
              />
            </Field>
            <Field className="sm:col-span-2">
              <FieldLabel htmlFor="notes">Notes</FieldLabel>
              <Textarea
                id="notes"
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </Field>
          </FieldGroup>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Contacts</CardTitle>
          <CardDescription>
            Who gets what. Sending a document starts with everyone ticked for it.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {contacts.length === 0 && (
            <p className="text-sm text-muted-foreground">No contacts yet.</p>
          )}
          {contacts.map((c, i) => (
            <div key={c.key} className="flex flex-col gap-3 rounded-lg border p-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <Field data-invalid={Boolean(errors[`contacts.${i}.name`]) || undefined}>
                  <FieldLabel htmlFor={`${c.key}-name`}>Name</FieldLabel>
                  <Input
                    id={`${c.key}-name`}
                    value={c.name}
                    onChange={(e) => setContact(c.key, { name: e.target.value })}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor={`${c.key}-role`}>Role</FieldLabel>
                  <Input
                    id={`${c.key}-role`}
                    value={c.role}
                    placeholder="Purchasing, accounts…"
                    onChange={(e) => setContact(c.key, { role: e.target.value })}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor={`${c.key}-emails`}>Emails</FieldLabel>
                  <Input
                    id={`${c.key}-emails`}
                    value={c.emails}
                    placeholder="One or more, comma separated"
                    onChange={(e) => setContact(c.key, { emails: e.target.value })}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor={`${c.key}-phone`}>Phone</FieldLabel>
                  <Input
                    id={`${c.key}-phone`}
                    type="tel"
                    value={c.phone}
                    onChange={(e) => setContact(c.key, { phone: e.target.value })}
                  />
                </Field>
              </div>
              <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
                {FLAGS.map(([flag, label]) => (
                  <div key={flag} className="flex min-h-11 items-center gap-2">
                    <Checkbox
                      id={`${c.key}-${flag}`}
                      checked={c[flag]}
                      onCheckedChange={(checked) => setContact(c.key, { [flag]: checked === true })}
                    />
                    <Label htmlFor={`${c.key}-${flag}`}>{label}</Label>
                  </div>
                ))}
                <Button
                  variant="ghost"
                  size="sm"
                  className="ml-auto"
                  onClick={() => setContacts((cs) => cs.filter((x) => x.key !== c.key))}
                >
                  <Trash2Icon />
                  Remove
                </Button>
              </div>
            </div>
          ))}
          <div>
            <Button
              variant="outline"
              onClick={() =>
                setContacts((cs) => [
                  ...cs,
                  {
                    key: key(),
                    name: "",
                    role: "",
                    emails: "",
                    phone: "",
                    getsInvoices: true,
                    getsQuotes: true,
                    getsStatements: true,
                    getsReminders: true,
                  },
                ])
              }
            >
              <PlusIcon />
              Add contact
            </Button>
          </div>
        </CardContent>
      </Card>
    </Page>
  )
}
