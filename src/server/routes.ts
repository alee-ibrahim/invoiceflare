/**
 * Console routes that are not pages or server functions: PDFs, receipts, the
 * logo, uploads and exports. The Worker entry has already verified Access and
 * resolved the caller's role; each route checks its own permission.
 */
import type { Permission } from "@/lib/roles"
import { can } from "@/lib/roles"
import { isPeriodId, periodLabel } from "@/lib/mira"
import { isValidDate } from "@/lib/dates"
import { minorToDecimal, formatFx } from "@/lib/money"
import type { Row } from "@/lib/sheets"
import { toCsv, toXlsx } from "@/lib/sheets"
import { getBusiness, setLogo } from "./business"
import { customerStatement } from "./customers"
import { getDocument } from "./documents"
import { AppError, errorResponse, invalid, notFound } from "./errors"
import { attachReceipt, getExpenseRow } from "./expenses"
import { statementPdf } from "./pdf"
import { gstReturn } from "./reports"
import type { AppEnv } from "./send"
import { pdfAssets, pdfFilename, renderDocumentPdf } from "./send"
import type { Actor } from "./users"
import { forbidden } from "./users"

const ID = "([A-Za-z0-9_-]{6,64})"

function need(actor: Actor, permission: Permission) {
  if (!can(actor.role, permission)) throw forbidden()
}

function fileResponse(
  body: BodyInit | Uint8Array,
  type: string,
  filename: string,
  download: boolean
) {
  const safe = filename.replace(/[^A-Za-z0-9._-]+/g, "-")
  return new Response(body as BodyInit, {
    headers: {
      "Content-Type": type,
      "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${safe}"`,
      "Cache-Control": "private, no-store",
      // Receipts are uploaded files: never let one run script as the app.
      "Content-Security-Policy":
        "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'",
      "X-Content-Type-Options": "nosniff",
    },
  })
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
      need(actor, "app.read")
      const doc = await getDocument(s, m[1]!)
      const business = await getBusiness(s)
      const pdf = await renderDocumentPdf(env, doc, business)
      return fileResponse(pdf, "application/pdf", pdfFilename(business, doc), download)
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
        download
      )
    }

    m = new RegExp(`^/_receipt/${ID}$`).exec(path)
    if (m) {
      const id = m[1]!
      if (get) {
        need(actor, "app.read")
        const row = await getExpenseRow(s, id)
        if (!row.receipt_key) throw notFound("That receipt")
        const object = await env.FILES.get(row.receipt_key)
        if (!object) throw notFound("That receipt")
        return fileResponse(
          object.body,
          row.receipt_type ?? "application/octet-stream",
          row.receipt_name ?? "receipt",
          download
        )
      }
      if (request.method === "POST") {
        need(actor, "expenses.write")
        await attachReceipt(s, env.FILES, id, await readUpload(request), actor.email)
        return Response.json({ ok: true })
      }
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

    m = /^\/_export\/gst\/(\d{4}-(?:M\d{2}|Q[1-4]))\/(sales|purchases|return)\.(csv|xlsx)$/.exec(
      path
    )
    if (m && get) {
      need(actor, "reports.read")
      const [, period, part, format] = m as unknown as [
        string,
        string,
        "sales" | "purchases" | "return",
        "csv" | "xlsx",
      ]
      if (!isPeriodId(period)) throw invalid("Not a period.")
      const ret = await gstReturn(s, period)
      const business = await getBusiness(s)
      const sheets = gstSheets(ret, business.tin)
      const name = `gst-${period}-${part}`
      if (format === "csv") {
        if (part === "return") throw invalid("The full return is an XLSX download.")
        const sheet = part === "sales" ? sheets[1]! : sheets[2]!
        return fileResponse(toCsv(sheet.rows), "text/csv; charset=utf-8", `${name}.csv`, true)
      }
      const chosen = part === "return" ? sheets : [part === "sales" ? sheets[1]! : sheets[2]!]
      return fileResponse(
        toXlsx(chosen),
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        `${name}.xlsx`,
        true
      )
    }
  } catch (error) {
    return errorResponse(error)
  }
  return new Response("Not found", { status: 404 })
}

const money = (minor: number) => Number(minorToDecimal(minor))

/** The return and its two schedules as sheets: summary, sales (output tax), purchases (input tax). */
export function gstSheets(ret: Awaited<ReturnType<typeof gstReturn>>, tin: string) {
  const f = ret.figures
  const summary: Array<Row> = [
    ["GST return", periodLabel(ret.period)],
    ["Taxpayer TIN", tin],
    ["Period", `${ret.start} to ${ret.end}`],
    ["Due by", ret.dueDate],
    [],
    ["Line", "Value excl. GST (MVR)", "GST (MVR)"],
    ...f.standardRated.map((l): Row => [
      `Standard-rated supplies at ${l.taxRate / 100}%`,
      money(l.value),
      money(l.tax),
    ]),
    ["Zero-rated supplies", money(f.zeroRated), 0],
    ["Exempt supplies", money(f.exempt), 0],
    ["Out-of-scope supplies", money(f.outOfScope), 0],
    ["Total supplies", money(f.totalSupplies), money(f.outputTax)],
    [],
    ["Output tax", "", money(f.outputTax)],
    ["Input tax claimable", money(f.purchasesValue), money(f.inputTaxClaimable)],
    ["Net GST payable (negative: excess input tax)", "", money(f.netPayable)],
    [],
    ["Credit notes netted above", money(-f.creditNotesValue), money(-f.creditNotesTax)],
    ["Input tax not claimed (no tax invoice or not claimable)", "", money(f.inputTaxNotClaimed)],
  ]
  const sales: Array<Row> = [
    [
      "No",
      "Customer TIN",
      "Customer name",
      "Invoice number",
      "Invoice date",
      "Type",
      "Currency",
      "Exchange rate",
      "Value excl. GST (MVR)",
      "GST (MVR)",
      "Total incl. GST (MVR)",
    ],
    ...ret.sales.map((s, i): Row => [
      i + 1,
      s.customerTin,
      s.customerName,
      s.number,
      s.date,
      s.kind === "credit_note" ? "Credit note" : "Tax invoice",
      s.currency,
      s.currency === "MVR" ? 1 : Number(formatFx(s.exchangeRate)),
      money(s.valueMvr),
      money(s.gstMvr),
      money(s.totalMvr),
    ]),
  ]
  const purchases: Array<Row> = [
    [
      "No",
      "Supplier TIN",
      "Supplier name",
      "Invoice number",
      "Invoice date",
      "Category",
      "Invoice total (MVR)",
      "GST charged (MVR)",
      "GST claimed (MVR)",
    ],
    ...ret.purchases.map((p, i): Row => [
      i + 1,
      p.vendorTin,
      p.vendor,
      p.billNumber,
      p.date,
      p.category,
      money(p.totalMvr),
      money(p.gstMvr),
      p.claimable ? money(p.gstMvr) : 0,
    ]),
  ]
  return [
    { name: "Return", rows: summary },
    { name: "Sales (output tax)", rows: sales },
    { name: "Purchases (input tax)", rows: purchases },
  ]
}
