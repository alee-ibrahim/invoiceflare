import { createFileRoute } from "@tanstack/react-router"
import { RecurringForm } from "@/components/recurring-form"
import { editorOptionsFn, getRecurringFn } from "@/functions"

export const Route = createFileRoute("/b/$business/recurring/$id")({
  loader: async ({ params }) => {
    const [schedule, options] = await Promise.all([
      getRecurringFn({ data: { id: params.id, business: params.business } }),
      editorOptionsFn({ data: { business: params.business } }),
    ])
    return { schedule, ...options }
  },
  head: ({ loaderData }) => ({
    meta: [{ title: `${loaderData?.schedule.name ?? "Schedule"} · invoiceflare` }],
  }),
  component: function SchedulePage() {
    const { schedule, ...options } = Route.useLoaderData()
    return <RecurringForm key={schedule.id} existing={schedule} {...options} />
  },
})
