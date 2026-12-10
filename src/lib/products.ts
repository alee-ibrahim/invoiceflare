/**
 * How a document line's text names a product, for "Sales by item" and for
 * building the product list from past invoices: the first line of the
 * description is the item, later lines are details (delivery, sizes). A unit
 * written in brackets at the end ("Cement [Bag]") counts as the unit when the
 * line has none of its own.
 */
export function itemOfLine(description: string, unit: string): { name: string; unit: string } {
  const first = (description.split("\n")[0] ?? "").replace(/\s+/g, " ").trim()
  const bracket = /^(.*\S)\s*\[([^\]]{1,30})\]$/.exec(first)
  const ownUnit = unit.replace(/\s+/g, " ").trim()
  if (bracket) return { name: bracket[1]!, unit: ownUnit || bracket[2]!.trim() }
  return { name: first, unit: ownUnit }
}

/** The grouping key of an item: case and spacing don't make a different product. */
export function itemKey(item: { name: string; unit: string }): string {
  return `${item.name.toLowerCase()}|${item.unit.toLowerCase()}`
}

/** What a product puts in a line's description: its name, and its notes on a second line. */
export function productDescription(product: { name: string; notes: string }): string {
  return product.notes.trim() ? `${product.name}\n${product.notes.trim()}` : product.name
}
