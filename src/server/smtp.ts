/**
 * Email through a business's own SMTP account (Gmail with an app password,
 * say), straight from the Worker over TCP (cloudflare:sockets).
 *
 * A small client: EHLO, STARTTLS when asked, AUTH PLAIN (or LOGIN), one
 * message, QUIT. Port 465 is TLS from the start ("tls"); port 587 starts
 * plain and is upgraded ("starttls"). Workers cannot use port 25.
 */

export interface SmtpConfig {
  host: string
  port: number
  security: "tls" | "starttls"
  username: string
  password: string
}

export interface SmtpMessage {
  from: { email: string; name: string }
  replyTo: string
  to: Array<string>
  cc: Array<string>
  subject: string
  text: string
  html: string
  attachments: Array<{ filename: string; content: Uint8Array; type: string }>
}

/** The parts of a cloudflare:sockets Socket this client uses. */
export interface SmtpSocket {
  readonly readable: ReadableStream<Uint8Array>
  readonly writable: WritableStream<Uint8Array>
  startTls(): SmtpSocket
  close(): Promise<void>
}

export type SmtpConnect = (
  host: string,
  port: number,
  security: SmtpConfig["security"]
) => SmtpSocket | Promise<SmtpSocket>

const TIMEOUT_MS = 30_000

async function workerConnect(
  host: string,
  port: number,
  security: SmtpConfig["security"]
): Promise<SmtpSocket> {
  const { connect } = await import("cloudflare:sockets")
  return connect(
    { hostname: host, port },
    { secureTransport: security === "tls" ? "on" : "starttls", allowHalfOpen: false }
  )
}

export class SmtpError extends Error {
  constructor(
    readonly stage: string,
    readonly reply: string
  ) {
    super(`SMTP ${stage}: ${reply}`)
  }
}

/** Reads SMTP replies (one or more "250-…" lines ending with "250 …"). */
class ReplyReader {
  private buffer = ""
  private readonly decoder = new TextDecoder()
  private readonly reader: ReadableStreamDefaultReader<Uint8Array>

  constructor(readable: ReadableStream<Uint8Array>) {
    this.reader = readable.getReader()
  }

  private async line(): Promise<string> {
    for (;;) {
      const end = this.buffer.indexOf("\n")
      if (end !== -1) {
        const line = this.buffer.slice(0, end).replace(/\r$/, "")
        this.buffer = this.buffer.slice(end + 1)
        return line
      }
      const { value, done } = await this.reader.read()
      if (done) throw new SmtpError("connection", "the server closed the connection")
      this.buffer += this.decoder.decode(value, { stream: true })
    }
  }

  async reply(): Promise<{ code: number; lines: Array<string> }> {
    const lines: Array<string> = []
    for (;;) {
      const line = await this.line()
      lines.push(line.slice(4))
      if (!/^\d{3}[ -]/.test(line) && !/^\d{3}$/.test(line)) {
        throw new SmtpError("reply", `unexpected line "${line.slice(0, 80)}"`)
      }
      if (line[3] !== "-") return { code: Number(line.slice(0, 3)), lines }
    }
  }

  release() {
    this.reader.releaseLock()
  }
}

/** Sends one message; resolves with its Message-ID. */
export async function smtpSend(
  config: SmtpConfig,
  message: SmtpMessage,
  connect: SmtpConnect = workerConnect
): Promise<string> {
  const held: { socket?: SmtpSocket } = {}
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new SmtpError("timeout", `no answer within ${TIMEOUT_MS / 1000} s`)),
      TIMEOUT_MS
    )
  })
  try {
    return await Promise.race([
      timeout,
      (async () => {
        held.socket = await connect(config.host, config.port, config.security)
        return session(held, config, message)
      })(),
    ])
  } finally {
    clearTimeout(timer)
    await held.socket?.close().catch(() => undefined)
  }
}

