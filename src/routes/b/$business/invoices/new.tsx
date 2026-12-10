import { createFileRoute } from "@tanstack/react-router"
import { z } from "zod"
import { DocumentEditor } from "@/components/document-editor"
import { editorOptionsFn } from "@/functions"

export const Route = createFileRoute("/b/$business/invoices/new")({
  validateSearch: z.object({
    customer: z.string().max(64).optional().catch(undefined),
    project: z.string().max(64).optional().catch(undefined),
  }),
  loader: ({ params }) => editorOptionsFn({ data: { business: params.business } }),
  head: () => ({ meta: [{ title: "New invoice · invoiceflare" }] }),
  component: function NewInvoice() {
    const options = Route.useLoaderData()
    const search = Route.useSearch()
    return (
      <DocumentEditor
        kind="invoice"
        {...options}
        initialCustomerId={search.customer}
        initialProjectId={search.project}
      />
    )
  },
})
