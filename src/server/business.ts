/** Businesses: their details, numbering and defaults, and creating them. */
import type { DocumentDesign, LogoSize } from "@/lib/design"
import { printedTin } from "@/lib/gst"
import type { FilingPeriod, GstSector } from "@/lib/mira"
import type { BusinessInput, NewBusinessInput } from "@/lib/schemas"
import type { DocumentKind } from "@/lib/status"
import { formatNumber } from "@/lib/numbering"
import { auditStatement } from "./audit"
import type { Scope } from "./db"
import { newId, now } from "./db"
import { AppError, notFound } from "./errors"
import { openSecret, sealSecret } from "./secrets"

export interface BankAccount {
  bank: string
  accountName: string
  accountNumber: string
  currency: "MVR" | "USD"
}

export type EmailProvider = "none" | "cloudflare" | "resend" | "smtp"

export interface SmtpSettings {
  host: string
  port: number
  /** "tls": TLS from the start (port 465); "starttls": upgraded after EHLO (port 587). */
  security: "tls" | "starttls"
  username: string
  hasPassword: boolean
}

export interface Business {
  id: string
  slug: string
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
  emailProvider: EmailProvider
  emailFromName: string
  emailFromAddress: string
  emailReplyTo: string
  /** The business's own SMTP account, for emailProvider "smtp". The password never leaves the server. */
  smtp: SmtpSettings
  remindersEnabled: boolean
  taxableActivityNumber: string
  reminderDays: Array<number>
  /** How its documents look (migration 0011). */
  design: DocumentDesign
  updatedAt: number | null
}

interface BusinessRow {
  id: string
  slug: string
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
  email_provider: "none" | "cloudflare" | "resend"
  /** Migration 0010: the provider when set ('' on rows from before it). */
  email_method: EmailProvider | ""
  smtp_host: string
  smtp_port: number
  smtp_security: SmtpSettings["security"]
  smtp_username: string
  smtp_password: string
  email_from_name: string
  email_from_address: string
  email_reply_to: string
  reminders_enabled: number
  taxable_activity_number: string
  reminder_days: string
  doc_show_name: number
  doc_logo_size: LogoSize
  doc_accent: string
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
  id: r.id,
  slug: r.slug,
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
  emailProvider: r.email_method || r.email_provider,
  emailFromName: r.email_from_name,
  emailFromAddress: r.email_from_address,
  emailReplyTo: r.email_reply_to,
  smtp: {
    host: r.smtp_host,
    port: r.smtp_port,
    security: r.smtp_security,
    username: r.smtp_username,
    hasPassword: r.smtp_password !== "",
  },
  remindersEnabled: r.reminders_enabled === 1,
  taxableActivityNumber: r.taxable_activity_number,
  reminderDays: parseReminderDays(r.reminder_days),
  design: {
    showName: r.doc_show_name !== 0,
    logoSize: r.doc_logo_size,
    accent: r.doc_accent,
  },
  updatedAt: r.updated_at,
})

export async function getBusiness(s: Scope): Promise<Business> {
  const row = await s.db
    .prepare("SELECT * FROM businesses WHERE id = ?")
    .bind(s.bid)
    .first<BusinessRow>()
  if (!row) throw notFound("That business")
  return toBusiness(row)
}

/** Whether the business is GST-registered; src/lib/gst.ts says what follows when it is not. */
export async function isGstRegistered(s: Scope): Promise<boolean> {
  const row = await s.db
    .prepare("SELECT gst_registered FROM businesses WHERE id = ?")
    .bind(s.bid)
    .first<{ gst_registered: number }>()
  if (!row) throw notFound("That business")
  return row.gst_registered === 1
}

/**
 * What an expense costs the business, in MVR: a registered one gets claimable
 * GST back as input tax; without registration it is everything that was paid.
 * `table` is the expenses alias, with its dot.
 */
export function expenseCostSql(registered: boolean, table = ""): string {
  return registered
    ? `${table}amount_mvr - CASE WHEN ${table}gst_claimable = 1 THEN ${table}gst_mvr ELSE 0 END`
    : `${table}amount_mvr`
}

