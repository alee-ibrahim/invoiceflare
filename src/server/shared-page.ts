/**
 * The page behind a public link: the document itself, laid out like its PDF as
 * a white A4 sheet, with a bar to download it. On a phone the same document is
 * reflowed to be read without zooming; printed, only the sheet comes out.
 *
 * What it says comes from document-content.ts, the same as the PDF. It is
 * plain HTML with no scripts and nothing from elsewhere: the only image is the
 * business's logo, served under the link's own token (public.ts).
 */
import { formatDay, formatDayNumeric } from "@/lib/dates"
import type { DocumentDesign } from "@/lib/design"
import { LOGO_BOX, hexToRgb, inkOn, letterheadShowsName, tint } from "@/lib/design"
import { formatMoney } from "@/lib/money"
import { KIND_LABELS, STATUS_LABELS } from "@/lib/status"
import type { Business } from "./business"
import type { DocumentContent } from "./document-content"
import { documentContent } from "./document-content"
import type { DocumentDetail } from "./documents"
import { escapeHtml as e } from "./html"
import { documentColumns } from "./pdf"

/** Class names of the line-item cells, in column order (without GST its cell goes). */
const cellClasses = (showsGst: boolean) => [
  "no",
  "desc",
  "unit",
  "qty",
  "rate",
  ...(showsGst ? ["pct"] : []),
  "amount",
]

/** The design's colours as in the PDF; an accent is always "#rrggbb", never free text. */
function colours(design: DocumentDesign): string {
  const accent = hexToRgb(design.accent)
  const css = (c: ReadonlyArray<number>) => `rgb(${c.map((v) => Math.round(v * 255)).join(" ")})`
  return accent
    ? `--head:${css(accent)};--head-ink:${inkOn(accent) === "white" ? "#fff" : "#171717"};--strong:${css(tint(accent))}`
    : "--head:#f4f4f4;--head-ink:#6b6b6b;--strong:#f4f4f4"
}

/*
 * Everything on the sheet is sized in em of its body text, which is 8.5/595 of
 * the sheet's width as on A4, but never under 11 px. 1 pt of the PDF is
 * 0.1176em. Phones get 14 px and their own layout.
 */
