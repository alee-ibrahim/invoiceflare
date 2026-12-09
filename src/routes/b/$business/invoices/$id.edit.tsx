import { createFileRoute } from "@tanstack/react-router"
import { DocumentEditor } from "@/components/document-editor"
import { customerOptionsFn, getDocumentFn } from "@/functions"

export const Route = createFileRoute("/b/$business/invoices/$id/edit")({
  loader: async ({ params }) => {
    const [doc, customers] = await Promise.all([
      getDocumentFn({ data: { id: params.id, business: params.business } }),
      customerOptionsFn({ data: { business: params.business } }),
    ])
    return { doc: doc.doc, customers }
  },
  head: () => ({ meta: [{ title: "Edit invoice · invoiceflare" }] }),
  component: function EditInvoice() {
    const { doc, customers } = Route.useLoaderData()
    return <DocumentEditor key={doc.id} kind="invoice" customers={customers} existing={doc} />
  },
})
