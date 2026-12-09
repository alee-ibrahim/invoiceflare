import { createFileRoute } from "@tanstack/react-router"
import { DocumentView } from "@/components/document-view"
import { getDocumentFn } from "@/functions"

export const Route = createFileRoute("/invoices/$id/")({
  loader: ({ params }) => getDocumentFn({ data: { id: params.id } }),
  head: ({ loaderData }) => ({
    meta: [{ title: `${loaderData?.doc.number ?? "Draft invoice"} · invoiceflare` }],
  }),
  component: function InvoicePage() {
    const data = Route.useLoaderData()
    return <DocumentView doc={data.doc} shareUrl={data.shareUrl} mail={data.mail} />
  },
})
