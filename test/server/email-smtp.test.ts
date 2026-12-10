/**
 * Email through a business's own SMTP account, and the Resend fallback:
 *
 *   - the MIME message and dot-stuffing;
 *   - the SMTP conversation (STARTTLS and TLS), against a scripted server;
 *   - the stored password: encrypted, bound to its business, write-only;
 *   - sendMail end to end on a real D1, with the attempt logged.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test"
import { businessSchema } from "@/lib/schemas"
import type { BusinessInput } from "@/lib/schemas"
import { createBusiness, saveBusiness, smtpPassword } from "@/server/business"
import type { Scope } from "@/server/db"
import { emailProblem, sendMail } from "@/server/email"
import type { EmailEnv } from "@/server/email"
import { openSecret, sealSecret } from "@/server/secrets"
import { buildMime, dotStuff, headerText, smtpSend } from "@/server/smtp"
import type { SmtpConnect, SmtpMessage, SmtpSocket } from "@/server/smtp"
import { setupBindings } from "../helpers/bindings"

const KEY = "test-key-0123456789abcdef0123456789abcdef"
const PASSWORD = "abcd efgh ijkl mnop"

const message = (over: Partial<SmtpMessage> = {}): SmtpMessage => ({
  from: { email: "palm@gmail.com", name: "Palm Thatch" },
  replyTo: "owner@gmail.com",
  to: ["buyer@example.com"],
  cc: ["copy@example.com"],
  subject: "Invoice INV-0001 from Palm Thatch",
  text: "Dear Buyer,\n\nPlease find attached.",
  html: "<p>Dear Buyer,</p>",
  attachments: [
    {
      filename: "Palm-INV-0001.pdf",
      content: new Uint8Array([37, 80, 68, 70]),
      type: "application/pdf",
    },
  ],
  ...over,
})

/** A scripted SMTP server. It records every command and the message data. */
function fakeServer(options: { password?: string; offerTls?: boolean } = {}) {
  const commands: Array<string> = []
  const state = { data: "", tls: false, closed: 0 }
  const encoder = new TextEncoder()

  function socket(greet: boolean): SmtpSocket {
    const toClient = new TransformStream<Uint8Array, Uint8Array>()
    const out = toClient.writable.getWriter()
    const say = (line: string) => void out.write(encoder.encode(`${line}\r\n`))
    if (greet) say("220 smtp.example.com ESMTP ready")
    let buffer = ""
    let inData = false
    const respond = (line: string) => {
      const verb = line.split(" ")[0]!.toUpperCase()
      if (verb === "EHLO") {
        say("250-smtp.example.com at your service")
        if (!state.tls && options.offerTls !== false) say("250-STARTTLS")
        say("250 AUTH LOGIN PLAIN XOAUTH2")
      } else if (verb === "STARTTLS") say("220 2.0.0 Ready to start TLS")
      else if (verb === "AUTH") {
        const [, , creds = ""] = line.split(" ")
        const [, user, pass] = atob(creds).split("\0")
        if (user === "palm@gmail.com" && pass === (options.password ?? PASSWORD))
          say("235 2.7.0 Accepted")
        else say("535-5.7.8 Username and Password not accepted.\r\n535 5.7.8 Learn more")
      } else if (verb === "MAIL" || verb === "RCPT") say("250 2.1.5 OK")
      else if (verb === "DATA") {
        inData = true
        say("354 Go ahead")
      } else if (verb === "QUIT") say("221 2.0.0 closing connection")
      else say("502 5.5.1 Unrecognized command.")
    }
    const writable = new WritableStream<Uint8Array>({
      write(chunk) {
        buffer += new TextDecoder().decode(chunk)
        for (;;) {
          if (inData) {
            const end = buffer.indexOf("\r\n.\r\n")
            if (end === -1) return
            state.data = buffer.slice(0, end)
            buffer = buffer.slice(end + 5)
            inData = false
            say("250 2.0.0 OK 1700000000 queued")
            continue
          }
          const end = buffer.indexOf("\r\n")
          if (end === -1) return
          const line = buffer.slice(0, end)
          buffer = buffer.slice(end + 2)
          commands.push(line)
          respond(line)
        }
      },
    })
    return {
      readable: toClient.readable,
      writable,
      startTls: () => {
        state.tls = true
        commands.push("<tls>")
        return socket(false)
      },
      close: async () => {
        state.closed++
        await out.close().catch(() => undefined)
      },
    }
  }

  const calls: Array<{ host: string; port: number; security: string }> = []
  const connect: SmtpConnect = (host, port, security) => {
    calls.push({ host, port, security })
    if (security === "tls") state.tls = true
    return socket(true)
  }
  return { connect, commands, state, calls }
}

