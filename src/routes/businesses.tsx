import { Link, createFileRoute, useRouter } from "@tanstack/react-router"
import {
  ArchiveIcon,
  ArrowLeftIcon,
  Building2Icon,
  GlobeIcon,
  PlusIcon,
  ShieldIcon,
  Trash2Icon,
} from "lucide-react"
import * as React from "react"
import { toast } from "sonner"
import { Page, PageHeader } from "@/components/page-header"
import { ToneBadge } from "@/components/status-badge"
import { ThemeToggle } from "@/components/theme-toggle"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  archiveBusinessFn,
  createBusinessFn,
  listBusinessesFn,
  listDomainsFn,
  removeDomainFn,
  saveDomainFn,
  setAdminFn,
} from "@/functions"
import { useMe } from "@/hooks/use-app-info"
import { warnIfAccessFailed } from "@/lib/access-toast"
import type { BusinessSummary } from "@/server/business"

/** Install admins: every business, their owners and hostnames, and the admins. */
export const Route = createFileRoute("/businesses")({
  loader: () => listBusinessesFn(),
  head: () => ({ meta: [{ title: "Businesses · invoiceflare" }] }),
  component: BusinessesPage,
})

async function act<T>(router: ReturnType<typeof useRouter>, work: () => Promise<T>, done: string) {
  try {
    const result = await work()
    toast.success(done)
    warnIfAccessFailed(result)
    await router.invalidate()
    return result
  } catch (error) {
    toast.error(error instanceof Error ? error.message : "Something went wrong.")
    return undefined
  }
}

const slugify = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)

