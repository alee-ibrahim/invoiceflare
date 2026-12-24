/**
 * Imports from CSV or XLSX, already parsed into rows by the browser. Every row
 * is checked first; nothing is written unless `commit` is set, so the page can
 * show what would happen. Column names are matched loosely (case, spaces and
 * punctuation don't matter) against the names in IMPORT_COLUMNS.
 *
 * Imported invoices and quotes keep the numbers they had: they are history.
 */
import { isValidDate } from "@/lib/dates"
import { NO_GST } from "@/lib/gst"
import { FX_SCALE, parseFx, parseMoney, parseQuantity, toMvr } from "@/lib/money"
import { excelSerialToDate } from "@/lib/sheets"
import type { TaxCategory } from "@/lib/totals"
import { computeTotals, mvrTotals } from "@/lib/totals"
import type { ImportType } from "@/lib/imports"
import { IMPORT_COLUMNS } from "@/lib/imports"
import { auditStatement } from "./audit"
import { isGstRegistered } from "./business"
import { newId, now } from "./db"
import type { Scope } from "./db"
import { refreshInvoice } from "./documents"

export const normalizeHeader = (h: string) =>
  h
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "")

/** Rows of strings with a header row -> records keyed by normalized column name. */
export function toRecords(
  rows: ReadonlyArray<ReadonlyArray<string>>
): Array<Record<string, string>> {
  const [header, ...body] = rows
  if (!header) return []
  const keys = header.map(normalizeHeader)
  return body.map((row) => Object.fromEntries(keys.map((k, i) => [k, (row[i] ?? "").trim()])))
}

/** "2026-07-19", "19/07/2026", "19-07-2026" or an Excel serial -> "2026-07-19". */
export function parseImportDate(value: string): string | null {
  const v = value.trim()
  if (!v) return null
  if (/^\d{4}-\d{2}-\d{2}/.test(v)) return isValidDate(v.slice(0, 10)) ? v.slice(0, 10) : null
  const dmy = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(v)
  if (dmy) {
    const date = `${dmy[3]}-${dmy[2]!.padStart(2, "0")}-${dmy[1]!.padStart(2, "0")}`
    return isValidDate(date) ? date : null
  }
  if (/^\d{4,6}(\.\d+)?$/.test(v)) return excelSerialToDate(Number(v))
  return null
}

/** "8", "8%", "0", "zero", "exempt", "out of scope" -> category and rate. */
export function parseGst(
  value: string,
  fallback: number
): { category: TaxCategory; rate: number } | null {
  const v = value.trim().toLowerCase().replace("%", "")
  if (!v) return { category: "standard", rate: fallback }
  if (v === "exempt") return { category: "exempt", rate: 0 }
  if (v === "zero" || v === "0" || v === "zero-rated" || v === "zero rated")
    return { category: "zero", rate: 0 }
  if (v.replace(/[\s_-]/g, "") === "outofscope") return { category: "out_of_scope", rate: 0 }
  const n = Number(v)
  if (!Number.isFinite(n) || n < 0 || n > 100) return null
  // "0.08" is a fraction; "8" a percentage.
  const pct = n > 0 && n < 1 ? n * 100 : n
  return { category: "standard", rate: Math.round(pct * 100) }
}

export type { ImportType }

export interface RowResult {
  row: number
  ok: boolean
  message: string
}

export interface ImportResult {
  type: ImportType
  committed: boolean
  results: Array<RowResult>
  created: number
  errors: number
}

interface Ctx extends Scope {
  by: string
  today: string
  defaultTaxRate: number
  /** False: imported documents carry no GST and a gst_rate column is ignored. */
  gstRegistered: boolean
  commit: boolean
}

async function customerIdByName(ctx: Ctx, name: string, tin: string, cache: Map<string, string>) {
  const key = name.trim().toLowerCase()
  const cached = cache.get(key)
  if (cached) return { id: cached, created: false }
  const row = await ctx.db
    .prepare("SELECT id FROM customers WHERE business_id = ? AND name = ? COLLATE NOCASE LIMIT 1")
    .bind(ctx.bid, name.trim())
    .first<{ id: string }>()
  if (row) {
    cache.set(key, row.id)
    return { id: row.id, created: false }
  }
  const id = newId()
  if (ctx.commit) {
    const t = now()
    await ctx.db
      .prepare(
        "INSERT INTO customers (id, business_id, name, tin, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)"
      )
      .bind(id, ctx.bid, name.trim(), tin, t, t)
      .run()
  }
  cache.set(key, id)
  return { id, created: true }
}

