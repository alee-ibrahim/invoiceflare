/**
 * Every input the server accepts, and every URL's search params. Server
 * functions validate with these; forms reuse them for their own messages.
 */
import { z } from "zod"
import { DATE_PATTERN, isValidDate } from "./dates"
import { isPeriodId } from "./mira"
import { ROLES } from "./roles"
import { FREQUENCIES } from "./schedule"
import { CREDIT_NOTE_STATUSES, INVOICE_STATUSES, QUOTE_STATUSES } from "./status"
import { TAX_CATEGORIES } from "./totals"

export const idSchema = z.string().regex(/^[A-Za-z0-9_-]{6,64}$/)
export const dateSchema = z.string().regex(DATE_PATTERN).refine(isValidDate, "Not a real date.")
export const currencySchema = z.enum(["MVR", "USD"])
/** Minor units. */
export const moneySchema = z.number().int().min(-1e13).max(1e13)
export const fxSchema = z.number().int().min(1).max(100_000_000)
export const rateBpSchema = z.number().int().min(0).max(10_000)
const text = (max: number) => z.string().trim().max(max)
const emailSchema = z.email().max(254)

/** "a@b.mv, c@d.mv" -> a list of valid addresses, or a message. */
export const emailListSchema = z
  .string()
  .trim()
  .max(2000)
  .transform((value) =>
    value
      .split(/[,;\s]+/)
      .map((v) => v.trim().toLowerCase())
      .filter(Boolean)
  )
  .refine(
    (list) => list.every((e) => emailSchema.safeParse(e).success),
    "Check the email addresses."
  )

/* Customers */

export const contactSchema = z.object({
  id: idSchema.optional(),
  name: text(120).min(1, "Give the contact a name."),
  role: text(120).default(""),
  emails: text(1000).default(""),
  phone: text(60).default(""),
  getsInvoices: z.boolean().default(true),
  getsQuotes: z.boolean().default(true),
  getsStatements: z.boolean().default(true),
  getsReminders: z.boolean().default(true),
})
export type ContactInput = z.infer<typeof contactSchema>

export const customerSchema = z.object({
  name: text(200).min(1, "Give the customer a name."),
  tin: text(40).default(""),
  address: text(1000).default(""),
  phone: text(60).default(""),
  email: z.union([z.literal(""), emailSchema]).default(""),
  notes: text(4000).default(""),
  currency: currencySchema.default("MVR"),
  paymentTermsDays: z.number().int().min(0).max(365).nullable().default(null),
  contacts: z.array(contactSchema).max(50).default([]),
})
export type CustomerInput = z.infer<typeof customerSchema>

/* Documents */

export const lineSchema = z.object({
  description: text(2000).min(1, "Every line needs a description."),
  unit: text(30).default(""),
  /** Thousandths. */
  quantity: z.number().int().min(-1e9).max(1e9),
  rate: moneySchema,
  taxCategory: z.enum(TAX_CATEGORIES).default("standard"),
  taxRate: rateBpSchema.default(800),
  /** The product the line was filled from, if any (src/server/products.ts). */
  productId: idSchema.nullable().optional(),
})
export type LineInputData = z.infer<typeof lineSchema>

export const documentSchema = z.object({
  customerId: idSchema,
  issueDate: dateSchema,
  dueDate: dateSchema.nullable().default(null),
  validUntil: dateSchema.nullable().default(null),
  reference: text(120).default(""),
  currency: currencySchema.default("MVR"),
  exchangeRate: fxSchema.default(10_000),
  taxMode: z.enum(["line", "document"]).default("document"),
  lines: z.array(lineSchema).min(1, "Add at least one line.").max(200),
  notes: text(4000).default(""),
  /** For the business only: never printed, emailed or shared. Left as it is when absent. */
  internalNotes: text(4000).optional(),
  terms: text(4000).default(""),
  /** Credit notes only: the invoice being credited. */
  creditedInvoiceId: idSchema.nullable().default(null),
  /** Invoices and quotes: the project it belongs to. Left as it is when absent. */
  projectId: idSchema.nullable().optional(),
})
export type DocumentInput = z.infer<typeof documentSchema>

