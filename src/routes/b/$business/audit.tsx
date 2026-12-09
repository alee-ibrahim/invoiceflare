import { createFileRoute } from "@tanstack/react-router"
import { HistoryIcon } from "lucide-react"
import { z } from "zod"
import { DataPagination } from "@/components/data-pagination"
import { Page, PageHeader } from "@/components/page-header"
import { Card, CardContent } from "@/components/ui/card"
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { auditFn } from "@/functions"
import { useTimeZone } from "@/hooks/use-time-zone"
import { formatDateTime } from "@/lib/time"

export const Route = createFileRoute("/b/$business/audit")({
  validateSearch: z.object({ page: z.number().int().min(1).default(1).catch(1) }),
  loaderDeps: ({ search }) => search,
  loader: ({ deps, params }) => auditFn({ data: { business: params.business, page: deps.page } }),
  head: () => ({ meta: [{ title: "Audit log · invoiceflare" }] }),
  component: AuditPage,
})

function AuditPage() {
  const data = Route.useLoaderData()
  const timeZone = useTimeZone()
  return (
    <Page width="narrow">
      <PageHeader
        title="Audit log"
        description="Who changed what, newest first. Entries can't be edited or removed from the app."
      />
      {data.rows.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <HistoryIcon />
            </EmptyMedia>
            <EmptyTitle>Nothing yet</EmptyTitle>
            <EmptyDescription>Changes appear here as people use the app.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <Card>
          <CardContent>
            <ol className="flex flex-col">
              {data.rows.map((e) => (
                <li
                  key={e.id}
                  className="flex flex-col gap-0.5 border-b py-3 first:pt-0 last:border-b-0 last:pb-0 sm:flex-row sm:items-baseline sm:gap-4"
                >
                  <time
                    className="shrink-0 text-xs text-muted-foreground tabular-nums sm:w-44"
                    dateTime={new Date(e.at).toISOString()}
                  >
                    {formatDateTime(e.at, timeZone)}
                  </time>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm break-words">{e.summary}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {e.actor} · {e.action}
                    </p>
                  </div>
                </li>
              ))}
            </ol>
          </CardContent>
        </Card>
      )}
      <div className="flex justify-end">
        <DataPagination page={data.page} pageCount={data.pageCount} />
      </div>
    </Page>
  )
}
