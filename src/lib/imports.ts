/** What each kind of import expects. Shared by the import page and src/server/importer.ts. */

export const IMPORT_TYPES = ["customers", "invoices", "quotes", "payments"] as const
export type ImportType = (typeof IMPORT_TYPES)[number]

export const IMPORT_COLUMNS: Record<
  ImportType,
  { required: Array<string>; optional: Array<string> }
> = {
  customers: {
    required: ["name"],
    optional: [
      "tin",
      "address",
      "phone",
      "email",
      "currency",
      "payment_terms_days",
      "notes",
      "contact_name",
      "contact_role",
      "contact_email",
      "contact_phone",
    ],
  },
  invoices: {
    required: ["number", "customer", "issue_date", "description", "quantity", "rate"],
    optional: [
      "due_date",
      "currency",
      "exchange_rate",
      "unit",
      "gst_rate",
      "reference",
      "customer_tin",
      "status",
      "amount_paid",
      "paid_date",
    ],
  },
  quotes: {
    required: ["number", "customer", "issue_date", "description", "quantity", "rate"],
    optional: [
      "valid_until",
      "currency",
      "exchange_rate",
      "unit",
      "gst_rate",
      "reference",
      "customer_tin",
      "status",
    ],
  },
  payments: {
    required: ["invoice_number", "date", "amount"],
    optional: ["method", "bank", "reference", "notes"],
  },
}

const GST_COLUMNS = new Set(["tin", "customer_tin", "gst_rate"])

/** The columns to offer: without GST registration, none about GST or the TINs it needs. */
export function importColumns(type: ImportType, gstRegistered: boolean) {
  const { required, optional } = IMPORT_COLUMNS[type]
  return {
    required,
    optional: gstRegistered ? optional : optional.filter((c) => !GST_COLUMNS.has(c)),
  }
}
