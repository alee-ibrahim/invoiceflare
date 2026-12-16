/** Document design: saved per business, and followed by the PDFs. */
import { inflateSync } from "node:zlib"
import { beforeEach, describe, expect, it } from "vite-plus/test"
import { DEFAULT_DESIGN, fitLogo, hexToRgb, inkOn, letterheadShowsName, tint } from "@/lib/design"
import { businessSchema } from "@/lib/schemas"
import type { BusinessInput } from "@/lib/schemas"
import { createBusiness, getBusiness, saveBusiness } from "@/server/business"
import { createCustomer, customerStatement } from "@/server/customers"
import type { Scope } from "@/server/db"
import { createDocument, getDocument, issueDocument } from "@/server/documents"
import { documentPdf, palette, statementPdf } from "@/server/pdf"
import { setupBindings } from "../helpers/bindings"

const bindings = setupBindings()
const BY = "owner@example.com"
const NAME = "Palm Thatch Trading"

/** A 4 × 2 white PNG: enough for pdf-lib to embed as a logo. */
const LOGO = {
  bytes: Uint8Array.from(
    atob(
      "iVBORw0KGgoAAAANSUhEUgAAAAQAAAACCAIAAAASFvFNAAAAEklEQVR4nGP4//8/AwMDAwMAJPEF/fLhnJAAAAAASUVORK5CYII="
    ),
    (c) => c.charCodeAt(0)
  ),
  type: "image/png",
}

/** Every text-showing operand in the PDF's content streams, decoded from hex. */
function drawnText(pdf: Uint8Array): Array<string> {
  const raw = new TextDecoder("latin1").decode(pdf)
  const out: Array<string> = []
  for (const m of raw.matchAll(/stream\r?\n/g)) {
    const start = m.index + m[0].length
    const end = raw.indexOf("endstream", start)
    let body: string
    try {
      body = new TextDecoder("latin1").decode(inflateSync(pdf.subarray(start, end)))
    } catch {
      continue
    }
    for (const t of body.matchAll(/<([0-9A-Fa-f]+)> Tj/g)) {
      out.push(t[1]!.replace(/../g, (h) => String.fromCharCode(parseInt(h, 16))))
    }
  }
  return out
}

const settings = (over: Partial<BusinessInput> = {}): BusinessInput =>
  businessSchema.parse({
    name: NAME,
    invoicePrefix: "INV-",
    invoiceNext: 1,
    quotePrefix: "QUO-",
    quoteNext: 1,
    creditPrefix: "CN-",
    creditNext: 1,
    usdRate: 154_200,
    reminderDays: "",
    ...over,
  })

let s: Scope
beforeEach(async () => {
  s = {
    db: bindings.db,
    bid: await createBusiness(bindings.db, { name: NAME, slug: "palm", ownerEmail: BY }, BY),
  }
})

async function quote() {
  const customer = await createCustomer(
    s,
    {
      name: "Coral Bay Resort",
      tin: "",
      address: "K. Example Island",
      phone: "",
      email: "",
      notes: "",
      currency: "MVR",
      paymentTermsDays: 30,
      contacts: [],
    },
    BY
  )
  const id = await createDocument(
    s,
    "quote",
    {
      customerId: customer.id,
      issueDate: "2026-12-01",
      dueDate: null,
      validUntil: "2026-12-31",
      reference: "",
      currency: "MVR",
      exchangeRate: 10_000,
      taxMode: "document",
      lines: [
        {
          description: "Thatch panels",
          unit: "pcs",
          quantity: 10_000,
          rate: 15_000,
          taxCategory: "standard",
          taxRate: 800,
        },
      ],
      notes: "",
      terms: "",
      creditedInvoiceId: null,
    },
    BY
  )
  await issueDocument(s, id, BY, "2026-12-01")
  return { id, customer: customer.id }
}

