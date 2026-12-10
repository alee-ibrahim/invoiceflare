/**
 * Who may do what. The server checks these on every call (src/functions); the
 * UI only uses them to hide what would be refused anyway.
 *
 * A membership has a role, and a staff membership can be narrowed to quotes
 * only (memberships.quotes_only). What a membership may do is its access
 * level: its role, or "quotes" for a quotes-only staff member.
 */

export const ROLES = ["owner", "accountant", "staff"] as const
export type Role = (typeof ROLES)[number]

/** A role, or "quotes": staff who may work on quotes and nothing else. */
export type Level = Role | "quotes"

export const ROLE_LABELS: Record<Role, string> = {
  owner: "Owner",
  accountant: "Accountant",
  staff: "Staff",
}

export const LEVEL_LABELS: Record<Level, string> = {
  ...ROLE_LABELS,
  quotes: "Staff (quotes only)",
}

export const ROLE_DESCRIPTIONS: Record<Role, string> = {
  owner: "Everything, including settings, users and deletes.",
  accountant: "Everything except settings and users.",
  staff: "Quotes, invoices, expenses and customers. No reports, no deletes.",
}

export const QUOTES_ONLY_DESCRIPTION =
  "Quotes only: see, write and send quotes, and add a customer for one. No invoices, payments, expenses, customer records or reports."

/** The access level a membership gives. Only staff can be narrowed to quotes. */
export function levelOf(role: Role, quotesOnly: boolean): Level {
  return role === "staff" && quotesOnly ? "quotes" : role
}

const ALL: ReadonlyArray<Level> = ROLES
/** Everyone, quotes-only staff included. */
const QUOTES: ReadonlyArray<Level> = [...ROLES, "quotes"]
const FINANCE: ReadonlyArray<Level> = ["owner", "accountant"]
const OWNER: ReadonlyArray<Level> = ["owner"]

export const PERMISSIONS = {
  /** Sign in, see the business's name and defaults, and its logo. */
  "app.read": QUOTES,
  /** Look at customers, invoices, credit notes, payments, expenses, products, projects, schedules. */
  "records.read": ALL,
  /** Look at quotes, and pick customers, products and projects for one. */
  "quotes.read": QUOTES,
  /** Create and edit quotes, mark them accepted or declined, share and email them. */
  "quotes.write": QUOTES,
  /** Add a new customer (the quote and invoice editors link to it). */
  "customers.create": QUOTES,
  /** Edit and archive customers. */
  "customers.write": ALL,
  /** Create and edit invoices, convert quotes to invoices, share and email them. */
  "documents.write": ALL,
  "expenses.write": ALL,
  "recurring.write": ALL,
  /** The product list (catalogue): names, units, default rates. */
  "products.write": ALL,
  /** Projects, and which invoices, quotes and expenses belong to them. */
  "projects.write": ALL,
  /** Attach files (cheque photos, slips, contracts) to records and change their notes. */
  "attachments.write": ALL,
  /** Void invoices, issue credit notes, record and remove payments. */
  "finance.write": FINANCE,
  /** Delete anything: customers, drafts, expenses, schedules, attachments. */
  delete: FINANCE,
  /** Dashboard figures, reports, project figures, MIRA returns and exports, statements. */
  "reports.read": FINANCE,
  "import.run": FINANCE,
  "audit.read": FINANCE,
  "settings.write": OWNER,
  "users.manage": OWNER,
} as const satisfies Record<string, ReadonlyArray<Level>>

export type Permission = keyof typeof PERMISSIONS

export function can(level: Level | null | undefined, permission: Permission): boolean {
  if (!level) return false
  const allowed: ReadonlyArray<Level> = PERMISSIONS[permission]
  return allowed.includes(level)
}

export function isRole(value: unknown): value is Role {
  return typeof value === "string" && (ROLES as ReadonlyArray<string>).includes(value)
}
