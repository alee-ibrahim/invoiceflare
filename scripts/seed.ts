/**
 * Fills the LOCAL database with a fictional business, for development and
 * screenshots: `pnpm db:migrate:local && pnpm db:seed:local`. Every name,
 * TIN and figure here is made up. It goes through the app's own server code,
 * so totals, numbers and statuses are exactly what the app would make.
 *
 * Refuses to run against a database that already has documents.
 */
import { getPlatformProxy } from "wrangler"
import { addDays, addMonths, today as todayIn } from "../src/lib/dates"
import type { DocumentInput, LineInputData } from "../src/lib/schemas"
import { saveBusiness } from "../src/server/business"
import { createCustomer } from "../src/server/customers"
import {
  convertQuote,
  createDocument,
  issueDocument,
  refreshInvoice,
  setQuoteStatus,
} from "../src/server/documents"
import { createExpense } from "../src/server/expenses"
import { recordPayment } from "../src/server/payments"
import { saveRecurring } from "../src/server/recurring"
import { saveUser } from "../src/server/users"

const OWNER = process.env.SEED_OWNER ?? "owner@example.com"

const proxy = await getPlatformProxy<{ DB: D1Database }>({ persist: true })
const db = proxy.env.DB
const existing = await db.prepare("SELECT COUNT(*) AS n FROM documents").first<{ n: number }>()
if ((existing?.n ?? 0) > 0) {
  console.error(
    "The local database already has documents; not seeding. Delete .wrangler/state to start over."
  )
  await proxy.dispose()
  process.exit(1)
}

const TODAY = todayIn("Indian/Maldives")

// A tiny deterministic random, so every seed looks the same.
let seed = 20261209
const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
const pick = <T>(list: ReadonlyArray<T>) => list[Math.floor(rand() * list.length)]!

await db
  .prepare(
    "INSERT INTO users (email, name, role, active, created_at, created_by) VALUES (?, 'Demo Owner', 'owner', 1, ?, 'seed') ON CONFLICT (email) DO NOTHING"
  )
  .bind(OWNER, Date.now())
  .run()
await saveUser(
  db,
  { email: "accounts@example.com", name: "Mariyam (Accounts)", role: "accountant", active: true },
  OWNER
)
await saveUser(
  db,
  { email: "sales@example.com", name: "Ibrahim (Sales)", role: "staff", active: true },
  OWNER
)

await saveBusiness(
  db,
  {
    name: "Palm Thatch Trading",
    address: "H. Sample Building, 2nd Floor\nMajeedhee Magu, Malé 20002\nRepublic of Maldives",
    phone: "+960 300 0000",
    email: "hello@palmthatch.example",
    website: "palmthatch.example",
    tin: "1999999GST501",
    gstRegistered: true,
    gstSector: "general",
    filingPeriod: "quarterly",
    defaultTaxRate: 800,
    bankAccounts: [
      {
        bank: "BML",
        accountName: "Palm Thatch Trading",
        accountNumber: "7700000000001",
        currency: "MVR",
      },
      {
        bank: "BML",
        accountName: "Palm Thatch Trading",
        accountNumber: "7700000000002",
        currency: "USD",
      },
      {
        bank: "MIB",
        accountName: "Palm Thatch Trading",
        accountNumber: "90100000000001",
        currency: "MVR",
      },
    ],
    invoicePrefix: "INV-{YYYY}-",
    invoiceNext: 1,
    quotePrefix: "QUO-{YYYY}-",
    quoteNext: 1,
    creditPrefix: "CN-{YYYY}-",
    creditNext: 1,
    numberPadding: 4,
    paymentTermsDays: 30,
    quoteValidityDays: 30,
    invoiceTerms: "Payment within 30 days by bank transfer. Please quote the invoice number.",
    quoteTerms:
      "This quotation is valid for 30 days from the date of issue. Prices include delivery to the jetty in Malé.",
    footerNote: "Thank you for your business!",
    usdRate: 154_200,
    timeZone: "Indian/Maldives",
    emailProvider: "cloudflare",
    emailFromName: "Palm Thatch Trading",
    emailFromAddress: "billing@palmthatch.example",
    emailReplyTo: "palmthatch@gmail.example",
    remindersEnabled: true,
    reminderDays: "1, 7, 14, 30",
  },
  OWNER
)

