/**
 * The product list (catalogue). A product fills a document line (description,
 * unit, rate, GST); the line keeps its own copy of that text, which stays
 * editable and is what is printed, plus the product's id, which "Sales by
 * item" groups by. Products in use are made inactive rather than deleted.
 */
import { NO_GST } from "@/lib/gst"
import { formatMoney } from "@/lib/money"
import { itemKey, itemOfLine } from "@/lib/products"
import type { ProductInput, ProductsSearch } from "@/lib/schemas"
import type { TaxCategory } from "@/lib/totals"
import { auditStatement } from "./audit"
import { isGstRegistered } from "./business"
import { likePattern, newId, now, pageOf, placeholders } from "./db"
import type { Page, Scope } from "./db"
import { invalid, notFound } from "./errors"

export interface Product {
  id: string
  name: string
  unit: string
  code: string
  notes: string
  rate: number
  taxCategory: TaxCategory
  taxRate: number
  active: boolean
  /** Document lines that name it. */
  lineCount: number
  updatedAt: number
}

interface ProductRow {
  id: string
  business_id: string
  name: string
  unit: string
  code: string
  notes: string
  rate: number
  tax_category: TaxCategory
  tax_rate: number
  active: number
  line_count?: number
  created_by: string
  created_at: number
  updated_at: number
}

const toProduct = (r: ProductRow): Product => ({
  id: r.id,
  name: r.name,
  unit: r.unit,
  code: r.code,
  notes: r.notes,
  rate: r.rate,
  taxCategory: r.tax_category,
  taxRate: r.tax_rate,
  active: r.active === 1,
  lineCount: r.line_count ?? 0,
  updatedAt: r.updated_at,
})

const PRODUCT_SELECT = `SELECT p.*,
  (SELECT COUNT(*) FROM document_lines l WHERE l.product_id = p.id) AS line_count
  FROM products p`

export async function listProducts(
  s: Scope,
  search: ProductsSearch,
  size = 50
): Promise<Page<Product>> {
  const db = s.db
  const where = ["p.business_id = ?"]
  const args: Array<unknown> = [s.bid]
  if (!search.all) where.push("p.active = 1")
  if (search.q) {
    where.push("(p.name LIKE ? ESCAPE '\\' OR p.code LIKE ? ESCAPE '\\')")
    const q = likePattern(search.q)
    args.push(q, q)
  }
  const clause = `WHERE ${where.join(" AND ")}`
  const [count, rows] = await db.batch([
    db.prepare(`SELECT COUNT(*) AS n FROM products p ${clause}`).bind(...args),
    db
      .prepare(
        `${PRODUCT_SELECT} ${clause} ORDER BY p.active DESC, p.name COLLATE NOCASE LIMIT ? OFFSET ?`
      )
      .bind(...args, size, (search.page - 1) * size),
  ])
  const total = (count!.results[0] as { n: number }).n
  return pageOf((rows!.results as Array<ProductRow>).map(toProduct), total, search.page, size)
}

export type ProductOption = Omit<Product, "lineCount" | "updatedAt">

/** Active products for the line editor's picker. */
export async function productOptions(s: Scope): Promise<Array<ProductOption>> {
  const { results } = await s.db
    .prepare(
      "SELECT * FROM products WHERE business_id = ? AND active = 1 ORDER BY name COLLATE NOCASE LIMIT 2000"
    )
    .bind(s.bid)
    .all<ProductRow>()
  return results.map((r) => {
    const { lineCount: _l, updatedAt: _u, ...option } = toProduct(r)
    return option
  })
}

async function getProductRow(s: Scope, id: string): Promise<ProductRow> {
  const row = await s.db
    .prepare(`${PRODUCT_SELECT} WHERE p.id = ? AND p.business_id = ?`)
    .bind(id, s.bid)
    .first<ProductRow>()
  if (!row) throw notFound("That product")
  return row
}

export async function getProduct(s: Scope, id: string): Promise<Product> {
  return toProduct(await getProductRow(s, id))
}

async function checkCode(s: Scope, input: ProductInput, id: string | null) {
  if (!input.code) return
  const clash = await s.db
    .prepare(
      "SELECT name FROM products WHERE business_id = ? AND code = ? COLLATE NOCASE AND id <> ?"
    )
    .bind(s.bid, input.code, id ?? "")
    .first<{ name: string }>()
  if (clash) throw invalid(`The code ${input.code} is already ${clash.name}'s.`)
}

