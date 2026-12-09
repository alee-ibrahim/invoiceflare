import { createFileRoute } from "@tanstack/react-router"
import { DocumentList } from "@/components/document-list"
import { listDocumentsFn } from "@/functions"
import { documentsSearchSchema } from "@/lib/schemas"

export const Route = createFileRoute("/credit-notes/")({
  validateSearch: documentsSearchSchema,
  loaderDeps: ({ search }) => search,
  loader: ({ deps }) => listDocumentsFn({ data: { ...deps, kind: "credit_note" } }),
  head: () => ({ meta: [{ title: "Credit notes · invoiceflare" }] }),
  component: function CreditNotesPage() {
    return (
      <DocumentList kind="credit_note" data={Route.useLoaderData()} search={Route.useSearch()} />
    )
  },
})
