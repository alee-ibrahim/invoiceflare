/**
 * Files kept with a record (attachments): photos and PDFs on payments,
 * documents, expenses and customers. Bytes live in R2 under the business's
 * prefix; the `attachments` table says whose they are.
 *
 * Uploads are hostile: the type is sniffed from the file's first bytes (never
 * the browser's word or the extension), and they are served with a sandbox CSP
 * and `nosniff` (src/server/routes.ts). Members only: a public link shows a
 * document's attachment only when it is marked "include in share".
 */
import { auditStatement } from "./audit"
import { filePrefix } from "./business"
import { newId, now } from "./db"
import type { Scope } from "./db"
import { AppError, invalid, notFound } from "./errors"

export const ATTACHMENT_ENTITIES = ["document", "payment", "expense", "customer"] as const
export type AttachmentEntity = (typeof ATTACHMENT_ENTITIES)[number]

export function isAttachmentEntity(value: string): value is AttachmentEntity {
  return (ATTACHMENT_ENTITIES as ReadonlyArray<string>).includes(value)
}

export const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024
/** What one email may carry in attachments besides the document's own PDF. */
export const MAX_EMAIL_ATTACHMENT_BYTES = 20 * 1024 * 1024

export const ATTACHMENT_TYPES = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/heic": "heic",
  "application/pdf": "pdf",
} as const
export type AttachmentType = keyof typeof ATTACHMENT_TYPES

const ascii = (bytes: Uint8Array, from: number, to: number) =>
  String.fromCharCode(...bytes.subarray(from, to))

/**
 * The file's type from its first bytes, or null when it is none of the kinds
 * accepted. Whatever the browser or the file name claims is ignored.
 */
export function sniffType(head: Uint8Array): AttachmentType | null {
  if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff)
    return "image/jpeg"
  if (
    head.length >= 8 &&
    [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((b, i) => head[i] === b)
  )
    return "image/png"
  if (head.length >= 12 && ascii(head, 0, 4) === "RIFF" && ascii(head, 8, 12) === "WEBP")
    return "image/webp"
  // ISO-BMFF: size, "ftyp", major brand. HEIC/HEIF from phone cameras.
  if (head.length >= 12 && ascii(head, 4, 8) === "ftyp") {
    const brand = ascii(head, 8, 12)
    if (["heic", "heix", "hevc", "hevx", "heim", "heis", "mif1", "msf1"].includes(brand))
      return "image/heic"
    return null
  }
  // A PDF starts with %PDF- (some writers put a few bytes of junk first).
  if (ascii(head, 0, Math.min(head.length, 1024)).includes("%PDF-")) return "application/pdf"
  return null
}

export interface Attachment {
  id: string
  entityType: AttachmentEntity
  entityId: string
  filename: string
  mime: string
  size: number
  note: string
  inShare: boolean
  inEmail: boolean
  uploadedBy: string
  uploadedAt: number
}

export interface AttachmentRow {
  id: string
  business_id: string
  entity_type: AttachmentEntity
  entity_id: string
  r2_key: string
  filename: string
  mime: string
  size: number
  note: string
  in_share: number
  in_email: number
  uploaded_by: string
  uploaded_at: number
}

const toAttachment = (r: AttachmentRow): Attachment => ({
  id: r.id,
  entityType: r.entity_type,
  entityId: r.entity_id,
  filename: r.filename,
  mime: r.mime,
  size: r.size,
  note: r.note,
  inShare: r.in_share === 1,
  inEmail: r.in_email === 1,
  uploadedBy: r.uploaded_by,
  uploadedAt: r.uploaded_at,
})

const LABELS: Record<AttachmentEntity, string> = {
  document: "document",
  payment: "payment",
  expense: "expense",
  customer: "customer",
}

/**
 * The record a file is attached to, in this business, with a few words for
 * the audit log. Another business's id is "not found".
 */
async function owner(
  s: Scope,
  type: AttachmentEntity,
  id: string
): Promise<{ label: string; kind: string | null }> {
  const db = s.db
  if (type === "document") {
    const row = await db
      .prepare("SELECT kind, number, customer_name FROM documents WHERE id = ? AND business_id = ?")
      .bind(id, s.bid)
      .first<{ kind: string; number: string | null; customer_name: string }>()
    if (!row) throw notFound("That document")
    const kind = row.kind.replace("_", " ")
    return { label: `${kind} ${row.number ?? `draft (${row.customer_name})`}`, kind: row.kind }
  }
  if (type === "payment") {
    const row = await db
      .prepare(
        `SELECT p.reference, d.number FROM payments p JOIN documents d ON d.id = p.invoice_id
         WHERE p.id = ? AND p.business_id = ?`
      )
      .bind(id, s.bid)
      .first<{ reference: string; number: string | null }>()
    if (!row) throw notFound("That payment")
    return {
      label: `the payment on ${row.number ?? "an invoice"}${row.reference ? ` (ref ${row.reference})` : ""}`,
      kind: null,
    }
  }
  if (type === "expense") {
    const row = await db
      .prepare("SELECT vendor, date FROM expenses WHERE id = ? AND business_id = ?")
      .bind(id, s.bid)
      .first<{ vendor: string; date: string }>()
    if (!row) throw notFound("That expense")
    return { label: `the expense to ${row.vendor} on ${row.date}`, kind: null }
  }
  const row = await db
    .prepare("SELECT name FROM customers WHERE id = ? AND business_id = ?")
    .bind(id, s.bid)
    .first<{ name: string }>()
  if (!row) throw notFound("That customer")
  return { label: `customer ${row.name}`, kind: null }
}

