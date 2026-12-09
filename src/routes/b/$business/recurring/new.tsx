import { createFileRoute } from "@tanstack/react-router"
import { RecurringForm } from "@/components/recurring-form"
import { customerOptionsFn } from "@/functions"

export const Route = createFileRoute("/b/$business/recurring/new")({
  loader: ({ params }) => customerOptionsFn({ data: { business: params.business } }),
  head: () => ({ meta: [{ title: "New schedule · invoiceflare" }] }),
  component: function NewSchedule() {
    return <RecurringForm customers={Route.useLoaderData()} />
  },
})
