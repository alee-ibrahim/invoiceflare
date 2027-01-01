/** Putting documents in front of customers: PDFs, public links and email. */
import { formatDay } from "@/lib/dates"
import { documentShowsGst } from "@/lib/gst"
import { formatMoney } from "@/lib/money"
import { KIND_LABELS } from "@/lib/status"
import type { Business } from "./business"
import { getBusiness } from "./business"
import { customerStatement, defaultRecipients, getCustomer } from "./customers"
import { now } from "./db"
import type { Scope } from "./db"
import type { SettingsEnv } from "./settings"
import { emailAttachments } from "./attachments"
import type { DocumentDetail } from "./documents"
import { ensureShareToken, getDocument, issueDocument } from "./documents"
import type { EmailEnv } from "./email"
import { emailProblem, mailHtml, sendMail } from "./email"
import { invalid } from "./errors"
import { documentPdf, statementPdf } from "./pdf"
import type { PdfAssets } from "./pdf"

export interface AppEnv extends EmailEnv, SettingsEnv {
  DB: D1Database
  FILES: R2Bucket
  CF_ACCESS_API_TOKEN?: string
}

export async function pdfAssets(bucket: R2Bucket, business: Business): Promise<PdfAssets> {
  if (!business.logoKey) return { logo: null }
  const object = await bucket.get(business.logoKey)
  if (!object) return { logo: null }
  return {
    logo: { bytes: new Uint8Array(await object.arrayBuffer()), type: business.logoType ?? "" },
  }
}

export async function renderDocumentPdf(env: AppEnv, doc: DocumentDetail, business: Business) {
  return documentPdf(business, doc, await pdfAssets(env.FILES, business))
}

/** "Palm-Thatch-Trading-INV-2026-0007.pdf". */
export function pdfFilename(
  business: Pick<Business, "name">,
  doc: Pick<DocumentDetail, "kind" | "number">
) {
  const base = `${business.name || "invoiceflare"}-${doc.number ?? `draft-${doc.kind}`}`
  return `${base.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/-+/g, "-")}.pdf`
}

export const shareUrl = (origin: string, token: string) => `${origin}/s/${token}`

/**
 * Stands for the document's number in a subject or message written while it is
 * still a draft. Sending issues it first, and then fills the number in.
 */
const NUMBER_FIELD = "{number}"

const fillNumber = (text: string, number: string) => text.replaceAll(NUMBER_FIELD, () => number)

/** The subject and message of a document's email, as offered in the send dialog and sent by the cron. */
export function defaultMail(
  business: Business,
  doc: DocumentDetail
): { subject: string; message: string } {
  const name = business.name || "us"
  const number = doc.number ?? NUMBER_FIELD
  const subject = `${KIND_LABELS[doc.kind].one} ${number} from ${name}`
  const lines = [`Dear ${doc.customerName},`]
  if (doc.kind === "invoice") {
    lines.push(
      `Please find attached ${documentShowsGst(business.gstRegistered, doc) ? "tax invoice" : "invoice"} ${number} for ${formatMoney(doc.total, doc.currency)}${doc.dueDate ? `, due on ${formatDay(doc.dueDate)}` : ""}.`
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
  s: Scope,
  request: SendRequest,
  by: string,
  today: string,
  origin: string
): Promise<void> {
  const business = await getBusiness(s)
  const problem = emailProblem(env, business)
  if (problem) throw invalid(problem)
  await issueDocument(s, request.id, by, today)
  const token = await ensureShareToken(s, request.id)
  const doc = await getDocument(s, request.id)
  if (doc.status === "void") throw invalid("This document is void.")
  // Issued above, so it has its number.
  const subject = fillNumber(request.subject, doc.number!)
  const message = fillNumber(request.message, doc.number!)
  const pdf = await renderDocumentPdf(env, doc, business)
  const extra = await emailAttachments(s, env.FILES, doc.id)
  const link = shareUrl(origin, token)
  await sendMail(
    {
      db: s.db,
      bid: s.bid,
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
      subject,
      text: `${message}\n\n${link}`,
      html: mailHtml(business, message, link, `View ${KIND_LABELS[doc.kind].one.toLowerCase()}`),
      attachments: [
        { filename: pdfFilename(business, doc), content: pdf, type: "application/pdf" },
        ...extra,
      ],
    }
  )
  await s.db
    .prepare("UPDATE documents SET sent_at = ? WHERE id = ? AND business_id = ?")
    .bind(now(), doc.id, s.bid)
    .run()
}

/** The recipients the send dialog starts with. */
export async function documentRecipients(s: Scope, doc: DocumentDetail) {
  const customer = await getCustomer(s, doc.customerId)
  return defaultRecipients(customer, customer.contacts, doc.kind === "quote" ? "quote" : "invoice")
}

export async function sendStatement(
  env: AppEnv,
  s: Scope,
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
  const business = await getBusiness(s)
  const statement = await customerStatement(s, input.customerId, input.from, input.to)
  const pdf = await statementPdf(business, statement, await pdfAssets(env.FILES, business))
  const subject = `Statement of account from ${business.name || "us"} (${formatDay(input.from)} to ${formatDay(input.to)})`
  await sendMail(
    {
      db: s.db,
      bid: s.bid,
      env,
      business,
      sentBy: by,
      customerId: input.customerId,
      kind: "statement",
    },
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
export async function sendReminder(
  env: AppEnv,
  s: Scope,
  documentId: string,
  origin: string
): Promise<void> {
  const business = await getBusiness(s)
  const doc = await getDocument(s, documentId)
  const customer = await getCustomer(s, doc.customerId)
  const to = defaultRecipients(customer, customer.contacts, "reminder")
  if (!to.length) throw invalid(`${customer.name} has no email address for reminders.`)
  const token = await ensureShareToken(s, documentId)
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
      db: s.db,
      bid: s.bid,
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
