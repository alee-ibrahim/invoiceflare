/**
 * The Worker. One script serves the app and, on the same or a separate
 * hostname, public document links:
 *
 *   CONSOLE_HOST  the app, behind Access; /s/* on it is public when there is
 *                 no separate PUBLIC_HOST
 *   PUBLIC_HOST   optional: only /s/<token> document links
 *
 * Static build files are served before this code runs (see wrangler.jsonc).
 * Everything else on the console host, every page, server function call, PDF
 * and receipt, is served only after its Access JWT has been verified here and
 * the person has been found in the users table.
 */
import { WorkerEntrypoint } from "cloudflare:workers"
import handler from "@tanstack/react-start/server-entry"
import type { Identity } from "./server/auth"
import { authenticate } from "./server/auth"
import { backupDatabase } from "./server/backup"
import { runDaily } from "./server/cron"
import { AppError, errorResponse } from "./server/errors"
import { crossSiteRefusal } from "./server/guards"
import { escapeHtml, htmlPage } from "./server/html"
import { projectFeed } from "./server/project-feed"
import type { ProjectFeed as ProjectFeedData } from "./server/project-feed"
import { handlePublic, isPublicPath } from "./server/public"
import { handleConsoleRoute } from "./server/routes"
import type { AppEnv } from "./server/send"
import { missingSettings, setting, setupPage } from "./server/settings"
import { businessBySlug } from "./server/business"
import type { HostMatch } from "./server/hosts"
import { assertHostBusiness, resolveHost } from "./server/hosts"
import type { Person } from "./server/users"
import { resolveActor, resolvePerson } from "./server/users"

export interface RequestContext {
  identity: Identity
  person: Person
  /** On a business's own hostname: that business, and no other. */
  hostBid: string | null
}

declare module "@tanstack/react-router" {
  interface Register {
    server: { requestContext: RequestContext }
  }
}

const SECURITY_HEADERS: Record<string, string> = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "same-origin",
}

function withHeaders(response: Response, headers: Record<string, string>): Response {
  const out = new Response(response.body, response)
  for (const [name, value] of Object.entries(headers)) {
    if (!out.headers.has(name)) out.headers.set(name, value)
  }
  return out
}

async function handleConsole(request: Request, env: AppEnv, host: HostMatch): Promise<Response> {
  const url = new URL(request.url)
  const hostBusiness = host.kind === "business" ? host : null

  const refusal = crossSiteRefusal(request, url)
  if (refusal) return refusal

  let identity: Identity
  let person: Person
  try {
    identity = await authenticate(
      request,
      env,
      undefined,
      hostBusiness ? { team: hostBusiness.accessTeam, aud: hostBusiness.accessAud } : undefined
    )
    person = await resolvePerson(env.DB, identity.email, setting(env, "OWNER_EMAIL"))
  } catch (error) {
    // A fresh deploy before Access is set up: say what to set, not a bare error.
    if (error instanceof AppError && error.code === "MISCONFIGURED") {
      return setupPage(missingSettings(env))
    }
    if (
      error instanceof AppError &&
      error.code === "FORBIDDEN" &&
      request.method === "GET" &&
      !url.pathname.startsWith("/_")
    ) {
      return htmlPage("No access", `<h1>No access yet</h1><p>${escapeHtml(error.message)}</p>`, 403)
    }
    return errorResponse(error)
  }

  if (hostBusiness) {
    // A business's own hostname shows that business: / goes to it, and other
    // businesses' pages are not served here at all.
    if (url.pathname === "/") return Response.redirect(new URL(`/b/${hostBusiness.slug}`, url), 302)
    const other = /^\/b\/([a-z0-9-]{1,40})(?:\/|$)/.exec(url.pathname)
    if (other && other[1] !== hostBusiness.slug) return new Response("Not found", { status: 404 })
  }

  // Files and exports of one business: /b/<slug>/_pdf/<id> and the like.
  const fileRoute = /^\/b\/([a-z0-9-]{1,40})(\/_(?!serverFn\/).*)$/.exec(url.pathname)
  if (fileRoute) {
    try {
      const business = await businessBySlug(env.DB, fileRoute[1]!)
      if (!business) return new Response("Not found", { status: 404 })
      assertHostBusiness(hostBusiness?.bid, business.id)
      const actor = await resolveActor(env.DB, person, business.id)
      const routed = await handleConsoleRoute(request, env, actor, fileRoute[2]!)
      if (routed) return routed
    } catch (error) {
      return errorResponse(error)
    }
  }

  // tsc types `context` from the Register augmentation above. Vite+'s type
  // checker resolves the start handler's copy of the router types separately
  // and misses it, so the options are typed against the handler directly.
  const options = {
    context: { identity, person, hostBid: hostBusiness?.bid ?? null },
  } as Parameters<typeof handler.fetch>[1]
  const response = await handler.fetch(request, options)
  return withHeaders(response, { ...SECURITY_HEADERS, "Cache-Control": "private, no-store" })
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    // Until the console host is set, every hostname gets the setup instructions.
    if (!setting(env, "CONSOLE_HOST")) return setupPage(missingSettings(env))

    try {
      const host = await resolveHost(env.DB, env, url.hostname)
      // Unknown hostnames (workers.dev, unverified domains) get nothing.
      if (!host) return new Response("Not found", { status: 404 })
      const hostBid = host.kind === "business" ? host.bid : null
      if (host.kind === "public") return await handlePublic(request, env, null)
      if (isPublicPath(url.pathname)) return await handlePublic(request, env, hostBid)
      return await handleConsole(request, env, host)
    } catch (error) {
      return errorResponse(error)
    }
  },

  scheduled(_controller, env, ctx) {
    ctx.waitUntil(
      // The backup first, so it holds the database as it was before the day's changes.
      backupDatabase(env.DB, env.FILES)
        .then(
          (result) => console.log("backup", result),
          (error: unknown) => console.error("backup failed", error)
        )
        .then(() => runDaily(env))
        .then(
          (report) => console.log("daily run", report),
          (error: unknown) => console.error("daily run failed", error)
        )
    )
  },
} satisfies ExportedHandler<Env>

/**
 * For other Workers on the account, over a service binding only (never the
 * internet): the figures of a project listed in SHARED_PROJECTS.
 * See src/server/project-feed.ts.
 */
export class ProjectFeed extends WorkerEntrypoint<Env> {
  async project(projectId: string): Promise<ProjectFeedData> {
    return projectFeed(this.env.DB, this.env, String(projectId))
  }
}