describe("the MIME message", () => {
  it("has the headers, both bodies and the attachment, with CRLF line ends", () => {
    const mime = buildMime(message(), {
      messageId: "<id@gmail.com>",
      date: new Date("2026-12-10T05:00:00Z"),
    })
    const [head, ...rest] = mime.split("\r\n\r\n")
    expect(head).toContain('From: "Palm Thatch" <palm@gmail.com>')
    expect(head).toContain("To: buyer@example.com")
    expect(head).toContain("Cc: copy@example.com")
    expect(head).toContain("Reply-To: owner@gmail.com")
    expect(head).toContain("Subject: Invoice INV-0001 from Palm Thatch")
    expect(head).toContain("Date: Thu, 10 Dec 2026 05:00:00 +0000")
    expect(head).toContain("Message-ID: <id@gmail.com>")
    const body = rest.join("\r\n\r\n")
    expect(body).toContain(btoa("Dear Buyer,\n\nPlease find attached."))
    expect(body).toContain('Content-Disposition: attachment; filename="Palm-INV-0001.pdf"')
    expect(body).toContain(btoa("%PDF"))
    expect(mime.replace(/\r\n/g, "")).not.toContain("\n")
    for (const line of mime.split("\r\n")) expect(line.length).toBeLessThanOrEqual(998)
  })

  it("encodes text that is not ASCII, and keeps headers on one line", () => {
    expect(headerText("Invoice from Ali")).toBe("Invoice from Ali")
    expect(headerText("ފޮނުވި")).toMatch(/^=\?UTF-8\?B\?[A-Za-z0-9+/=]+\?=$/)
    const mime = buildMime(message({ subject: "Hi\r\nBcc: evil@example.com" }), {
      messageId: "<x@y>",
      date: new Date(),
    })
    expect(mime).toContain("Subject: Hi Bcc: evil@example.com")
    expect(mime).not.toMatch(/^Bcc:/m)
  })

  it("dot-stuffs lines that start with a dot", () => {
    expect(dotStuff(".a\r\nb\r\n.c")).toBe("..a\r\nb\r\n..c")
  })
})

