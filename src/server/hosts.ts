/**
 * Which business a hostname belongs to. One Worker serves:
 *
 *   CONSOLE_HOST                every business the person belongs to, at /b/<slug>
 *   <slug>.BASE_DOMAIN          that business only (wildcard DNS, route and Access app)
 *   a verified custom domain    that business only (business_domains)
 *   PUBLIC_HOST                 public document links only
 *
 * A business hostname never grants anything in another business: the Worker
 * passes its business on to every server function and file route, which
 * refuse any other. Membership is still checked as everywhere else.
 */
import { AppError } from "./errors"
import { now } from "./db"
import { auditStatement } from "./audit"
import { setting } from "./settings"
import type { SettingsEnv } from "./settings"

export type HostMatch =
  | { kind: "console" }
  | { kind: "public" }
  | {
      kind: "business"
      bid: string
      slug: string
      hostname: string
      /** Access settings for this hostname, when it has its own Access application. */
      accessTeam: string | null
      accessAud: string | null
    }

const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/

export async function resolveHost(
  db: D1Database,
  env: SettingsEnv,
  host: string
): Promise<HostMatch | null> {
  const hostname = host.toLowerCase().replace(/\.$/, "")
  const consoleHost = setting(env, "CONSOLE_HOST").toLowerCase()
  const publicHost = setting(env, "PUBLIC_HOST").toLowerCase()
  const baseDomain = setting(env, "BASE_DOMAIN").toLowerCase()
  if (hostname === consoleHost) return { kind: "console" }
  if (publicHost && hostname === publicHost) return { kind: "public" }

  if (baseDomain && hostname.endsWith(`.${baseDomain}`)) {
    const slug = hostname.slice(0, -(baseDomain.length + 1))
    if (!LABEL.test(slug)) return null
    const row = await db
      .prepare("SELECT id, slug FROM businesses WHERE slug = ? AND archived_at IS NULL")
      .bind(slug)
      .first<{ id: string; slug: string }>()
    return row
      ? {
          kind: "business",
          bid: row.id,
          slug: row.slug,
          hostname,
          accessTeam: null,
          accessAud: null,
        }
      : null
  }

  const row = await db
    .prepare(
      `SELECT d.business_id, d.access_team, d.access_aud, b.slug FROM business_domains d
       JOIN businesses b ON b.id = d.business_id
       WHERE d.hostname = ? AND d.verified = 1 AND b.archived_at IS NULL`
    )
    .bind(hostname)
    .first<{
      business_id: string
      access_team: string | null
      access_aud: string | null
      slug: string
    }>()
  return row
    ? {
        kind: "business",
        bid: row.business_id,
        slug: row.slug,
        hostname,
        accessTeam: row.access_team,
        accessAud: row.access_aud,
      }
    : null
}

/** Refuses a business other than the one a business hostname is for. */
export function assertHostBusiness(hostBid: string | null | undefined, bid: string): void {
  if (hostBid && hostBid !== bid) {
    throw new AppError(403, "FORBIDDEN", "This address is for another business.")
  }
}

/**
 * Where a business's public links point: its primary verified domain, else
 * its BASE_DOMAIN subdomain, else PUBLIC_HOST or the console host.
 */
export async function businessOrigin(
  db: D1Database,
  env: SettingsEnv,
  bid: string,
  requestUrl?: URL
): Promise<string> {
  if (
    requestUrl &&
    (requestUrl.hostname === "localhost" || requestUrl.hostname.endsWith(".localhost"))
  ) {
    return requestUrl.origin
  }
  const primary = await db
    .prepare(
      "SELECT hostname FROM business_domains WHERE business_id = ? AND verified = 1 ORDER BY is_primary DESC, created_at LIMIT 1"
    )
    .bind(bid)
    .first<{ hostname: string }>()
  if (primary) return `https://${primary.hostname}`
  const baseDomain = setting(env, "BASE_DOMAIN")
  if (baseDomain) {
    const b = await db
      .prepare("SELECT slug FROM businesses WHERE id = ?")
      .bind(bid)
      .first<{ slug: string }>()
    if (b) return `https://${b.slug}.${baseDomain}`
  }
  return `https://${setting(env, "PUBLIC_HOST") || setting(env, "CONSOLE_HOST")}`
}

