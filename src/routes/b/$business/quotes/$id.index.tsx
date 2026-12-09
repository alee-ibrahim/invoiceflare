import { createFileRoute } from "@tanstack/react-router"
import { DocumentView } from "@/components/document-view"
import { getDocumentFn } from "@/functions"

export const Route = createFileRoute("/b/$business/quotes/$id/")({
  loader: ({ params }) => getDocumentFn({ data: { id: params.id, business: params.business } }),
  head: ({ loaderData }) => ({
    meta: [{ title: `${loaderData?.doc.number ?? "Draft quote"} · invoiceflare` }],
  }),
  component: function QuotePage() {
    const data = Route.useLoaderData()
    return <DocumentView doc={data.doc} shareUrl={data.shareUrl} mail={data.mail} />
  },
})
