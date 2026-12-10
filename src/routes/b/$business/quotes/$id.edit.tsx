import { createFileRoute } from "@tanstack/react-router"
import { DocumentEditor } from "@/components/document-editor"
import { editorOptionsFn, getDocumentFn } from "@/functions"

export const Route = createFileRoute("/b/$business/quotes/$id/edit")({
  loader: async ({ params }) => {
    const [doc, options] = await Promise.all([
      getDocumentFn({ data: { id: params.id, business: params.business } }),
      editorOptionsFn({ data: { business: params.business } }),
    ])
    return { doc: doc.doc, ...options }
  },
  head: () => ({ meta: [{ title: "Edit quote · invoiceflare" }] }),
  component: function EditQuote() {
    const { doc, ...options } = Route.useLoaderData()
    return <DocumentEditor key={doc.id} kind="quote" {...options} existing={doc} />
  },
})
