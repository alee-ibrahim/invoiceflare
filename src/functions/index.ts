/**
 * Server functions behind the UI. Each one goes through `secure` with the
 * permission it needs (src/lib/roles.ts).
 */
import { createServerFn } from "@tanstack/react-start"
import { z } from "zod"
import { PERMISSIONS, can } from "@/lib/roles"
import type { Permission } from "@/lib/roles"
import {
  KIND_PARAM,
  businessSchema,
  customerSchema,
  dateSchema,
  documentSchema,
  documentsSearchSchema,
  emailListSchema,
  expenseSchema,
  expensesSearchSchema,
  idSchema,
  paymentSchema,
  periodSchema,
  recurringSchema,
  sendSchema,
  userSchema,
} from "@/lib/schemas"
import { listAudit } from "@/server/audit"
import { getBusiness, saveBusiness } from "@/server/business"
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
  issueDocument,
  listDocuments,
  openInvoices,
  revokeShareToken,
  setQuoteStatus,
  updateDocument,
  voidDocument,
} from "@/server/documents"
import { emailProblem } from "@/server/email"
import { AppError } from "@/server/errors"
import {
  createExpense,
  deleteExpense,
  expenseCategories,
  getExpense,
  listExpenses,
  removeReceipt,
  updateExpense,
} from "@/server/expenses"
import { IMPORT_TYPES } from "@/lib/imports"
import { runImport } from "@/server/importer"
import { deletePayment, listPayments, recordPayment } from "@/server/payments"
import { deleteRecurring, getRecurring, listRecurring, saveRecurring } from "@/server/recurring"
import { runDaily } from "@/server/cron"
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
import { listUsers, removeUser, saveUser } from "@/server/users"
import { secure } from "./core"

const byId = z.object({ id: idSchema })

/* App */

