import { createFileRoute } from "@tanstack/react-router"
import { DocumentEditor } from "@/components/document-editor"
import { customerOptionsFn, getDocumentFn } from "@/functions"

export const Route = createFileRoute("/b/$business/credit-notes/$id/edit")({
  loader: async ({ params }) => {
    const [doc, customers] = await Promise.all([
      getDocumentFn({ data: { id: params.id, business: params.business } }),
      customerOptionsFn({ data: { business: params.business } }),
    ])
    return { doc: doc.doc, customers }
  },
  head: () => ({ meta: [{ title: "Edit credit note · invoiceflare" }] }),
  component: function EditCreditNote() {
    const { doc, customers } = Route.useLoaderData()
    return <DocumentEditor key={doc.id} kind="credit_note" customers={customers} existing={doc} />
  },
})
