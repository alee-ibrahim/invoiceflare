/**
 * Cloudflare Access sync, against a fake Cloudflare API: the managed policy
 * holds every member of every business plus the admins, follows adds and
 * removals, never loses the install admin, and a failure is recorded and
 * repaired by a retry.
 */
import { describe, expect, it } from "vite-plus/test"
import {
  MANAGED_POLICY_NAME,
  accessEmails,
  accessState,
  memberAccess,
  syncAccess,
} from "@/server/access-sync"
import type { AccessSyncEnv } from "@/server/access-sync"
import { createBusiness, setBusinessArchived } from "@/server/business"
import { saveDomain } from "@/server/hosts"
import { removeMember, saveMember, setAdmin } from "@/server/users"
import { setupBindings } from "../helpers/bindings"

const ACCOUNT = "acc123"
const CONSOLE_AUD = "aud-console"

interface FakePolicy {
  id: string
  name: string
  decision: string
  include: Array<{ email: { email: string } }>
  reusable: boolean
}

interface FakeApp {
  id: string
  aud: string
  name: string
  domain: string
  type: string
  created_at: string
  policies: Array<{ id: string; decision: string; precedence: number; name: string }>
}

/** Just enough of the Cloudflare API: reusable policies and apps. */
class FakeCloudflare {
  policies: Array<FakePolicy> = [
    {
      id: "other-policy",
      name: "someone else's",
      decision: "allow",
      include: [{ email: { email: "x@else.mv" } }],
      reusable: true,
    },
  ]
  apps: Array<FakeApp> = [
    {
      id: "app-console",
      aud: CONSOLE_AUD,
      name: "invoiceflare",
      domain: "inv.example.com",
      type: "self_hosted",
      created_at: "2026-01-01T00:00:00Z",
      policies: [{ id: "legacy", decision: "allow", precedence: 1, name: "old users" }],
    },
    {
      id: "app-public",
      aud: "aud-public",
      name: "public links",
      domain: "inv.example.com/s/",
      type: "self_hosted",
      created_at: "2026-01-01T00:00:00Z",
      policies: [{ id: "bypass", decision: "bypass", precedence: 1, name: "everyone" }],
    },
    {
      id: "app-unrelated",
      aud: "aud-unrelated",
      name: "something else",
      domain: "else.example.com",
      type: "self_hosted",
      created_at: "2026-01-01T00:00:00Z",
      policies: [],
    },
  ]
  /** Fail every request whose method and path match, while set. */
  failOn: RegExp | null = null
  requests: Array<{ method: string; path: string; body: unknown }> = []
  appPuts: Array<{ id: string; body: Record<string, unknown> }> = []
  private n = 0

  // oxlint-disable-next-line typescript/require-await -- it stands in for fetch, which is async
  fetch: typeof fetch = async (input, init) => {
    const url = new URL(typeof input === "string" ? input : (input as Request).url)
    const method = init?.method ?? "GET"
    const body: unknown = init?.body ? JSON.parse(init.body as string) : undefined
    const prefix = `/client/v4/accounts/${ACCOUNT}`
    expect(url.pathname.startsWith(prefix)).toBe(true)
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer test-token")
    const path = url.pathname.slice(prefix.length)
    this.requests.push({ method, path, body })
    if (this.failOn?.test(`${method} ${path}`)) {
      return Response.json(
        { success: false, errors: [{ code: 10000, message: "Authentication error" }] },
        { status: 403 }
      )
    }
    const ok = (result: unknown) =>
      Response.json({ success: true, errors: [], result, result_info: { total_pages: 1 } })

    if (method === "GET" && path === "/access/policies") return ok(this.policies)
    if (method === "POST" && path === "/access/policies") {
      const p = { ...(body as FakePolicy), id: `pol-${++this.n}`, reusable: true }
      this.policies.push(p)
      return ok(p)
    }
    const policy = /^\/access\/policies\/([^/]+)$/.exec(path)
    if (method === "PUT" && policy) {
      const i = this.policies.findIndex((p) => p.id === policy[1])
      if (i === -1) return Response.json({ success: false, errors: [] }, { status: 404 })
      this.policies[i] = { ...(body as FakePolicy), id: policy[1]!, reusable: true }
      return ok(this.policies[i])
    }
    if (method === "GET" && path === "/access/apps") return ok(this.apps)
    const app = /^\/access\/apps\/([^/]+)$/.exec(path)
    if (app) {
      const found = this.apps.find((a) => a.id === app[1])
      if (!found) return Response.json({ success: false, errors: [] }, { status: 404 })
      if (method === "GET") return ok(found)
      if (method === "PUT") {
        const put = body as Record<string, unknown>
        this.appPuts.push({ id: found.id, body: put })
        found.policies = (put.policies as Array<{ id: string; precedence: number }>).map((p) => {
          const known =
            found.policies.find((q) => q.id === p.id) ?? this.policies.find((q) => q.id === p.id)
          return {
            id: p.id,
            precedence: p.precedence,
            decision: known?.decision ?? "allow",
            name: known?.name ?? "",
          }
        })
        return ok(found)
      }
    }
    return Response.json({ success: false, errors: [{ message: "no route" }] }, { status: 404 })
  }

