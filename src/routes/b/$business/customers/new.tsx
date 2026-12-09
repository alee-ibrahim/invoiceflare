import { createFileRoute } from "@tanstack/react-router"
import { z } from "zod"
import { CustomerForm } from "@/components/customer-form"

export const Route = createFileRoute("/b/$business/customers/new")({
  validateSearch: z.object({
    back: z.enum(["invoice", "quote", "credit_note"]).optional().catch(undefined),
  }),
  head: () => ({ meta: [{ title: "New customer · invoiceflare" }] }),
  component: function NewCustomer() {
    return <CustomerForm back={Route.useSearch().back} />
  },
})
