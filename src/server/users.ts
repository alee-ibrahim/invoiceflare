/**
 * Who may do what. Access says who someone is; this module says what they
 * may do:
 *
 *   - users: everyone known to the install. Admins run the install: they
 *     create businesses and add their owners. The first person through Access
 *     (or whoever OWNER_EMAIL names) becomes an admin.
 *   - memberships: a role (owner, accountant, staff) per business, and for
 *     staff, optionally quotes only. Business data is reached only through a
 *     membership, admins included.
 */
import type { Level, Permission, Role } from "@/lib/roles"
import { can, isRole, levelOf } from "@/lib/roles"
import type { MemberInput } from "@/lib/schemas"
import type { DocumentKind } from "@/lib/status"
import { audit, auditStatement } from "./audit"
import { getDocumentRow } from "./documents"
import type { Scope } from "./db"
import { now } from "./db"
import { AppError, notFound } from "./errors"

/** Someone the install knows, signed in. */
export interface Person {
  email: string
  isAdmin: boolean
}

/** Someone acting inside one business. */
export interface Actor extends Person {
  role: Role
  /** What the membership allows: the role, or "quotes" for quotes-only staff. */
  level: Level
  /** businesses.id */
  bid: string
}

export const forbidden = (message = "Your role does not allow that.") =>
  new AppError(403, "FORBIDDEN", message)

interface UserRow {
  email: string
  name: string
  is_admin: number
  active: number
  created_at: number
  created_by: string
  last_seen_at: number | null
}

/** Don't write last_seen_at on every request: once a minute is plenty. */
const SEEN_GRANULARITY = 60_000

/**
 * The signed-in person. Makes the first admin: the email in OWNER_EMAIL if it
 * is set, else whoever arrives first while there is no admin. Anyone else must
 * have been added to a business (or made an admin) first.
 */
export async function resolvePerson(
  db: D1Database,
  email: string,
  ownerEmail?: string
): Promise<Person> {
  const address = email.toLowerCase()
  const bootstrap = ownerEmail?.trim().toLowerCase()
  const row = await db.prepare("SELECT * FROM users WHERE email = ?").bind(address).first<UserRow>()
  if (row) {
    if (row.active !== 1) throw forbidden("Your account has been turned off. Ask an admin.")
    if (bootstrap === address && row.is_admin !== 1) {
      // OWNER_EMAIL is set on the Worker by whoever deploys it: it always wins.
      await db.prepare("UPDATE users SET is_admin = 1 WHERE email = ?").bind(address).run()
      return { email: address, isAdmin: true }
    }
    if (!row.last_seen_at || now() - row.last_seen_at > SEEN_GRANULARITY) {
      await db
        .prepare("UPDATE users SET last_seen_at = ? WHERE email = ?")
        .bind(now(), address)
        .run()
    }
    return { email: address, isAdmin: row.is_admin === 1 }
  }

  if (bootstrap ? bootstrap === address : true) {
    // Only while no admin exists: the conditional insert makes two first
    // sign-ins at once safe, since only one of them can win.
    const result = await db
      .prepare(
        `INSERT INTO users (email, name, is_admin, active, created_at, created_by, last_seen_at)
         SELECT ?, '', 1, 1, ?, 'bootstrap', ?
         WHERE ? OR NOT EXISTS (SELECT 1 FROM users WHERE is_admin = 1)`
      )
      .bind(address, now(), now(), bootstrap === address ? 1 : 0)
      .run()
    if (result.meta.changes === 1) {
      await audit(
        { db, bid: null },
        {
          actor: address,
          action: "admin.bootstrap",
          entity: "user",
          entityId: address,
          summary: `${address} became an admin (first sign-in)`,
        }
      )
      return { email: address, isAdmin: true }
    }
  }
  throw forbidden(
    `${address} has not been added to invoiceflare. Ask the business owner to add you.`
  )
}

