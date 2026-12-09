import { createFileRoute } from "@tanstack/react-router"
import { DocumentList } from "@/components/document-list"
import { listDocumentsFn } from "@/functions"
import { documentsSearchSchema } from "@/lib/schemas"

export const Route = createFileRoute("/b/$business/quotes/")({
  validateSearch: documentsSearchSchema,
  loaderDeps: ({ search }) => search,
  loader: ({ deps, params }) =>
    listDocumentsFn({ data: { ...deps, business: params.business, kind: "quote" } }),
  head: () => ({ meta: [{ title: "Quotes · invoiceflare" }] }),
  component: function QuotesPage() {
    return <DocumentList kind="quote" data={Route.useLoaderData()} search={Route.useSearch()} />
  },
})
