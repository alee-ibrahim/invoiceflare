/**
 * Attachments: type sniffing, business scoping, roles, the public link's
 * "include in share", deletes that take the files with them, and expense
 * receipts moved over by the migration. Against a real D1 and R2.
 */
import { beforeEach, describe, expect, it } from "vite-plus/test"
import { can } from "@/lib/roles"
import type { Role } from "@/lib/roles"
import {
  addAttachment,
  deleteAttachment,
  emailAttachments,
  listAttachments,
  sniffType,
  updateAttachment,
} from "@/server/attachments"
import { createBusiness } from "@/server/business"
import { createCustomer, deleteCustomer } from "@/server/customers"
import type { Scope } from "@/server/db"
import { createDocument, ensureShareToken, issueDocument } from "@/server/documents"
import { createExpense, getExpense } from "@/server/expenses"
import { deletePayment, recordPayment } from "@/server/payments"
import { handlePublic } from "@/server/public"
import { handleConsoleRoute } from "@/server/routes"
import type { AppEnv } from "@/server/send"
import { MIGRATION_STATEMENTS, publicEnv, setupBindings } from "../helpers/bindings"

const bindings = setupBindings()
const BY = "owner@example.com"
const TODAY = "2026-12-09"

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1])
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d])
const PDF = new TextEncoder().encode("%PDF-1.7\n%âãÏÓ\n1 0 obj\n<<>>\nendobj\n%%EOF\n")
const text = (s: string) => new TextEncoder().encode(s)

let a: Scope
let b: Scope

async function setup(name: string, slug: string): Promise<Scope> {
  return {
    db: bindings.db,
    bid: await createBusiness(bindings.db, { name, slug, ownerEmail: BY }, BY),
  }
}

