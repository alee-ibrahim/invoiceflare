/**
 * Who is calling the console host. Cloudflare Access authenticates at the
 * edge; the Worker still verifies the signed JWT itself rather than trusting
 * that Access ran. Access policy decides who may sign in, so every person who
 * gets through may do anything.
 */
import type { JWTPayload, JWTVerifyGetKey } from "jose"
import { createRemoteJWKSet, jwtVerify } from "jose"
import { AppError } from "./errors"
import { setting } from "./settings"

export interface Identity {
  email: string
}

const ASSERTION_HEADER = "Cf-Access-Jwt-Assertion"
const ASSERTION_COOKIE = "CF_Authorization"
const MAX_ASSERTION_BYTES = 8192

const unauthenticated = (message: string) => new AppError(401, "UNAUTHENTICATED", message)

function readAssertion(request: Request): string | null {
  const header = request.headers.get(ASSERTION_HEADER)
  if (header) return header
  const cookies = request.headers.get("Cookie") ?? ""
  for (const part of cookies.split(";")) {
    const [name, ...rest] = part.trim().split("=")
    if (name === ASSERTION_COOKIE) return rest.join("=")
  }
  return null
}

/** One remote key set per team, kept for the life of the isolate. */
const keySets = new Map<string, JWTVerifyGetKey>()

function teamKeys(team: string): JWTVerifyGetKey {
  let keys = keySets.get(team)
  if (!keys) {
    // jose matches keys by `kid`, refetches on an unknown `kid` at most every
    // 30 s, and keeps a fetched set for 10 min.
    keys = createRemoteJWKSet(new URL(`https://${team}.cloudflareaccess.com/cdn-cgi/access/certs`))
    keySets.set(team, keys)
  }
  return keys
}

export interface AuthEnv {
  ACCESS_TEAM?: string
  ACCESS_AUD?: string
  DEV_ACCESS_EMAIL?: string
}

export function isLocalHostname(hostname: string): boolean {
  return hostname === "localhost" || hostname.endsWith(".localhost") || hostname === "127.0.0.1"
}

export async function verifyAccessJwt(
  token: string,
  opts: { team: string; aud: string | Array<string>; keys?: JWTVerifyGetKey }
): Promise<JWTPayload> {
  const { payload } = await jwtVerify(token, opts.keys ?? teamKeys(opts.team), {
    issuer: `https://${opts.team}.cloudflareaccess.com`,
    audience: opts.aud,
    // Access signs with RS256. Never take the algorithm from the token.
    algorithms: ["RS256"],
    requiredClaims: ["exp"],
  })
  return payload
}

/**
 * `access` overrides the Worker's ACCESS_TEAM and ACCESS_AUD for a hostname
 * with its own Access application (a business's custom domain). ACCESS_AUD may
 * list several tags, comma-separated: one per Access application in front of
 * the Worker on the team's own zones.
 */
export async function authenticate(
  request: Request,
  env: AuthEnv,
  keys?: JWTVerifyGetKey,
  access?: { team: string | null; aud: string | null }
): Promise<Identity> {
  const devEmail = env.DEV_ACCESS_EMAIL?.trim()
  if (devEmail && isLocalHostname(new URL(request.url).hostname)) {
    return { email: devEmail.toLowerCase() }
  }

  const team = access?.team?.trim() || setting(env, "ACCESS_TEAM")
  const aud = (access?.aud?.trim() || setting(env, "ACCESS_AUD"))
    .split(",")
    .map((a) => a.trim())
    .filter(Boolean)
  if (!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i.test(team) || aud.length === 0) {
    // Fail closed: without both, no token can be checked.
    throw new AppError(
      500,
      "MISCONFIGURED",
      "ACCESS_TEAM and ACCESS_AUD must be set on the Worker."
    )
  }

  const token = readAssertion(request)
  if (!token) throw unauthenticated("No Cloudflare Access credential on the request.")
  if (token.length > MAX_ASSERTION_BYTES) {
    throw unauthenticated("The Access credential is too large.")
  }

  let claims: JWTPayload
  try {
    claims = await verifyAccessJwt(token, { team, aud, keys })
  } catch {
    throw unauthenticated("The Access credential is invalid or has expired.")
  }

  // People only: a service token has an empty `sub` and no email.
  const email = typeof claims.email === "string" ? claims.email.trim() : ""
  const sub = typeof claims.sub === "string" ? claims.sub : ""
  if (email && sub) return { email: email.toLowerCase() }
  throw unauthenticated("The Access credential does not identify a person.")
}
