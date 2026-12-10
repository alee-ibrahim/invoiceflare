/** Add or edit a project: name, client, status, budget and notes. */
import { useNavigate } from "@tanstack/react-router"
import * as React from "react"
import { useAction } from "@/components/dialogs"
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
import { createProjectFn, updateProjectFn } from "@/functions"
import { useBusiness } from "@/hooks/use-app-info"
import { minorToDecimal, parseMoney } from "@/lib/money"
import type { ProjectInput } from "@/lib/schemas"
import type { ProjectSummary } from "@/server/projects"

/** Mounted only while open, so every opening starts from the project (or blank). */
export function ProjectDialog(props: React.ComponentProps<typeof ProjectDialogBody>) {
  return props.open ? <ProjectDialogBody {...props} /> : null
}

function ProjectDialogBody({
  open,
  onOpenChange,
  existing,
  customers,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  existing: ProjectSummary | null
  customers: ReadonlyArray<{ id: string; name: string }>
}) {
  const business = useBusiness()
  const navigate = useNavigate()
  const { run, busy } = useAction()
  const [name, setName] = React.useState(existing?.name ?? "")
  const [customerId, setCustomerId] = React.useState(existing?.customerId ?? "")
  const [status, setStatus] = React.useState<"active" | "closed">(existing?.status ?? "active")
  const [budget, setBudget] = React.useState(
    existing?.budget != null ? minorToDecimal(existing.budget) : ""
  )
  const [notes, setNotes] = React.useState(existing?.notes ?? "")
  const [errors, setErrors] = React.useState<Record<string, string>>({})

  async function save() {
    const e: Record<string, string> = {}
    const budgetMinor = budget.trim() ? parseMoney(budget) : null
    if (!name.trim()) e.name = "Name the project."
    if (budget.trim() && (budgetMinor === null || budgetMinor < 0))
      e.budget = "An amount, or leave it empty."
    setErrors(e)
    if (Object.keys(e).length) return
    const project: ProjectInput = {
      name: name.trim(),
      customerId: customerId || null,
      status,
      budget: budgetMinor,
      notes: notes.trim(),
    }
    const id = await run(
      async () => {
        if (existing) {
          await updateProjectFn({ data: { business, id: existing.id, project } })
          return existing.id
        }
        return createProjectFn({ data: { business, project } })
      },
      existing ? "Project saved" : "Project created"
    )
    if (!id) return
    onOpenChange(false)
    if (!existing)
      void navigate({ from: "/b/$business", to: "/b/$business/projects/$id", params: { id } })
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{existing ? "Edit project" : "New project"}</DialogTitle>
          <DialogDescription>
            Put invoices, quotes and expenses in it to see what it earns and spends.
          </DialogDescription>
        </DialogHeader>
        <FieldGroup className="grid gap-4 sm:grid-cols-2">
          <Field className="sm:col-span-2" data-invalid={Boolean(errors.name) || undefined}>
            <FieldLabel htmlFor="pj-name">Name</FieldLabel>
            <Input
              id="pj-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Resort roofing, Blaze Desktop…"
            />
            {errors.name && (
              <FieldDescription className="text-destructive">{errors.name}</FieldDescription>
            )}
          </Field>
          <Field className="sm:col-span-2">
            <FieldLabel htmlFor="pj-customer">Client (optional)</FieldLabel>
            <NativeSelect
              id="pj-customer"
              className="w-full"
              value={customerId}
              onChange={(e) => setCustomerId(e.target.value)}
            >
              <NativeSelectOption value="">No client</NativeSelectOption>
              {customers.map((c) => (
                <NativeSelectOption key={c.id} value={c.id}>
                  {c.name}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
          <Field>
            <FieldLabel htmlFor="pj-status">Status</FieldLabel>
            <NativeSelect
              id="pj-status"
              className="w-full"
              value={status}
              onChange={(e) => setStatus(e.target.value as "active" | "closed")}
            >
              <NativeSelectOption value="active">Active</NativeSelectOption>
              <NativeSelectOption value="closed">Closed</NativeSelectOption>
            </NativeSelect>
          </Field>
          <Field data-invalid={Boolean(errors.budget) || undefined}>
            <FieldLabel htmlFor="pj-budget">Budget, MVR (optional)</FieldLabel>
            <Input
              id="pj-budget"
              inputMode="decimal"
              value={budget}
              onChange={(e) => setBudget(e.target.value)}
              placeholder="0.00"
            />
            {errors.budget && (
              <FieldDescription className="text-destructive">{errors.budget}</FieldDescription>
            )}
          </Field>
          <Field className="sm:col-span-2">
            <FieldLabel htmlFor="pj-notes">Notes</FieldLabel>
            <Textarea
              id="pj-notes"
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </Field>
        </FieldGroup>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button disabled={busy} onClick={() => void save()}>
            {existing ? "Save" : "Create project"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
