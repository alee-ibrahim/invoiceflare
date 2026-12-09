import { createFileRoute } from "@tanstack/react-router"
import { CustomerForm } from "@/components/customer-form"
import { getCustomerFn } from "@/functions"

export const Route = createFileRoute("/customers/$id/edit")({
  loader: ({ params }) => getCustomerFn({ data: { id: params.id } }),
  head: () => ({ meta: [{ title: "Edit customer · invoiceflare" }] }),
  component: function EditCustomer() {
    const { customer } = Route.useLoaderData()
    return <CustomerForm key={customer.id} existing={customer} />
  },
})
