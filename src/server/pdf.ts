/**
 * Quotes, tax invoices, credit notes and statements as PDFs, drawn in the
 * Worker with pdf-lib (pure JavaScript, no browser). A4, Helvetica.
 *
 * A tax invoice carries what MIRA asks for (docs/mira.md): the words "TAX
 * INVOICE", the supplier's and the buyer's name, address and TIN, the invoice
 * number and date, each line's description and quantity, the value before and
 * after GST and the GST charged, and the MVR figures when it is in another
 * currency.
 */
import type { PDFFont, PDFImage, PDFPage, RGB } from "pdf-lib"
import { PDFDocument, StandardFonts, degrees, rgb } from "pdf-lib"
import { formatDayNumeric } from "@/lib/dates"
import { formatAmount, formatFx, formatQuantity, formatRate } from "@/lib/money"
import { KIND_LABELS } from "@/lib/status"
import { TAX_CATEGORY_LABELS } from "@/lib/totals"
import type { Business } from "./business"
import type { Statement } from "./customers"
import type { DocumentDetail } from "./documents"

const A4 = { width: 595.28, height: 841.89 }
const MARGIN = 42
const INK = rgb(0.09, 0.09, 0.09)
const MUTED = rgb(0.42, 0.42, 0.42)
const RULE = rgb(0.85, 0.85, 0.85)
const FILL = rgb(0.955, 0.955, 0.955)

/** WinAnsi is all the standard fonts can draw; anything else becomes "?". */
const WIN_ANSI_EXTRA = new Set("€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ")
export function safeText(text: string): string {
  let out = ""
  for (const ch of text.replace(/\r/g, "")) {
    const code = ch.codePointAt(0)!
    if (
      ch === "\n" ||
      (code >= 0x20 && code <= 0x7e) ||
      (code >= 0xa0 && code <= 0xff) ||
      WIN_ANSI_EXTRA.has(ch)
    ) {
      out += ch
    } else if (ch === "\t") {
      out += " "
    } else {
      out += "?"
    }
  }
  return out
}

/** Splits text into lines no wider than `width`, breaking at spaces (or anywhere, for long words). */
export function wrap(text: string, font: PDFFont, size: number, width: number): Array<string> {
  const lines: Array<string> = []
  for (const paragraph of safeText(text).split("\n")) {
    let line = ""
    for (const word of paragraph.split(/ +/)) {
      const candidate = line ? `${line} ${word}` : word
      if (font.widthOfTextAtSize(candidate, size) <= width) {
        line = candidate
        continue
      }
      if (line) lines.push(line)
      // A word wider than the column is cut where it has to be.
      let rest = word
      while (font.widthOfTextAtSize(rest, size) > width && rest.length > 1) {
        let cut = rest.length - 1
        while (cut > 1 && font.widthOfTextAtSize(rest.slice(0, cut), size) > width) cut--
        lines.push(rest.slice(0, cut))
        rest = rest.slice(cut)
      }
      line = rest
    }
    lines.push(line)
  }
  return lines
}

interface Fonts {
  regular: PDFFont
  bold: PDFFont
}

class Canvas {
  pages: Array<PDFPage> = []
  page!: PDFPage
  y = 0

  constructor(
    readonly pdf: PDFDocument,
    readonly fonts: Fonts,
    private readonly onNewPage: (canvas: Canvas) => void
  ) {
    this.addPage()
  }

  addPage() {
    this.page = this.pdf.addPage([A4.width, A4.height])
    this.pages.push(this.page)
    this.y = A4.height - MARGIN
    if (this.pages.length > 1) this.onNewPage(this)
  }

  /** Makes room for `height` points, starting a new page if needed. */
  need(height: number) {
    if (this.y - height < MARGIN + 28) this.addPage()
  }

  text(
    value: string,
    x: number,
    opts: {
      size?: number
      bold?: boolean
      color?: RGB
      align?: "left" | "right" | "center"
      y?: number
    } = {}
  ) {
    const size = opts.size ?? 9
    const font = opts.bold ? this.fonts.bold : this.fonts.regular
    const s = safeText(value)
    const w = font.widthOfTextAtSize(s, size)
    const dx = opts.align === "right" ? -w : opts.align === "center" ? -w / 2 : 0
    this.page.drawText(s, { x: x + dx, y: opts.y ?? this.y, size, font, color: opts.color ?? INK })
  }

  rule(y = this.y, color = RULE, x1 = MARGIN, x2 = A4.width - MARGIN, thickness = 0.6) {
    this.page.drawLine({ start: { x: x1, y }, end: { x: x2, y }, thickness, color })
  }