/** The person's role in a business, or a 403. Admins need a membership too. */
export async function resolveActor(db: D1Database, person: Person, bid: string): Promise<Actor> {
  const row = await db
    .prepare("SELECT role, quotes_only FROM memberships WHERE business_id = ? AND email = ?")
    .bind(bid, person.email)
    .first<{ role: string; quotes_only: number }>()
  if (!row || !isRole(row.role)) throw forbidden("You are not a member of that business.")
  return { ...person, role: row.role, level: levelOf(row.role, row.quotes_only !== 0), bid }
}

/** Throws unless `actor` may do `permission` in their business. */
export function authorize(actor: Actor, permission: Permission): void {
  if (!can(actor.level, permission)) throw forbidden()
}

/**
 * Reading one document: a quote needs `quotes.read`, anything else (invoices,
 * credit notes) `records.read`, which quotes-only staff don't have.
 */
export function authorizeDocumentRead(actor: Actor, kind: DocumentKind): void {
  authorize(actor, kind === "quote" ? "quotes.read" : "records.read")
}

/**
 * Reading a record's attachments: those of a quote follow the quote; all
 * others need `records.read`. The record is looked up in the actor's business.
 */
export async function authorizeAttachmentsRead(
  s: Scope,
  actor: Actor,
  entityType: string,
  entityId: string
): Promise<void> {
  if (can(actor.level, "records.read")) return
  if (entityType !== "document") throw forbidden()
  authorizeDocumentRead(actor, (await getDocumentRow(s, entityId)).kind)
}

export function requireAdmin(person: Person): void {
  if (!person.isAdmin) throw forbidden("Only an admin can do that.")
}

/* Members of one business */

export interface Member {
  email: string
  name: string
  role: Role
  /** Staff narrowed to quotes. */
  quotesOnly: boolean
  isAdmin: boolean
  createdAt: number
  lastSeenAt: number | null
}

export async function listMembers(s: Scope): Promise<Array<Member>> {
  const { results } = await s.db
    .prepare(
      `SELECT m.email, m.role, m.quotes_only, m.created_at, u.name, u.is_admin, u.last_seen_at
       FROM memberships m JOIN users u ON u.email = m.email
       WHERE m.business_id = ? ORDER BY m.role = 'owner' DESC, m.email`
    )
    .bind(s.bid)
    .all<{
      email: string
      role: string
      quotes_only: number
      created_at: number
      name: string
      is_admin: number
      last_seen_at: number | null
    }>()
  return results.map((r) => ({
    email: r.email,
    name: r.name,
    role: isRole(r.role) ? r.role : "staff",
    quotesOnly: r.role === "staff" && r.quotes_only !== 0,
    isAdmin: r.is_admin === 1,
    createdAt: r.created_at,
    lastSeenAt: r.last_seen_at,
  }))
}

async function ownerCount(s: Scope): Promise<number> {
  const row = await s.db
    .prepare("SELECT COUNT(*) AS n FROM memberships WHERE business_id = ? AND role = 'owner'")
    .bind(s.bid)
    .first<{ n: number }>()
  return row?.n ?? 0
}

/**
 * Adds someone to a business, or changes their role there. `quotesOnly`
 * (staff only) narrows them to quotes; it defaults to off.
 */
