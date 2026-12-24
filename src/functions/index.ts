/**
 * Server functions behind the UI. Business functions take the business's slug
 * (from the URL) and go through `secure` with the permission they need
 * (src/lib/roles.ts); install functions go through `secureInstall`.
 */
import { createServerFn } from "@tanstack/react-start"
import { z } from "zod"
import { IMPORT_TYPES } from "@/lib/imports"
import { PERMISSIONS, can } from "@/lib/roles"
import type { Permission } from "@/lib/roles"
import type { DocumentKind } from "@/lib/status"
import {
  KIND_PARAM,
  businessSchema,
  customerSchema,
  domainSchema,
  dateSchema,
  documentSchema,
  documentsSearchSchema,
  emailListSchema,
  expenseSchema,
  expensesSearchSchema,
  idSchema,
  memberSchema,
  newBusinessSchema,
  paymentSchema,
  periodSchema,
  productSchema,
  productsSearchSchema,
  projectSchema,
  projectsSearchSchema,
  recurringSchema,
  sendSchema,
  slugSchema,
} from "@/lib/schemas"
import { accessState, memberAccess, syncAccess } from "@/server/access-sync"
import {
  ATTACHMENT_ENTITIES,
  deleteAttachment,
  listAttachments,
  updateAttachment,
} from "@/server/attachments"
import { listAudit } from "@/server/audit"
import {
  createBusiness,
  getBusiness,
  listBusinesses,
  saveBusiness,
  setBusinessArchived,
} from "@/server/business"
import { runDaily } from "@/server/cron"
import {
  createCustomer,
  customerOptions,
  customerStatement,
  defaultRecipients,
  deleteCustomer,
  getCustomer,
  listCustomers,
  setCustomerArchived,
  updateCustomer,
} from "@/server/customers"
import {
  convertQuote,
  createDocument,
  deleteDocument,
  duplicateDocument,
  ensureShareToken,
  getDocument,
  getDocumentRow,
  issueDocument,
  listDocuments,
  openInvoices,
  revokeShareToken,
  setQuoteStatus,
  updateDocument,
  voidDocument,
} from "@/server/documents"
import { emailProblem } from "@/server/email"
import { listDomains, removeDomain, saveDomain } from "@/server/hosts"
import { AppError } from "@/server/errors"
import {
  createExpense,
  deleteExpense,
  expenseCategories,
  getExpense,
  listExpenses,
  updateExpense,
} from "@/server/expenses"
import { runImport } from "@/server/importer"
import { setting } from "@/server/settings"
import { deletePayment, listPayments, recordPayment } from "@/server/payments"
import {
  backfillProducts,
  createProduct,
  deleteProduct,
  listProducts,
  productOptions,
  updateProduct,
} from "@/server/products"
import {
  assignProject,
  createProject,
  deleteProject,
  getProject,
  listProjects,
  projectOptions,
  updateProject,
} from "@/server/projects"
import { deleteRecurring, getRecurring, listRecurring, saveRecurring } from "@/server/recurring"
import {
  arAging,
  cashFlow,
  dashboard,
  expensesByCategory,
  gstReturn,
  incomeTaxSummary,
  profitAndLoss,
  salesByCustomer,
  salesByItem,
} from "@/server/reports"
import {
  defaultMail,
  documentRecipients,
  sendDocument,
  sendStatement,
  shareUrl,
} from "@/server/send"
import {
  authorize,
  authorizeAttachmentsRead,
  authorizeDocumentRead,
  listAdmins,
  listMembers,
  myBusinesses,
  removeMember,
  saveMember,
  setAdmin,
} from "@/server/users"
import type { Call } from "./core"
import { appEnv, secure, secureInstall } from "./core"

/** Every business call names its business; membership is checked by `secure`. */
const biz = z.object({ business: slugSchema })
const byId = biz.extend({ id: idSchema })
/**
 * Writing a document, past the `quotes.write` that `secure` checked: a quote
 * needs nothing more, an invoice `documents.write`, a credit note
 * `creditNote` (`finance.write` unless the call says otherwise).
 */
const authorizeWrite = (
  call: Call,
  kind: DocumentKind,
  creditNote: Permission = "finance.write"
) => {
  if (kind === "invoice") authorize(call.actor, "documents.write")
  else if (kind === "credit_note") authorize(call.actor, creditNote)
}

