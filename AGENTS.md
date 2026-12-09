# invoiceflare: notes for agents

Invoicing, expenses and Maldives (MIRA) GST returns on one Cloudflare Worker: D1 for data, R2
for the logo and receipts, Cloudflare Access for sign-in. README.md covers what it does and how
to deploy it; docs/mira.md the tax rules and their sources. This file covers the rules that are
easy to break.

## Toolchain

- Node, pnpm and Vite+ are pinned in `mise.toml`; run tools through `mise exec --` if the shell
  has not activated mise.
- Vite+ (`vp`) is the toolchain: `vp check` (oxfmt, oxlint, type-check), `vp test`, `vp build`,
  `vp dev`. There is no ESLint or Prettier. Import test APIs from `vite-plus/test`.
- Every dependency is pinned to an exact version. pnpm only: never npm or npx.
- After changing `wrangler.jsonc` or `secrets.types.env`, run `pnpm cf-typegen`. CI fails when
  `worker-configuration.d.ts` is stale.
- **No `vars` in `wrangler.jsonc`.** Deployment settings are set in the dashboard and kept by
  `keep_vars`. Read them through `src/server/settings.ts`, never `env.X` directly. Business
  settings (name, TIN, numbering, email sender) live in D1 and are edited in the app.

## Money and tax rules

- **Money is integer minor units** (laari, cents). Quantities are thousandths, rates basis
  points, exchange rates MVR per unit × 10000. Never add or multiply floats; use
  `src/lib/money.ts` (`divRound` rounds half away from zero).
- **Totals come from one place**: `computeTotals` in `src/lib/totals.ts`, used by the editor and
  the server alike. Every document also stores its MVR figures (`*_mvr`), which MIRA returns,
  balances and statements use.
- **Issued invoices and credit notes are final.** Only drafts (and open quotes) are edited;
  corrections are credit notes or voids. Numbers are taken with one `UPDATE … RETURNING`.
- **An invoice's status follows its figures** (`invoiceStatus` in `src/lib/status.ts`): call
  `refreshInvoice` after anything that changes payments or credits.
- MIRA rules (rates, periods, deadlines) live in `src/lib/mira.ts` with their sources in
  docs/mira.md. Change both together.

## Server rules

- **Every server function goes through `secure(context, permission, …)`** in
  `src/functions/core.ts`, with a permission from `src/lib/roles.ts`. test/server/roles.test.ts
  fails if one doesn't. Non-function routes (`/_pdf`, `/_receipt`, `/_logo`, `/_statement`,
  `/_export`) check their own permission in `src/server/routes.ts`.
- **Access authenticates; the users table authorizes.** `src/server/auth.ts` verifies the Access
  JWT (fail closed); `resolveActor` in `src/server/users.ts` maps the email to a role. The first
  person in (or `OWNER_EMAIL`) becomes the owner; nobody else gets in until an owner adds them.
- `src/server.ts` refuses cross-site requests on its own (`Origin`, `Sec-Fetch-Site`, and the
  `x-tsr-serverfn` header). Keep that, whatever the framework does.
- **Public links** (`/s/<token>`) are the only unauthenticated paths: 32-character random
  tokens, issued documents only, revocable.
- **Uploaded receipts are hostile**: served with a sandbox CSP and `nosniff`.
- **Every write adds an audit row**, in the same `db.batch` where it can (`auditStatement`).
- D1 migrations run before the new Worker deploys, so once deployed they must be additive.
- Email goes through `src/server/email.ts` (Cloudflare Email Service binding or Resend) and
  every attempt is written to `email_log`.

## UI rules

- **`src/components/ui/` is shadcn registry output, byte for byte** (and `src/hooks/use-mobile.ts`).
  Never edit them: add components with `pnpm dlx shadcn@<version> add <name>` and compose them
  elsewhere. Style is `base-nova` (Base UI: `render={...}`, not `asChild`).
- **Nothing scrolls sideways**, 320 px to 3840 px. Tables go through
  `src/components/data-table.tsx`: a fixed-layout table when its _container_ is wide enough
  (`wideAt`, a container query), cards below that.
- **Touch**: controls are at least 44 px and inputs 16 px on coarse pointers, from a layer in
  `src/styles.css`, not by editing registry components.
- **Theme**: light, dark or system; the `dark` class on `<html>` is the only switch.
- App chrome is English and LTR.

## Local development

`cp .dev.vars.sample .dev.vars`, `pnpm db:migrate:local`, `pnpm db:seed:local` (a fictional
business), `pnpm dev`. `DEV_ACCESS_EMAIL` stands in for Access on localhost only. Never commit
real customer data: seed and test data must be made up.

<!--VITE PLUS START-->

# Using Vite+, the Unified Toolchain for the Web

This project is using Vite+, a unified toolchain built on top of Vite, Rolldown, Vitest, tsdown, Oxlint, Oxfmt, and Vite Task. Vite+ wraps runtime management, package management, and frontend tooling in a single global CLI called `vp`. Vite+ is distinct from Vite, and it invokes Vite through `vp dev` and `vp build`. Run `vp help` to print a list of commands and `vp <command> --help` for information about a specific command.

Docs are local at `node_modules/vite-plus/docs` or online at https://viteplus.dev/guide/.

## Review Checklist

- [ ] Run `vp install` after pulling remote changes and before getting started.
- [ ] Run `vp check` and `vp test` to format, lint, type check and test changes.

<!--VITE PLUS END-->