export async function saveMember(
  s: Scope,
  input: Omit<MemberInput, "quotesOnly"> & { quotesOnly?: boolean },
  by: string
): Promise<void> {
  const existing = await s.db
    .prepare("SELECT role, quotes_only FROM memberships WHERE business_id = ? AND email = ?")
    .bind(s.bid, input.email)
    .first<{ role: string; quotes_only: number }>()
  if (existing?.role === "owner" && input.role !== "owner" && (await ownerCount(s)) <= 1) {
    throw new AppError(400, "INVALID", "A business must always have an owner.")
  }
  const t = now()
  // Only staff can be narrowed to quotes.
  const quotesOnly = input.role === "staff" && input.quotesOnly ? 1 : 0
  const label = (role: string, narrowed: boolean) =>
    role === "staff" && narrowed ? "staff (quotes only)" : role
  const before = existing ? label(existing.role, existing.quotes_only !== 0) : ""
  const after = label(input.role, quotesOnly === 1)
  await s.db.batch([
    s.db
      .prepare(
        `INSERT INTO users (email, name, created_at, created_by) VALUES (?, ?, ?, ?)
         ON CONFLICT (email) DO UPDATE SET name = CASE WHEN excluded.name <> '' THEN excluded.name ELSE users.name END`
      )
      .bind(input.email, input.name, t, by),
    s.db
      .prepare(
        `INSERT INTO memberships (business_id, email, role, quotes_only, created_at, created_by)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (business_id, email) DO UPDATE SET role = excluded.role, quotes_only = excluded.quotes_only`
      )
      .bind(s.bid, input.email, input.role, quotesOnly, t, by),
    auditStatement(s, {
      actor: by,
      action: existing ? "member.update" : "member.add",
      entity: "user",
      entityId: input.email,
      summary: existing
        ? `${input.email}: ${before} → ${after}`
        : `Added ${input.email} as ${after}`,
    }),
  ])
}

export async function removeMember(s: Scope, email: string, by: string): Promise<void> {
  const row = await s.db
    .prepare("SELECT role FROM memberships WHERE business_id = ? AND email = ?")
    .bind(s.bid, email)
    .first<{ role: string }>()
  if (!row) throw notFound("That member")
  if (email === by) throw new AppError(400, "INVALID", "You can't remove yourself.")
  if (row.role === "owner" && (await ownerCount(s)) <= 1) {
    throw new AppError(400, "INVALID", "A business must always have an owner.")
  }
  await s.db.batch([
    s.db.prepare("DELETE FROM memberships WHERE business_id = ? AND email = ?").bind(s.bid, email),
    auditStatement(s, {
      actor: by,
      action: "member.remove",
      entity: "user",
      entityId: email,
      summary: `Removed ${email}`,
    }),
  ])
}

/* Install admins */

export interface Admin {
  email: string
  name: string
  lastSeenAt: number | null
}

export async function listAdmins(db: D1Database): Promise<Array<Admin>> {
  const { results } = await db
    .prepare("SELECT email, name, last_seen_at FROM users WHERE is_admin = 1 ORDER BY email")
    .all<{ email: string; name: string; last_seen_at: number | null }>()
  return results.map((r) => ({ email: r.email, name: r.name, lastSeenAt: r.last_seen_at }))
}

export async function setAdmin(db: D1Database, email: string, admin: boolean, by: string) {
  if (!admin && email === by)
    throw new AppError(400, "INVALID", "You can't remove your own admin rights.")
  await db.batch([
    db
      .prepare(
        `INSERT INTO users (email, is_admin, created_at, created_by) VALUES (?, ?, ?, ?)
         ON CONFLICT (email) DO UPDATE SET is_admin = excluded.is_admin`
      )
      .bind(email, admin ? 1 : 0, now(), by),
    auditStatement(
      { db, bid: null },
      {
        actor: by,
        action: admin ? "admin.add" : "admin.remove",
        entity: "user",
        entityId: email,
        summary: `${admin ? "Made" : "Removed"} ${email} ${admin ? "an admin" : "as an admin"}`,
      }
    ),
  ])
}

/** The businesses someone belongs to, for the switcher. */
export async function myBusinesses(
  db: D1Database,
  email: string
): Promise<Array<{ id: string; slug: string; name: string; role: Role }>> {
  const { results } = await db
    .prepare(
      `SELECT b.id, b.slug, b.name, m.role FROM memberships m JOIN businesses b ON b.id = m.business_id
       WHERE m.email = ? AND b.archived_at IS NULL ORDER BY b.name COLLATE NOCASE`
    )
    .bind(email)
    .all<{ id: string; slug: string; name: string; role: string }>()
  return results.map((r) => ({ ...r, role: isRole(r.role) ? r.role : "staff" }))
}