const contact = (
  name: string,
  role: string,
  emails: string,
  flags: Partial<
    Record<"getsInvoices" | "getsQuotes" | "getsStatements" | "getsReminders", boolean>
  > = {}
) => ({
  name,
  role,
  emails,
  phone: "",
  getsInvoices: true,
  getsQuotes: true,
  getsStatements: true,
  getsReminders: true,
  ...flags,
})

const customers = [
  {
    name: "Blue Lagoon Island Resort Pvt Ltd",
    tin: "1000101GST501",
    currency: "USD" as const,
    address: "Sample Island, North Malé Atoll",
    contacts: [
      contact("Aishath Rasheed", "Purchasing", "purchasing@bluelagoon.example", {
        getsStatements: false,
      }),
      contact("Accounts team", "Accounts payable", "ap@bluelagoon.example", { getsQuotes: false }),
    ],
  },
  {
    name: "Sunset Reef Hotels Pvt Ltd",
    tin: "1000102GST501",
    currency: "MVR" as const,
    address: "Boduthakurufaanu Magu, Malé",
    contacts: [contact("Hassan Ali", "Projects", "hassan@sunsetreef.example")],
  },
  {
    name: "Atoll Builders Co.",
    tin: "1000103GST501",
    currency: "MVR" as const,
    address: "Hulhumalé Phase 2",
    contacts: [contact("Fathimath Nazeer", "Site manager", "site@atollbuilders.example")],
  },
  {
    name: "Coral Garden Guesthouse",
    tin: "",
    currency: "MVR" as const,
    address: "Maafushi, Kaafu Atoll",
    contacts: [contact("Ahmed Shareef", "Owner", "coralgarden@example.com")],
  },
  {
    name: "Island Council of Example Atoll",
    tin: "1000105GST001",
    currency: "MVR" as const,
    address: "Council Office, Example Atoll",
    contacts: [contact("Procurement", "", "procurement@council.example")],
  },
  {
    name: "Seabreeze Water Villas",
    tin: "1000106GST501",
    currency: "USD" as const,
    address: "Raa Atoll",
    contacts: [contact("Mohamed Zaid", "Finance", "finance@seabreeze.example")],
  },
  {
    name: "Northern Fisheries Ltd",
    tin: "1000107GST501",
    currency: "MVR" as const,
    address: "Kulhudhuffushi",
    contacts: [],
  },
]
const ids: Array<{ id: string; currency: "MVR" | "USD" }> = []
for (const c of customers) {
  const created = await createCustomer(
    db,
    {
      name: c.name,
      tin: c.tin,
      address: c.address,
      phone: "+960 7" + String(Math.floor(rand() * 900000) + 100000),
      email: c.contacts[0]?.emails ?? "",
      notes: "",
      currency: c.currency,
      paymentTermsDays: c.currency === "USD" ? 45 : null,
      contacts: c.contacts,
    },
    OWNER
  )
  ids.push({ id: created.id, currency: c.currency })
}

const PRODUCTS = [
  { description: "Coconut thatch roofing panels (cadjan)", unit: "bundle", mvr: 11_200, usd: 730 },
  { description: "Coir rope, 12 mm", unit: "roll", mvr: 28_500, usd: 1_850 },
  { description: "Bamboo poles, 4 m", unit: "pc", mvr: 9_500, usd: 615 },
  { description: "Thatch roof installation", unit: "sq m", mvr: 18_000, usd: 1_170 },
  { description: "Delivery to jetty and unloading", unit: "trip", mvr: 150_000, usd: 9_730 },
  { description: "Palm leaf screens", unit: "panel", mvr: 42_000, usd: 2_725 },
]

function lines(currency: "MVR" | "USD"): Array<LineInputData> {
  const count = 1 + Math.floor(rand() * 3)
  const chosen = new Set<number>()
  while (chosen.size < count) chosen.add(Math.floor(rand() * PRODUCTS.length))
  return [...chosen].map((i) => {
    const p = PRODUCTS[i]!
    const qty =
      p.unit === "trip"
        ? 1 + Math.floor(rand() * 2)
        : p.unit === "bundle"
          ? 200 + Math.floor(rand() * 40) * 50
          : 5 + Math.floor(rand() * 60)
    return {
      description: p.description,
      unit: p.unit,
      quantity: qty * 1000,
      rate: currency === "USD" ? p.usd : p.mvr,
      taxCategory: "standard",
      taxRate: 800,
    }
  })
}

