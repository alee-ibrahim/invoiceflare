/**
 * Quotes, tax invoices, credit notes and statements as PDFs, drawn in the
 * Worker with pdf-lib (pure JavaScript, no browser). A4, Helvetica.
 *
 * A tax invoice carries what MIRA asks for (docs/mira.md): the words "TAX
 * INVOICE", the supplier's and the buyer's name, address and TIN, the invoice
 * number and date, each line's description and quantity, the value before and
 * after GST and the GST charged, and the MVR figures when it is in another
 * currency. A business that is not GST-registered gets a plain invoice, with
 * nothing about GST on it (src/lib/gst.ts).
 */
import type { PDFFont, PDFImage, PDFPage, RGB } from "pdf-lib"
import { PDFDocument, StandardFonts, degrees, rgb } from "pdf-lib"
import { formatDayNumeric } from "@/lib/dates"
import type { DocumentDesign } from "@/lib/design"
import { fitLogo, hexToRgb, inkOn, letterheadShowsName, tint } from "@/lib/design"
import { documentShowsGst, documentTitle, printedTin } from "@/lib/gst"
import { formatAmount, formatFx, formatQuantity, formatRate } from "@/lib/money"
import { paidStamp } from "@/lib/status"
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

/** The colours a design gives the table header and the total rows; no accent is the grey look. */
export interface Palette {
  headerFill: RGB
  headerText: RGB
  strongFill: RGB
}

export function palette(design: Pick<DocumentDesign, "accent">): Palette {
  const accent = hexToRgb(design.accent)
  if (!accent) return { headerFill: FILL, headerText: MUTED, strongFill: FILL }
  return {
    headerFill: rgb(...accent),
    headerText: inkOn(accent) === "white" ? rgb(1, 1, 1) : INK,
    strongFill: rgb(...tint(accent)),
  }
}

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
    readonly colours: Palette,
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
  const design = business.design
  const top = c.y
  let leftY = top
  if (logo) {
    const { width: w, height: h } = fitLogo(logo.width, logo.height, design.logoSize)
    c.page.drawImage(logo, { x: MARGIN, y: top - h + 8, width: w, height: h })
    leftY = top - h - 6
  }
  if (letterheadShowsName(design, logo !== null)) {
    c.text(business.name || "Your business", MARGIN, { size: 15, bold: true, y: leftY - 6 })
    leftY -= 22
  } else {
    leftY -= 6
  }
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

/** The address lines worth printing under `name`: blank lines and lines that only repeat the name are left out. */
export function addressLines(name: string, address: string): Array<string> {
  const same = (a: string) => a.trim().replace(/\s+/g, " ").toLowerCase()
  return address
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && same(l) !== same(name))
}