async function importCustomers(
  ctx: Ctx,
  records: Array<Record<string, string>>
): Promise<Array<RowResult>> {
  const results: Array<RowResult> = []
  const seen = new Set<string>()
  for (const [i, r] of records.entries()) {
    const row = i + 2
    const name = r.name ?? ""
    if (!name) {
      results.push({ row, ok: false, message: "No name." })
      continue
    }
    const existing = await ctx.db
      .prepare("SELECT id FROM customers WHERE business_id = ? AND name = ? COLLATE NOCASE")
      .bind(ctx.bid, name)
      .first()
    if (existing || seen.has(name.toLowerCase())) {
      results.push({ row, ok: false, message: `${name} already exists; skipped.` })
      continue
    }
    seen.add(name.toLowerCase())
    const currency = (r.currency || "MVR").toUpperCase()
    if (currency !== "MVR" && currency !== "USD") {
      results.push({ row, ok: false, message: `Currency must be MVR or USD, not ${currency}.` })
      continue
    }
    const terms = r.payment_terms_days ? Number(r.payment_terms_days) : null
    if (terms !== null && (!Number.isInteger(terms) || terms < 0 || terms > 365)) {
      results.push({ row, ok: false, message: "Payment terms must be whole days." })
      continue
    }
    if (ctx.commit) {
      const id = newId()
      const t = now()
      const statements = [
        ctx.db
          .prepare(
            `INSERT INTO customers (id, business_id, name, tin, address, phone, email, notes, currency, payment_terms_days, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            id,
            ctx.bid,
            name,
            r.tin ?? "",
            r.address ?? "",
            r.phone ?? "",
            (r.email ?? "").toLowerCase(),
            r.notes ?? "",
            currency,
            terms,
            t,
            t
          ),
      ]
      if (r.contact_name) {
        statements.push(
          ctx.db
            .prepare(
              "INSERT INTO customer_contacts (id, customer_id, position, name, role, emails, phone) VALUES (?, ?, 0, ?, ?, ?, ?)"
            )
            .bind(
              newId(),
              id,
              r.contact_name,
              r.contact_role ?? "",
              (r.contact_email ?? "").toLowerCase(),
              r.contact_phone ?? ""
            )
        )
      }
      await ctx.db.batch(statements)
    }
    results.push({ row, ok: true, message: `${name}` })
  }
  return results
}

async function importDocuments(
  ctx: Ctx,
  kind: "invoice" | "quote",
  records: Array<Record<string, string>>
): Promise<Array<RowResult>> {
  const results: Array<RowResult> = []
  // Rows with the same number are the lines of one document.
  const groups = new Map<string, Array<{ row: number; r: Record<string, string> }>>()
  records.forEach((r, i) => {
    const number = r.number ?? ""
    const list = groups.get(number) ?? []
    list.push({ row: i + 2, r })
    groups.set(number, list)
  })
  const customers = new Map<string, string>()
  for (const [number, rows] of groups) {
    const first = rows[0]!
    const fail = (message: string) => {
      for (const { row } of rows) results.push({ row, ok: false, message })
    }
    if (!number) {
      fail("No document number.")
      continue
    }
    const dup = await ctx.db
      .prepare("SELECT 1 FROM documents WHERE business_id = ? AND kind = ? AND number = ?")
      .bind(ctx.bid, kind, number)
      .first()
    if (dup) {
      fail(`${number} already exists; skipped.`)
      continue
    }
    const r = first.r
    const issueDate = parseImportDate(r.issue_date ?? "")
    if (!issueDate) {
      fail(`${number}: issue date not understood (use YYYY-MM-DD or DD/MM/YYYY).`)
      continue
    }
    const secondDate = parseImportDate((kind === "invoice" ? r.due_date : r.valid_until) ?? "")
    const currency = (r.currency || "MVR").toUpperCase()
    if (currency !== "MVR" && currency !== "USD") {
      fail(`${number}: currency must be MVR or USD.`)
      continue
    }
    const fx = currency === "MVR" ? FX_SCALE : parseFx(r.exchange_rate ?? "")
    if (!fx) {
      fail(`${number}: a USD document needs an exchange_rate (MVR per USD).`)
      continue
    }
    if (!r.customer) {
      fail(`${number}: no customer.`)
      continue
    }
    const lines = []
    let lineError: string | null = null
    for (const { r: lr } of rows) {
      const quantity = parseQuantity(lr.quantity ?? "")
      const rate = parseMoney(lr.rate ?? "")
      const gst = ctx.gstRegistered
        ? parseGst(lr.gst_rate ?? "", ctx.defaultTaxRate)
        : { category: NO_GST.taxCategory, rate: NO_GST.taxRate }
      if (!lr.description) lineError = "a line has no description"
      else if (quantity === null) lineError = `quantity "${lr.quantity}" is not a number`
      else if (rate === null) lineError = `rate "${lr.rate}" is not an amount`
      else if (!gst) lineError = `GST rate "${lr.gst_rate}" not understood`
      if (lineError) break
      lines.push({
        description: lr.description!,
        unit: lr.unit ?? "",
        quantity: quantity!,
        rate: rate!,
        taxCategory: gst!.category,
        taxRate: gst!.rate,
      })
    }
    if (lineError) {
      fail(`${number}: ${lineError}.`)
      continue
    }
    const totals = computeTotals(lines, "document")
    const mvr = mvrTotals(totals, fx)
    const statusIn = (r.status ?? "").toLowerCase()
    const allowed =
      kind === "invoice"
        ? ["", "draft", "sent", "paid", "void"]
        : ["", "draft", "sent", "accepted", "declined", "expired"]
    if (!allowed.includes(statusIn)) {
      fail(`${number}: status must be one of ${allowed.filter(Boolean).join(", ")}.`)
      continue
    }
    const paidAmount =
      kind === "invoice" && r.amount_paid
        ? parseMoney(r.amount_paid)
        : statusIn === "paid"
          ? totals.total
          : 0
    if (paidAmount === null || paidAmount < 0 || paidAmount > totals.total) {
      fail(`${number}: amount_paid must be between 0 and the total.`)
      continue
    }
    const paidDate = parseImportDate(r.paid_date ?? "") ?? secondDate ?? issueDate

    const { id: customerId, created } = await customerIdByName(
      ctx,
      r.customer,
      r.customer_tin ?? "",
      customers
    )
    if (ctx.commit) {
      const customer = await ctx.db
        .prepare("SELECT name, tin, address FROM customers WHERE id = ? AND business_id = ?")
        .bind(customerId, ctx.bid)
        .first<{ name: string; tin: string; address: string }>()
      const id = newId()
      const t = now()
      const status =
        statusIn === "" || statusIn === "paid" ? (kind === "invoice" ? "sent" : "sent") : statusIn
      await ctx.db.batch([
        ctx.db
          .prepare(
            `INSERT INTO documents (id, business_id, kind, number, status, customer_id, customer_name, customer_tin, customer_address,
              issue_date, due_date, valid_until, reference, currency, exchange_rate, tax_mode, subtotal, tax_total, total,
              subtotal_mvr, tax_total_mvr, total_mvr, issued_at, created_by, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'document', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            id,
            ctx.bid,
            kind,
            status === "draft" ? null : number,
            status,
            customerId,
            customer?.name ?? r.customer,
            customer?.tin || r.customer_tin || "",
            customer?.address ?? "",
            issueDate,
            kind === "invoice" ? secondDate : null,
            kind === "quote" ? secondDate : null,
            r.reference ?? "",
            currency,
            fx,
            totals.subtotal,
            totals.taxTotal,
            totals.total,
            mvr.subtotalMvr,
            mvr.taxTotalMvr,
            mvr.totalMvr,
            status === "draft" ? null : t,
            ctx.by,
            t,
            t
          ),
        ...lines.map((l, position) =>
          ctx.db
            .prepare(
              `INSERT INTO document_lines (id, document_id, position, description, unit, quantity, rate, tax_category, tax_rate, amount, tax)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .bind(
              newId(),
              id,
              position,
              l.description,
              l.unit,
              l.quantity,
              l.rate,
              l.taxCategory,
              totals.lines[position]!.taxRate,
              totals.lines[position]!.amount,
              totals.lines[position]!.tax
            )
        ),
        ...(paidAmount > 0
          ? [
              ctx.db
                .prepare(
                  `INSERT INTO payments (id, business_id, invoice_id, customer_id, date, amount, amount_mvr, method, reference, notes, created_by, created_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, 'other', '', 'Imported', ?, ?)`
                )
                .bind(
                  newId(),
                  ctx.bid,
                  id,
                  customerId,
                  paidDate,
                  paidAmount,
                  toMvr(paidAmount, fx),
                  ctx.by,
                  t
                ),
            ]
          : []),
      ])
      if (kind === "invoice" && status !== "draft" && status !== "void")
        await refreshInvoice(ctx, id, ctx.today)
    }
    rows.forEach(({ row }, i) =>
      results.push({
        row,
        ok: true,
        message:
          i === 0
            ? `${number}: ${rows.length} line${rows.length === 1 ? "" : "s"}, ${currency} ${(totals.total / 100).toFixed(2)}${created ? ` (new customer ${r.customer})` : ""}`
            : `${number}: line ${i + 1}`,
      })
    )
  }
  return results.sort((a, b) => a.row - b.row)
}

async function importPayments(
  ctx: Ctx,
  records: Array<Record<string, string>>
): Promise<Array<RowResult>> {
  const results: Array<RowResult> = []
  const methods = ["bank_transfer", "cash", "cheque", "card", "other"]
  for (const [i, r] of records.entries()) {
    const row = i + 2
    const invoice = await ctx.db
      .prepare(
        "SELECT id, customer_id, total, paid, credited, exchange_rate, status FROM documents WHERE business_id = ? AND kind = 'invoice' AND number = ?"
      )
      .bind(ctx.bid, r.invoice_number ?? "")
      .first<{
        id: string
        customer_id: string
        total: number
        paid: number
        credited: number
        exchange_rate: number
        status: string
      }>()
    const date = parseImportDate(r.date ?? "")
    const amount = parseMoney(r.amount ?? "")
    const method = normalizeHeader(r.method || "other")
      .replace("bank", "bank_transfer")
      .replace("bank_transfer_transfer", "bank_transfer")
    if (!invoice)
      results.push({ row, ok: false, message: `No invoice numbered ${r.invoice_number}.` })
    else if (invoice.status === "draft" || invoice.status === "void")
      results.push({ row, ok: false, message: `${r.invoice_number} is ${invoice.status}.` })
    else if (!date) results.push({ row, ok: false, message: "Date not understood." })
    else if (!amount || amount <= 0)
      results.push({ row, ok: false, message: "Amount must be above zero." })
    else if (amount > invoice.total - invoice.paid - invoice.credited)
      results.push({ row, ok: false, message: `More than is owed on ${r.invoice_number}.` })
    else if (!methods.includes(method))
      results.push({ row, ok: false, message: `Method must be one of ${methods.join(", ")}.` })
    else {
      if (ctx.commit) {
        await ctx.db
          .prepare(
            `INSERT INTO payments (id, business_id, invoice_id, customer_id, date, amount, amount_mvr, method, bank, reference, notes, created_by, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            newId(),
            ctx.bid,
            invoice.id,
            invoice.customer_id,
            date,
            amount,
            toMvr(amount, invoice.exchange_rate),
            method,
            r.bank ?? "",
            r.reference ?? "",
            r.notes ?? "",
            ctx.by,
            now()
          )
          .run()
        await refreshInvoice(ctx, invoice.id, ctx.today)
        // Later rows for the same invoice see this payment.
      }
      invoice.paid += amount
      results.push({ row, ok: true, message: `${r.invoice_number}: ${(amount / 100).toFixed(2)}` })
    }
  }
  return results
}

export async function runImport(
  s: Scope,
  opts: {
    type: ImportType
    rows: Array<Array<string>>
    commit: boolean
    by: string
    today: string
    defaultTaxRate: number
  }
): Promise<ImportResult> {
  const db = s.db
  const records = toRecords(opts.rows)
  const columns = IMPORT_COLUMNS[opts.type]
  const header = new Set((opts.rows[0] ?? []).map(normalizeHeader))
  const missing = columns.required.filter((c) => !header.has(c))
  if (missing.length) {
    return {
      type: opts.type,
      committed: false,
      results: [
        {
          row: 1,
          ok: false,
          message: `Missing column${missing.length > 1 ? "s" : ""}: ${missing.join(", ")}.`,
        },
      ],
      created: 0,
      errors: 1,
    }
  }
  const ctx: Ctx = {
    db,
    bid: s.bid,
    by: opts.by,
    today: opts.today,
    defaultTaxRate: opts.defaultTaxRate,
    gstRegistered: await isGstRegistered(s),
    commit: opts.commit,
  }
  const results =
    opts.type === "customers"
      ? await importCustomers(ctx, records)
      : opts.type === "payments"
        ? await importPayments(ctx, records)
        : await importDocuments(ctx, opts.type === "invoices" ? "invoice" : "quote", records)
  const created = results.filter((r) => r.ok).length
  if (opts.commit && created) {
    await auditStatement(s, {
      actor: opts.by,
      action: "import.run",
      entity: "system",
      summary: `Imported ${opts.type}: ${created} rows ok, ${results.length - created} skipped`,
    }).run()
  }
  return {
    type: opts.type,
    committed: opts.commit,
    results,
    created,
    errors: results.length - created,
  }
}