export async function listAttachments(
  s: Scope,
  type: AttachmentEntity,
  id: string
): Promise<Array<Attachment>> {
  await owner(s, type, id)
  const { results } = await s.db
    .prepare(
      `SELECT * FROM attachments WHERE business_id = ? AND entity_type = ? AND entity_id = ?
       ORDER BY uploaded_at, id`
    )
    .bind(s.bid, type, id)
    .all<AttachmentRow>()
  return results.map(toAttachment)
}

export async function getAttachmentRow(s: Scope, id: string): Promise<AttachmentRow> {
  const row = await s.db
    .prepare("SELECT * FROM attachments WHERE id = ? AND business_id = ?")
    .bind(id, s.bid)
    .first<AttachmentRow>()
  if (!row) throw notFound("That attachment")
  return row
}

export interface NewAttachment {
  bytes: ArrayBuffer
  filename: string
  note?: string
  inShare?: boolean
  inEmail?: boolean
}

/** A name that is safe to show and to put in a header, with the sniffed type's extension. */
export function cleanFilename(name: string, type: AttachmentType): string {
  const base = name
    .replace(/[\\/]/g, " ")
    // oxlint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f"]/g, "")
    .trim()
    .slice(0, 150)
  const ext = ATTACHMENT_TYPES[type]
  const stem = base.replace(/\.[A-Za-z0-9]{1,5}$/, "") || "file"
  return `${stem}.${ext}`
}