/** The business a URL names, by its slug. */
export async function businessBySlug(
  db: D1Database,
  slug: string
): Promise<{ id: string; slug: string; name: string } | null> {
  return db
    .prepare("SELECT id, slug, name FROM businesses WHERE slug = ? AND archived_at IS NULL")
    .bind(slug.toLowerCase())
    .first<{ id: string; slug: string; name: string }>()
}

export interface BusinessSummary {
  id: string
  slug: string
  name: string
  tin: string
  members: number
  owners: Array<string>
  createdAt: number
  archived: boolean
}

/** Every business in the install, for admins. */
export async function listBusinesses(db: D1Database): Promise<Array<BusinessSummary>> {
  const { results } = await db
    .prepare(
      `SELECT b.id, b.slug, b.name, b.tin, b.gst_registered, b.created_at, b.archived_at,
        (SELECT COUNT(*) FROM memberships m WHERE m.business_id = b.id) AS members,
        (SELECT group_concat(m.email, ', ') FROM memberships m
          WHERE m.business_id = b.id AND m.role = 'owner') AS owners
       FROM businesses b ORDER BY b.archived_at IS NOT NULL, b.name COLLATE NOCASE`
    )
    .all<{
      id: string
      slug: string
      name: string
      tin: string
      gst_registered: number
      created_at: number
      archived_at: number | null
      members: number
      owners: string | null
    }>()
  return results.map((r) => ({
    id: r.id,
    slug: r.slug,
    name: r.name,
    tin: printedTin(r.gst_registered === 1, r.tin),
    members: r.members,
    owners: r.owners ? r.owners.split(", ") : [],
    createdAt: r.created_at,
    archived: r.archived_at !== null,
  }))
}

/** A new business, with its first owner. Admins only (checked by the caller). */
export async function createBusiness(
  db: D1Database,
  input: NewBusinessInput,
  by: string
): Promise<string> {
  if (await db.prepare("SELECT 1 FROM businesses WHERE slug = ?").bind(input.slug).first()) {
    throw new AppError(409, "TAKEN", `The address /b/${input.slug} is already used.`)
  }
  const id = newId()
  const t = now()
  await db.batch([
    db
      .prepare(
        "INSERT INTO businesses (id, slug, name, created_at, created_by) VALUES (?, ?, ?, ?, ?)"
      )
      .bind(id, input.slug, input.name, t, by),
    db
      .prepare(
        "INSERT INTO users (email, created_at, created_by) VALUES (?, ?, ?) ON CONFLICT (email) DO NOTHING"
      )
      .bind(input.ownerEmail, t, by),
    db
      .prepare(
        "INSERT INTO memberships (business_id, email, role, created_at, created_by) VALUES (?, ?, 'owner', ?, ?)"
      )
      .bind(id, input.ownerEmail, t, by),
    auditStatement(
      { db, bid: null },
      {
        actor: by,
        action: "business.create",
        entity: "business",
        entityId: id,
        summary: `Created ${input.name} (/b/${input.slug}) with owner ${input.ownerEmail}`,
      }
    ),
    auditStatement(
      { db, bid: id },
      {
        actor: by,
        action: "business.create",
        entity: "business",
        entityId: id,
        summary: `Business created, owner ${input.ownerEmail}`,
      }
    ),
  ])
  return id
}

export async function setBusinessArchived(
  db: D1Database,
  id: string,
  archived: boolean,
  by: string
): Promise<void> {
  await db.batch([
    db
      .prepare("UPDATE businesses SET archived_at = ? WHERE id = ?")
      .bind(archived ? now() : null, id),
    auditStatement(
      { db, bid: null },
      {
        actor: by,
        action: archived ? "business.archive" : "business.unarchive",
        entity: "business",
        entityId: id,
        summary: `${archived ? "Archived" : "Restored"} a business`,
      }
    ),
  ])
}

/**
 * Saves the settings. A new SMTP password (input.smtpPassword) is encrypted
 * with the EMAIL_SECRETS_KEY secret; left empty, the stored one is kept.
 */