  managed(): FakePolicy | undefined {
    return this.policies.find((p) => p.name === MANAGED_POLICY_NAME)
  }

  managedEmails(): Array<string> {
    return (this.managed()?.include ?? []).map((r) => r.email.email).sort()
  }
}

describe("Cloudflare Access sync", () => {
  const bindings = setupBindings()
  let cf: FakeCloudflare

  const env = (overrides: Partial<AccessSyncEnv> = {}): AccessSyncEnv => ({
    DB: bindings.db,
    CF_ACCESS_API_TOKEN: "test-token",
    CF_ACCOUNT_ID: ACCOUNT,
    ACCESS_AUD: CONSOLE_AUD,
    OWNER_EMAIL: "Owner@Install.mv",
    ...overrides,
  })
  const sync = (e = env()) => syncAccess(e, { actor: "tester", fetcher: cf.fetch })

  /** Two businesses, one person in both, and an admin who is in none. */
  async function seed() {
    cf = new FakeCloudflare()
    const db = bindings.db
    await setAdmin(db, "owner@install.mv", true, "bootstrap")
    await setAdmin(db, "admin2@install.mv", true, "owner@install.mv")
    const palm = await createBusiness(
      db,
      { name: "Palm", slug: "palm", ownerEmail: "palm-owner@x.mv" },
      "owner@install.mv"
    )
    const reef = await createBusiness(
      db,
      { name: "Reef", slug: "reef", ownerEmail: "reef-owner@x.mv" },
      "owner@install.mv"
    )
    await saveMember(
      { db, bid: palm },
      { email: "both@x.mv", name: "", role: "staff" },
      "palm-owner@x.mv"
    )
    await saveMember(
      { db, bid: reef },
      { email: "both@x.mv", name: "", role: "accountant" },
      "reef-owner@x.mv"
    )
    return { palm, reef }
  }

  it("is off without a token or an account id, and calls nothing", async () => {
    await seed()
    expect(await sync(env({ CF_ACCESS_API_TOKEN: "" }))).toEqual({ status: "off" })
    expect(await sync(env({ CF_ACCOUNT_ID: undefined }))).toEqual({ status: "off" })
    expect(cf.requests).toHaveLength(0)
    const state = await accessState(bindings.db, env({ CF_ACCESS_API_TOKEN: "" }))
    expect(memberAccess(state, "both@x.mv")).toBe("off")
  })

  it("creates the policy with the union of every business's members and the admins", async () => {
    await seed()
    const result = await sync()
    expect(result.status).toBe("ok")
    expect(cf.managedEmails()).toEqual([
      "admin2@install.mv",
      "both@x.mv",
      "owner@install.mv",
      "palm-owner@x.mv",
      "reef-owner@x.mv",
    ])
    expect(cf.managed()?.decision).toBe("allow")
    // Attached to the console app (found by ACCESS_AUD), keeping the app's own policy first.
    const consoleApp = cf.apps.find((a) => a.id === "app-console")!
    expect(consoleApp.policies.map((p) => [p.id, p.precedence])).toEqual([
      ["legacy", 1],
      [cf.managed()!.id, 2],
    ])
    // The app's settings go back unchanged, without read-only fields.
    const put = cf.appPuts[0]!.body
    expect(put.domain).toBe("inv.example.com")
    expect(put).not.toHaveProperty("aud")
    expect(put).not.toHaveProperty("created_at")
    // Nobody else's policy or app is touched.
    expect(cf.policies.find((p) => p.id === "other-policy")?.include).toHaveLength(1)
    expect(cf.appPuts.map((p) => p.id)).toEqual(["app-console"])

    const state = await accessState(bindings.db, env())
    expect(state.lastError).toBeNull()
    expect(memberAccess(state, "both@x.mv")).toBe("synced")
  })

  it("is idempotent: a second sync changes nothing", async () => {
    await seed()
    await sync()
    const writes = cf.requests.filter((r) => r.method !== "GET").length
    const again = await sync()
    expect(again).toEqual({ status: "ok", added: [], removed: [], attached: [] })
    expect(cf.requests.filter((r) => r.method !== "GET").length).toBe(writes)
  })

  it("adds a new member and removes a removed one", async () => {
    const { palm } = await seed()
    await sync()
    const s = { db: bindings.db, bid: palm }
    await saveMember(s, { email: "new@x.mv", name: "", role: "staff" }, "palm-owner@x.mv")
    const added = await sync()
    expect(added).toMatchObject({ status: "ok", added: ["new@x.mv"], removed: [] })
    expect(cf.managedEmails()).toContain("new@x.mv")

    await removeMember(s, "new@x.mv", "palm-owner@x.mv")
    const removed = await sync()
    expect(removed).toMatchObject({ status: "ok", added: [], removed: ["new@x.mv"] })
    expect(cf.managedEmails()).not.toContain("new@x.mv")
  })

  it("keeps someone who is still a member of another business", async () => {
    const { palm } = await seed()
    await sync()
    await removeMember({ db: bindings.db, bid: palm }, "both@x.mv", "palm-owner@x.mv")
    await sync()
    expect(cf.managedEmails()).toContain("both@x.mv")
  })

  it("never removes the install admin, even with no membership or admin row", async () => {
    await seed()
    await bindings.db
      .prepare("UPDATE users SET is_admin = 0 WHERE email = 'owner@install.mv'")
      .run()
    await sync()
    expect(cf.managedEmails()).toContain("owner@install.mv")
    expect(await accessEmails(bindings.db, { OWNER_EMAIL: " Owner@Install.mv " })).toContain(
      "owner@install.mv"
    )
  })

  it("drops members of an archived business, unless they belong elsewhere", async () => {
    const { reef } = await seed()
    await sync()
    await setBusinessArchived(bindings.db, reef, true, "owner@install.mv")
    await sync()
    expect(cf.managedEmails()).not.toContain("reef-owner@x.mv")
    expect(cf.managedEmails()).toContain("both@x.mv")
  })

  it("attaches the policy to a business domain's own Access app and CF_ACCESS_APP_IDS, never to a Bypass app", async () => {
    const { palm } = await seed()
    await saveDomain(
      bindings.db,
      { CONSOLE_HOST: "inv.example.com" },
      palm,
      {
        hostname: "billing.palm.mv",
        verified: true,
        primary: true,
        accessTeam: "palm",
        accessAud: "aud-unrelated",
      },
      "owner@install.mv"
    )
    await sync(env({ CF_ACCESS_APP_IDS: "app-public" }))
    const id = cf.managed()!.id
    expect(cf.apps.find((a) => a.id === "app-unrelated")!.policies.map((p) => p.id)).toEqual([id])
    // The public-links app (it has a Bypass policy) is never changed.
    expect(cf.apps.find((a) => a.id === "app-public")!.policies.map((p) => p.id)).toEqual([
      "bypass",
    ])
    expect(cf.appPuts.map((p) => p.id).sort()).toEqual(["app-console", "app-unrelated"])
  })

  it("records a failure, keeps the app's change, and a retry repairs it", async () => {
    const { palm } = await seed()
    await sync()
    await saveMember(
      { db: bindings.db, bid: palm },
      { email: "late@x.mv", name: "", role: "staff" },
      "palm-owner@x.mv"
    )
    cf.failOn = /^PUT \/access\/policies\//
    const failed = await sync()
    expect(failed.status).toBe("failed")
    expect(failed.status === "failed" && failed.error).toContain("HTTP 403")
    expect(failed.status === "failed" && failed.error).not.toContain("test-token")
    // The member is saved; Access just doesn't have them yet.
    const member = await bindings.db
      .prepare("SELECT 1 AS ok FROM memberships WHERE email = 'late@x.mv'")
      .first<{ ok: number }>()
    expect(member?.ok).toBe(1)
    let state = await accessState(bindings.db, env())
    expect(memberAccess(state, "late@x.mv")).toBe("failed")
    expect(memberAccess(state, "both@x.mv")).toBe("synced")
    expect(state.lastError).toContain("HTTP 403")
    const logged = await bindings.db
      .prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'access.sync_failed'")
      .first<{ n: number }>()
    expect(logged?.n).toBe(1)

    cf.failOn = null
    const retried = await sync()
    expect(retried).toMatchObject({ status: "ok", added: ["late@x.mv"] })
    state = await accessState(bindings.db, env())
    expect(state.lastError).toBeNull()
    expect(memberAccess(state, "late@x.mv")).toBe("synced")
  })

  it("finds its own policy again by name when the saved id is gone", async () => {
    await seed()
    await sync()
    const id = cf.managed()!.id
    await bindings.db.prepare("DELETE FROM access_sync").run()
    await sync()
    expect(cf.policies.filter((p) => p.name === MANAGED_POLICY_NAME).map((p) => p.id)).toEqual([id])
  })
})
