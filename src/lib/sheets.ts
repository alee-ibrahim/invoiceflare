/**
 * CSV and XLSX, read and written without a spreadsheet library. XLSX is a zip
 * of XML parts; fflate does the zip, and the XML here is the small subset
 * that a plain table needs. Runs in the Worker and in the browser alike.
 */
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate"

export type Cell = string | number | null
export type Row = Array<Cell>

/* CSV */

function csvCell(value: Cell): string {
  if (value === null) return ""
  const text = String(value)
  // A leading = + - @ would be read as a formula by spreadsheet apps.
  const guarded = /^[=+\-@\t\r]/.test(text) && typeof value === "string" ? `'${text}` : text
  return /[",\n\r]/.test(guarded) ? `"${guarded.replace(/"/g, '""')}"` : guarded
}

export function toCsv(rows: ReadonlyArray<Row>): string {
  // CRLF and a BOM: what Excel expects to open UTF-8 cleanly.
  return `﻿${rows.map((r) => r.map(csvCell).join(",")).join("\r\n")}\r\n`
}

/** RFC 4180 CSV to rows of strings. Handles quotes, escaped quotes, CRLF and a BOM. */
export function parseCsv(text: string): Array<Array<string>> {
  const rows: Array<Array<string>> = []
  let row: Array<string> = []
  let field = ""
  let quoted = false
  const src = text.replace(/^﻿/, "")
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"'
          i++
        } else {
          quoted = false
        }
      } else {
        field += ch
      }
      continue
    }
    if (ch === '"') quoted = true
    else if (ch === ",") {
      row.push(field)
      field = ""
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++
      row.push(field)
      rows.push(row)
      row = []
      field = ""
    } else field += ch
  }
  if (field !== "" || row.length) {
    row.push(field)
    rows.push(row)
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ""))
}

/* XLSX */

const xmlEscape = (s: string) =>
  s
    .replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!)
    .replace(
      // Control characters are not allowed in XML 1.0.
      // eslint-disable-next-line no-control-regex
      /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g,
      ""
    )

const xmlUnescape = (s: string) =>
  s.replace(/&(lt|gt|quot|apos|amp|#\d+|#x[0-9a-f]+);/gi, (_, e: string) => {
    switch (e.toLowerCase()) {
      case "lt":
        return "<"
      case "gt":
        return ">"
      case "quot":
        return '"'
      case "apos":
        return "'"
      case "amp":
        return "&"
      default:
        return String.fromCodePoint(
          e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : Number(e.slice(1))
        )
    }
  })

/** "A", "B", ... "Z", "AA" for column index 0, 1, ... */
export function columnName(index: number): string {
  let name = ""
  let n = index + 1
  while (n > 0) {
    const r = (n - 1) % 26
    name = String.fromCharCode(65 + r) + name
    n = Math.floor((n - 1) / 26)
  }
  return name
}

function columnIndex(ref: string): number {
  const letters = /^[A-Z]+/.exec(ref)?.[0] ?? "A"
  let n = 0
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64)
  return n - 1
}

/** Cell styles the workbooks use (indexes into styles.xml's cellXfs). */
export const CELL_STYLES = {
  plain: 0,
  bold: 1,
  /** Bold, wrapped, vertically centred: a column header. */
  header: 2,
  /** Excel's accounting format with two decimals, as in MIRA's templates. */
  money: 3,
  /** A date shown as "1 July 2025", MIRA's long date format. */
  date: 4,
  /** A large bold title. */
  title: 5,
} as const

export type CellStyle = keyof typeof CELL_STYLES

/** A value with a style. Dates are Excel serial numbers (see `dateToExcelSerial`). */
export interface StyledCell {
  v: string | number | null
  s: CellStyle
}

export interface Sheet {
  name: string
  rows: ReadonlyArray<ReadonlyArray<Cell | StyledCell>>
  /** Column widths in characters, from column A. */
  cols?: ReadonlyArray<number>
  /** Ranges such as "A2:M2". */
  merges?: ReadonlyArray<string>
  /** Row heights in points, by 1-based row number. */
  rowHeights?: Readonly<Record<number, number>>
  /** Make the first row bold (plain tables). Default true. */
  boldFirstRow?: boolean
}

/** "2025-07-01" -> 45839, the number Excel stores for that date. */
export function dateToExcelSerial(date: string): number {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number]
  return Date.UTC(y, m - 1, d) / 86_400_000 + 25569
}

const ACCOUNTING = '_(* #,##0.00_);_(* \\(#,##0.00\\);_(* "-"??_);_(@_)'

const STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="2"><numFmt numFmtId="164" formatCode="${xmlEscapeAttr(ACCOUNTING)}"/><numFmt numFmtId="165" formatCode="d mmmm yyyy"/></numFmts><fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="14"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="6"><xf fontId="0"/><xf fontId="1" applyFont="1"/><xf fontId="1" applyFont="1" applyAlignment="1"><alignment wrapText="1" vertical="center"/></xf><xf fontId="0" numFmtId="164" applyNumberFormat="1"/><xf fontId="0" numFmtId="165" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="left"/></xf><xf fontId="2" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`

function xmlEscapeAttr(s: string): string {
  return s.replace(
    /[&<>"]/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!
  )
}

function isStyled(value: Cell | StyledCell): value is StyledCell {
  return typeof value === "object" && value !== null
}

/**
 * A workbook. Plain sheets get a bold first row; sheets with styled cells,
 * widths, merged ranges and row heights follow MIRA's own templates.
 */
export function toXlsx(sheets: ReadonlyArray<Sheet>): Uint8Array {
  const sheetXml = (sheet: Sheet) => {
    const boldFirst = sheet.boldFirstRow ?? true
    const body = sheet.rows
      .map((row, r) => {
        const cells = row
          .map((raw, c) => {
            const styled = isStyled(raw)
            const value = styled ? raw.v : raw
            const styleIndex = styled ? CELL_STYLES[raw.s] : r === 0 && boldFirst ? 1 : 0
            const ref = `${columnName(c)}${r + 1}`
            const style = styleIndex ? ` s="${styleIndex}"` : ""
            if (value === null || value === "") return style ? `<c r="${ref}"${style}/>` : ""
            if (typeof value === "number" && Number.isFinite(value)) {
              return `<c r="${ref}"${style}><v>${value}</v></c>`
            }
            return `<c r="${ref}"${style} t="inlineStr"><is><t xml:space="preserve">${xmlEscape(String(value))}</t></is></c>`
          })
          .join("")
        const height = sheet.rowHeights?.[r + 1]
        return `<row r="${r + 1}"${height ? ` ht="${height}" customHeight="1"` : ""}>${cells}</row>`
      })
      .join("")
    const cols = sheet.cols?.length
      ? `<cols>${sheet.cols.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("")}</cols>`
      : ""
    const merges = sheet.merges?.length
      ? `<mergeCells count="${sheet.merges.length}">${sheet.merges.map((m) => `<mergeCell ref="${m}"/>`).join("")}</mergeCells>`
      : ""
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${cols}<sheetData>${body}</sheetData>${merges}</worksheet>`
  }
  const names = sheets.map((s, i) =>
    xmlEscape(s.name.replace(/[[\]:*?/\\]/g, " ").slice(0, 31) || `Sheet${i + 1}`)
  )
  const files: Record<string, Uint8Array> = {
    "[Content_Types].xml": strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>`
    ),
    "_rels/.rels": strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`
    ),
    "xl/workbook.xml": strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${names.map((n, i) => `<sheet name="${n}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`
    ),
    "xl/_rels/workbook.xml.rels": strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`
    ),
    "xl/styles.xml": strToU8(STYLES_XML),
  }
  sheets.forEach((s, i) => {
    files[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(sheetXml(s))
  })
  return zipSync(files, { level: 6 })
}

/** Excel stores dates as days since 1899-12-30. */
export function excelSerialToDate(serial: number): string {
  return new Date(Math.round((serial - 25569) * 86_400_000)).toISOString().slice(0, 10)
}

/**
 * The first worksheet of an XLSX file as rows of strings. Numbers come back
 * as written ("1234.5"); dates as Excel serial numbers unless the cell holds
 * text, which import code converts where a date is expected.
 */
export function parseXlsx(bytes: Uint8Array): Array<Array<string>> {
  const files = unzipSync(bytes, {
    filter: (f) =>
      f.name === "xl/sharedStrings.xml" ||
      f.name.startsWith("xl/worksheets/") ||
      f.name === "xl/workbook.xml" ||
      f.name === "xl/_rels/workbook.xml.rels",
  })
  const read = (name: string) => (files[name] ? strFromU8(files[name]) : "")
  const shared: Array<string> = []
  for (const si of read("xl/sharedStrings.xml").matchAll(/<si>([\s\S]*?)<\/si>/g)) {
    const texts = [...si[1]!.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => xmlUnescape(t[1]!))
    shared.push(texts.join(""))
  }
  // The first sheet in workbook order.
  const firstRid = /<sheet [^>]*r:id="([^"]+)"/.exec(read("xl/workbook.xml"))?.[1]
  const target = firstRid
    ? (new RegExp(`<Relationship [^>]*Id="${firstRid}"[^>]*Target="([^"]+)"`).exec(
        read("xl/_rels/workbook.xml.rels")
      )?.[1] ??
      new RegExp(`<Relationship [^>]*Target="([^"]+)"[^>]*Id="${firstRid}"`).exec(
        read("xl/_rels/workbook.xml.rels")
      )?.[1])
    : undefined
  const path = target
    ? `xl/${target.replace(/^\/?xl\//, "").replace(/^\//, "")}`
    : "xl/worksheets/sheet1.xml"
  const xml = read(path) || read("xl/worksheets/sheet1.xml")
  const rows: Array<Array<string>> = []
  for (const rowMatch of xml.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
    const row: Array<string> = []
    for (const cell of rowMatch[1]!.matchAll(/<c ([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cell[1]!
      const inner = cell[2] ?? ""
      const ref = /r="([A-Z]+)\d+"/.exec(attrs)?.[1]
      const type = /t="([^"]+)"/.exec(attrs)?.[1]
      const v = /<v>([\s\S]*?)<\/v>/.exec(inner)?.[1]
      let value = ""
      if (type === "s") value = shared[Number(v)] ?? ""
      else if (type === "inlineStr") {
        value = [...inner.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)]
          .map((t) => xmlUnescape(t[1]!))
          .join("")
      } else if (type === "b") value = v === "1" ? "TRUE" : "FALSE"
      else value = v === undefined ? "" : xmlUnescape(v)
      const index = ref ? columnIndex(ref) : row.length
      while (row.length < index) row.push("")
      row[index] = value
    }
    rows.push(row)
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ""))
}
