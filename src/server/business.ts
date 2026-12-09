/** The business's own details, numbering and defaults: one row. */
import type { FilingPeriod, GstSector } from "@/lib/mira"
import type { BusinessInput } from "@/lib/schemas"
import type { DocumentKind } from "@/lib/status"
import { formatNumber } from "@/lib/numbering"
import { auditStatement } from "./audit"
import { now } from "./db"

export interface BankAccount {
  bank: string
  accountName: string
  accountNumber: string
  currency: "MVR" | "USD"
}

export interface Business {
  name: string
  address: string
  phone: string
  email: string
  website: string
  tin: string
  gstRegistered: boolean
  gstSector: GstSector
  filingPeriod: FilingPeriod
  defaultTaxRate: number
  hasLogo: boolean
  logoKey: string | null
  logoType: string | null
  bankAccounts: Array<BankAccount>
  invoicePrefix: string
  invoiceNext: number
  quotePrefix: string
  quoteNext: number
  creditPrefix: string
  creditNext: number
  numberPadding: number
  paymentTermsDays: number
  quoteValidityDays: number
  invoiceTerms: string
  quoteTerms: string
  footerNote: string
  usdRate: number
  timeZone: string
  emailProvider: "none" | "cloudflare" | "resend"
  emailFromName: string
  emailFromAddress: string
  emailReplyTo: string
  remindersEnabled: boolean
  reminderDays: Array<number>
  updatedAt: number | null
}

interface BusinessRow {
  name: string
  address: string
  phone: string
  email: string
  website: string
  tin: string
  gst_registered: number
  gst_sector: GstSector
  filing_period: FilingPeriod
  default_tax_rate: number
  logo_key: string | null
  logo_type: string | null
  bank_accounts: string
  invoice_prefix: string
  invoice_next: number
  quote_prefix: string
  quote_next: number
  credit_prefix: string
  credit_next: number
  number_padding: number
  payment_terms_days: number
  quote_validity_days: number
  invoice_terms: string
  quote_terms: string
  footer_note: string
  usd_rate: number
  time_zone: string
  email_provider: Business["emailProvider"]
  email_from_name: string
  email_from_address: string
  email_reply_to: string
  reminders_enabled: number
  reminder_days: string
  updated_at: number | null
}

function parseBanks(json: string): Array<BankAccount> {
  try {
    const value: unknown = JSON.parse(json)
    return Array.isArray(value) ? (value as Array<BankAccount>) : []
  } catch {
    return []
  }
}

export function parseReminderDays(text: string): Array<number> {
  return [
    ...new Set(
      text
        .split(",")
        .map((d) => Number(d.trim()))
        .filter((d) => Number.isInteger(d) && d > 0)
    ),
  ].sort((a, b) => a - b)
}

const toBusiness = (r: BusinessRow): Business => ({
  name: r.name,
  address: r.address,
  phone: r.phone,
  email: r.email,
  website: r.website,
  tin: r.tin,
  gstRegistered: r.gst_registered === 1,
  gstSector: r.gst_sector,
  filingPeriod: r.filing_period,
  defaultTaxRate: r.default_tax_rate,
  hasLogo: r.logo_key !== null,
  logoKey: r.logo_key,
  logoType: r.logo_type,
  bankAccounts: parseBanks(r.bank_accounts),
  invoicePrefix: r.invoice_prefix,
  invoiceNext: r.invoice_next,
  quotePrefix: r.quote_prefix,
  quoteNext: r.quote_next,
  creditPrefix: r.credit_prefix,
  creditNext: r.credit_next,
  numberPadding: r.number_padding,
  paymentTermsDays: r.payment_terms_days,
  quoteValidityDays: r.quote_validity_days,
  invoiceTerms: r.invoice_terms,
  quoteTerms: r.quote_terms,
  footerNote: r.footer_note,
  usdRate: r.usd_rate,
  timeZone: r.time_zone,
  emailProvider: r.email_provider,
  emailFromName: r.email_from_name,
  emailFromAddress: r.email_from_address,
  emailReplyTo: r.email_reply_to,
  remindersEnabled: r.reminders_enabled === 1,
  reminderDays: parseReminderDays(r.reminder_days),
  updatedAt: r.updated_at,
})