const STYLE = `
  * { box-sizing: border-box; }
  :root { color-scheme: light dark; }
  body { margin: 0; background: #e7e7e9; color: #171717; font: 14px/1.4 system-ui, sans-serif;
         -webkit-text-size-adjust: 100%; text-size-adjust: 100%; overflow-wrap: anywhere; }
  .bar { position: sticky; top: 0; z-index: 1; background: #fff; border-bottom: 1px solid #d4d4d8; }
  .bar > div { display: flex; align-items: center; justify-content: space-between; gap: .5rem 1rem;
               max-width: 920px; margin: 0 auto; padding: .5rem 0; width: calc(100% - 48px); }
  .bar p { margin: 0; min-width: 0; }
  .status { display: inline-block; margin-right: .35rem; padding: .1rem .5rem; border-radius: 1rem;
            background: #e4e4e7; color: #27272a; font-size: .8125rem; font-weight: 600; }
  .status.paid { background: #d1fae5; color: #065f46; }
  .status.partial { background: #fef3c7; color: #92400e; }
  .status.overdue { background: #fee2e2; color: #991b1b; }
  nav { display: flex; gap: .5rem; flex: none; }
  .button { display: inline-flex; align-items: center; justify-content: center; min-height: 44px; padding: 0 1rem;
            border-radius: .5rem; border: 1px solid #171717; background: #171717; color: #fff;
            font-weight: 600; text-decoration: none; white-space: nowrap; }
  .button.secondary { background: transparent; border-color: #a1a1aa; color: inherit; }
  a:focus-visible { outline: 3px solid #2563eb; outline-offset: 2px; }

  .sheet { --w: min(100vw - 48px, 920px); color-scheme: light; display: flex; flex-direction: column;
           width: var(--w); min-height: calc(var(--w) * 1.4142); margin: 24px auto;
           padding: 4.9em; background: #fff; color: #171717; box-shadow: 0 1px 8px rgb(0 0 0 / .18);
           font: max(11px, var(--w) * .01428)/1.35 Helvetica, Arial, "Liberation Sans", system-ui, sans-serif; }
  .sheet p, .sheet h1, .sheet h2, .sheet dl, .sheet dd { margin: 0; }
  .muted, .sheet h2 { color: #6b6b6b; }
  .sheet h2 { font-size: .882em; font-weight: 700; margin-bottom: .45em; }
  .head { display: flex; justify-content: space-between; gap: 2em; padding-bottom: 1.6em; }
  .from { flex: 0 1 60%; min-width: 0; }
  .logo { display: block; max-width: calc(var(--logo-w) * .1176em); max-height: calc(var(--logo-h) * .1176em);
          margin: 0 0 .8em; }
  .name { font-size: 1.765em; font-weight: 700; line-height: 1.2; }
  .from .name { margin-bottom: .35em; }
  .title { min-width: 0; text-align: right; }
  h1 { font-size: 2.235em; line-height: 1.15; }
  .facts { display: grid; grid-template-columns: auto auto; justify-content: end; gap: .3em 2.4em; margin-top: 1em !important; }
  .facts dd { font-weight: 700; }
  .party { border-top: 1px solid #d9d9d9; padding: 1.3em 0 1.8em; }
  .party .name { font-size: 1.235em; margin-bottom: .2em; }
  table { width: 100%; border-collapse: collapse; }
  .lines { table-layout: fixed; }
  .lines th { background: var(--head); color: var(--head-ink); font-size: .882em; padding: .75em .53em; text-align: left; }
  .lines td { border-bottom: 1px solid #d9d9d9; padding: .55em .47em; vertical-align: top; }
  .lines .qty, .lines .rate, .lines .pct, .lines .amount { text-align: right; }
  .lines .no { padding-right: 0; }
  .lines .no, .lines td.qty, .lines td.rate, .lines td.amount, .totals td, .bar b { white-space: nowrap; }
  .desc { white-space: pre-line; }
  .lines, .totals { font-variant-numeric: tabular-nums; }
  .sum { display: flex; align-items: center; padding-top: .95em; break-inside: avoid; }
  .stamp { flex: 1; display: flex; justify-content: center; }
  .stamp > div { transform: rotate(-8deg); border: .36em double #04854d; border-radius: .8em; padding: .5em 2em .6em;
                 color: #04854d; opacity: .85; text-align: center; font-size: .94em; font-weight: 700; line-height: 1; }
  .stamp b { display: block; font-size: 3em; line-height: 1; margin-bottom: .1em; }
  .totals { width: var(--totals); margin-left: auto; }
  .totals th { font-weight: 400; color: #6b6b6b; text-align: right; }
  .totals th, .totals td { padding: .38em .47em; }
  .totals td { width: var(--value); text-align: right; }
  .totals .strong > * { background: var(--strong); color: #171717; font-size: 1.118em; font-weight: 700; }
  .totals .small > * { font-size: .94em; padding-block: .2em; }
  .totals .gap > * { padding-top: 1.1em; }
  .block { margin-top: 1.7em; }
  .block p { white-space: pre-line; }
  .thanks { margin-top: 2em !important; text-align: center; font-weight: 700; white-space: pre-line; }
  .foot { margin-top: auto !important; padding-top: 3em; font-size: .882em; color: #6b6b6b; }
  .files { max-width: 920px; width: calc(100% - 48px); margin: 0 auto 24px; padding: 1rem; border-radius: .5rem; background: #fff; }
  .files h2 { font-size: 1rem; margin: 0; }
  .files ul { list-style: none; margin: 0; padding: 0; }
  .files a { display: inline-flex; align-items: center; min-height: 44px; color: inherit; }

  @media screen and (max-width: 640px) {
    .bar { position: static; }
    .bar > div { flex-direction: column; align-items: stretch; width: auto; padding: .75rem; }
    .bar .button { flex: 1; padding: 0 .5rem; }
    .sheet { width: auto; min-height: 0; margin: 12px; padding: 16px; font-size: 14px; }
    .head { flex-direction: column; gap: 1em; padding-bottom: 1em; }
    .logo { max-width: min(100%, calc(var(--logo-w) * 1.1px)); max-height: calc(var(--logo-h) * 1.1px); }
    .name { font-size: 1.3em; }
    .title { text-align: left; }
    h1 { font-size: 1.45em; }
    .facts { grid-template-columns: auto 1fr; margin-top: .6em !important; }
    .facts dd { text-align: right; }
    .party { padding: 1em 0; }
    .party .name { font-size: 1.1em; }
    .lines, .lines tbody { display: block; }
    .lines thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
    .lines tbody { border-top: 3px solid var(--head); }
    .lines tr { display: flex; flex-wrap: wrap; gap: .25em .35em; padding: .7em 0; border-bottom: 1px solid #d9d9d9; }
    .lines td { padding: 0; border: 0; min-width: 0; color: #6b6b6b; }
    .lines .no { flex: 0 0 1.6em; }
    .lines .desc { flex: 1 0 calc(100% - 2em); max-width: calc(100% - 2em); color: #171717; font-weight: 600; }
    .lines .qty { order: 1; margin-left: 1.95em; }
    .lines .unit { order: 2; }
    .lines .unit:empty { display: none; }
    .lines .rate { order: 3; }
    .lines .rate::before { content: "× "; }
    .lines .pct { order: 4; }
    .lines .pct::before { content: "· " attr(data-label) " "; }
    .lines .amount { order: 5; margin-left: auto; color: #171717; font-weight: 600; }
    .sum { flex-direction: column; align-items: stretch; }
    .stamp { padding: .9em 0 1.2em; }
    .totals { width: 100%; }
    .totals th { text-align: left; }
    .totals td { width: auto; }
    .files { width: auto; margin: 0 12px 12px; }
  }
  @media screen and (prefers-color-scheme: dark) {
    body { background: #27272a; color: #fafafa; }
    .bar, .files { background: #18181b; border-color: #3f3f46; }
    .button { background: #fafafa; border-color: #fafafa; color: #171717; }
    .button.secondary { border-color: #71717a; }
    a:focus-visible { outline-color: #93c5fd; }
  }
  @page { size: A4; margin: 14.8mm; }
  @media print {
    body { background: #fff; }
    .bar, .files { display: none; }
    .sheet { width: auto; min-height: 0; margin: 0; padding: 0; box-shadow: none; font-size: 8.5pt;
             -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .lines tr, .block h2 { break-inside: avoid; break-after: auto; }
    .block h2 { break-after: avoid; }
  }
`