describe("the SMTP conversation", () => {
  const config = {
    host: "smtp.gmail.com",
    port: 587,
    security: "starttls" as const,
    username: "palm@gmail.com",
    password: PASSWORD,
  }

  it("upgrades with STARTTLS, logs in and sends to every recipient", async () => {
    const server = fakeServer()
    const id = await smtpSend(config, message(), server.connect)
    expect(id).toMatch(/^<[0-9a-f-]+@gmail\.com>$/)
    expect(server.calls).toEqual([{ host: "smtp.gmail.com", port: 587, security: "starttls" }])
    expect(server.commands.map((c) => c.split(" ").slice(0, 2).join(" "))).toEqual([
      "EHLO gmail.com",
      "STARTTLS",
      "<tls>",
      "EHLO gmail.com",
      "AUTH PLAIN",
      "MAIL FROM:<palm@gmail.com>",
      "RCPT TO:<buyer@example.com>",
      "RCPT TO:<copy@example.com>",
      "DATA",
      "QUIT",
    ])
    expect(server.state.data).toContain(`Message-ID: ${id}`)
    expect(server.state.closed).toBeGreaterThan(0)
  })

  it("speaks TLS from the start on port 465", async () => {
    const server = fakeServer()
    await smtpSend({ ...config, port: 465, security: "tls" }, message(), server.connect)
    expect(server.commands).not.toContain("STARTTLS")
    expect(server.calls[0]).toMatchObject({ port: 465, security: "tls" })
  })

  it("refuses to log in over a connection that cannot be upgraded", async () => {
    const server = fakeServer({ offerTls: false })
    await expect(smtpSend(config, message(), server.connect)).rejects.toThrow(/STARTTLS/)
    expect(server.commands.some((c) => c.startsWith("AUTH"))).toBe(false)
  })

  it("reports a refused login without the password", async () => {
    const server = fakeServer({ password: "something else" })
    const error = await smtpSend(config, message(), server.connect).catch((e: unknown) => e)
    expect(String(error)).toMatch(/SMTP login: 535 5\.7\.8 Username and Password not accepted/)
    expect(String(error)).not.toContain(PASSWORD)
    expect(server.commands.some((c) => c.startsWith("MAIL"))).toBe(false)
  })
})

describe("stored secrets", () => {
  it("open with the same key and business only", async () => {
    const sealed = await sealSecret(KEY, "b1", PASSWORD)
    expect(sealed).not.toContain(PASSWORD)
    expect(await openSecret(KEY, "b1", sealed)).toBe(PASSWORD)
    await expect(openSecret(KEY, "b2", sealed)).rejects.toThrow(/cannot be read/)
    await expect(openSecret("another key", "b1", sealed)).rejects.toThrow(/cannot be read/)
  })
})