function doc(
  customer: { id: string; currency: "MVR" | "USD" },
  issueDate: string,
  extra: Partial<DocumentInput> = {}
): DocumentInput {
  return {
    customerId: customer.id,
    issueDate,
    dueDate: addDays(issueDate, customer.currency === "USD" ? 45 : 30),
    validUntil: null,
    reference: rand() < 0.4 ? `PO-${Math.floor(rand() * 9000) + 1000}` : "",
    currency: customer.currency,
    exchangeRate: customer.currency === "USD" ? 154_200 : 10_000,
    taxMode: "document",
    lines: lines(customer.currency),
    notes: "",
    terms: "Payment within 30 days by bank transfer. Please quote the invoice number.",
    creditedInvoiceId: null,
    ...extra,
  }
}

// Twelve months of invoices, most paid, the recent ones open or overdue.
const start = addMonths(TODAY, -11).slice(0, 8) + "03"
const invoiceIds: Array<{ id: string; issueDate: string }> = []
for (let date = start; date <= TODAY; date = addDays(date, 6 + Math.floor(rand() * 9))) {
  const c = pick(ids)
  const id = await createDocument(db, "invoice", doc(c, date), "sales@example.com")
  await issueDocument(db, id, "sales@example.com", TODAY)
  invoiceIds.push({ id, issueDate: date })
  const age = (Date.parse(TODAY) - Date.parse(date)) / 86_400_000
  const row = await db
    .prepare("SELECT total, due_date FROM documents WHERE id = ?")
    .bind(id)
    .first<{ total: number; due_date: string }>()
  if (age > 50 || (age > 20 && rand() < 0.6)) {
    const paidOn = addDays(date, 10 + Math.floor(rand() * 30))
    if (rand() < 0.2 && age < 120) {
      await recordPayment(
        db,
        {
          invoiceId: id,
          date: paidOn <= TODAY ? paidOn : TODAY,
          amount: Math.round(row!.total / 2),
          method: "bank_transfer",
          bank: "BML",
          reference: `FT${String(Math.floor(rand() * 1e10))}`,
          notes: "",
        },
        "accounts@example.com",
        TODAY
      )
    } else if (age > 50 || rand() < 0.8) {
      await recordPayment(
        db,
        {
          invoiceId: id,
          date: paidOn <= TODAY ? paidOn : TODAY,
          amount: row!.total,
          method: pick(["bank_transfer", "bank_transfer", "cheque", "cash"] as const),
          bank: pick(["BML", "MIB"]),
          reference: `FT${String(Math.floor(rand() * 1e10))}`,
          notes: "",
        },
        "accounts@example.com",
        TODAY
      )
    }
  }
  await refreshInvoice(db, id, TODAY)
}

// A credit note against a recent open invoice.
const open = await db
  .prepare(
    "SELECT id, customer_id, currency, exchange_rate FROM documents WHERE kind = 'invoice' AND status IN ('sent', 'overdue') ORDER BY issue_date DESC LIMIT 1"
  )
  .first<{ id: string; customer_id: string; currency: "MVR" | "USD"; exchange_rate: number }>()
if (open) {
  const cn = await createDocument(
    db,
    "credit_note",
    {
      ...doc({ id: open.customer_id, currency: open.currency }, TODAY, {
        creditedInvoiceId: open.id,
      }),
      exchangeRate: open.exchange_rate,
      lines: [
        {
          description: "Damaged panels returned",
          unit: "bundle",
          quantity: 10_000,
          rate: open.currency === "USD" ? 730 : 11_200,
          taxCategory: "standard",
          taxRate: 800,
        },
      ],
    },
    "accounts@example.com"
  )
  await issueDocument(db, cn, "accounts@example.com", TODAY)
}

// Quotes: some waiting, one accepted and converted, one declined, one draft.
for (const [i, state] of (
  ["sent", "sent", "accepted", "declined", "draft", "sent"] as const
).entries()) {
  const c = ids[i % ids.length]!
  const issueDate = addDays(TODAY, -3 - i * 6)
  const id = await createDocument(
    db,
    "quote",
    doc(c, issueDate, { dueDate: null, validUntil: addDays(issueDate, 30) }),
    "sales@example.com"
  )
  if (state === "draft") continue
  await issueDocument(db, id, "sales@example.com", TODAY)
  if (state === "accepted") await convertQuote(db, id, "sales@example.com", TODAY, 30)
  if (state === "declined") await setQuoteStatus(db, id, "declined", "sales@example.com")
}
// And one draft invoice.
await createDocument(db, "invoice", doc(ids[1]!, TODAY), "sales@example.com")

