/**
 * Fills the LOCAL database with three fictional businesses, for development and
 * screenshots: `pnpm db:migrate:local && pnpm db:seed:local`. Every name, TIN
 * and figure here is made up. It goes through the app's own server code, so
 * totals, numbers and statuses are exactly what the app would make.
 *
 *   palm  Palm Thatch Trading: general sector, quarterly, a year of invoices
 *   reef  Reef Dive Supplies: tourism sector (17%), monthly, mostly USD
 *   cove  Cove Craft Studio: not GST-registered any more, with one invoice and
 *         one expense from when it was
 *
 * SEED_OWNER (default owner@example.com, the DEV_ACCESS_EMAIL in
 * .dev.vars.sample) is an admin and owns them all. Refuses to run twice.
 */
import { getPlatformProxy } from "wrangler"
import { addDays, addMonths, today as todayIn } from "../src/lib/dates"
import type { BusinessInput, DocumentInput, LineInputData } from "../src/lib/schemas"
import { createBusiness, saveBusiness } from "../src/server/business"
import { createCustomer } from "../src/server/customers"
import type { Scope } from "../src/server/db"
import {
  convertQuote,
  createDocument,
  issueDocument,
  refreshInvoice,
  setQuoteStatus,
} from "../src/server/documents"
import { createExpense } from "../src/server/expenses"
import { recordPayment } from "../src/server/payments"
import { backfillProducts } from "../src/server/products"
import { assignProject, createProject } from "../src/server/projects"
import { saveRecurring } from "../src/server/recurring"
import { saveMember } from "../src/server/users"

const OWNER = process.env.SEED_OWNER ?? "owner@example.com"

