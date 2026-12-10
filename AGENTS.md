# invoiceflare: notes for agents

Invoicing, expenses and Maldives (MIRA) GST returns on one Cloudflare Worker: D1 for data, R2
for the logo and attachments, Cloudflare Access for sign-in. README.md covers what it does and how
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
- **Products and projects** (`src/server/products.ts`, `src/server/projects.ts`): a line keeps
  its own text and only points at its product (`product_id`, dropped if it is not the
  business's). A project's figures come from `projectFigures` alone: balance = payments received
  − expenses (incl. GST), outstanding apart, profit as in Profit and loss. They are shown only
  with `reports.read`. Credit notes follow their invoice's project. docs/invoice-ninja.md maps
  an Invoice Ninja import onto these tables.

## Businesses

- **One install, many businesses.** Every business-owned table has `business_id`. Server modules
  take a `Scope` (`{ db, bid }`) and every query filters by it; records are looked up by id
  _and_ business, so another business's id is simply "not found". Never write a query on a
  business table without `business_id`.
- The business comes from the URL (`/b/<slug>/...`) and reaches the server as the slug in each
  server function's input; `secure()` turns it into a membership check and a `Scope`. Never
  take a business id from the client.
- A business's own hostname (`<slug>.BASE_DOMAIN` or a verified `business_domains` row) serves
  that business only: `src/server/hosts.ts`, enforced in `src/server.ts` and `secure()`.
- **Access follows the members** (`src/server/access-sync.ts`): every change to who may sign
  in (members, admins, archiving, business domains) calls `syncAccess` after it is saved. It
  PUTs the full list (idempotent), never throws, and touches only its own policy; a failure is
  recorded, shown on the Members page, and repaired by the next sync or the daily cron.
- Admins (users.is_admin) manage businesses (`secureInstall`), but see a business's data only
  through a membership.

## Server rules

- **Every server function goes through `secure(context, business, permission, …)`** (or
  `secureInstall` for install-level calls) in `src/functions/core.ts`, with a permission from
  `src/lib/roles.ts`. test/server/roles.test.ts
  fails if one doesn't. Permissions are checked against the actor's `level`: the role, or
  `quotes` for a quotes-only staff membership (`memberships.quotes_only`). That level has only
  `app.read`, `quotes.read`, `quotes.write` and `customers.create`; anything reading other records
  needs `records.read`, and a function that takes a document id checks its kind
  (`authorizeDocumentRead`, `authorizeWrite`). test/server/quotes-only.test.ts lists every
  function the level can reach. Non-function routes (`/b/<slug>/_pdf`, `_attachment(s)`, `_logo`, `_statement`,
  `_export`) check membership and their own permission in `src/server/routes.ts`.
- **Access authenticates; memberships authorize.** `src/server/auth.ts` verifies the Access
  JWT (fail closed; per-hostname team and AUD for businesses' own domains); `resolvePerson` and
  `resolveActor` in `src/server/users.ts` find the person and their role in the business. The
  first person in (or `OWNER_EMAIL`) becomes an admin; nobody else gets in until added.
- `src/server.ts` refuses cross-site requests on its own (`Origin`, `Sec-Fetch-Site`, and the
  `x-tsr-serverfn` header). Keep that, whatever the framework does.
- **Public links** (`/s/<token>`) are the only unauthenticated paths: 32-character random
  tokens, issued documents only, revocable.
- **Uploaded files are hostile**: attachments (`src/server/attachments.ts`, receipts included)
  are typed by sniffing their bytes, capped at 20 MB, and served with a sandbox CSP and
  `nosniff`. They are members-only; the public link shows one only when `in_share` is set.
  Deleting a record deletes its attachments (`attachmentsCleanup` in the same batch).
- **Every write adds an audit row**, in the same `db.batch` where it can (`auditStatement`).
- D1 migrations run before the new Worker deploys, so once deployed they must be additive.
- The daily cron backs the database up to R2 (`src/server/backup.ts`) before it does anything
  else; `scripts/restore.ts` turns a backup back into SQL. A new table needs a place in
  `RESTORE_ORDER`.
- Email goes through `src/server/email.ts` (Cloudflare Email Service binding with Resend as
  fallback, Resend, or the business's own SMTP account via `src/server/smtp.ts`) and every
  attempt is written to `email_log`. The provider is `businesses.email_method` when set
  (migration 0010; `email_provider` keeps its old CHECK). SMTP passwords are stored only
  encrypted (`src/server/secrets.ts`, EMAIL_SECRETS_KEY) and never returned to the browser.

## UI rules

- **`src/components/ui/` is shadcn registry output, byte for byte** (and `src/hooks/use-mobile.ts`).
  Never edit them: add components with `pnpm dlx shadcn@<version> add <name>` and compose them
  elsewhere. Style is `base-nova` (Base UI: `render={...}`, not `asChild`).
- **Nothing scrolls sideways**, 320 px to 3840 px. Tables go through
  `src/components/data-table.tsx`: a fixed-layout table when its _container_ is wide enough
  (`wideAt`, a container query), cards below that.
- **Touch**: controls are at least 44 px and inputs 16 px on coarse pointers, from a layer in
  `src/styles.css`, not by editing registry components.
- **Compact on phones**: below 640 px body text is 14 px and cards pad 12 px (a layer in
  `src/styles.css`); page titles are `text-lg`. Stat tiles go through `StatGrid`/`StatCard`
  (`src/components/stat.tsx`, two to a row on phones) and tab lists through `TabStrip`
  (`src/components/tab-strip.tsx`: one row that scrolls inside itself, never wraps).
- **Layout check**: `pnpm test:layout` (Playwright, CI job "Phone layout") opens every page at
  360 and 412 px against the seed and fails on sideways scroll or overlapping controls.
- **Theme**: light, dark or system; the `dark` class on `<html>` is the only switch.
- App chrome is English and LTR.

## Local development

`cp .dev.vars.sample .dev.vars`, `pnpm db:migrate:local`, `pnpm db:seed:local` (two fictional
businesses), `pnpm dev`. http://palm.localhost:3000 tries a business hostname. `DEV_ACCESS_EMAIL` stands in for Access on localhost only. Never commit
real customer data: seed and test data must be made up.

<!--VITE PLUS START-->

# Using Vite+, the Unified Toolchain for the Web

This project is using Vite+, a unified toolchain built on top of Vite, Rolldown, Vitest, tsdown, Oxlint, Oxfmt, and Vite Task. Vite+ wraps runtime management, package management, and frontend tooling in a single global CLI called `vp`. Vite+ is distinct from Vite, and it invokes Vite through `vp dev` and `vp build`. Run `vp help` to print a list of commands and `vp <command> --help` for information about a specific command.

Docs are local at `node_modules/vite-plus/docs` or online at https://viteplus.dev/guide/.

## Review Checklist

- [ ] Run `vp install` after pulling remote changes and before getting started.
- [ ] Run `vp check` and `vp test` to format, lint, type check and test changes.

<!--VITE PLUS END-->