async function issuedInvoice(s: Scope) {
  const customer = await createCustomer(
    s,
    {
      name: "Coral Bay Resort",
      tin: "",
      address: "",
      phone: "",
      email: "",
      notes: "",
      currency: "MVR",
      paymentTermsDays: 30,
      contacts: [],
    },
    BY
  )
  const invoice = await createDocument(
    s,
    "invoice",
    {
      customerId: customer.id,
      issueDate: "2026-12-01",
      dueDate: "2026-12-31",
      validUntil: null,
      reference: "",
      currency: "MVR",
      exchangeRate: 10_000,
      taxMode: "document",
      lines: [
        {
          description: "Thatch",
          unit: "",
          quantity: 1000,
          rate: 100_000,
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
  await issueDocument(s, invoice, BY, TODAY)
  const payment = await recordPayment(
    s,
    {
      invoiceId: invoice,
      date: TODAY,
      amount: 50_000,
      method: "cheque",
      bank: "SBI",
      reference: "SBI cheque 0001",
      notes: "",
    },
    BY,
    TODAY
  )
  return { customer: customer.id, invoice, payment }
}

const env = () => publicEnv(bindings) as unknown as AppEnv
const actor = (s: Scope, role: Role, email = `${role}@example.com`) => ({
  email,
  isAdmin: false,
  role,
  level: role,
  bid: s.bid,
})

function upload(
  s: Scope,
  role: Role,
  path: string,
  bytes: Uint8Array<ArrayBuffer>,
  name: string,
  type: string,
  fields: Record<string, string> = {}
) {
  const form = new FormData()
  form.append("file", new File([bytes], name, { type }))
  for (const [k, v] of Object.entries(fields)) form.append(k, v)
  return handleConsoleRoute(
    new Request(`https://app.example.com/b/x${path}`, { method: "POST", body: form }),
    env(),
    actor(s, role),
    path
  )
}

const get = (s: Scope, role: Role, path: string) =>
  handleConsoleRoute(new Request(`https://app.example.com/b/x${path}`), env(), actor(s, role), path)

async function auditActions(s: Scope) {
  const { results } = await s.db
    .prepare("SELECT action, actor FROM audit_log WHERE business_id = ? ORDER BY id")
    .bind(s.bid)
    .all<{ action: string; actor: string }>()
  return results
}

beforeEach(async () => {
  a = await setup("Palm Thatch Trading", "palm")
  b = await setup("Reef Supplies", "reef")
})

describe("type sniffing", () => {
  it("knows photos and PDFs by their bytes", () => {
    expect(sniffType(JPEG)).toBe("image/jpeg")
    expect(sniffType(PNG)).toBe("image/png")
    expect(sniffType(text("RIFF\0\0\0\0WEBPVP8 "))).toBe("image/webp")
    expect(sniffType(text("\0\0\0\x18ftypheic\0\0\0\0"))).toBe("image/heic")
    expect(sniffType(PDF)).toBe("application/pdf")
  })

  it("refuses everything else, whatever it is called", () => {
    expect(sniffType(text("<html><script>alert(1)</script>"))).toBeNull()
    expect(sniffType(text("<svg xmlns='http://www.w3.org/2000/svg'/>"))).toBeNull()
    expect(sniffType(text("MZ\x90\0\x03\0\0\0"))).toBeNull()
    expect(sniffType(text("\0\0\0\x18ftypmp42\0\0\0\0"))).toBeNull()
    expect(sniffType(new Uint8Array())).toBeNull()
  })
})

describe("uploads", () => {
  it("stores a cheque photo on a payment, under the business's prefix, with an audit row", async () => {
    const { payment } = await issuedInvoice(a)
    const response = (await upload(
      a,
      "staff",
      `/_attachments/payment/${payment}`,
      JPEG,
      "cheque.jpeg",
      "image/jpeg"
    ))!
    expect(response.status).toBe(200)
    const [file] = await listAttachments(a, "payment", payment)
    expect(file).toMatchObject({ mime: "image/jpeg", filename: "cheque.jpg", size: JPEG.length })
    const row = await a.db
      .prepare("SELECT r2_key FROM attachments WHERE id = ?")
      .bind(file!.id)
      .first<{ r2_key: string }>()
    expect(row!.r2_key.startsWith(`b/${a.bid}/attachments/payment/${payment}/`)).toBe(true)
    expect(await bindings.bucket.head(row!.r2_key)).not.toBeNull()
    expect(await auditActions(a)).toContainEqual({
      action: "attachment.add",
      actor: "staff@example.com",
    })
  })

  it("types a file by its bytes, not its name or the browser's word", async () => {
    const { invoice } = await issuedInvoice(a)
    const fake = (await upload(
      a,
      "owner",
      `/_attachments/document/${invoice}`,
      text("<html><script>alert(1)</script></html>"),
      "cheque.jpg",
      "image/jpeg"
    ))!
    expect(fake.status).toBe(415)
    const pdf = (await upload(
      a,
      "owner",
      `/_attachments/document/${invoice}`,
      PDF,
      "po.png",
      "image/png"
    ))!
    expect(pdf.status).toBe(200)
    const [file] = await listAttachments(a, "document", invoice)
    expect(file).toMatchObject({ mime: "application/pdf", filename: "po.pdf" })
    expect(await listAttachments(a, "document", invoice)).toHaveLength(1)
  })

  it("refuses empty and oversized files", async () => {
    const { customer } = await issuedInvoice(a)
    await expect(
      addAttachment(
        a,
        bindings.bucket,
        "customer",
        customer,
        { bytes: new ArrayBuffer(0), filename: "x" },
        BY
      )
    ).rejects.toThrow(/empty/)
    const big = new Uint8Array(20 * 1024 * 1024 + 1)
    big.set(JPEG)
    await expect(
      addAttachment(
        a,
        bindings.bucket,
        "customer",
        customer,
        { bytes: big.buffer, filename: "x.jpg" },
        BY
      )
    ).rejects.toThrow(/20 MB/)
  })

  it("only shares and emails documents' files", async () => {
    const { payment } = await issuedInvoice(a)
    const file = await addAttachment(
      a,
      bindings.bucket,
      "payment",
      payment,
      { bytes: JPEG.slice().buffer, filename: "slip.jpg", inShare: true, inEmail: true },
      BY
    )
    expect(file).toMatchObject({ inShare: false, inEmail: false })
  })
})

describe("scoping", () => {
  it("can't attach to, list or open another business's records", async () => {
    const other = await issuedInvoice(b)
    const mine = await issuedInvoice(a)
    // Another business's payment through this business's URL: not found.
    const response = (await upload(
      a,
      "owner",
      `/_attachments/payment/${other.payment}`,
      JPEG,
      "cheque.jpg",
      "image/jpeg"
    ))!
    expect(response.status).toBe(404)
    await expect(listAttachments(a, "payment", other.payment)).rejects.toThrow(/does not exist/)

    const theirs = await addAttachment(
      b,
      bindings.bucket,
      "payment",
      other.payment,
      { bytes: JPEG.slice().buffer, filename: "cheque.jpg" },
      BY
    )
    expect((await get(a, "owner", `/_attachment/${theirs.id}`))!.status).toBe(404)
    await expect(deleteAttachment(a, bindings.bucket, theirs.id, BY)).rejects.toThrow(
      /does not exist/
    )
    await expect(updateAttachment(a, theirs.id, { note: "x" }, BY)).rejects.toThrow(
      /does not exist/
    )
    // Its own business still reads it, with the upload's safety headers.
    const own = (await get(b, "staff", `/_attachment/${theirs.id}`))!
    expect(own.status).toBe(200)
    expect(own.headers.get("Content-Type")).toBe("image/jpeg")
    expect(own.headers.get("X-Content-Type-Options")).toBe("nosniff")
    expect(own.headers.get("Content-Security-Policy")).toMatch(/sandbox/)
    expect(await listAttachments(a, "payment", mine.payment)).toEqual([])
  })
})

describe("roles", () => {
  it("lets everyone attach and only owners and accountants delete", () => {
    for (const role of ["owner", "accountant", "staff"] as const)
      expect(can(role, "attachments.write")).toBe(true)
    expect(can("staff", "delete")).toBe(false)
    expect(can("accountant", "delete")).toBe(true)
  })

  it("deletes the file from R2 too, and logs who did it", async () => {
    const { payment } = await issuedInvoice(a)
    const file = await addAttachment(
      a,
      bindings.bucket,
      "payment",
      payment,
      { bytes: JPEG.slice().buffer, filename: "cheque.jpg" },
      "staff@example.com"
    )
    await deleteAttachment(a, bindings.bucket, file.id, "accountant@example.com")
    expect(await listAttachments(a, "payment", payment)).toEqual([])
    expect((await bindings.bucket.list({ prefix: `b/${a.bid}/attachments/` })).objects).toEqual([])
    expect(await auditActions(a)).toContainEqual({
      action: "attachment.delete",
      actor: "accountant@example.com",
    })
  })
})

describe("public links", () => {
  it("show a document's file only once it is marked for sharing", async () => {
    const { invoice, payment } = await issuedInvoice(a)
    const token = await ensureShareToken(a, invoice)
    const doc = await addAttachment(
      a,
      bindings.bucket,
      "document",
      invoice,
      { bytes: PDF.slice().buffer, filename: "signed.pdf" },
      BY
    )
    const slip = await addAttachment(
      a,
      bindings.bucket,
      "payment",
      payment,
      { bytes: JPEG.slice().buffer, filename: "cheque.jpg" },
      BY
    )
    const open = (path: string) =>
      handlePublic(new Request(`https://i.example.com${path}`), env(), null)

    expect((await open(`/s/${token}/a/${doc.id}`)).status).toBe(404)
    expect(await (await open(`/s/${token}`)).text()).not.toContain("signed.pdf")

    await updateAttachment(a, doc.id, { inShare: true }, BY)
    const served = await open(`/s/${token}/a/${doc.id}`)
    expect(served.status).toBe(200)
    expect(served.headers.get("Content-Type")).toBe("application/pdf")
    expect(await (await open(`/s/${token}`)).text()).toContain("signed.pdf")
    // A payment's file never goes out on the link.
    expect((await open(`/s/${token}/a/${slip.id}`)).status).toBe(404)
  })

  it("emails only the files marked for email", async () => {
    const { invoice } = await issuedInvoice(a)
    await addAttachment(
      a,
      bindings.bucket,
      "document",
      invoice,
      { bytes: PDF.slice().buffer, filename: "a.pdf", inEmail: true },
      BY
    )
    await addAttachment(
      a,
      bindings.bucket,
      "document",
      invoice,
      { bytes: PDF.slice().buffer, filename: "b.pdf" },
      BY
    )
    const files = await emailAttachments(a, bindings.bucket, invoice)
    expect(files.map((f) => f.filename)).toEqual(["a.pdf"])
  })
})

describe("records and their files", () => {
  it("deleting a payment or a customer deletes their files", async () => {
    const { payment } = await issuedInvoice(a)
    await addAttachment(
      a,
      bindings.bucket,
      "payment",
      payment,
      { bytes: JPEG.slice().buffer, filename: "c.jpg" },
      BY
    )
    await deletePayment(a, payment, BY, TODAY, bindings.bucket)
    const lone = await createCustomer(
      a,
      {
        name: "Lone",
        tin: "",
        address: "",
        phone: "",
        email: "",
        notes: "",
        currency: "MVR",
        paymentTermsDays: null,
        contacts: [],
      },
      BY
    )
    await addAttachment(
      a,
      bindings.bucket,
      "customer",
      lone.id,
      { bytes: PDF.slice().buffer, filename: "contract.pdf" },
      BY
    )
    await deleteCustomer(a, lone.id, BY, bindings.bucket)
    const left = await a.db
      .prepare("SELECT COUNT(*) AS n FROM attachments WHERE business_id = ?")
      .bind(a.bid)
      .first<{ n: number }>()
    expect(left!.n).toBe(0)
    expect((await bindings.bucket.list({ prefix: `b/${a.bid}/` })).objects).toEqual([])
  })

  it("moves an expense's old receipt into its attachments", async () => {
    const id = await createExpense(
      a,
      {
        date: TODAY,
        vendor: "STO",
        vendorTin: "",
        billNumber: "",
        category: "Supplies",
        description: "",
        currency: "MVR",
        exchangeRate: 10_000,
        amount: 10_800,
        gst: 800,
        gstClaimable: true,
        gstRate: 800,
        expenditure: "revenue",
        paymentMethod: "cash",
      },
      BY
    )
    const key = `b/${a.bid}/receipts/${id}/old`
    await bindings.bucket.put(key, JPEG)
    await a.db
      .prepare(
        "UPDATE expenses SET receipt_key = ?, receipt_type = 'image/jpeg', receipt_name = 'r.jpg' WHERE id = ?"
      )
      .bind(key, id)
      .run()
    const moveReceipts = MIGRATION_STATEMENTS.find((sql) =>
      sql.startsWith("INSERT INTO attachments")
    )!
    await a.db.prepare(moveReceipts).run()

    const expense = await getExpense(a, id)
    expect(expense).toMatchObject({ hasReceipt: true, attachmentCount: 1 })
    const [file] = await listAttachments(a, "expense", id)
    expect(file).toMatchObject({ filename: "r.jpg", mime: "image/jpeg", uploadedBy: BY })
    const old = (await get(a, "staff", `/_receipt/${id}`))!
    expect(old.status).toBe(302)
    expect(old.headers.get("Location")).toMatch(new RegExp(`/_attachment/${expense.receiptId}$`))
    expect((await get(a, "staff", `/_attachment/${expense.receiptId}`))!.status).toBe(200)
  })
})
