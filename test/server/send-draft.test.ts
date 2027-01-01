/**
 * Emailing a document that is still a draft, by the daily run or by hand: it
 * is issued first, and nothing the customer gets calls it a draft.
 */
import { beforeEach, describe, expect, it } from "vite-plus/test"
import type { RecurringInput } from "@/lib/schemas"
import { createBusiness, getBusiness } from "@/server/business"
import { runBusinessDaily } from "@/server/cron"
import { createCustomer } from "@/server/customers"
import type { Scope } from "@/server/db"
import { createDocument, getDocument, listDocuments } from "@/server/documents"
import { saveRecurring } from "@/server/recurring"
import type { AppEnv } from "@/server/send"
import { defaultMail, documentRecipients, sendDocument } from "@/server/send"
import { publicEnv, setupBindings } from "../helpers/bindings"
import { pdfText } from "../helpers/pdf"

interface Sent {
  subject: string
  text: string
  html: string
  attachments: Array<{ filename: string; content: unknown }>
}

const bindings = setupBindings()
const BY = "owner@example.com"
const TODAY = "2027-01-01"
const ORIGIN = "https://i.example.com"

let s: Scope
let customerId: string
let sent: Array<Sent>

const env = () =>
  ({
    ...publicEnv(bindings),
    EMAIL: {
      send: (mail: Sent) => {
        sent.push(mail)
        return Promise.resolve({ messageId: "test" })
      },
    },
  }) as unknown as AppEnv

const lines = [
  {
    description: "Hosting",
    unit: "month",
    quantity: 1000,
    rate: 50_000,
    taxCategory: "out_of_scope" as const,
    taxRate: 0,
  },
]

beforeEach(async () => {
  const db = bindings.db
  sent = []
  s = {
    db,
    bid: await createBusiness(db, { name: "Cove Craft", slug: "cove", ownerEmail: BY }, BY),
  }
  await db
    .prepare(
      `UPDATE businesses SET gst_registered = 0, email_provider = 'cloudflare',
        email_method = 'cloudflare', email_from_address = 'billing@cove.example' WHERE id = ?`
    )
    .bind(s.bid)
    .run()
  customerId = (
    await createCustomer(
      s,
      {
        name: "Harbour Lights",
        tin: "",
        address: "",
        phone: "",
        email: "hello@harbour.example",
        notes: "",
        currency: "MVR",
        paymentTermsDays: null,
        contacts: [],
      },
      BY
    )
  ).id
})

/** One email went out, for the issued document, and every part of it gives its number. */
async function expectIssuedMail(id: string) {
  const doc = await getDocument(s, id)
  expect(doc.status).toBe("sent")
  expect(doc.number).toBeTruthy()
  expect(sent).toHaveLength(1)
  const mail = sent[0]!
  const number = doc.number!
  const pdf = await pdfText(new Uint8Array(mail.attachments[0]!.content as ArrayBuffer))
  for (const part of [mail.subject, mail.text, mail.html, pdf]) expect(part).toContain(number)
  expect(mail.attachments[0]!.filename).toContain(number.replace(/[^A-Za-z0-9._-]+/g, "-"))
  const all = [mail.subject, mail.text, mail.html, mail.attachments[0]!.filename, pdf].join("\n")
  expect(all).not.toMatch(/draft|\{number\}/i)
  expect(doc.emails[0]!.subject).toBe(mail.subject)
  return mail
}

describe("emailing a draft", () => {
  for (const kind of ["invoice", "quote"] as const) {
    it(`gives a recurring ${kind} its number, not "draft"`, async () => {
      const schedule: RecurringInput = {
        kind,
        name: "Monthly hosting",
        frequency: "monthly",
        every: 1,
        startDate: TODAY,
        endDate: null,
        active: true,
        action: "send",
        template: {
          customerId,
          currency: "MVR",
          exchangeRate: 10_000,
          taxMode: "document",
          lines,
          notes: "",
          terms: "",
          reference: "",
          days: 30,
        },
      }
      await saveRecurring(s, null, schedule, BY, TODAY)
      const report = await runBusinessDaily(env(), s, Date.parse(`${TODAY}T01:07:00Z`))
      expect(report).toMatchObject({ created: 1, sent: 1, errors: [] })
      const { rows } = await listDocuments(s, kind, { page: 1 })
      await expectIssuedMail(rows[0]!.id)
    })
  }

  it("fills in the number when sent from the dialog, whatever else was typed", async () => {
    // "$&" means something to String.replace: the number must go in as it is.
    await s.db
      .prepare("UPDATE businesses SET invoice_prefix = 'A$&-' WHERE id = ?")
      .bind(s.bid)
      .run()
    const id = await createDocument(
      s,
      "invoice",
      {
        customerId,
        issueDate: TODAY,
        dueDate: null,
        validUntil: null,
        reference: "",
        currency: "MVR",
        exchangeRate: 10_000,
        taxMode: "document",
        lines,
        notes: "",
        terms: "",
        creditedInvoiceId: null,
      },
      BY
    )
    const draft = await getDocument(s, id)
    const offered = defaultMail(await getBusiness(s), draft)
    expect(offered.subject).toBe("Invoice {number} from Cove Craft")
    await sendDocument(
      env(),
      s,
      {
        id,
        to: await documentRecipients(s, draft),
        cc: [],
        subject: offered.subject,
        message: `${offered.message}\n\nCall us about {number}.`,
      },
      BY,
      TODAY,
      ORIGIN
    )
    const { number } = await getDocument(s, id)
    expect(sent[0]!.subject).toBe(`Invoice ${number} from Cove Craft`)
    expect(sent[0]!.text).toContain(`Call us about ${number}.`)
    expect(sent[0]!.text).not.toMatch(/draft|\{number\}/i)
  })
})
