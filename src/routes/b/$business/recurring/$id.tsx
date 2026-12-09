import { createFileRoute } from "@tanstack/react-router"
import { RecurringForm } from "@/components/recurring-form"
import { customerOptionsFn, getRecurringFn } from "@/functions"

export const Route = createFileRoute("/b/$business/recurring/$id")({
  loader: async ({ params }) => {
    const [schedule, customers] = await Promise.all([
      getRecurringFn({ data: { id: params.id, business: params.business } }),
      customerOptionsFn({ data: { business: params.business } }),
    ])
    return { schedule, customers }
  },
  head: ({ loaderData }) => ({
    meta: [{ title: `${loaderData?.schedule.name ?? "Schedule"} · invoiceflare` }],
  }),
  component: function SchedulePage() {
    const { schedule, customers } = Route.useLoaderData()
    return <RecurringForm key={schedule.id} existing={schedule} customers={customers} />
  },
})
