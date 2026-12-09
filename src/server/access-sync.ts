/**
 * Keeps Cloudflare Access in step with the app's members, so Access stays the
 * outer lock: whoever is a member of any business, or an install admin, can
 * get through Access; nobody else can.
 *
 * The app owns one reusable Access policy (MANAGED_POLICY_NAME, decision
 * "allow"). Every sync computes the full list of emails and PUTs it, so a sync
 * is idempotent and any sync repairs every earlier failure. The policy is
 * attached to:
 *
 *   - the apps named in CF_ACCESS_APP_IDS;
 *   - the apps whose AUD is in ACCESS_AUD (the one in front of CONSOLE_HOST);
 *   - the apps whose AUD a verified business domain names (its own Access app).
 *
 * Nothing else in the account is touched: no other policy is edited, an app
 * with a Bypass policy (the public-links app) is never changed, and an app
 * only ever gains the managed policy, never loses one.
 *
 * It runs after every member add, change and removal, admin change, business
 * domain change and archive, and in the daily cron. A failure never undoes the
 * app's own change: it is recorded (access_sync.last_error, audit log), shown
 * on the Members page with a retry, and the next sync puts it right.
 *
 * Off unless CF_ACCESS_API_TOKEN and CF_ACCOUNT_ID are set.
 */
import { audit } from "./audit"
import { now } from "./db"
import { setting } from "./settings"
import type { SettingsEnv } from "./settings"

export const MANAGED_POLICY_NAME = "invoiceflare members (managed)"

const API = "https://api.cloudflare.com/client/v4"

export interface AccessSyncEnv extends SettingsEnv {
  DB: D1Database
  CF_ACCESS_API_TOKEN?: string
}

export interface AccessSyncConfig {
  accountId: string
  token: string
  appIds: Array<string>
}

export function accessSyncConfig(env: AccessSyncEnv): AccessSyncConfig | null {
  const token = env.CF_ACCESS_API_TOKEN?.trim() ?? ""
  const accountId = setting(env, "CF_ACCOUNT_ID")
  if (!token || !accountId) return null
  const appIds = setting(env, "CF_ACCESS_APP_IDS")
    .split(/[\s,]+/)
    .filter(Boolean)
  return { accountId, token, appIds }
}

export type AccessSyncResult =
  | { status: "off" }
  | { status: "ok"; added: Array<string>; removed: Array<string>; attached: Array<string> }
  | { status: "failed"; error: string }

/** Who must get through Access: members of live businesses, admins, OWNER_EMAIL. */
export async function accessEmails(db: D1Database, env: SettingsEnv): Promise<Array<string>> {
  const { results } = await db
    .prepare(
      `SELECT m.email FROM memberships m
         JOIN businesses b ON b.id = m.business_id
         JOIN users u ON u.email = m.email
       WHERE b.archived_at IS NULL AND u.active = 1
       UNION
       SELECT email FROM users WHERE is_admin = 1 AND active = 1`
    )
    .all<{ email: string }>()
  const emails = new Set(results.map((r) => r.email.trim().toLowerCase()))
  // The install admin from the Worker's settings is never removed.
  const owner = setting(env, "OWNER_EMAIL").toLowerCase()
  if (owner) emails.add(owner)
  emails.delete("")
  return [...emails].sort()
}

/* State */

interface StateRow {
  policy_id: string | null
  synced_emails: string
  synced_at: number | null
  last_attempt_at: number | null
  last_error: string | null
}

export interface AccessState {
  enabled: boolean
  policyId: string | null
  syncedEmails: Array<string>
  syncedAt: number | null
  lastAttemptAt: number | null
  lastError: string | null
}

export async function accessState(db: D1Database, env: AccessSyncEnv): Promise<AccessState> {
  const row = await db.prepare("SELECT * FROM access_sync WHERE id = 1").first<StateRow>()
  let synced: Array<string> = []
  try {
    const parsed: unknown = JSON.parse(row?.synced_emails ?? "[]")
    if (Array.isArray(parsed)) synced = parsed.filter((e): e is string => typeof e === "string")
  } catch {
    synced = []
  }
  return {
    enabled: accessSyncConfig(env) !== null,
    policyId: row?.policy_id ?? null,
    syncedEmails: synced,
    syncedAt: row?.synced_at ?? null,
    lastAttemptAt: row?.last_attempt_at ?? null,
    lastError: row?.last_error ?? null,
  }
}