function drawParty(c: Canvas, heading: string, name: string, address: string, tin: string) {
  c.need(70)
  c.rule()
  c.y -= 16
  c.text(heading, MARGIN, { size: 7.5, bold: true, color: MUTED })
  c.y -= 14
  c.text(name, MARGIN, { size: 10.5, bold: true })
  c.y -= 12.5
  for (const line of addressLines(name, address)) {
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

const STAMP = { width: 124, height: 46, angle: 8 }
const STAMP_GREEN = rgb(0.02, 0.52, 0.3)

/**
 * Where the PAID stamp goes: the middle of the space left of the totals, which
 * is always empty. A paid invoice's totals have at least three rows (total,
 * payments, balance), so the tilted stamp fits beside them and moves nothing.
 */
export function layoutPaidStamp(grid: TotalsGrid, rows: Array<TotalsRow>, tableBottom: number) {
  const x = (MARGIN + grid.left) / 2
  const y = tableBottom - (TOTALS_GAP + totalsHeight(rows)) / 2
  const angle = (STAMP.angle * Math.PI) / 180
  const halfWidth = (STAMP.width * Math.cos(angle) + STAMP.height * Math.sin(angle)) / 2
  const halfHeight = (STAMP.width * Math.sin(angle) + STAMP.height * Math.cos(angle)) / 2
  return {
    x,
    y,
    /** What the tilted stamp covers. */
    box: { left: x - halfWidth, right: x + halfWidth, bottom: y - halfHeight, top: y + halfHeight },
  }
}

/** A rubber stamp centred on (x, y): PAID and the last payment's date in a double outline. */
function drawPaidStamp(c: Canvas, { x, y }: { x: number; y: number }, date: string) {
  const rotate = degrees(STAMP.angle)
  const opacity = 0.8
  const outline = (inset: number, radius: number, borderWidth: number) => {
    const w = STAMP.width / 2 - inset
    const h = STAMP.height / 2 - inset
    const r = radius
    const path = `M ${-w + r} ${-h} L ${w - r} ${-h} Q ${w} ${-h} ${w} ${-h + r} L ${w} ${h - r} Q ${w} ${h} ${w - r} ${h} L ${-w + r} ${h} Q ${-w} ${h} ${-w} ${h - r} L ${-w} ${-h + r} Q ${-w} ${-h} ${-w + r} ${-h} Z`
    c.page.drawSvgPath(path, {
      x,
      y,
      rotate,
      borderColor: STAMP_GREEN,
      borderWidth,
      borderOpacity: opacity,
    })
  }
  outline(1, 7, 2)
  outline(4, 4.5, 0.6)
  const angle = (STAMP.angle * Math.PI) / 180
  /** Text centred across the stamp, its baseline `dy` above the middle. */
  const line = (value: string, size: number, font: PDFFont, dy: number) => {
    const dx = -font.widthOfTextAtSize(value, size) / 2
    c.page.drawText(value, {
      x: x + dx * Math.cos(angle) - dy * Math.sin(angle),
      y: y + dx * Math.sin(angle) + dy * Math.cos(angle),
      size,
      font,
      color: STAMP_GREEN,
      opacity,
      rotate,
    })
  }
  line("PAID", 24, c.fonts.bold, -3.5)
  line(formatDayNumeric(date), 8, c.fonts.bold, -14.5)
}

/** A faint word across every page, for a document that is not in force. */
function watermark(c: Canvas, word: string) {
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

export interface Column {
  label: string
  x: number
  width: number
  align: "left" | "right"
}

/** Horizontal padding inside every table cell, and so inside the totals block too. */
export const CELL_PAD = 4
/** Helvetica's cap height, as a share of the font size: used to centre text in a row. */
const CAP = 0.718
const HEADER_HEIGHT = 20
const LINE_PAD = 6.5
const LINE_LEADING = 11

/** The baseline that centres one line of capitals of `size` in a row. */
function baselineIn(top: number, height: number, size: number) {
  return top - height / 2 - (size * CAP) / 2
}

/** Lays columns out left to right from the margin. */
function placeColumns(columns: Array<Column>): Array<Column> {
  let x = MARGIN
  for (const col of columns) {
    col.x = x
    x += col.width
  }
  return columns
}

/** The text anchor of a cell: its left or right edge, inside the padding. */
function cellX(col: Column) {
  return col.align === "right" ? col.x + col.width - CELL_PAD : col.x + CELL_PAD
}

const GST_COLUMN_WIDTH = 40

/**
 * The line-item table of a quote, invoice or credit note. The last column is
 * the amount. Without GST its column goes and the description takes the width.
 */
export function documentColumns(currency: string, showsGst = true): Array<Column> {
  const gst: Array<Column> = showsGst
    ? [{ label: "GST", x: 0, width: GST_COLUMN_WIDTH, align: "right" }]
    : []
  const gstWidth = showsGst ? GST_COLUMN_WIDTH : 0
  const content = RIGHT - MARGIN
  return placeColumns([
    { label: "#", x: 0, width: 18, align: "left" },
    {
      label: "DESCRIPTION",
      x: 0,
      width: content - 18 - 46 - 60 - 74 - gstWidth - 82,
      align: "left",
    },
    { label: "UNIT", x: 0, width: 46, align: "left" },
    { label: "QTY", x: 0, width: 60, align: "right" },
    { label: `RATE ${currency}`, x: 0, width: 74, align: "right" },
    ...gst,
    { label: `AMOUNT ${currency}`, x: 0, width: 82, align: "right" },
  ])
}

function drawHeader(c: Canvas, columns: Array<Column>) {
  c.rect(MARGIN, c.y - HEADER_HEIGHT, RIGHT - MARGIN, HEADER_HEIGHT, c.colours.headerFill)
  const y = baselineIn(c.y, HEADER_HEIGHT, 7.5)
  for (const col of columns) {
    const color = c.colours.headerText
    c.text(col.label, cellX(col), { size: 7.5, bold: true, color, align: col.align, y })
  }
  c.y -= HEADER_HEIGHT
}

/** Height of a table row whose tallest cell has `lines` lines of 8.5 pt text. */
function rowHeight(lines: number) {
  return LINE_PAD * 2 + 8.5 * CAP + (Math.max(lines, 1) - 1) * LINE_LEADING
}

/**
 * The totals block under a table: it spans from the left edge of column
 * `from` to the right margin. Values are right-aligned where the last
 * column's values are; labels are right-aligned one cell padding short of the
 * last column, so they line up with the column before it.
 */
export interface TotalsGrid {
  left: number
  labelRight: number
  valueRight: number
  right: number
}

export function totalsGrid(columns: Array<Column>, from: number): TotalsGrid {
  const last = columns[columns.length - 1]!
  return {
    left: columns[from]!.x,
    labelRight: last.x - CELL_PAD,
    valueRight: last.x + last.width - CELL_PAD,
    right: last.x + last.width,
  }
}

export interface TotalsRow {
  label: string
  value: string
  /** Shaded and bold: the total and the balance. */
  strong?: boolean
  /** The smaller print of the MVR equivalent. */
  small?: boolean
  /** Extra space above this row, to start a group. */
  gapBefore?: number
}

/** Space between the table's last rule and the first totals row. */
export const TOTALS_GAP = 8
const TOTALS_ROW = 18
const TOTALS_SMALL_ROW = 14

export interface PlacedTotalsRow {
  row: TotalsRow
  top: number
  height: number
  size: number
  baseline: number
  /** The shading of a strong row: exactly the width of the block. */
  shade: { x: number; y: number; width: number; height: number } | null
}

/** Where each totals row goes, from `tableBottom` (the y of the table's last rule) down. */
export function layoutTotals(
  grid: TotalsGrid,
  rows: Array<TotalsRow>,
  tableBottom: number
): Array<PlacedTotalsRow> {
  let top = tableBottom - TOTALS_GAP
  return rows.map((row) => {
    top -= row.gapBefore ?? 0
    const height = row.small ? TOTALS_SMALL_ROW : TOTALS_ROW
    const size = row.strong ? 9.5 : row.small ? 8 : 8.5
    const placed: PlacedTotalsRow = {
      row,
      top,
      height,
      size,
      baseline: baselineIn(top, height, size),
      shade: row.strong
        ? { x: grid.left, y: top - height, width: grid.right - grid.left, height }
        : null,
    }
    top -= height
    return placed
  })
}

/** Height the totals take, gap included. */
export function totalsHeight(rows: Array<TotalsRow>): number {
  return rows.reduce(
    (h, r) => h + (r.gapBefore ?? 0) + (r.small ? TOTALS_SMALL_ROW : TOTALS_ROW),
    TOTALS_GAP
  )
}

function drawTotals(c: Canvas, grid: TotalsGrid, rows: Array<TotalsRow>) {
  const placed = layoutTotals(grid, rows, c.y)
  for (const p of placed) {
    if (p.shade) c.rect(p.shade.x, p.shade.y, p.shade.width, p.shade.height, c.colours.strongFill)
    const opts = { size: p.size, bold: p.row.strong, align: "right" as const, y: p.baseline }
    c.text(p.row.label, grid.labelRight, { ...opts, color: p.row.strong ? INK : MUTED })
    // A deduction's closing bracket hangs in the padding, so its digits line up with the rest.
    const hang = /^\(.*\)$/.test(p.row.value)
    if (hang) {
      c.text(p.row.value.slice(0, -1), grid.valueRight, opts)
      c.text(")", grid.valueRight, { ...opts, align: "left" })
    } else if (p.row.value) {
      c.text(p.row.value, grid.valueRight, opts)
    }
  }
  const last = placed[placed.length - 1]
  if (last) c.y = last.top - last.height
}

/** An amount taken off a total: "(324,000.00)". */
export function deduction(minor: number): string {
  return `(${formatAmount(minor)})`
}

export interface PdfAssets {
  logo: { bytes: Uint8Array; type: string } | null
}

/**
 * The totals rows of a document: sub total, GST by rate, total, then payments
 * and the MVR equivalent. Without GST the sub total is the total, so only the
 * total is shown.
 */
export function documentTotalsRows(
  doc: Pick<
    DocumentDetail,
    | "kind"
    | "status"
    | "currency"
    | "exchangeRate"
    | "subtotal"
    | "total"
    | "buckets"
    | "paid"
    | "credited"
    | "balance"
    | "subtotalMvr"
    | "taxTotalMvr"
    | "totalMvr"
  >,
  showsGst = true
): Array<TotalsRow> {
  const rows: Array<TotalsRow> = showsGst
    ? [{ label: "Sub Total (excl. GST)", value: formatAmount(doc.subtotal) }]
    : []
  for (const b of showsGst ? doc.buckets : []) {
    rows.push(
      b.category === "standard"
        ? {
            label: `GST ${formatRate(b.taxRate)} on ${formatAmount(b.taxable)}`,
            value: formatAmount(b.tax),
          }
        : {
            label: `${TAX_CATEGORY_LABELS[b.category]}, no GST, on ${formatAmount(b.taxable)}`,
            value: formatAmount(0),
          }
    )
  }
  rows.push({
    label: showsGst ? `Total (incl. GST) ${doc.currency}` : `Total ${doc.currency}`,
    value: formatAmount(doc.total),
    strong: true,
  })
  if (doc.kind === "invoice" && doc.status !== "draft" && (doc.credited > 0 || doc.paid > 0)) {
    if (doc.credited > 0) rows.push({ label: "Less credit notes", value: deduction(doc.credited) })
    if (doc.paid > 0) rows.push({ label: "Less payments received", value: deduction(doc.paid) })
    rows.push({
      label: `Balance due ${doc.currency}`,
      value: formatAmount(doc.balance),
      strong: true,
    })
  }
  if (doc.currency !== "MVR" && !showsGst) {
    rows.push({
      label: `Total in MVR at ${formatFx(doc.exchangeRate)} per ${doc.currency}`,
      value: formatAmount(doc.totalMvr),
      small: true,
      gapBefore: 8,
    })
  } else if (doc.currency !== "MVR") {
    rows.push(
      {
        label: `MVR equivalent at ${formatFx(doc.exchangeRate)} MVR per ${doc.currency}`,
        value: "",
        small: true,
        gapBefore: 8,
      },
      { label: "Value excl. GST (MVR)", value: formatAmount(doc.subtotalMvr), small: true },
      { label: "GST (MVR)", value: formatAmount(doc.taxTotalMvr), small: true },
      { label: "Total incl. GST (MVR)", value: formatAmount(doc.totalMvr), small: true }
    )
  }
  return rows
}

/** A quote, invoice (a tax invoice when it shows GST) or credit note. */
export async function documentPdf(
  from: Business,
  doc: DocumentDetail,
  assets: PdfAssets
): Promise<Uint8Array> {
  const pdf = await PDFDocument.create()
  const showsGst = documentShowsGst(from.gstRegistered, doc)
  const business = { ...from, tin: printedTin(showsGst, from.tin) }
  const title = documentTitle(doc.kind, showsGst)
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
  const columns = documentColumns(doc.currency, showsGst)

  const c = new Canvas(pdf, fonts, palette(business.design), (canvas) => {
    canvas.text(`${title} ${doc.number ?? ""} (continued)`, MARGIN, { size: 9, bold: true })
    canvas.y -= 18
    drawHeader(canvas, columns)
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
    showsGst ? doc.customerTin : ""
  )

  const totals = documentTotalsRows(doc, showsGst)
  const totalsSpace = totalsHeight(totals)

  c.need(HEADER_HEIGHT + rowHeight(1))
  drawHeader(c, columns)
  doc.lines.forEach((line, i) => {
    const descLines = wrap(line.description, fonts.regular, 8.5, columns[1]!.width - CELL_PAD * 2)
    const height = rowHeight(descLines.length)
    // The last line goes over with the totals rather than leave them alone on a page.
    c.need(height + (i === doc.lines.length - 1 ? totalsSpace : 0))
    const top = c.y
    const first = top - LINE_PAD - 8.5 * CAP
    const cell = (col: Column, value: string) => {
      c.text(value, cellX(col), { size: 8.5, align: col.align, y: first })
    }
    cell(columns[0]!, String(i + 1))
    descLines.forEach((d, j) =>
      c.text(d, cellX(columns[1]!), { size: 8.5, y: first - j * LINE_LEADING })
    )
    cell(columns[2]!, line.unit)
    cell(columns[3]!, formatQuantity(line.quantity))
    cell(columns[4]!, formatAmount(line.rate))
    if (showsGst) {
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
    }
    cell(columns[columns.length - 1]!, formatAmount(line.amount))
    c.y = top - height
    c.rule(c.y)
  })

  // Totals: a grid under the QTY to AMOUNT columns, values on the amount column's edge.
  c.need(totalsSpace)
  const grid = totalsGrid(columns, 3)
  const paid = paidStamp(doc)
  if (paid) drawPaidStamp(c, layoutPaidStamp(grid, totals, c.y), paid.date)
  drawTotals(c, grid, totals)
  c.y -= 8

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

  if (doc.status === "draft") watermark(c, "DRAFT")
  if (doc.status === "void") watermark(c, "VOID")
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
  from: Business,
  statement: Statement,
  assets: PdfAssets
): Promise<Uint8Array> {
  const business = { ...from, tin: printedTin(from.gstRegistered, from.tin) }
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
  const columns = placeColumns([
    { label: "DATE", x: 0, width: 62, align: "left" },
    { label: "BILL NO", x: 0, width: 96, align: "left" },
    { label: "DESCRIPTION", x: 0, width: content - 62 - 96 - 84 - 84 - 90, align: "left" },
    { label: "AMOUNT", x: 0, width: 84, align: "right" },
    { label: "SETTLED", x: 0, width: 84, align: "right" },
    { label: "BALANCE", x: 0, width: 90, align: "right" },
  ])
  const c = new Canvas(pdf, fonts, palette(business.design), (canvas) => {
    canvas.text(`Statement of account: ${statement.customer.name} (continued)`, MARGIN, {
      size: 9,
      bold: true,
    })
    canvas.y -= 18
    drawHeader(canvas, columns)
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
    business.gstRegistered ? statement.customer.tin : ""
  )

  const totals: Array<TotalsRow> = [
    { label: "Balance due (MVR)", value: formatAmount(statement.closing), strong: true },
  ]
  const totalsSpace = totalsHeight(totals)

  c.need(HEADER_HEIGHT + rowHeight(1))
  drawHeader(c, columns)
  const row = (values: Array<string>, bold = false, keepWith = 0) => {
    const font = bold ? fonts.bold : fonts.regular
    const desc = wrap(values[2] ?? "", font, 8.5, columns[2]!.width - CELL_PAD * 2)
    const height = rowHeight(desc.length)
    c.need(height + keepWith)
    const top = c.y
    const first = top - LINE_PAD - 8.5 * CAP
    columns.forEach((col, i) => {
      const x = cellX(col)
      if (i === 2) {
        desc.forEach((d, j) => c.text(d, x, { size: 8.5, y: first - j * LINE_LEADING, bold }))
      } else {
        c.text(values[i] ?? "", x, { size: 8.5, align: col.align, bold, y: first })
      }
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
    true,
    totalsSpace
  )

  // The balance due, in the same grid as an invoice's totals: under AMOUNT to BALANCE.
  c.need(totalsSpace)
  drawTotals(c, totalsGrid(columns, 3), totals)
  c.y -= 6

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
