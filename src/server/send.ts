/** Putting documents in front of customers: PDFs, public links and email. */
import { formatDay } from "@/lib/dates"
import { formatMoney } from "@/lib/money"
import { KIND_LABELS } from "@/lib/status"
import type { Business } from "./business"
import { getBusiness } from "./business"
import { customerStatement, defaultRecipients, getCustomer } from "./customers"
import { now } from "./db"
import type { DocumentDetail } from "./documents"
import { ensureShareToken, getDocument, issueDocument } from "./documents"
import type { EmailEnv } from "./email"
import { emailProblem, mailHtml, sendMail } from "./email"
import { invalid } from "./errors"
import { documentPdf, statementPdf } from "./pdf"
import type { PdfAssets } from "./pdf"
import type { SettingsEnv } from "./settings"
import { publicHost } from "./settings"

export interface AppEnv extends EmailEnv, SettingsEnv {
  DB: D1Database
  FILES: R2Bucket
}

export async function pdfAssets(bucket: R2Bucket, business: Business): Promise<PdfAssets> {
  if (!business.logoKey) return { logo: null }
  const object = await bucket.get(business.logoKey)
  if (!object) return { logo: null }
  return {
    logo: { bytes: new Uint8Array(await object.arrayBuffer()), type: business.logoType ?? "" },
  }
}

export async function renderDocumentPdf(env: AppEnv, doc: DocumentDetail, business?: Business) {
  const b = business ?? (await getBusiness(env.DB))
  return documentPdf(b, doc, await pdfAssets(env.FILES, b))
}

/** "Palm-Thatch-Trading-INV-2026-0007.pdf". */
export function pdfFilename(
  business: Pick<Business, "name">,
  doc: Pick<DocumentDetail, "kind" | "number">
) {
  const base = `${business.name || "invoiceflare"}-${doc.number ?? `draft-${doc.kind}`}`
  return `${base.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/-+/g, "-")}.pdf`
}

/** Where public links point. In local development, the request's own origin. */
export function linkOrigin(env: SettingsEnv, requestUrl?: URL): string {
  if (
    requestUrl &&
    (requestUrl.hostname === "localhost" || requestUrl.hostname.endsWith(".localhost"))
  ) {
    return requestUrl.origin
  }
  return `https://${publicHost(env)}`
}

export const shareUrl = (origin: string, token: string) => `${origin}/s/${token}`

/** The subject and message offered in the send dialog. */
export function defaultMail(
  business: Business,
  doc: DocumentDetail
): { subject: string; message: string } {
  const label = KIND_LABELS[doc.kind].one.toLowerCase()
  const name = business.name || "us"
  const number = doc.number ?? `draft ${label}`
  const subject = `${KIND_LABELS[doc.kind].one} ${number} from ${name}`
  const lines = [`Dear ${doc.customerName},`]
  if (doc.kind === "invoice") {
    lines.push(
      `Please find attached tax invoice ${number} for ${formatMoney(doc.total, doc.currency)}${doc.dueDate ? `, due on ${formatDay(doc.dueDate)}` : ""}.`
    )
  } else if (doc.kind === "quote") {
    lines.push(
      `Please find attached our quotation ${number} for ${formatMoney(doc.total, doc.currency)}${doc.validUntil ? `, valid until ${formatDay(doc.validUntil)}` : ""}.`
    )
  } else {
    lines.push(
      `Please find attached credit note ${number} for ${formatMoney(doc.total, doc.currency)}${doc.creditedInvoice?.number ? ` against invoice ${doc.creditedInvoice.number}` : ""}.`
    )
  }
  lines.push("You can also view and download it with the link below.", `Thank you,\n${name}`)
  return { subject, message: lines.join("\n\n") }
}

export interface SendRequest {
  id: string
  to: Array<string>
  cc: Array<string>
  subject: string
  message: string
}

/**
 * Emails a document with its PDF attached and its public link in the body.
 * A draft is issued first (it gets its number), so what is sent is final.
 */
