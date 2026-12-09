import { createFileRoute } from "@tanstack/react-router"
import { CustomerForm } from "@/components/customer-form"
import { getCustomerFn } from "@/functions"

export const Route = createFileRoute("/b/$business/customers/$id/edit")({
  loader: ({ params }) => getCustomerFn({ data: { id: params.id, business: params.business } }),
  head: () => ({ meta: [{ title: "Edit customer · invoiceflare" }] }),
  component: function EditCustomer() {
    const { customer } = Route.useLoaderData()
    return <CustomerForm key={customer.id} existing={customer} />
  },
})