export async function saveBusiness(
  s: Scope,
  input: BusinessInput,
  by: string,
  secretsKey = ""
): Promise<Business> {
  const newPassword = input.smtpPassword ?? ""
  if (newPassword && !secretsKey.trim()) {
    throw new AppError(
      400,
      "EMAIL_NOT_CONFIGURED",
      "Set the EMAIL_SECRETS_KEY secret on the Worker before saving an SMTP password."
    )
  }
  const sealed = newPassword ? await sealSecret(secretsKey, s.bid, newPassword) : null
  await s.db.batch([
    s.db
      .prepare(
        `UPDATE businesses SET name = ?, address = ?, phone = ?, email = ?, website = ?, tin = ?,
          gst_registered = ?, gst_sector = ?, filing_period = ?, default_tax_rate = ?,
          bank_accounts = ?, invoice_prefix = ?, invoice_next = ?, quote_prefix = ?,
          quote_next = ?, credit_prefix = ?, credit_next = ?, number_padding = ?,
          payment_terms_days = ?, quote_validity_days = ?, invoice_terms = ?, quote_terms = ?,
          footer_note = ?, usd_rate = ?, time_zone = ?, email_provider = ?, email_method = ?,
          smtp_host = ?, smtp_port = ?, smtp_security = ?, smtp_username = ?,
          smtp_password = COALESCE(?, smtp_password), email_from_name = ?,
          email_from_address = ?, email_reply_to = ?, reminders_enabled = ?, reminder_days = ?,
          taxable_activity_number = ?, doc_show_name = ?, doc_logo_size = ?, doc_accent = ?,
          updated_at = ?, updated_by = ?
         WHERE id = ?`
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
        input.emailProvider === "smtp" ? "none" : input.emailProvider,
        input.emailProvider,
        input.smtpHost,
        input.smtpPort,
        input.smtpSecurity,
        input.smtpUsername,
        sealed,
        input.emailFromName,
        input.emailFromAddress,
        input.emailReplyTo,
        input.remindersEnabled ? 1 : 0,
        parseReminderDays(input.reminderDays).join(","),
        input.taxableActivityNumber ?? "",
        input.docShowName ? 1 : 0,
        input.docLogoSize,
        input.docAccent,
        now(),
        by,
        s.bid
      ),
    auditStatement(s, {
      actor: by,
      action: "settings.update",
      entity: "business",
      entityId: s.bid,
      summary: "Updated business settings",
    }),
  ])
  return getBusiness(s)
}

/** The business's SMTP password, decrypted, or "" when none is stored. */
export async function smtpPassword(s: Scope, secretsKey: string): Promise<string> {
  const row = await s.db
    .prepare("SELECT smtp_password FROM businesses WHERE id = ?")
    .bind(s.bid)
    .first<{ smtp_password: string }>()
  if (!row?.smtp_password) return ""
  return openSecret(secretsKey, s.bid, row.smtp_password)
}

/** Each business's files live under its own prefix in R2. */
export const filePrefix = (bid: string) => `b/${bid}/`

export async function setLogo(
  s: Scope,
  bucket: R2Bucket,
  file: { bytes: ArrayBuffer; type: string } | null,
  by: string
): Promise<void> {
  const current = await getBusiness(s)
  let key: string | null = null
  if (file) {
    key = `${filePrefix(s.bid)}logo/${crypto.randomUUID()}`
    await bucket.put(key, file.bytes, { httpMetadata: { contentType: file.type } })
  }
  await s.db.batch([
    s.db
      .prepare(
        "UPDATE businesses SET logo_key = ?, logo_type = ?, updated_at = ?, updated_by = ? WHERE id = ?"
      )
      .bind(key, file?.type ?? null, now(), by, s.bid),
    auditStatement(s, {
      actor: by,
      action: file ? "settings.logo" : "settings.logo_remove",
      entity: "business",
      entityId: s.bid,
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
 * Takes the business's next number for a kind of document. The UPDATE ...
 * RETURNING is a single statement, so two documents issued at once can never
 * get the same number; (business_id, number) is UNIQUE as a second line of defence.
 */
export async function takeNumber(s: Scope, kind: DocumentKind, date: string): Promise<string> {
  const col = NEXT_COLUMN[kind]
  const row = await s.db
    .prepare(
      `UPDATE businesses SET ${col.next} = ${col.next} + 1 WHERE id = ?
       RETURNING ${col.prefix} AS prefix, ${col.next} - 1 AS n, number_padding AS padding`
    )
    .bind(s.bid)
    .first<{ prefix: string; n: number; padding: number }>()
  if (!row) throw notFound("That business")
  return formatNumber(row.prefix, row.n, row.padding, date)
}

export { formatNumber }