export const getAppInfo = createServerFn({ method: "GET" }).handler(({ context }) =>
  secure(context, "app.read", async (call) => {
    const business = await getBusiness(call.db)
    const permissions = Object.fromEntries(
      (Object.keys(PERMISSIONS) as Array<Permission>).map((p) => [p, can(call.actor.role, p)])
    ) as Record<Permission, boolean>
    return {
      user: call.actor.email,
      role: call.actor.role,
      permissions,
      business: {
        name: business.name,
        tin: business.tin,
        hasLogo: business.hasLogo,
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
        configured: business.name !== "",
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
    z.object({
      q: z.string().max(200).optional(),
      page: z.number().int().min(1).default(1),
      archived: z.boolean().optional(),
    })
  )
  .handler(({ context, data }) =>
    secure(context, "app.read", (call) => listCustomers(call.db, data))
  )

export const customerOptionsFn = createServerFn({ method: "GET" }).handler(({ context }) =>
  secure(context, "app.read", (call) => customerOptions(call.db))
)

export const getCustomerFn = createServerFn({ method: "GET" })
  .validator(byId)
  .handler(({ context, data }) =>
    secure(context, "app.read", async (call) => {
      const customer = await getCustomer(call.db, data.id)
      const [invoices, quotes] = await Promise.all([
        listDocuments(call.db, "invoice", { customer: data.id, page: 1 }, 50),
        listDocuments(call.db, "quote", { customer: data.id, page: 1 }, 20),
      ])
      return { customer, invoices: invoices.rows, quotes: quotes.rows }
    })
  )

export const createCustomerFn = createServerFn({ method: "POST" })
  .validator(customerSchema)
  .handler(({ context, data }) =>
    secure(
      context,
      "customers.write",
      async (call) => (await createCustomer(call.db, data, call.by)).id
    )
  )

export const updateCustomerFn = createServerFn({ method: "POST" })
  .validator(z.object({ id: idSchema, customer: customerSchema }))
  .handler(({ context, data }) =>
    secure(context, "customers.write", async (call) => {
      await updateCustomer(call.db, data.id, data.customer, call.by)
    })
  )

export const archiveCustomerFn = createServerFn({ method: "POST" })
  .validator(z.object({ id: idSchema, archived: z.boolean() }))
  .handler(({ context, data }) =>
    secure(context, "customers.write", (call) =>
      setCustomerArchived(call.db, data.id, data.archived, call.by)
    )
  )

export const deleteCustomerFn = createServerFn({ method: "POST" })
  .validator(byId)
  .handler(({ context, data }) =>
    secure(context, "delete", (call) => deleteCustomer(call.db, data.id, call.by))
  )

const statementRange = z
  .object({ id: idSchema, from: dateSchema, to: dateSchema })
  .refine((d) => d.from <= d.to, "The range ends before it starts.")

export const customerStatementFn = createServerFn({ method: "GET" })
  .validator(statementRange)
  .handler(({ context, data }) =>
    secure(context, "reports.read", async (call) => {
      const statement = await customerStatement(call.db, data.id, data.from, data.to)
      return {
        statement,
        recipients: defaultRecipients(
          statement.customer,
          (await getCustomer(call.db, data.id)).contacts,
          "statement"
        ),
      }
    })
  )

export const sendStatementFn = createServerFn({ method: "POST" })
  .validator(
    z.object({
      id: idSchema,
      from: dateSchema,
      to: dateSchema,
      recipients: emailListSchema.refine((l) => l.length > 0, "Add at least one recipient."),
      cc: emailListSchema,
      message: z.string().max(8000),
    })
  )
  .handler(({ context, data }) =>
    secure(context, "reports.read", (call) =>
      sendStatement(
        call.env,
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
  .validator(documentsSearchSchema.extend({ kind: KIND_PARAM }))
  .handler(({ context, data }) => {
    const { kind, ...search } = data
    return secure(context, "app.read", (call) => listDocuments(call.db, kind, search))
  })

export const getDocumentFn = createServerFn({ method: "GET" })
  .validator(byId)
  .handler(({ context, data }) =>
    secure(context, "app.read", async (call) => {
      const doc = await getDocument(call.db, data.id)
      const business = await getBusiness(call.db)
      return {
        doc,
        shareUrl: doc.shareToken ? shareUrl(call.origin(), doc.shareToken) : null,
        mail: { ...defaultMail(business, doc), to: await documentRecipients(call.db, doc) },
      }
    })
  )

export const createDocumentFn = createServerFn({ method: "POST" })
  .validator(z.object({ kind: KIND_PARAM, document: documentSchema }))
  .handler(({ context, data }) =>
    secure(context, data.kind === "credit_note" ? "finance.write" : "documents.write", (call) =>
      createDocument(call.db, data.kind, data.document, call.by)
    )
  )

export const updateDocumentFn = createServerFn({ method: "POST" })
  .validator(z.object({ id: idSchema, document: documentSchema }))
  .handler(({ context, data }) =>
    secure(context, "documents.write", async (call) => {
      const doc = await getDocument(call.db, data.id)
      if (doc.kind === "credit_note") {
        // Staff may write quotes and invoices, not credit notes.
        if (call.actor.role === "staff")
          throw new AppError(403, "FORBIDDEN", "Your role does not allow that.")
      }
      await updateDocument(call.db, data.id, data.document, call.by)
    })
  )

export const issueDocumentFn = createServerFn({ method: "POST" })
  .validator(byId)
  .handler(({ context, data }) =>
    secure(context, "documents.write", async (call) => {
      const doc = await getDocument(call.db, data.id)
      if (doc.kind === "credit_note" && call.actor.role === "staff") {
        throw new AppError(403, "FORBIDDEN", "Your role does not allow that.")
      }
      await issueDocument(call.db, data.id, call.by, await call.today())
    })
  )

export const setQuoteStatusFn = createServerFn({ method: "POST" })
  .validator(z.object({ id: idSchema, status: z.enum(["accepted", "declined", "sent"]) }))
  .handler(({ context, data }) =>
    secure(context, "documents.write", (call) =>
      setQuoteStatus(call.db, data.id, data.status, call.by)
    )
  )

export const convertQuoteFn = createServerFn({ method: "POST" })
  .validator(byId)
  .handler(({ context, data }) =>
    secure(context, "documents.write", async (call) => {
      const business = await getBusiness(call.db)
      return convertQuote(call.db, data.id, call.by, await call.today(), business.paymentTermsDays)
    })
  )

export const duplicateDocumentFn = createServerFn({ method: "POST" })
  .validator(byId)
  .handler(({ context, data }) =>
    secure(context, "documents.write", async (call) =>
      duplicateDocument(call.db, data.id, call.by, await call.today())
    )
  )

export const voidDocumentFn = createServerFn({ method: "POST" })
  .validator(byId)
  .handler(({ context, data }) =>
    secure(context, "finance.write", async (call) =>
      voidDocument(call.db, data.id, call.by, await call.today())
    )
  )

export const deleteDocumentFn = createServerFn({ method: "POST" })
  .validator(byId)
  .handler(({ context, data }) =>
    secure(context, "delete", (call) => deleteDocument(call.db, data.id, call.by))
  )

export const shareDocumentFn = createServerFn({ method: "POST" })
  .validator(byId)
  .handler(({ context, data }) =>
    secure(context, "documents.write", async (call) =>
      shareUrl(call.origin(), await ensureShareToken(call.db, data.id))
    )
  )

export const unshareDocumentFn = createServerFn({ method: "POST" })
  .validator(byId)
  .handler(({ context, data }) =>
    secure(context, "documents.write", (call) => revokeShareToken(call.db, data.id, call.by))
  )

export const sendDocumentFn = createServerFn({ method: "POST" })
  .validator(sendSchema)
  .handler(({ context, data }) =>
    secure(context, "documents.write", async (call) => {
      const doc = await getDocument(call.db, data.id)
      if (doc.kind === "credit_note" && call.actor.role === "staff") {
        throw new AppError(403, "FORBIDDEN", "Your role does not allow that.")
      }
      await sendDocument(call.env, data, call.by, await call.today(), call.origin())
    })
  )

export const openInvoicesFn = createServerFn({ method: "GET" })
  .validator(z.object({ customerId: idSchema.optional() }))
  .handler(({ context, data }) =>
    secure(context, "app.read", (call) => openInvoices(call.db, data.customerId))
  )

/* Payments */

export const listPaymentsFn = createServerFn({ method: "GET" })
  .validator(
    z.object({ q: z.string().max(200).optional(), page: z.number().int().min(1).default(1) })
  )
  .handler(({ context, data }) =>
    secure(context, "app.read", (call) => listPayments(call.db, data))
  )

export const recordPaymentFn = createServerFn({ method: "POST" })
  .validator(paymentSchema)
  .handler(({ context, data }) =>
    secure(context, "finance.write", async (call) =>
      recordPayment(call.db, data, call.by, await call.today())
    )
  )

export const deletePaymentFn = createServerFn({ method: "POST" })
  .validator(byId)
  .handler(({ context, data }) =>
    secure(context, "finance.write", async (call) =>
      deletePayment(call.db, data.id, call.by, await call.today())
    )
  )

/* Expenses */

export const listExpensesFn = createServerFn({ method: "GET" })
  .validator(expensesSearchSchema)
  .handler(({ context, data }) =>
    secure(context, "app.read", (call) => listExpenses(call.db, data))
  )

export const getExpenseFn = createServerFn({ method: "GET" })
  .validator(byId)
  .handler(({ context, data }) =>
    secure(context, "app.read", (call) => getExpense(call.db, data.id))
  )

export const expenseCategoriesFn = createServerFn({ method: "GET" }).handler(({ context }) =>
  secure(context, "app.read", (call) => expenseCategories(call.db))
)

export const createExpenseFn = createServerFn({ method: "POST" })
  .validator(expenseSchema)
  .handler(({ context, data }) =>
    secure(context, "expenses.write", (call) => createExpense(call.db, data, call.by))
  )

export const updateExpenseFn = createServerFn({ method: "POST" })
  .validator(z.object({ id: idSchema, expense: expenseSchema }))
  .handler(({ context, data }) =>
    secure(context, "expenses.write", (call) =>
      updateExpense(call.db, data.id, data.expense, call.by)
    )
  )

export const deleteExpenseFn = createServerFn({ method: "POST" })
  .validator(byId)
  .handler(({ context, data }) =>
    secure(context, "delete", (call) => deleteExpense(call.db, call.env.FILES, data.id, call.by))
  )

export const removeReceiptFn = createServerFn({ method: "POST" })
  .validator(byId)
  .handler(({ context, data }) =>
    secure(context, "expenses.write", (call) =>
      removeReceipt(call.db, call.env.FILES, data.id, call.by)
    )
  )

/* Recurring */

export const listRecurringFn = createServerFn({ method: "GET" }).handler(({ context }) =>
  secure(context, "app.read", (call) => listRecurring(call.db))
)

export const getRecurringFn = createServerFn({ method: "GET" })
  .validator(byId)
  .handler(({ context, data }) =>
    secure(context, "app.read", (call) => getRecurring(call.db, data.id))
  )

export const saveRecurringFn = createServerFn({ method: "POST" })
  .validator(z.object({ id: idSchema.nullable(), schedule: recurringSchema }))
  .handler(({ context, data }) =>
    secure(context, "recurring.write", async (call) =>
      saveRecurring(call.db, data.id, data.schedule, call.by, await call.today())
    )
  )

export const deleteRecurringFn = createServerFn({ method: "POST" })
  .validator(byId)
  .handler(({ context, data }) =>
    secure(context, "delete", (call) => deleteRecurring(call.db, data.id, call.by))
  )

/** Runs the daily job now: what the cron would do today. */
export const runDailyFn = createServerFn({ method: "POST" }).handler(({ context }) =>
  secure(context, "settings.write", (call) => runDaily(call.env))
)

/* Reports */

export const dashboardFn = createServerFn({ method: "GET" }).handler(({ context }) =>
  secure(context, "reports.read", async (call) => {
    const business = await getBusiness(call.db)
    return dashboard(call.db, await call.today(), business.filingPeriod)
  })
)

/** What everyone sees on the home page: recent documents and what needs doing. */
export const homeFn = createServerFn({ method: "GET" }).handler(({ context }) =>
  secure(context, "app.read", async (call) => {
    const [invoices, quotes, drafts] = await Promise.all([
      listDocuments(call.db, "invoice", { page: 1 }, 6),
      listDocuments(call.db, "quote", { page: 1, status: "sent" }, 6),
      listDocuments(call.db, "invoice", { page: 1, status: "draft" }, 6),
    ])
    return { invoices: invoices.rows, quotes: quotes.rows, drafts: drafts.rows }
  })
)

export const reportFn = createServerFn({ method: "GET" })
  .validator(
    z.object({
      report: z.enum(["pl", "aging", "customers", "items", "categories", "cash"]),
      from: dateSchema,
      to: dateSchema,
    })
  )
  .handler(({ context, data }) =>
    secure(context, "reports.read", async (call) => {
      if (data.from > data.to)
        throw new AppError(400, "INVALID", "The range ends before it starts.")
      switch (data.report) {
        case "pl":
          return { report: "pl" as const, data: await profitAndLoss(call.db, data.from, data.to) }
        case "aging":
          return { report: "aging" as const, data: await arAging(call.db, await call.today()) }
        case "customers":
          return {
            report: "customers" as const,
            data: await salesByCustomer(call.db, data.from, data.to),
          }
        case "items":
          return { report: "items" as const, data: await salesByItem(call.db, data.from, data.to) }
        case "categories":
          return {
            report: "categories" as const,
            data: await expensesByCategory(call.db, data.from, data.to),
          }
        case "cash":
          return { report: "cash" as const, data: await cashFlow(call.db, data.from, data.to) }
      }
    })
  )

export const gstReturnFn = createServerFn({ method: "GET" })
  .validator(z.object({ period: periodSchema }))
  .handler(({ context, data }) =>
    secure(context, "reports.read", async (call) => {
      const business = await getBusiness(call.db)
      return {
        ret: await gstReturn(call.db, data.period),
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
  .validator(z.object({ year: z.number().int().min(2000).max(2100) }))
  .handler(({ context, data }) =>
    secure(context, "reports.read", (call) => incomeTaxSummary(call.db, data.year))
  )

/* Settings, users, audit, import */

export const getBusinessFn = createServerFn({ method: "GET" }).handler(({ context }) =>
  secure(context, "app.read", (call) => getBusiness(call.db))
)

export const saveBusinessFn = createServerFn({ method: "POST" })
  .validator(businessSchema)
  .handler(({ context, data }) =>
    secure(context, "settings.write", async (call) => {
      await saveBusiness(call.db, data, call.by)
    })
  )

export const listUsersFn = createServerFn({ method: "GET" }).handler(({ context }) =>
  secure(context, "users.manage", (call) => listUsers(call.db))
)

export const saveUserFn = createServerFn({ method: "POST" })
  .validator(userSchema)
  .handler(({ context, data }) =>
    secure(context, "users.manage", async (call) => {
      await saveUser(call.db, data, call.by)
    })
  )

export const removeUserFn = createServerFn({ method: "POST" })
  .validator(z.object({ email: z.email() }))
  .handler(({ context, data }) =>
    secure(context, "users.manage", (call) =>
      removeUser(call.db, data.email.toLowerCase(), call.by)
    )
  )

export const auditFn = createServerFn({ method: "GET" })
  .validator(
    z.object({
      page: z.number().int().min(1).default(1),
      entity: z.string().max(40).optional(),
      entityId: z.string().max(254).optional(),
    })
  )
  .handler(({ context, data }) => secure(context, "audit.read", (call) => listAudit(call.db, data)))

export const runImportFn = createServerFn({ method: "POST" })
  .validator(
    z.object({
      type: z.enum(IMPORT_TYPES),
      rows: z
        .array(z.array(z.string().max(4000)).max(60))
        .min(1)
        .max(5001),
      commit: z.boolean(),
    })
  )
  .handler(({ context, data }) =>
    secure(context, "import.run", async (call) => {
      const business = await getBusiness(call.db)
      return runImport(call.db, {
        type: data.type,
        rows: data.rows,
        commit: data.commit,
        by: call.by,
        today: await call.today(),
        defaultTaxRate: business.defaultTaxRate,
      })
    })
  )