/* Install */

/** Who is signed in and which businesses they belong to. */
export const getMeFn = createServerFn({ method: "GET" }).handler(({ context }) =>
  secureInstall(context, { admin: false }, async (person, db) => {
    const all = await myBusinesses(db, person.email)
    // On a business's own hostname, only that business exists.
    const hostBid = (context as { hostBid?: string | null } | undefined)?.hostBid
    return {
      user: person.email,
      isAdmin: person.isAdmin && !hostBid,
      hostBound: Boolean(hostBid),
      businesses: hostBid ? all.filter((b) => b.id === hostBid) : all,
    }
  })
)

export const listBusinessesFn = createServerFn({ method: "GET" }).handler(({ context }) =>
  secureInstall(context, { admin: true }, async (_person, db) => ({
    businesses: await listBusinesses(db),
    admins: await listAdmins(db),
    audit: await listAudit({ db, bid: null }, { page: 1, size: 20 }),
  }))
)

/**
 * After any change to who may sign in: push the full list to Cloudflare
 * Access. The change itself is already saved; a failed sync is recorded and
 * shown with a retry, never thrown.
 */
const syncAccessAfter = (by: string, bid: string | null = null) =>
  syncAccess(appEnv, { actor: by, bid })

export const createBusinessFn = createServerFn({ method: "POST" })
  .validator(newBusinessSchema)
  .handler(({ context, data }) =>
    secureInstall(context, { admin: true }, async (person, db) => {
      const id = await createBusiness(db, data, person.email)
      await syncAccessAfter(person.email)
      return id
    })
  )

export const archiveBusinessFn = createServerFn({ method: "POST" })
  .validator(z.object({ id: idSchema, archived: z.boolean() }))
  .handler(({ context, data }) =>
    secureInstall(context, { admin: true }, async (person, db) => {
      await setBusinessArchived(db, data.id, data.archived, person.email)
      return { access: await syncAccessAfter(person.email) }
    })
  )

export const setAdminFn = createServerFn({ method: "POST" })
  .validator(z.object({ email: z.email(), admin: z.boolean() }))
  .handler(({ context, data }) =>
    secureInstall(context, { admin: true }, async (person, db) => {
      await setAdmin(db, data.email.toLowerCase(), data.admin, person.email)
      return { access: await syncAccessAfter(person.email) }
    })
  )

export const listDomainsFn = createServerFn({ method: "GET" })
  .validator(z.object({ businessId: idSchema }))
  .handler(({ context, data }) =>
    secureInstall(context, { admin: true }, async (_person, db) => ({
      domains: await listDomains(db, data.businessId),
      baseDomain: setting(appEnv, "BASE_DOMAIN"),
      fallbackOrigin: setting(appEnv, "FALLBACK_ORIGIN"),
    }))
  )

export const saveDomainFn = createServerFn({ method: "POST" })
  .validator(domainSchema.extend({ businessId: idSchema }))
  .handler(({ context, data }) =>
    secureInstall(context, { admin: true }, async (person, db) => {
      await saveDomain(db, appEnv, data.businessId, data, person.email)
      // A domain with its own Access app gets the managed policy attached.
      return { access: await syncAccessAfter(person.email, data.businessId) }
    })
  )

export const removeDomainFn = createServerFn({ method: "POST" })
  .validator(z.object({ businessId: idSchema, hostname: z.string().max(253) }))
  .handler(({ context, data }) =>
    secureInstall(context, { admin: true }, async (person, db) => {
      await removeDomain(db, data.businessId, data.hostname.toLowerCase(), person.email)
      return { access: await syncAccessAfter(person.email, data.businessId) }
    })
  )

/* One business: who I am in it, and its defaults */