export async function sendDocument(
  env: AppEnv,
  request: SendRequest,
  by: string,
  today: string,
  origin: string
): Promise<void> {
  const business = await getBusiness(env.DB)
  const problem = emailProblem(env, business)
  if (problem) throw invalid(problem)
  await issueDocument(env.DB, request.id, by, today)
  const token = await ensureShareToken(env.DB, request.id)
  const doc = await getDocument(env.DB, request.id)
  if (doc.status === "void") throw invalid("This document is void.")
  const pdf = await renderDocumentPdf(env, doc, business)
  const link = shareUrl(origin, token)
  await sendMail(
    {
      db: env.DB,
      env,
      business,
      sentBy: by,
      documentId: doc.id,
      customerId: doc.customerId,
      kind: doc.kind,
    },
    {
      to: request.to,
      cc: request.cc,
      subject: request.subject,
      text: `${request.message}\n\n${link}`,
      html: mailHtml(
        business,
        request.message,
        link,
        `View ${KIND_LABELS[doc.kind].one.toLowerCase()}`
      ),
      attachments: [
        { filename: pdfFilename(business, doc), content: pdf, type: "application/pdf" },
      ],
    }
  )
  await env.DB.prepare("UPDATE documents SET sent_at = ? WHERE id = ?").bind(now(), doc.id).run()
}

/** The recipients the send dialog starts with. */
export async function documentRecipients(db: D1Database, doc: DocumentDetail) {
  const customer = await getCustomer(db, doc.customerId)
  return defaultRecipients(customer, customer.contacts, doc.kind === "quote" ? "quote" : "invoice")
}

export async function sendStatement(
  env: AppEnv,
  input: {
    customerId: string
    from: string
    to: string
    recipients: Array<string>
    cc: Array<string>
    message: string
  },
  by: string
): Promise<void> {
  const business = await getBusiness(env.DB)
  const statement = await customerStatement(env.DB, input.customerId, input.from, input.to)
  const pdf = await statementPdf(business, statement, await pdfAssets(env.FILES, business))
  const subject = `Statement of account from ${business.name || "us"} (${formatDay(input.from)} to ${formatDay(input.to)})`
  await sendMail(
    { db: env.DB, env, business, sentBy: by, customerId: input.customerId, kind: "statement" },
    {
      to: input.recipients,
      cc: input.cc,
      subject,
      text: input.message,
      html: mailHtml(business, input.message, null, ""),
      attachments: [
        {
          filename: `${(business.name || "statement").replace(/[^A-Za-z0-9._-]+/g, "-")}-statement-${input.to}.pdf`,
          content: pdf,
          type: "application/pdf",
        },
      ],
    }
  )
}

/** An overdue reminder, from the cron. Recipients are the contacts flagged for reminders. */
export async function sendReminder(env: AppEnv, documentId: string, origin: string): Promise<void> {
  const business = await getBusiness(env.DB)
  const doc = await getDocument(env.DB, documentId)
  const customer = await getCustomer(env.DB, doc.customerId)
  const to = defaultRecipients(customer, customer.contacts, "reminder")
  if (!to.length) throw invalid(`${customer.name} has no email address for reminders.`)
  const token = await ensureShareToken(env.DB, documentId)
  const link = shareUrl(origin, token)
  const pdf = await renderDocumentPdf(env, doc, business)
  const message = [
    `Dear ${doc.customerName},`,
    `This is a friendly reminder that invoice ${doc.number} for ${formatMoney(doc.total, doc.currency)} was due on ${formatDay(doc.dueDate)}. The balance outstanding is ${formatMoney(doc.balance, doc.currency)}.`,
    "If you have already paid, thank you, and please ignore this message.",
    `Kind regards,\n${business.name}`,
  ].join("\n\n")
  await sendMail(
    {
      db: env.DB,
      env,
      business,
      sentBy: "cron",
      documentId,
      customerId: doc.customerId,
      kind: "reminder",
    },
    {
      to,
      cc: [],
      subject: `Reminder: invoice ${doc.number} is overdue`,
      text: `${message}\n\n${link}`,
      html: mailHtml(business, message, link, "View invoice"),
      attachments: [
        { filename: pdfFilename(business, doc), content: pdf, type: "application/pdf" },
      ],
    }
  )
}
