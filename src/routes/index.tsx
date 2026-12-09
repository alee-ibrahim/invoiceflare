import { createFileRoute, redirect } from "@tanstack/react-router"
import { Building2Icon } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { getMeFn } from "@/functions"

/**
 * The start: straight into the person's business when they have one (or the
 * last one they used), the businesses page for an admin with none yet.
 */
export const Route = createFileRoute("/")({
  loader: async () => {
    const me = await getMeFn()
    const last = typeof document === "undefined" ? null : localStorage.getItem("business")
    const target = me.businesses.find((b) => b.slug === last) ?? me.businesses[0]
    if (target) throw redirect({ to: "/b/$business", params: { business: target.slug } })
    if (me.isAdmin) throw redirect({ to: "/businesses" })
    return me
  },
  component: NoBusiness,
})

function NoBusiness() {
  const me = Route.useLoaderData()
  return (
    <div className="mx-auto max-w-lg px-4 py-24">
      <Empty className="border">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <Building2Icon />
          </EmptyMedia>
          <EmptyTitle>No business yet</EmptyTitle>
          <EmptyDescription>
            {me.user} is signed in but not a member of any business. Ask a business owner to add
            you.
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button
            variant="outline"
            nativeButton={false}
            render={<a href="/cdn-cgi/access/logout" />}
          >
            Sign out
          </Button>
        </EmptyContent>
      </Empty>
    </div>
  )
}