export const getAppInfo = createServerFn({ method: "GET" })
  .validator(biz)
  .handler(({ context, data }) =>
    secure(context, data.business, "app.read", async (call) => {
      const business = await getBusiness(call.s)
      const permissions = Object.fromEntries(
        (Object.keys(PERMISSIONS) as Array<Permission>).map((p) => [p, can(call.actor.level, p)])
      ) as Record<Permission, boolean>
      return {
        user: call.actor.email,
        isAdmin: call.actor.isAdmin,
        role: call.actor.role,
        level: call.actor.level,
        permissions,
        business: {
          slug: business.slug,
          name: business.name,
          tin: business.tin,
          hasLogo: business.hasLogo,
          design: business.design,
          gstRegistered: business.gstRegistered,
          gstSector: business.gstSector,
          filingPeriod: business.filingPeriod,
          defaultTaxRate: business.defaultTaxRate,
          usdRate: business.usdRate,
          paymentTermsDays: business.paymentTermsDays,
          quoteValidityDays: business.quoteValidityDays,
          invoiceTerms: business.invoiceTerms,
          quoteTerms: business.quoteTerms,
          timeZone: business.timeZone,
          configured: business.tin !== "" || business.address !== "",
        },
        emailProblem: emailProblem(call.env, business),
        today: await call.today(),
        timeZone: business.timeZone,
      }
    })
  )

/* Customers */

export const listCustomersFn = createServerFn({ method: "GET" })
  .validator(
    biz.extend({
      q: z.string().max(200).optional(),
      page: z.number().int().min(1).default(1),
      archived: z.boolean().optional(),
    })
  )
  .handler(({ context, data }) =>
    secure(context, data.business, "records.read", (call) => listCustomers(call.s, data))
  )

export const customerOptionsFn = createServerFn({ method: "GET" })
  .validator(biz)
  .handler(({ context, data }) =>
    secure(context, data.business, "quotes.read", (call) => customerOptions(call.s))
  )

export const getCustomerFn = createServerFn({ method: "GET" })
  .validator(byId)
  .handler(({ context, data }) =>
    secure(context, data.business, "records.read", async (call) => {
      const customer = await getCustomer(call.s, data.id)
      const [invoices, quotes] = await Promise.all([
        listDocuments(call.s, "invoice", { customer: data.id, page: 1 }, 50),
        listDocuments(call.s, "quote", { customer: data.id, page: 1 }, 20),
      ])
      return { customer, invoices: invoices.rows, quotes: quotes.rows }
    })
  )

export const createCustomerFn = createServerFn({ method: "POST" })
  .validator(biz.extend({ customer: customerSchema }))
  .handler(({ context, data }) =>
    secure(context, data.business, "customers.create", async (call) => {
      return (await createCustomer(call.s, data.customer, call.by)).id
    })
  )

export const updateCustomerFn = createServerFn({ method: "POST" })
  .validator(byId.extend({ customer: customerSchema }))
  .handler(({ context, data }) =>
    secure(context, data.business, "customers.write", async (call) => {
      await updateCustomer(call.s, data.id, data.customer, call.by)
    })
  )

export const archiveCustomerFn = createServerFn({ method: "POST" })
  .validator(byId.extend({ archived: z.boolean() }))
  .handler(({ context, data }) =>
    secure(context, data.business, "customers.write", (call) =>
      setCustomerArchived(call.s, data.id, data.archived, call.by)
    )
  )

export const deleteCustomerFn = createServerFn({ method: "POST" })
  .validator(byId)
  .handler(({ context, data }) =>
    secure(context, data.business, "delete", (call) =>
      deleteCustomer(call.s, data.id, call.by, call.env.FILES)
    )
  )

const statementRange = byId
  .extend({ from: dateSchema, to: dateSchema })
  .refine((d) => d.from <= d.to, "The range ends before it starts.")

export const customerStatementFn = createServerFn({ method: "GET" })
  .validator(statementRange)
  .handler(({ context, data }) =>
    secure(context, data.business, "reports.read", async (call) => {
      const statement = await customerStatement(call.s, data.id, data.from, data.to)
      return {
        statement,
        recipients: defaultRecipients(
          statement.customer,
          (await getCustomer(call.s, data.id)).contacts,
          "statement"
        ),
      }
    })
  )

export const sendStatementFn = createServerFn({ method: "POST" })
  .validator(
    byId.extend({
      from: dateSchema,
      to: dateSchema,
      recipients: emailListSchema.refine((l) => l.length > 0, "Add at least one recipient."),
      cc: emailListSchema,
      message: z.string().max(8000),
    })
  )
  .handler(({ context, data }) =>
    secure(context, data.business, "reports.read", (call) =>
      sendStatement(
        call.env,
        call.s,
        {
          customerId: data.id,
          from: data.from,
          to: data.to,
          recipients: data.recipients,
          cc: data.cc,
          message: data.message,
        },
        call.by
      )
    )
  )