describe("sending through a business's SMTP account", () => {
  const bindings = setupBindings()
  let s: Scope

  const settings = (over: Partial<BusinessInput> = {}): BusinessInput =>
    businessSchema.parse({
      name: "Palm",
      invoicePrefix: "INV-",
      invoiceNext: 1,
      quotePrefix: "QUO-",
      quoteNext: 1,
      creditPrefix: "CN-",
      creditNext: 1,
      usdRate: 154_200,
      reminderDays: "",
      emailProvider: "smtp",
      smtpHost: "smtp.gmail.com",
      smtpPort: 465,
      smtpSecurity: "tls",
      smtpUsername: "palm@gmail.com",
      emailFromName: "Palm",
      emailFromAddress: "palm@gmail.com",
      emailReplyTo: "owner@gmail.com",
      ...over,
    })

  beforeEach(async () => {
    s = {
      db: bindings.db,
      bid: await createBusiness(
        bindings.db,
        { name: "Palm", slug: "palm", ownerEmail: "owner@example.com" },
        "admin@example.com"
      ),
    }
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("keeps the password encrypted, write-only, and kept when left empty", async () => {
    await expect(
      saveBusiness(s, settings({ smtpPassword: PASSWORD }), "owner@example.com")
    ).rejects.toThrow(/EMAIL_SECRETS_KEY/)

    let business = await saveBusiness(
      s,
      settings({ smtpPassword: PASSWORD }),
      "owner@example.com",
      KEY
    )
    expect(business.emailProvider).toBe("smtp")
    expect(business.smtp).toEqual({
      host: "smtp.gmail.com",
      port: 465,
      security: "tls",
      username: "palm@gmail.com",
      hasPassword: true,
    })
    expect(JSON.stringify(business)).not.toContain(PASSWORD)
    const row = await s.db
      .prepare("SELECT email_provider, smtp_password FROM businesses WHERE id = ?")
      .bind(s.bid)
      .first<{ email_provider: string; smtp_password: string }>()
    expect(row?.email_provider).toBe("none")
    expect(row?.smtp_password).toMatch(/^v1\./)
    expect(row?.smtp_password).not.toContain(PASSWORD)

    business = await saveBusiness(s, settings({ smtpPassword: "" }), "owner@example.com", KEY)
    expect(business.smtp.hasPassword).toBe(true)
    expect(await smtpPassword(s, KEY)).toBe(PASSWORD)
  })

  it("says what is missing before it can send", async () => {
    let business = await saveBusiness(s, settings(), "owner@example.com", KEY)
    expect(emailProblem({ EMAIL_SECRETS_KEY: KEY }, business)).toMatch(/SMTP password/)
    business = await saveBusiness(s, settings({ smtpPassword: PASSWORD }), "owner@example.com", KEY)
    expect(emailProblem({}, business)).toMatch(/EMAIL_SECRETS_KEY/)
    expect(emailProblem({ EMAIL_SECRETS_KEY: KEY }, business)).toBeNull()
  })

  it("sends, and logs the attempt", async () => {
    const business = await saveBusiness(
      s,
      settings({ smtpPassword: PASSWORD }),
      "owner@example.com",
      KEY
    )
    const server = fakeServer()
    const env: EmailEnv = { EMAIL_SECRETS_KEY: KEY, SMTP_CONNECT: server.connect }
    await sendMail(
      { db: s.db, bid: s.bid, env, business, sentBy: "owner@example.com", kind: "invoice" },
      { ...message(), to: ["buyer@example.com"], cc: [] }
    )
    expect(server.state.data).toContain('From: "Palm" <palm@gmail.com>')
    expect(server.state.data).toContain("Reply-To: owner@gmail.com")
    const log = await s.db
      .prepare("SELECT provider, status, message_id FROM email_log WHERE business_id = ?")
      .bind(s.bid)
      .first<{ provider: string; status: string; message_id: string }>()
    expect(log).toMatchObject({ provider: "smtp", status: "sent" })
    expect(log?.message_id).toMatch(/@gmail\.com>$/)
  })

  it("logs a failed attempt with the server's answer", async () => {
    const business = await saveBusiness(
      s,
      settings({ smtpPassword: "wrong" }),
      "owner@example.com",
      KEY
    )
    const env: EmailEnv = { EMAIL_SECRETS_KEY: KEY, SMTP_CONNECT: fakeServer().connect }
    await expect(
      sendMail(
        { db: s.db, bid: s.bid, env, business, sentBy: "owner@example.com", kind: "invoice" },
        message()
      )
    ).rejects.toThrow(/not sent: SMTP login: 535/)
    const log = await s.db
      .prepare("SELECT status, error FROM email_log WHERE business_id = ?")
      .bind(s.bid)
      .first<{ status: string; error: string }>()
    expect(log?.status).toBe("failed")
    expect(log?.error).not.toContain("wrong")
  })

  it("falls back to Resend when Email Service refuses", async () => {
    const business = await saveBusiness(
      s,
      settings({ emailProvider: "cloudflare", emailFromAddress: "billing@palm.example" }),
      "owner@example.com"
    )
    const fetchMock = vi.fn(() => Promise.resolve(Response.json({ id: "resend-1" })))
    vi.stubGlobal("fetch", fetchMock)
    const env: EmailEnv = {
      EMAIL: {
        send: () => Promise.reject(new Error("sender domain not verified")),
      },
      RESEND_API_KEY: "re_test",
    }
    await sendMail(
      { db: s.db, bid: s.bid, env, business, sentBy: "owner@example.com", kind: "invoice" },
      message()
    )
    expect(fetchMock).toHaveBeenCalledOnce()
    const log = await s.db
      .prepare("SELECT provider, status, message_id FROM email_log WHERE business_id = ?")
      .bind(s.bid)
      .first()
    expect(log).toMatchObject({
      provider: "resend (fallback)",
      status: "sent",
      message_id: "resend-1",
    })
  })
})
