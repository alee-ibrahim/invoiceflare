import { createFileRoute } from "@tanstack/react-router"
import { DocumentList } from "@/components/document-list"
import { listDocumentsFn } from "@/functions"
import { documentsSearchSchema } from "@/lib/schemas"

export const Route = createFileRoute("/b/$business/invoices/")({
  validateSearch: documentsSearchSchema,
  loaderDeps: ({ search }) => search,
  loader: ({ deps, params }) =>
    listDocumentsFn({ data: { ...deps, business: params.business, kind: "invoice" } }),
  head: () => ({ meta: [{ title: "Invoices · invoiceflare" }] }),
  component: function InvoicesPage() {
    return <DocumentList kind="invoice" data={Route.useLoaderData()} search={Route.useSearch()} />
  },
})
