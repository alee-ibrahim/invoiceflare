import { createFileRoute } from "@tanstack/react-router"
import { createColumnHelper, tableFeatures, useTable } from "@tanstack/react-table"
import { PencilIcon, Trash2Icon, UserPlusIcon, UsersIcon } from "lucide-react"
import * as React from "react"
import { DataTable } from "@/components/data-table"
import type { ColumnLayout } from "@/components/data-table"
import { DateCell } from "@/components/date-cell"
import { ConfirmDialog, useAction } from "@/components/dialogs"
import { Page, PageHeader } from "@/components/page-header"
import { ToneBadge } from "@/components/status-badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { listUsersFn, removeUserFn, saveUserFn } from "@/functions"
import { useAppInfo } from "@/hooks/use-app-info"
import type { Role } from "@/lib/roles"
import { ROLES, ROLE_DESCRIPTIONS, ROLE_LABELS } from "@/lib/roles"
import type { User } from "@/server/users"

export const Route = createFileRoute("/users")({
  loader: () => listUsersFn(),
  head: () => ({ meta: [{ title: "Users · invoiceflare" }] }),
  component: UsersPage,
})

interface Actions {
  edit: (u: User) => void
  remove: (u: User) => void
  me: string
}
const ActionsContext = React.createContext<Actions | null>(null)

function RowActions({ user }: { user: User }) {
  const a = React.useContext(ActionsContext)!
  return (
    <div className="flex justify-end gap-1">
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={`Edit ${user.email}`}
        onClick={() => a.edit(user)}
      >
        <PencilIcon />
      </Button>
      {user.email !== a.me && (
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={`Remove ${user.email}`}
          onClick={() => a.remove(user)}
        >
          <Trash2Icon />
        </Button>
      )}
    </div>
  )
}

const features = tableFeatures({})
const helper = createColumnHelper<typeof features, User>()
const columns = helper.columns([
  helper.accessor("email", {
    header: "Person",
    cell: (i) => (
      <span className="block min-w-0">
        <span className="block truncate font-medium">{i.row.original.name || i.getValue()}</span>
        {i.row.original.name && (
          <span className="block truncate text-xs text-muted-foreground">{i.getValue()}</span>
        )}
      </span>
    ),
  }),
  helper.accessor("role", {
    header: "Role",
    cell: (i) =>
      i.row.original.active ? (
        <ToneBadge
          tone={
            i.getValue() === "owner"
              ? "info"
              : i.getValue() === "accountant"
                ? "success"
                : "neutral"
          }
        >
          {ROLE_LABELS[i.getValue()]}
        </ToneBadge>
      ) : (
        <ToneBadge tone="muted">Turned off</ToneBadge>
      ),
  }),
  helper.accessor("lastSeenAt", {
    header: "Last seen",
    cell: (i) => <DateCell at={i.getValue()} withTime />,
  }),
  helper.display({
    id: "actions",
    header: () => <span className="sr-only">Actions</span>,
    cell: (i) => <RowActions user={i.row.original} />,
  }),
])
const LAYOUT: Partial<Record<string, ColumnLayout>> = {
  email: { card: "title" },
  role: { className: "w-36" },
  lastSeenAt: { className: "w-52" },
  actions: { className: "w-24", card: "actions" },
}

function UsersPage() {
  const users = Route.useLoaderData()
  const info = useAppInfo()
  const { run } = useAction()
  const [editing, setEditing] = React.useState<User | null | undefined>(undefined)
  const [removing, setRemoving] = React.useState<User | null>(null)
  const actions = React.useMemo(
    () => ({ edit: setEditing, remove: setRemoving, me: info.user }),
    [info.user]
  )
  const table = useTable({ features, columns, data: users, getRowId: (u) => u.email })
  return (
    <Page>
      <PageHeader
        title="Users"
        description="Cloudflare Access decides who can sign in; this list decides what each person may do."
        actions={
          <Button onClick={() => setEditing(null)}>
            <UserPlusIcon />
            Add person
          </Button>
        }
      />
      <ActionsContext.Provider value={actions}>
        <DataTable
          table={table}
          layout={LAYOUT}
          label="Users"
          wideAt="3xl"
          empty={
            <Empty className="border">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <UsersIcon />
                </EmptyMedia>
                <EmptyTitle>No users</EmptyTitle>
              </EmptyHeader>
            </Empty>
          }
        />
      </ActionsContext.Provider>
      <Card size="sm">
        <CardHeader>
          <CardTitle>Roles</CardTitle>
        </CardHeader>
        <CardContent>
          <dl className="grid gap-2 text-sm sm:grid-cols-3">
            {ROLES.map((r) => (
              <div key={r}>
                <dt className="font-medium">{ROLE_LABELS[r]}</dt>
                <dd className="text-muted-foreground">{ROLE_DESCRIPTIONS[r]}</dd>
              </div>
            ))}
          </dl>
        </CardContent>
      </Card>
      <UserDialog user={editing} onOpenChange={(o) => !o && setEditing(undefined)} />
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(o) => !o && setRemoving(null)}
        title={`Remove ${removing?.email}?`}
        description="They can no longer use invoiceflare, even if Access lets them through. Their history stays in the audit log."
        confirm="Remove"
        destructive
        onConfirm={() => run(() => removeUserFn({ data: { email: removing!.email } }), "Removed")}
      />
    </Page>
  )
}

function UserDialog({
  user,
  onOpenChange,
}: {
  user: User | null | undefined
  onOpenChange: (open: boolean) => void
}) {
  return user === undefined ? null : <UserDialogBody user={user} onOpenChange={onOpenChange} />
}

function UserDialogBody({
  user,
  onOpenChange,
}: {
  user: User | null
  onOpenChange: (open: boolean) => void
}) {
  const { run, busy } = useAction()
  const [email, setEmail] = React.useState(user?.email ?? "")
  const [name, setName] = React.useState(user?.name ?? "")
  const [role, setRole] = React.useState<Role>(user?.role ?? "staff")
  const [active, setActive] = React.useState(user?.active ?? true)
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{user ? "Edit person" : "Add a person"}</DialogTitle>
          <DialogDescription>
            Use the email they sign in to Cloudflare Access with.
          </DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="u-email">Email</FieldLabel>
            <Input
              id="u-email"
              type="email"
              value={email}
              disabled={Boolean(user)}
              onChange={(e) => setEmail(e.target.value)}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="u-name">Name</FieldLabel>
            <Input id="u-name" value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field>
            <FieldLabel htmlFor="u-role">Role</FieldLabel>
            <NativeSelect
              id="u-role"
              className="w-full"
              value={role}
              onChange={(e) => setRole(e.target.value as Role)}
            >
              {ROLES.map((r) => (
                <NativeSelectOption key={r} value={r}>
                  {ROLE_LABELS[r]}
                </NativeSelectOption>
              ))}
            </NativeSelect>
            <FieldDescription>{ROLE_DESCRIPTIONS[role]}</FieldDescription>
          </Field>
          <div className="flex min-h-11 items-center gap-2">
            <Checkbox
              id="u-active"
              checked={active}
              onCheckedChange={(c) => setActive(c === true)}
            />
            <Label htmlFor="u-active">Can sign in</Label>
          </div>
        </FieldGroup>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            disabled={busy}
            onClick={async () => {
              const ok = await run(
                () =>
                  saveUserFn({ data: { email: email.trim(), name: name.trim(), role, active } }),
                "Saved"
              )
              if (ok !== undefined) onOpenChange(false)
            }}
          >
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