  rect(x: number, y: number, width: number, height: number, color = FILL) {
    this.page.drawRectangle({ x, y, width, height, color })
  }
}

async function embedLogo(
  pdf: PDFDocument,
  logo: { bytes: Uint8Array; type: string } | null
): Promise<PDFImage | null> {
  if (!logo) return null
  try {
    if (logo.type === "image/png") return await pdf.embedPng(logo.bytes)
    if (logo.type === "image/jpeg") return await pdf.embedJpg(logo.bytes)
  } catch {
    // A logo that can't be read is left out rather than failing the document.
  }
  return null
}

const RIGHT = A4.width - MARGIN

/** Logo, business name and details on the left; the title block on the right. Returns the lowest y used. */
function drawLetterhead(
  c: Canvas,
  business: Business,
  logo: PDFImage | null,
  title: string,
  facts: Array<[string, string]>
) {
  const top = c.y
  let leftY = top
  if (logo) {
    const scale = Math.min(110 / logo.width, 54 / logo.height, 1)
    const w = logo.width * scale
    const h = logo.height * scale
    c.page.drawImage(logo, { x: MARGIN, y: top - h + 8, width: w, height: h })
    leftY = top - h - 6
  }
  c.text(business.name || "Your business", MARGIN, { size: 15, bold: true, y: leftY - 6 })
  leftY -= 22
  const details = [
    ...business.address.split("\n").filter(Boolean),
    business.phone ? `Phone: ${business.phone}` : "",
    business.email,
    business.tin ? `TIN: ${business.tin}` : "",
  ].filter(Boolean)
  for (const line of details) {
    for (const piece of wrap(line, c.fonts.regular, 8.5, 250)) {
      c.text(piece, MARGIN, { size: 8.5, color: MUTED, y: leftY })
      leftY -= 11.5
    }
  }

  let rightY = top - 6
  c.text(title, RIGHT, { size: 19, bold: true, align: "right", y: rightY - 6 })
  rightY -= 30
  for (const [label, value] of facts) {
    c.text(label, RIGHT - 120, { size: 8.5, color: MUTED, align: "right", y: rightY })
    c.text(value, RIGHT, { size: 8.5, bold: true, align: "right", y: rightY })
    rightY -= 12.5
  }
  c.y = Math.min(leftY, rightY) - 10
}

function drawParty(c: Canvas, heading: string, name: string, address: string, tin: string) {
  c.need(70)
  c.rule()
  c.y -= 16
  c.text(heading, MARGIN, { size: 7.5, bold: true, color: MUTED })
  c.y -= 14
  c.text(name, MARGIN, { size: 10.5, bold: true })
  c.y -= 12.5
  for (const line of address.split("\n").filter(Boolean)) {
    for (const piece of wrap(line, c.fonts.regular, 8.5, 300)) {
      c.text(piece, MARGIN, { size: 8.5, color: MUTED })
      c.y -= 11.5
    }
  }
  if (tin) {
    c.text(`TIN: ${tin}`, MARGIN, { size: 8.5 })
    c.y -= 11.5
  }
  c.y -= 8
}

function footer(c: Canvas, left: string) {
  const total = c.pages.length
  c.pages.forEach((page, i) => {
    const size = 7.5
    const font = c.fonts.regular
    const right = total > 1 ? `Page ${i + 1} of ${total}` : ""
    page.drawText(safeText(left), { x: MARGIN, y: MARGIN - 8, size, font, color: MUTED })
    if (right) {
      page.drawText(right, {
        x: RIGHT - font.widthOfTextAtSize(right, size),
        y: MARGIN - 8,
        size,
        font,
        color: MUTED,
      })
    }
  })
}

function stamp(c: Canvas, word: string) {
  for (const page of c.pages) {
    const size = 90
    const w = c.fonts.bold.widthOfTextAtSize(word, size)
    page.drawText(word, {
      x: A4.width / 2 - w / 2 + 30,
      y: A4.height / 2 - 60,
      size,
      font: c.fonts.bold,
      color: rgb(0.85, 0.2, 0.2),
      opacity: 0.12,
      rotate: degrees(30),
    })
  }
}

interface Column {
  label: string
  x: number
  width: number
  align: "left" | "right"
}

export interface PdfAssets {
  logo: { bytes: Uint8Array; type: string } | null
}

