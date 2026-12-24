/**
 * Console routes that are not pages or server functions: PDFs, attachments
 * (receipts included), the logo, uploads and exports. The Worker entry has already verified Access and
 * resolved the caller's role; each route checks its own permission.
 */
import type { Permission } from "@/lib/roles"
import { can } from "@/lib/roles"
import { SECTOR_FORMS, isPeriodId } from "@/lib/mira"
import { isValidDate } from "@/lib/dates"
import { toCsv, toXlsx } from "@/lib/sheets"
import { getBusiness, setLogo } from "./business"
import { customerStatement } from "./customers"
import { getDocument, getDocumentRow } from "./documents"
import { AppError, errorResponse, invalid, notFound } from "./errors"
import {
  addAttachment,
  getAttachmentRow,
  isAttachmentEntity,
  MAX_ATTACHMENT_BYTES,
} from "./attachments"
import { inputTaxStatement, outputTaxStatement, returnSummary } from "./mira-statements"
import { statementPdf } from "./pdf"
import { projectLedger, projectSheets } from "./project-export"
import { getProject } from "./projects"
import { gstReturn } from "./reports"
import type { AppEnv } from "./send"
import { pdfAssets, pdfFilename, renderDocumentPdf } from "./send"
import type { Actor } from "./users"
import { authorizeAttachmentsRead, authorizeDocumentRead, forbidden } from "./users"

const ID = "([A-Za-z0-9_-]{6,64})"

function need(actor: Actor, permission: Permission) {
  if (!can(actor.level, permission)) throw forbidden()
}

/**
 * A file download. Uploaded files get a sandboxing CSP, so one can never run
 * script as the app; a PDF is the exception (`sandbox: false`), as browsers
 * won't show a sandboxed PDF inline, and it is only ever served as a PDF.
 */
function fileResponse(
  body: BodyInit | Uint8Array,
  type: string,
  filename: string,
  download: boolean,
  options: { sandbox?: boolean } = {}
) {
  const safe = filename.replace(/[^A-Za-z0-9._-]+/g, "-")
  const pdf = type === "application/pdf"
  const sandbox = options.sandbox ?? true
  const headers: Record<string, string> = {
    "Content-Type": type,
    "Content-Disposition": `${download || (!sandbox && !pdf) ? "attachment" : "inline"}; filename="${safe}"`,
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  }
  if (sandbox || !pdf) {
    headers["Content-Security-Policy"] =
      "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'"
  }
  return new Response(body as BodyInit, { headers })
}

async function readUpload(request: Request): Promise<File> {
  const form = await request.formData().catch(() => null)
  const file = form?.get("file")
  if (!file || typeof file === "string") throw invalid("No file was uploaded.")
  return file
}

const LOGO_TYPES = ["image/png", "image/jpeg"]

/** Returns a response for the paths it serves, or null for everything else. */
/**
 * Serves `/b/<business>/_pdf/…` and the like. `path` is what follows the
 * business slug; `actor` is the caller's membership of that business, already
 * resolved, and every lookup below is scoped to it.
 */
