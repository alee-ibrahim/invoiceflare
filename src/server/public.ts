/**
 * Public document links: /s/<token> shows a small page with the document's
 * figures and a download button, /s/<token>.pdf is the PDF. The token is 32
 * random characters (about 186 bits), made when a document is first shared,
 * and can be turned off from the document page. Drafts and void documents are
 * never served. A document's attachments appear only when marked "include in
 * share", at /s/<token>/a/<attachment id>.
 */
import { formatDay } from "@/lib/dates"
import { documentShowsGst, documentTitle } from "@/lib/gst"
import { formatMoney } from "@/lib/money"
import { KIND_LABELS, STATUS_LABELS, paidStamp } from "@/lib/status"
import { sharedAttachments } from "./attachments"
import { getBusiness } from "./business"
import { documentByToken, getDocument } from "./documents"
import { escapeHtml, htmlPage } from "./html"
import type { AppEnv } from "./send"
import { pdfFilename, renderDocumentPdf } from "./send"

const TOKEN = /^\/s\/([A-Za-z0-9]{32})(\.pdf|\/a\/[A-Za-z0-9_-]{6,64})?$/

export function isPublicPath(pathname: string): boolean {
  return pathname.startsWith("/s/")
}

/** `hostBid`: on a business's own hostname, only that business's documents are served. */
export async function handlePublic(
  request: Request,
  env: AppEnv,
  hostBid: string | null
): Promise<Response> {
  const url = new URL(request.url)
  const match = TOKEN.exec(url.pathname)
  if (!match || (request.method !== "GET" && request.method !== "HEAD")) {
    return htmlPage("Not found", "<h1>Not found</h1><p>This link is not valid.</p>", 404)
  }
  const found = await documentByToken(env.DB, match[1]!)
  const row = found && (!hostBid || found.business_id === hostBid) ? found : null
  if (!row) {
    return htmlPage(
      "Link not available",
      "<h1>This link is no longer available</h1><p>Ask the sender for a new one.</p>",
      404
    )
  }
  // The token found the document; its own business is the scope from here on.
  const scope = { db: env.DB, bid: row.business_id }
  const doc = await getDocument(scope, row.id)
  const business = await getBusiness(scope)

  const files = await sharedAttachments(scope, row.id)

  if (match[2]?.startsWith("/a/")) {
    const file = files.find((f) => f.id === match[2]!.slice(3))
    const object = file ? await env.FILES.get(file.r2_key) : null
    if (!file || !object) {
      return htmlPage("Not found", "<h1>Not found</h1><p>This file is not shared.</p>", 404)
    }
    const headers: Record<string, string> = {
      "Content-Type": file.mime,
      "Content-Disposition": `${url.searchParams.has("download") ? "attachment" : "inline"}; filename="${file.filename.replace(/[^A-Za-z0-9._-]+/g, "-")}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "X-Robots-Tag": "noindex",
    }
    if (file.mime !== "application/pdf") {
      headers["Content-Security-Policy"] = "sandbox; default-src 'none'; img-src 'self' data:"
    }
    return new Response(object.body, { headers })
  }

  if (match[2]) {
    const pdf = await renderDocumentPdf(env, doc, business)
    return new Response(pdf as Uint8Array<ArrayBuffer>, {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `${url.searchParams.has("download") ? "attachment" : "inline"}; filename="${pdfFilename(business, doc)}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer",
        "X-Robots-Tag": "noindex",
      },
    })
  }

  const label = KIND_LABELS[doc.kind]
  const title = documentTitle(doc.kind, documentShowsGst(business.gstRegistered, doc))
  const rows: Array<[string, string]> = [
    [
      doc.kind === "quote" ? "Quote" : doc.kind === "credit_note" ? "Credit note" : "Invoice",
      doc.number ?? "",
    ],
    ["Date", formatDay(doc.issueDate)],
  ]
  if (doc.dueDate) rows.push(["Due", formatDay(doc.dueDate)])
  if (doc.validUntil) rows.push(["Valid until", formatDay(doc.validUntil)])
  rows.push(["Total", formatMoney(doc.total, doc.currency)])
  if (doc.kind === "invoice") {
    rows.push(["Status", STATUS_LABELS[doc.status] ?? doc.status])
    if (doc.balance > 0) rows.push(["Balance due", formatMoney(doc.balance, doc.currency)])
  }
  const banks =
    doc.kind === "invoice" && doc.balance > 0 && business.bankAccounts.length
      ? `<h2>Pay by bank transfer</h2><ul>${business.bankAccounts
          .map(
            (b) =>
              `<li>${escapeHtml(b.bank)} (${escapeHtml(b.currency)}): ${escapeHtml(b.accountName)}, <code>${escapeHtml(b.accountNumber)}</code></li>`
          )
          .join(
            ""
          )}</ul><p>Please quote <b>${escapeHtml(doc.number ?? "")}</b> as the reference.</p>`
      : ""
  const paid = paidStamp(doc)
  const stamp = paid
    ? `<div class="paid" role="img" aria-label="Paid, last payment ${formatDay(paid.date)}"><b>PAID</b>${formatDay(paid.date)}</div>`
    : ""
  const pdfHref = `${url.pathname}.pdf`
  return htmlPage(
    `${label.one} ${doc.number ?? ""} from ${business.name}`,
    `<p style="opacity:.7;margin:0">${escapeHtml(business.name)}</p>
<h1>${escapeHtml(title)} ${escapeHtml(doc.number ?? "")}</h1>
<p>For ${escapeHtml(doc.customerName)}</p>
<table style="border-collapse:collapse;width:100%;margin:0 0 1.25rem">${rows
      .map(
        ([k, v]) =>
          `<tr><td style="padding:.35rem 0;opacity:.7">${escapeHtml(k)}</td><td style="padding:.35rem 0;text-align:right;font-weight:600">${escapeHtml(v)}</td></tr>`
      )
      .join("")}</table>
${stamp}
<p><a class="button" href="${escapeHtml(pdfHref)}">View PDF</a> <a class="button secondary" href="${escapeHtml(pdfHref)}?download">Download</a></p>
${
  files.length
    ? `<h2>Attachments</h2><ul>${files
        .map(
          (f) =>
            `<li><a href="${escapeHtml(`${url.pathname}/a/${f.id}`)}">${escapeHtml(f.filename)}</a>${f.note ? ` · ${escapeHtml(f.note)}` : ""}</li>`
        )
        .join("")}</ul>`
    : ""
}
${banks}`,
    200
  )
}
