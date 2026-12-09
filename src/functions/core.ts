/**
 * The one way into the server for the UI. The Worker entry has already
 * verified the Access JWT and found the person in the users table
 * (`context.person`). Then:
 *
 *   - `secure(context, business, permission, fn)` for everything inside a
 *     business. `business` is the slug from the page's URL; it is only a name:
 *     the person's membership of that business is looked up here, on every
 *     call, and the role it gives must allow `permission`. Every query then
 *     runs in that business's scope (`call.s`).
 *   - `secureInstall(context, fn)` for what isn't one business's: the
 *     person's own businesses, and (with `admin`) managing businesses.
 *
 * test/server/roles.test.ts checks that every server function goes through
 * one of these.
 */
import { getRequest } from "@tanstack/react-start/server"
import { env } from "cloudflare:workers"
import { today as todayIn } from "@/lib/dates"
import type { Permission } from "@/lib/roles"
import { businessBySlug, getBusiness } from "@/server/business"
import type { Scope } from "@/server/db"
import { AppError, notFound } from "@/server/errors"
import type { AppEnv } from "@/server/send"
import { assertHostBusiness, businessOrigin } from "@/server/hosts"
import type { Actor, Person } from "@/server/users"
import { authorize, requireAdmin, resolveActor } from "@/server/users"

export const appEnv = env as unknown as AppEnv

export interface Call {
  actor: Actor
  by: string
  /** This business's data. */
  s: Scope
  env: AppEnv
  /** Today in the business's time zone. */
  today: () => Promise<string>
  /** Where this business's public links point (its own hostname when it has one). */
  origin: () => Promise<string>
}

/** Errors cross to the browser as their message only. */
async function guarded<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (error) {
    if (error instanceof AppError) throw new Error(error.message)
    console.error(error)
    throw new Error("Something went wrong.")
  }
}

type Context = { person?: Person; hostBid?: string | null } | undefined

function personOf(context: Context): Person {
  const person = context?.person
  // The Worker entry always sets it; a server function reached any other way is refused.
  if (!person) throw new Error("Not signed in.")
  return person
}

export function secure<T>(
  context: Context,
  business: string,
  permission: Permission,
  fn: (call: Call) => Promise<T>
): Promise<T> {
  const person = personOf(context)
  return guarded(async () => {
    const found = await businessBySlug(appEnv.DB, business)
    if (!found) throw notFound("That business")
    // On a business's own hostname, no other business can be reached.
    assertHostBusiness(context?.hostBid, found.id)
    const actor = await resolveActor(appEnv.DB, person, found.id)
    authorize(actor, permission)
    const s: Scope = { db: appEnv.DB, bid: found.id }
    let today: string | undefined
    return fn({
      actor,
      by: actor.email,
      s,
      env: appEnv,
      today: async () => (today ??= todayIn((await getBusiness(s)).timeZone)),
      origin: () => businessOrigin(appEnv.DB, appEnv, found.id, new URL(getRequest().url)),
    })
  })
}

export function secureInstall<T>(
  context: Context,
  options: { admin: boolean },
  fn: (person: Person, db: D1Database) => Promise<T>
): Promise<T> {
  const person = personOf(context)
  return guarded(async () => {
    if (options.admin) requireAdmin(person)
    return fn(person, appEnv.DB)
  })
}