/* Documents */

export const listDocumentsFn = createServerFn({ method: "GET" })
  .validator(documentsSearchSchema.extend({ business: slugSchema, kind: KIND_PARAM }))
  .handler(({ context, data }) => {
    const { kind, business, ...search } = data
    return secure(context, business, kind === "quote" ? "quotes.read" : "records.read", (call) =>
      listDocuments(call.s, kind, search)
    )
  })

export const getDocumentFn = createServerFn({ method: "GET" })
  .validator(byId)
  .handler(({ context, data }) =>
    secure(context, data.business, "quotes.read", async (call) => {
      const doc = await getDocument(call.s, data.id)
      authorizeDocumentRead(call.actor, doc.kind)
      const business = await getBusiness(call.s)
      return {
        doc,
        shareUrl: doc.shareToken ? shareUrl(await call.origin(), doc.shareToken) : null,
        mail: { ...defaultMail(business, doc), to: await documentRecipients(call.s, doc) },
        projects: doc.kind === "credit_note" ? [] : await projectOptions(call.s),
      }
    })
  )

export const createDocumentFn = createServerFn({ method: "POST" })
  .validator(biz.extend({ kind: KIND_PARAM, document: documentSchema }))
  .handler(({ context, data }) =>
    secure(context, data.business, "quotes.write", (call) => {
      authorizeWrite(call, data.kind)
      return createDocument(call.s, data.kind, data.document, call.by)
    })
  )

export const updateDocumentFn = createServerFn({ method: "POST" })
  .validator(byId.extend({ document: documentSchema }))
  .handler(({ context, data }) =>
    secure(context, data.business, "quotes.write", async (call) => {
      authorizeWrite(call, (await getDocumentRow(call.s, data.id)).kind)
      await updateDocument(call.s, data.id, data.document, call.by)
    })
  )

export const issueDocumentFn = createServerFn({ method: "POST" })
  .validator(byId)
  .handler(({ context, data }) =>
    secure(context, data.business, "quotes.write", async (call) => {
      authorizeWrite(call, (await getDocumentRow(call.s, data.id)).kind)
      await issueDocument(call.s, data.id, call.by, await call.today())
    })
  )

export const setQuoteStatusFn = createServerFn({ method: "POST" })
  .validator(byId.extend({ status: z.enum(["accepted", "declined", "sent"]) }))
  .handler(({ context, data }) =>
    // setQuoteStatus refuses anything but a quote.
    secure(context, data.business, "quotes.write", (call) =>
      setQuoteStatus(call.s, data.id, data.status, call.by)
    )
  )

export const convertQuoteFn = createServerFn({ method: "POST" })
  .validator(byId)
  .handler(({ context, data }) =>
    secure(context, data.business, "documents.write", async (call) => {
      const business = await getBusiness(call.s)
      return convertQuote(call.s, data.id, call.by, await call.today(), business.paymentTermsDays)
    })
  )

export const duplicateDocumentFn = createServerFn({ method: "POST" })
  .validator(byId)
  .handler(({ context, data }) =>
    secure(context, data.business, "quotes.write", async (call) => {
      // A credit note is copied to a new invoice.
      authorizeWrite(call, (await getDocumentRow(call.s, data.id)).kind, "documents.write")
      return duplicateDocument(call.s, data.id, call.by, await call.today())
    })
  )

export const voidDocumentFn = createServerFn({ method: "POST" })
  .validator(byId)
  .handler(({ context, data }) =>
    secure(context, data.business, "finance.write", async (call) =>
      voidDocument(call.s, data.id, call.by, await call.today())
    )
  )

export const deleteDocumentFn = createServerFn({ method: "POST" })
  .validator(byId)
  .handler(({ context, data }) =>
    secure(context, data.business, "delete", (call) =>
      deleteDocument(call.s, data.id, call.by, call.env.FILES)
    )
  )

export const shareDocumentFn = createServerFn({ method: "POST" })
  .validator(byId)
  .handler(({ context, data }) =>
    secure(context, data.business, "quotes.write", async (call) => {
      authorizeWrite(call, (await getDocumentRow(call.s, data.id)).kind, "documents.write")
      return shareUrl(await call.origin(), await ensureShareToken(call.s, data.id))
    })
  )