const taxRateOf = (input: ProductInput) => (input.taxCategory === "standard" ? input.taxRate : 0)

/** An unregistered business's new products carry no GST. */
export async function createProduct(s: Scope, raw: ProductInput, by: string): Promise<string> {
  const input = (await isGstRegistered(s)) ? raw : { ...raw, ...NO_GST }
  await checkCode(s, input, null)
  const id = newId()
  const t = now()
  await s.db.batch([
    s.db
      .prepare(
        `INSERT INTO products (id, business_id, name, unit, code, notes, rate, tax_category, tax_rate,
          active, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        id,
        s.bid,
        input.name,
        input.unit,
        input.code,
        input.notes,
        input.rate,
        input.taxCategory,
        taxRateOf(input),
        input.active ? 1 : 0,
        by,
        t,
        t
      ),
    auditStatement(s, {
      actor: by,
      action: "product.create",
      entity: "product",
      entityId: id,
      summary: `Added product ${input.name}${input.unit ? ` (${input.unit})` : ""} at ${formatMoney(input.rate, "MVR")}`,
    }),
  ])
  return id
}

/**
 * Without GST registration a product keeps the GST rate it has, unseen and
 * unused, so that turning GST back on finds it as it was.
 */
export async function updateProduct(
  s: Scope,
  id: string,
  raw: ProductInput,
  by: string
): Promise<void> {
  const before = await getProductRow(s, id)
  const input = (await isGstRegistered(s))
    ? raw
    : { ...raw, taxCategory: before.tax_category, taxRate: before.tax_rate }
  await checkCode(s, input, id)
  await s.db.batch([
    s.db
      .prepare(
        `UPDATE products SET name = ?, unit = ?, code = ?, notes = ?, rate = ?, tax_category = ?,
          tax_rate = ?, active = ?, updated_at = ? WHERE id = ? AND business_id = ?`
      )
      .bind(
        input.name,
        input.unit,
        input.code,
        input.notes,
        input.rate,
        input.taxCategory,
        taxRateOf(input),
        input.active ? 1 : 0,
        now(),
        id,
        s.bid
      ),
    auditStatement(s, {
      actor: by,
      action: "product.update",
      entity: "product",
      entityId: id,
      summary:
        before.rate === input.rate
          ? `Edited product ${input.name}${before.active === 1 && !input.active ? " (inactive)" : ""}`
          : `Edited product ${input.name}: rate ${formatMoney(before.rate, "MVR")} → ${formatMoney(input.rate, "MVR")}`,
    }),
  ])
}

/** Only a product no line names can be deleted; one in use is made inactive instead. */
export async function deleteProduct(s: Scope, id: string, by: string): Promise<void> {
  const row = await getProductRow(s, id)
  if ((row.line_count ?? 0) > 0) {
    throw invalid(
      `${row.name} is on ${row.line_count} line${row.line_count === 1 ? "" : "s"}. Make it inactive instead.`
    )
  }
  await s.db.batch([
    s.db.prepare("DELETE FROM products WHERE id = ? AND business_id = ?").bind(id, s.bid),
    auditStatement(s, {
      actor: by,
      action: "product.delete",
      entity: "product",
      entityId: id,
      summary: `Deleted product ${row.name}`,
    }),
  ])
}

/**
 * The given product ids that are this business's; anything else (a deleted
 * product, another business's id) comes back as null, so a line never points
 * outside its business.
 */
export async function ownProductIds(
  s: Scope,
  ids: ReadonlyArray<string | null | undefined>
): Promise<Set<string>> {
  const wanted = [...new Set(ids.filter((v): v is string => Boolean(v)))]
  if (!wanted.length) return new Set()
  const found = new Set<string>()
  for (let i = 0; i < wanted.length; i += 90) {
    const chunk = wanted.slice(i, i + 90)
    const { results } = await s.db
      .prepare(
        `SELECT id FROM products WHERE business_id = ? AND id IN (${placeholders(chunk.length)})`
      )
      .bind(s.bid, ...chunk)
      .all<{ id: string }>()
    for (const r of results) found.add(r.id)
  }
  return found
}

/* Building the list from past invoices */

export interface BackfillItem {
  name: string
  unit: string
  /** The rate on the most recent line. */
  rate: number
  taxCategory: TaxCategory
  taxRate: number
  lines: number
  /** An existing product with the same name and unit, which the lines are linked to. */
  existingId: string | null
}

export interface BackfillResult {
  items: Array<BackfillItem>
  /** Products created (0 on a preview). */
  created: number
  /** Lines linked to a product (or that would be, on a preview). */
  linked: number
  committed: boolean
}

interface BackfillLine {
  id: string
  description: string
  unit: string
  rate: number
  tax_category: TaxCategory
  tax_rate: number
}

/**
 * Groups the business's lines that have no product by their item (first line
 * of the description, and unit), and, with `commit`, creates a product for
 * each item there is no product for yet and links every such line to its
 * product. Running it again only picks up lines added since.
 */
export async function backfillProducts(
  s: Scope,
  by: string,
  commit: boolean
): Promise<BackfillResult> {
  const db = s.db
  const registered = await isGstRegistered(s)
  // Newest first, so the first line seen for an item gives its rate.
  const { results } = await db
    .prepare(
      `SELECT l.id, l.description, l.unit, l.rate, l.tax_category, l.tax_rate
       FROM document_lines l JOIN documents d ON d.id = l.document_id
       WHERE d.business_id = ? AND l.product_id IS NULL
       ORDER BY d.issue_date DESC, d.created_at DESC, l.position`
    )
    .bind(s.bid)
    .all<BackfillLine>()
  const existing = await db
    .prepare("SELECT id, name, unit FROM products WHERE business_id = ?")
    .bind(s.bid)
    .all<{ id: string; name: string; unit: string }>()
  const byKey = new Map(existing.results.map((p) => [itemKey(p), p.id]))

  const groups = new Map<string, { item: BackfillItem; lineIds: Array<string> }>()
  for (const line of results) {
    const item = itemOfLine(line.description, line.unit)
    if (!item.name) continue
    const key = itemKey(item)
    const group = groups.get(key) ?? {
      item: {
        name: item.name,
        unit: item.unit,
        rate: Math.max(0, line.rate),
        taxCategory: registered ? line.tax_category : NO_GST.taxCategory,
        taxRate: registered ? line.tax_rate : NO_GST.taxRate,
        lines: 0,
        existingId: byKey.get(key) ?? null,
      },
      lineIds: [],
    }
    group.item.lines += 1
    group.lineIds.push(line.id)
    groups.set(key, group)
  }
  const items = [...groups.values()].sort((a, b) => b.item.lines - a.item.lines)
  const linked = items.reduce((n, g) => n + g.lineIds.length, 0)
  if (!commit) {
    return { items: items.map((g) => g.item), created: 0, linked, committed: false }
  }

  const t = now()
  const statements: Array<D1PreparedStatement> = []
  let created = 0
  for (const g of items) {
    let productId = g.item.existingId
    if (!productId) {
      productId = newId()
      created += 1
      statements.push(
        db
          .prepare(
            `INSERT INTO products (id, business_id, name, unit, code, notes, rate, tax_category,
              tax_rate, active, created_by, created_at, updated_at)
             VALUES (?, ?, ?, ?, '', '', ?, ?, ?, 1, ?, ?, ?)`
          )
          .bind(
            productId,
            s.bid,
            g.item.name,
            g.item.unit,
            g.item.rate,
            g.item.taxCategory,
            g.item.taxCategory === "standard" ? g.item.taxRate : 0,
            by,
            t,
            t
          )
      )
    }
    for (let i = 0; i < g.lineIds.length; i += 90) {
      const chunk = g.lineIds.slice(i, i + 90)
      statements.push(
        db
          .prepare(
            `UPDATE document_lines SET product_id = ? WHERE product_id IS NULL
             AND id IN (${placeholders(chunk.length)})`
          )
          .bind(productId, ...chunk)
      )
    }
  }
  statements.push(
    auditStatement(s, {
      actor: by,
      action: "product.backfill",
      entity: "product",
      summary: `Built the product list from past lines: ${created} product${created === 1 ? "" : "s"} added, ${linked} line${linked === 1 ? "" : "s"} linked`,
      details: {
        items: items.map((g) => ({ name: g.item.name, unit: g.item.unit, lines: g.item.lines })),
      },
    })
  )
  // D1 runs a batch as one transaction; keep each batch a reasonable size.
  for (let i = 0; i < statements.length; i += 200) {
    await db.batch(statements.slice(i, i + 200))
  }
  return { items: items.map((g) => g.item), created, linked, committed: true }
}
