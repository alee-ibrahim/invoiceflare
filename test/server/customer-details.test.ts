/**
 * The customer on a document: every detail that is filled in, on the PDF and
 * the shared page alike, frozen when the document is saved.
 */
import { beforeEach, describe, expect, it } from "vite-plus/test"
import { documentParty, partyLines } from "@/lib/party"
import type { ContactInput, CustomerInput, DocumentInput } from "@/lib/schemas"
import type { DocumentKind } from "@/lib/status"
import { createBusiness, getBusiness } from "@/server/business"
import { createCustomer, customerStatement, updateCustomer } from "@/server/customers"
import type { Scope } from "@/server/db"
import {
  createDocument,
  ensureShareToken,
  getDocument,
  issueDocument,
  updateDocument,
} from "@/server/documents"
import { documentPdf, statementPdf } from "@/server/pdf"
import { handlePublic } from "@/server/public"
import { MIGRATION_STATEMENTS, publicEnv, setupBindings } from "../helpers/bindings"
import { pdfText } from "../helpers/pdf"

const bindings = setupBindings()
const BY = "owner@example.com"
const TODAY = "2026-12-09"

let s: Scope

beforeEach(async () => {
  const db = bindings.db
  s = {
    db,
    bid: await createBusiness(db, { name: "Cove Craft", slug: "cove", ownerEmail: BY }, BY),
  }
  await db.prepare("UPDATE businesses SET gst_registered = 0 WHERE id = ?").bind(s.bid).run()
})

const contact = (over: Partial<ContactInput> & Pick<ContactInput, "name">): ContactInput => ({
  role: "",
  emails: "",
  phone: "",
  getsInvoices: true,
  getsQuotes: true,
  getsStatements: true,
  getsReminders: true,
  ...over,
})

const FULL: CustomerInput = {
  name: "Harbour Lights",
  tin: "1000601GST501",
  address: "Example Magu\nMale'",
  phone: "3000001",
  email: "hello@harbour.example",
  notes: "Always pays late",
  currency: "MVR",
  paymentTermsDays: null,
  contacts: [
    contact({ name: "Quote Person", getsInvoices: false }),
    contact({ name: "Bill Person", getsQuotes: false, emails: "bill@harbour.example" }),
  ],
}
const SPARSE: CustomerInput = {
  ...FULL,
  name: "Walk-in",
  tin: "",
  address: "",
  phone: "",
  email: "",
  contacts: [],
}

const input = (customerId: string, over: Partial<DocumentInput> = {}): DocumentInput => ({
  customerId,
  issueDate: "2026-12-02",
  dueDate: null,
  validUntil: null,
  reference: "",
  currency: "MVR",
  exchangeRate: 10_000,
  taxMode: "document",
  lines: [
    {
      description: "Printed bags",
      unit: "pc",
      quantity: 10_000,
      rate: 10_000,
      taxCategory: "out_of_scope",
      taxRate: 0,
    },
  ],
  notes: "",
  terms: "",
  creditedInvoiceId: null,
  ...over,
})

async function issued(kind: DocumentKind, customerId: string, over: Partial<DocumentInput> = {}) {
  const id = await createDocument(s, kind, input(customerId, over), BY)
  await issueDocument(s, id, BY, TODAY)
  return id
}

const details = async (id: string) => partyLines(documentParty(await getDocument(s, id)))

/** The document's PDF and its shared page, as text. */
async function shown(id: string) {
  const pdf = await documentPdf(await getBusiness(s), await getDocument(s, id), { logo: null })
  const token = await ensureShareToken(s, id)
  const url = `https://i.example.com/s/${token}`
  const page = await handlePublic(new Request(url), publicEnv(bindings), null)
  return [await pdfText(pdf), (await page.text()).replaceAll("&#39;", "'")]
}

describe("the customer's details", () => {
  it("are all on invoices, quotes and credit notes, with the contact each is for", async () => {
    const { id } = await createCustomer(s, FULL, BY)
    const invoice = await issued("invoice", id)
    const quote = await issued("quote", id)
    const credit = await issued("credit_note", id, { creditedInvoiceId: invoice })
    for (const [doc, person] of [
      [invoice, "Bill Person"],
      [quote, "Quote Person"],
      [credit, "Bill Person"],
    ] as const) {
      const lines = [
        "Example Magu",
        "Male'",
        `Attn: ${person}`,
        "Phone: 3000001",
        "hello@harbour.example",
        "TIN: 1000601GST501",
      ]
      expect(await details(doc)).toEqual(lines)
      for (const text of await shown(doc)) {
        for (const line of lines) expect(text).toContain(line)
        expect(text).not.toContain("Always pays late")
      }
    }
    const statement = await customerStatement(s, id, "2026-12-01", TODAY)
    const text = await pdfText(await statementPdf(await getBusiness(s), statement, { logo: null }))
    for (const line of ["Attn: Quote Person", "Phone: 3000001", "TIN: 1000601GST501"]) {
      expect(text).toContain(line)
    }
  })

  it("leave out what is not filled in, and a contact who is the customer", async () => {
    const sparse = await createCustomer(s, SPARSE, BY)
    const id = await issued("invoice", sparse.id)
    expect(await details(id)).toEqual([])
    for (const text of await shown(id)) expect(text).not.toMatch(/Attn:|Phone:|TIN:/)

    const person = await createCustomer(
      s,
      {
        ...SPARSE,
        name: "Aisha Ahmed",
        contacts: [
          contact({ name: "aisha  ahmed", phone: "7000001", emails: "a@b.example, c@d.example" }),
        ],
      },
      BY
    )
    // The contact's phone and first address stand in for the customer's own.
    expect(await details(await issued("quote", person.id))).toEqual([
      "Phone: 7000001",
      "a@b.example",
    ])
  })

  it("stay as issued when the customer changes, and follow when a draft is saved", async () => {
    const { id } = await createCustomer(s, SPARSE, BY)
    const final = await issued("invoice", id)
    const draft = await createDocument(s, "invoice", input(id), BY)
    await updateCustomer(s, id, { ...FULL, contacts: [] }, BY)
    await updateDocument(s, draft, input(id), BY)
    expect(await details(final)).toEqual([])
    expect(await details(draft)).toContain("TIN: 1000601GST501")
    expect(await details(draft)).toContain("Phone: 3000001")
  })

  it("are filled in by the migration only on documents that can still be edited", async () => {
    const { id } = await createCustomer(s, { ...FULL, phone: "", email: "" }, BY)
    const final = await issued("invoice", id)
    const open = await issued("quote", id)
    const draft = await createDocument(s, "invoice", input(id), BY)
    await s.db
      .prepare(
        "UPDATE documents SET customer_contact = '', customer_phone = '', customer_email = ''"
      )
      .run()
    const backfill = MIGRATION_STATEMENTS.filter((sql) =>
      /^UPDATE documents SET\s+customer_/.test(sql)
    )
    expect(backfill).toHaveLength(1)
    await s.db.prepare(backfill[0]!).run()
    expect(await getDocument(s, final)).toMatchObject({ customerContact: "", customerEmail: "" })
    expect(await getDocument(s, open)).toMatchObject({
      customerContact: "Quote Person",
      customerPhone: "",
      customerEmail: "",
    })
    expect(await getDocument(s, draft)).toMatchObject({
      customerContact: "Bill Person",
      customerEmail: "bill@harbour.example",
    })
  })
})
