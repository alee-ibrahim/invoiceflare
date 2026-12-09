import { createFileRoute } from "@tanstack/react-router"
import { DocumentList } from "@/components/document-list"
import { listDocumentsFn } from "@/functions"
import { documentsSearchSchema } from "@/lib/schemas"

export const Route = createFileRoute("/b/$business/credit-notes/")({
  validateSearch: documentsSearchSchema,
  loaderDeps: ({ search }) => search,
  loader: ({ deps, params }) =>
    listDocumentsFn({ data: { ...deps, business: params.business, kind: "credit_note" } }),
  head: () => ({ meta: [{ title: "Credit notes · invoiceflare" }] }),
  component: function CreditNotesPage() {
    return (
      <DocumentList kind="credit_note" data={Route.useLoaderData()} search={Route.useSearch()} />
    )
  },
})
