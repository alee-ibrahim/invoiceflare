import { createFileRoute } from "@tanstack/react-router"
import { z } from "zod"
import { DocumentEditor } from "@/components/document-editor"
import { editorOptionsFn } from "@/functions"

export const Route = createFileRoute("/b/$business/credit-notes/new")({
  validateSearch: z.object({
    customer: z.string().max(64).optional().catch(undefined),
    invoice: z.string().max(64).optional().catch(undefined),
  }),
  loader: ({ params }) => editorOptionsFn({ data: { business: params.business } }),
  head: () => ({ meta: [{ title: "New credit note · invoiceflare" }] }),
  component: function NewCreditNote() {
    const search = Route.useSearch()
    const { customers, products } = Route.useLoaderData()
    return (
      <DocumentEditor
        kind="credit_note"
        customers={customers}
        products={products}
        initialCustomerId={search.customer}
        initialInvoiceId={search.invoice}
      />
    )
  },
})
