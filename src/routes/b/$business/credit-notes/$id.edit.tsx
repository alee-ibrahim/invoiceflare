import { createFileRoute } from "@tanstack/react-router"
import { DocumentEditor } from "@/components/document-editor"
import { editorOptionsFn, getDocumentFn } from "@/functions"

export const Route = createFileRoute("/b/$business/credit-notes/$id/edit")({
  loader: async ({ params }) => {
    const [doc, options] = await Promise.all([
      getDocumentFn({ data: { id: params.id, business: params.business } }),
      editorOptionsFn({ data: { business: params.business } }),
    ])
    return { doc: doc.doc, customers: options.customers, products: options.products }
  },
  head: () => ({ meta: [{ title: "Edit credit note · invoiceflare" }] }),
  component: function EditCreditNote() {
    const { doc, customers, products } = Route.useLoaderData()
    return (
      <DocumentEditor
        key={doc.id}
        kind="credit_note"
        customers={customers}
        products={products}
        existing={doc}
      />
    )
  },
})
