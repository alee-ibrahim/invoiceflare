<div align="center">

# invoiceflare

### Quotes, tax invoices, expenses and Maldives (MIRA) GST returns for one business or many, on one Cloudflare Worker.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/alee-ibrahim/invoiceflare)

[![CI](https://github.com/alee-ibrahim/invoiceflare/actions/workflows/ci.yml/badge.svg)](https://github.com/alee-ibrahim/invoiceflare/actions/workflows/ci.yml)
![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers%20%2B%20D1%20%2B%20R2-F38020?logo=cloudflare&logoColor=white)
![Access](https://img.shields.io/badge/auth-Cloudflare%20Access-F38020?logo=cloudflare&logoColor=white)
![MIRA](https://img.shields.io/badge/MIRA-GST%208%25%20%C2%B7%2017%25-0B7A75)
![TanStack Start](https://img.shields.io/badge/TanStack-Start%20%C2%B7%20Router%20%C2%B7%20Table-FF4154?logo=reactquery&logoColor=white)
![Vite+](https://img.shields.io/badge/Vite%2B-vp-646CFF?logo=vite&logoColor=white)
![TypeScript 7](https://img.shields.io/badge/TypeScript-7-3178C6?logo=typescript&logoColor=white)

**[Features](#-features)** · **[How it works](#-how-it-works)** · **[Deploy](#-deploy)** ·
**[Businesses](#-businesses-and-hostnames)** · **[Email](#-email)** · **[MIRA](#-mira-gst)** · **[Backups](#-backups)** · **[Security](#-security-model)** · **[Develop](#-develop)**

<br>

<img src=".github/assets/screenshots/dashboard-light.png" alt="The dashboard: owed, overdue, sales this month and GST so far, a twelve-month sales and expenses chart, and recent invoices" width="900">

</div>

---

## ✨ Features

|                                |                                                                                                                                                                                                                                                          |
| :----------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 🧾 **Tax invoices and quotes** | Line items with unit, quantity and rate; GST per document or per line, at 8%, 17%, zero-rated, exempt or out of scope. One click turns an accepted quote into an invoice.                                                                                |
| 📄 **Clean PDFs**              | "TAX INVOICE", "QUOTATION", "CREDIT NOTE" and statements, drawn in the Worker. Supplier and customer TIN, GST breakdown by rate, MVR figures for USD documents, your bank accounts. Per-business design: logo size, name on or off, accent colour.       |
| 💵 **MVR and USD**             | Each document keeps its own exchange rate; balances, statements and returns use the MVR figures.                                                                                                                                                         |
| 💳 **Payments and credits**    | Partial payments with method, bank and reference; credit notes against invoices; statuses (sent, partly paid, paid, overdue, void) follow the figures.                                                                                                   |
| 👥 **Customers**               | TIN, address, several contacts each ticked for invoices, quotes, statements or reminders. Balance, and a classic statement of account (date, bill no, amount, settled, balance).                                                                         |
| 🧮 **Expenses**                | Supplier, category, input GST, and a receipt photo straight from the phone camera, kept in R2.                                                                                                                                                           |
| 🔁 **Recurring**               | Invoices, quotes and expenses on a schedule (weekly to yearly): drafts, or issued and emailed. Overdue reminders and quote expiry, all from one daily cron.                                                                                              |
| 🏛️ **MIRA GST**                | The period's return (MIRA 205 / 206 lines: supplies by type, output tax, input tax, net payable), filing deadline, and MIRA's Input and Output Tax Statements as Excel files in MIRA's layout, income-tax summary.                                       |
| 📦 **Products**                | A product list per business: name, unit (bundle, roll, bag…), code, default rate and GST. Pick one on any line; the line stays editable. Build the list from past invoice lines in one go.                                                               |
| 🗂️ **Projects**                | Put invoices, quotes and expenses in a project (one by one or ticked in bulk). Its page shows invoiced, received, outstanding, expenses, the balance (received − expenses) and profit, by date range, with an Excel or CSV export.                       |
| 📊 **Reports**                 | Dashboard, profit and loss, receivables aging, sales by customer and by item, expenses by category, cash in and out.                                                                                                                                     |
| ✉️ **Email or link**           | Send with the PDF attached and a public link, through Cloudflare Email Service or Resend. Every send is logged on the document. Or just share the link: it opens the document itself, laid out like the PDF.                                             |
| 📎 **Attachments**             | Cheque photos and transfer slips on payments, signed copies on invoices, quotes and credit notes, receipts on expenses, contracts and POs on customers. Photos (camera too) or PDFs up to 20 MB, kept in R2, members only unless shared with a document. |
| 📥 **Import**                  | Customers, invoices, quotes and payments from CSV or XLSX, checked row by row before anything is written.                                                                                                                                                |
| 🏢 **Many businesses**         | One install, any number of businesses, each with its own members and roles, settings, TIN, numbering, bank accounts, email sender and MIRA returns. Each can have its own hostname.                                                                      |
| 🔐 **Roles and audit**         | Owner, accountant, staff, per business, enforced by the server on every call. Every change goes in the business's audit log.                                                                                                                             |
| 📱 **Any screen**              | Phone to ultrawide, light, dark or system. Tables become cards when there isn't room; 44 px touch targets.                                                                                                                                               |

<table>
  <tr>
    <td width="66%"><img src=".github/assets/screenshots/invoice-dark.png" alt="An overdue USD tax invoice in dark mode, with its MVR equivalent, balance and payment"></td>
    <td width="34%"><img src=".github/assets/screenshots/mobile-dashboard-dark.png" alt="The dashboard on a phone in dark mode"></td>
  </tr>
  <tr>
    <td width="66%"><img src=".github/assets/screenshots/mira-light.png" alt="The MIRA 206 return of a tourism-sector business for a month: supplies at 17%, output tax, input tax and net payable"></td>
    <td width="34%"><img src=".github/assets/screenshots/mobile-expenses-light.png" alt="Expenses on a phone, as cards"></td>
  </tr>
  <tr>
    <td colspan="2"><img src=".github/assets/screenshots/businesses-light.png" alt="The admin page: two businesses with their owners, hostnames and the install log"></td>
  </tr>
  <tr>
    <td width="66%"><img src=".github/assets/screenshots/editor-light.png" alt="The invoice editor with live totals"></td>
    <td width="34%"><img src=".github/assets/screenshots/invoice-pdf.png" alt="A tax invoice PDF"></td>
  </tr>
</table>

## 🧭 How it works

```mermaid
flowchart LR
    you([You and your staff]) -->|SSO| A[Cloudflare Access<br/>CONSOLE_HOST]
    A -->|signed JWT| C
    customers([Customers]) -->|/s/token| P
    customers -.->|email with PDF + link| mail

    subgraph W [One Worker]
      direction TB
      C[App<br/>verifies the JWT, looks up the role]
      P[Public links<br/>issued documents only]
      C --> UI[TanStack Start UI<br/>+ server functions]
      cron[[Daily cron 06:07 MVT<br/>recurring · overdue · reminders]]
    end

    UI --> D1[(D1<br/>documents, customers,<br/>payments, expenses, audit)]
    UI --> R2[(R2<br/>logo, attachments)]
    P --> D1
    UI --> mail[Cloudflare Email Service<br/>or Resend]
    cron --> D1
    cron --> mail
```

- **One script, many businesses.** The app sits behind Access on `CONSOLE_HOST`, each business
  at `/b/<slug>`. A business can also have its own hostname (`<slug>.BASE_DOMAIN`, or its own
  domain), which shows that business and no other. Public document links (`/s/<token>`) are
  served with an Access bypass for that path, or on a separate `PUBLIC_HOST`.
- **Every query is scoped to one business.** The server looks up the person's membership of the
  business named in the URL on every call, and every read and write carries that business's id.
- **PDFs are drawn on demand** with [pdf-lib](https://pdf-lib.js.org) in the Worker: no browser,
  no stored copies to go stale. R2 holds only your logo and the files attached to records.
- **Money is integers.** Laari and cents, quantities in thousandths, rates in basis points, one
  totals function shared by the editor and the server. GST rounds half away from zero.

## 🚀 Deploy

### 1. Deploy

**With the button:**

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/alee-ibrahim/invoiceflare)

It copies this repository to your GitHub account, creates the D1 database and R2 bucket, applies
the migrations and deploys the Worker. It asks for nothing: settings come in step 4.

<details>
<summary><b>Or by hand</b></summary>

You need [mise](https://mise.jdx.dev); everything else is pinned in the repository.

```bash
mise install          # Node, pnpm and Vite+, at the versions in mise.toml
pnpm install
pnpm exec wrangler login
pnpm run deploy       # builds, applies D1 migrations, then deploys
```

</details>

Until it is set up, every hostname answers with a page that lists what is still missing.

### 2. Attach a hostname

**Workers & Pages → invoiceflare → Settings → Domains & Routes → Add → Custom domain**, say
`invoices.example.com`. Requests to any other hostname, `workers.dev` included, get a 404.

### 3. Put it behind Cloudflare Access

**Zero Trust → Access controls → Applications → Add an application → Self-hosted**, with that
hostname and an empty path, and a policy that allows you and your staff.

Then add a **second** self-hosted application on the same hostname with the path `s/`, one
policy, action **Bypass**, include **Everyone**: that keeps public document links open. (Or use a
separate `PUBLIC_HOST` for them, not behind Access.) Add the paths `pwa/` and `sw.js` to that
bypass application too: they hold only the install files (manifest, icons, offline page and service
worker), and a phone fetching them without a session should not be sent to the sign-in page.

The first application's **Session Duration** is how long a sign-in lasts; it is the only session
there is (the Worker checks the Access token's own expiry). A month (`720h`) suits an installed app.

Note the first application's **Audience (AUD) tag** and your **team name** (**Zero Trust →
Settings**). Neither is a secret.

### 4. Set the variables

```bash
npx wrangler login
npx wrangler secret bulk --name invoiceflare <<'EOF'
CONSOLE_HOST=invoices.example.com
ACCESS_TEAM=your-team
ACCESS_AUD=your-access-aud-tag
OWNER_EMAIL=you@example.com
EOF
```

| Variable                                                    | What it is                                                                                                       |
| :---------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------- |
| `CONSOLE_HOST`                                              | The app's hostname.                                                                                              |
| `ACCESS_TEAM`                                               | Your Zero Trust team name, the `<team>` in `<team>.cloudflareaccess.com`.                                        |
| `ACCESS_AUD`                                                | The Access application's Audience (AUD) tag; several, comma-separated, for more Access applications.             |
| `OWNER_EMAIL`                                               | Optional. Who becomes the install's admin on first sign-in. Without it, the first person through Access does.    |
| `BASE_DOMAIN`                                               | Optional. Gives every business `<slug>.BASE_DOMAIN`; see [Businesses and hostnames](#-businesses-and-hostnames). |
| `FALLBACK_ORIGIN`                                           | Optional. Your Cloudflare for SaaS fallback origin, shown to businesses adding their own domain.                 |
| `PUBLIC_HOST`                                               | Optional. A separate hostname for public document links.                                                         |
| `RESEND_API_KEY`                                            | Optional. Only if you send email through Resend (a secret).                                                      |
| `EMAIL_SECRETS_KEY`                                         | Optional. A long random secret that encrypts businesses' SMTP passwords; needed for the SMTP provider.           |
| `CF_ACCOUNT_ID`, `CF_ACCESS_API_TOKEN`, `CF_ACCESS_APP_IDS` | Optional. Keep Access in step with the members; see [below](#keep-access-in-step-with-the-members).              |

`SHARED_PROJECTS` (optional) lists project ids, comma-separated, that another Worker on the same
account may read over a service binding to the `ProjectFeed` entrypoint
(`{ "binding": "INVOICEFLARE", "service": "invoiceflare", "entrypoint": "ProjectFeed" }`, then
`await env.INVOICEFLARE.project(id)`): the project with its figures, invoices, payments, expenses
and months, amounts in minor units. A service binding is never reachable from the internet, and
projects not listed answer "not found".

Deploys never touch them (`keep_vars`, and no `vars` block in `wrangler.jsonc`). Until
`ACCESS_TEAM` and `ACCESS_AUD` are set, the app lets no one in.

### Keep Access in step with the members

Optional, and recommended: with an API token, the app keeps Cloudflare Access itself up to date,
so adding someone in **Members** lets them through Access, and removing them (from every
business) shuts them out at Access too. Without it, the Members page says **Access not
synced** and you add each email to your Access policy by hand.

The app owns one **reusable Access policy**, `invoiceflare members (managed)`, action
**Allow**, whose include list is every member of every (unarchived) business, every install
admin and `OWNER_EMAIL`, which is never removed. After each member add, role change or removal,
admin change, business archive and domain change, it computes the whole list and puts it, so
every sync is complete and repeating one changes nothing. It attaches the policy to:

- the Access applications whose AUD is in `ACCESS_AUD`;
- a verified business domain's own Access application (the AUD entered in its domain settings);
- any application listed in `CF_ACCESS_APP_IDS` (comma-separated ids).

It edits no other policy, never removes a policy from an application, and never changes an
application with a **Bypass** policy (the public-links one), whatever `CF_ACCESS_APP_IDS` says.

**Token.** **My Profile → API Tokens → Create Token → Create Custom Token** (or, for a token
owned by the account, **Manage Account → Account API Tokens**):

| Setting               | Value                                                                 |
| :-------------------- | :-------------------------------------------------------------------- |
| Permissions           | **Account** · **Access: Apps and Policies** · **Edit** (nothing else) |
| Account resources     | **Include** · your account only                                       |
| Client IP filter, TTL | Optional                                                              |

Set it, and the account id (from the dashboard's account home), on the Worker. The token is a
secret, so give it on stdin, never as an argument:

```bash
npx wrangler secret put CF_ACCESS_API_TOKEN --name invoiceflare   # paste, Enter
printf 'CF_ACCOUNT_ID=%s\n' your-account-id | npx wrangler secret bulk --name invoiceflare
```

The first sync (the next member change, **Retry** on the Members page, or the daily run at
01:07 UTC) creates the policy and attaches it. Then, in **Zero Trust → Access controls →
Applications**, remove the application's other Allow policy (the one you made in step 3), so
the managed policy is the only one letting people in; otherwise someone removed in the app
still gets through that one.

**Failures.** The member change is saved whatever Cloudflare answers. A failed sync is written
to the audit log, the Members page shows **Sync failed** against anyone Access may not have
yet, with **Retry**, and the daily run syncs again before anything else.

### 5. Sign in and set up

Open the app and sign in: you become the install's admin (or `OWNER_EMAIL` does). On
**Businesses**, create your business; you can be its owner. Then, in the business, **Settings**
takes your name, address, TIN, logo, bank accounts (BML, MIB…), GST sector and filing period,
document numbering and email sender; **Members** takes your accountant and staff, by the email
they sign in to Access with. One business is all most people need: the switcher stays out of the
way until there is a second.

## 🏢 Businesses and hostnames

Admins create businesses and add their first owner on **Businesses**. Owners manage everything
inside their business, including its members. Admins see a business's data only if they are
members of it.

Every business is at `https://CONSOLE_HOST/b/<slug>`. It can also have hostnames of its own,
served by the same Worker; a business hostname reaches that business only (other businesses'
pages, files and links answer 404, and server calls for another business are refused), and the
business's public links and emails use it.

**Subdomains, for every business at once.** Set `BASE_DOMAIN=bills.example.com`, then:

1. DNS: a proxied wildcard record `*.bills.example.com` (any target, e.g. `AAAA 100::`).
2. Worker route: `*.bills.example.com/*` on the invoiceflare Worker (in `wrangler.jsonc`, see the
   commented example, or **Settings → Domains & Routes → Add route**).
3. Access: a self-hosted application for `*.bills.example.com` (plus a Bypass one for
   `*.bills.example.com/s/`). Add its AUD to `ACCESS_AUD`, comma-separated.

`palm.bills.example.com` is then Palm Thatch Trading's, as soon as the business exists.

**A business's own domain.** On **Businesses → Domains**, add e.g. `billing.palmthatch.mv`:

- Its zone is on your account: add it to the Worker as a custom domain, and to an Access
  application (the same one, or its own).
- It is someone else's zone: use [Cloudflare for SaaS](https://developers.cloudflare.com/cloudflare-for-platforms/cloudflare-for-saas/):
  set `FALLBACK_ORIGIN`, add the hostname under **SSL/TLS → Custom Hostnames**, and have them
  create the CNAME the dialog shows. Put it behind its own Access application, and enter that
  application's team and AUD with the domain, so the Worker checks its JWTs against them.

Mark it **verified** once DNS, the certificate and Access are in place; until then it gets a 404.
Mark one domain **primary** to make it the business's link and email host.

## ✉️ Email

Choose the provider in **Settings → Email**, with a From name, a From address and a Reply-To
(your Gmail, say, so replies reach you). Recipients default to the customer's contacts ticked
for that kind of document; Cc is editable on every send. Every attempt is logged on the document.

**Cloudflare Email Service (default).** `wrangler.jsonc` already binds it as `EMAIL`.

1. **Compute → Email Service → Email Sending → Onboard Domain**, and pick a domain on your
   account. Cloudflare adds the SPF and DKIM records on `cf-bounce.<domain>` and a DMARC record
   if you have none. Allow 5–15 minutes, then check **Email Sending → Settings → DNS records**.
2. Use a From address on that domain, e.g. `billing@yourdomain.mv`.
3. Sending to any recipient needs **Workers Paid** (3,000 emails a month included). On Workers
   Free you can only send to verified addresses. Sending is in public beta.

**Resend.** Verify your domain in Resend, then `npx wrangler secret put RESEND_API_KEY --name
invoiceflare`, and choose Resend in Settings.

With `RESEND_API_KEY` set, Resend is also the fallback when Email Service refuses a message.

**Your own mail account (SMTP).** Sends through the business's own mailbox, e.g. Gmail with an
[app password](https://myaccount.google.com/apppasswords): `smtp.gmail.com`, port 465 (TLS) or
587 (STARTTLS), the Gmail address as username and From address. The Worker connects over TCP
(`cloudflare:sockets`; port 25 is blocked). The password is stored in D1 encrypted (AES-GCM)
with the `EMAIL_SECRETS_KEY` secret, so set that first:
`openssl rand -base64 32 | npx wrangler secret put EMAIL_SECRETS_KEY --name invoiceflare`.
Changing the key means entering the passwords again.

**None.** Share the public link or the PDF yourself; reminders are not sent.

## 🏛️ MIRA GST

The **MIRA GST** page shows the return for a taxable period (quarterly or monthly, per
Settings): standard-rated supplies per rate, zero-rated, exempt, out of scope, output tax, input
tax claimable from your expenses, and the net payable, with its due date (the 28th of the
following month). Credit notes are netted in. Download the return and its sales and purchase
statements as Excel files laid out as MIRA's templates (Input Tax Statement version 25.1, and the
Output Tax Statement's TaxInvoices and OtherTransactions sheets) for
MIRAconnect. An income-tax tab gives the year's revenue, expenses and profit.

**Not registered for GST?** Turn off **Registered for GST** in **Settings**. GST then disappears
from the whole business: invoices, quotes, PDFs, emails, expenses, products, reports, exports and
imports, and the page above becomes **Income tax**. Nothing already recorded is changed: an
invoice issued with GST still shows it, and turning the setting back on brings everything back.

Rates (8% general, 17% tourism from 1 July 2025), deadlines, thresholds and tax invoice contents
are documented with their official sources in **[docs/mira.md](docs/mira.md)**. The app's line
numbers are its own; match them to the current form's boxes when you file.

## 💾 Backups

Two layers, from the first day:

- **D1 Time Travel** (built in): the database can be put back to any minute of the last 30 days.

  ```bash
  pnpm exec wrangler d1 time-travel info invoiceflare --timestamp 2026-12-09T08:00:00Z
  pnpm exec wrangler d1 time-travel restore invoiceflare --timestamp 2026-12-09T08:00:00Z
  ```

- **A daily copy in R2**: before the daily run, the cron writes every table as gzipped JSON to
  `backups/db/<date>.json.gz` in the bucket and keeps 60 days of them. These outlive the
  database. To restore one into a fresh database (create it, apply the migrations, then):

  ```bash
  pnpm exec wrangler r2 object get invoiceflare/backups/db/2026-12-09.json.gz --remote --file backup.json.gz
  vpx scripts/restore.ts backup.json.gz > restore.sql
  pnpm exec wrangler d1 execute invoiceflare --remote --file restore.sql
  ```

**Files are not in the daily copy.** Logos, attachments (cheque photos, slips, receipts,
contracts) and imported original PDFs stay in R2 under `b/<business id>/`; the backup holds the
`attachments` table (which file belongs to which payment, document, expense or customer, and its
R2 key), so a restored database points at the same objects as long as the bucket is kept. A
restore never deletes R2 objects. For a second copy of the files, copy the bucket with `rclone`
or R2's own replication; deleting a record (or an attachment) deletes its files from R2 at once,
and only those copies or D1 Time Travel plus such a copy bring them back.

## 🔒 Security model

- **Nothing is trusted that the Worker has not checked.** Every request to the app carries an
  Access JWT that the Worker verifies (RS256 only, your team's keys, issuer and AUD). Without
  `ACCESS_TEAM` and `ACCESS_AUD` it refuses everything. Service tokens are refused.
- **Access says who; the users table says what.** Only people an owner has added get in, with
  the role they were given. With the [Access sync](#keep-access-in-step-with-the-members) on,
  Access lets through exactly those people (and the admins), so it stays the outer lock. Its
  token can edit Access applications and policies only. Roles are checked on the server on
  every call:

  Roles are per business; a person can be an owner in one and staff in another.

  | Role       | May                                                                                                                          |
  | :--------- | :--------------------------------------------------------------------------------------------------------------------------- |
  | Owner      | Everything, including settings, users and deletes.                                                                           |
  | Accountant | Everything except settings and users.                                                                                        |
  | Staff      | Quotes, invoices, expenses, customers, products and projects (without their money figures). No reports, payments or deletes. |

  A staff member can be narrowed to **quotes only** (Members page): they see, write, share and
  send quotes and can add a customer for one, but cannot open invoices, credit notes, payments,
  expenses, customers' records, products, projects, schedules or reports, nor convert a quote to
  an invoice. The server refuses those calls; the menu only hides them.

  Anyone in the business can attach files; only owners and accountants can remove them.

- **Businesses can't see each other.** Every query carries the business's id, records are looked
  up by id _and_ business, and a business hostname answers for its own business only. Tests
  check that one business's customers, invoices, expenses and returns can't be reached through
  another.
- **Cross-site requests are refused** by the Worker itself (`Origin`, `Sec-Fetch-Site`, and a
  custom header on every server function call).
- **Public links are unguessable and revocable**: 32 random characters (about 186 bits), only for
  issued documents, turned off from the document page.
- **Attachments can't attack the app**: the type is read from the file's own bytes (JPEG, PNG,
  WebP, HEIC or PDF, never the name or the browser's word), up to 20 MB, and served with
  `Content-Security-Policy: sandbox` and `nosniff`. Only members see them; a public link shows a
  document's attachment only when it is ticked "show on the public link" (off by default).
- **Issued documents don't change.** Corrections are credit notes or voids; numbers are never
  reused. Every change is in the audit log, with who and when.

## 🛠️ Develop

```bash
mise install && pnpm install
cp .dev.vars.sample .dev.vars
pnpm db:migrate:local
pnpm db:seed:local    # three fictional businesses, a year of invoices and expenses
pnpm dev
```

Open http://localhost:3000 (all of them) or http://palm.localhost:3000 (one business on its
own hostname). `DEV_ACCESS_EMAIL` in `.dev.vars` stands in for Access, on `localhost` and
`*.localhost` only. Email is simulated locally.

| Command           | What it does                                                           |
| :---------------- | :--------------------------------------------------------------------- |
| `vp check`        | Format (Oxfmt), lint (Oxlint, type-aware) and type-check               |
| `vp test`         | Tests, against real D1 and R2 from Miniflare                           |
| `vp build`        | Production build                                                       |
| `pnpm cf-typegen` | Regenerate `worker-configuration.d.ts` after changing `wrangler.jsonc` |

### Stack

| Layer   | Choice                                                                                     |
| :------ | :----------------------------------------------------------------------------------------- |
| Runtime | Cloudflare Workers, D1, R2, Email Service, a daily cron trigger                            |
| Auth    | Cloudflare Access (JWT verified with `jose`), roles in D1                                  |
| App     | TanStack Start + Router, TanStack Table v9, React 19, Zod 4                                |
| Files   | pdf-lib (PDFs), fflate (XLSX), no browser rendering                                        |
| UI      | shadcn (`base-nova`: Base UI) registry components, unmodified; Tailwind CSS 4              |
| Tooling | mise (Node 26, pnpm 12), Vite+ (`vp`: Vite, Vitest, Oxlint, Oxfmt), TypeScript 7, Wrangler |

Architecture and conventions follow [sharexflare](https://github.com/yashau/sharexflare).

## License

[MIT](LICENSE)