// Expenses over the year.
const VENDORS = [
  {
    vendor: "Atoll Freight Services",
    tin: "1000201GST501",
    category: "Transport and freight",
    min: 2_500_00,
    max: 9_000_00,
  },
  {
    vendor: "Southern Coconut Farms",
    tin: "1000202GST501",
    category: "Cost of goods",
    min: 15_000_00,
    max: 60_000_00,
  },
  {
    vendor: "Malé Hardware Centre",
    tin: "1000203GST501",
    category: "Repairs and maintenance",
    min: 300_00,
    max: 4_000_00,
  },
  {
    vendor: "Fenaka Utilities",
    tin: "1000204GST501",
    category: "Utilities",
    min: 1_200_00,
    max: 3_500_00,
  },
  {
    vendor: "Island Fuel Supplies",
    tin: "1000205GST501",
    category: "Fuel",
    min: 800_00,
    max: 3_000_00,
  },
  {
    vendor: "Ocean Telecom",
    tin: "1000206GST501",
    category: "Phone and internet",
    min: 600_00,
    max: 1_200_00,
  },
  { vendor: "Corner Café", tin: "", category: "Travel", min: 80_00, max: 400_00 },
]
for (let date = start; date <= TODAY; date = addDays(date, 3 + Math.floor(rand() * 6))) {
  const v = pick(VENDORS)
  const amount = Math.round((v.min + rand() * (v.max - v.min)) / 100) * 100
  const claim = v.tin !== ""
  await createExpense(
    db,
    {
      date,
      vendor: v.vendor,
      vendorTin: v.tin,
      billNumber: claim ? `B${Math.floor(rand() * 90000) + 10000}` : "",
      category: v.category,
      description: "",
      currency: "MVR",
      exchangeRate: 10_000,
      amount,
      gst: Math.round((amount * 800) / 10_800),
      gstClaimable: claim,
      paymentMethod: pick(["bank_transfer", "cash", "card"] as const),
    },
    "sales@example.com"
  )
}

// Schedules: a monthly retainer invoice, rent, a subscription.
await saveRecurring(
  db,
  null,
  {
    kind: "invoice",
    name: "Thatch maintenance retainer",
    frequency: "monthly",
    every: 1,
    startDate: addDays(TODAY, 5),
    endDate: null,
    active: true,
    action: "send",
    template: {
      customerId: ids[0]!.id,
      currency: "USD",
      exchangeRate: 154_200,
      taxMode: "document",
      lines: [
        {
          description: "Monthly thatch inspection and repairs",
          unit: "month",
          quantity: 1000,
          rate: 120_000,
          taxCategory: "standard",
          taxRate: 800,
        },
      ],
      notes: "",
      terms: "",
      reference: "",
      days: 30,
    },
  },
  OWNER,
  TODAY
)
await saveRecurring(
  db,
  null,
  {
    kind: "expense",
    name: "Warehouse rent",
    frequency: "monthly",
    every: 1,
    startDate: addDays(TODAY, 22),
    endDate: null,
    active: true,
    action: "draft",
    template: {
      vendor: "Hulhumalé Warehousing",
      vendorTin: "1000301GST501",
      billNumber: "",
      category: "Rent",
      description: "Warehouse unit 4",
      currency: "MVR",
      exchangeRate: 10_000,
      amount: 25_000_00,
      gst: 0,
      gstClaimable: false,
      paymentMethod: "bank_transfer",
    },
  },
  OWNER,
  TODAY
)
await saveRecurring(
  db,
  null,
  {
    kind: "expense",
    name: "Accounting software",
    frequency: "yearly",
    every: 1,
    startDate: addDays(TODAY, 40),
    endDate: null,
    active: true,
    action: "draft",
    template: {
      vendor: "Cloud Tools Inc.",
      vendorTin: "",
      billNumber: "",
      category: "Software and subscriptions",
      description: "",
      currency: "USD",
      exchangeRate: 154_200,
      amount: 240_00,
      gst: 0,
      gstClaimable: false,
      paymentMethod: "card",
    },
  },
  OWNER,
  TODAY
)

const counts = await db
  .prepare(
    "SELECT (SELECT COUNT(*) FROM documents) AS documents, (SELECT COUNT(*) FROM payments) AS payments, (SELECT COUNT(*) FROM expenses) AS expenses"
  )
  .first()
console.log("Seeded a fictional business:", counts)
await proxy.dispose()
