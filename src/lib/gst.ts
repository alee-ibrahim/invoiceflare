/**
 * What "this business is not GST-registered" means (`businesses.gst_registered`,
 * the switch in Settings). One place for the rule, used by the server and the UI:
 *
 *   - Nothing new carries GST: the server saves documents, schedules, products
 *     and expenses without it, whatever the browser sends.
 *   - Nothing shows GST: no columns, rates, claims, returns or "tax invoice".
 *   - Stored records are never rewritten by the switch. A document issued with
 *     GST before it was turned off is final, so it still shows the GST it
 *     charged (its total would not add up otherwise). Unissued drafts are shown,
 *     and issued, without GST. An expense shows what was paid.
 *   - A customer's TIN is theirs, an identifier and not a GST charge: it is
 *     kept and printed whether or not the business is registered (party.ts).
 */
import type { DocumentKind } from "./status"
import { KIND_LABELS } from "./status"
import type { TaxCategory } from "./totals"

/** The tax fields of a line or product that carries no GST. */
export const NO_GST: { taxCategory: TaxCategory; taxRate: number } = {
  taxCategory: "out_of_scope",
  taxRate: 0,
}

export function withoutGst<T extends object>(lines: ReadonlyArray<T>): Array<T & typeof NO_GST> {
  return lines.map((line) => ({ ...line, ...NO_GST }))
}

/** Whether a document shows GST: the business is registered, or the document charged some. */
export function documentShowsGst(registered: boolean, doc: { taxTotal: number }): boolean {
  return registered || doc.taxTotal !== 0
}

/** The heading on a document: only one that shows GST is a "tax invoice". */
export function documentTitle(kind: DocumentKind, showsGst: boolean): string {
  return kind === "invoice" && !showsGst ? "INVOICE" : KIND_LABELS[kind].title
}

/**
 * The business's own TIN as printed. Without GST a plain TIN (income tax) still
 * shows, but a GST registration number ("1000000GST501") does not.
 */
export function printedTin(showsGst: boolean, tin: string): string {
  return showsGst || !/gst/i.test(tin) ? tin : ""
}