export async function addAttachment(
  s: Scope,
  bucket: R2Bucket,
  type: AttachmentEntity,
  entityId: string,
  file: NewAttachment,
  by: string
): Promise<Attachment> {
  if (file.bytes.byteLength === 0) throw invalid("The file is empty.")
  if (file.bytes.byteLength > MAX_ATTACHMENT_BYTES)
    throw new AppError(413, "TOO_LARGE", "Attachments are limited to 20 MB.")
  const mime = sniffType(new Uint8Array(file.bytes, 0, Math.min(file.bytes.byteLength, 1024)))
  if (!mime) {
    throw new AppError(
      415,
      "UNSUPPORTED",
      "Attachments can be photos (JPEG, PNG, WebP, HEIC) or PDFs."
    )
  }
  const what = await owner(s, type, entityId)
  // Only documents can go out with a share link or an email.
  const shareable = type === "document"
  const id = newId()
  const key = `${filePrefix(s.bid)}attachments/${type}/${entityId}/${id}`
  const row: AttachmentRow = {
    id,
    business_id: s.bid,
    entity_type: type,
    entity_id: entityId,
    r2_key: key,
    filename: cleanFilename(file.filename, mime),
    mime,
    size: file.bytes.byteLength,
    note: (file.note ?? "").trim().slice(0, 500),
    in_share: shareable && file.inShare ? 1 : 0,
    in_email: shareable && file.inEmail ? 1 : 0,
    uploaded_by: by,
    uploaded_at: now(),
  }
  await bucket.put(key, file.bytes, {
    httpMetadata: { contentType: mime },
    customMetadata: { business: s.bid, entity: `${type}/${entityId}` },
  })
  try {
    await s.db.batch([
      s.db
        .prepare(
          `INSERT INTO attachments (id, business_id, entity_type, entity_id, r2_key, filename, mime, size,
            note, in_share, in_email, uploaded_by, uploaded_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          row.id,
          row.business_id,
          row.entity_type,
          row.entity_id,
          row.r2_key,
          row.filename,
          row.mime,
          row.size,
          row.note,
          row.in_share,
          row.in_email,
          row.uploaded_by,
          row.uploaded_at
        ),
      auditStatement(s, {
        actor: by,
        action: "attachment.add",
        entity: type === "document" ? (what.kind ?? "document") : type,
        entityId,
        summary: `Attached ${row.filename} to ${what.label}`,
        details: { attachment: id, mime, size: row.size },
      }),
    ])
  } catch (error) {
    await bucket.delete(key)
    throw error
  }
  return toAttachment(row)
}

export async function updateAttachment(
  s: Scope,
  id: string,
  change: { note?: string; inShare?: boolean; inEmail?: boolean },
  by: string
): Promise<void> {
  const row = await getAttachmentRow(s, id)
  const shareable = row.entity_type === "document"
  const note = change.note === undefined ? row.note : change.note.trim().slice(0, 500)
  const inShare = shareable && (change.inShare ?? row.in_share === 1) ? 1 : 0
  const inEmail = shareable && (change.inEmail ?? row.in_email === 1) ? 1 : 0
  const what = await owner(s, row.entity_type, row.entity_id)
  const changes: Array<string> = []
  if (note !== row.note) changes.push("note")
  if (inShare !== row.in_share) changes.push(inShare ? "shown on the public link" : "not shared")
  if (inEmail !== row.in_email) changes.push(inEmail ? "sent with emails" : "not emailed")
  if (!changes.length) return
  await s.db.batch([
    s.db
      .prepare(
        "UPDATE attachments SET note = ?, in_share = ?, in_email = ? WHERE id = ? AND business_id = ?"
      )
      .bind(note, inShare, inEmail, id, s.bid),
    auditStatement(s, {
      actor: by,
      action: "attachment.update",
      entity: row.entity_type === "document" ? (what.kind ?? "document") : row.entity_type,
      entityId: row.entity_id,
      summary: `${row.filename} on ${what.label}: ${changes.join(", ")}`,
      details: { attachment: id },
    }),
  ])
}

export async function deleteAttachment(
  s: Scope,
  bucket: R2Bucket,
  id: string,
  by: string
): Promise<void> {
  const row = await getAttachmentRow(s, id)
  const what = await owner(s, row.entity_type, row.entity_id).catch(() => ({
    label: `a ${LABELS[row.entity_type]}`,
    kind: null,
  }))
  await s.db.batch([
    s.db.prepare("DELETE FROM attachments WHERE id = ? AND business_id = ?").bind(id, s.bid),
    auditStatement(s, {
      actor: by,
      action: "attachment.delete",
      entity: row.entity_type === "document" ? (what.kind ?? "document") : row.entity_type,
      entityId: row.entity_id,
      summary: `Removed ${row.filename} from ${what.label}`,
      details: { attachment: id },
    }),
  ])
  await bucket.delete(row.r2_key)
}

/**
 * For deleting a record: the statement that drops its attachments' rows (put
 * it in the record's own batch) and the R2 keys to delete once that has run.
 */
export async function attachmentsCleanup(
  s: Scope,
  type: AttachmentEntity,
  entityId: string
): Promise<{ statement: D1PreparedStatement; keys: Array<string> }> {
  const { results } = await s.db
    .prepare(
      "SELECT r2_key FROM attachments WHERE business_id = ? AND entity_type = ? AND entity_id = ?"
    )
    .bind(s.bid, type, entityId)
    .all<{ r2_key: string }>()
  return {
    statement: s.db
      .prepare(
        "DELETE FROM attachments WHERE business_id = ? AND entity_type = ? AND entity_id = ?"
      )
      .bind(s.bid, type, entityId),
    keys: results.map((r) => r.r2_key),
  }
}

export async function deleteObjects(bucket: R2Bucket, keys: ReadonlyArray<string>) {
  const unique = [...new Set(keys)]
  if (unique.length) await bucket.delete(unique)
}

/** A shared document's attachments that are marked for its public link. */
export async function sharedAttachments(
  s: Scope,
  documentId: string
): Promise<Array<AttachmentRow>> {
  const { results } = await s.db
    .prepare(
      `SELECT * FROM attachments WHERE business_id = ? AND entity_type = 'document' AND entity_id = ?
       AND in_share = 1 ORDER BY uploaded_at, id`
    )
    .bind(s.bid, documentId)
    .all<AttachmentRow>()
  return results
}

/** A document's attachments that go with it by email, with their bytes. */
export async function emailAttachments(
  s: Scope,
  bucket: R2Bucket,
  documentId: string
): Promise<Array<{ filename: string; content: Uint8Array; type: string }>> {
  const { results } = await s.db
    .prepare(
      `SELECT * FROM attachments WHERE business_id = ? AND entity_type = 'document' AND entity_id = ?
       AND in_email = 1 ORDER BY uploaded_at, id`
    )
    .bind(s.bid, documentId)
    .all<AttachmentRow>()
  const total = results.reduce((sum, r) => sum + r.size, 0)
  if (total > MAX_EMAIL_ATTACHMENT_BYTES) {
    throw invalid(
      "The files marked for email add up to more than 20 MB. Untick some, or share the link instead."
    )
  }
  const out: Array<{ filename: string; content: Uint8Array; type: string }> = []
  for (const r of results) {
    const object = await bucket.get(r.r2_key)
    if (!object) continue
    out.push({
      filename: r.filename,
      content: new Uint8Array(await object.arrayBuffer()),
      type: r.mime,
    })
  }
  return out
}
