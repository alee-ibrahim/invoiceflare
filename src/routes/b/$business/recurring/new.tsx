import { createFileRoute } from "@tanstack/react-router"
import { RecurringForm } from "@/components/recurring-form"
import { editorOptionsFn } from "@/functions"

export const Route = createFileRoute("/b/$business/recurring/new")({
  loader: ({ params }) => editorOptionsFn({ data: { business: params.business } }),
  head: () => ({ meta: [{ title: "New schedule · invoiceflare" }] }),
  component: function NewSchedule() {
    return <RecurringForm {...Route.useLoaderData()} />
  },
})