export async function getBusiness(db: D1Database): Promise<Business> {
  const row = await db.prepare("SELECT * FROM business WHERE id = 1").first<BusinessRow>()
  if (!row) throw new Error("The business row is missing: apply the migrations.")
  return toBusiness(row)
}

export async function saveBusiness(
  db: D1Database,
  input: BusinessInput,
  by: string
): Promise<Business> {
  await db.batch([
    db
      .prepare(
        `UPDATE business SET name = ?, address = ?, phone = ?, email = ?, website = ?, tin = ?,
          gst_registered = ?, gst_sector = ?, filing_period = ?, default_tax_rate = ?,
          bank_accounts = ?, invoice_prefix = ?, invoice_next = ?, quote_prefix = ?,
          quote_next = ?, credit_prefix = ?, credit_next = ?, number_padding = ?,
          payment_terms_days = ?, quote_validity_days = ?, invoice_terms = ?, quote_terms = ?,
          footer_note = ?, usd_rate = ?, time_zone = ?, email_provider = ?, email_from_name = ?,
          email_from_address = ?, email_reply_to = ?, reminders_enabled = ?, reminder_days = ?,
          updated_at = ?, updated_by = ?
         WHERE id = 1`
      )
      .bind(
        input.name,
        input.address,
        input.phone,
        input.email,
        input.website,
        input.tin,
        input.gstRegistered ? 1 : 0,
        input.gstSector,
        input.filingPeriod,
        input.defaultTaxRate,
        JSON.stringify(input.bankAccounts),
        input.invoicePrefix,
        input.invoiceNext,
        input.quotePrefix,
        input.quoteNext,
        input.creditPrefix,
        input.creditNext,
        input.numberPadding,
        input.paymentTermsDays,
        input.quoteValidityDays,
        input.invoiceTerms,
        input.quoteTerms,
        input.footerNote,
        input.usdRate,
        input.timeZone,
        input.emailProvider,
        input.emailFromName,
        input.emailFromAddress,
        input.emailReplyTo,
        input.remindersEnabled ? 1 : 0,
        parseReminderDays(input.reminderDays).join(","),
        now(),
        by
      ),
    auditStatement(db, {
      actor: by,
      action: "settings.update",
      entity: "business",
      entityId: "1",
      summary: "Updated business settings",
    }),
  ])
  return getBusiness(db)
}

export async function setLogo(
  db: D1Database,
  bucket: R2Bucket,
  file: { bytes: ArrayBuffer; type: string } | null,
  by: string
): Promise<void> {
  const current = await getBusiness(db)
  let key: string | null = null
  if (file) {
    key = `logo/${crypto.randomUUID()}`
    await bucket.put(key, file.bytes, { httpMetadata: { contentType: file.type } })
  }
  await db.batch([
    db
      .prepare(
        "UPDATE business SET logo_key = ?, logo_type = ?, updated_at = ?, updated_by = ? WHERE id = 1"
      )
      .bind(key, file?.type ?? null, now(), by),
    auditStatement(db, {
      actor: by,
      action: file ? "settings.logo" : "settings.logo_remove",
      entity: "business",
      entityId: "1",
      summary: file ? "Uploaded a new logo" : "Removed the logo",
    }),
  ])
  if (current.logoKey) await bucket.delete(current.logoKey)
}

const NEXT_COLUMN: Record<DocumentKind, { prefix: string; next: string }> = {
  invoice: { prefix: "invoice_prefix", next: "invoice_next" },
  quote: { prefix: "quote_prefix", next: "quote_next" },
  credit_note: { prefix: "credit_prefix", next: "credit_next" },
}

/**
 * Takes the next number for a kind of document. The UPDATE ... RETURNING is a
 * single statement, so two documents issued at once can never get the same
 * number; documents.number is UNIQUE as a second line of defence.
 */
export async function takeNumber(
  db: D1Database,
  kind: DocumentKind,
  date: string
): Promise<string> {
  const col = NEXT_COLUMN[kind]
  const row = await db
    .prepare(
      `UPDATE business SET ${col.next} = ${col.next} + 1 WHERE id = 1
       RETURNING ${col.prefix} AS prefix, ${col.next} - 1 AS n, number_padding AS padding`
    )
    .first<{ prefix: string; n: number; padding: number }>()
  if (!row) throw new Error("The business row is missing: apply the migrations.")
  return formatNumber(row.prefix, row.n, row.padding, date)
}

export { formatNumber }