/** A quote, tax invoice or credit note. */
export async function documentPdf(
  business: Business,
  doc: DocumentDetail,
  assets: PdfAssets
): Promise<Uint8Array> {
  const pdf = await PDFDocument.create()
  const label = KIND_LABELS[doc.kind]
  const title = doc.kind === "invoice" && !business.gstRegistered ? "INVOICE" : label.title
  pdf.setTitle(`${title} ${doc.number ?? "DRAFT"}`)
  pdf.setAuthor(business.name)
  pdf.setCreator("invoiceflare")
  pdf.setProducer("invoiceflare")
  const fonts = {
    regular: await pdf.embedFont(StandardFonts.Helvetica),
    bold: await pdf.embedFont(StandardFonts.HelveticaBold),
  }
  const logo = await embedLogo(pdf, assets.logo)

  const content = RIGHT - MARGIN
  const columns: Array<Column> = [
    { label: "#", x: MARGIN, width: 18, align: "left" },
    {
      label: "DESCRIPTION",
      x: MARGIN + 18,
      width: content - 18 - 46 - 60 - 74 - 40 - 82,
      align: "left",
    },
    { label: "UNIT", x: 0, width: 46, align: "left" },
    { label: "QTY", x: 0, width: 60, align: "right" },
    { label: `RATE ${doc.currency}`, x: 0, width: 74, align: "right" },
    { label: "GST", x: 0, width: 40, align: "right" },
    { label: `AMOUNT ${doc.currency}`, x: 0, width: 82, align: "right" },
  ]
  for (let i = 2; i < columns.length; i++) columns[i]!.x = columns[i - 1]!.x + columns[i - 1]!.width

  const header = (canvas: Canvas) => {
    canvas.rect(MARGIN, canvas.y - 18, content, 20)
    for (const col of columns) {
      const x = col.align === "right" ? col.x + col.width - 4 : col.x + 4
      canvas.text(col.label, x, {
        size: 7.5,
        bold: true,
        color: MUTED,
        align: col.align,
        y: canvas.y - 11.5,
      })
    }
    canvas.y -= 20
  }

  const c = new Canvas(pdf, fonts, (canvas) => {
    canvas.text(`${title} ${doc.number ?? ""} (continued)`, MARGIN, { size: 9, bold: true })
    canvas.y -= 18
    header(canvas)
  })

  const facts: Array<[string, string]> = [
    [
      doc.kind === "quote"
        ? "Quote No"
        : doc.kind === "credit_note"
          ? "Credit Note No"
          : "Invoice No",
      doc.number ?? "DRAFT",
    ],
    ["Date", formatDayNumeric(doc.issueDate)],
  ]
  if (doc.kind === "invoice" && doc.dueDate) facts.push(["Due date", formatDayNumeric(doc.dueDate)])
  if (doc.kind === "quote" && doc.validUntil)
    facts.push(["Valid until", formatDayNumeric(doc.validUntil)])
  if (doc.kind === "credit_note" && doc.creditedInvoice) {
    facts.push(["For invoice", doc.creditedInvoice.number ?? ""])
  }
  if (doc.reference) facts.push(["Reference", doc.reference])
  facts.push(["Currency", doc.currency])
  drawLetterhead(c, business, logo, title, facts)
  drawParty(
    c,
    doc.kind === "quote" ? "QUOTATION FOR" : "BILL TO",
    doc.customerName,
    doc.customerAddress,
    doc.customerTin
  )

  c.need(40)
  header(c)
  doc.lines.forEach((line, i) => {
    const descLines = wrap(line.description, fonts.regular, 8.5, columns[1]!.width - 8)
    const height = descLines.length * 11 + 10
    c.need(height + 2)
    const top = c.y
    const cell = (col: Column, value: string, bold = false) => {
      const x = col.align === "right" ? col.x + col.width - 4 : col.x + 4
      c.text(value, x, { size: 8.5, align: col.align, bold, y: top - 9 })
    }
    cell(columns[0]!, String(i + 1))
    descLines.forEach((d, j) => c.text(d, columns[1]!.x + 4, { size: 8.5, y: top - 9 - j * 11 }))
    cell(columns[2]!, line.unit)
    cell(columns[3]!, formatQuantity(line.quantity))
    cell(columns[4]!, formatAmount(line.rate))
    cell(
      columns[5]!,
      line.taxCategory === "standard"
        ? formatRate(line.taxRate)
        : line.taxCategory === "zero"
          ? "0%"
          : line.taxCategory === "exempt"
            ? "Exempt"
            : "O/S"
    )
    cell(columns[6]!, formatAmount(line.amount))
    c.y = top - height
    c.rule(c.y)
  })

  // Totals, right-aligned under the amount column.
  const labelX = RIGHT - 82 - 8
  const rows: Array<[string, string, boolean?]> = [
    [`Sub Total (excl. GST)`, formatAmount(doc.subtotal)],
  ]
  for (const b of doc.buckets) {
    if (b.category === "standard") {
      rows.push([`GST ${formatRate(b.taxRate)} on ${formatAmount(b.taxable)}`, formatAmount(b.tax)])
    } else {
      rows.push([`${TAX_CATEGORY_LABELS[b.category]} supplies`, formatAmount(b.taxable)])
    }
  }
  rows.push([`Total (incl. GST) ${doc.currency}`, formatAmount(doc.total), true])
  if (doc.kind === "invoice" && doc.status !== "draft") {
    if (doc.credited > 0) rows.push(["Less credit notes", `-${formatAmount(doc.credited)}`])
    if (doc.paid > 0) rows.push(["Less payments received", `-${formatAmount(doc.paid)}`])
    if (doc.credited > 0 || doc.paid > 0)
      rows.push([`Balance due ${doc.currency}`, formatAmount(doc.balance), true])
  }
  c.need(rows.length * 15 + 10)
  c.y -= 6
  for (const [name, value, strong] of rows) {
    if (strong) {
      c.rect(labelX - 170, c.y - 5, RIGHT - labelX + 170, 17)
    }
    c.text(name, labelX, {
      size: strong ? 9.5 : 8.5,
      bold: strong,
      align: "right",
      color: strong ? INK : MUTED,
    })
    c.text(value, RIGHT - 4, { size: strong ? 9.5 : 8.5, bold: strong, align: "right" })
    c.y -= 16
  }

  if (doc.currency !== "MVR") {
    c.need(52)
    c.y -= 4
    c.text(`MVR equivalent at ${formatFx(doc.exchangeRate)} MVR per ${doc.currency}`, labelX, {
      size: 8,
      align: "right",
      color: MUTED,
    })
    c.y -= 12
    for (const [name, value] of [
      ["Value excl. GST (MVR)", formatAmount(doc.subtotalMvr)],
      ["GST (MVR)", formatAmount(doc.taxTotalMvr)],
      ["Total incl. GST (MVR)", formatAmount(doc.totalMvr)],
    ] as const) {
      c.text(name, labelX, { size: 8, align: "right", color: MUTED })
      c.text(value, RIGHT - 4, { size: 8, align: "right" })
      c.y -= 11.5
    }
  }

  const block = (heading: string, body: string) => {
    if (!body.trim()) return
    const lines = wrap(body, fonts.regular, 8.5, content)
    c.need(24 + Math.min(lines.length, 4) * 11)
    c.y -= 10
    c.text(heading, MARGIN, { size: 7.5, bold: true, color: MUTED })
    c.y -= 13
    for (const l of lines) {
      c.need(11)
      c.text(l, MARGIN, { size: 8.5 })
      c.y -= 11
    }
  }

  if (doc.kind !== "quote" || business.bankAccounts.length) {
    const banks = business.bankAccounts
      .filter((b) => b.currency === doc.currency || business.bankAccounts.length <= 2)
      .map((b) => `${b.bank}: ${b.accountName}, ${b.accountNumber} (${b.currency})`)
      .join("\n")
    if (doc.kind !== "credit_note") block("PAYMENT DETAILS", banks)
  }
  block("NOTES", doc.notes)
  block(doc.kind === "quote" ? "TERMS OF QUOTATION" : "TERMS", doc.terms)
  if (business.footerNote) {
    c.need(24)
    c.y -= 14
    c.text(business.footerNote, A4.width / 2, { size: 9, bold: true, align: "center" })
  }

  if (doc.status === "draft") stamp(c, "DRAFT")
  if (doc.status === "void") stamp(c, "VOID")
  footer(
    c,
    [business.name, business.tin ? `TIN ${business.tin}` : "", `${title} ${doc.number ?? "DRAFT"}`]
      .filter(Boolean)
      .join("  ·  ")
  )
  return pdf.save()
}