export const KIND_PARAM = z.enum(["quote", "invoice", "credit_note"])

export const documentsSearchSchema = z.object({
  q: z.string().trim().max(200).optional().catch(undefined),
  /** A status, or "unpaid": issued invoices not yet settled (sent, partly paid, overdue). */
  status: z
    .enum([
      ...new Set([
        ...QUOTE_STATUSES,
        ...INVOICE_STATUSES,
        ...CREDIT_NOTE_STATUSES,
        "unpaid" as const,
      ]),
    ])
    .optional()
    .catch(undefined),
  customer: idSchema.optional().catch(undefined),
  project: idSchema.optional().catch(undefined),
  page: z.number().int().min(1).max(100_000).default(1).catch(1),
})
export type DocumentsSearch = z.infer<typeof documentsSearchSchema>

/* Payments */

export const PAYMENT_METHODS = ["bank_transfer", "cash", "cheque", "card", "other"] as const
export const PAYMENT_METHOD_LABELS: Record<(typeof PAYMENT_METHODS)[number], string> = {
  bank_transfer: "Bank transfer",
  cash: "Cash",
  cheque: "Cheque",
  card: "Card",
  other: "Other",
}

/** "Bank transfer", or the stored value itself for anything unknown. */
export function methodLabel(method: string): string {
  return (PAYMENT_METHOD_LABELS as Record<string, string | undefined>)[method] ?? method
}

export const paymentSchema = z.object({
  invoiceId: idSchema,
  date: dateSchema,
  amount: moneySchema.refine((v) => v > 0, "Enter an amount above zero."),
  method: z.enum(PAYMENT_METHODS),
  bank: text(60).default(""),
  reference: text(120).default(""),
  notes: text(1000).default(""),
})
export type PaymentInput = z.infer<typeof paymentSchema>

/* Expenses */

export const EXPENSE_CATEGORIES = [
  "Cost of goods",
  "Transport and freight",
  "Rent",
  "Utilities",
  "Salaries and wages",
  "Fuel",
  "Repairs and maintenance",
  "Office and supplies",
  "Phone and internet",
  "Software and subscriptions",
  "Bank charges",
  "Professional fees",
  "Marketing",
  "Travel",
  "Licences and fees",
  "Other",
] as const

export const expenseSchema = z.object({
  date: dateSchema,
  vendor: text(200).min(1, "Who was paid?"),
  vendorTin: text(40).default(""),
  billNumber: text(80).default(""),
  category: text(80).min(1, "Pick a category."),
  description: text(2000).default(""),
  currency: currencySchema.default("MVR"),
  exchangeRate: fxSchema.default(10_000),
  amount: moneySchema.refine((v) => v >= 0, "Enter the amount."),
  gst: moneySchema.refine((v) => v >= 0, "GST can't be negative.").default(0),
  gstClaimable: z.boolean().default(true),
  /** The rate the supplier charged (basis points); default 8%. */
  gstRate: rateBpSchema.optional(),
  /** Input Tax Statement: revenue or capital expenditure; default revenue. */
  expenditure: z.enum(["revenue", "capital"]).optional(),
  paymentMethod: z.enum(PAYMENT_METHODS).default("bank_transfer"),
  /** The project it was spent on. Left as it is when absent. */
  projectId: idSchema.nullable().optional(),
})
export type ExpenseInput = z.infer<typeof expenseSchema>

export const expensesSearchSchema = z.object({
  q: z.string().trim().max(200).optional().catch(undefined),
  category: z.string().trim().max(80).optional().catch(undefined),
  from: dateSchema.optional().catch(undefined),
  to: dateSchema.optional().catch(undefined),
  project: idSchema.optional().catch(undefined),
  page: z.number().int().min(1).max(100_000).default(1).catch(1),
})
export type ExpensesSearch = z.infer<typeof expensesSearchSchema>

/* Recurring */

