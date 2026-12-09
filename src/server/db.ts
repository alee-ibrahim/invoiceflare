/** Small helpers shared by every module that talks to D1. */

const ID_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789"

/** A random id: 16 characters from a 57-letter alphabet (about 93 bits). */
export function newId(length = 16): string {
  const bytes = crypto.getRandomValues(new Uint8Array(length * 2))
  let out = ""
  for (const byte of bytes) {
    // Rejection sampling keeps every letter equally likely.
    if (byte < 228) out += ID_ALPHABET[byte % 57]
    if (out.length === length) return out
  }
  return out + newId(length - out.length)
}

/** A share-link token: long enough that links can't be guessed. */
export const newToken = () => newId(32)

export const now = () => Date.now()

/** SQLite booleans. */
export const bool = (value: unknown) => value === 1 || value === true

/** `?, ?, ?` for an IN list. */
export const placeholders = (count: number) => Array.from({ length: count }, () => "?").join(", ")

/** Escapes LIKE wildcards in what a person typed. */
export function likePattern(text: string): string {
  return `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`
}

/** A business's data: every business-owned query is scoped by `bid`. */
export interface Scope {
  db: D1Database
  /** businesses.id */
  bid: string
}

export const PAGE_SIZE = 25

export interface Page<T> {
  rows: Array<T>
  total: number
  page: number
  pageCount: number
}

export function pageOf<T>(rows: Array<T>, total: number, page: number, size = PAGE_SIZE): Page<T> {
  return { rows, total, page, pageCount: Math.max(1, Math.ceil(total / size)) }
}