function BusinessesPage() {
  const data = Route.useLoaderData()
  const me = useMe()
  const router = useRouter()
  const [creating, setCreating] = React.useState(false)
  const [domainsFor, setDomainsFor] = React.useState<BusinessSummary | null>(null)
  const [adminEmail, setAdminEmail] = React.useState("")

  return (
    <div className="min-h-svh">
      <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b bg-background/95 px-3 backdrop-blur sm:px-4">
        {me.businesses[0] && (
          <Button
            variant="ghost"
            size="sm"
            nativeButton={false}
            render={<Link to="/b/$business" params={{ business: me.businesses[0].slug }} />}
          >
            <ArrowLeftIcon />
            Back to the app
          </Button>
        )}
        <span className="text-sm font-medium">invoiceflare admin</span>
        <div className="ml-auto flex items-center gap-2">
          <span className="hidden text-sm text-muted-foreground lg:inline">{me.user}</span>
          <ThemeToggle />
        </div>
      </header>
      <main className="px-3 py-4 sm:px-6 sm:py-6 lg:px-8">
        <Page>
          <PageHeader
            title="Businesses"
            description="Every business on this install. Each has its own members, data, numbering and hostnames."
            actions={
              <Button onClick={() => setCreating(true)}>
                <PlusIcon />
                New business
              </Button>
            }
          />
          {data.businesses.length === 0 ? (
            <Empty className="border">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <Building2Icon />
                </EmptyMedia>
                <EmptyTitle>No businesses yet</EmptyTitle>
                <EmptyDescription>Create the first one; you can be its owner.</EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
              {data.businesses.map((b) => (
                <Card key={b.id} size="sm" className={b.archived ? "opacity-60" : undefined}>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <Building2Icon className="size-4 text-muted-foreground" />
                      <span className="truncate">{b.name}</span>
                      {b.archived && <ToneBadge tone="muted">Archived</ToneBadge>}
                    </CardTitle>
                    <CardDescription>
                      /b/{b.slug}
                      {b.tin ? ` · TIN ${b.tin}` : ""}
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="flex flex-col gap-3 text-sm">
                    <div className="text-muted-foreground">
                      {b.members} member{b.members === 1 ? "" : "s"} · owner
                      {b.owners.length === 1 ? "" : "s"}: {b.owners.join(", ") || "none"}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {me.businesses.some((m) => m.id === b.id) && !b.archived && (
                        <Button
                          size="sm"
                          variant="outline"
                          nativeButton={false}
                          render={<Link to="/b/$business" params={{ business: b.slug }} />}
                        >
                          Open
                        </Button>
                      )}
                      <Button size="sm" variant="outline" onClick={() => setDomainsFor(b)}>
                        <GlobeIcon />
                        Domains
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          void act(
                            router,
                            () => archiveBusinessFn({ data: { id: b.id, archived: !b.archived } }),
                            b.archived ? "Restored" : "Archived"
                          )
                        }
                      >
                        <ArchiveIcon />
                        {b.archived ? "Restore" : "Archive"}
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}

          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <ShieldIcon className="size-4 text-muted-foreground" />
                  Admins
                </CardTitle>
                <CardDescription>
                  Admins create businesses and add their owners. They see a business's data only as
                  a member of it.
                </CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-3 text-sm">
                {data.admins.map((a) => (
                  <div key={a.email} className="flex min-h-11 items-center gap-2">
                    <span className="min-w-0 flex-1 truncate">{a.email}</span>
                    {a.email !== me.user && (
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`Remove ${a.email} as admin`}
                        onClick={() =>
                          void act(
                            router,
                            () => setAdminFn({ data: { email: a.email, admin: false } }),
                            "Removed"
                          )
                        }
                      >
                        <Trash2Icon />
                      </Button>
                    )}
                  </div>
                ))}
                <form
                  className="flex gap-2"
                  onSubmit={(e) => {
                    e.preventDefault()
                    void act(
                      router,
                      () => setAdminFn({ data: { email: adminEmail.trim(), admin: true } }),
                      "Admin added"
                    ).then(() => setAdminEmail(""))
                  }}
                >
                  <Input
                    type="email"
                    placeholder="someone@example.com"
                    value={adminEmail}
                    onChange={(e) => setAdminEmail(e.target.value)}
                    aria-label="New admin's email"
                  />
                  <Button type="submit" variant="outline">
                    Add
                  </Button>
                </form>
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Install log</CardTitle>
                <CardDescription>Businesses and admins, newest first.</CardDescription>
              </CardHeader>
              <CardContent>
                <ol className="flex flex-col gap-2 text-sm">
                  {data.audit.rows.map((e) => (
                    <li key={e.id} className="flex flex-col">
                      <span className="break-words">{e.summary}</span>
                      <span className="text-xs text-muted-foreground">
                        {new Date(e.at).toISOString().slice(0, 16).replace("T", " ")} UTC ·{" "}
                        {e.actor}
                      </span>
                    </li>
                  ))}
                  {data.audit.rows.length === 0 && (
                    <li className="text-muted-foreground">Nothing yet.</li>
                  )}
                </ol>
              </CardContent>
            </Card>
          </div>
        </Page>
      </main>
      {creating && <CreateBusinessDialog onClose={() => setCreating(false)} />}
      {domainsFor && <DomainsDialog business={domainsFor} onClose={() => setDomainsFor(null)} />}
    </div>
  )
}

function CreateBusinessDialog({ onClose }: { onClose: () => void }) {
  const me = useMe()
  const router = useRouter()
  const [name, setName] = React.useState("")
  const [slug, setSlug] = React.useState("")
  const [slugTouched, setSlugTouched] = React.useState(false)
  const [owner, setOwner] = React.useState(me.user)
  const [busy, setBusy] = React.useState(false)
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New business</DialogTitle>
          <DialogDescription>
            Its owner then adds the details, TIN, bank accounts and staff.
          </DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="nb-name">Name</FieldLabel>
            <Input
              id="nb-name"
              value={name}
              onChange={(e) => {
                setName(e.target.value)
                if (!slugTouched) setSlug(slugify(e.target.value))
              }}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="nb-slug">Address</FieldLabel>
            <Input
              id="nb-slug"
              value={slug}
              onChange={(e) => {
                setSlug(e.target.value)
                setSlugTouched(true)
              }}
            />
            <FieldDescription>
              In its links: /b/{slug || "name"}. Lowercase letters, digits and dashes.
            </FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="nb-owner">Owner's email</FieldLabel>
            <Input
              id="nb-owner"
              type="email"
              value={owner}
              onChange={(e) => setOwner(e.target.value)}
            />
            <FieldDescription>The email they sign in to Cloudflare Access with.</FieldDescription>
          </Field>
        </FieldGroup>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={busy}
            onClick={async () => {
              setBusy(true)
              const id = await act(
                router,
                () =>
                  createBusinessFn({
                    data: { name: name.trim(), slug: slug.trim(), ownerEmail: owner.trim() },
                  }),
                "Business created"
              )
              setBusy(false)
              if (id) onClose()
            }}
          >
            Create
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

type DomainsData = Awaited<ReturnType<typeof listDomainsFn>>

function DomainsDialog({ business, onClose }: { business: BusinessSummary; onClose: () => void }) {
  const [data, setData] = React.useState<DomainsData | null>(null)
  const [version, setVersion] = React.useState(0)
  const [hostname, setHostname] = React.useState("")
  const [team, setTeam] = React.useState("")
  const [aud, setAud] = React.useState("")
  const [verified, setVerified] = React.useState(false)
  const [primary, setPrimary] = React.useState(false)

  React.useEffect(() => {
    let cancelled = false
    listDomainsFn({ data: { businessId: business.id } }).then(
      (d) => !cancelled && setData(d),
      (e: unknown) => toast.error(e instanceof Error ? e.message : "Could not load.")
    )
    return () => {
      cancelled = true
    }
  }, [business.id, version])

  const save = async (input: {
    hostname: string
    verified: boolean
    primary: boolean
    accessTeam: string
    accessAud: string
  }) => {
    try {
      const result = await saveDomainFn({ data: { businessId: business.id, ...input } })
      toast.success("Saved")
      warnIfAccessFailed(result)
      setVersion((v) => v + 1)
      return true
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save.")
      return false
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{business.name}: hostnames</DialogTitle>
          <DialogDescription>
            A business's own hostname shows that business only.
            {data?.baseDomain ? ` ${business.slug}.${data.baseDomain} works already.` : ""}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-2">
          {data?.domains.length === 0 && (
            <p className="text-sm text-muted-foreground">No custom domains.</p>
          )}
          {data?.domains.map((d) => (
            <div
              key={d.hostname}
              className="flex flex-wrap items-center gap-2 rounded-lg border p-3 text-sm"
            >
              <span className="min-w-0 flex-1 truncate font-medium">{d.hostname}</span>
              {d.primary && <ToneBadge tone="info">Primary</ToneBadge>}
              <ToneBadge tone={d.verified ? "success" : "warning"}>
                {d.verified ? "Verified" : "Not verified"}
              </ToneBadge>
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  void save({
                    hostname: d.hostname,
                    verified: !d.verified,
                    primary: d.primary,
                    accessTeam: d.accessTeam ?? "",
                    accessAud: d.accessAud ?? "",
                  })
                }
              >
                {d.verified ? "Mark unverified" : "Mark verified"}
              </Button>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={`Remove ${d.hostname}`}
                onClick={async () => {
                  try {
                    warnIfAccessFailed(
                      await removeDomainFn({
                        data: { businessId: business.id, hostname: d.hostname },
                      })
                    )
                    setVersion((v) => v + 1)
                  } catch (error) {
                    toast.error(error instanceof Error ? error.message : "Could not remove.")
                  }
                }}
              >
                <Trash2Icon />
              </Button>
            </div>
          ))}
        </div>
        <FieldGroup className="grid gap-3 sm:grid-cols-2">
          <Field className="sm:col-span-2">
            <FieldLabel htmlFor="dm-host">Add a hostname</FieldLabel>
            <Input
              id="dm-host"
              placeholder="billing.theirbusiness.mv"
              value={hostname}
              onChange={(e) => setHostname(e.target.value)}
            />
            <FieldDescription>
              {data?.fallbackOrigin
                ? `Their DNS: CNAME ${hostname || "<hostname>"} → ${data.fallbackOrigin}, then add it as a custom hostname under SSL/TLS → Custom Hostnames.`
                : "In your account: add it to the Worker under Settings → Domains & Routes. Another account's domain: use Cloudflare for SaaS (set FALLBACK_ORIGIN)."}
            </FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="dm-team">Access team (if its own Access app)</FieldLabel>
            <Input
              id="dm-team"
              value={team}
              onChange={(e) => setTeam(e.target.value)}
              placeholder="Same as the Worker"
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="dm-aud">Access AUD tag</FieldLabel>
            <Input
              id="dm-aud"
              value={aud}
              onChange={(e) => setAud(e.target.value)}
              placeholder="Same as the Worker"
            />
          </Field>
          <div className="flex min-h-11 items-center gap-2">
            <Checkbox
              id="dm-verified"
              checked={verified}
              onCheckedChange={(c) => setVerified(c === true)}
            />
            <Label htmlFor="dm-verified">DNS and Access are set up (verified)</Label>
          </div>
          <div className="flex min-h-11 items-center gap-2">
            <Checkbox
              id="dm-primary"
              checked={primary}
              onCheckedChange={(c) => setPrimary(c === true)}
            />
            <Label htmlFor="dm-primary">Primary: public links use it</Label>
          </div>
        </FieldGroup>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
          <Button
            disabled={!hostname.trim()}
            onClick={async () => {
              if (
                await save({
                  hostname: hostname.trim(),
                  verified,
                  primary,
                  accessTeam: team,
                  accessAud: aud,
                })
              ) {
                setHostname("")
                setTeam("")
                setAud("")
              }
            }}
          >
            Add hostname
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