export type MemberAccess = "off" | "synced" | "failed" | "pending"

/** One person's standing in Access, as far as the last sync knows. */
export function memberAccess(state: AccessState, email: string): MemberAccess {
  if (!state.enabled) return "off"
  if (state.syncedEmails.includes(email.toLowerCase())) return "synced"
  return state.lastError ? "failed" : "pending"
}

/* The Cloudflare API */

interface CfPolicy {
  id: string
  name: string
  decision: string
  include?: Array<{ email?: { email: string } }>
  precedence?: number
}

interface CfApp {
  id: string
  aud?: string
  name?: string
  policies?: Array<CfPolicy>
  [key: string]: unknown
}

interface CfEnvelope<T> {
  success: boolean
  errors?: Array<{ code?: number; message?: string }>
  result: T
  result_info?: { page?: number; total_pages?: number }
}

export class CloudflareApiError extends Error {}

class Client {
  constructor(
    private readonly config: AccessSyncConfig,
    private readonly fetcher: typeof fetch
  ) {}

  async call<T>(method: string, path: string, body?: unknown): Promise<CfEnvelope<T>> {
    const response = await this.fetcher(`${API}/accounts/${this.config.accountId}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${this.config.token}`,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    let json: CfEnvelope<T> | null = null
    try {
      json = await response.json<CfEnvelope<T>>()
    } catch {
      json = null
    }
    if (!response.ok || !json?.success) {
      const message = json?.errors
        ?.map((e) => `${e.code ?? ""} ${e.message ?? ""}`.trim())
        .join("; ")
      throw new CloudflareApiError(
        `Cloudflare API ${method} ${path.split("?")[0]}: HTTP ${response.status}${message ? ` (${message})` : ""}`
      )
    }
    return json
  }

  /** Every page of a list. */
  async list<T>(path: string): Promise<Array<T>> {
    const out: Array<T> = []
    for (let page = 1; page <= 50; page++) {
      const json = await this.call<Array<T>>("GET", `${path}?page=${page}&per_page=100`)
      out.push(...json.result)
      const total = json.result_info?.total_pages ?? 1
      if (page >= total || json.result.length === 0) break
    }
    return out
  }
}

const policyEmails = (p: CfPolicy) =>
  (p.include ?? [])
    .map((rule) => rule.email?.email.toLowerCase())
    .filter((e): e is string => Boolean(e))
    .sort()

const sameList = (a: Array<string>, b: Array<string>) =>
  a.length === b.length && a.every((v, i) => v === b[i])

/** The app's own body for a PUT, with the managed policy added after its own. */
function appWithPolicy(app: CfApp, policyId: string): Record<string, unknown> {
  const {
    id: _id,
    uid: _uid,
    aud: _aud,
    created_at: _created,
    updated_at: _updated,
    policies = [],
    self_hosted_domains: selfHosted,
    ...rest
  } = app
  const linked = policies.map((p, i) => ({ id: p.id, precedence: p.precedence ?? i + 1 }))
  const last = linked.reduce((max, p) => Math.max(max, p.precedence), 0)
  return {
    ...rest,
    // `destinations` supersedes `self_hosted_domains`; send only one of them.
    ...(rest.destinations === undefined && selfHosted !== undefined
      ? { self_hosted_domains: selfHosted }
      : {}),
    policies: [...linked, { id: policyId, precedence: last + 1 }],
  }
}

/** The Access apps to attach the managed policy to. Never one with a Bypass policy. */
async function targetApps(
  client: Client,
  db: D1Database,
  env: SettingsEnv,
  config: AccessSyncConfig
): Promise<Array<CfApp>> {
  const { results } = await db
    .prepare(
      `SELECT DISTINCT d.access_aud AS aud FROM business_domains d
         JOIN businesses b ON b.id = d.business_id
       WHERE d.verified = 1 AND d.access_aud IS NOT NULL AND d.access_aud <> '' AND b.archived_at IS NULL`
    )
    .all<{ aud: string }>()
  const auds = new Set(results.map((r) => r.aud.trim()))
  // ACCESS_AUD may list several, comma-separated.
  for (const aud of setting(env, "ACCESS_AUD").split(",")) if (aud.trim()) auds.add(aud.trim())

  const wanted = new Set(config.appIds)
  if (auds.size) {
    for (const app of await client.list<CfApp>("/access/apps")) {
      if (app.aud && auds.has(app.aud)) wanted.add(app.id)
    }
  }
  const apps: Array<CfApp> = []
  for (const id of wanted) {
    const { result } = await client.call<CfApp>("GET", `/access/apps/${id}`)
    if ((result.policies ?? []).some((p) => p.decision === "bypass")) {
      console.warn("access sync: not touching an Access app with a Bypass policy", id)
      continue
    }
    apps.push(result)
  }
  return apps
}

/**
 * Pushes the full email list to Cloudflare Access and records the outcome.
 * Never throws: a failure comes back as `{ status: "failed" }`.
 */
export async function syncAccess(
  env: AccessSyncEnv,
  options: { actor: string; bid?: string | null; fetcher?: typeof fetch } = { actor: "system" }
): Promise<AccessSyncResult> {
  const config = accessSyncConfig(env)
  if (!config) return { status: "off" }
  const db = env.DB
  const client = new Client(config, options.fetcher ?? ((input, init) => fetch(input, init)))
  const before = await accessState(db, env)
  const started = now()
  try {
    const emails = await accessEmails(db, env)
    if (!emails.length)
      throw new Error("No member or admin emails to allow; refusing to empty the policy.")
    const body = {
      name: MANAGED_POLICY_NAME,
      decision: "allow",
      include: emails.map((email) => ({ email: { email } })),
      exclude: [],
      require: [],
    }

    // The managed policy: by its saved id, else by name, else a new one.
    const policies = await client.list<CfPolicy>("/access/policies")
    const existing =
      policies.find((p) => before.policyId !== null && p.id === before.policyId) ??
      policies.find((p) => p.name === MANAGED_POLICY_NAME)
    let policyId: string
    let previous: Array<string> = []
    if (existing) {
      policyId = existing.id
      previous = policyEmails(existing)
      if (!sameList(previous, emails) || existing.decision !== "allow") {
        await client.call("PUT", `/access/policies/${policyId}`, body)
      }
    } else {
      const { result } = await client.call<CfPolicy>("POST", "/access/policies", body)
      policyId = result.id
    }

    // Attach it wherever it is missing.
    const attached: Array<string> = []
    for (const app of await targetApps(client, db, env, config)) {
      if ((app.policies ?? []).some((p) => p.id === policyId)) continue
      await client.call("PUT", `/access/apps/${app.id}`, appWithPolicy(app, policyId))
      attached.push(app.name ?? app.id)
    }

    const added = emails.filter((e) => !previous.includes(e))
    const removed = previous.filter((e) => !emails.includes(e))
    await db
      .prepare(
        `INSERT INTO access_sync (id, policy_id, synced_emails, synced_at, last_attempt_at, last_error)
         VALUES (1, ?, ?, ?, ?, NULL)
         ON CONFLICT (id) DO UPDATE SET policy_id = excluded.policy_id,
           synced_emails = excluded.synced_emails, synced_at = excluded.synced_at,
           last_attempt_at = excluded.last_attempt_at, last_error = NULL`
      )
      .bind(policyId, JSON.stringify(emails), started, started)
      .run()
    if (added.length || removed.length || attached.length || before.lastError) {
      const parts = [
        added.length ? `added ${added.join(", ")}` : "",
        removed.length ? `removed ${removed.join(", ")}` : "",
        attached.length ? `attached to ${attached.join(", ")}` : "",
      ].filter(Boolean)
      await audit(
        { db, bid: options.bid ?? null },
        {
          actor: options.actor,
          action: "access.sync",
          entity: "system",
          summary: `Cloudflare Access updated${parts.length ? `: ${parts.join("; ")}` : ""}`,
        }
      )
    }
    return { status: "ok", added, removed, attached }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error("access sync failed", message)
    await db
      .prepare(
        `INSERT INTO access_sync (id, last_attempt_at, last_error) VALUES (1, ?, ?)
         ON CONFLICT (id) DO UPDATE SET last_attempt_at = excluded.last_attempt_at,
           last_error = excluded.last_error`
      )
      .bind(started, message)
      .run()
    await audit(
      { db, bid: options.bid ?? null },
      {
        actor: options.actor,
        action: "access.sync_failed",
        entity: "system",
        summary: "Cloudflare Access was not updated",
        details: { error: message },
      }
    )
    return { status: "failed", error: message }
  }
}