export const unshareDocumentFn = createServerFn({ method: "POST" })
  .validator(byId)
  .handler(({ context, data }) =>
    secure(context, data.business, "quotes.write", async (call) => {
      authorizeWrite(call, (await getDocumentRow(call.s, data.id)).kind, "documents.write")
      return revokeShareToken(call.s, data.id, call.by)
    })
  )

export const sendDocumentFn = createServerFn({ method: "POST" })
  .validator(sendSchema.extend({ business: slugSchema }))
  .handler(({ context, data }) =>
    secure(context, data.business, "quotes.write", async (call) => {
      authorizeWrite(call, (await getDocumentRow(call.s, data.id)).kind)
      await sendDocument(call.env, call.s, data, call.by, await call.today(), await call.origin())
    })
  )

export const openInvoicesFn = createServerFn({ method: "GET" })
  .validator(biz.extend({ customerId: idSchema.optional() }))
  .handler(({ context, data }) =>
    secure(context, data.business, "records.read", (call) => openInvoices(call.s, data.customerId))
  )

/* Payments */

export const listPaymentsFn = createServerFn({ method: "GET" })
  .validator(
    biz.extend({ q: z.string().max(200).optional(), page: z.number().int().min(1).default(1) })
  )
  .handler(({ context, data }) =>
    secure(context, data.business, "records.read", (call) => listPayments(call.s, data))
  )

export const recordPaymentFn = createServerFn({ method: "POST" })
  .validator(paymentSchema.extend({ business: slugSchema }))
  .handler(({ context, data }) =>
    secure(context, data.business, "finance.write", async (call) =>
      recordPayment(call.s, data, call.by, await call.today())
    )
  )

export const deletePaymentFn = createServerFn({ method: "POST" })
  .validator(byId)
  .handler(({ context, data }) =>
    secure(context, data.business, "finance.write", async (call) =>
      deletePayment(call.s, data.id, call.by, await call.today(), call.env.FILES)
    )
  )

/* Expenses */

export const listExpensesFn = createServerFn({ method: "GET" })
  .validator(expensesSearchSchema.extend({ business: slugSchema }))
  .handler(({ context, data }) =>
    secure(context, data.business, "records.read", (call) => listExpenses(call.s, data))
  )

export const getExpenseFn = createServerFn({ method: "GET" })
  .validator(byId)
  .handler(({ context, data }) =>
    secure(context, data.business, "records.read", (call) => getExpense(call.s, data.id))
  )

export const expenseCategoriesFn = createServerFn({ method: "GET" })
  .validator(biz)
  .handler(({ context, data }) =>
    secure(context, data.business, "records.read", (call) => expenseCategories(call.s))
  )

export const createExpenseFn = createServerFn({ method: "POST" })
  .validator(biz.extend({ expense: expenseSchema }))
  .handler(({ context, data }) =>
    secure(context, data.business, "expenses.write", (call) =>
      createExpense(call.s, data.expense, call.by)
    )
  )

export const updateExpenseFn = createServerFn({ method: "POST" })
  .validator(byId.extend({ expense: expenseSchema }))
  .handler(({ context, data }) =>
    secure(context, data.business, "expenses.write", (call) =>
      updateExpense(call.s, data.id, data.expense, call.by)
    )
  )

export const deleteExpenseFn = createServerFn({ method: "POST" })
  .validator(byId)
  .handler(({ context, data }) =>
    secure(context, data.business, "delete", (call) =>
      deleteExpense(call.s, call.env.FILES, data.id, call.by)
    )
  )

/* Products */

export const listProductsFn = createServerFn({ method: "GET" })
  .validator(productsSearchSchema.extend({ business: slugSchema }))
  .handler(({ context, data }) =>
    secure(context, data.business, "records.read", (call) => listProducts(call.s, data))
  )

/** Active products, for the line editor's picker. */
export const productOptionsFn = createServerFn({ method: "GET" })
  .validator(biz)
  .handler(({ context, data }) =>
    secure(context, data.business, "quotes.read", (call) => productOptions(call.s))
  )

