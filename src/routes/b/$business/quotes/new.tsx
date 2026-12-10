import { createFileRoute } from "@tanstack/react-router"
import { z } from "zod"
import { DocumentEditor } from "@/components/document-editor"
import { editorOptionsFn } from "@/functions"

export const Route = createFileRoute("/b/$business/quotes/new")({
  validateSearch: z.object({
    customer: z.string().max(64).optional().catch(undefined),
    project: z.string().max(64).optional().catch(undefined),
  }),
  loader: ({ params }) => editorOptionsFn({ data: { business: params.business } }),
  head: () => ({ meta: [{ title: "New quote · invoiceflare" }] }),
  component: function NewQuote() {
    const options = Route.useLoaderData()
    const search = Route.useSearch()
    return (
      <DocumentEditor
        kind="quote"
        {...options}
        initialCustomerId={search.customer}
        initialProjectId={search.project}
      />
    )
  },
})