describe("document design settings", () => {
  it("defaults to the original look", async () => {
    expect((await getBusiness(s)).design).toEqual(DEFAULT_DESIGN)
    expect(DEFAULT_DESIGN).toEqual({ showName: true, logoSize: "m", accent: "" })
  })

  it("saves the name toggle, logo size and accent", async () => {
    const business = await saveBusiness(
      s,
      settings({ docShowName: false, docLogoSize: "l", docAccent: "#1E3A8A" }),
      BY
    )
    expect(business.design).toEqual({ showName: false, logoSize: "l", accent: "#1e3a8a" })
    // Saving settings without the fields (an older client) puts the defaults back, not junk.
    expect((await saveBusiness(s, settings(), BY)).design).toEqual(DEFAULT_DESIGN)
  })

  it("refuses an accent that is not #rrggbb, in the schema and in D1", async () => {
    expect(businessSchema.safeParse({ ...settings(), docAccent: "blue" }).success).toBe(false)
    expect(businessSchema.safeParse({ ...settings(), docLogoSize: "xl" }).success).toBe(false)
    await expect(
      s.db.prepare("UPDATE businesses SET doc_accent = 'red' WHERE id = ?").bind(s.bid).run()
    ).rejects.toThrow(/CHECK/)
  })
})

describe("design rules", () => {
  it("prints the name unless a logo stands for it", () => {
    expect(letterheadShowsName({ ...DEFAULT_DESIGN, showName: false }, true)).toBe(false)
    expect(letterheadShowsName({ ...DEFAULT_DESIGN, showName: false }, false)).toBe(true)
    expect(letterheadShowsName(DEFAULT_DESIGN, true)).toBe(true)
  })

  it("fits the logo in a box per size, keeping proportions and never enlarging", () => {
    expect(fitLogo(1100, 540, "m")).toEqual({ width: 110, height: 54 })
    const small = fitLogo(400, 100, "s")
    const large = fitLogo(400, 100, "l")
    expect(small.width / small.height).toBeCloseTo(4)
    expect(large.width).toBeGreaterThan(small.width)
    expect(fitLogo(20, 10, "l")).toEqual({ width: 20, height: 10 })
  })

  it("picks readable header text and a pale total fill", () => {
    expect(hexToRgb("")).toBeNull()
    expect(hexToRgb("#zzzzzz")).toBeNull()
    expect(inkOn(hexToRgb("#1e3a8a")!)).toBe("white")
    expect(inkOn(hexToRgb("#fde047")!)).toBe("black")
    for (const c of tint(hexToRgb("#1e3a8a")!)) expect(c).toBeGreaterThan(0.85)
    // No accent: the grey header and fills of before.
    const grey = palette({ accent: "" })
    expect(grey.headerFill).toEqual(grey.strongFill)
    expect(palette({ accent: "#1e3a8a" }).headerText).toEqual({
      type: "RGB",
      red: 1,
      green: 1,
      blue: 1,
    })
  })
})

describe("PDF letterhead", () => {
  it("prints the name under the logo by default, and leaves it to the logo when turned off", async () => {
    const { id, customer } = await quote()
    const doc = await getDocument(s, id)

    const withName = drawnText(await documentPdf(await getBusiness(s), doc, { logo: LOGO }))
    expect(withName).toContain(NAME)

    await saveBusiness(
      s,
      settings({ docShowName: false, docLogoSize: "s", docAccent: "#0f766e" }),
      BY
    )
    const business = await getBusiness(s)
    const logoOnly = drawnText(await documentPdf(business, doc, { logo: LOGO }))
    expect(logoOnly).not.toContain(NAME)
    expect(logoOnly).toContain("QUOTATION")
    // The footer still names the business.
    expect(logoOnly.some((t) => t.startsWith(`${NAME}  `))).toBe(true)

    // Without a logo the name is printed whatever the setting says.
    expect(drawnText(await documentPdf(business, doc, { logo: null }))).toContain(NAME)

    const statement = await customerStatement(s, customer, "2026-12-01", "2026-12-31")
    expect(drawnText(await statementPdf(business, statement, { logo: LOGO }))).not.toContain(NAME)
  })
})