/** Runs the conversation on held.socket (replaced by its TLS socket after STARTTLS). */
async function session(
  held: { socket?: SmtpSocket },
  config: SmtpConfig,
  message: SmtpMessage
): Promise<string> {
  let socket = held.socket!
  let reader = new ReplyReader(socket.readable)
  let writer = socket.writable.getWriter()
  const encoder = new TextEncoder()
  const send = (line: string) => writer.write(encoder.encode(`${line}\r\n`))
  const expect = async (stage: string, ok: Array<number>) => {
    const reply = await reader.reply()
    if (!ok.includes(reply.code)) {
      throw new SmtpError(stage, `${reply.code} ${reply.lines.join(" ")}`.slice(0, 300))
    }
    return reply
  }
  const domain = message.from.email.split("@")[1] || "localhost"

  await expect("greeting", [220])
  await send(`EHLO ${domain}`)
  let capabilities = (await expect("EHLO", [250])).lines.map((l) => l.toUpperCase())

  if (config.security === "starttls") {
    if (!capabilities.some((c) => c.startsWith("STARTTLS"))) {
      throw new SmtpError("STARTTLS", "the server does not offer STARTTLS")
    }
    await send("STARTTLS")
    await expect("STARTTLS", [220])
    reader.release()
    writer.releaseLock()
    socket = socket.startTls()
    held.socket = socket
    reader = new ReplyReader(socket.readable)
    writer = socket.writable.getWriter()
    await send(`EHLO ${domain}`)
    capabilities = (await expect("EHLO", [250])).lines.map((l) => l.toUpperCase())
  }

  const auth = capabilities.find((c) => c.startsWith("AUTH")) ?? ""
  if (/\bPLAIN\b/.test(auth) || !/\bLOGIN\b/.test(auth)) {
    await send(`AUTH PLAIN ${base64Text(`\0${config.username}\0${config.password}`)}`)
    await expect("login", [235])
  } else {
    await send("AUTH LOGIN")
    await expect("login", [334])
    await send(base64Text(config.username))
    await expect("login", [334])
    await send(base64Text(config.password))
    await expect("login", [235])
  }

  await send(`MAIL FROM:<${message.from.email}>`)
  await expect("sender", [250])
  for (const rcpt of [...message.to, ...message.cc]) {
    await send(`RCPT TO:<${rcpt}>`)
    await expect(`recipient ${rcpt}`, [250, 251])
  }
  await send("DATA")
  await expect("DATA", [354])
  const messageId = `<${crypto.randomUUID()}@${domain}>`
  const mime = buildMime(message, { messageId, date: new Date() })
  await writer.write(encoder.encode(`${dotStuff(mime)}\r\n.\r\n`))
  await expect("message", [250])
  await send("QUIT")
  await reader.reply().catch(() => undefined)
  reader.release()
  writer.releaseLock()
  return messageId
}

/** RFC 5321 4.5.2: a line starting with "." gets one more. */
export function dotStuff(mime: string): string {
  return mime.replace(/^\./gm, "..")
}

function base64Bytes(bytes: Uint8Array): string {
  let binary = ""
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return btoa(binary)
}

const base64Text = (text: string) => base64Bytes(new TextEncoder().encode(text))

/** Base64 in 76-character lines, as MIME wants. */
const wrap76 = (b64: string) => b64.replace(/.{1,76}/g, "$&\r\n").replace(/\r\n$/, "")

// oxlint-disable-next-line no-control-regex
const ASCII = /^[\x20-\x7e]*$/

/** An RFC 2047 encoded word when the text is not plain ASCII. */
export function headerText(text: string): string {
  const clean = text.replace(/[\r\n]+/g, " ")
  return ASCII.test(clean) ? clean : `=?UTF-8?B?${base64Text(clean)}?=`
}

function mailbox(email: string, name: string): string {
  const clean = name.replace(/[\r\n]+/g, " ").trim()
  if (!clean) return `<${email}>`
  const display = ASCII.test(clean) ? `"${clean.replace(/["\\]/g, "\\$&")}"` : headerText(clean)
  return `${display} <${email}>`
}

/** A filename parameter, RFC 2231-encoded when it is not plain ASCII. */
function filenameParam(name: string, param: "name" | "filename"): string {
  const clean = name.replace(/[\r\n"\\]+/g, "_")
  return ASCII.test(clean)
    ? `${param}="${clean}"`
    : `${param}*=UTF-8''${encodeURIComponent(clean).replace(/'/g, "%27")}`
}

const boundary = () => `=_if_${crypto.randomUUID().replace(/-/g, "")}`

/** The message as MIME text with CRLF line ends: text and HTML, then attachments. */
export function buildMime(message: SmtpMessage, meta: { messageId: string; date: Date }): string {
  const mixed = boundary()
  const alt = boundary()
  const headers = [
    `From: ${mailbox(message.from.email, message.from.name)}`,
    `To: ${message.to.join(", ")}`,
    ...(message.cc.length ? [`Cc: ${message.cc.join(", ")}`] : []),
    ...(message.replyTo ? [`Reply-To: ${message.replyTo}`] : []),
    `Subject: ${headerText(message.subject)}`,
    `Date: ${meta.date.toUTCString().replace("GMT", "+0000")}`,
    `Message-ID: ${meta.messageId}`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/mixed; boundary="${mixed}"`,
  ]
  const parts = [
    `--${mixed}`,
    `Content-Type: multipart/alternative; boundary="${alt}"`,
    "",
    `--${alt}`,
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    wrap76(base64Text(message.text)),
    `--${alt}`,
    "Content-Type: text/html; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    wrap76(base64Text(message.html)),
    `--${alt}--`,
  ]
  for (const a of message.attachments) {
    parts.push(
      `--${mixed}`,
      `Content-Type: ${a.type || "application/octet-stream"}; ${filenameParam(a.filename, "name")}`,
      "Content-Transfer-Encoding: base64",
      `Content-Disposition: attachment; ${filenameParam(a.filename, "filename")}`,
      "",
      wrap76(base64Bytes(a.content))
    )
  }
  parts.push(`--${mixed}--`)
  return [...headers, "", ...parts].join("\r\n")
}
