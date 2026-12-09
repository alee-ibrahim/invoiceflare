/**
 * Outgoing email, through a pluggable provider chosen in Settings:
 *
 *   cloudflare  Cloudflare Email Service, through the Worker's EMAIL binding
 *               (send_email in wrangler.jsonc). The From address must be on a
 *               domain onboarded under Email Service → Email Sending.
 *   resend      Resend's HTTP API, with the RESEND_API_KEY secret.
 *   none        No email: documents are shared by link (and PDF download) only.
 *
 * Every attempt, sent or failed, is written to email_log.
 */
import { auditStatement } from "./audit"
import type { Business } from "./business"
import { newId, now } from "./db"
import { AppError } from "./errors"
import { escapeHtml } from "./html"

export interface Attachment {
  filename: string
  content: Uint8Array
  type: string
}

export interface OutgoingMail {
  to: Array<string>
  cc: Array<string>
  subject: string
  text: string
  html: string
  attachments: Array<Attachment>
}

/** The slice of Cloudflare's SendEmail binding this app uses. */
interface SendEmailBinding {
  send(message: {
    from: string | { email: string; name: string }
    to: Array<string>
    cc?: Array<string>
    replyTo?: string
    subject: string
    text: string
    html: string
    attachments?: Array<{
      content: ArrayBuffer | ArrayBufferView | string
      filename: string
      type: string
      disposition: "attachment"
    }>
  }): Promise<{ messageId: string }>
}

export interface EmailEnv {
  EMAIL?: unknown
  RESEND_API_KEY?: string
}

export interface MailContext {
  db: D1Database
  /** The sending business: logs go to it, and the sender is its own. */
  bid: string
  env: EmailEnv
  business: Business
  sentBy: string
  documentId?: string | null
  customerId?: string | null
  kind: "invoice" | "quote" | "credit_note" | "statement" | "reminder"
}

const notConfigured = (message: string) => new AppError(400, "EMAIL_NOT_CONFIGURED", message)

/** Why email can't be sent right now, or null when it can. */
export function emailProblem(env: EmailEnv, business: Business): string | null {
  if (business.emailProvider === "none") return "Email is turned off in Settings."
  if (!business.emailFromAddress) return "Set a From address in Settings."
  if (business.emailProvider === "cloudflare" && !env.EMAIL) {
    return "The Worker has no EMAIL binding (send_email in wrangler.jsonc)."
  }
  if (business.emailProvider === "resend" && !env.RESEND_API_KEY?.trim()) {
    return "The RESEND_API_KEY secret is not set on the Worker."
  }
  return null
}

function base64(bytes: Uint8Array): string {
  let binary = ""
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return btoa(binary)
}

async function viaCloudflare(binding: SendEmailBinding, business: Business, mail: OutgoingMail) {
  const result = await binding.send({
    from: business.emailFromName
      ? { email: business.emailFromAddress, name: business.emailFromName }
      : business.emailFromAddress,
    to: mail.to,
    ...(mail.cc.length ? { cc: mail.cc } : {}),
    ...(business.emailReplyTo ? { replyTo: business.emailReplyTo } : {}),
    subject: mail.subject,
    text: mail.text,
    html: mail.html,
    attachments: mail.attachments.map((a) => ({
      content: a.content,
      filename: a.filename,
      type: a.type,
      disposition: "attachment" as const,
    })),
  })
  return result.messageId
}

async function viaResend(apiKey: string, business: Business, mail: OutgoingMail) {
  const from = business.emailFromName
    ? `${business.emailFromName.replace(/[<>"]/g, "")} <${business.emailFromAddress}>`
    : business.emailFromAddress
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from,
      to: mail.to,
      ...(mail.cc.length ? { cc: mail.cc } : {}),
      ...(business.emailReplyTo ? { reply_to: business.emailReplyTo } : {}),
      subject: mail.subject,
      text: mail.text,
      html: mail.html,
      attachments: mail.attachments.map((a) => ({
        filename: a.filename,
        content: base64(a.content),
        content_type: a.type,
      })),
    }),
  })
  const body = (await response.json().catch(() => ({}))) as { id?: string; message?: string }
  if (!response.ok) throw new Error(body.message ?? `Resend answered ${response.status}`)
  return body.id ?? ""
}

/** Sends, logs the attempt, and throws a readable error if it failed. */
export async function sendMail(ctx: MailContext, mail: OutgoingMail): Promise<void> {
  const problem = emailProblem(ctx.env, ctx.business)
  if (problem) throw notConfigured(problem)
  const total = mail.to.length + mail.cc.length
  if (total === 0) throw new AppError(400, "INVALID", "Add at least one recipient.")
  if (total > 50) throw new AppError(400, "INVALID", "At most 50 recipients.")

  let messageId: string | null = null
  let error: string | null = null
  try {
    messageId =
      ctx.business.emailProvider === "cloudflare"
        ? await viaCloudflare(ctx.env.EMAIL as SendEmailBinding, ctx.business, mail)
        : await viaResend(ctx.env.RESEND_API_KEY!.trim(), ctx.business, mail)
  } catch (e) {
    const code = (e as { code?: unknown }).code
    error =
      `${typeof code === "string" ? `${code}: ` : ""}${e instanceof Error ? e.message : String(e)}`.slice(
        0,
        500
      )
  }

  const id = newId()
  await ctx.db.batch([
    ctx.db
      .prepare(
        `INSERT INTO email_log (id, business_id, at, document_id, customer_id, kind, to_addrs,
          cc_addrs, subject, provider, status, error, message_id, sent_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        id,
        ctx.bid,
        now(),
        ctx.documentId ?? null,
        ctx.customerId ?? null,
        ctx.kind,
        mail.to.join(", "),
        mail.cc.join(", "),
        mail.subject,
        ctx.business.emailProvider,
        error ? "failed" : "sent",
        error,
        messageId,
        ctx.sentBy
      ),
    auditStatement(ctx, {
      actor: ctx.sentBy,
      action: error ? "email.failed" : "email.sent",
      entity: ctx.documentId ? ctx.kind : "customer",
      entityId: ctx.documentId ?? ctx.customerId ?? null,
      summary: `${error ? "Failed to email" : "Emailed"} "${mail.subject}" to ${mail.to.join(", ")}`,
    }),
  ])
  if (error) throw new AppError(502, "EMAIL_FAILED", `The email was not sent: ${error}`)
}

/** A plain, readable HTML body from the message text, with the link as a button. */
export function mailHtml(
  business: Business,
  message: string,
  link: string | null,
  linkLabel: string
) {
  const paragraphs = message
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 14px">${escapeHtml(p).replace(/\n/g, "<br>")}</p>`)
    .join("")
  const button = link
    ? `<p style="margin:20px 0"><a href="${escapeHtml(link)}" style="background:#171717;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none;display:inline-block">${escapeHtml(linkLabel)}</a></p>`
    : ""
  const footer = [
    business.name,
    business.address.replace(/\n/g, ", "),
    business.tin ? `TIN ${business.tin}` : "",
  ]
    .filter(Boolean)
    .map(escapeHtml)
    .join(" · ")
  return `<!doctype html><html><body style="font:15px/1.55 system-ui,-apple-system,Segoe UI,sans-serif;color:#171717;max-width:560px;margin:0 auto;padding:24px">${paragraphs}${button}<hr style="border:0;border-top:1px solid #e5e5e5;margin:24px 0"><p style="color:#737373;font-size:13px;margin:0">${footer}</p></body></html>`
}