/** What the document and schedule editors pick from: customers, products and projects. */
export const editorOptionsFn = createServerFn({ method: "GET" })
  .validator(biz)
  .handler(({ context, data }) =>
    secure(context, data.business, "quotes.read", async (call) => {
      const [customers, products, projects] = await Promise.all([
        customerOptions(call.s),
        productOptions(call.s),
        projectOptions(call.s),
      ])
      return { customers, products, projects }
    })
  )

export const createProductFn = createServerFn({ method: "POST" })
  .validator(biz.extend({ product: productSchema }))
  .handler(({ context, data }) =>
    secure(context, data.business, "products.write", (call) =>
      createProduct(call.s, data.product, call.by)
    )
  )

export const updateProductFn = createServerFn({ method: "POST" })
  .validator(byId.extend({ product: productSchema }))
  .handler(({ context, data }) =>
    secure(context, data.business, "products.write", (call) =>
      updateProduct(call.s, data.id, data.product, call.by)
    )
  )

export const deleteProductFn = createServerFn({ method: "POST" })
  .validator(byId)
  .handler(({ context, data }) =>
    secure(context, data.business, "delete", (call) => deleteProduct(call.s, data.id, call.by))
  )

/** Builds the product list from past invoice lines and links them: preview, then commit. */
export const backfillProductsFn = createServerFn({ method: "POST" })
  .validator(biz.extend({ commit: z.boolean() }))
  .handler(({ context, data }) =>
    secure(context, data.business, "import.run", (call) =>
      backfillProducts(call.s, call.by, data.commit)
    )
  )

/* Projects (money figures only for those who may read reports) */

export const listProjectsFn = createServerFn({ method: "GET" })
  .validator(projectsSearchSchema.extend({ business: slugSchema }))
  .handler(({ context, data }) =>
    secure(context, data.business, "records.read", (call) =>
      listProjects(call.s, data, can(call.actor.level, "reports.read"))
    )
  )

export const projectOptionsFn = createServerFn({ method: "GET" })
  .validator(biz)
  .handler(({ context, data }) =>
    secure(context, data.business, "quotes.read", (call) => projectOptions(call.s))
  )

export const getProjectFn = createServerFn({ method: "GET" })
  .validator(
    byId
      .extend({ from: dateSchema.optional(), to: dateSchema.optional() })
      .refine((d) => !d.from || !d.to || d.from <= d.to, "The range ends before it starts.")
  )
  .handler(({ context, data }) =>
    secure(context, data.business, "records.read", async (call) => ({
      project: await getProject(
        call.s,
        data.id,
        { from: data.from, to: data.to },
        can(call.actor.level, "reports.read")
      ),
      customers: await customerOptions(call.s),
    }))
  )

export const createProjectFn = createServerFn({ method: "POST" })
  .validator(biz.extend({ project: projectSchema }))
  .handler(({ context, data }) =>
    secure(context, data.business, "projects.write", (call) =>
      createProject(call.s, data.project, call.by)
    )
  )

export const updateProjectFn = createServerFn({ method: "POST" })
  .validator(byId.extend({ project: projectSchema }))
  .handler(({ context, data }) =>
    secure(context, data.business, "projects.write", (call) =>
      updateProject(call.s, data.id, data.project, call.by)
    )
  )

export const deleteProjectFn = createServerFn({ method: "POST" })
  .validator(byId)
  .handler(({ context, data }) =>
    secure(context, data.business, "delete", (call) => deleteProject(call.s, data.id, call.by))
  )

/** Puts invoices and quotes, or expenses, in a project (or, with null, takes them out). */
export const assignProjectFn = createServerFn({ method: "POST" })
  .validator(
    biz.extend({
      target: z.enum(["document", "expense"]),
      ids: z.array(idSchema).min(1).max(500),
      projectId: idSchema.nullable(),
    })
  )
  .handler(({ context, data }) =>
    secure(context, data.business, "projects.write", (call) =>
      assignProject(call.s, data.target, data.ids, data.projectId, call.by)
    )
  )

/* Attachments (uploads go to /b/<business>/_attachments/<type>/<id>, src/server/routes.ts) */

const attachmentOf = biz.extend({ entityType: z.enum(ATTACHMENT_ENTITIES), entityId: idSchema })