const proxy = await getPlatformProxy<{ DB: D1Database }>({ persist: true })
const db = proxy.env.DB
const existing = await db.prepare("SELECT COUNT(*) AS n FROM businesses").first<{ n: number }>()
if ((existing?.n ?? 0) > 0) {
  console.error(
    "The local database already has businesses; not seeding. Delete .wrangler/state to start over."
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
    "INSERT INTO users (email, name, is_admin, created_at, created_by) VALUES (?, 'Demo Owner', 1, ?, 'seed')"
  )
  .bind(OWNER, Date.now())
  .run()

type Flag = "getsInvoices" | "getsQuotes" | "getsStatements" | "getsReminders"
const contact = (
  name: string,
  role: string,
  emails: string,
  flags: Partial<Record<Flag, boolean>> = {}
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

interface Profile {
  slug: string
  settings: BusinessInput
  members: Array<{
    email: string
    name: string
    role: "accountant" | "staff"
    quotesOnly?: boolean
  }>
  customers: Array<{
    name: string
    tin: string
    currency: "MVR" | "USD"
    address: string
    contacts: Array<ReturnType<typeof contact>>
  }>
  products: Array<{
    description: string
    unit: string
    mvr: number
    usd: number
    qty: [number, number]
  }>
  vendors: Array<{ vendor: string; tin: string; category: string; min: number; max: number }>
  taxRate: number
  /** Days between invoices: minimum and spread. */
  cadence: [number, number]
}

const settings = (over: Partial<BusinessInput> & Pick<BusinessInput, "name">): BusinessInput => ({
  address: "",
  phone: "",
  email: "",
  website: "",
  tin: "",
  gstRegistered: true,
  gstSector: "general",
  filingPeriod: "quarterly",
  defaultTaxRate: 800,
  bankAccounts: [],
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
  quoteTerms: "This quotation is valid for 30 days from the date of issue.",
  footerNote: "Thank you for your business!",
  usdRate: 154_200,
  timeZone: "Indian/Maldives",
  emailProvider: "cloudflare",
  smtpHost: "",
  smtpPort: 465,
  smtpSecurity: "tls",
  smtpUsername: "",
  emailFromName: over.name,
  emailFromAddress: "",
  emailReplyTo: "",
  remindersEnabled: true,
  reminderDays: "1, 7, 14, 30",
  docShowName: true,
  docLogoSize: "m",
  docAccent: "",
  ...over,
})

const PROFILES: Array<Profile> = [
  {
    slug: "palm",
    settings: settings({
      name: "Palm Thatch Trading",
      address: "H. Sample Building, 2nd Floor\nMajeedhee Magu, Malé 20002\nRepublic of Maldives",
      phone: "+960 300 0000",
      email: "hello@palmthatch.example",
      website: "palmthatch.example",
      tin: "1999999GST501",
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
      quoteTerms:
        "This quotation is valid for 30 days from the date of issue. Prices include delivery to the jetty in Malé.",
      emailFromAddress: "billing@palmthatch.example",
      emailReplyTo: "palmthatch@gmail.example",
    }),
    members: [
      { email: "accounts@example.com", name: "Mariyam (Accounts)", role: "accountant" },
      { email: "sales@example.com", name: "Ibrahim (Sales)", role: "staff" },
      { email: "quotes@example.com", name: "Aishath (Quotes)", role: "staff", quotesOnly: true },
    ],
    customers: [
      {
        name: "Blue Lagoon Island Resort Pvt Ltd",
        tin: "1000101GST501",
        currency: "USD",
        address: "Sample Island, North Malé Atoll",
        contacts: [
          contact("Aishath Rasheed", "Purchasing", "purchasing@bluelagoon.example", {
            getsStatements: false,
          }),
          contact("Accounts team", "Accounts payable", "ap@bluelagoon.example", {
            getsQuotes: false,
          }),
        ],
      },
      {
        name: "Sunset Reef Hotels Pvt Ltd",
        tin: "1000102GST501",
        currency: "MVR",
        address: "Boduthakurufaanu Magu, Malé",
        contacts: [contact("Hassan Ali", "Projects", "hassan@sunsetreef.example")],
      },
      {
        name: "Atoll Builders Co.",
        tin: "1000103GST501",
        currency: "MVR",
        address: "Hulhumalé Phase 2",
        contacts: [contact("Fathimath Nazeer", "Site manager", "site@atollbuilders.example")],
      },
      {
        name: "Coral Garden Guesthouse",
        tin: "",
        currency: "MVR",
        address: "Maafushi, Kaafu Atoll",
        contacts: [contact("Ahmed Shareef", "Owner", "coralgarden@example.com")],
      },
      {
        name: "Island Council of Example Atoll",
        tin: "1000105GST001",
        currency: "MVR",
        address: "Council Office, Example Atoll",
        contacts: [contact("Procurement", "", "procurement@council.example")],
      },
      {
        name: "Seabreeze Water Villas",
        tin: "1000106GST501",
        currency: "USD",
        address: "Raa Atoll",
        contacts: [contact("Mohamed Zaid", "Finance", "finance@seabreeze.example")],
      },
      {
        name: "Northern Fisheries Ltd",
        tin: "1000107GST501",
        currency: "MVR",
        address: "Kulhudhuffushi",
        contacts: [],
      },
    ],
    products: [
      {
        description: "Coconut thatch roofing panels (cadjan)",
        unit: "bundle",
        mvr: 11_200,
        usd: 730,
        qty: [200, 2000],
      },
      { description: "Coir rope, 12 mm", unit: "roll", mvr: 28_500, usd: 1_850, qty: [5, 60] },
      { description: "Bamboo poles, 4 m", unit: "pc", mvr: 9_500, usd: 615, qty: [5, 60] },
      {
        description: "Thatch roof installation",
        unit: "sq m",
        mvr: 18_000,
        usd: 1_170,
        qty: [5, 60],
      },
      {
        description: "Delivery to jetty and unloading",
        unit: "trip",
        mvr: 150_000,
        usd: 9_730,
        qty: [1, 2],
      },
      { description: "Palm leaf screens", unit: "panel", mvr: 42_000, usd: 2_725, qty: [5, 60] },
    ],
    vendors: [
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
    ],
    taxRate: 800,
    cadence: [6, 9],
  },
  {
    slug: "reef",
    settings: settings({
      name: "Reef Dive Supplies",
      address: "Unit 3, Hulhumalé Marine Hub\nHulhumalé 23000\nRepublic of Maldives",
      phone: "+960 330 0000",
      email: "orders@reefdive.example",
      tin: "1888888GST501",
      gstSector: "tourism",
      filingPeriod: "monthly",
      defaultTaxRate: 1700,
      bankAccounts: [
        {
          bank: "MIB",
          accountName: "Reef Dive Supplies",
          accountNumber: "90200000000001",
          currency: "USD",
        },
      ],
      invoicePrefix: "RDS/{YY}/",
      quotePrefix: "RDS-Q/{YY}/",
      creditPrefix: "RDS-CN/{YY}/",
      numberPadding: 3,
      paymentTermsDays: 14,
      invoiceTerms: "Payment within 14 days. USD transfers to MIB.",
      emailFromAddress: "billing@reefdive.example",
    }),
    members: [{ email: "accounts@example.com", name: "Mariyam (Accounts)", role: "accountant" }],
    customers: [
      {
        name: "Turtle Bay Dive Resort",
        tin: "1000301GST501",
        currency: "USD",
        address: "Baa Atoll",
        contacts: [contact("Dive centre", "Manager", "dive@turtlebay.example")],
      },
      {
        name: "Manta Point Liveaboard",
        tin: "1000302GST501",
        currency: "USD",
        address: "Malé harbour",
        contacts: [contact("Captain's office", "", "office@mantapoint.example")],
      },
      {
        name: "Lagoon View Guesthouse",
        tin: "",
        currency: "MVR",
        address: "Dhigurah",
        contacts: [],
      },
    ],
    products: [
      {
        description: "Scuba tank refills (pack of 10)",
        unit: "pack",
        mvr: 155_000,
        usd: 10_000,
        qty: [1, 8],
      },
      { description: "Regulator service", unit: "unit", mvr: 92_000, usd: 6_000, qty: [1, 6] },
      {
        description: "Wetsuit rental, monthly",
        unit: "suit",
        mvr: 46_000,
        usd: 3_000,
        qty: [5, 25],
      },
    ],
    vendors: [
      {
        vendor: "Pressure Gas Supplies",
        tin: "1000401GST501",
        category: "Cost of goods",
        min: 4_000_00,
        max: 12_000_00,
      },
      {
        vendor: "Marine Hub Rentals",
        tin: "1000402GST501",
        category: "Rent",
        min: 8_000_00,
        max: 8_000_00,
      },
    ],
    taxRate: 1700,
    cadence: [10, 12],
  },
  {
    slug: "cove",
    settings: settings({
      name: "Cove Craft Studio",
      address: "M. Sample House, Ground Floor\nMalé 20101\nRepublic of Maldives",
      phone: "+960 310 0000",
      email: "hello@covecraft.example",
      tin: "1777777GST501",
      gstRegistered: false,
      bankAccounts: [
        {
          bank: "BML",
          accountName: "Cove Craft Studio",
          accountNumber: "7700000000003",
          currency: "MVR",
        },
      ],
      invoicePrefix: "CCS-",
      invoiceNext: 2,
      quotePrefix: "CCS-Q-",
      creditPrefix: "CCS-CN-",
      emailFromAddress: "billing@covecraft.example",
    }),
    members: [{ email: "sales@example.com", name: "Ibrahim (Sales)", role: "staff" }],
    customers: [
      {
        name: "Harbour Lights Café",
        tin: "1000601GST501",
        currency: "MVR",
        address: "Boduthakurufaanu Magu, Malé",
        contacts: [contact("Shifa Adam", "Owner", "shifa@harbourlights.example")],
      },
      {
        name: "Sandbank Tours",
        tin: "1000602GST501",
        currency: "USD",
        address: "Hulhumalé",
        contacts: [contact("Bookings", "", "bookings@sandbanktours.example")],
      },
      {
        name: "Mango Tree Guesthouse",
        tin: "",
        currency: "MVR",
        address: "Thoddoo, Alif Alif Atoll",
        contacts: [],
      },
    ],
    products: [
      { description: "Printed tote bags", unit: "pc", mvr: 8_500, usd: 550, qty: [20, 200] },
      {
        description: "Wooden signboard, painted",
        unit: "pc",
        mvr: 95_000,
        usd: 6_200,
        qty: [1, 6],
      },
      { description: "Logo design", unit: "job", mvr: 350_000, usd: 22_700, qty: [1, 1] },
    ],
    vendors: [
      {
        vendor: "Paper & Ink Traders",
        tin: "1000701GST501",
        category: "Cost of goods",
        min: 400_00,
        max: 5_000_00,
      },
      {
        vendor: "Ocean Telecom",
        tin: "1000206GST501",
        category: "Phone and internet",
        min: 600_00,
        max: 1_200_00,
      },
      { vendor: "Corner Café", tin: "", category: "Travel", min: 80_00, max: 400_00 },
    ],
    taxRate: 800,
    cadence: [12, 14],
  },
]

const PROJECT_NAMES: Record<string, [string, string]> = {
  palm: ["Resort staff housing roof", "Jetty shade structures"],
  reef: ["Liveaboard refit", "Dive centre fit-out"],
  cove: ["Café rebranding", "Tour boat signage"],
}

async function seedBusiness(p: Profile) {
  const bid = await createBusiness(
    db,
    { name: p.settings.name, slug: p.slug, ownerEmail: OWNER },
    OWNER
  )
  const s: Scope = { db, bid }
  // One that is not registered was until just before the year of records below.
  await saveBusiness(s, { ...p.settings, gstRegistered: true, invoiceNext: 1 }, OWNER)
  for (const m of p.members) await saveMember(s, m, OWNER)
  const staff = p.members.find((m) => m.role === "staff")?.email ?? OWNER
  const accounts = p.members.find((m) => m.role === "accountant")?.email ?? OWNER

  const ids: Array<{ id: string; currency: "MVR" | "USD" }> = []
  for (const c of p.customers) {
    const created = await createCustomer(
      s,
      {
        name: c.name,
        tin: c.tin,
        address: c.address,
        phone: `+960 7${Math.floor(rand() * 900000) + 100000}`,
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

  const lines = (currency: "MVR" | "USD"): Array<LineInputData> => {
    const count = 1 + Math.floor(rand() * Math.min(3, p.products.length))
    const chosen = new Set<number>()
    while (chosen.size < count) chosen.add(Math.floor(rand() * p.products.length))
    return [...chosen].map((i) => {
      const prod = p.products[i]!
      const qty = prod.qty[0] + Math.floor(rand() * (prod.qty[1] - prod.qty[0] + 1))
      return {
        description: prod.description,
        unit: prod.unit,
        quantity: qty * 1000,
        rate: currency === "USD" ? prod.usd : prod.mvr,
        taxCategory: "standard",
        taxRate: p.taxRate,
      }
    })
  }
  const doc = (
    c: { id: string; currency: "MVR" | "USD" },
    issueDate: string,
    extra: Partial<DocumentInput> = {}
  ): DocumentInput => ({
    customerId: c.id,
    issueDate,
    dueDate: addDays(issueDate, c.currency === "USD" ? 45 : p.settings.paymentTermsDays),
    validUntil: null,
    reference: rand() < 0.4 ? `PO-${Math.floor(rand() * 9000) + 1000}` : "",
    currency: c.currency,
    exchangeRate: c.currency === "USD" ? 154_200 : 10_000,
    taxMode: "document",
    lines: lines(c.currency),
    notes: "",
    terms: p.settings.invoiceTerms,
    creditedInvoiceId: null,
    ...extra,
  })

  // A year of invoices, most paid, the recent ones open or overdue.
  const start = addMonths(TODAY, -11).slice(0, 8) + "03"
  if (!p.settings.gstRegistered) {
    const before = addDays(start, -20)
    await issueDocument(
      s,
      await createDocument(s, "invoice", doc(ids[0]!, before), staff),
      staff,
      TODAY
    )
    await createExpense(
      s,
      {
        date: before,
        vendor: p.vendors[0]!.vendor,
        vendorTin: p.vendors[0]!.tin,
        billNumber: "B10001",
        category: p.vendors[0]!.category,
        description: "",
        currency: "MVR",
        exchangeRate: 10_000,
        amount: 1_080_00,
        gst: 80_00,
        gstClaimable: true,
        paymentMethod: "cash",
      },
      staff
    )
    await saveBusiness(s, p.settings, OWNER)
  }
  for (
    let date = start;
    date <= TODAY;
    date = addDays(date, p.cadence[0] + Math.floor(rand() * p.cadence[1]))
  ) {
    const id = await createDocument(s, "invoice", doc(pick(ids), date), staff)
    await issueDocument(s, id, staff, TODAY)
    const age = (Date.parse(TODAY) - Date.parse(date)) / 86_400_000
    const row = await db
      .prepare("SELECT total FROM documents WHERE id = ?")
      .bind(id)
      .first<{ total: number }>()
    if (age > 50 || (age > 20 && rand() < 0.6)) {
      const paidOn = addDays(date, 10 + Math.floor(rand() * 30))
      const on = paidOn <= TODAY ? paidOn : TODAY
      const reference = `FT${Math.floor(rand() * 1e10)}`
      if (rand() < 0.2 && age < 120) {
        await recordPayment(
          s,
          {
            invoiceId: id,
            date: on,
            amount: Math.round(row!.total / 2),
            method: "bank_transfer",
            bank: "BML",
            reference,
            notes: "",
          },
          accounts,
          TODAY
        )
      } else if (age > 50 || rand() < 0.8) {
        await recordPayment(
          s,
          {
            invoiceId: id,
            date: on,
            amount: row!.total,
            method: pick(["bank_transfer", "bank_transfer", "cheque", "cash"] as const),
            bank: pick(["BML", "MIB"]),
            reference,
            notes: "",
          },
          accounts,
          TODAY
        )
      }
    }
    await refreshInvoice(s, id, TODAY)
  }

  // A credit note against a recent open invoice.
  const open = await db
    .prepare(
      `SELECT id, customer_id, currency, exchange_rate FROM documents
       WHERE business_id = ? AND kind = 'invoice' AND status IN ('sent', 'overdue')
       ORDER BY issue_date DESC LIMIT 1`
    )
    .bind(bid)
    .first<{ id: string; customer_id: string; currency: "MVR" | "USD"; exchange_rate: number }>()
  if (open) {
    const prod = p.products[0]!
    const cn = await createDocument(
      s,
      "credit_note",
      {
        ...doc({ id: open.customer_id, currency: open.currency }, TODAY, {
          creditedInvoiceId: open.id,
        }),
        exchangeRate: open.exchange_rate,
        lines: [
          {
            description: `Returned: ${prod.description}`,
            unit: prod.unit,
            quantity: 1000,
            rate: open.currency === "USD" ? prod.usd : prod.mvr,
            taxCategory: "standard",
            taxRate: p.taxRate,
          },
        ],
      },
      accounts
    )
    await issueDocument(s, cn, accounts, TODAY)
  }

  // Quotes: waiting, accepted and converted, declined, draft.
  const outcomes = ["sent", "sent", "accepted", "declined", "draft", "sent"] as const
  for (const [i, outcome] of outcomes.entries()) {
    const c = ids[i % ids.length]!
    const issueDate = addDays(TODAY, -3 - i * 6)
    const id = await createDocument(
      s,
      "quote",
      doc(c, issueDate, { dueDate: null, validUntil: addDays(issueDate, 30) }),
      staff
    )
    if (outcome === "draft") continue
    await issueDocument(s, id, staff, TODAY)
    if (outcome === "accepted") await convertQuote(s, id, staff, TODAY, 30)
    if (outcome === "declined") await setQuoteStatus(s, id, "declined", staff)
  }
  await createDocument(s, "invoice", doc(ids[1 % ids.length]!, TODAY), staff)

  // Expenses over the year.
  const step = Math.max(3, Math.round(24 / p.vendors.length))
  for (let date = start; date <= TODAY; date = addDays(date, 3 + Math.floor(rand() * step))) {
    const v = pick(p.vendors)
    const amount = Math.round((v.min + rand() * (v.max - v.min)) / 100) * 100
    const claim = v.tin !== ""
    await createExpense(
      s,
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
      staff
    )
  }

  // The product list, built from the lines above; then two projects with
  // some of the first two customers' documents and some expenses in them.
  await backfillProducts(s, OWNER, true)
  const names = PROJECT_NAMES[p.slug] ?? ["Main project", "Old project"]
  const projects = [
    await createProject(
      s,
      {
        name: names[0],
        customerId: ids[0]!.id,
        status: "active",
        budget: 150_000_00,
        notes: "Phase one: materials and delivery.",
      },
      OWNER
    ),
    await createProject(
      s,
      { name: names[1], customerId: ids[1]!.id, status: "active", budget: null, notes: "" },
      OWNER
    ),
  ]
  const docs = await db
    .prepare(
      `SELECT id, customer_id FROM documents WHERE business_id = ? AND kind IN ('invoice', 'quote')
       AND customer_id IN (?, ?) ORDER BY issue_date`
    )
    .bind(bid, ids[0]!.id, ids[1]!.id)
    .all<{ id: string; customer_id: string }>()
  for (const [i, project] of projects.entries()) {
    const mine = docs.results.filter((d) => d.customer_id === ids[i]!.id).map((d) => d.id)
    await assignProject(s, "document", mine.slice(-Math.ceil(mine.length * 0.7)), project, OWNER)
  }
  const spend = await db
    .prepare(
      `SELECT id FROM expenses WHERE business_id = ? AND category IN ('Cost of goods', 'Transport and freight')
       ORDER BY date`
    )
    .bind(bid)
    .all<{ id: string }>()
  await assignProject(
    s,
    "expense",
    spend.results.filter((_, i) => i % 3 === 0).map((e) => e.id),
    projects[0]!,
    OWNER
  )
  await assignProject(
    s,
    "expense",
    spend.results.filter((_, i) => i % 3 === 1).map((e) => e.id),
    projects[1]!,
    OWNER
  )

  // Schedules: a retainer invoice, the rent, a subscription.
  const first = ids[0]!
  const usd = first.currency === "USD"
  await saveRecurring(
    s,
    null,
    {
      kind: "invoice",
      name: "Monthly maintenance retainer",
      frequency: "monthly",
      every: 1,
      startDate: addDays(TODAY, 5),
      endDate: null,
      active: true,
      action: "send",
      template: {
        customerId: first.id,
        currency: first.currency,
        exchangeRate: usd ? 154_200 : 10_000,
        taxMode: "document",
        lines: [
          {
            description: "Monthly inspection and repairs",
            unit: "month",
            quantity: 1000,
            rate: usd ? 120_000 : 1_850_000,
            taxCategory: "standard",
            taxRate: p.taxRate,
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
    s,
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
        vendorTin: "1000501GST501",
        billNumber: "",
        category: "Rent",
        description: "Warehouse unit",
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
    s,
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
}

for (const p of PROFILES) await seedBusiness(p)

const counts = await db
  .prepare(
    `SELECT (SELECT COUNT(*) FROM businesses) AS businesses, (SELECT COUNT(*) FROM documents) AS documents,
       (SELECT COUNT(*) FROM payments) AS payments, (SELECT COUNT(*) FROM expenses) AS expenses`
  )
  .first()
console.log("Seeded fictional businesses:", counts)
await proxy.dispose()