export const recurringDocumentTemplate = z.object({
  customerId: idSchema,
  currency: currencySchema.default("MVR"),
  exchangeRate: fxSchema.default(10_000),
  taxMode: z.enum(["line", "document"]).default("document"),
  lines: z.array(lineSchema).min(1, "Add at least one line.").max(200),
  notes: text(4000).default(""),
  terms: text(4000).default(""),
  reference: text(120).default(""),
  /** Invoices: due this many days after issue. Quotes: valid this many days. */
  days: z.number().int().min(0).max(365).default(30),
  projectId: idSchema.nullable().optional(),
})
export type RecurringDocumentTemplate = z.infer<typeof recurringDocumentTemplate>

export const recurringExpenseTemplate = expenseSchema.omit({ date: true })
export type RecurringExpenseTemplate = z.infer<typeof recurringExpenseTemplate>

const scheduleFields = {
  name: text(120).min(1, "Name the schedule."),
  frequency: z.enum(FREQUENCIES),
  every: z.number().int().min(1).max(24).default(1),
  startDate: dateSchema,
  endDate: dateSchema.nullable().default(null),
  active: z.boolean().default(true),
}

export const recurringSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("invoice"),
    ...scheduleFields,
    action: z.enum(["draft", "send"]).default("draft"),
    template: recurringDocumentTemplate,
  }),
  z.object({
    kind: z.literal("quote"),
    ...scheduleFields,
    action: z.enum(["draft", "send"]).default("draft"),
    template: recurringDocumentTemplate,
  }),
  z.object({
    kind: z.literal("expense"),
    ...scheduleFields,
    action: z.literal("draft").default("draft"),
    template: recurringExpenseTemplate,
  }),
])
export type RecurringInput = z.infer<typeof recurringSchema>

/* Products and projects */

export const productSchema = z.object({
  name: text(200).min(1, "Name the product."),
  unit: text(30).default(""),
  code: text(60).default(""),
  notes: text(2000).default(""),
  /** Minor units, excluding GST. */
  rate: moneySchema.refine((v) => v >= 0, "The rate can't be negative."),
  taxCategory: z.enum(TAX_CATEGORIES).default("standard"),
  taxRate: rateBpSchema.default(800),
  active: z.boolean().default(true),
})
export type ProductInput = z.infer<typeof productSchema>

export const productsSearchSchema = z.object({
  q: z.string().trim().max(200).optional().catch(undefined),
  /** Inactive products are hidden unless asked for. */
  all: z.boolean().optional().catch(undefined),
  page: z.number().int().min(1).max(100_000).default(1).catch(1),
})
export type ProductsSearch = z.infer<typeof productsSearchSchema>

export const PROJECT_STATUSES = ["active", "closed"] as const

export const projectSchema = z.object({
  name: text(200).min(1, "Name the project."),
  customerId: idSchema.nullable().default(null),
  status: z.enum(PROJECT_STATUSES).default("active"),
  /** MVR minor units. */
  budget: moneySchema
    .refine((v) => v >= 0, "The budget can't be negative.")
    .nullable()
    .default(null),
  notes: text(4000).default(""),
})
export type ProjectInput = z.infer<typeof projectSchema>

export const projectsSearchSchema = z.object({
  q: z.string().trim().max(200).optional().catch(undefined),
  status: z
    .enum([...PROJECT_STATUSES, "all"])
    .optional()
    .catch(undefined),
  from: dateSchema.optional().catch(undefined),
  to: dateSchema.optional().catch(undefined),
})
export type ProjectsSearch = z.infer<typeof projectsSearchSchema>

/* Settings and users */

export const bankAccountSchema = z.object({
  bank: text(60).min(1, "Which bank?"),
  accountName: text(120).min(1, "Account name?"),
  accountNumber: text(60).min(1, "Account number?"),
  currency: currencySchema.default("MVR"),
})

const prefixSchema = text(30).regex(/^[A-Za-z0-9 _/{}.-]*$/, "Letters, digits, - / _ . and {YYYY}.")

