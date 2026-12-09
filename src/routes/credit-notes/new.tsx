import { createFileRoute } from "@tanstack/react-router"
import { z } from "zod"
import { DocumentEditor } from "@/components/document-editor"
import { customerOptionsFn } from "@/functions"

export const Route = createFileRoute("/credit-notes/new")({
  validateSearch: z.object({
    customer: z.string().max(64).optional().catch(undefined),
    invoice: z.string().max(64).optional().catch(undefined),
  }),
  loader: () => customerOptionsFn(),
  head: () => ({ meta: [{ title: "New credit note · invoiceflare" }] }),
  component: function NewCreditNote() {
    const search = Route.useSearch()
    return (
      <DocumentEditor
        kind="credit_note"
        customers={Route.useLoaderData()}
        initialCustomerId={search.customer}
        initialInvoiceId={search.invoice}
      />
    )
  },
})