function linesTable(content: DocumentContent, currency: "MVR" | "USD"): string {
  const columns = documentColumns(currency, content.showsGst)
  const classes = cellClasses(content.showsGst)
  const width = columns.reduce((sum, c) => sum + c.width, 0)
  // The roles keep it a table to a screen reader when a phone lays it out otherwise.
  return `<table class="lines" role="table">
<colgroup>${columns.map((c) => `<col style="width:${((c.width / width) * 100).toFixed(2)}%">`).join("")}</colgroup>
<thead role="rowgroup"><tr role="row">${columns
    .map((c, i) => `<th role="columnheader" scope="col" class="${classes[i]}">${e(c.label)}</th>`)
    .join("")}</tr></thead>
<tbody role="rowgroup">${content.lines
    .map(
      (cells) =>
        `<tr role="row">${cells
          .map((value, i) => {
            const label = classes[i] === "pct" ? ` data-label="${e(columns[i]!.label)}"` : ""
            return `<td role="cell" class="${classes[i]}"${label}>${e(value)}</td>`
          })
          .join("")}</tr>`
    )
    .join("\n")}</tbody>
</table>`
}

function totalsTable(content: DocumentContent): string {
  return `<table class="totals"><tbody>${content.totals
    .map((r) => {
      const names = [r.strong && "strong", r.small && "small", r.gapBefore && "gap"].filter(Boolean)
      return `<tr class="${names.join(" ")}"><th scope="row">${e(r.label)}</th><td>${e(r.value)}</td></tr>`
    })
    .join("\n")}</tbody></table>`
}

