/**
 * Deployment settings. None of them is in wrangler.jsonc: they are set on the
 * Worker in the dashboard (Settings → Variables and Secrets), and `keep_vars`
 * stops deploys from wiping them. So any of them may be missing, and nothing
 * here trusts the generated `Env` type to say otherwise.
 *
 * Business settings (name, TIN, numbering, email sender) live in D1 and are
 * edited in the app; only what the Worker needs before anyone signs in is here.
 */
import { htmlPage } from "./html"

export const SETTING_NAMES = [
  "PUBLIC_HOST",
  "CONSOLE_HOST",
  "ACCESS_TEAM",
  "ACCESS_AUD",
  "OWNER_EMAIL",
  "BASE_DOMAIN",
  "FALLBACK_ORIGIN",
  "CF_ACCOUNT_ID",
  "CF_ACCESS_APP_IDS",
  "SHARED_PROJECTS",
] as const

export type SettingName = (typeof SETTING_NAMES)[number]
export type SettingsEnv = Partial<Record<SettingName, string>>

export function setting(env: SettingsEnv, name: SettingName): string {
  return (env[name] ?? "").trim()
}

const TEAM_PATTERN = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i

/** The settings that must be set before the app can serve anyone, in setup order. */
export function missingSettings(env: SettingsEnv): Array<SettingName> {
  const missing: Array<SettingName> = []
  if (!setting(env, "CONSOLE_HOST")) missing.push("CONSOLE_HOST")
  if (!TEAM_PATTERN.test(setting(env, "ACCESS_TEAM"))) missing.push("ACCESS_TEAM")
  if (!setting(env, "ACCESS_AUD")) missing.push("ACCESS_AUD")
  return missing
}

/** Where public links point: PUBLIC_HOST, or the console host when there is no separate one. */
export function publicHost(env: SettingsEnv): string {
  return setting(env, "PUBLIC_HOST") || setting(env, "CONSOLE_HOST")
}

const DESCRIPTIONS: Record<SettingName, string> = {
  CONSOLE_HOST: "the hostname of the app, e.g. <code>invoices.example.com</code>. Behind Access.",
  PUBLIC_HOST:
    "optional: a separate hostname for public document links, e.g. <code>bills.example.com</code>. Not behind Access.",
  ACCESS_TEAM:
    "your Zero Trust team name, the <code>&lt;team&gt;</code> in <code>&lt;team&gt;.cloudflareaccess.com</code>.",
  ACCESS_AUD:
    "the <b>Application Audience (AUD) tag</b> of the Access application in front of <code>CONSOLE_HOST</code>.",
  OWNER_EMAIL:
    "optional: the email that becomes an admin on first sign-in. Without it, the first person through Access does.",
  BASE_DOMAIN:
    "optional: a domain whose subdomains are businesses, e.g. <code>bills.example.com</code> for <code>palm.bills.example.com</code>.",
  FALLBACK_ORIGIN:
    "optional: the Cloudflare for SaaS fallback origin that customers' own domains point a CNAME at.",
  CF_ACCOUNT_ID:
    "optional: the Cloudflare account id, for keeping Access in step with members (with the <code>CF_ACCESS_API_TOKEN</code> secret).",
  CF_ACCESS_APP_IDS:
    "optional: more Access application ids (comma-separated) to attach the managed members policy to.",
  SHARED_PROJECTS:
    "optional: project ids (comma-separated) that Workers bound to the <code>ProjectFeed</code> entrypoint may read.",
}

/**
 * What a fresh deploy answers until it is configured. It names only settings
 * that are missing, never a value, so it is safe to show to anyone.
 */
export function setupPage(missing: ReadonlyArray<SettingName>): Response {
  const items = missing.map((name) => `<li><code>${name}</code>: ${DESCRIPTIONS[name]}</li>`)
  return htmlPage(
    "invoiceflare: almost there",
    `<h1>invoiceflare is deployed, but not set up yet</h1>
<p>In the Cloudflare dashboard, open this Worker's <b>Settings → Variables and Secrets</b> and add:</p>
<ul>${items.join("")}</ul>
<p>(Or from a terminal: <code>npx wrangler secret bulk --name invoiceflare</code>, with <code>NAME=value</code> lines on stdin.) Then attach the hostname under <b>Settings → Domains &amp; Routes</b>, and put
<code>CONSOLE_HOST</code> behind a Cloudflare Access application. Changes apply within seconds,
and redeploys keep them.</p>`,
    503
  )
}
