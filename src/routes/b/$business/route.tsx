import { Outlet, createFileRoute } from "@tanstack/react-router"
import * as React from "react"
import { AppSidebar } from "@/components/app-sidebar"
import { BusinessSwitcher } from "@/components/business-switcher"
import { ThemeToggle } from "@/components/theme-toggle"
import { Separator } from "@/components/ui/separator"
import { SidebarInset, SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar"
import { getAppInfo } from "@/functions"

/**
 * Everything inside one business: /b/<slug>/... The loader asks the server
 * who the person is in this business; the server checks the membership.
 */
export const Route = createFileRoute("/b/$business")({
  loader: ({ params }) => getAppInfo({ data: { business: params.business } }),
  staleTime: 60_000,
  head: ({ loaderData }) => ({ meta: [{ title: loaderData?.business.name ?? "invoiceflare" }] }),
  component: BusinessLayout,
})

function BusinessLayout() {
  const info = Route.useLoaderData()
  // Remember the business, so the start page opens it next time.
  React.useEffect(() => {
    try {
      localStorage.setItem("business", info.business.slug)
    } catch {
      // Storage blocked: nothing to remember it in.
    }
  }, [info.business.slug])
  return (
    <SidebarProvider>
      <AppSidebar />
      <SidebarInset className="min-w-0">
        <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center gap-2 border-b bg-background/95 px-3 backdrop-blur sm:px-4">
          <SidebarTrigger className="-ml-1" />
          <Separator orientation="vertical" className="mr-1 h-5" />
          <BusinessSwitcher />
          <div className="ml-auto flex items-center gap-2">
            <span className="hidden truncate text-sm text-muted-foreground lg:inline">
              {info.user}
            </span>
            <ThemeToggle />
          </div>
        </header>
        <main className="min-w-0 flex-1 px-3 py-4 sm:px-6 sm:py-6 lg:px-8">
          <Outlet />
        </main>
      </SidebarInset>
    </SidebarProvider>
  )
}