/* Custom domains, managed by admins */

export interface BusinessDomain {
  hostname: string
  businessId: string
  verified: boolean
  primary: boolean
  accessTeam: string | null
  accessAud: string | null
  createdAt: number
}

export const HOSTNAME_PATTERN =
  /^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/

export async function listDomains(db: D1Database, bid: string): Promise<Array<BusinessDomain>> {
  const { results } = await db
    .prepare(
      "SELECT * FROM business_domains WHERE business_id = ? ORDER BY is_primary DESC, hostname"
    )
    .bind(bid)
    .all<{
      hostname: string
      business_id: string
      verified: number
      is_primary: number
      access_team: string | null
      access_aud: string | null
      created_at: number
    }>()
  return results.map((r) => ({
    hostname: r.hostname,
    businessId: r.business_id,
    verified: r.verified === 1,
    primary: r.is_primary === 1,
    accessTeam: r.access_team,
    accessAud: r.access_aud,
    createdAt: r.created_at,
  }))
}

export interface DomainInput {
  hostname: string
  verified: boolean
  primary: boolean
  accessTeam: string
  accessAud: string
}

export async function saveDomain(
  db: D1Database,
  env: SettingsEnv,
  bid: string,
  input: DomainInput,
  by: string
): Promise<void> {
  const hostname = input.hostname.toLowerCase().replace(/\.$/, "")
  if (!HOSTNAME_PATTERN.test(hostname))
    throw new AppError(400, "INVALID", "That is not a hostname.")
  const reserved = [setting(env, "CONSOLE_HOST"), setting(env, "PUBLIC_HOST")].map((h) =>
    h.toLowerCase()
  )
  const base = setting(env, "BASE_DOMAIN").toLowerCase()
  if (
    reserved.includes(hostname) ||
    (base && (hostname === base || hostname.endsWith(`.${base}`)))
  ) {
    throw new AppError(
      400,
      "INVALID",
      "That hostname is the app's own; subdomains of BASE_DOMAIN work without adding them."
    )
  }
  const taken = await db
    .prepare("SELECT business_id FROM business_domains WHERE hostname = ?")
    .bind(hostname)
    .first<{ business_id: string }>()
  if (taken && taken.business_id !== bid) {
    throw new AppError(409, "TAKEN", "That hostname belongs to another business.")
  }
  const statements = [
    ...(input.primary
      ? [db.prepare("UPDATE business_domains SET is_primary = 0 WHERE business_id = ?").bind(bid)]
      : []),
    db
      .prepare(
        `INSERT INTO business_domains (hostname, business_id, kind, verified, is_primary, access_team,
          access_aud, created_at, created_by) VALUES (?, ?, 'custom', ?, ?, ?, ?, ?, ?)
         ON CONFLICT (hostname) DO UPDATE SET verified = excluded.verified,
           is_primary = excluded.is_primary, access_team = excluded.access_team,
           access_aud = excluded.access_aud`
      )
      .bind(
        hostname,
        bid,
        input.verified ? 1 : 0,
        input.primary ? 1 : 0,
        input.accessTeam.trim() || null,
        input.accessAud.trim() || null,
        now(),
        by
      ),
    auditStatement(
      { db, bid },
      {
        actor: by,
        action: taken ? "domain.update" : "domain.add",
        entity: "domain",
        entityId: hostname,
        summary: `${taken ? "Updated" : "Added"} domain ${hostname}${input.verified ? " (verified)" : ""}`,
      }
    ),
  ]
  await db.batch(statements)
}

export async function removeDomain(db: D1Database, bid: string, hostname: string, by: string) {
  await db.batch([
    db
      .prepare("DELETE FROM business_domains WHERE hostname = ? AND business_id = ?")
      .bind(hostname, bid),
    auditStatement(
      { db, bid },
      {
        actor: by,
        action: "domain.remove",
        entity: "domain",
        entityId: hostname,
        summary: `Removed domain ${hostname}`,
      }
    ),
  ])
}
