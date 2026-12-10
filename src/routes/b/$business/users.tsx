import { createFileRoute } from "@tanstack/react-router"
import { createColumnHelper, tableFeatures, useTable } from "@tanstack/react-table"
import {
  PencilIcon,
  RefreshCwIcon,
  ShieldAlertIcon,
  ShieldOffIcon,
  Trash2Icon,
  UserPlusIcon,
  UsersIcon,
} from "lucide-react"
import * as React from "react"
import { toast } from "sonner"
import { DataTable } from "@/components/data-table"
import type { ColumnLayout } from "@/components/data-table"
import { DateCell } from "@/components/date-cell"
import { ConfirmDialog, useAction } from "@/components/dialogs"
import { Page, PageHeader } from "@/components/page-header"
import { ToneBadge } from "@/components/status-badge"
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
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
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { listMembersFn, removeMemberFn, retryAccessSyncFn, saveMemberFn } from "@/functions"
import { useAppInfo, useBusiness } from "@/hooks/use-app-info"
import { warnIfAccessFailed } from "@/lib/access-toast"
import type { Role } from "@/lib/roles"
import {
  LEVEL_LABELS,
  QUOTES_ONLY_DESCRIPTION,
  ROLES,
  ROLE_DESCRIPTIONS,
  ROLE_LABELS,
  levelOf,
} from "@/lib/roles"
import type { MemberAccess } from "@/server/access-sync"
import type { Member } from "@/server/users"

type User = Member & { access: MemberAccess }

export const Route = createFileRoute("/b/$business/users")({
  loader: ({ params }) => listMembersFn({ data: { business: params.business } }),
  head: () => ({ meta: [{ title: "Users · invoiceflare" }] }),
  component: UsersPage,
})

