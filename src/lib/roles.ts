/**
 * Who may do what. The server checks these on every call (src/functions); the
 * UI only uses them to hide what would be refused anyway.
 */

export const ROLES = ["owner", "accountant", "staff"] as const
export type Role = (typeof ROLES)[number]

export const ROLE_LABELS: Record<Role, string> = {
  owner: "Owner",
  accountant: "Accountant",
  staff: "Staff",
}

export const ROLE_DESCRIPTIONS: Record<Role, string> = {
  owner: "Everything, including settings, users and deletes.",
  accountant: "Everything except settings and users.",
  staff: "Quotes, invoices, expenses and customers. No reports, no deletes.",
}

const ALL: ReadonlyArray<Role> = ROLES
const FINANCE: ReadonlyArray<Role> = ["owner", "accountant"]
const OWNER: ReadonlyArray<Role> = ["owner"]

export const PERMISSIONS = {
  /** Sign in and look at customers, documents and expenses. */
  "app.read": ALL,
  "customers.write": ALL,
  /** Create and edit quotes and invoices, convert quotes, share and email them. */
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
} as const satisfies Record<string, ReadonlyArray<Role>>

export type Permission = keyof typeof PERMISSIONS

export function can(role: Role | null | undefined, permission: Permission): boolean {
  if (!role) return false
  const allowed: ReadonlyArray<Role> = PERMISSIONS[permission]
  return allowed.includes(role)
}

export function isRole(value: unknown): value is Role {
  return typeof value === "string" && (ROLES as ReadonlyArray<string>).includes(value)
}
