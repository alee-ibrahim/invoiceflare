/**
 * The one way into the server for the UI. Every server function runs through
 * `secure`, which names the permission it needs; the Worker entry has already
 * verified the Access JWT and looked the person up, so `context.actor` is
 * always someone in the users table. test/server/functions.test.ts checks that
 * every server function goes through here.
 */
import { getRequest } from "@tanstack/react-start/server"
import { env } from "cloudflare:workers"
import { today as todayIn } from "@/lib/dates"
import type { Permission } from "@/lib/roles"
import { getBusiness } from "@/server/business"
import { AppError } from "@/server/errors"
import type { AppEnv } from "@/server/send"
import { linkOrigin } from "@/server/send"
import type { Actor } from "@/server/users"
import { authorize } from "@/server/users"

export const appEnv = env as unknown as AppEnv

export interface Call {
  actor: Actor
  by: string
  db: D1Database
  env: AppEnv
  /** Today in the business's time zone. */
  today: () => Promise<string>
  origin: () => string
}

/** Errors cross to the browser as their message only. */
export async function secure<T>(
  context: { actor?: Actor } | undefined,
  permission: Permission,
  fn: (call: Call) => Promise<T>
): Promise<T> {
  const actor = context?.actor
  // The Worker entry always sets it; a server function reached any other way is refused.
  if (!actor) throw new Error("Not signed in.")
  try {
    authorize(actor, permission)
    let today: string | undefined
    return await fn({
      actor,
      by: actor.email,
      db: appEnv.DB,
      env: appEnv,
      today: async () => (today ??= todayIn((await getBusiness(appEnv.DB)).timeZone)),
      origin: () => linkOrigin(appEnv, new URL(getRequest().url)),
    })
  } catch (error) {
    if (error instanceof AppError) throw new Error(error.message)
    console.error(error)
    throw new Error("Something went wrong.")
  }
}
