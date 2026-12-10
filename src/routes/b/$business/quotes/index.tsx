import { createFileRoute } from "@tanstack/react-router"
import { DocumentList } from "@/components/document-list"
import { listDocumentsFn, projectOptionsFn } from "@/functions"
import { documentsSearchSchema } from "@/lib/schemas"

export const Route = createFileRoute("/b/$business/quotes/")({
  validateSearch: documentsSearchSchema,
  loaderDeps: ({ search }) => search,
  loader: async ({ deps, params }) => {
    const [data, projects] = await Promise.all([
      listDocumentsFn({ data: { ...deps, business: params.business, kind: "quote" } }),
      projectOptionsFn({ data: { business: params.business } }),
    ])
    return { data, projects }
  },
  head: () => ({ meta: [{ title: "Quotes · invoiceflare" }] }),
  component: function QuotesPage() {
    const { data, projects } = Route.useLoaderData()
    return <DocumentList kind="quote" data={data} projects={projects} search={Route.useSearch()} />
  },
})