export async function handleConsoleRoute(
  request: Request,
  env: AppEnv,
  actor: Actor,
  path: string
): Promise<Response | null> {
  const url = new URL(request.url)
  if (!path.startsWith("/_")) return null
  const s = { db: env.DB, bid: actor.bid }
  const download = url.searchParams.has("download")
  const get = request.method === "GET" || request.method === "HEAD"

  try {
    let m = new RegExp(`^/_pdf/${ID}$`).exec(path)
    if (m && get) {
      need(actor, "quotes.read")
      const doc = await getDocument(s, m[1]!)
      authorizeDocumentRead(actor, doc.kind)
      const business = await getBusiness(s)
      const pdf = await renderDocumentPdf(env, doc, business)
      return fileResponse(pdf, "application/pdf", pdfFilename(business, doc), download, {
        sandbox: false,
      })
    }

    m = new RegExp(`^/_statement/${ID}$`).exec(path)
    if (m && get) {
      need(actor, "reports.read")
      const from = url.searchParams.get("from") ?? ""
      const to = url.searchParams.get("to") ?? ""
      if (!isValidDate(from) || !isValidDate(to) || from > to)
        throw invalid("Pick a valid date range.")
      const business = await getBusiness(s)
      const statement = await customerStatement(s, m[1]!, from, to)
      const pdf = await statementPdf(business, statement, await pdfAssets(env.FILES, business))
      return fileResponse(
        pdf,
        "application/pdf",
        `statement-${statement.customer.name}-${to}.pdf`,
        download,
        { sandbox: false }
      )
    }

    m = new RegExp(`^/_original/${ID}$`).exec(path)
    if (m && get) {
      need(actor, "quotes.read")
      const row = await getDocumentRow(s, m[1]!)
      authorizeDocumentRead(actor, row.kind)
      const object = row.original_key ? await env.FILES.get(row.original_key) : null
      if (!object) throw notFound("The original file")
      return fileResponse(
        object.body,
        object.httpMetadata?.contentType ?? "application/pdf",
        row.original_name ?? "original.pdf",
        download,
        { sandbox: false }
      )
    }

    m = new RegExp(`^/_attachment/${ID}$`).exec(path)
    if (m && get) {
      need(actor, "quotes.read")
      const row = await getAttachmentRow(s, m[1]!)
      await authorizeAttachmentsRead(s, actor, row.entity_type, row.entity_id)
      const object = await env.FILES.get(row.r2_key)
      if (!object) throw notFound("That file")
      // Sniffed on upload; a PDF opens inline, an image is sandboxed like any upload.
      return fileResponse(object.body, row.mime, row.filename, download, {
        sandbox: row.mime !== "application/pdf",
      })
    }

    m = new RegExp(`^/_attachments/(document|payment|expense|customer)/${ID}$`).exec(path)
    if (m && request.method === "POST") {
      need(actor, "attachments.write")
      const type = m[1]!
      if (!isAttachmentEntity(type)) throw notFound("That record")
      const length = Number(request.headers.get("content-length") ?? 0)
      if (length > MAX_ATTACHMENT_BYTES + 64 * 1024)
        throw new AppError(413, "TOO_LARGE", "Attachments are limited to 20 MB.")
      const form = await request.formData().catch(() => null)
      const file = form?.get("file")
      if (!file || typeof file === "string") throw invalid("No file was uploaded.")
      const flag = (name: string) => form?.get(name) === "1"
      const note = form?.get("note")
      const attachment = await addAttachment(
        s,
        env.FILES,
        type,
        m[2]!,
        {
          bytes: await file.arrayBuffer(),
          filename: file.name,
          note: typeof note === "string" ? note : "",
          inShare: flag("inShare"),
          inEmail: flag("inEmail"),
        },
        actor.email
      )
      return Response.json({ ok: true, attachment })
    }

    // Older links to an expense's receipt: its first attachment.
    m = new RegExp(`^/_receipt/${ID}$`).exec(path)
    if (m && get) {
      need(actor, "records.read")
      const row = await s.db
        .prepare(
          `SELECT id FROM attachments WHERE business_id = ? AND entity_type = 'expense' AND entity_id = ?
           ORDER BY uploaded_at, id LIMIT 1`
        )
        .bind(s.bid, m[1]!)
        .first<{ id: string }>()
      if (!row) throw notFound("That receipt")
      return Response.redirect(new URL(`../_attachment/${row.id}`, url).toString(), 302)
    }

    if (path === "/_logo") {
      if (get) {
        need(actor, "app.read")
        const business = await getBusiness(s)
        const object = business.logoKey ? await env.FILES.get(business.logoKey) : null
        if (!object) throw notFound("The logo")
        return fileResponse(object.body, business.logoType ?? "image/png", "logo", false)
      }
      if (request.method === "POST") {
        need(actor, "settings.write")
        const file = await readUpload(request)
        if (!LOGO_TYPES.includes(file.type))
          throw new AppError(415, "UNSUPPORTED", "The logo must be a PNG or JPEG.")
        if (file.size > 2 * 1024 * 1024) throw invalid("The logo is limited to 2 MB.")
        await setLogo(
          s,
          env.FILES,
          { bytes: await file.arrayBuffer(), type: file.type },
          actor.email
        )
        return Response.json({ ok: true })
      }
      if (request.method === "DELETE") {
        need(actor, "settings.write")
        await setLogo(s, env.FILES, null, actor.email)
        return Response.json({ ok: true })
      }
    }

    m = new RegExp(`^/_export/project/${ID}\\.(xlsx|csv)$`).exec(path)
    if (m && get) {
      need(actor, "reports.read")
      const range = {
        from: url.searchParams.get("from") || undefined,
        to: url.searchParams.get("to") || undefined,
      }
      if (
        (range.from && !isValidDate(range.from)) ||
        (range.to && !isValidDate(range.to)) ||
        (range.from && range.to && range.from > range.to)
      )
        throw invalid("Pick a valid date range.")
      const project = await getProject(s, m[1]!, range, true)
      const business = await getBusiness(s)
      const name = `project-${project.name}-${range.to ?? "all"}`
      if (m[2] === "csv") {
        return fileResponse(
          toCsv(projectLedger(project)),
          "text/csv; charset=utf-8",
          `${name}.csv`,
          true
        )
      }
      return fileResponse(
        toXlsx(projectSheets(project, business, range)),
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        `${name}.xlsx`,
        true
      )
    }

    m =
      /^\/_export\/mira\/(\d{4}-(?:M\d{2}|Q[1-4]))\/(input-tax-statement|output-tax-statement|gst-return)\.xlsx$/.exec(
        path
      )
    if (m && get) {
      need(actor, "reports.read")
      const period = m[1]!
      const part = m[2] as "input-tax-statement" | "output-tax-statement" | "gst-return"
      if (!isPeriodId(period)) throw invalid("Not a period.")
      const business = await getBusiness(s)
      if (!business.gstRegistered) throw notFound("That export")
      const ret = await gstReturn(s, period)
      const who = {
        tin: business.tin,
        name: business.name,
        taxableActivityNumber: business.taxableActivityNumber,
      }
      const sheets =
        part === "input-tax-statement"
          ? [inputTaxStatement(ret, who)]
          : part === "output-tax-statement"
            ? outputTaxStatement(ret, who)
            : [
                returnSummary(ret, who, SECTOR_FORMS[business.gstSector].form),
                ...outputTaxStatement(ret, who),
                inputTaxStatement(ret, who),
              ]
      const names = {
        "input-tax-statement": "Input_Tax_Statement",
        "output-tax-statement": "Output_Tax_Statement",
        "gst-return": "GST_Return",
      }
      return fileResponse(
        toXlsx(sheets),
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        `${names[part]}_${business.slug}_${period}.xlsx`,
        true
      )
    }
  } catch (error) {
    return errorResponse(error)
  }
  return new Response("Not found", { status: 404 })
}