/** What the customer should do about it: the status, what is owed and the reference to quote. */
function summary(business: Business, doc: DocumentDetail, number: string): string {
  if (doc.kind !== "invoice") return `<p>${KIND_LABELS[doc.kind].one} ${e(number)}</p>`
  const status = `<span class="status ${e(doc.status)}">${e(STATUS_LABELS[doc.status] ?? doc.status)}</span>`
  if (doc.balance <= 0) return `<p>${status} ${KIND_LABELS.invoice.one} ${e(number)}</p>`
  const quote = business.bankAccounts.length
    ? ` Please quote <b>${e(number)}</b> as the reference.`
    : ""
  return `<p>${status} Balance due <b>${e(formatMoney(doc.balance, doc.currency))}</b>.${quote}</p>`
}

export interface SharedFile {
  id: string
  filename: string
  note: string
}

/** `path` is the link's own, "/s/<token>". */
export function sharedPage(
  path: string,
  business: Business,
  doc: DocumentDetail,
  files: ReadonlyArray<SharedFile>,
  hasLogo: boolean
): Response {
  const content = documentContent(business, doc)
  const { design } = business
  const box = LOGO_BOX[design.logoSize]
  const columns = documentColumns(doc.currency, content.showsGst)
  const width = columns.reduce((sum, c) => sum + c.width, 0)
  // The totals stand under the QTY to AMOUNT columns, as on the PDF.
  const totalsWidth = columns.slice(3).reduce((sum, c) => sum + c.width, 0)
  const valueWidth = columns[columns.length - 1]!.width
  const vars = [
    colours(design),
    `--logo-w:${box.width}`,
    `--logo-h:${box.height}`,
    `--totals:${((totalsWidth / width) * 100).toFixed(2)}%`,
    `--value:${((valueWidth / totalsWidth) * 100).toFixed(2)}%`,
  ].join(";")
  const { party, paid } = content

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${e(`${KIND_LABELS[doc.kind].one} ${content.number} from ${content.businessName}`)}</title>
<style>${STYLE}</style>
</head>
<body>
<header class="bar"><div>
${summary(business, doc, content.number)}
<nav aria-label="PDF"><a class="button secondary" href="${e(path)}.pdf">View PDF</a><a class="button" href="${e(path)}.pdf?download">Download PDF</a></nav>
</div></header>
<main class="sheet" style="${vars}">
<div class="head">
<div class="from">
${hasLogo ? `<img class="logo" src="${e(path)}/logo" alt="${letterheadShowsName(design, true) ? "" : e(content.businessName)}">` : ""}
${letterheadShowsName(design, hasLogo) ? `<p class="name">${e(content.businessName)}</p>` : ""}
${content.businessDetails.map((l) => `<p class="muted">${e(l)}</p>`).join("\n")}
</div>
<div class="title">
<h1>${e(content.title)}</h1>
<dl class="facts">${content.facts.map(([k, v]) => `<dt class="muted">${e(k)}</dt><dd>${e(v)}</dd>`).join("\n")}</dl>
</div>
</div>
<section class="party">
<h2>${e(party.heading)}</h2>
<p class="name">${e(party.name)}</p>
${party.address.map((l) => `<p class="muted">${e(l)}</p>`).join("\n")}
${party.tin ? `<p>TIN: ${e(party.tin)}</p>` : ""}
</section>
${linesTable(content, doc.currency)}
<div class="sum">
${
  paid
    ? `<div class="stamp"><div role="img" aria-label="Paid, last payment ${formatDay(paid.date)}"><b>PAID</b>${formatDayNumeric(paid.date)}</div></div>`
    : ""
}
${totalsTable(content)}
</div>
${content.blocks.map((b) => `<section class="block"><h2>${e(b.heading)}</h2><p>${e(b.body)}</p></section>`).join("\n")}
${content.footerNote ? `<p class="thanks">${e(content.footerNote)}</p>` : ""}
<p class="foot">${e(content.footer)}</p>
</main>
${
  files.length
    ? `<aside class="files"><h2>Attachments</h2><ul>${files
        .map(
          (f) =>
            `<li><a href="${e(`${path}/a/${f.id}`)}">${e(f.filename)}</a>${f.note ? ` · ${e(f.note)}` : ""}</li>`
        )
        .join("")}</ul></aside>`
    : ""
}
</body>
</html>`
  return new Response(html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "private, no-store",
      // 'self' is for the logo alone; there are no scripts, frames or forms.
      "Content-Security-Policy":
        "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      "X-Robots-Tag": "noindex",
    },
  })
}
