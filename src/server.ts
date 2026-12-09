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
import handler from "@tanstack/react-start/server-entry"
import type { Identity } from "./server/auth"
import { authenticate } from "./server/auth"
import { runDaily } from "./server/cron"
import { AppError, errorResponse } from "./server/errors"
import { crossSiteRefusal } from "./server/guards"
import { escapeHtml, htmlPage } from "./server/html"
import { handlePublic, isPublicPath } from "./server/public"
import { handleConsoleRoute } from "./server/routes"
import type { AppEnv } from "./server/send"
import { missingSettings, setting, setupPage } from "./server/settings"
import type { Actor } from "./server/users"
import { resolveActor } from "./server/users"

export interface RequestContext {
  identity: Identity
  actor: Actor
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

async function handleConsole(request: Request, env: AppEnv): Promise<Response> {
  const url = new URL(request.url)

  const refusal = crossSiteRefusal(request, url)
  if (refusal) return refusal

  let identity: Identity
  let actor: Actor
  try {
    identity = await authenticate(request, env)
    actor = await resolveActor(env.DB, identity.email, setting(env, "OWNER_EMAIL"))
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

  const routed = await handleConsoleRoute(request, env, actor)
  if (routed) return routed

  // tsc types `context` from the Register augmentation above. Vite+'s type
  // checker resolves the start handler's copy of the router types separately
  // and misses it, so the options are typed against the handler directly.
  const options = { context: { identity, actor } } as Parameters<typeof handler.fetch>[1]
  const response = await handler.fetch(request, options)
  return withHeaders(response, { ...SECURITY_HEADERS, "Cache-Control": "private, no-store" })
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    const hostname = url.hostname.toLowerCase()
    const consoleHost = setting(env, "CONSOLE_HOST").toLowerCase()
    const publicHost = setting(env, "PUBLIC_HOST").toLowerCase()
    // Until the console host is set, every hostname gets the setup instructions.
    if (!consoleHost) return setupPage(missingSettings(env))

    try {
      if (publicHost && hostname === publicHost && hostname !== consoleHost) {
        return await handlePublic(request, env)
      }
      if (hostname === consoleHost) {
        if (isPublicPath(url.pathname)) return await handlePublic(request, env)
        return await handleConsole(request, env)
      }
    } catch (error) {
      return errorResponse(error)
    }
    return new Response("Not found", { status: 404 })
  },

  scheduled(_controller, env, ctx) {
    ctx.waitUntil(
      runDaily(env).then(
        (report) => console.log("daily run", report),
        (error: unknown) => console.error("daily run failed", error)
      )
    )
  },
} satisfies ExportedHandler<Env>