export const businessSchema = z.object({
  name: text(200).min(1, "The business needs a name."),
  address: text(1000).default(""),
  phone: text(60).default(""),
  email: z.union([z.literal(""), emailSchema]).default(""),
  website: text(200).default(""),
  tin: text(40).default(""),
  gstRegistered: z.boolean().default(true),
  gstSector: z.enum(["general", "tourism"]).default("general"),
  filingPeriod: z.enum(["monthly", "quarterly"]).default("quarterly"),
  defaultTaxRate: rateBpSchema.default(800),
  bankAccounts: z.array(bankAccountSchema).max(10).default([]),
  invoicePrefix: prefixSchema,
  invoiceNext: z.number().int().min(1).max(1e9),
  quotePrefix: prefixSchema,
  quoteNext: z.number().int().min(1).max(1e9),
  creditPrefix: prefixSchema,
  creditNext: z.number().int().min(1).max(1e9),
  numberPadding: z.number().int().min(1).max(10).default(4),
  paymentTermsDays: z.number().int().min(0).max(365).default(30),
  quoteValidityDays: z.number().int().min(1).max(365).default(30),
  invoiceTerms: text(4000).default(""),
  quoteTerms: text(4000).default(""),
  footerNote: text(500).default(""),
  usdRate: fxSchema,
  timeZone: text(64).default("Indian/Maldives"),
  emailProvider: z.enum(["none", "cloudflare", "resend", "smtp"]).default("none"),
  /** The business's own SMTP account (emailProvider "smtp"), e.g. Gmail with an app password. */
  smtpHost: z
    .string()
    .trim()
    .toLowerCase()
    .max(253)
    .regex(/^$|^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/, "A hostname.")
    .default(""),
  smtpPort: z.number().int().min(1).max(65535).default(465),
  smtpSecurity: z.enum(["tls", "starttls"]).default("tls"),
  smtpUsername: text(254).default(""),
  /** A new password; empty or missing keeps the stored one. Write-only. */
  smtpPassword: z.string().max(200).optional(),
  emailFromName: text(120).default(""),
  emailFromAddress: z.union([z.literal(""), emailSchema]).default(""),
  emailReplyTo: z.union([z.literal(""), emailSchema]).default(""),
  remindersEnabled: z.boolean().default(true),
  /** "Your Taxable Activity Number" on MIRA's statements (GST registration certificate). */
  taxableActivityNumber: text(40).optional(),
  reminderDays: text(60).regex(/^\s*\d{1,3}(\s*,\s*\d{1,3})*\s*$|^$/, "Days, comma separated."),
  /** Document design (src/lib/design.ts). */
  docShowName: z.boolean().default(true),
  docLogoSize: z.enum(["s", "m", "l"]).default("m"),
  docAccent: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^$|^#[0-9a-f]{6}$/, "A colour like #1e3a8a.")
    .default(""),
})
export type BusinessInput = z.infer<typeof businessSchema>

export const memberSchema = z.object({
  email: emailSchema.transform((e) => e.toLowerCase()),
  name: text(120).default(""),
  role: z.enum(ROLES),
  /** Staff only: narrows the membership to quotes (src/lib/roles.ts). */
  quotesOnly: z.boolean().default(false),
})
export type MemberInput = z.infer<typeof memberSchema>

/** In URLs: /b/<slug>/... */
export const slugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/, "Lowercase letters, digits and dashes.")

export const newBusinessSchema = z.object({
  name: text(200).min(1, "Name the business."),
  slug: slugSchema,
  ownerEmail: emailSchema.transform((e) => e.toLowerCase()),
})
export type NewBusinessInput = z.infer<typeof newBusinessSchema>

export const domainSchema = z.object({
  hostname: z.string().trim().toLowerCase().min(4).max(253),
  verified: z.boolean().default(false),
  primary: z.boolean().default(false),
  accessTeam: text(63).default(""),
  accessAud: text(200).default(""),
})

export const periodSchema = z.string().refine(isPeriodId, "Not a period.")

export const sendSchema = z.object({
  id: idSchema,
  to: emailListSchema.refine((l) => l.length > 0, "Add at least one recipient."),
  cc: emailListSchema,
  subject: text(300).min(1),
  message: text(8000).default(""),
})
export type SendInput = z.infer<typeof sendSchema>
