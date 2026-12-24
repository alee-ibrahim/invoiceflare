/**
 * Public document links: /s/<token> shows the document as a page
 * (shared-page.ts), /s/<token>.pdf is the PDF and /s/<token>/logo the
 * business's logo for the page. The token is 32 random characters (about 186 bits), made when a document is first shared,
 * and can be turned off from the document page. Drafts and void documents are
 * never served. A document's attachments appear only when marked "include in
 * share", at /s/<token>/a/<attachment id>.
 */
import { sharedAttachments } from "./attachments"
import { getBusiness } from "./business"
import { documentByToken, getDocument } from "./documents"
import { htmlPage } from "./html"
import type { AppEnv } from "./send"
import { pdfFilename, renderDocumentPdf } from "./send"
import { sharedPage } from "./shared-page"

const TOKEN = /^\/s\/([A-Za-z0-9]{32})(\.pdf|\/logo|\/a\/[A-Za-z0-9_-]{6,64})?$/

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

  // Only this business's own logo, and only of the types a logo can be.
  const hasLogo =
    business.logoKey !== null && ["image/png", "image/jpeg"].includes(business.logoType ?? "")
  if (match[2] === "/logo") {
    const object = hasLogo ? await env.FILES.get(business.logoKey!) : null
    if (!object) return htmlPage("Not found", "<h1>Not found</h1><p>There is no logo.</p>", 404)
    return new Response(object.body, {
      headers: {
        "Content-Type": business.logoType!,
        "Cache-Control": "private, no-store",
        "Content-Security-Policy": "sandbox; default-src 'none'",
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer",
        "X-Robots-Tag": "noindex",
      },
    })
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

  return sharedPage(url.pathname, business, doc, files, hasLogo)
}