interface Actions {
  edit: (u: User) => void
  remove: (u: User) => void
  retry: () => void
  busy: boolean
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

const ACCESS_BADGES: Record<
  MemberAccess,
  { tone: "success" | "danger" | "warning" | "muted"; label: string }
> = {
  synced: { tone: "success", label: "In Access" },
  failed: { tone: "danger", label: "Sync failed" },
  pending: { tone: "warning", label: "Not synced yet" },
  off: { tone: "muted", label: "Add manually" },
}

function AccessCell({ access }: { access: MemberAccess }) {
  const a = React.useContext(ActionsContext)!
  const badge = ACCESS_BADGES[access]
  return (
    <span className="flex items-center gap-1">
      <ToneBadge tone={badge.tone}>{badge.label}</ToneBadge>
      {(access === "failed" || access === "pending") && (
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Retry the Cloudflare Access sync"
          disabled={a.busy}
          onClick={a.retry}
        >
          <RefreshCwIcon />
        </Button>
      )}
    </span>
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
    cell: (i) => (
      <ToneBadge
        tone={
          i.getValue() === "owner" ? "info" : i.getValue() === "accountant" ? "success" : "neutral"
        }
      >
        {LEVEL_LABELS[levelOf(i.getValue(), i.row.original.quotesOnly)]}
      </ToneBadge>
    ),
  }),
  helper.accessor("access", {
    header: "Cloudflare Access",
    cell: (i) => <AccessCell access={i.getValue()} />,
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
  role: { card: "badge", className: "w-36" },
  access: { card: "badge", className: "w-48" },
  lastSeenAt: { card: "meta", cardLabel: "Last seen", className: "w-52" },
  actions: { className: "w-24", card: "actions" },
}

function UsersPage() {
  const business = useBusiness()
  const { members: users, access } = Route.useLoaderData()
  const info = useAppInfo()
  const { run, busy } = useAction()
  const [editing, setEditing] = React.useState<User | null | undefined>(undefined)
  const [removing, setRemoving] = React.useState<User | null>(null)
  const retry = React.useCallback(() => {
    void run(() => retryAccessSyncFn({ data: { business } })).then((result) => {
      if (result?.access.status === "ok") toast.success("Cloudflare Access is up to date")
      warnIfAccessFailed(result)
    })
  }, [run, business])
  const actions = React.useMemo(
    () => ({ edit: setEditing, remove: setRemoving, retry, busy, me: info.user }),
    [info.user, retry, busy]
  )
  const table = useTable({ features, columns, data: users, getRowId: (u) => u.email })
  return (
    <Page>
      <PageHeader
        title="Members"
        description="Who can use this business, and what each may do. Members are kept in Cloudflare Access, which decides who can sign in at all."
        actions={
          <Button onClick={() => setEditing(null)}>
            <UserPlusIcon />
            Add person
          </Button>
        }
      />
      {!access.enabled && (
        <Alert>
          <ShieldOffIcon />
          <AlertTitle>Access not synced</AlertTitle>
          <AlertDescription>
            Add the email in Cloudflare Access manually: this install has no Access API token
            (CF_ACCESS_API_TOKEN and CF_ACCOUNT_ID).
          </AlertDescription>
        </Alert>
      )}
      {access.enabled && access.lastError && (
        <Alert variant="destructive">
          <ShieldAlertIcon />
          <AlertTitle>Cloudflare Access is out of date</AlertTitle>
          <AlertDescription>
            The last sync failed: {access.lastError}. Members' changes are saved; Access may still
            let in someone removed, or keep out someone added. The daily run retries too.
          </AlertDescription>
          <AlertAction>
            <Button size="sm" variant="outline" disabled={busy} onClick={retry}>
              <RefreshCwIcon />
              Retry
            </Button>
          </AlertAction>
        </Alert>
      )}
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
          <dl className="grid gap-2 text-sm sm:grid-cols-2 xl:grid-cols-4">
            {ROLES.map((r) => (
              <div key={r}>
                <dt className="font-medium">{ROLE_LABELS[r]}</dt>
                <dd className="text-muted-foreground">{ROLE_DESCRIPTIONS[r]}</dd>
              </div>
            ))}
            <div>
              <dt className="font-medium">{LEVEL_LABELS.quotes}</dt>
              <dd className="text-muted-foreground">{QUOTES_ONLY_DESCRIPTION}</dd>
            </div>
          </dl>
        </CardContent>
      </Card>
      <UserDialog user={editing} onOpenChange={(o) => !o && setEditing(undefined)} />
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(o) => !o && setRemoving(null)}
        title={`Remove ${removing?.email}?`}
        description="They can no longer use this business. Unless they belong to another business or are an admin, they are taken out of Cloudflare Access too. Their history stays in the audit log."
        confirm="Remove"
        destructive
        onConfirm={() =>
          run(() => removeMemberFn({ data: { business, email: removing!.email } }), "Removed").then(
            warnIfAccessFailed
          )
        }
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
  const business = useBusiness()
  const { run, busy } = useAction()
  const [email, setEmail] = React.useState(user?.email ?? "")
  const [name, setName] = React.useState(user?.name ?? "")
  const [role, setRole] = React.useState<Role>(user?.role ?? "staff")
  const [quotesOnly, setQuotesOnly] = React.useState(user?.quotesOnly ?? false)
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{user ? "Edit person" : "Add a person"}</DialogTitle>
          <DialogDescription>
            Use the email they sign in with. It is added to Cloudflare Access for them.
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
            <FieldDescription>
              {role === "staff" && quotesOnly ? QUOTES_ONLY_DESCRIPTION : ROLE_DESCRIPTIONS[role]}
            </FieldDescription>
          </Field>
          {role === "staff" && (
            <div className="flex min-h-11 items-center gap-2">
              <Checkbox
                id="u-quotes-only"
                checked={quotesOnly}
                onCheckedChange={(c) => setQuotesOnly(c === true)}
              />
              <Label htmlFor="u-quotes-only">Quotes only</Label>
            </div>
          )}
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
                  saveMemberFn({
                    data: {
                      business,
                      member: {
                        email: email.trim(),
                        name: name.trim(),
                        role,
                        quotesOnly: role === "staff" && quotesOnly,
                      },
                    },
                  }),
                "Saved"
              )
              warnIfAccessFailed(ok)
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