/** A statement of account: date, bill number, amount, settled, balance. */
export async function statementPdf(
  business: Business,
  statement: Statement,
  assets: PdfAssets
): Promise<Uint8Array> {
  const pdf = await PDFDocument.create()
  pdf.setTitle(`Statement ${statement.customer.name}`)
  pdf.setAuthor(business.name)
  pdf.setCreator("invoiceflare")
  pdf.setProducer("invoiceflare")
  const fonts = {
    regular: await pdf.embedFont(StandardFonts.Helvetica),
    bold: await pdf.embedFont(StandardFonts.HelveticaBold),
  }
  const logo = await embedLogo(pdf, assets.logo)
  const content = RIGHT - MARGIN
  const columns: Array<Column> = [
    { label: "DATE", x: MARGIN, width: 62, align: "left" },
    { label: "BILL NO", x: 0, width: 96, align: "left" },
    { label: "DESCRIPTION", x: 0, width: content - 62 - 96 - 84 - 84 - 90, align: "left" },
    { label: "AMOUNT", x: 0, width: 84, align: "right" },
    { label: "SETTLED", x: 0, width: 84, align: "right" },
    { label: "BALANCE", x: 0, width: 90, align: "right" },
  ]
  for (let i = 1; i < columns.length; i++) columns[i]!.x = columns[i - 1]!.x + columns[i - 1]!.width
  const header = (canvas: Canvas) => {
    canvas.rect(MARGIN, canvas.y - 18, content, 20)
    for (const col of columns) {
      const x = col.align === "right" ? col.x + col.width - 4 : col.x + 4
      canvas.text(col.label, x, {
        size: 7.5,
        bold: true,
        color: MUTED,
        align: col.align,
        y: canvas.y - 11.5,
      })
    }
    canvas.y -= 20
  }
  const c = new Canvas(pdf, fonts, (canvas) => {
    canvas.text(`Statement of account: ${statement.customer.name} (continued)`, MARGIN, {
      size: 9,
      bold: true,
    })
    canvas.y -= 18
    header(canvas)
  })
  drawLetterhead(c, business, logo, "STATEMENT", [
    ["From", formatDayNumeric(statement.from)],
    ["To", formatDayNumeric(statement.to)],
    ["Currency", "MVR"],
  ])
  drawParty(
    c,
    "STATEMENT FOR",
    statement.customer.name,
    statement.customer.address,
    statement.customer.tin
  )

  header(c)
  const row = (values: Array<string>, bold = false) => {
    const desc = wrap(values[2] ?? "", fonts.regular, 8.5, columns[2]!.width - 8)
    const height = desc.length * 11 + 10
    c.need(height + 2)
    const top = c.y
    columns.forEach((col, i) => {
      const x = col.align === "right" ? col.x + col.width - 4 : col.x + 4
      if (i === 2) desc.forEach((d, j) => c.text(d, x, { size: 8.5, y: top - 9 - j * 11, bold }))
      else c.text(values[i] ?? "", x, { size: 8.5, align: col.align, bold, y: top - 9 })
    })
    c.y = top - height
    c.rule(c.y)
  }
  row([
    formatDayNumeric(statement.from),
    "",
    "Opening balance",
    "",
    "",
    formatAmount(statement.opening),
  ])
  for (const l of statement.lines) {
    row([
      formatDayNumeric(l.date),
      l.number,
      l.description,
      l.amount ? formatAmount(l.amount) : "",
      l.settled ? formatAmount(l.settled) : "",
      formatAmount(l.balance),
    ])
  }
  row(
    [
      "",
      "",
      "Totals for the period",
      formatAmount(statement.totalInvoiced),
      formatAmount(statement.totalSettled),
      "",
    ],
    true
  )

  c.need(30)
  c.y -= 10
  c.rect(RIGHT - 250, c.y - 6, 250, 20)
  c.text("Balance due (MVR)", RIGHT - 100, { size: 10, bold: true, align: "right" })
  c.text(formatAmount(statement.closing), RIGHT - 4, { size: 10, bold: true, align: "right" })
  c.y -= 26

  const banks = business.bankAccounts
    .map((b) => `${b.bank}: ${b.accountName}, ${b.accountNumber} (${b.currency})`)
    .join("\n")
  if (banks) {
    const lines = wrap(banks, fonts.regular, 8.5, content)
    c.need(24 + lines.length * 11)
    c.y -= 8
    c.text("PAYMENT DETAILS", MARGIN, { size: 7.5, bold: true, color: MUTED })
    c.y -= 13
    for (const l of lines) {
      c.text(l, MARGIN, { size: 8.5 })
      c.y -= 11
    }
  }
  footer(
    c,
    [business.name, business.tin ? `TIN ${business.tin}` : "", "Statement of account"]
      .filter(Boolean)
      .join("  ·  ")
  )
  return pdf.save()
}
