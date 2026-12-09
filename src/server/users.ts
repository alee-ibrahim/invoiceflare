/**
 * Access says who someone is; this table says what they may do. The first
 * person through Access becomes the owner (or whoever OWNER_EMAIL names), and
 * after that only people an owner has added get in.
 */
import type { Permission, Role } from "@/lib/roles"
import { can, isRole } from "@/lib/roles"
import type { UserInput } from "@/lib/schemas"
import { audit, auditStatement } from "./audit"
import { now } from "./db"
import { AppError, notFound } from "./errors"

export interface User {
  email: string
  name: string
  role: Role
  active: boolean
  createdAt: number
  createdBy: string
  lastSeenAt: number | null
}

interface UserRow {
  email: string
  name: string
  role: string
  active: number
  created_at: number
  created_by: string
  last_seen_at: number | null
}

const toUser = (r: UserRow): User => ({
  email: r.email,
  name: r.name,
  role: isRole(r.role) ? r.role : "staff",
  active: r.active === 1,
  createdAt: r.created_at,
  createdBy: r.created_by,
  lastSeenAt: r.last_seen_at,
})

/** Someone the app knows, signed in. */
export interface Actor {
  email: string
  role: Role
}

export const forbidden = (message = "Your role does not allow that.") =>
  new AppError(403, "FORBIDDEN", message)

/** Don't write last_seen_at on every request: once a minute is plenty. */
const SEEN_GRANULARITY = 60_000

/**
 * The signed-in person's role. Creates the owner on first sign-in: the email
 * in OWNER_EMAIL if it is set, else whoever arrives first while there are no
 * users at all. Everyone else must have been added by an owner.
 */
export async function resolveActor(
  db: D1Database,
  email: string,
  ownerEmail?: string
): Promise<Actor> {
  const address = email.toLowerCase()
  const row = await db.prepare("SELECT * FROM users WHERE email = ?").bind(address).first<UserRow>()
  if (row) {
    if (row.active !== 1) throw forbidden("Your account has been turned off. Ask the owner.")
    if (!row.last_seen_at || now() - row.last_seen_at > SEEN_GRANULARITY) {
      await db
        .prepare("UPDATE users SET last_seen_at = ? WHERE email = ?")
        .bind(now(), address)
        .run()
    }
    return { email: address, role: toUser(row).role }
  }

  const bootstrap = ownerEmail?.trim().toLowerCase()
  if (bootstrap ? bootstrap === address : true) {
    // Only while no owner exists: the conditional insert makes two first
    // sign-ins at once safe, since only one of them can win.
    const result = await db
      .prepare(
        `INSERT INTO users (email, name, role, active, created_at, created_by, last_seen_at)
         SELECT ?, '', 'owner', 1, ?, 'bootstrap', ?
         WHERE NOT EXISTS (SELECT 1 FROM users WHERE role = 'owner')`
      )
      .bind(address, now(), now())
      .run()
    if (result.meta.changes === 1) {
      await audit(db, {
        actor: address,
        action: "user.bootstrap",
        entity: "user",
        entityId: address,
        summary: `${address} became the owner (first sign-in)`,
      })
      return { email: address, role: "owner" }
    }
  }
  throw forbidden(`${address} has not been added to invoiceflare. Ask the owner to add you.`)
}

/** Throws unless `actor` may do `permission`. */
export function authorize(actor: Actor, permission: Permission): void {
  if (!can(actor.role, permission)) throw forbidden()
}

export async function listUsers(db: D1Database): Promise<Array<User>> {
  const { results } = await db
    .prepare("SELECT * FROM users ORDER BY role = 'owner' DESC, email")
    .all<UserRow>()
  return results.map(toUser)
}

async function ownerCount(db: D1Database): Promise<number> {
  const row = await db
    .prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'owner' AND active = 1")
    .first<{ n: number }>()
  return row?.n ?? 0
}

export async function saveUser(db: D1Database, input: UserInput, by: string): Promise<User> {
  const existing = await db
    .prepare("SELECT * FROM users WHERE email = ?")
    .bind(input.email)
    .first<UserRow>()
  if (existing && existing.role === "owner" && existing.active === 1) {
    const demoted = input.role !== "owner" || !input.active
    if (demoted && (await ownerCount(db)) <= 1) {
      throw new AppError(400, "INVALID", "There must always be an active owner.")
    }
  }
  const t = now()
  await db.batch([
    db
      .prepare(
        `INSERT INTO users (email, name, role, active, created_at, created_by)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (email) DO UPDATE SET name = excluded.name, role = excluded.role,
           active = excluded.active`
      )
      .bind(input.email, input.name, input.role, input.active ? 1 : 0, t, by),
    auditStatement(db, {
      actor: by,
      action: existing ? "user.update" : "user.add",
      entity: "user",
      entityId: input.email,
      summary: existing
        ? `${input.email}: ${existing.role} → ${input.role}${input.active ? "" : " (turned off)"}`
        : `Added ${input.email} as ${input.role}`,
    }),
  ])
  const row = await db
    .prepare("SELECT * FROM users WHERE email = ?")
    .bind(input.email)
    .first<UserRow>()
  return toUser(row!)
}

export async function removeUser(db: D1Database, email: string, by: string): Promise<void> {
  const row = await db.prepare("SELECT * FROM users WHERE email = ?").bind(email).first<UserRow>()
  if (!row) throw notFound("That user")
  if (email === by) throw new AppError(400, "INVALID", "You can't remove yourself.")
  if (row.role === "owner" && (await ownerCount(db)) <= 1) {
    throw new AppError(400, "INVALID", "There must always be an active owner.")
  }
  await db.batch([
    db.prepare("DELETE FROM users WHERE email = ?").bind(email),
    auditStatement(db, {
      actor: by,
      action: "user.remove",
      entity: "user",
      entityId: email,
      summary: `Removed ${email}`,
    }),
  ])
}
