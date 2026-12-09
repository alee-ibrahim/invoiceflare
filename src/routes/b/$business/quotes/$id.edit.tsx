import { createFileRoute } from "@tanstack/react-router"
import { DocumentEditor } from "@/components/document-editor"
import { customerOptionsFn, getDocumentFn } from "@/functions"

export const Route = createFileRoute("/b/$business/quotes/$id/edit")({
  loader: async ({ params }) => {
    const [doc, customers] = await Promise.all([
      getDocumentFn({ data: { id: params.id, business: params.business } }),
      customerOptionsFn({ data: { business: params.business } }),
    ])
    return { doc: doc.doc, customers }
  },
  head: () => ({ meta: [{ title: "Edit quote · invoiceflare" }] }),
  component: function EditQuote() {
    const { doc, customers } = Route.useLoaderData()
    return <DocumentEditor key={doc.id} kind="quote" customers={customers} existing={doc} />
  },
})
