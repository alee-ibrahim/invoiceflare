import { createFileRoute } from "@tanstack/react-router"
import { z } from "zod"
import { DocumentEditor } from "@/components/document-editor"
import { customerOptionsFn } from "@/functions"

export const Route = createFileRoute("/b/$business/invoices/new")({
  validateSearch: z.object({ customer: z.string().max(64).optional().catch(undefined) }),
  loader: ({ params }) => customerOptionsFn({ data: { business: params.business } }),
  head: () => ({ meta: [{ title: "New invoice · invoiceflare" }] }),
  component: function NewInvoice() {
    return (
      <DocumentEditor
        kind="invoice"
        customers={Route.useLoaderData()}
        initialCustomerId={Route.useSearch().customer}
      />
    )
  },
})