export const listAttachmentsFn = createServerFn({ method: "GET" })
  .validator(attachmentOf)
  .handler(({ context, data }) =>
    secure(context, data.business, "quotes.read", async (call) => {
      // A quote's files follow the quote; every other record's need records.read.
      await authorizeAttachmentsRead(call.s, call.actor, data.entityType, data.entityId)
      return listAttachments(call.s, data.entityType, data.entityId)
    })
  )

export const updateAttachmentFn = createServerFn({ method: "POST" })
  .validator(
    byId.extend({
      note: z.string().max(500).optional(),
      inShare: z.boolean().optional(),
      inEmail: z.boolean().optional(),
    })
  )
  .handler(({ context, data }) =>
    secure(context, data.business, "attachments.write", (call) =>
      updateAttachment(
        call.s,
        data.id,
        { note: data.note, inShare: data.inShare, inEmail: data.inEmail },
        call.by
      )
    )
  )

export const deleteAttachmentFn = createServerFn({ method: "POST" })
  .validator(byId)
  .handler(({ context, data }) =>
    secure(context, data.business, "delete", (call) =>
      deleteAttachment(call.s, call.env.FILES, data.id, call.by)
    )
  )

/* Recurring */

export const listRecurringFn = createServerFn({ method: "GET" })
  .validator(biz)
  .handler(({ context, data }) =>
    secure(context, data.business, "records.read", (call) => listRecurring(call.s))
  )

export const getRecurringFn = createServerFn({ method: "GET" })
  .validator(byId)
  .handler(({ context, data }) =>
    secure(context, data.business, "records.read", (call) => getRecurring(call.s, data.id))
  )

export const saveRecurringFn = createServerFn({ method: "POST" })
  .validator(biz.extend({ id: idSchema.nullable(), schedule: recurringSchema }))
  .handler(({ context, data }) =>
    secure(context, data.business, "recurring.write", async (call) =>
      saveRecurring(call.s, data.id, data.schedule, call.by, await call.today())
    )
  )

export const deleteRecurringFn = createServerFn({ method: "POST" })
  .validator(byId)
  .handler(({ context, data }) =>
    secure(context, data.business, "delete", (call) => deleteRecurring(call.s, data.id, call.by))
  )

/** Runs every business's daily job now, as the cron would. Admins only. */
export const runDailyFn = createServerFn({ method: "POST" }).handler(({ context }) =>
  secureInstall(context, { admin: true }, () => runDaily(appEnv))
)

/* Reports */

export const dashboardFn = createServerFn({ method: "GET" })
  .validator(biz)
  .handler(({ context, data }) =>
    secure(context, data.business, "reports.read", async (call) => {
      const business = await getBusiness(call.s)
      return dashboard(call.s, await call.today(), business.filingPeriod)
    })
  )

/** What everyone sees on the home page: recent documents and what needs doing. */
export const homeFn = createServerFn({ method: "GET" })
  .validator(biz)
  .handler(({ context, data }) =>
    secure(context, data.business, "records.read", async (call) => {
      const [invoices, quotes, drafts] = await Promise.all([
        listDocuments(call.s, "invoice", { page: 1 }, 6),
        listDocuments(call.s, "quote", { page: 1, status: "sent" }, 6),
        listDocuments(call.s, "invoice", { page: 1, status: "draft" }, 6),
      ])
      return { invoices: invoices.rows, quotes: quotes.rows, drafts: drafts.rows }
    })
  )

export const reportFn = createServerFn({ method: "GET" })
  .validator(
    biz.extend({
      report: z.enum(["pl", "aging", "customers", "items", "categories", "cash"]),
      from: dateSchema,
      to: dateSchema,
    })
  )
  .handler(({ context, data }) =>
    secure(context, data.business, "reports.read", async (call) => {
      if (data.from > data.to)
        throw new AppError(400, "INVALID", "The range ends before it starts.")
      switch (data.report) {
        case "pl":
          return { report: "pl" as const, data: await profitAndLoss(call.s, data.from, data.to) }
        case "aging":
          return { report: "aging" as const, data: await arAging(call.s, await call.today()) }
        case "customers":
          return {
            report: "customers" as const,
            data: await salesByCustomer(call.s, data.from, data.to),
          }
        case "items":
          return { report: "items" as const, data: await salesByItem(call.s, data.from, data.to) }
        case "categories":
          return {
            report: "categories" as const,
            data: await expensesByCategory(call.s, data.from, data.to),
          }
        case "cash":
          return { report: "cash" as const, data: await cashFlow(call.s, data.from, data.to) }
      }
    })
  )

/** Null for a business that is not GST-registered: it has no return. */
export const gstReturnFn = createServerFn({ method: "GET" })
  .validator(biz.extend({ period: periodSchema }))
  .handler(({ context, data }) =>
    secure(context, data.business, "reports.read", async (call) => {
      const business = await getBusiness(call.s)
      if (!business.gstRegistered) return null
      return {
        ret: await gstReturn(call.s, data.period),
        business: {
          tin: business.tin,
          name: business.name,
          gstSector: business.gstSector,
          filingPeriod: business.filingPeriod,
        },
      }
    })
  )

export const incomeTaxFn = createServerFn({ method: "GET" })
  .validator(biz.extend({ year: z.number().int().min(2000).max(2100) }))
  .handler(({ context, data }) =>
    secure(context, data.business, "reports.read", (call) => incomeTaxSummary(call.s, data.year))
  )

/* Settings, members, audit, import */

export const getBusinessFn = createServerFn({ method: "GET" })
  .validator(biz)
  .handler(({ context, data }) =>
    secure(context, data.business, "records.read", (call) => getBusiness(call.s))
  )

export const saveBusinessFn = createServerFn({ method: "POST" })
  .validator(biz.extend({ settings: businessSchema }))
  .handler(({ context, data }) =>
    secure(context, data.business, "settings.write", async (call) => {
      await saveBusiness(call.s, data.settings, call.by, call.env.EMAIL_SECRETS_KEY ?? "")
    })
  )

export const listMembersFn = createServerFn({ method: "GET" })
  .validator(biz)
  .handler(({ context, data }) =>
    secure(context, data.business, "users.manage", async (call) => {
      const state = await accessState(call.s.db, call.env)
      const members = await listMembers(call.s)
      return {
        members: members.map((m) => ({ ...m, access: memberAccess(state, m.email) })),
        access: {
          enabled: state.enabled,
          syncedAt: state.syncedAt,
          lastAttemptAt: state.lastAttemptAt,
          lastError: state.lastError,
        },
      }
    })
  )

export const saveMemberFn = createServerFn({ method: "POST" })
  .validator(biz.extend({ member: memberSchema }))
  .handler(({ context, data }) =>
    secure(context, data.business, "users.manage", async (call) => {
      await saveMember(call.s, data.member, call.by)
      return { access: await syncAccessAfter(call.by, call.s.bid) }
    })
  )

export const removeMemberFn = createServerFn({ method: "POST" })
  .validator(biz.extend({ email: z.email() }))
  .handler(({ context, data }) =>
    secure(context, data.business, "users.manage", async (call) => {
      await removeMember(call.s, data.email.toLowerCase(), call.by)
      return { access: await syncAccessAfter(call.by, call.s.bid) }
    })
  )

/** Pushes the member list to Cloudflare Access again, after a failed sync. */
export const retryAccessSyncFn = createServerFn({ method: "POST" })
  .validator(biz)
  .handler(({ context, data }) =>
    secure(context, data.business, "users.manage", async (call) => ({
      access: await syncAccessAfter(call.by, call.s.bid),
    }))
  )

export const auditFn = createServerFn({ method: "GET" })
  .validator(
    biz.extend({
      page: z.number().int().min(1).default(1),
      entity: z.string().max(40).optional(),
      entityId: z.string().max(254).optional(),
    })
  )
  .handler(({ context, data }) =>
    secure(context, data.business, "audit.read", (call) => listAudit(call.s, data))
  )

export const runImportFn = createServerFn({ method: "POST" })
  .validator(
    biz.extend({
      type: z.enum(IMPORT_TYPES),
      rows: z
        .array(z.array(z.string().max(4000)).max(60))
        .min(1)
        .max(5001),
      commit: z.boolean(),
    })
  )
  .handler(({ context, data }) =>
    secure(context, data.business, "import.run", async (call) => {
      const business = await getBusiness(call.s)
      return runImport(call.s, {
        type: data.type,
        rows: data.rows,
        commit: data.commit,
        by: call.by,
        today: await call.today(),
        defaultTaxRate: business.defaultTaxRate,
      })
    })
  )
